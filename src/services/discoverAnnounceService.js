const Profile = require('../models/Profile');
const User = require('../models/User');
const { notifyOnce } = require('./notificationService');
const { buildRecommendationNotification } = require('./richNotificationService');
const {
  isDiscoverReady,
  candidateMatchesDiscovery,
  haversineKm,
  locationScore,
  distanceKmFromScore,
} = require('./matchPreferences');
const { coordsForCity } = require('../data/indiaCityCoords');

const MAX_RECIPIENTS = 40;
const MAX_VIEWERS = 250;

const pointFor = (profile, settings = {}) => {
  const lat = Number(settings.originLat ?? profile?.lat);
  const lng = Number(settings.originLng ?? profile?.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
    return { lat, lng };
  }
  return coordsForCity(profile?.city);
};

const kmBetweenProfiles = (viewer, settings, candidate) => {
  const km = haversineKm(pointFor(viewer, settings), pointFor(candidate));
  if (km != null) return km;
  return distanceKmFromScore(locationScore(viewer, candidate));
};

/**
 * When a member first becomes Discover-ready, alert people whose filters they match.
 * Photo is attached so the OS shade shows it even if the app is closed.
 */
const announceNewProfileIfNeeded = async (profileUserId) => {
  if (!profileUserId) return { sent: 0 };
  const candidate = await Profile.findOne({ userId: profileUserId }).lean();
  if (!candidate || candidate.discoverAnnouncedAt) return { sent: 0, reason: 'already' };
  if (!isDiscoverReady(candidate)) return { sent: 0, reason: 'not_ready' };

  const owner = await User.findById(profileUserId).select('status role privacySettings').lean();
  if (!owner || owner.role === 'admin' || owner.status !== 'active') {
    return { sent: 0, reason: 'hidden' };
  }
  if (owner.privacySettings?.profileVisibleInDiscover === false) {
    return { sent: 0, reason: 'hidden' };
  }

  const claimed = await Profile.findOneAndUpdate(
    { userId: profileUserId, discoverAnnouncedAt: null },
    { $set: { discoverAnnouncedAt: new Date() } },
    { new: true },
  );
  if (!claimed) return { sent: 0, reason: 'already' };

  const city = String(candidate.city || '').trim();
  const nearbyQuery = {
    userId: { $ne: candidate.userId },
    name: { $nin: ['', null] },
    gender: { $nin: ['', null] },
  };
  if (city) nearbyQuery.city = new RegExp(`^${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

  let viewers = await Profile.find(nearbyQuery).select('userId name gender interestedIn city state lat lng').lean();
  if (viewers.length < 20) {
    const extra = await Profile.find({
      userId: { $ne: candidate.userId },
      name: { $nin: ['', null] },
    })
      .select('userId name gender interestedIn city state lat lng')
      .limit(MAX_VIEWERS)
      .lean();
    const seen = new Set(viewers.map((row) => String(row.userId)));
    extra.forEach((row) => {
      if (!seen.has(String(row.userId))) viewers.push(row);
    });
  }

  const userIds = viewers.map((row) => row.userId).filter(Boolean);
  const accounts = await User.find({
    _id: { $in: userIds },
    status: 'active',
    role: { $ne: 'admin' },
    'notificationPrefs.recommendations': { $ne: false },
  })
    .select('_id discoverySettings notificationPrefs')
    .lean();
  const accountById = new Map(accounts.map((row) => [String(row._id), row]));

  const matches = viewers
    .map((viewer) => {
      const account = accountById.get(String(viewer.userId));
      if (!account) return null;
      const settings = account.discoverySettings || {};
      const km = kmBetweenProfiles(viewer, settings, candidate);
      const hit =
        candidateMatchesDiscovery(viewer, settings, candidate, { requireMutual: true, kmBetween: km }) ||
        candidateMatchesDiscovery(viewer, settings, candidate, { requireMutual: false, kmBetween: km });
      if (!hit) return null;
      return { userId: viewer.userId, km };
    })
    .filter(Boolean)
    .sort((a, b) => (a.km || 9999) - (b.km || 9999))
    .slice(0, MAX_RECIPIENTS);

  let sent = 0;
  for (const row of matches) {
    const rich = await buildRecommendationNotification({
      recipientId: row.userId,
      profileUserId: candidate.userId,
    });
    const doc = await notifyOnce(row.userId, {
      dedupeKey: `new-profile:${row.userId}:${candidate.userId}`,
      type: rich.type,
      title: rich.title,
      body: rich.body,
      imageUrl: rich.imageUrl,
      fallbackImageUrl: rich.fallbackImageUrl,
      actions: rich.actions,
      data: rich.data,
    });
    if (doc) sent += 1;
  }
  return { sent, queued: matches.length };
};

const scheduleDiscoverAnnounce = (profileUserId) => {
  if (!profileUserId) return;
  setImmediate(() => {
    announceNewProfileIfNeeded(profileUserId).catch((error) => {
      // eslint-disable-next-line no-console
      console.warn('discover announce failed', error?.message);
    });
  });
};

module.exports = {
  announceNewProfileIfNeeded,
  scheduleDiscoverAnnounce,
  isDiscoverReady,
};
