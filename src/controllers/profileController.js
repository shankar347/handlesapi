const Profile = require('../models/Profile');
const User = require('../models/User');
const { success, failure } = require('../utils/apiResponse');
const {
  MAX_PHOTOS,
  isDeviceLocalUri,
  normalizePhotoList,
  uploadPhotoFromPayload,
  uploadProfileVideoFromPayload,
  absolutize,
  rewriteMediaUrlForClient,
  newShareToken,
  sharePublicUrl,
  shareAppSchemeUrl,
} = require('../services/profileMediaService');
const { currentSubscription, isEligible } = require('../services/platformService');
const { isPaidPlan, planLabel } = require('../services/matchPreferences');
const {
  uploadVoiceFromPayload,
  absolutizeAudioUrl,
} = require('../services/chatAudioService');

const PROFILE_FIELDS = [
  'name',
  'birthday',
  'gender',
  'pronouns',
  'sexuality',
  'interestedIn',
  'city',
  'state',
  'lat',
  'lng',
  'intention',
  'height',
  'education',
  'occupation',
  'drinking',
  'smoking',
  'religion',
  'languages',
  'interests',
  'prompt',
  'bio',
  'photos',
  'primaryPhotoIndex',
  'prompts',
  'voicePromptTitle',
];

const ageFromBirthday = (birthday) => {
  if (!birthday) return null;
  const ms = Date.now() - new Date(birthday).getTime();
  if (Number.isNaN(ms)) return null;
  return Math.max(18, Math.floor(ms / (365.25 * 24 * 60 * 60 * 1000)));
};

const presentProfile = (profile, extras = {}) => {
  const photos = (profile.photos || []).map((p) => absolutize(p) || p);
  const primary = Math.min(
    Math.max(0, Number(profile.primaryPhotoIndex) || 0),
    Math.max(0, photos.length - 1),
  );
  const videoUrl =
    rewriteMediaUrlForClient(profile.profileVideoUrl) || profile.profileVideoUrl || '';
  const videoPoster =
    absolutize(profile.profileVideoPosterUrl) || profile.profileVideoPosterUrl || photos[0] || '';
  const voiceUrl = absolutizeAudioUrl(profile.voicePromptUrl) || profile.voicePromptUrl || '';

  return {
    ...profile,
    photos,
    primaryPhotoIndex: primary,
    primaryPhoto: photos[primary] || photos[0] || '',
    profileVideoUrl: videoUrl,
    profileVideoPosterUrl: videoPoster,
    videoUrl,
    videoPoster,
    voicePromptUrl: voiceUrl,
    voicePromptDuration: Number(profile.voicePromptDuration) || 0,
    voicePromptTitle: 'Hear my voice',
    age: ageFromBirthday(profile.birthday),
    ...extras,
  };
};

const ensureShareToken = async (profile) => {
  if (profile.shareToken) return profile;
  profile.shareToken = newShareToken();
  profile.shareEnabled = profile.shareEnabled !== false;
  await profile.save();
  return profile;
};

const getMyProfile = async (req, res, next) => {
  try {
    let profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    profile = await ensureShareToken(profile);
    const user = await User.findById(req.user._id)
      .select('status pausedAt privacySettings discoverySettings notificationPrefs email phone')
      .lean();
    const subscription = await currentSubscription(req.user._id);
    const eligible = Boolean(subscription && isEligible(subscription) && isPaidPlan(subscription.planId));
    return success(res, {
      message: 'Profile loaded',
      data: {
        profile: presentProfile(profile.toObject()),
        account: {
          status: user?.status || 'active',
          paused: user?.status === 'paused',
          pausedAt: user?.pausedAt || null,
          email: user?.email || '',
          phone: user?.phone || '',
        },
        privacySettings: user?.privacySettings || {},
        discoverySettings: user?.discoverySettings || {},
        notificationPrefs: user?.notificationPrefs || {},
        membership: {
          eligible,
          planId: subscription?.planId || null,
          planName: subscription?.planName || planLabel(subscription?.planId) || '',
          expiresAt: subscription?.expiresAt || null,
          status: subscription?.status || 'free',
        },
        share: {
          enabled: profile.shareEnabled !== false && user?.privacySettings?.shareProfileEnabled !== false,
          token: profile.shareToken,
          url: sharePublicUrl(profile.shareToken),
          appUrl: shareAppSchemeUrl(profile.shareToken),
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

const updateMyProfile = async (req, res, next) => {
  try {
    const updates = {};
    for (const key of PROFILE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, key)) {
        updates[key] = req.body[key];
      }
    }
    if (updates.birthday) updates.birthday = new Date(updates.birthday);
    if (updates.lat != null) {
      const lat = Number(updates.lat);
      updates.lat = Number.isFinite(lat) ? lat : null;
    }
    if (updates.lng != null) {
      const lng = Number(updates.lng);
      updates.lng = Number.isFinite(lng) ? lng : null;
    }
    if (typeof updates.languages === 'string') {
      updates.languages = updates.languages
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    }
    if (updates.photos) {
      const normalized = normalizePhotoList(updates.photos, updates.primaryPhotoIndex);
      if (normalized.photos.length > MAX_PHOTOS) {
        return failure(res, {
          message: `You can upload up to ${MAX_PHOTOS} photos`,
          statusCode: 400,
        });
      }
      updates.photos = normalized.photos;
      updates.primaryPhotoIndex = normalized.primaryPhotoIndex;
    }
    if (updates.prompts) {
      updates.prompts = (Array.isArray(updates.prompts) ? updates.prompts : [])
        .map((row, index) => ({
          question: String(row.question || row.prompt || '').trim().slice(0, 120),
          answer: String(row.answer || '').trim().slice(0, 500),
          order: Number.isFinite(Number(row.order)) ? Number(row.order) : index,
        }))
        .filter((row) => row.question && row.answer)
        .slice(0, 6);
    }

    const profile = await Profile.findOneAndUpdate(
      { userId: req.user._id },
      { $set: updates },
      { new: true, upsert: true },
    );

    const requiredDone =
      Boolean(profile.name) &&
      Boolean(profile.birthday) &&
      Boolean(profile.gender) &&
      Boolean(profile.city);

    if (requiredDone && !req.user.onboardingComplete) {
      await User.findByIdAndUpdate(req.user._id, { onboardingComplete: true });
    }

    const { scheduleDiscoverAnnounce } = require('../services/discoverAnnounceService');
    scheduleDiscoverAnnounce(req.user._id);

    return success(res, {
      message: 'Profile updated',
      data: {
        profile: presentProfile(profile.toObject()),
        onboardingComplete: requiredDone || req.user.onboardingComplete,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const uploadPhotos = async (req, res, next) => {
  try {
    const items = Array.isArray(req.body?.images)
      ? req.body.images
      : req.body?.imageBase64
        ? [req.body.imageBase64]
        : [];
    if (!items.length) {
      return failure(res, { message: 'Provide imageBase64 or images[]', statusCode: 400 });
    }

    let profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }

    const current = (profile.photos || []).filter((p) => !isDeviceLocalUri(p));
    const room = MAX_PHOTOS - current.length;
    if (room <= 0) {
      return failure(res, {
        message: `Maximum of ${MAX_PHOTOS} photos reached`,
        statusCode: 400,
      });
    }

    const uploaded = [];
    for (const item of items.slice(0, room)) {
      uploaded.push(await uploadPhotoFromPayload(req.user._id, item));
    }
    profile.photos = [...current, ...uploaded].slice(0, MAX_PHOTOS);
    if (!profile.photos.length) profile.primaryPhotoIndex = 0;
    await profile.save();

    const { scheduleDiscoverAnnounce } = require('../services/discoverAnnounceService');
    scheduleDiscoverAnnounce(req.user._id);

    return success(res, {
      message: 'Photos uploaded',
      statusCode: 201,
      data: { profile: presentProfile(profile.toObject()), uploaded },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

// Stores one image and returns its URL without touching the profile;
// the client then saves the final ordered list via PATCH /profile/me.
const uploadPhotoOnly = async (req, res, next) => {
  try {
    const payload = req.body?.imageBase64;
    if (!payload) {
      return failure(res, { message: 'Provide imageBase64', statusCode: 400 });
    }
    const url = await uploadPhotoFromPayload(req.user._id, payload);
    return success(res, { message: 'Photo uploaded', statusCode: 201, data: { url } });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

const deletePhoto = async (req, res, next) => {
  try {
    const index = Number(req.params.photoId);
    const profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    if (!Number.isInteger(index) || index < 0 || index >= (profile.photos || []).length) {
      return failure(res, { message: 'Photo not found', statusCode: 404 });
    }
    profile.photos.splice(index, 1);
    if (profile.primaryPhotoIndex >= profile.photos.length) {
      profile.primaryPhotoIndex = 0;
    }
    await profile.save();
    return success(res, {
      message: 'Photo removed',
      data: { profile: presentProfile(profile.toObject()) },
    });
  } catch (error) {
    return next(error);
  }
};

const reorderPhotos = async (req, res, next) => {
  try {
    const order = Array.isArray(req.body?.order) ? req.body.order.map(Number) : null;
    const photos = Array.isArray(req.body?.photos) ? req.body.photos : null;
    const profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    if (photos) {
      const normalized = normalizePhotoList(photos, req.body?.primaryPhotoIndex);
      profile.photos = normalized.photos;
      profile.primaryPhotoIndex = normalized.primaryPhotoIndex;
    } else if (order && order.length === profile.photos.length) {
      const next = order.map((i) => profile.photos[i]).filter(Boolean);
      if (next.length !== profile.photos.length) {
        return failure(res, { message: 'Invalid photo order', statusCode: 400 });
      }
      profile.photos = next;
      profile.primaryPhotoIndex = 0;
    } else {
      return failure(res, { message: 'Provide photos[] or order[]', statusCode: 400 });
    }
    await profile.save();
    return success(res, {
      message: 'Photos reordered',
      data: { profile: presentProfile(profile.toObject()) },
    });
  } catch (error) {
    return next(error);
  }
};

const setPrimaryPhoto = async (req, res, next) => {
  try {
    const index = Number(req.params.photoId);
    const profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    if (!Number.isInteger(index) || index < 0 || index >= (profile.photos || []).length) {
      return failure(res, { message: 'Photo not found', statusCode: 404 });
    }
    const normalized = normalizePhotoList(profile.photos, index);
    profile.photos = normalized.photos;
    profile.primaryPhotoIndex = 0;
    await profile.save();
    return success(res, {
      message: 'Primary photo updated',
      data: { profile: presentProfile(profile.toObject()) },
    });
  } catch (error) {
    return next(error);
  }
};

const createOrGetShareLink = async (req, res, next) => {
  try {
    let profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    const user = await User.findById(req.user._id).select('status privacySettings').lean();
    if (user?.status === 'banned') {
      return failure(res, { message: 'Account unavailable', statusCode: 403 });
    }
    const regenerate = Boolean(req.body?.regenerate);
    if (regenerate || !profile.shareToken) {
      profile.shareToken = newShareToken();
      profile.shareRegeneratedAt = new Date();
    }
    if (req.body?.enabled != null) {
      profile.shareEnabled = Boolean(req.body.enabled);
    } else {
      profile.shareEnabled = true;
    }
    await profile.save();
    if (req.body?.enabled != null) {
      await User.findByIdAndUpdate(req.user._id, {
        'privacySettings.shareProfileEnabled': Boolean(req.body.enabled),
      });
    }
    return success(res, {
      message: 'Share link ready',
      data: {
        share: {
          enabled: profile.shareEnabled,
          token: profile.shareToken,
          url: sharePublicUrl(profile.shareToken),
          appUrl: shareAppSchemeUrl(profile.shareToken),
          message: `Check out my profile on Handles 💚\nLet's connect!\n${sharePublicUrl(profile.shareToken)}`,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

const patchShareStatus = async (req, res, next) => {
  try {
    const profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    if (req.body?.enabled != null) {
      profile.shareEnabled = Boolean(req.body.enabled);
      await User.findByIdAndUpdate(req.user._id, {
        'privacySettings.shareProfileEnabled': Boolean(req.body.enabled),
      });
    }
    if (req.body?.regenerate) {
      profile.shareToken = newShareToken();
      profile.shareRegeneratedAt = new Date();
    }
    await ensureShareToken(profile);
    await profile.save();
    return success(res, {
      message: 'Share settings updated',
      data: {
        share: {
          enabled: profile.shareEnabled,
          token: profile.shareToken,
          url: sharePublicUrl(profile.shareToken),
          appUrl: shareAppSchemeUrl(profile.shareToken),
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

/** Public JSON for shared profile (no auth). */
const getSharedProfile = async (req, res, next) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 16) {
      return failure(res, { message: 'Invalid share link', statusCode: 404 });
    }
    const profile = await Profile.findOne({ shareToken: token, shareEnabled: true }).lean();
    if (!profile) {
      return failure(res, { message: 'This profile is unavailable', statusCode: 404 });
    }
    const user = await User.findById(profile.userId).select('status privacySettings').lean();
    if (!user || user.status === 'banned' || user.privacySettings?.shareProfileEnabled === false) {
      return failure(res, { message: 'This profile is unavailable', statusCode: 404 });
    }
    const photos = (profile.photos || []).map((p) => absolutize(p) || p).filter(Boolean);
    const primary = photos[profile.primaryPhotoIndex] || photos[0] || '';
    return success(res, {
      message: 'Shared profile',
      data: {
        profile: {
          name: profile.name || 'Handles member',
          age: ageFromBirthday(profile.birthday),
          city: profile.city || '',
          intention: profile.intention || '',
          bio: profile.bio || '',
          interests: (profile.interests || []).slice(0, 5),
          prompts: (profile.prompts || []).slice(0, 3),
          prompt: profile.prompt || '',
          primaryPhoto: primary,
          photos: photos.slice(0, 3),
          faceVerified: Boolean(profile.faceVerified),
        },
        appUrl: shareAppSchemeUrl(token),
        installUrl: process.env.PUBLIC_INSTALL_URL || 'https://handles.app/download',
      },
    });
  } catch (error) {
    return next(error);
  }
};

/** Simple HTML preview for browsers / Universal Links fallback. */
const renderSharedProfilePage = async (req, res, next) => {
  try {
    const token = String(req.params.token || '').trim();
    const profile = await Profile.findOne({ shareToken: token, shareEnabled: true }).lean();
    const user = profile
      ? await User.findById(profile.userId).select('status privacySettings').lean()
      : null;
    if (
      !profile ||
      !user ||
      user.status === 'banned' ||
      user.privacySettings?.shareProfileEnabled === false
    ) {
      res.status(404).type('html').send(`<!doctype html><html><body style="font-family:system-ui;padding:40px;background:#fff;color:#1E212D">
        <h1>Profile unavailable</h1><p>This Handles share link is private or no longer active.</p>
        <a href="${process.env.PUBLIC_INSTALL_URL || 'https://handles.app/download'}">Get the app</a>
      </body></html>`);
      return;
    }
    const photos = (profile.photos || []).map((p) => absolutize(p) || p).filter(Boolean);
    const photo = photos[profile.primaryPhotoIndex] || photos[0] || '';
    const name = profile.name || 'Handles member';
    const age = ageFromBirthday(profile.birthday);
    const blurb = (profile.bio || profile.prompt || 'Meet someone new on Handles.').slice(0, 160);
    const appUrl = shareAppSchemeUrl(token);
    const install = process.env.PUBLIC_INSTALL_URL || 'https://handles.app/download';
    res.type('html').send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${name} on Handles</title>
<meta property="og:title" content="${name} on Handles"/>
<meta property="og:description" content="${blurb.replace(/"/g, "'")}"/>
${photo ? `<meta property="og:image" content="${photo}"/>` : ''}
<style>
  body{margin:0;font-family:Georgia,serif;background:#FBF8F3;color:#1A1C1E}
  .wrap{max-width:420px;margin:0 auto;padding:32px 20px 48px}
  .card{background:#fff;border:1px solid rgba(30,33,45,.12);border-radius:18px;overflow:hidden}
  img{width:100%;aspect-ratio:4/5;object-fit:cover;display:block;background:#EEF1F2}
  .body{padding:20px}
  h1{font-size:28px;margin:0 0 8px;letter-spacing:-.4px}
  p{line-height:1.45;color:rgba(30,33,45,.7)}
  .cta{display:block;margin-top:18px;text-align:center;background:#00ABBB;color:#fff;text-decoration:none;padding:14px 18px;border-radius:14px;font-family:system-ui;font-weight:600}
  .sec{display:block;margin-top:10px;text-align:center;color:#00ABBB;font-family:system-ui}
</style></head>
<body><div class="wrap"><div class="card">
${photo ? `<img src="${photo}" alt="${name}"/>` : '<div style="height:220px;background:#E8F7F8"></div>'}
<div class="body">
<h1>${name}${age ? `, ${age}` : ''}</h1>
<p>${profile.city ? `${profile.city} · ` : ''}${profile.intention || 'Open to connecting'}</p>
<p>${blurb}</p>
<a class="cta" href="${appUrl}">Open in Handles</a>
<a class="sec" href="${install}">Get the app</a>
</div></div></div>
<script>setTimeout(function(){window.location.href="${appUrl}"},800);</script>
</body></html>`);
  } catch (error) {
    return next(error);
  }
};

const uploadProfileVideo = async (req, res, next) => {
  try {
    const payload = req.body?.videoBase64 || req.body?.video;
    if (!payload) {
      return failure(res, { message: 'Provide videoBase64', statusCode: 400 });
    }
    let profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    const uploaded = await uploadProfileVideoFromPayload(req.user._id, payload);
    const url = uploaded?.url || '';
    let poster =
      uploaded?.posterUrl || profile.profileVideoPosterUrl || profile.photos?.[0] || '';
    if (req.body?.posterBase64) {
      poster = await uploadPhotoFromPayload(req.user._id, req.body.posterBase64);
    }
    profile.profileVideoUrl = url;
    profile.profileVideoPosterUrl = poster;
    await profile.save();
    return success(res, {
      message: 'Profile video saved',
      statusCode: 201,
      data: { profile: presentProfile(profile.toObject()) },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

const deleteProfileVideo = async (req, res, next) => {
  try {
    const profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    profile.profileVideoUrl = '';
    profile.profileVideoPosterUrl = '';
    await profile.save();
    return success(res, {
      message: 'Profile video removed',
      data: { profile: presentProfile(profile.toObject()) },
    });
  } catch (error) {
    return next(error);
  }
};

const uploadProfileVoice = async (req, res, next) => {
  try {
    const audioPayload = req.body?.audioBase64 || req.body?.audio;
    if (!audioPayload) {
      return failure(res, { message: 'Provide audioBase64', statusCode: 400 });
    }
    let profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    const duration = Number(req.body?.audioDuration ?? req.body?.duration);
    const saved = uploadVoiceFromPayload(req.user._id, audioPayload, {
      duration,
      format: req.body?.audioFormat || req.body?.format || 'm4a',
    });
    profile.voicePromptUrl = absolutizeAudioUrl(saved.audioUrl);
    profile.voicePromptDuration = duration;
    if (req.body?.title) {
      profile.voicePromptTitle = String(req.body.title).trim().slice(0, 120);
    } else if (!profile.voicePromptTitle) {
      profile.voicePromptTitle = 'Hear my voice';
    }
    await profile.save();
    return success(res, {
      message: 'Voice prompt saved',
      statusCode: 201,
      data: { profile: presentProfile(profile.toObject()) },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, {
        message: error.message,
        statusCode: error.statusCode,
        data: { code: error.code || null },
      });
    }
    return next(error);
  }
};

const deleteProfileVoice = async (req, res, next) => {
  try {
    const profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    profile.voicePromptUrl = '';
    profile.voicePromptDuration = 0;
    await profile.save();
    return success(res, {
      message: 'Voice prompt removed',
      data: { profile: presentProfile(profile.toObject()) },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getMyProfile,
  updateMyProfile,
  uploadPhotos,
  uploadPhotoOnly,
  deletePhoto,
  reorderPhotos,
  setPrimaryPhoto,
  uploadProfileVideo,
  deleteProfileVideo,
  uploadProfileVoice,
  deleteProfileVoice,
  createOrGetShareLink,
  patchShareStatus,
  getSharedProfile,
  renderSharedProfilePage,
};
