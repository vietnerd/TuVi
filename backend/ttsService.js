const fs = require('fs');
const path = require('path');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const { GoogleAuth } = require('google-auth-library');

const MAX_CHAR_LIMIT = 4500;

// Cloud Run uses ADC (no JSON needed); locally use service account file
const authConfig = process.env.K_SERVICE
  ? { scopes: ['https://www.googleapis.com/auth/cloud-platform'] }
  : {
      keyFile: path.join(__dirname, '..', 'tu-vi-phong-thuy-ee994-firebase-adminsdk-fbsvc-5a075044db.json'),
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    };

const auth = new GoogleAuth(authConfig);

async function getAccessToken() {
  const client = await auth.getClient();
  const token = await client.getAccessToken();
  return token.token;
}

function chunkText(text) {
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)/g) || [text];
  const chunks = [];
  let current = '';

  for (const sentence of sentences) {
    if ((current + sentence).length > MAX_CHAR_LIMIT) {
      if (current.trim()) chunks.push(current.trim());
      if (sentence.length > MAX_CHAR_LIMIT) {
        for (let i = 0; i < sentence.length; i += MAX_CHAR_LIMIT) {
          chunks.push(sentence.slice(i, i + MAX_CHAR_LIMIT));
        }
        current = '';
      } else {
        current = sentence;
      }
    } else {
      current += sentence;
    }
  }

  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

async function synthesizeChunk(text, accessToken) {
  const response = await axios.post(
    'https://texttospeech.googleapis.com/v1/text:synthesize',
    {
      input: { text },
      voice: { languageCode: 'vi-VN', name: 'vi-VN-Wavenet-D' },
      audioConfig: { audioEncoding: 'MP3', speakingRate: 0.9 },
    },
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 30000,
    }
  );
  return Buffer.from(response.data.audioContent, 'base64');
}

async function mergeAndApplyEffects(inputFiles, outputFile) {
  return new Promise((resolve, reject) => {
    let cmd = ffmpeg();
    inputFiles.forEach((f) => { cmd = cmd.input(f); });
    cmd
      .complexFilter([
        `concat=n=${inputFiles.length}:v=0:a=1[outa]`,
        '[outa]aecho=0.8:0.85:40:0.3[final]'
      ])
      .map('[final]')
      .output(outputFile)
      .on('end', resolve)
      .on('error', reject)
      .run();
  });
}

async function generateTenMinuteReadingAudio(fullText, userId) {
  const chunks = chunkText(fullText);
  const tmpDir = path.join(__dirname, 'tmp', `tmp_${userId}_${Date.now()}`);
  const outDir = path.join(__dirname, 'public', 'output');
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const accessToken = await getAccessToken();
  const files = [];

  try {
    for (let i = 0; i < chunks.length; i++) {
      const audioBuffer = await synthesizeChunk(chunks[i], accessToken);
      const file = path.join(tmpDir, `chunk_${i}.mp3`);
      fs.writeFileSync(file, audioBuffer);
      files.push(file);
    }

    const finalName = `reading_${userId}_${Date.now()}.mp3`;
    const finalPath = path.join(outDir, finalName);

    if (files.length === 1) {
      fs.copyFileSync(files[0], finalPath);
    } else {
      await mergeAndApplyEffects(files, finalPath);
    }

    return `/output/${finalName}`;
  } finally {
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = { chunkText, generateTenMinuteReadingAudio };
