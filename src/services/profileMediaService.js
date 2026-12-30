const crypto = require('crypto');
const Media = require('../models/Media');
const {
  isCloudinaryEnabled,
  isCloudinaryUrl,
  normalizeCloudinaryAssetUrl,
  feedPhotoUrl,
  buildVideoDeliveryUrl,
  uploadBuffer,
  videoPosterUrl,
} = require('./cloudinaryService');

const MAX_PHOTOS = 6;
const MAX_BYTES = 2_000_000;
const MAX_VIDEO_BYTES = 22_000_000;
const DEFAULT_MEDIA_ORIGIN = 'https://handlesapi.vercel.app';

const publicBaseUrl = () =>
  String(
    process.env.PUBLIC_API_URL ||
      process.env.API_PUBLIC_URL ||
      process.env.BACKEND_PUBLIC_URL ||
      '',
  ).replace(/\/$/, '');

const mediaOrigin = () => {
  const fromEnv = String(process.env.MEDIA_PUBLIC_URL || '').replace(/\/$/, '');
  if (fromEnv) return fromEnv;
  const base = publicBaseUrl();
  if (base) return base;
  if (process.env.NODE_ENV !== 'production' || process.env.VERCEL !== '1') {
    const port = process.env.PORT || 4000;
    return `http://127.0.0.1:${port}`;
  }
  return DEFAULT_MEDIA_ORIGIN;
};

const MEDIA_ID_PATH = /\/media\/[a-f0-9]{24}$/i;

/** Legacy Mongo /media URLs + Cloudinary pass-through. */
const rewriteMediaUrlForClient = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (isCloudinaryUrl(raw)) return feedPhotoUrl(raw);
  if (!MEDIA_ID_PATH.test(raw.split('?')[0])) {
    return absolutize(raw);
  }
  const path = raw.replace(/^https?:\/\/[^/]+/i, '');
  const origin = mediaOrigin();
  return origin ? `${origin}${path}` : path;
};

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

const userFolder = (userId, segment) => `handles/users/${userId}/${segment}`;

const saveProfilePhotoBuffer = async (userId, buffer, ext = 'jpg') => {
  if (isCloudinaryEnabled()) {
    const safeExt = String(ext).toLowerCase().replace('jpeg', 'jpg');
    const result = await uploadBuffer(buffer, {
      folder: userFolder(userId, 'photos'),
      resource_type: 'image',
      public_id: `photo-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    });
    return result.secure_url;
  }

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
  return { ext: 'jpg', buffer: Buffer.from(raw.replace(/\s/g, ''), 'base64') };
};

const decodeVideoDataUrl = (input) => {
  const raw = String(input || '');
  const match = raw.match(/^data:video\/([a-zA-Z0-9+.-]+);base64,(.+)$/i);
  if (match) {
    const ext = match[1] === 'quicktime' ? 'mov' : match[1].replace('jpeg', 'jpg');
    return {
      ext,
      mime: `video/${match[1]}`,
      buffer: Buffer.from(match[2], 'base64'),
    };
  }
  return { ext: 'mp4', mime: 'video/mp4', buffer: Buffer.from(raw.replace(/\s/g, ''), 'base64') };
};

const saveProfileVideoBuffer = async (userId, buffer, ext = 'mp4', mime = 'video/mp4') => {
  if (isCloudinaryEnabled()) {
    const safeExt = ['mp4', 'mov', 'webm', '3gp'].includes(String(ext).toLowerCase())
      ? String(ext).toLowerCase()
      : 'mp4';
    const result = await uploadBuffer(buffer, {
      folder: userFolder(userId, 'videos'),
      resource_type: 'video',
      public_id: `video-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    });
    const url = buildVideoDeliveryUrl(result);
    return {
      url: normalizeCloudinaryAssetUrl(url),
      posterUrl: videoPosterUrl(result.public_id),
    };
  }

  const media = await Media.create({
    userId,
    kind: 'profile_video',
    mime: mime || 'video/mp4',
    size: buffer.length,
    data: buffer,
  });
  return {
    url: `${mediaOrigin()}/media/${media._id}`,
    posterUrl: '',
  };
};

const uploadProfileVideoFromPayload = async (userId, payload) => {
  const { ext, buffer, mime } = decodeVideoDataUrl(payload);
  if (!buffer?.length) {
    const error = new Error('Invalid video payload');
    error.statusCode = 400;
    throw error;
  }
  if (buffer.length > MAX_VIDEO_BYTES) {
    const error = new Error('Profile video must be under 22 MB');
    error.statusCode = 400;
    throw error;
  }
  const safeExt = ['mp4', 'mov', 'webm', '3gp'].includes(String(ext).toLowerCase())
    ? String(ext).toLowerCase()
    : 'mp4';
  return saveProfileVideoBuffer(userId, buffer, safeExt, mime);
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

/** Face verification audit photo (optional). */
const uploadFacePhotoBuffer = async (userId, buffer) => {
  if (!buffer?.length) return '';
  if (isCloudinaryEnabled()) {
    const result = await uploadBuffer(buffer, {
      folder: userFolder(userId, 'face'),
      resource_type: 'image',
      public_id: `face-${Date.now()}`,
    });
    return result.secure_url;
  }
  return '';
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
  uploadProfileVideoFromPayload,
  uploadFacePhotoBuffer,
  MAX_VIDEO_BYTES,
  absolutize,
  rewriteMediaUrlForClient,
  isCloudinaryUrl,
  newShareToken,
  sharePublicUrl,
  shareAppSchemeUrl,
  publicBaseUrl,
};