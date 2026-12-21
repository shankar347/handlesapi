const SubscriptionPackage = require('../models/SubscriptionPackage');
const Subscription = require('../models/Subscription');
const { PLANS: SEED_PLANS } = require('./planSeedCatalog');

const DURATION_DAYS = { week: 7, month: 30, year: 365, once: 0 };
const DURATION_PERIOD = {
  week: 'per week',
  month: 'per month',
  year: 'per year',
  once: 'one-time',
};

/** In-memory plan map for hot purchase / entitlement paths. */
let planCache = new Map();
let packageCache = [];
let cacheReady = null;

const slugify = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

const defaultPeriodLabel = (duration) => DURATION_PERIOD[duration] || 'per period';

const defaultDays = (duration, days) => {
  if (Number.isFinite(Number(days)) && Number(days) >= 0) return Math.floor(Number(days));
  return DURATION_DAYS[duration] ?? 0;
};

/** -1 unlimited, 0 none, >0 cap. Missing values stay unlimited for existing plans. */
const parseQuota = (value, fallback = -1) => {
  if (value === '' || value == null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(-1, Math.round(n));
};

const clampDiscount = (value) => Math.max(0, Math.min(99, Math.round(Number(value) || 0)));

/** List price stays on the package; charged price is after the sale discount. */
const salePriceFrom = (price, discountPercent) => {
  const original = Math.max(1, Math.round(Number(price) || 0));
  const discount = clampDiscount(discountPercent);
  if (!discount) return original;
  return Math.max(1, Math.round((original * (100 - discount)) / 100));
};

const pricedDuration = (duration) => {
  const originalPrice = Math.max(1, Math.round(Number(duration?.price) || 0));
  const discountPercent = clampDiscount(duration?.discountPercent);
  const price = salePriceFrom(originalPrice, discountPercent);
  return { originalPrice, discountPercent, price, salePrice: price };
};

const toPurchasablePlan = (pkg, duration) => {
  if (!pkg || !duration) return null;
  const priced = pricedDuration(duration);
  return {
    id: duration.planId,
    kind: pkg.kind,
    tier: pkg.slug,
    packageId: String(pkg._id),
    name: pkg.name,
    price: priced.price,
    originalPrice: priced.originalPrice,
    days: defaultDays(duration.duration, duration.days),
    period: duration.periodLabel || defaultPeriodLabel(duration.duration),
    allowsLikes: pkg.kind === 'subscription',
    allowsChat: pkg.kind === 'subscription',
    badge: pkg.badge || '',
    tagline: pkg.subtitle || '',
    features: pkg.features || [],
    perks: (pkg.features || [])
      .filter((f) => f.enabled !== false)
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .map((f) => f.label),
    boostCount: pkg.kind === 'boost' ? Math.max(1, Number(pkg.boostCount) || 1) : 0,
    discountPercent: priced.discountPercent,
    displayOrder: Number(pkg.displayOrder) || 0,
    status: pkg.status,
    durationActive: duration.active !== false,
    likeLimit: parseQuota(duration.likeLimit, -1),
    greetingLimit: parseQuota(duration.greetingLimit, -1),
  };
};

const rebuildCache = (packages) => {
  packageCache = packages;
  const next = new Map();
  for (const pkg of packages) {
    for (const duration of pkg.durations || []) {
      if (!duration?.planId) continue;
      next.set(String(duration.planId), toPurchasablePlan(pkg, duration));
    }
  }
  planCache = next;
};

const loadCache = async () => {
  const packages = await SubscriptionPackage.find({ deletedAt: null })
    .sort({ displayOrder: 1, createdAt: 1 })
    .lean();
  rebuildCache(packages);
  return packages;
};

const refreshCache = async () => {
  cacheReady = loadCache().catch((error) => {
    cacheReady = null;
    throw error;
  });
  return cacheReady;
};

const ensureCache = async () => {
  if (!cacheReady) await refreshCache();
  return cacheReady;
};

const buildSeedPackages = () => {
  const byTier = {
    plus: {
      slug: 'plus',
      kind: 'subscription',
      name: 'Plus',
      description: 'A better way to discover meaningful connections.',
      subtitle: 'A better way to discover meaningful connections.',
      badge: '',
      displayOrder: 10,
      accentColor: '#5B6B73',
      ctaLabel: 'Continue with Plus',
      weight: 'accessible',
      lightOnDark: false,
      features: [
        { key: 'likes', label: 'Unlimited likes while subscribed', description: '', enabled: true, order: 1 },
        { key: 'who', label: 'See who liked you', description: '', enabled: true, order: 2 },
        { key: 'chat', label: 'Chat with mutual matches', description: '', enabled: true, order: 3 },
        { key: 'filters', label: 'Advanced preference filters', description: '', enabled: true, order: 4 },
      ],
      durations: [],
    },
    pro: {
      slug: 'pro',
      kind: 'subscription',
      name: 'Premium',
      description: 'More visibility, more control and better matches.',
      subtitle: 'More visibility, more control and better matches.',
      badge: 'Most popular',
      displayOrder: 20,
      accentColor: '#00ABBB',
      ctaLabel: 'Continue with Premium',
      weight: 'aspirational',
      lightOnDark: false,
      features: [
        { key: 'plus', label: 'Everything in Plus', description: '', enabled: true, order: 1 },
        { key: 'priority', label: 'Priority likes in Discover', description: '', enabled: true, order: 2 },
        { key: 'sticky', label: 'Filters that stick', description: '', enabled: true, order: 3 },
        { key: 'notify', label: 'Faster match notifications', description: '', enabled: true, order: 4 },
        { key: 'expire', label: 'See likes before they expire', description: '', enabled: true, order: 5 },
      ],
      durations: [],
    },
    premium: {
      slug: 'premium',
      kind: 'subscription',
      name: 'Ultra',
      description: 'The ultimate dating experience with exclusive privileges.',
      subtitle: 'The ultimate dating experience with exclusive privileges.',
      badge: '',
      displayOrder: 30,
      accentColor: '#2C3A3D',
      ctaLabel: 'Unlock Ultra',
      weight: 'exclusive',
      lightOnDark: true,
      features: [
        { key: 'premium', label: 'Everything in Premium', description: '', enabled: true, order: 1 },
        { key: 'top', label: 'Top placement in Discover', description: '', enabled: true, order: 2 },
        { key: 'undo', label: 'Undo last pass', description: '', enabled: true, order: 3 },
        { key: 'incognito', label: 'Incognito browsing', description: '', enabled: true, order: 4 },
        { key: 'support', label: 'Priority support', description: '', enabled: true, order: 5 },
      ],
      durations: [],
    },
  };

  for (const plan of Object.values(SEED_PLANS)) {
    if (plan.kind === 'boost') {
      continue;
    }
    const tier = plan.tier || String(plan.id).split('_')[0];
    const bucket = byTier[tier];
    if (!bucket) continue;
    const duration = String(plan.id).includes('weekly')
      ? 'week'
      : String(plan.id).includes('yearly')
        ? 'year'
        : 'month';
    bucket.durations.push({
      duration,
      planId: plan.id,
      price: plan.price,
      days: plan.days,
      discountPercent: 0,
      periodLabel: plan.period || defaultPeriodLabel(duration),
      active: true,
    });
    if (plan.badge && duration === 'month') bucket.badge = plan.badge;
    if (plan.badge && duration === 'year' && !bucket.badge) bucket.badge = plan.badge;
  }

  const boosts = Object.values(SEED_PLANS)
    .filter((plan) => plan.kind === 'boost')
    .map((plan, index) => ({
      slug: plan.id,
      kind: 'boost',
      name: plan.name,
      description: plan.tagline || '',
      subtitle: plan.tagline || '',
      badge: plan.badge || '',
      displayOrder: 100 + index,
      accentColor: '#00ABBB',
      ctaLabel: `Buy ${plan.name}`,
      weight: 'utility',
      lightOnDark: false,
      boostCount: plan.boostCount || 1,
      features: (plan.perks || []).map((label, order) => ({
        key: `perk_${order + 1}`,
        label,
        description: '',
        enabled: true,
        order: order + 1,
      })),
      durations: [
        {
          duration: 'once',
          planId: plan.id,
          price: plan.price,
          days: 0,
          discountPercent: 0,
          periodLabel: 'one-time',
          active: true,
        },
      ],
    }));

  return [...Object.values(byTier), ...boosts];
};

const ensureSeeded = async () => {
  await ensureCache();
  const existing = await SubscriptionPackage.find({ deletedAt: null })
    .select('slug kind')
    .lean();
  const seeds = buildSeedPackages();
  if (!existing.length) {
    await SubscriptionPackage.insertMany(seeds);
    return refreshCache();
  }
  // Fill any missing membership / boost categories so all tiers stay viewable.
  const have = new Set(existing.map((row) => row.slug));
  const missing = seeds.filter((seed) => !have.has(seed.slug));
  if (missing.length) {
    await SubscriptionPackage.insertMany(missing);
    return refreshCache();
  }
  return packageCache;
};

const findPlanConflict = async (planIds, excludePackageId = null) => {
  const ids = [...new Set((planIds || []).map((id) => String(id).trim()).filter(Boolean))];
  if (!ids.length) return null;
  const query = {
    deletedAt: null,
    'durations.planId': { $in: ids },
  };
  if (excludePackageId) query._id = { $ne: excludePackageId };
  const hit = await SubscriptionPackage.findOne(query).select('name slug durations.planId').lean();
  if (!hit) return null;
  const conflictId = (hit.durations || [])
    .map((d) => d.planId)
    .find((id) => ids.includes(id));
  return { packageName: hit.name, planId: conflictId };
};

const normalizeFeatures = (features = []) =>
  (Array.isArray(features) ? features : [])
    .map((feature, index) => ({
      key: slugify(feature.key || feature.label) || `feature_${index + 1}`,
      label: String(feature.label || '').trim(),
      description: String(feature.description || '').trim(),
      enabled: feature.enabled !== false,
      order: Number.isFinite(Number(feature.order)) ? Number(feature.order) : index + 1,
    }))
    .filter((feature) => feature.label);

const normalizeDurations = (durations = [], kind = 'subscription') => {
  const rows = Array.isArray(durations) ? durations : [];
  return rows
    .map((row) => {
      const duration =
        kind === 'boost'
          ? 'once'
          : ['week', 'month', 'year'].includes(row.duration)
            ? row.duration
            : null;
      if (!duration) return null;
      const planId = String(row.planId || '').trim();
      const price = Number(row.price);
      if (!planId || !Number.isFinite(price) || price < 1) return null;
      return {
        duration,
        planId,
        price: Math.round(price),
        days: defaultDays(duration, row.days),
        discountPercent: clampDiscount(row.discountPercent),
        periodLabel: String(row.periodLabel || defaultPeriodLabel(duration)).trim(),
        active: row.active !== false,
        likeLimit: parseQuota(row.likeLimit, -1),
        greetingLimit: parseQuota(row.greetingLimit, -1),
      };
    })
    .filter(Boolean);
};

const validatePackagePayload = (payload, { partial = false } = {}) => {
  const errors = [];
  if (!partial || payload.name != null) {
    if (!String(payload.name || '').trim()) errors.push('Package name is required');
  }
  if (!partial || payload.slug != null) {
    const slug = slugify(payload.slug || payload.name);
    if (!slug) errors.push('Package slug is required');
  }
  if (!partial || payload.kind != null) {
    if (!['subscription', 'boost'].includes(payload.kind || 'subscription')) {
      errors.push('Kind must be subscription or boost');
    }
  }
  if (!partial || payload.status != null) {
    if (!['active', 'inactive', 'archived'].includes(payload.status || 'active')) {
      errors.push('Invalid status');
    }
  }
  if (payload.durations) {
    const kind = payload.kind || 'subscription';
    const durations = normalizeDurations(payload.durations, kind);
    if (!durations.length) errors.push('At least one valid billing duration with price is required');
    const planIds = durations.map((d) => d.planId);
    if (new Set(planIds).size !== planIds.length) {
      errors.push('Duplicate plan IDs within the same package');
    }
  }
  if (payload.accentColor != null && payload.accentColor !== '') {
    if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(payload.accentColor).trim())) {
      errors.push('Accent color must be a hex value like #00ABBB');
    }
  }
  return errors;
};

const presentAdminPackage = (pkg) => {
  const activeDurations = (pkg.durations || []).filter((d) => d.active !== false).length;
  return {
    id: String(pkg._id),
    slug: pkg.slug,
    kind: pkg.kind,
    name: pkg.name,
    description: pkg.description || '',
    subtitle: pkg.subtitle || '',
    badge: pkg.badge || '',
    displayOrder: pkg.displayOrder,
    status: pkg.status,
    accentColor: pkg.accentColor || '#00ABBB',
    iconUrl: pkg.iconUrl || '',
    ctaLabel: pkg.ctaLabel || '',
    terms: pkg.terms || '',
    weight: pkg.weight || 'accessible',
    lightOnDark: Boolean(pkg.lightOnDark),
    boostCount: pkg.boostCount || 0,
    features: pkg.features || [],
    durations: (pkg.durations || []).map((d) => {
      const priced = pricedDuration(d);
      return {
        ...((d && typeof d.toObject === 'function' ? d.toObject() : d) || {}),
        price: priced.originalPrice,
        originalPrice: priced.originalPrice,
        salePrice: priced.salePrice,
        discountPercent: priced.discountPercent,
      };
    }),
    durationCount: (pkg.durations || []).length,
    activeDurationCount: activeDurations,
    createdAt: pkg.createdAt,
    updatedAt: pkg.updatedAt,
  };
};

const presentMobilePackage = (pkg) => ({
  id: String(pkg._id),
  slug: pkg.slug,
  kind: pkg.kind,
  name: pkg.name,
  description: pkg.description || '',
  subtitle: pkg.subtitle || '',
  badge: pkg.badge || '',
  displayOrder: pkg.displayOrder,
  accentColor: pkg.accentColor || '#00ABBB',
  iconUrl: pkg.iconUrl || '',
  ctaLabel: pkg.ctaLabel || (pkg.kind === 'boost' ? `Buy ${pkg.name}` : `Continue with ${pkg.name}`),
  terms: pkg.terms || '',
  weight: pkg.weight || 'accessible',
  lightOnDark: Boolean(pkg.lightOnDark),
  boostCount: pkg.boostCount || 0,
  features: (pkg.features || [])
    .filter((f) => f.enabled !== false)
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .map((f) => ({
      id: String(f._id || f.key || f.label),
      key: f.key,
      label: f.label,
      description: f.description || '',
      order: f.order || 0,
    })),
  durations: (pkg.durations || [])
    .filter((d) => d.active !== false)
    .map((d) => {
      const priced = pricedDuration(d);
      return {
        id: d.duration,
        planId: d.planId,
        price: priced.price,
        originalPrice: priced.originalPrice,
        salePrice: priced.salePrice,
        days: defaultDays(d.duration, d.days),
        discountPercent: priced.discountPercent,
        period: d.periodLabel || defaultPeriodLabel(d.duration),
        likeLimit: parseQuota(d.likeLimit, -1),
        greetingLimit: parseQuota(d.greetingLimit, -1),
        label:
          d.duration === 'week'
            ? 'Weekly'
            : d.duration === 'year'
              ? 'Yearly'
              : d.duration === 'once'
                ? 'One-time'
                : 'Monthly',
      };
    }),
});

/** Flat legacy plan rows for older clients / getMine.plans */
const presentLegacyPlans = (packages) => {
  const rows = [];
  for (const pkg of packages) {
    if (pkg.status !== 'active') continue;
    for (const duration of pkg.durations || []) {
      if (duration.active === false) continue;
      const plan = toPurchasablePlan(pkg, duration);
      if (plan) rows.push(plan);
    }
  }
  return rows;
};

const listPackagesAdmin = async ({ kind, status, q } = {}) => {
  await ensureSeeded();
  const filter = { deletedAt: null };
  if (kind) filter.kind = kind;
  if (status) filter.status = status;
  if (q) {
    const regex = new RegExp(String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: regex }, { slug: regex }, { badge: regex }];
  }
  const packages = await SubscriptionPackage.find(filter)
    .sort({ displayOrder: 1, createdAt: 1 })
    .lean();
  return packages.map(presentAdminPackage);
};

const getPackageAdmin = async (id) => {
  const pkg = await SubscriptionPackage.findOne({ _id: id, deletedAt: null }).lean();
  if (!pkg) {
    const error = new Error('Package not found');
    error.statusCode = 404;
    throw error;
  }
  return presentAdminPackage(pkg);
};

const listPackagesMobile = async () => {
  await ensureSeeded();
  const AppSetting = require('../models/AppSetting');
  const [packages, settings] = await Promise.all([
    SubscriptionPackage.find({
      deletedAt: null,
      status: 'active',
    })
      .sort({ displayOrder: 1, createdAt: 1 })
      .lean(),
    AppSetting.findOne({ key: 'platform' }).lean(),
  ]);
  const memberships = packages
    .filter((pkg) => pkg.kind === 'subscription')
    .map(presentMobilePackage)
    .filter((pkg) => pkg.durations.length > 0);
  const boosts = packages
    .filter((pkg) => pkg.kind === 'boost')
    .map(presentMobilePackage)
    .filter((pkg) => pkg.durations.length > 0);
  return {
    packages: memberships,
    boosts,
    plans: presentLegacyPlans(packages),
    page: {
      eyebrow: settings?.eliteEyebrow || 'Handles Premium',
      title: settings?.eliteTitle || 'Connect with more meaningful matches',
      subtitle:
        settings?.eliteSubtitle ||
        'Choose Plus, Premium, or Ultra — then pick weekly, monthly, or yearly billing. Prices and benefits come from your live catalog.',
    },
  };
};

const createPackage = async (payload) => {
  const errors = validatePackagePayload(payload);
  if (errors.length) {
    const error = new Error(errors[0]);
    error.statusCode = 400;
    error.details = errors;
    throw error;
  }
  const kind = payload.kind || 'subscription';
  const slug = slugify(payload.slug || payload.name);
  const existing = await SubscriptionPackage.findOne({ slug, deletedAt: null });
  if (existing) {
    const error = new Error(`Package slug "${slug}" already exists`);
    error.statusCode = 409;
    throw error;
  }
  const durations = normalizeDurations(payload.durations, kind);
  const conflict = await findPlanConflict(durations.map((d) => d.planId));
  if (conflict) {
    const error = new Error(
      `Plan ID "${conflict.planId}" is already used by ${conflict.packageName}`,
    );
    error.statusCode = 409;
    throw error;
  }
  const doc = await SubscriptionPackage.create({
    slug,
    kind,
    name: String(payload.name).trim(),
    description: String(payload.description || '').trim(),
    subtitle: String(payload.subtitle || payload.description || '').trim(),
    badge: String(payload.badge || '').trim(),
    displayOrder: Number.isFinite(Number(payload.displayOrder))
      ? Number(payload.displayOrder)
      : 100,
    status: payload.status || 'inactive',
    accentColor: String(payload.accentColor || '#00ABBB').trim(),
    iconUrl: String(payload.iconUrl || '').trim(),
    ctaLabel: String(payload.ctaLabel || '').trim(),
    terms: String(
      payload.terms ||
        'Auto-renews at the end of each period. Cancel anytime before renewal.',
    ).trim(),
    weight: payload.weight || (kind === 'boost' ? 'utility' : 'accessible'),
    lightOnDark: Boolean(payload.lightOnDark),
    boostCount: kind === 'boost' ? Math.max(1, Number(payload.boostCount) || 1) : 0,
    features: normalizeFeatures(payload.features),
    durations,
  });
  await refreshCache();
  return presentAdminPackage(doc.toObject());
};

const updatePackage = async (id, payload) => {
  const pkg = await SubscriptionPackage.findOne({ _id: id, deletedAt: null });
  if (!pkg) {
    const error = new Error('Package not found');
    error.statusCode = 404;
    throw error;
  }
  const merged = {
    name: payload.name ?? pkg.name,
    slug: payload.slug ?? pkg.slug,
    kind: payload.kind ?? pkg.kind,
    status: payload.status ?? pkg.status,
    durations: payload.durations ?? pkg.durations,
    accentColor: payload.accentColor ?? pkg.accentColor,
  };
  const errors = validatePackagePayload(merged, { partial: false });
  if (errors.length) {
    const error = new Error(errors[0]);
    error.statusCode = 400;
    error.details = errors;
    throw error;
  }

  if (payload.slug != null || payload.name != null) {
    const slug = slugify(payload.slug || pkg.slug || payload.name);
    const clash = await SubscriptionPackage.findOne({
      slug,
      deletedAt: null,
      _id: { $ne: pkg._id },
    });
    if (clash) {
      const error = new Error(`Package slug "${slug}" already exists`);
      error.statusCode = 409;
      throw error;
    }
    pkg.slug = slug;
  }

  if (payload.durations) {
    const durations = normalizeDurations(payload.durations, pkg.kind);
    const conflict = await findPlanConflict(
      durations.map((d) => d.planId),
      pkg._id,
    );
    if (conflict) {
      const error = new Error(
        `Plan ID "${conflict.planId}" is already used by ${conflict.packageName}`,
      );
      error.statusCode = 409;
      throw error;
    }
    pkg.durations = durations;
  }

  const assignable = [
    'name',
    'description',
    'subtitle',
    'badge',
    'displayOrder',
    'status',
    'accentColor',
    'iconUrl',
    'ctaLabel',
    'terms',
    'weight',
    'lightOnDark',
    'boostCount',
  ];
  for (const key of assignable) {
    if (payload[key] !== undefined) pkg[key] = payload[key];
  }
  if (payload.features) pkg.features = normalizeFeatures(payload.features);
  if (pkg.kind === 'boost') {
    pkg.boostCount = Math.max(1, Number(pkg.boostCount) || 1);
  }

  await pkg.save();
  await refreshCache();
  return presentAdminPackage(pkg.toObject());
};

const setPackageStatus = async (id, status) => {
  if (!['active', 'inactive', 'archived'].includes(status)) {
    const error = new Error('Invalid status');
    error.statusCode = 400;
    throw error;
  }
  return updatePackage(id, { status });
};

const deletePackage = async (id) => {
  const pkg = await SubscriptionPackage.findOne({ _id: id, deletedAt: null });
  if (!pkg) {
    const error = new Error('Package not found');
    error.statusCode = 404;
    throw error;
  }

  const planIds = (pkg.durations || []).map((d) => d.planId).filter(Boolean);
  const Payment = require('../models/Payment');
  const [activeSubs, historicalSubs, historicalPayments] = planIds.length
    ? await Promise.all([
        Subscription.countDocuments({
          planId: { $in: planIds },
          status: { $in: ['trial', 'active', 'cancelled'] },
          expiresAt: { $gt: new Date() },
        }),
        Subscription.countDocuments({ planId: { $in: planIds } }),
        Payment.countDocuments({ planId: { $in: planIds } }),
      ])
    : [0, 0, 0];

  if (activeSubs > 0 || historicalSubs > 0 || historicalPayments > 0) {
    // Soft archive — keep the document for history; block new purchases.
    pkg.status = 'archived';
    pkg.deletedAt = null;
    await pkg.save();
    await refreshCache();
    return {
      mode: 'archived',
      activeSubscribers: activeSubs,
      package: presentAdminPackage(pkg.toObject()),
    };
  }

  await SubscriptionPackage.deleteOne({ _id: pkg._id });
  await refreshCache();
  return { mode: 'deleted', activeSubscribers: 0, package: presentAdminPackage(pkg.toObject()) };
};

/**
 * Resolve a purchasable SKU.
 * @param {string} planId
 * @param {{ forPurchase?: boolean }} options forPurchase=true requires active package+duration
 */
const resolvePlan = async (planId, { forPurchase = true } = {}) => {
  await ensureSeeded();
  const id = String(planId || '').trim();
  if (!id) return null;

  let plan = planCache.get(id);
  if (!plan) {
    await refreshCache();
    plan = planCache.get(id);
  }
  if (!plan) {
    // Soft-deleted / archived still resolvable for verification / history.
    const archived = await SubscriptionPackage.findOne({
      'durations.planId': id,
    }).lean();
    if (!archived) return null;
    const duration = (archived.durations || []).find((d) => d.planId === id);
    plan = toPurchasablePlan(archived, duration);
  }

  if (!plan) return null;
  if (forPurchase) {
    if (plan.status !== 'active' || plan.durationActive === false) {
      const error = new Error('This package is not available for purchase');
      error.statusCode = 400;
      error.code = 'PACKAGE_UNAVAILABLE';
      throw error;
    }
  }
  return plan;
};

const getDashboardStats = async () => {
  await ensureSeeded();
  const [total, active, inactive, archived, activeSubscribers, revenue] = await Promise.all([
    SubscriptionPackage.countDocuments({ deletedAt: null }),
    SubscriptionPackage.countDocuments({ deletedAt: null, status: 'active' }),
    SubscriptionPackage.countDocuments({ deletedAt: null, status: 'inactive' }),
    SubscriptionPackage.countDocuments({
      $or: [{ status: 'archived' }, { deletedAt: { $ne: null } }],
    }),
    Subscription.countDocuments({
      status: { $in: ['active', 'cancelled'] },
      expiresAt: { $gt: new Date() },
      planId: { $ne: 'trial' },
    }),
    require('../models/Payment').aggregate([
      { $match: { status: 'paid' } },
      { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
  ]);
  return {
    totalPackages: total,
    activePackages: active,
    inactivePackages: inactive,
    archivedPackages: archived,
    activeSubscribers,
    revenueInr: revenue[0]?.total || 0,
    paidTransactions: revenue[0]?.count || 0,
  };
};

const isPaidPlanId = (planId) => {
  const id = String(planId || '').toLowerCase();
  if (!id || id === 'trial') return false;
  if (id.startsWith('boost_')) return false;
  const plan = planCache.get(id);
  if (plan) return plan.kind === 'subscription';
  // Legacy aliases + seed IDs before cache warms.
  return Boolean(SEED_PLANS[id] && SEED_PLANS[id].kind === 'subscription')
    || ['pro', 'premium', 'platinum'].includes(id);
};

module.exports = {
  ensureSeeded,
  refreshCache,
  ensureCache,
  listPackagesAdmin,
  getPackageAdmin,
  listPackagesMobile,
  createPackage,
  updatePackage,
  setPackageStatus,
  deletePackage,
  resolvePlan,
  getDashboardStats,
  isPaidPlanId,
  presentAdminPackage,
  slugify,
  parseQuota,
  clampDiscount,
  salePriceFrom,
  pricedDuration,
  DURATION_DAYS,
};
