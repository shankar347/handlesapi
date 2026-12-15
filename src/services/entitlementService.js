/**
 * Backend source of truth for premium feature access.
 * Feature keys align with SubscriptionPackage.features[].key when present.
 */
const { currentSubscription, isEligible } = require('./platformService');
const { isPaidPlan } = require('./matchPreferences');
const { resolvePlan, parseQuota } = require('./packageCatalogService');

const FEATURE = {
  SEE_LIKES: 'see_likes',
  UNLIMITED_LIKES: 'unlimited_likes',
  GREETINGS: 'greetings',
  ADVANCED_FILTERS: 'advanced_filters',
  UNDO: 'undo',
  INCOGNITO: 'incognito',
  BOOST: 'boost',
  PRIORITY: 'priority',
};

const paidEligible = async (userId) => {
  const subscription = await currentSubscription(userId);
  if (!subscription || !isEligible(subscription)) {
    return { ok: false, subscription: null, planId: null, package: null };
  }
  if (!isPaidPlan(subscription.planId)) {
    // Trial can bypass free-like caps elsewhere, but not paid-only features.
    return {
      ok: false,
      trial: subscription.status === 'trial',
      subscription,
      planId: subscription.planId,
      package: null,
    };
  }
  let pkg = null;
  try {
    pkg = await resolvePlan(subscription.planId, { forPurchase: false });
  } catch {
    pkg = null;
  }
  return { ok: true, subscription, planId: subscription.planId, package: pkg };
};

const featureEnabledOnPackage = (pkg, featureKey) => {
  if (!pkg || !featureKey) return false;
  const features = Array.isArray(pkg.features) ? pkg.features : [];
  const hit = features.find((f) => f?.key === featureKey);
  if (!hit) return null; // unknown in catalog — fall back to tier rules
  return hit.enabled !== false;
};

/**
 * Resolve whether a user can use a named feature.
 * Falls back to "any paid plan" for core dating features when catalog keys are absent.
 */
const hasFeature = async (userId, featureKey) => {
  const access = await paidEligible(userId);
  if (!access.ok) {
    return {
      allowed: false,
      reason: access.trial ? 'TRIAL_LIMITED' : 'SUBSCRIPTION_REQUIRED',
      subscription: access.subscription,
      planId: access.planId,
    };
  }

  const fromCatalog = featureEnabledOnPackage(access.package, featureKey);
  if (fromCatalog === false) {
    return {
      allowed: false,
      reason: 'FEATURE_DISABLED',
      subscription: access.subscription,
      planId: access.planId,
    };
  }
  if (fromCatalog === true) {
    return {
      allowed: true,
      subscription: access.subscription,
      planId: access.planId,
    };
  }

  // Default: paid members get see_likes / unlimited_likes / boost / filters.
  const paidDefaults = new Set([
    FEATURE.SEE_LIKES,
    FEATURE.UNLIMITED_LIKES,
    FEATURE.GREETINGS,
    FEATURE.ADVANCED_FILTERS,
    FEATURE.BOOST,
    FEATURE.UNDO,
  ]);
  return {
    allowed: paidDefaults.has(featureKey),
    subscription: access.subscription,
    planId: access.planId,
  };
};

const canSeeWhoLikedYou = (userId) => hasFeature(userId, FEATURE.SEE_LIKES);

const canSendGreetings = async (userId) => {
  const access = await paidEligible(userId);
  if (!access.ok) {
    return {
      allowed: false,
      reason: access.trial ? 'TRIAL_LIMITED' : 'SUBSCRIPTION_REQUIRED',
      subscription: access.subscription,
      planId: access.planId,
    };
  }
  const greetingLimit = parseQuota(access.package?.greetingLimit, -1);
  if (greetingLimit === 0) {
    return {
      allowed: false,
      reason: 'FEATURE_DISABLED',
      subscription: access.subscription,
      planId: access.planId,
    };
  }
  if (greetingLimit > 0) {
    return {
      allowed: true,
      subscription: access.subscription,
      planId: access.planId,
    };
  }
  return hasFeature(userId, FEATURE.GREETINGS);
};

module.exports = {
  FEATURE,
  hasFeature,
  canSeeWhoLikedYou,
  canSendGreetings,
  paidEligible,
};
