'use strict';

const axios = require('axios');

const VECTOR_SIZE = 12;

function clamp01(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

function normalizeImageData(imageData) {
  const raw = String(imageData || '').trim();
  if (!raw) throw Object.assign(new Error('IMAGE_REQUIRED'), { code:'IMAGE_REQUIRED' });
  if (raw.startsWith('data:image/')) return raw;
  return `data:image/jpeg;base64,${raw}`;
}

function validateResult(kind, parsed) {
  if (!parsed || parsed.kind !== kind || !Array.isArray(parsed.vector) || parsed.vector.length !== VECTOR_SIZE) {
    throw Object.assign(new Error('INVALID_VISION_RESPONSE'), { code:'INVALID_VISION_RESPONSE' });
  }
  return {
    version: 1,
    kind,
    vector: parsed.vector.map(clamp01),
    quality: clamp01(parsed.quality),
    features: parsed.features && typeof parsed.features === 'object' ? parsed.features : {},
    summary: String(parsed.summary || '').slice(0, 500),
    model: process.env.OPENAI_VISION_MODEL || 'gpt-5-mini',
  };
}

async function analyzeVisionImage(kind, imageData) {
  if (kind !== 'hand' && kind !== 'face') throw Object.assign(new Error('INVALID_VISION_KIND'), { code:'INVALID_VISION_KIND' });
  if (!process.env.OPENAI_API_KEY) throw Object.assign(new Error('OPENAI_VISION_NOT_CONFIGURED'), { code:'OPENAI_VISION_NOT_CONFIGURED' });

  const task = kind === 'hand'
    ? `Analyze only visible palm geometry: image quality, palm coverage, hand shape, and visibility/continuity/depth of the life, head, heart and fate lines. Do not identify the person or infer health, ethnicity, age, gender, disability, emotion, or other sensitive traits.`
    : `Analyze only visible facial geometry for a traditional face-reading feature record: image quality, face coverage, symmetry and relative proportions of forehead, middle face, lower face, eyes, nose, mouth and jaw. Do not identify the person or infer health, ethnicity, age, gender, disability, emotion, personality, or other sensitive traits.`;

  const response = await axios.post('https://api.openai.com/v1/chat/completions', {
    model: process.env.OPENAI_VISION_MODEL || 'gpt-5-mini',
    messages:[{
      role:'user',
      content:[
        { type:'text', text:`${task}\nReturn one JSON object only with: kind ("${kind}"), quality (0..1), vector (exactly 12 normalized numbers 0..1), features (short factual visible measurements), summary (Vietnamese, maximum 3 sentences). The vector is a compact feature representation, not identity recognition.` },
        { type:'image_url', image_url:{ url:normalizeImageData(imageData), detail:'high' } },
      ],
    }],
    response_format:{ type:'json_object' },
    reasoning_effort:'low',
    max_completion_tokens:4000,
  }, {
    headers:{ Authorization:`Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type':'application/json' },
    timeout:90000,
    maxBodyLength:12 * 1024 * 1024,
  });
  const content = response.data?.choices?.[0]?.message?.content;
  return validateResult(kind, JSON.parse(content));
}

module.exports = { analyzeVisionImage, normalizeImageData, validateResult, VECTOR_SIZE };
