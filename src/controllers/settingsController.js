const User = require('../models/User');
const { success, failure } = require('../utils/apiResponse');
const { normalizePrefs, DEFAULT_PREFS } = require('../services/richNotificationService');
const { currentSubscription, isEligible } = require('../services/platformService');
const { isPaidPlan, planLabel } = require('../services/matchPreferences');

const DEFAULT_PRIVACY = {
  hideAppPreview: true,
  showLastActive: true,
  shareProfileEnabled: true,
  screenshotProtection: false,
  profileVisibleInDiscover: true,
};

const DEFAULT_DISCOVERY = {
  ageMin: 18,
  ageMax: 55,
  distanceKm: 100,
  gender: 'Everyone',
  hopingToMeet: [],
  intention: 'Any',
  drinking: 'Any',
  smoking: 'Any',
  religion: 'Any',
  sexuality: 'Any',
  languages: [],
  city: '',
  education: '',
  occupation: '',
  originLat: null,
  originLng: null,
  ageDealbreaker: false,
};

const getSettings = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).lean();
    const subscription = await currentSubscription(req.user._id);
    return success(res, {
      message: 'Settings loaded',
      data: {
        account: {
          email: user?.email || '',
          phone: user?.phone || '',
          status: user?.status || 'active',
          paused: user?.status === 'paused',
          pausedAt: user?.pausedAt || null,
        },
        privacySettings: { ...DEFAULT_PRIVACY, ...(user?.privacySettings || {}) },
        discoverySettings: { ...DEFAULT_DISCOVERY, ...(user?.discoverySettings || {}) },
        notificationPrefs: normalizePrefs(user?.notificationPrefs),
        notificationDefaults: DEFAULT_PREFS,
        membership: {
          planId: subscription?.planId || null,
          planName: subscription?.planName || planLabel(subscription?.planId) || '',
          status: subscription?.status || 'free',
          expiresAt: subscription?.expiresAt || null,
          eligible: Boolean(subscription && isEligible(subscription)),
          paid: Boolean(subscription && isEligible(subscription) && isPaidPlan(subscription.planId)),
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

const patchPrivacy = async (req, res, next) => {
  try {
    const patch = {};
    for (const key of Object.keys(DEFAULT_PRIVACY)) {
      if (req.body?.[key] != null) patch[`privacySettings.${key}`] = Boolean(req.body[key]);
    }
    if (!Object.keys(patch).length) {
      return failure(res, { message: 'No privacy fields provided', statusCode: 400 });
    }
    const user = await User.findByIdAndUpdate(req.user._id, { $set: patch }, { new: true }).lean();
    return success(res, {
      message: 'Privacy settings saved',
      data: { privacySettings: { ...DEFAULT_PRIVACY, ...(user?.privacySettings || {}) } },
    });
  } catch (error) {
    return next(error);
  }
};

const patchDiscovery = async (req, res, next) => {
  try {
    const patch = {};
    if (req.body?.ageMin != null) patch['discoverySettings.ageMin'] = Math.max(18, Number(req.body.ageMin) || 18);
    if (req.body?.ageMax != null) patch['discoverySettings.ageMax'] = Math.min(99, Number(req.body.ageMax) || 55);
    if (req.body?.distanceKm != null) {
      patch['discoverySettings.distanceKm'] = Math.max(1, Math.min(500, Number(req.body.distanceKm) || 100));
    }
    if (req.body?.gender != null) patch['discoverySettings.gender'] = String(req.body.gender);
    if (req.body?.hopingToMeet != null) {
      const list = Array.isArray(req.body.hopingToMeet)
        ? req.body.hopingToMeet
        : String(req.body.hopingToMeet).split(',');
      patch['discoverySettings.hopingToMeet'] = list.map((row) => String(row).trim()).filter(Boolean);
    }
    if (req.body?.intention != null) patch['discoverySettings.intention'] = String(req.body.intention);
    if (req.body?.drinking != null) patch['discoverySettings.drinking'] = String(req.body.drinking);
    if (req.body?.smoking != null) patch['discoverySettings.smoking'] = String(req.body.smoking);
    if (req.body?.religion != null) patch['discoverySettings.religion'] = String(req.body.religion);
    if (req.body?.sexuality != null) patch['discoverySettings.sexuality'] = String(req.body.sexuality);
    if (req.body?.languages != null) {
      const list = Array.isArray(req.body.languages)
        ? req.body.languages
        : String(req.body.languages).split(',');
      patch['discoverySettings.languages'] = list.map((row) => String(row).trim()).filter(Boolean);
    }
    if (req.body?.city != null) patch['discoverySettings.city'] = String(req.body.city).trim();
    if (req.body?.education != null) patch['discoverySettings.education'] = String(req.body.education).trim();
    if (req.body?.occupation != null) patch['discoverySettings.occupation'] = String(req.body.occupation).trim();
    if (req.body?.originLat != null) {
      const lat = Number(req.body.originLat);
      patch['discoverySettings.originLat'] = Number.isFinite(lat) ? lat : null;
    }
    if (req.body?.originLng != null) {
      const lng = Number(req.body.originLng);
      patch['discoverySettings.originLng'] = Number.isFinite(lng) ? lng : null;
    }
    if (req.body?.ageDealbreaker != null) {
      patch['discoverySettings.ageDealbreaker'] = Boolean(req.body.ageDealbreaker);
    }
    const user = await User.findByIdAndUpdate(req.user._id, { $set: patch }, { new: true }).lean();
    return success(res, {
      message: 'Discovery settings saved',
      data: { discoverySettings: { ...DEFAULT_DISCOVERY, ...(user?.discoverySettings || {}) } },
    });
  } catch (error) {
    return next(error);
  }
};

const patchPause = async (req, res, next) => {
  try {
    const paused = Boolean(req.body?.paused);
    const user = await User.findByIdAndUpdate(
      req.user._id,
      {
        $set: {
          status: paused ? 'paused' : 'active',
          pausedAt: paused ? new Date() : null,
          'privacySettings.profileVisibleInDiscover': !paused,
        },
      },
      { new: true },
    ).lean();
    return success(res, {
      message: paused
        ? 'Profile paused — you won’t appear in Discover'
        : 'Profile resumed — you’re visible in Discover again',
      data: {
        account: {
          status: user.status,
          paused: user.status === 'paused',
          pausedAt: user.pausedAt,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

const DELETE_REASONS = [
  'found_someone',
  'not_meeting_people',
  'too_many_notifications',
  'privacy',
  'taking_break',
  'other',
];

const deleteAccount = async (req, res, next) => {
  try {
    const confirm = String(req.body?.confirm || '');
    if (confirm !== 'DELETE') {
      return failure(res, {
        message: 'Send confirm: "DELETE" to permanently close this account',
        statusCode: 400,
      });
    }
    const reason = String(req.body?.reason || '').trim();
    if (!DELETE_REASONS.includes(reason)) {
      return failure(res, {
        message: 'Choose a reason for leaving',
        statusCode: 400,
      });
    }
    const note = String(req.body?.note || '').trim().slice(0, 500);
    if (reason === 'other' && note.length < 3) {
      return failure(res, {
        message: 'Tell us a little more about why you’re leaving',
        statusCode: 400,
      });
    }
    await User.findByIdAndUpdate(req.user._id, {
      status: 'deleted',
      emailVerified: false,
      onboardingComplete: false,
      deletionReason: reason,
      deletionNote: note,
      deletedAt: new Date(),
      'privacySettings.profileVisibleInDiscover': false,
    });
    return success(res, {
      message: 'Account closed. Historical payments are retained as required.',
      data: { closed: true },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getSettings,
  patchPrivacy,
  patchDiscovery,
  patchPause,
  deleteAccount,
  DELETE_REASONS,
  DEFAULT_PRIVACY,
  DEFAULT_DISCOVERY,
};
