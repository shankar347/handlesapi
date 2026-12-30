const { v2: cloudinary } = require('cloudinary');

let configured = false;

const trim = (value) => String(value || '').trim();

const readConfig = () => ({
  cloud_name: trim(process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_NAME),
  api_key: trim(process.env.CLOUDINARY_API_KEY || process.env.CLOUDINARY_APIKEY),
  api_secret: trim(process.env.CLOUDINARY_API_SECRET || process.env.CLOUDINARY_APIKEYSECRET),
});

const ensureCloudinary = () => {
  if (configured) return true;
  const { cloud_name, api_key, api_secret } = readConfig();
  if (!cloud_name || !api_key || !api_secret) return false;
  cloudinary.config({
    cloud_name,
    api_key,
    api_secret,
    secure: true,
  });
  configured = true;
  return true;
};

const isCloudinaryEnabled = () => ensureCloudinary();

const isCloudinaryUrl = (value) => /res\.cloudinary\.com/i.test(String(value || ''));

const stripMediaExtension = (publicId) =>
  String(publicId || '')
    .trim()
    .replace(/\.(mp4|mov|webm|3gp|m4v)$/i, '');

const FEED_PHOTO_TRANSFORM = 'f_jpg,q_auto:good,w_1080,c_limit,fl_progressive';

/** Delivery URL Android can decode fast — JPEG, capped width. */
const feedPhotoUrl = (url) => {
  const raw = normalizeCloudinaryAssetUrl(url);
  if (!raw || !isCloudinaryUrl(raw)) return raw;
  if (/\/video\/upload\//i.test(raw)) return raw;
  if (/\/upload\/(?:[^/]*f_jpg|[^/]*w_\d+)/i.test(raw)) return raw;
  if (raw.includes('/image/upload/')) {
    return raw.replace('/image/upload/', `/image/upload/${FEED_PHOTO_TRANSFORM}/`);
  }
  if (raw.includes('/upload/')) {
    return raw.replace('/upload/', `/upload/${FEED_PHOTO_TRANSFORM}/`);
  }
  return raw;
};

/** Fixes legacy URLs like .../clip.mp4.mp4 from public_id ending in .mp4 */
const normalizeCloudinaryAssetUrl = (url) => {
  const raw = String(url || '').trim();
  if (!raw) return '';
  const [path, query] = raw.split('?');
  const fixed = path
    .replace(/(\.mp4){2,}$/gi, '.mp4')
    .replace(/(\.mov){2,}$/gi, '.mov')
    .replace(/(\.webm){2,}$/gi, '.webm');
  return query ? `${fixed}?${query}` : fixed;
};

/** Canonical MP4 delivery URL (no duplicate extension in path). */
const buildVideoDeliveryUrl = (uploadResult) => {
  if (!uploadResult) return '';
  if (!ensureCloudinary()) {
    return normalizeCloudinaryAssetUrl(uploadResult.secure_url || '');
  }
  const publicId = stripMediaExtension(uploadResult.public_id);
  if (!publicId) {
    return normalizeCloudinaryAssetUrl(uploadResult.secure_url || '');
  }
  return cloudinary.url(publicId, {
    resource_type: 'video',
    format: 'mp4',
    secure: true,
    version: uploadResult.version,
  });
};

const uploadBuffer = (buffer, options = {}) =>
  new Promise((resolve, reject) => {
    if (!ensureCloudinary()) {
      const error = new Error('Cloudinary is not configured');
      error.statusCode = 503;
      reject(error);
      return;
    }
    const resourceType = options.resource_type || 'image';
    const publicId = stripMediaExtension(options.public_id);
    const uploadOptions = {
      folder: options.folder || 'handles',
      resource_type: resourceType,
      public_id: publicId,
      overwrite: Boolean(options.overwrite),
      invalidate: false,
    };
    if (resourceType === 'video') {
      uploadOptions.format = 'mp4';
    }
    const stream = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
      if (error) {
        const raw = String(error.message || error.error?.message || 'Photo upload failed');
        const authFail = error.http_code === 401 || /cloud_name|invalid/i.test(raw);
        const wrapped = new Error(
          authFail
            ? 'Photo upload is unavailable right now. Try again in a moment.'
            : 'Could not upload that photo. Try a smaller image.',
        );
        wrapped.statusCode = authFail ? 503 : 502;
        reject(wrapped);
        return;
      }
      resolve(result);
    });
    stream.end(buffer);
  });

/** JPG frame ~1s into a hosted Cloudinary video (profile poster). */
const videoPosterUrl = (publicId) => {
  const id = stripMediaExtension(publicId);
  if (!ensureCloudinary() || !id) return '';
  return cloudinary.url(id, {
    resource_type: 'video',
    format: 'jpg',
    secure: true,
    transformation: [
      { start_offset: '1' },
      { width: 720, height: 900, crop: 'fill', gravity: 'auto' },
    ],
  });
};

module.exports = {
  isCloudinaryEnabled,
  isCloudinaryUrl,
  normalizeCloudinaryAssetUrl,
  feedPhotoUrl,
  buildVideoDeliveryUrl,
  uploadBuffer,
  videoPosterUrl,
};