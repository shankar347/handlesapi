/** Normalize gender / interestedIn labels from onboarding. */
const normalizeToken = (value = '') =>
  String(value)
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ');

const genderBucket = (gender = '') => {
  const g = normalizeToken(gender);
  if (!g) return 'unknown';
  if (g.includes('women') || g === 'woman' || g === 'female' || g === 'she') return 'woman';
  if (g.includes('men') || g === 'man' || g === 'male' || g === 'he') return 'man';
  if (g.includes('non') || g.includes('nb') || g.includes('other') || g.includes('self')) {
    return 'nonbinary';
  }
  return g;
};

const interestBuckets = (interestedIn = []) => {
  const list = Array.isArray(interestedIn) ? interestedIn : [interestedIn];
  const buckets = new Set();
  list.forEach((item) => {
    const t = normalizeToken(item);
    if (!t) return;
    if (t.includes('every') || t.includes('all') || t === 'anyone') {
      buckets.add('everyone');
      return;
    }
    if (t.includes('women') || t === 'woman' || t === 'female') buckets.add('woman');
    else if (t.includes('men') || t === 'man' || t === 'male') buckets.add('man');
    else if (t.includes('non') || t.includes('nb')) buckets.add('nonbinary');
    else buckets.add(genderBucket(t));
  });
  return buckets;
};

/** Does this person's preference include the other person's gender? */
const prefersGender = (interestedIn, otherGender) => {
  const wants = interestBuckets(interestedIn);
  if (!wants.size || wants.has('everyone')) return true;
  const bucket = genderBucket(otherGender);
  if (bucket === 'unknown') return true;
  return wants.has(bucket);
};

/** Strict version for the viewer's own filter: unknown genders never pass a specific choice. */
const strictPrefersGender = (interestedIn, otherGender) => {
  const wants = interestBuckets(interestedIn);
  if (!wants.size || wants.has('everyone')) return true;
  return wants.has(genderBucket(otherGender));
};

/** Mutual preference: each is open to the other's gender. */
const mutualPreference = (viewer, candidate) =>
  prefersGender(viewer?.interestedIn, candidate?.gender) &&
  prefersGender(candidate?.interestedIn, viewer?.gender);

const locationScore = (viewer, candidate) => {
  const vCity = normalizeToken(viewer?.city);
  const cCity = normalizeToken(candidate?.city);
  const vState = normalizeToken(viewer?.state);
  const cState = normalizeToken(candidate?.state);
  if (vCity && cCity && vCity === cCity) return 100;
  if (vState && cState && vState === cState) return 60;
  if (vCity && cCity) return 20;
  return 10;
};

const ageFrom = (birthday) => {
  if (!birthday) return null;
  const ms = Date.now() - new Date(birthday).getTime();
  return Math.max(18, Math.floor(ms / (365.25 * 24 * 60 * 60 * 1000)));
};

const haversineKm = (a, b) => {
  const lat1 = Number(a?.lat);
  const lon1 = Number(a?.lng ?? a?.lon);
  const lat2 = Number(b?.lat);
  const lon2 = Number(b?.lng ?? b?.lon);
  if (![lat1, lon1, lat2, lon2].every((n) => Number.isFinite(n))) return null;
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
};

/** Map preference location score → approximate km for Discover UI (never miles). */
const distanceKmFromScore = (score) => {
  if (score >= 100) return 2;
  if (score >= 60) return 28;
  if (score >= 20) return 120;
  return 240;
};

const PAID_PLAN_IDS = new Set([
  'plus_weekly',
  'plus_monthly',
  'plus_yearly',
  'pro_weekly',
  'pro_monthly',
  'pro_yearly',
  'premium_weekly',
  'premium_monthly',
  'premium_yearly',
  'pro',
  'premium',
  'platinum',
]);

const isPaidPlan = (planId) => {
  const id = String(planId || '').toLowerCase();
  if (!id || id === 'trial' || id.startsWith('boost_')) return false;
  if (PAID_PLAN_IDS.has(id)) return true;
  try {
    // Lazy require avoids circular init with platformService ensureSeeded.
    const { isPaidPlanId } = require('./packageCatalogService');
    return isPaidPlanId(id);
  } catch {
    return false;
  }
};

const planLabel = (planId) => {
  const id = String(planId || '').toLowerCase();
  if (id === 'trial') return 'Trial';
  if (id.startsWith('premium_') || id === 'premium' || id === 'platinum') return 'Ultra';
  if (id.startsWith('pro_') || id === 'pro') return 'Premium';
  if (id.startsWith('plus_')) return 'Plus';
  return '';
};

const isBoostedNow = (profile, now = new Date()) => {
  if (!profile?.boostedUntil) return false;
  return new Date(profile.boostedUntil).getTime() > now.getTime();
};

const isAnyPref = (value) => {
  const t = String(value || '').trim().toLowerCase();
  return !t || t === 'any' || t === 'preferred' || t === 'everyone';
};

const samePref = (want, have) =>
  String(want || '')
    .trim()
    .toLowerCase() ===
  String(have || '')
    .trim()
    .toLowerCase();

const normalizeIntention = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*/g, '-')
    .trim();

/** Profile is ready to appear in Discover / new-match alerts. */
const isDiscoverReady = (profile) => {
  if (!profile) return false;
  const hasPhoto = (Array.isArray(profile.photos) ? profile.photos : []).some(
    (item) => String(item || '').trim(),
  );
  const hasFace = Boolean(String(profile.facePhotoUrl || '').trim());
  return Boolean(
    String(profile.name || '').trim() &&
      profile.gender &&
      profile.birthday &&
      (hasPhoto || hasFace),
  );
};

/**
 * Does `candidate` match the viewer's Discover filters (saved discoverySettings + profile).
 * Mirrors Discover list rules so “new profile nearby” alerts stay honest.
 */
const candidateMatchesDiscovery = (
  viewerProfile,
  settings = {},
  candidate = {},
  { requireMutual = true, kmBetween = null } = {},
) => {
  const hopingToMeet = []
    .concat(settings.hopingToMeet || [])
    .flatMap((row) => String(row || '').split(','))
    .map((row) => row.trim())
    .filter((row) => row && !['preferred', 'any', 'my preference'].includes(row.toLowerCase()));
  const genderFilter = String(settings.gender || 'Everyone');
  const genderWanted = hopingToMeet.length ? hopingToMeet : viewerProfile?.interestedIn;
  if (!prefersGender(genderWanted, candidate.gender)) return false;
  const narrowsGender =
    hopingToMeet.length > 0 ||
    !['preferred', '', 'Any', 'Everyone', 'everyone'].includes(genderFilter);
  if (
    narrowsGender &&
    hopingToMeet.length === 0 &&
    !prefersGender([genderFilter], candidate.gender)
  ) {
    return false;
  }
  if (requireMutual && !prefersGender(candidate.interestedIn, viewerProfile?.gender)) {
    return false;
  }

  const ageMin = settings.ageMin != null ? Number(settings.ageMin) : null;
  const ageMax = settings.ageMax != null ? Number(settings.ageMax) : null;
  const age = ageFrom(candidate.birthday);
  if (
    Number.isFinite(ageMin) &&
    Number.isFinite(ageMax) &&
    age != null &&
    (age < ageMin || age > ageMax)
  ) {
    return false;
  }

  const intention = String(settings.intention || 'Any');
  if (intention && intention !== 'Any') {
    const theirs = normalizeIntention(candidate.intention);
    const want = normalizeIntention(intention);
    if (want && theirs && !theirs.includes(want) && !want.includes(theirs)) return false;
    if (want && !theirs) return false;
  }

  const cityFilter = String(settings.city || '').trim();
  if (cityFilter && kmBetween == null) {
    if (String(candidate.city || '').toLowerCase() !== cityFilter.toLowerCase()) return false;
  }

  const maxKm = Number(settings.distanceKm);
  if (Number.isFinite(maxKm) && maxKm > 0 && kmBetween != null && kmBetween > maxKm) {
    return false;
  }

  if (!isAnyPref(settings.drinking) && !samePref(settings.drinking, candidate.drinking)) {
    return false;
  }
  if (!isAnyPref(settings.smoking) && !samePref(settings.smoking, candidate.smoking)) {
    return false;
  }
  if (!isAnyPref(settings.religion) && !samePref(settings.religion, candidate.religion)) {
    return false;
  }
  if (!isAnyPref(settings.sexuality) && !samePref(settings.sexuality, candidate.sexuality)) {
    return false;
  }

  const educationFilter = String(settings.education || '').trim();
  if (
    educationFilter &&
    !String(candidate.education || '').toLowerCase().includes(educationFilter.toLowerCase())
  ) {
    return false;
  }
  const occupationFilter = String(settings.occupation || '').trim();
  if (
    occupationFilter &&
    !String(candidate.occupation || '').toLowerCase().includes(occupationFilter.toLowerCase())
  ) {
    return false;
  }
  const languageFilter = []
    .concat(settings.languages || [])
    .flatMap((row) => String(row || '').split(','))
    .map((row) => row.trim())
    .filter(Boolean);
  if (languageFilter.length) {
    const theirs = (candidate.languages || []).map((row) => String(row).toLowerCase());
    const hit = languageFilter.some((lang) => theirs.includes(lang.toLowerCase()));
    if (!hit) return false;
  }
  return true;
};

const toDiscoverCard = (userId, profile, score = 0, extras = {}) => {
  const age = ageFrom(profile.birthday);
  const likesReceived = Math.max(0, Number(extras.likesReceived) || 0);
  const planId = extras.planId || '';
  const isPremium = Boolean(extras.isPremium) || isPaidPlan(planId);
  const isPopular = Boolean(extras.isPopular) || likesReceived >= 8;
  const isBoosted =
    typeof extras.isBoosted === 'boolean' ? extras.isBoosted : isBoostedNow(profile);
  return {
    id: String(userId),
    userId: String(userId),
    name: profile.name || 'Member',
    age: age || '',
    gender: profile.gender || '',
    interestedIn: profile.interestedIn || [],
    city: profile.city || '',
    state: profile.state || '',
    occupation: profile.occupation || '',
    pronouns: profile.pronouns || '',
    sexuality: profile.sexuality || '',
    active: 'Active recently',
    faceVerified: Boolean(profile.faceVerified),
    isPremium,
    isPopular,
    isBoosted,
    planId: planId || null,
    planName: extras.planName || planLabel(planId) || null,
    likesReceived,
    matchScore: score,
    distanceKm:
      extras.distanceKm != null && Number.isFinite(Number(extras.distanceKm))
        ? Number(extras.distanceKm)
        : distanceKmFromScore(score),
    photos: profile.photos || [],
    prompts: [
      profile.prompt ? { prompt: 'Prompt', answer: profile.prompt } : null,
      profile.bio ? { prompt: 'About me', answer: profile.bio } : null,
    ].filter(Boolean),
    basics: [
      age ? { icon: 'age', label: String(age) } : null,
      profile.gender ? { icon: 'gender', label: profile.gender } : null,
      profile.city ? { icon: 'city', label: profile.city } : null,
      profile.height ? { icon: 'height', label: profile.height } : null,
      profile.occupation ? { icon: 'job', label: profile.occupation } : null,
      profile.education ? { icon: 'education', label: profile.education } : null,
      profile.intention ? { icon: 'intention', label: profile.intention } : null,
      profile.religion ? { icon: 'religion', label: profile.religion } : null,
    ].filter(Boolean),
    bio: profile.bio || '',
    height: profile.height || '',
    education: profile.education || '',
    occupation: profile.occupation || '',
    religion: profile.religion || '',
    drinking: profile.drinking || '',
    smoking: profile.smoking || '',
    interests: profile.interests || [],
    languages: profile.languages || [],
    intention: profile.intention || '',
  };
};

module.exports = {
  mutualPreference,
  locationScore,
  distanceKmFromScore,
  haversineKm,
  ageFrom,
  toDiscoverCard,
  genderBucket,
  prefersGender,
  strictPrefersGender,
  isPaidPlan,
  planLabel,
  isBoostedNow,
  isDiscoverReady,
  candidateMatchesDiscovery,
};
