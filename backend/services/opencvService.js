'use strict';

const fs = require('fs');
const path = require('path');
const { cv } = require('opencv-wasm');
const { Jimp } = require('jimp');

// OpenCV-based image gate for the palm/face capture flow. Runs BEFORE
// visionService's paid GPT Vision call so unusable captures are rejected for
// free instead of costing OpenAI tokens — the app pays for every scan long
// before the user pays anything. OpenCV is a local library — no API key, no
// external call, identical behavior locally and on Cloud Run (opencv-wasm is
// pure WebAssembly; no native build step).
//
// Two layers, both deliberately conservative (only reject what no vision
// model could use — a mediocre capture still passes, GPT Vision scores
// nuanced quality itself in its `quality` field):
//   1. Exposure/sharpness metrics (any kind).
//   2. Subject presence (per kind): Haar-cascade face detection for `face`,
//      skin-pixel-ratio heuristic for `hand` (no stock cascade exists for
//      open palms). Both run only when layer 1 passes, and each fails OPEN —
//      a detector error must never block a legitimate capture.

// Laplacian variance depends on resolution, so analysis always runs after
// scaling down to this bound — thresholds below are calibrated to it.
const ANALYSIS_MAX_DIM = 512;

// Loosened 2026-07-15 (owner: gate rejected too many real captures) — these
// floors now only catch truly hopeless frames; GPT Vision's own `quality`
// score handles the mediocre middle.
const MIN_DIMENSION  = 160;   // px, smaller side of the original capture
const MIN_BRIGHTNESS = 0.04;  // mean gray 0..1 — below ≈ lens covered / night
const MAX_BRIGHTNESS = 0.985; // above ≈ pointed at a light / blown out
const MIN_CONTRAST   = 0.012; // gray stddev 0..1 — below ≈ featureless frame
const MIN_SHARPNESS  = 6;     // variance of Laplacian — below ≈ hopeless blur

// Skin-ratio floor for `hand`. Chrominance (CrCb) thresholds are the classic
// skin-segmentation ranges and are fairly tone-robust, but no skin heuristic
// is perfect across skin tones and lighting — hence a floor this low: a palm
// filling the guide frame yields 30–80%; 4% only fires on ceilings/desks.
const MIN_HAND_SKIN_RATIO = 0.02;
const SKIN_CR_RANGE = [133, 173];
const SKIN_CB_RANGE = [77, 127];

const FACE_CASCADE_PATH = path.join(__dirname, '..', 'assets', 'haarcascade_frontalface_default.xml');
const FACE_CASCADE_VFS  = 'haarcascade_frontalface_default.xml';

let faceClassifier = null;
function getFaceClassifier() {
  if (!faceClassifier) {
    cv.FS_createDataFile('/', FACE_CASCADE_VFS, fs.readFileSync(FACE_CASCADE_PATH), true, false, false);
    const clf = new cv.CascadeClassifier();
    if (!clf.load(FACE_CASCADE_VFS)) {
      throw Object.assign(new Error('FACE_CASCADE_LOAD_FAILED'), { code: 'FACE_CASCADE_LOAD_FAILED' });
    }
    faceClassifier = clf;
  }
  return faceClassifier;
}

function hasFace(gray) {
  const faces = new cv.RectVector();
  try {
    // Lenient parameters: we only need "a face exists", not a tight box.
    // minSize 15% of frame filters sub-thumbnail false positives.
    const minSize = new cv.Size(Math.round(gray.cols * 0.15), Math.round(gray.rows * 0.15));
    getFaceClassifier().detectMultiScale(gray, faces, 1.1, 2, 0, minSize);
    return faces.size() > 0;
  } finally {
    faces.delete();
  }
}

function skinRatio(rgba) {
  const rgb = new cv.Mat();
  const ycrcb = new cv.Mat();
  const mask = new cv.Mat();
  let low, high;
  try {
    cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(rgb, ycrcb, cv.COLOR_RGB2YCrCb);
    low  = new cv.Mat(ycrcb.rows, ycrcb.cols, ycrcb.type(), [0,   SKIN_CR_RANGE[0], SKIN_CB_RANGE[0], 0]);
    high = new cv.Mat(ycrcb.rows, ycrcb.cols, ycrcb.type(), [255, SKIN_CR_RANGE[1], SKIN_CB_RANGE[1], 255]);
    cv.inRange(ycrcb, low, high, mask);
    return cv.countNonZero(mask) / (mask.rows * mask.cols);
  } finally {
    [rgb, ycrcb, mask, low, high].forEach(m => { if (m) m.delete(); });
  }
}

function toBuffer(imageData) {
  const raw = String(imageData || '').trim();
  const base64 = raw.startsWith('data:') ? raw.slice(raw.indexOf(',') + 1) : raw;
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) {
    throw Object.assign(new Error('IMAGE_DECODE_FAILED'), { code: 'IMAGE_DECODE_FAILED' });
  }
  return buffer;
}

// kind: 'hand' | 'face' | undefined — undefined skips subject detection and
// only runs the exposure/sharpness layer.
async function assessImageQuality(imageData, kind) {
  let image;
  try {
    image = await Jimp.read(toBuffer(imageData));
  } catch (err) {
    if (err.code === 'IMAGE_DECODE_FAILED') throw err;
    throw Object.assign(new Error('IMAGE_DECODE_FAILED'), { code: 'IMAGE_DECODE_FAILED' });
  }

  const { width, height } = image.bitmap;
  if (Math.max(width, height) > ANALYSIS_MAX_DIM) {
    image.scaleToFit({ w: ANALYSIS_MAX_DIM, h: ANALYSIS_MAX_DIM });
  }

  const rgba = cv.matFromImageData(image.bitmap);
  const gray = new cv.Mat();
  const mean = new cv.Mat();
  const std  = new cv.Mat();
  const lap  = new cv.Mat();
  const lapMean = new cv.Mat();
  const lapStd  = new cv.Mat();
  try {
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
    cv.meanStdDev(gray, mean, std);
    cv.Laplacian(gray, lap, cv.CV_64F);
    cv.meanStdDev(lap, lapMean, lapStd);

    const brightness = mean.data64F[0] / 255;
    const contrast   = std.data64F[0] / 255;
    const sharpness  = lapStd.data64F[0] ** 2;

    const reasons = [];
    if (Math.min(width, height) < MIN_DIMENSION) reasons.push('TOO_SMALL');
    if (brightness < MIN_BRIGHTNESS)             reasons.push('TOO_DARK');
    if (brightness > MAX_BRIGHTNESS)             reasons.push('TOO_BRIGHT');
    if (contrast < MIN_CONTRAST)                 reasons.push('TOO_FLAT');
    if (sharpness < MIN_SHARPNESS)               reasons.push('TOO_BLURRY');

    // Subject presence — only on frames that already look usable, and each
    // detector fails open: an internal error just skips that check.
    if (reasons.length === 0 && kind === 'face') {
      try {
        if (!hasFace(gray)) reasons.push('NO_FACE_DETECTED');
      } catch (err) {
        console.warn('[opencvService] face detection skipped:', err.code || err.message);
      }
    }
    if (reasons.length === 0 && kind === 'hand') {
      try {
        if (skinRatio(rgba) < MIN_HAND_SKIN_RATIO) reasons.push('NO_HAND_DETECTED');
      } catch (err) {
        console.warn('[opencvService] hand detection skipped:', err.code || err.message);
      }
    }

    return {
      ok: reasons.length === 0,
      reasons,
      metrics: {
        width,
        height,
        brightness: Number(brightness.toFixed(4)),
        contrast:   Number(contrast.toFixed(4)),
        sharpness:  Number(sharpness.toFixed(2)),
      },
    };
  } finally {
    // WASM heap is not garbage-collected — leaked Mats accumulate until OOM.
    [rgba, gray, mean, std, lap, lapMean, lapStd].forEach(m => m.delete());
  }
}

module.exports = { assessImageQuality };
