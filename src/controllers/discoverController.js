const Profile = require('../models/Profile');
const User = require('../models/User');
const Like = require('../models/Like');
const Pass = require('../models/Pass');
const Subscription = require('../models/Subscription');
const { success, failure } = require('../utils/apiResponse');
const {
  prefersGender,
  strictPrefersGender,
  locationScore,
  distanceKmFromScore,
  haversineKm,
  ageFrom,
  toDiscoverCard,
  isPaidPlan,
  planLabel,
  isBoostedNow,
} = require('../services/matchPreferences');
const { currentSubscription, isEligible } = require('../services/platformService');
const { coordsForCity } = require('../data/indiaCityCoords');
const { clampDistanceKm } = require('../utils/swipeHistory');
const { PLANS } = require('../services/planSeedCatalog');
const { absolutize, rewriteMediaUrlForClient } = require('../services/profileMediaService');
const { absolutizeAudioUrl } = require('../services/chatAudioService');

const badgeExtrasForUsers = async (userIds) => {
  const ids = (userIds || []).filter(Boolean);
  if (!ids.length) {
    return { premium: new Set(), likes: new Map(), plans: new Map(), boosted: new Set() };
  }

  const now = new Date();
  const [subs, likeCounts, boostedProfiles] = await Promise.all([
    Subscription.find({
      userId: { $in: ids },
      status: { $in: ['trial', 'active', 'cancelled'] },
      expiresAt: { $gt: now },
      planId: {
        $in: [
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
        ],
      },
    })
      .select('userId planId planName')
      .lean(),
    Like.aggregate([
      { $match: { toUser: { $in: ids } } },
      { $group: { _id: '$toUser', count: { $sum: 1 } } },
    ]),
    Profile.find({
      userId: { $in: ids },
      boostedUntil: { $gt: now },
    })
      .select('userId boostedUntil')
      .lean(),
  ]);

  const premium = new Set(subs.filter((s) => isPaidPlan(s.planId)).map((s) => String(s.userId)));
  const plans = new Map();
  subs.forEach((s) => {
    const uid = String(s.userId);
    const prev = plans.get(uid);
    const rank = {
      plus_weekly: 1,
      plus_monthly: 2,
      plus_yearly: 3,
      pro_weekly: 4,
      pro_monthly: 5,
      pro_yearly: 6,
      premium_weekly: 7,
      premium_monthly: 8,
      premium_yearly: 9,
      pro: 4,
      premium: 7,
      platinum: 9,
    };
    if (!prev || (rank[s.planId] || 0) >= (rank[prev.planId] || 0)) {
      plans.set(uid, {
        planId: s.planId,
        planName: s.planName || planLabel(s.planId) || PLANS[s.planId]?.name || '',
      });
    }
  });
  const likes = new Map(likeCounts.map((row) => [String(row._id), row.count]));
  const boosted = new Set(boostedProfiles.map((p) => String(p.userId)));
  return { premium, likes, plans, boosted };
};

const parseAgeRange = (value) => {
  if (!value) return null;
  const match = String(value).match(/(\d+)\D+(\d+)/);
  if (!match) return null;
  return { min: Number(match[1]), max: Number(match[2]) };
};

const listDiscover = async (req, res, next) => {
  try {
    const me = await Profile.findOne({ userId: req.user._id }).lean();
    if (!me) {
      return success(res, { message: 'Discover loaded', data: { profiles: [] } });
    }

    const hasQuery = (key) =>
      req.query[key] != null && String(req.query[key]).trim() !== '';
    const ageMin = hasQuery('ageMin') ? Number(req.query.ageMin) || 18 : null;
    const ageMax = hasQuery('ageMax') ? Number(req.query.ageMax) || 99 : null;
    const genderFilter = String(req.query.gender || 'preferred');
    const hopingToMeet = []
      .concat(req.query.hopingToMeet || [])
      .flatMap((row) => String(row || '').split(','))
      .map((row) => row.trim())
      .filter((row) => row && !['preferred', 'any', 'my preference'].includes(row.toLowerCase()));
    const normalizeIntention = (value) =>
      String(value || '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .replace(/\s*-\s*/g, '-')
        .trim();
    const intention = String(req.query.intention || 'Any');
    const cityFilter = String(req.query.city || '').trim();
    const drinkingFilter = String(req.query.drinking || 'Any').trim();
    const smokingFilter = String(req.query.smoking || 'Any').trim();
    const religionFilter = String(req.query.religion || 'Any').trim();
    const sexualityFilter = String(req.query.sexuality || 'Any').trim();
    const educationFilter = String(req.query.education || '').trim();
    const occupationFilter = String(req.query.occupation || '').trim();
    const maxKm = hasQuery('distanceKm')
      ? clampDistanceKm(req.query.distanceKm, 200)
      : null;
    const originLat = hasQuery('originLat') ? Number(req.query.originLat) : null;
    const originLng = hasQuery('originLng') ? Number(req.query.originLng) : null;
    const hasOrigin =
      Number.isFinite(originLat) &&
      Number.isFinite(originLng) &&
      !(originLat === 0 && originLng === 0);
    const languageFilter = []
      .concat(req.query.languages || [])
      .flatMap((row) => String(row || '').split(','))
      .map((row) => row.trim())
      .filter(Boolean);

    const isAny = (value) => {
      const t = String(value || '').trim().toLowerCase();
      return !t || t === 'any' || t === 'preferred' || t === 'everyone';
    };
    const samePref = (want, have) =>
      String(want || '').trim().toLowerCase() === String(have || '').trim().toLowerCase();

    const alreadyLiked = await Like.find({ fromUser: req.user._id }).select('toUser').lean();
    const alreadyPassed = await Pass.find({ fromUser: req.user._id }).select('toUser').lean();
    const likedIds = new Set(alreadyLiked.map((row) => String(row.toUser)));
    const passedIds = new Set(alreadyPassed.map((row) => String(row.toUser)));
    const Block = require('../models/Block');
    const blocks = await Block.find({
      $or: [{ blockerId: req.user._id }, { blockedId: req.user._id }],
    })
      .select('blockerId blockedId')
      .lean();
    const blockedIds = new Set(
      blocks.map((row) =>
        String(row.blockerId) === String(req.user._id)
          ? String(row.blockedId)
          : String(row.blockerId),
      ),
    );

    // Show active members with a profile (email verify not required for discover pool).
    const userQuery = {
      _id: { $ne: req.user._id },
      role: 'user',
      status: 'active',
      email: { $not: /handles\.bot@/i },
    };
    const [recentUsers, nearby] = await Promise.all([
      User.find(userQuery).select('_id').sort({ createdAt: -1 }).limit(2000).lean(),
      me.city
        ? Profile.find({
            userId: { $ne: req.user._id },
            city: new RegExp(`^${String(me.city).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
            name: { $nin: ['', null] },
          })
            .select('userId')
            .limit(500)
            .lean()
        : [],
    ]);
    const candidateIds = [
      ...recentUsers.map((user) => user._id),
      ...nearby.map((row) => row.userId),
    ].filter(
      (id) =>
        id &&
        !likedIds.has(String(id)) &&
        !passedIds.has(String(id)) &&
        !blockedIds.has(String(id)),
    );
    const liveUsers = await User.find({
      _id: { $in: candidateIds },
      role: 'user',
      status: 'active',
    })
      .select('_id')
      .lean();
    const ids = liveUsers.map((row) => row._id);
    const profiles = await Profile.find({
      userId: { $in: ids },
      name: { $nin: ['', null] },
    }).lean();

    const genderWanted = hopingToMeet.length ? hopingToMeet : me.interestedIn;
    const cityCoords = coordsForCity(cityFilter);
    const origin = hasOrigin
      ? { lat: originLat, lng: originLng }
      : cityCoords
          ? cityCoords
          : Number.isFinite(Number(me.lat)) && Number.isFinite(Number(me.lng))
            ? { lat: Number(me.lat), lng: Number(me.lng) }
            : coordsForCity(me.city);

    const pointFor = (profile) => {
      if (Number.isFinite(Number(profile.lat)) && Number.isFinite(Number(profile.lng))) {
        return { lat: Number(profile.lat), lng: Number(profile.lng) };
      }
      return coordsForCity(profile.city);
    };

    const kmBetween = (profile) => {
      const there = pointFor(profile);
      const km = haversineKm(origin, there);
      if (km != null) return km;
      return distanceKmFromScore(locationScore(me, profile));
    };

    const matchesFilters = (profile, { requireMutual }) => {
      // Default Discover: viewer's "hoping to meet" / interestedIn only.
      // Applied gender chips can narrow that list, never widen past Everyone.
      if (!strictPrefersGender(genderWanted, profile.gender)) return false;
      const narrowsGender =
        hopingToMeet.length > 0
        || !['preferred', '', 'Any', 'Everyone'].includes(genderFilter);
      if (narrowsGender && hopingToMeet.length === 0 && !strictPrefersGender([genderFilter], profile.gender)) {
        return false;
      }
      if (requireMutual && !prefersGender(profile.interestedIn, me.gender)) return false;

      const age = ageFrom(profile.birthday);
      if (ageMin != null && ageMax != null && age != null && (age < ageMin || age > ageMax)) {
        return false;
      }

      if (intention && intention !== 'Any') {
        const theirs = normalizeIntention(profile.intention);
        const want = normalizeIntention(intention);
        if (want && theirs && !theirs.includes(want) && !want.includes(theirs)) {
          return false;
        }
        if (want && !theirs) return false;
      }

      if (cityFilter && !cityCoords) {
        if (String(profile.city || '').toLowerCase() !== cityFilter.toLowerCase()) {
          return false;
        }
      }

      if (maxKm != null) {
        if (kmBetween(profile) > maxKm) return false;
      }

      if (!isAny(drinkingFilter) && !samePref(drinkingFilter, profile.drinking)) return false;
      if (!isAny(smokingFilter) && !samePref(smokingFilter, profile.smoking)) return false;
      if (!isAny(religionFilter) && !samePref(religionFilter, profile.religion)) return false;
      if (!isAny(sexualityFilter) && !samePref(sexualityFilter, profile.sexuality)) return false;

      if (educationFilter) {
        if (!String(profile.education || '').toLowerCase().includes(educationFilter.toLowerCase())) {
          return false;
        }
      }
      if (occupationFilter) {
        if (!String(profile.occupation || '').toLowerCase().includes(occupationFilter.toLowerCase())) {
          return false;
        }
      }
      if (languageFilter.length) {
        const theirs = (profile.languages || []).map((row) => String(row).toLowerCase());
        const hit = languageFilter.some((lang) => theirs.includes(lang.toLowerCase()));
        if (!hit) return false;
      }
      return true;
    };

    let matched = profiles.filter((profile) => matchesFilters(profile, { requireMutual: true }));
    // Fuller deck may drop only the mutual check — never the viewer's gender/age/intention/city filters.
    if (matched.length < 12) {
      const relaxed = profiles.filter((profile) => matchesFilters(profile, { requireMutual: false }));
      if (relaxed.length > matched.length) matched = relaxed;
    }

    const badgeMeta = await badgeExtrasForUsers(matched.map((p) => p.userId));

    const scoreCard = (profile) => {
      let score = locationScore(me, profile);
      const age = ageFrom(profile.birthday);
      if (ageMin == null || (age != null && age >= ageMin && age <= ageMax)) score += 15;
      if (profile.photos?.length) score += 10;
      if (profile.faceVerified) score += 5;
      const uid = String(profile.userId);
      const likesReceived = badgeMeta.likes.get(uid) || 0;
      const isPremium = badgeMeta.premium.has(uid);
      const plan = badgeMeta.plans.get(uid) || {};
      const isBoosted = badgeMeta.boosted.has(uid) || isBoostedNow(profile);
      if (isPremium) score += 8;
      if (likesReceived >= 8) score += 6;
      if (isBoosted) score += 40;
      return {
        score,
        card: toDiscoverCard(profile.userId, profile, score, {
          isPremium,
          likesReceived,
          isPopular: likesReceived >= 8,
          isBoosted,
          planId: plan.planId || '',
          planName: plan.planName || '',
          distanceKm: kmBetween(profile),
        }),
      };
    };

    const cards = matched
      .map(scoreCard)
      .sort((a, b) => b.score - a.score || String(a.card.name).localeCompare(String(b.card.name)))
      .slice(0, 120)
      .map((row) => row.card);

    return success(res, {
      message: 'Discover loaded',
      data: {
        profiles: cards,
        meta: {
          count: cards.length,
          basedOn: {
            gender: me.gender || '',
            interestedIn: me.interestedIn || [],
            city: me.city || '',
            state: me.state || '',
            filters: {
              ageMin,
              ageMax,
              ageDealbreaker: true,
              gender: genderFilter,
              hopingToMeet,
              intention,
              city: cityFilter || null,
              distanceKm: maxKm,
              drinking: drinkingFilter,
              smoking: smokingFilter,
              religion: religionFilter,
              sexuality: sexualityFilter,
            },
          },
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

const getDiscoverProfile = async (req, res, next) => {
  try {
    const userId = req.params.userId;
    if (!userId || String(userId) === String(req.user._id)) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    const user = await User.findOne({
      _id: userId,
      role: 'user',
      status: 'active',
    })
      .select('_id emailVerified')
      .lean();
    if (!user) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    const profile = await Profile.findOne({ userId }).lean();
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }

    const me = await Profile.findOne({ userId: req.user._id }).lean();
    const [liked, likedYou, likesReceived, sub] = await Promise.all([
      Like.exists({ fromUser: req.user._id, toUser: userId }),
      Like.exists({ fromUser: userId, toUser: req.user._id }),
      Like.countDocuments({ toUser: userId }),
      currentSubscription(userId),
    ]);
    const Match = require('../models/Match');
    const { pairKeyFor } = require('../services/likeService');
    const match = await Match.findOne({ pairKey: pairKeyFor(req.user._id, userId) })
      .select('conversationId')
      .lean();

    const isPremium = Boolean(sub && isEligible(sub) && isPaidPlan(sub.planId));
    const planId = isPremium ? sub.planId : '';
    const planName = isPremium
      ? sub.planName || planLabel(sub.planId) || PLANS[sub.planId]?.name || ''
      : '';
    const isBoosted = isBoostedNow(profile);

    return success(res, {
      message: 'Profile loaded',
      data: {
        profile: {
          ...toDiscoverCard(userId, profile, me ? locationScore(me, profile) : 0, {
            isPremium,
            likesReceived,
            isPopular: likesReceived >= 8,
            isBoosted,
            planId,
            planName,
          }),
          // Full public profile payload — every registered field eligible for display.
          // Never include email, phone, facePhotoUrl, shareToken, discovery/privacy settings.
          bio: profile.bio || '',
          prompt: profile.prompt || '',
          prompts:
            Array.isArray(profile.prompts) && profile.prompts.length
              ? profile.prompts
                  .map((row, index) => ({
                    question: row.question || row.prompt || '',
                    answer: row.answer || '',
                    order: row.order != null ? row.order : index,
                  }))
                  .filter((row) => row.question || row.answer)
                  .sort((a, b) => a.order - b.order)
              : [
                  profile.prompt
                    ? {
                        question: 'A little more about me',
                        answer: profile.prompt,
                        order: 0,
                      }
                    : null,
                  profile.bio
                    ? {
                        question: 'About me',
                        answer: profile.bio,
                        order: 1,
                      }
                    : null,
                ].filter(Boolean),
          name: profile.name || '',
          gender: profile.gender || '',
          pronouns: profile.pronouns || '',
          sexuality: profile.sexuality || '',
          interestedIn: Array.isArray(profile.interestedIn)
            ? profile.interestedIn.filter(Boolean)
            : [],
          city: profile.city || '',
          state: profile.state || '',
          height: profile.height || '',
          education: profile.education || '',
          occupation: profile.occupation || '',
          drinking: profile.drinking || '',
          smoking: profile.smoking || '',
          religion: profile.religion || '',
          languages: Array.isArray(profile.languages)
            ? profile.languages.filter(Boolean)
            : [],
          interests: Array.isArray(profile.interests)
            ? profile.interests.filter(Boolean)
            : [],
          intention: profile.intention || '',
          // Keep bio explicit so About me always has a dedicated field.
          bio: String(profile.bio || '').trim(),
          age: ageFrom(profile.birthday) || '',
          faceVerified: Boolean(profile.faceVerified),
          photos: Array.isArray(profile.photos)
            ? profile.photos
                .map((p) => rewriteMediaUrlForClient(p) || absolutize(p) || p)
                .filter(Boolean)
                .slice(0, 6)
            : [],
          profileVideoUrl:
            rewriteMediaUrlForClient(profile.profileVideoUrl) || profile.profileVideoUrl || '',
          profileVideoPosterUrl:
            absolutize(profile.profileVideoPosterUrl) ||
            profile.profileVideoPosterUrl ||
            profile.photos?.[0] ||
            '',
          videoUrl:
            rewriteMediaUrlForClient(profile.profileVideoUrl) || profile.profileVideoUrl || '',
          videoPoster:
            absolutize(profile.profileVideoPosterUrl) ||
            profile.profileVideoPosterUrl ||
            profile.photos?.[0] ||
            '',
          voicePromptUrl:
            absolutizeAudioUrl(profile.voicePromptUrl) || profile.voicePromptUrl || '',
          voicePromptDuration: Number(profile.voicePromptDuration) || 0,
          voicePromptTitle: 'Hear my voice',
          boostedUntil: profile.boostedUntil || null,
          likedByMe: Boolean(liked),
          likedMe: Boolean(likedYou),
          canChat: Boolean(liked && likedYou),
          conversationId: match?.conversationId ? String(match.conversationId) : null,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = { listDiscover, getDiscoverProfile, parseAgeRange };
