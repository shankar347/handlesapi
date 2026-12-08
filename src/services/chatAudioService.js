const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_DURATION_SEC = Math.max(
  5,
  Number(process.env.CHAT_VOICE_MAX_SECONDS || 60) || 60,
);
const MAX_BYTES = Math.max(
  100_000,
  Number(process.env.CHAT_VOICE_MAX_BYTES || 5_000_000) || 5_000_000,
);
const VOICE_DIR = path.resolve(__dirname, '../../uploads/chat-voice');

const ensureDir = () => {
  if (!fs.existsSync(VOICE_DIR)) {
    fs.mkdirSync(VOICE_DIR, { recursive: true });
  }
};

const publicBaseUrl = () =>
  String(
    process.env.PUBLIC_API_URL ||
      process.env.API_PUBLIC_URL ||
      process.env.BACKEND_PUBLIC_URL ||
      '',
  ).replace(/\/$/, '');

const absolutizeAudioUrl = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw;
  const base = publicBaseUrl();
  if (raw.startsWith('/')) return base ? `${base}${raw}` : raw;
  return base ? `${base}/${raw}` : raw;
};

const EXT_FROM_MIME = {
  'audio/m4a': 'm4a',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/x-mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/3gpp': '3gp',
  // Android FileReader / nitro often labels AAC/M4A as these:
  'video/mp4': 'm4a',
  'application/octet-stream': 'm4a',
  'application/mp4': 'm4a',
  'binary/octet-stream': 'm4a',
};

const normalizeExt = (value) => {
  const raw = String(value || '')
    .replace(/^\./, '')
    .toLowerCase();
  if (raw === 'mp4' || raw === 'caf') return raw === 'mp4' ? 'm4a' : 'caf';
  if (['m4a', 'aac', 'mp3', 'wav', 'webm', 'ogg', '3gp'].includes(raw)) return raw;
  return '';
};

const decodeAudioPayload = (input, hintedFormat = '') => {
  const raw = String(input || '');
  const hintExt = normalizeExt(hintedFormat) || 'm4a';
  const dataUrl = raw.match(/^data:([a-zA-Z0-9/+.\-]+);base64,([\s\S]+)$/i);
  if (dataUrl) {
    const mime = String(dataUrl[1] || '').toLowerCase();
    const ext = EXT_FROM_MIME[mime] || hintExt || 'm4a';
    const safeMime =
      mime.startsWith('audio/') || EXT_FROM_MIME[mime]
        ? mime.startsWith('audio/')
          ? mime
          : `audio/${ext === 'm4a' ? 'mp4' : ext}`
        : `audio/${ext === 'm4a' ? 'mp4' : ext}`;
    return {
      ext,
      mime: safeMime,
      buffer: Buffer.from(String(dataUrl[2] || '').replace(/\s/g, ''), 'base64'),
    };
  }
  const ext = hintExt || 'm4a';
  return {
    ext,
    mime: `audio/${ext === 'm4a' ? 'mp4' : ext}`,
    buffer: Buffer.from(raw.replace(/\s/g, ''), 'base64'),
  };
};

const saveVoiceBuffer = (userId, buffer, ext = 'm4a') => {
  ensureDir();
  const safeExt = ['m4a', 'aac', 'mp3', 'wav', 'webm', 'ogg', '3gp', 'caf'].includes(
    String(ext).toLowerCase(),
  )
    ? String(ext).toLowerCase()
    : 'm4a';
  const fileName = `${userId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${safeExt}`;
  const full = path.join(VOICE_DIR, fileName);
  fs.writeFileSync(full, buffer);
  return {
    relativeUrl: `/uploads/chat-voice/${fileName}`,
    size: buffer.length,
    format: safeExt,
  };
};

const toDataUrl = (buffer, ext, mime) => {
  const type =
    mime && String(mime).startsWith('audio/')
      ? mime
      : `audio/${ext === 'm4a' ? 'mp4' : ext || 'mp4'}`;
  return `data:${type};base64,${buffer.toString('base64')}`;
};

const uploadVoiceFromPayload = (userId, payload, options = {}) => {
  const duration = Number(options.duration || 0);
  if (!Number.isFinite(duration) || duration <= 0) {
    const error = new Error('Voice duration is required');
    error.statusCode = 400;
    error.code = 'VOICE_DURATION_REQUIRED';
    throw error;
  }
  if (duration > MAX_DURATION_SEC) {
    const error = new Error(`Voice notes must be ${MAX_DURATION_SEC}s or shorter`);
    error.statusCode = 400;
    error.code = 'VOICE_TOO_LONG';
    throw error;
  }

  let { ext, mime, buffer } = decodeAudioPayload(payload, options.format);
  if (!buffer?.length) {
    const error = new Error('Invalid audio payload');
    error.statusCode = 400;
    error.code = 'VOICE_INVALID';
    throw error;
  }
  if (buffer.length > MAX_BYTES) {
    const error = new Error('Voice note is too large');
    error.statusCode = 400;
    error.code = 'VOICE_TOO_LARGE';
    throw error;
  }
  // Voice notes are always treated as audio — coerce odd Android blob MIMEs.
  const hintExt = normalizeExt(options.format);
  if (!String(mime || '').startsWith('audio/')) {
    ext = EXT_FROM_MIME[String(mime || '').toLowerCase()] || hintExt || ext || 'm4a';
    mime = `audio/${ext === 'm4a' ? 'mp4' : ext}`;
  }
  if (!['m4a', 'aac', 'mp3', 'wav', 'webm', 'ogg', '3gp', 'caf'].includes(String(ext))) {
    ext = 'm4a';
    mime = 'audio/mp4';
  }

  // Vercel/serverless has no persistent disk — store a playable data URL.
  const preferInline = Boolean(process.env.VERCEL) || process.env.CHAT_VOICE_INLINE === '1';
  if (!preferInline) {
    try {
      const saved = saveVoiceBuffer(userId, buffer, ext);
      return {
        audioUrl: saved.relativeUrl,
        audioDuration: Math.round(duration * 10) / 10,
        audioFormat: saved.format,
        audioSize: saved.size,
      };
    } catch (diskError) {
      // eslint-disable-next-line no-console
      console.warn('Voice disk save failed, using inline audio', diskError?.message);
    }
  }

  return {
    audioUrl: toDataUrl(buffer, ext, mime),
    audioDuration: Math.round(duration * 10) / 10,
    audioFormat: ext || 'm4a',
    audioSize: buffer.length,
  };
};

module.exports = {
  MAX_DURATION_SEC,
  MAX_BYTES,
  absolutizeAudioUrl,
  uploadVoiceFromPayload,
};
