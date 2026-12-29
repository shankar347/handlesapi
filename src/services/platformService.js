const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Profile = require('../models/Profile');
const AppSetting = require('../models/AppSetting');
const Subscription = require('../models/Subscription');
const { genderBucket } = require('./matchPreferences');
const { PLANS } = require('./planSeedCatalog');
const packageCatalogService = require('./packageCatalogService');

const SETTINGS_KEY = 'platform';

/** @deprecated Prefer packageCatalogService.resolvePlan — kept for seed/legacy readers. */
const PAID_PLAN_IDS = new Set(
  Object.values(PLANS)
    .filter((plan) => plan.kind === 'subscription')
    .map((plan) => plan.id)
    .concat(['pro', 'premium', 'platinum']),
);

const DEFAULT_FREE_LIKES = {
  woman: 5,
  man: 5,
  nonbinary: 5,
  unknown: 5,
};

let ready = null;

const ensurePlatform = async () => {
  if (!ready) {
    ready = (async () => {
      await AppSetting.findOneAndUpdate(
        { key: SETTINGS_KEY },
        {
          $setOnInsert: {
            key: SETTINGS_KEY,
            freeLikeLimit: 5,
            freeLikeLimitWoman: 5,
            freeLikeLimitMan: 5,
            freeLikeReset: 'never',
            freeLikeResetDays: 5,
            trialDays: 7,
          },
        },
        { upsert: true },
      );
      const email = (process.env.ADMIN_EMAIL || 'admin@handlesapp.local').toLowerCase();
      const existing = await User.findOne({ email });
      if (!existing) {
        const legacy = await User.findOne({
          email: { $in: ['admin@hingeapp.local', 'admin@apphandles.local'] },
          role: 'admin',
        });
        if (legacy) {
          legacy.email = email;
          await legacy.save();
        } else {
          const passwordHash = await bcrypt.hash(process.env.ADMIN_PASSWORD || 'Phase1Shell!', 10);
          const admin = await User.create({
            email,
            passwordHash,
            role: 'admin',
            emailVerified: true,
            onboardingComplete: true,
          });
          await Profile.create({ userId: admin._id, name: 'Handles Admin' });
        }
      }
      await packageCatalogService.ensureSeeded();
    })().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
};

const RESET_MODES = ['never', 'daily', 'every_5_days', 'weekly', 'monthly', 'custom'];

const normalizeReset = (value) => {
  const mode = String(value || 'never').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (mode === 'day' || mode === 'everyday' || mode === 'every_day') return 'daily';
  if (mode === '5_days' || mode === 'five_days') return 'every_5_days';
  if (mode === 'week' || mode === 'every_week') return 'weekly';
  if (mode === 'month' || mode === 'every_month') return 'monthly';
  if (mode === 'lifetime' || mode === 'none') return 'never';
  return RESET_MODES.includes(mode) ? mode : 'never';
};

const periodStartedAt = (settings, now = new Date()) => {
  const mode = normalizeReset(settings?.freeLikeReset);
  if (mode === 'never') return null;
  const d = new Date(now);
  if (mode === 'daily') {
    d.setHours(0, 0, 0, 0);
    return d;
  }
  if (mode === 'weekly') {
    const diff = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - diff);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  if (mode === 'monthly') {
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }
  const days = mode === 'every_5_days' ? 5 : Math.max(1, Number(settings?.freeLikeResetDays) || 5);
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
};

const periodEndsAt = (settings, now = new Date()) => {
  const start = periodStartedAt(settings, now);
  if (!start) return null;
  const mode = normalizeReset(settings?.freeLikeReset);
  if (mode === 'daily') return new Date(start.getTime() + 24 * 60 * 60 * 1000);
  if (mode === 'weekly') return new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
  if (mode === 'monthly') return new Date(start.getFullYear(), start.getMonth() + 1, 1);
  const days = mode === 'every_5_days' ? 5 : Math.max(1, Number(settings?.freeLikeResetDays) || 5);
  return new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
};

const getSettings = async () => {
  await ensurePlatform();
  const doc = await AppSetting.findOne({ key: SETTINGS_KEY });
  const cap = (value, fallback) => Math.min(1000, Math.max(1, Number(value) || fallback));
  return {
    freeLikeLimit: cap(doc?.freeLikeLimit, 5),
    freeLikeLimitWoman: cap(doc?.freeLikeLimitWoman, DEFAULT_FREE_LIKES.woman),
    freeLikeLimitMan: cap(doc?.freeLikeLimitMan, DEFAULT_FREE_LIKES.man),
    freeLikeReset: normalizeReset(doc?.freeLikeReset),
    freeLikeResetDays: cap(doc?.freeLikeResetDays, 5),
    trialDays: Math.max(1, Number(doc?.trialDays) || 7),
    eliteEyebrow: String(doc?.eliteEyebrow || 'Handles Premium'),
    eliteTitle: String(doc?.eliteTitle || 'Connect with more meaningful matches'),
    eliteSubtitle: String(
      doc?.eliteSubtitle ||
        'Choose Plus, Premium, or Ultra — then pick weekly, monthly, or yearly billing. Prices and benefits come from your live catalog.',
    ),
  };
};

const freeLikeLimitForGender = (settings, gender) => {
  const bucket = genderBucket(gender);
  if (bucket === 'woman') return settings.freeLikeLimitWoman;
  if (bucket === 'man') return settings.freeLikeLimitMan;
  return settings.freeLikeLimit;
};

const freeLikeLimitForUser = async (userId) => {
  const [settings, profile] = await Promise.all([
    getSettings(),
    Profile.findOne({ userId }).select('gender').lean(),
  ]);
  return {
    settings,
    limit: freeLikeLimitForGender(settings, profile?.gender),
    gender: profile?.gender || '',
  };
};

const updateSettings = async (patch) => {
  await ensurePlatform();
  const next = {};
  const clamp = (value, label) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 1 || n > 1000) {
      const error = new Error(`${label} must be between 1 and 1000`);
      error.statusCode = 400;
      throw error;
    }
    return Math.floor(n);
  };
  if (patch.freeLikeLimit != null) next.freeLikeLimit = clamp(patch.freeLikeLimit, 'Free like limit');
  if (patch.freeLikeLimitWoman != null) {
    next.freeLikeLimitWoman = clamp(patch.freeLikeLimitWoman, 'Women free like limit');
  }
  if (patch.freeLikeLimitMan != null) {
    next.freeLikeLimitMan = clamp(patch.freeLikeLimitMan, 'Men free like limit');
  }
  if (patch.freeLikeReset != null) {
    next.freeLikeReset = normalizeReset(patch.freeLikeReset);
  }
  if (patch.freeLikeResetDays != null) {
    next.freeLikeResetDays = clamp(patch.freeLikeResetDays, 'Reset days');
  }
  if (patch.trialDays != null) {
    const days = Number(patch.trialDays);
    if (!Number.isFinite(days) || days < 1 || days > 90) {
      const error = new Error('Trial days must be between 1 and 90');
      error.statusCode = 400;
      throw error;
    }
    next.trialDays = Math.floor(days);
  }
  if (patch.eliteEyebrow != null) next.eliteEyebrow = String(patch.eliteEyebrow).trim().slice(0, 80);
  if (patch.eliteTitle != null) next.eliteTitle = String(patch.eliteTitle).trim().slice(0, 160);
  if (patch.eliteSubtitle != null) next.eliteSubtitle = String(patch.eliteSubtitle).trim().slice(0, 400);
  await AppSetting.updateOne({ key: SETTINGS_KEY }, { $set: next });
  return getSettings();
};

const daysUntil = (date, now = new Date()) => {
  const ms = new Date(date).getTime() - now.getTime();
  if (ms <= 0) return 0;
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
};

const isEligible = (subscription, now = new Date()) => {
  if (!subscription) return false;
  // Cancelled plans lose Elite features immediately — they are not "active".
  if (!['trial', 'active'].includes(subscription.status)) return false;
  return new Date(subscription.expiresAt).getTime() > now.getTime();
};

const currentSubscription = async (userId) => {
  const rows = await Subscription.find({ userId }).sort({ expiresAt: -1 }).limit(5);
  const live = rows.find((row) => isEligible(row));
  return live || rows[0] || null;
};

const startTrial = async (userId) => {
  const existing = await Subscription.findOne({ userId });
  if (existing) return existing;
  const { trialDays } = await getSettings();
  const startsAt = new Date();
  const expiresAt = new Date(startsAt.getTime() + trialDays * 24 * 60 * 60 * 1000);
  return Subscription.create({
    userId,
    planId: 'trial',
    planName: 'Free trial',
    status: 'trial',
    startsAt,
    expiresAt,
  });
};

module.exports = {
  PLANS,
  PAID_PLAN_IDS,
  DEFAULT_FREE_LIKES,
  ensurePlatform,
  getSettings,
  freeLikeLimitForGender,
  freeLikeLimitForUser,
  updateSettings,
  periodStartedAt,
  periodEndsAt,
  normalizeReset,
  daysUntil,
  isEligible,
  currentSubscription,
  startTrial,
};
