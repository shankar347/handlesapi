const crypto = require('crypto');
const Media = require('../models/Media');

const MAX_PHOTOS = 6;
const MAX_BYTES = 2_000_000;
// Photos are shared across devices and local/prod backends share one DB,
// so stored URLs always point at the deployed API.
const DEFAULT_MEDIA_ORIGIN = 'https://handlesapi.vercel.app';

const publicBaseUrl = () =>
  String(
    process.env.PUBLIC_API_URL ||
      process.env.API_PUBLIC_URL ||
      process.env.BACKEND_PUBLIC_URL ||
      '',
  ).replace(/\/$/, '');

const mediaOrigin = () =>
  String(process.env.MEDIA_PUBLIC_URL || DEFAULT_MEDIA_ORIGIN).replace(/\/$/, '');

const isDeviceLocalUri = (value) => /^(file|content|ph|assets-library):/i.test(String(value || '').trim());

const absolutize = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('file:') || raw.startsWith('content:')) return '';
  const base = publicBaseUrl();
  if (raw.startsWith('/')) return base ? `${base}${raw}` : raw;
  return base ? `${base}/${raw}` : raw;
};

const normalizePhotoList = (photos = [], primaryIndex = 0) => {
  const list = (Array.isArray(photos) ? photos : [])
    .map((item) => String(item || '').trim())
    .filter((item) => item && !isDeviceLocalUri(item))
    .slice(0, MAX_PHOTOS);
  let primary = Number(primaryIndex) || 0;
  if (primary < 0 || primary >= list.length) primary = 0;
  if (primary > 0 && list.length) {
    const [chosen] = list.splice(primary, 1);
    list.unshift(chosen);
    primary = 0;
  }
  return { photos: list, primaryPhotoIndex: primary };
};

const MIME_BY_EXT = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const saveProfilePhotoBuffer = async (userId, buffer, ext = 'jpg') => {
  const safeExt = String(ext).toLowerCase().replace('jpeg', 'jpg');
  const media = await Media.create({
    userId,
    kind: 'profile',
    mime: MIME_BY_EXT[safeExt] || 'image/jpeg',
    size: buffer.length,
    data: buffer,
  });
  return `${mediaOrigin()}/media/${media._id}`;
};

const decodeDataUrl = (input) => {
  const raw = String(input || '');
  const match = raw.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (match) {
    return {
      ext: match[1] === 'jpeg' ? 'jpg' : match[1],
      buffer: Buffer.from(match[2], 'base64'),
    };
  }
  // Plain base64
  return { ext: 'jpg', buffer: Buffer.from(raw.replace(/\s/g, ''), 'base64') };
};

const uploadPhotoFromPayload = async (userId, payload) => {
  const { ext, buffer } = decodeDataUrl(payload);
  if (!buffer?.length) {
    const error = new Error('Invalid image payload');
    error.statusCode = 400;
    throw error;
  }
  if (buffer.length > MAX_BYTES) {
    const error = new Error('Photo must be under 2 MB');
    error.statusCode = 400;
    throw error;
  }
  return saveProfilePhotoBuffer(userId, buffer, ext);
};

const newShareToken = () => crypto.randomBytes(16).toString('hex');

const sharePublicUrl = (token) => {
  const web =
    process.env.PUBLIC_WEB_URL ||
    process.env.PUBLIC_SHARE_URL ||
    publicBaseUrl() ||
    'https://handles.app';
  return `${String(web).replace(/\/$/, '')}/profile/share/${token}`;
};

const shareAppSchemeUrl = (token) => `handles://profile/share/${token}`;

module.exports = {
  MAX_PHOTOS,
  MAX_BYTES,
  isDeviceLocalUri,
  normalizePhotoList,
  uploadPhotoFromPayload,
  absolutize,
  newShareToken,
  sharePublicUrl,
  shareAppSchemeUrl,
  publicBaseUrl,
};
