'use strict';

const fs = require('fs');
const path = require('path');
const axios = require('axios');

// Keep each request comfortably below gpt-4o-mini-tts's 2,000-token input
// window. Vietnamese token density varies, so a conservative character limit
// is safer than estimating tokens in the browser.
const MAX_CHARS_PER_CHUNK = 5000;
const MAX_TOTAL_CHARS = 24000;

function chunkText(text, maxChars = MAX_CHARS_PER_CHUNK) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?…]+[.!?…]+(?:\s|$)|[^.!?…]+$/g) || [clean];
  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    if ((current + sentence).length > maxChars && current.trim()) {
      chunks.push(current.trim());
      current = '';
    }
    if (sentence.length > maxChars) {
      for (let i = 0; i < sentence.length; i += maxChars) chunks.push(sentence.slice(i, i + maxChars).trim());
    } else {
      current += sentence;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

async function synthesizeReadingAudio(text) {
  if (!process.env.OPENAI_API_KEY) {
    const err = new Error('OPENAI_TTS_NOT_CONFIGURED');
    err.code = 'OPENAI_TTS_NOT_CONFIGURED';
    throw err;
  }
  const safeText = String(text || '').trim().slice(0, MAX_TOTAL_CHARS);
  if (!safeText) throw new Error('TTS_TEXT_REQUIRED');
  const chunks = chunkText(safeText);
  const audioParts = [];

  for (const input of chunks) {
    const response = await axios.post('https://api.openai.com/v1/audio/speech', {
      model: 'gpt-4o-mini-tts',
      voice: process.env.OPENAI_TTS_VOICE || 'coral',
      input,
      instructions: 'Đọc bằng tiếng Việt tự nhiên, ấm áp, điềm tĩnh và rõ ràng. Nhịp đọc vừa phải, ngắt nghỉ hợp lý như một chuyên gia tư vấn; không cường điệu hay thần bí hóa.',
      response_format: 'mp3',
    }, {
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      responseType: 'arraybuffer',
      timeout: 60000,
      maxContentLength: 25 * 1024 * 1024,
    });
    audioParts.push(Buffer.from(response.data));
  }
  return Buffer.concat(audioParts);
}

// Backward-compatible helper for the legacy full-reading path.
async function generateTenMinuteReadingAudio(fullText, userId) {
  const audio = await synthesizeReadingAudio(fullText);
  const outDir = path.join(__dirname, 'public', 'output');
  fs.mkdirSync(outDir, { recursive: true });
  const safeUserId = String(userId || 'anonymous').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const finalName = `reading_${safeUserId}_${Date.now()}.mp3`;
  fs.writeFileSync(path.join(outDir, finalName), audio);
  return `/output/${finalName}`;
}

module.exports = { chunkText, synthesizeReadingAudio, generateTenMinuteReadingAudio };
