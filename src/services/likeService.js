const Like = require('../models/Like');
const Pass = require('../models/Pass');
const Match = require('../models/Match');
const Message = require('../models/Message');
const Profile = require('../models/Profile');
const User = require('../models/User');
const Conversation = require('../models/Conversation');
const { pickLatestSwipe } = require('../utils/swipeHistory');
const { notifyOnce } = require('./notificationService');
const {
  currentSubscription,
  isEligible,
  freeLikeLimitForUser,
  getSettings,
  periodStartedAt,
  periodEndsAt,
} = require('./platformService');
const { canSendGreetings } = require('./entitlementService');
const { isPaidPlan } = require('./matchPreferences');
const { resolvePlan, parseQuota } = require('./packageCatalogService');

const pairKeyFor = (a, b) => [String(a), String(b)].sort().join(':');

const sexualityOf = (profile) =>
  String(
    profile?.sexuality || profile?.orientation || profile?.sexualOrientation || '',
  ).trim();

const LIKES_PROFILE_SELECT =
  'userId name photos city state prompt bio faceVerified birthday gender sexuality orientation sexualOrientation occupation height education religion intention drinking smoking languages boostedUntil';

const likesUsedSince = (userId, since) => {
  const query = { fromUser: userId };
  if (since) query.createdAt = { $gte: since };
  return Like.countDocuments(query);
};

const greetingsUsedSince = (userId, since) => {
  const query = { fromUser: userId, kind: 'greeting' };
  if (since) query.createdAt = { $gte: since };
  return Like.countDocuments(query);
};

const planForSubscription = async (subscription) => {
  if (!subscription?.planId || !isPaidPlan(subscription.planId)) return null;
  try {
    return await resolvePlan(subscription.planId, { forPurchase: false });
  } catch {
    return null;
  }
};

const windowStartForPlan = (subscription) =>
  subscription?.startsAt ? new Date(subscription.startsAt) : null;

const consumeFreeLikeSlot = async (userId, limit, since) => {
  const used = await likesUsedSince(userId, since);
  if (used >= limit) return null;
  return { freeLikesConsumed: used + 1 };
};

const releaseFreeLikeSlot = async () => {};

const entitlementFor = async (userId) => {
  const [profile, subscription, account, quota, settings] = await Promise.all([
    Profile.findOne({ userId }).select('faceVerified faceSkipped gender').lean(),
    currentSubscription(userId),
    User.findById(userId).select('emailVerified freeLikesConsumed').lean(),
    freeLikeLimitForUser(userId),
    getSettings(),
  ]);
  const eligible = isEligible(subscription);
  const paid = Boolean(eligible && isPaidPlan(subscription?.planId));
  const plan = paid ? await planForSubscription(subscription) : null;
  const likeLimitPaid = parseQuota(plan?.likeLimit, -1);
  const greetingLimitPaid = parseQuota(plan?.greetingLimit, -1);
  const unlimitedLikes = paid && likeLimitPaid < 0;
  const since = paid ? windowStartForPlan(subscription) : periodStartedAt(settings);
  const [used, greetingsUsed] = await Promise.all([
    likesUsedSince(userId, since),
    greetingsUsedSince(userId, since),
  ]);
  const remaining = unlimitedLikes ? null : Math.max(0, (paid ? likeLimitPaid : quota.limit) - used);
  const unlimitedGreetings = paid && greetingLimitPaid < 0;
  const greetingsRemaining =
    !paid || greetingLimitPaid === 0
      ? 0
      : unlimitedGreetings
        ? null
        : Math.max(0, greetingLimitPaid - greetingsUsed);
  const fullyVerified = Boolean(profile?.faceVerified) && Boolean(account?.emailVerified);
  const greetAccess = await canSendGreetings(userId);
  const canGreet =
    Boolean(greetAccess.allowed) &&
    fullyVerified &&
    (unlimitedGreetings || greetingsRemaining > 0);
  return {
    faceVerified: Boolean(profile?.faceVerified),
    faceSkipped: Boolean(profile?.faceSkipped),
    emailVerified: Boolean(account?.emailVerified),
    gender: profile?.gender || '',
    limit: paid && !unlimitedLikes ? likeLimitPaid : quota.limit,
    used,
    remaining,
    unlimitedLikes,
    canLike: fullyVerified && (unlimitedLikes || used < (paid ? likeLimitPaid : quota.limit)),
    canGreet,
    greetingLimit: paid ? greetingLimitPaid : 0,
    greetingsUsed: paid ? greetingsUsed : 0,
    greetingsRemaining: paid ? greetingsRemaining : 0,
    reset: paid ? 'plan' : settings.freeLikeReset,
    resetDays: settings.freeLikeResetDays,
    resetsAt: unlimitedLikes ? null : paid ? subscription?.expiresAt || null : periodEndsAt(settings),
    subscription: subscription
      ? {
          planId: subscription.planId,
          planName: subscription.planName,
          status:
            subscription.status === 'cancelled'
              ? 'cancelled'
              : isEligible(subscription)
                ? subscription.status
                : 'expired',
          startsAt: subscription.startsAt,
          expiresAt: subscription.expiresAt,
          eligible,
        }
      : null,
  };
};

const openMatchConversation = async (userA, userB) => {
  let conversation = await Conversation.findOne({
    isBot: { $ne: true },
    participants: { $all: [userA, userB], $size: 2 },
  });
  if (!conversation) {
    conversation = await Conversation.create({
      participants: [userA, userB],
      isBot: false,
      lastMessageText: 'You matched. Say hello.',
      lastMessageAt: new Date(),
    });
  }
  return conversation;
};

const createLike = async (fromUserId, toUserId, extras = {}) => {
  if (!toUserId || String(fromUserId) === String(toUserId)) {
    const error = new Error('Choose another profile');
    error.statusCode = 400;
    throw error;
  }
  const kind = extras.kind === 'greeting' ? 'greeting' : 'like';
  const photoIndex =
    Number.isFinite(Number(extras.photoIndex)) ? Number(extras.photoIndex) : null;
  const comment = String(extras.comment || '').trim().slice(0, 280);
  const target = await User.findById(toUserId).select('_id role email').lean();
  if (!target || target.role === 'admin') {
    const error = new Error('Profile not found');
    error.statusCode = 404;
    throw error;
  }

  await Pass.deleteOne({ fromUser: fromUserId, toUser: toUserId });

  const existing = await Like.findOne({ fromUser: fromUserId, toUser: toUserId });
  if (existing) {
    const matched = await Match.exists({ pairKey: pairKeyFor(fromUserId, toUserId) });
    return { like: existing, created: false, matched: Boolean(matched), entitlement: await entitlementFor(fromUserId) };
  }

  const [profile, sender] = await Promise.all([
    Profile.findOne({ userId: fromUserId }),
    User.findById(fromUserId).select('emailVerified').lean(),
  ]);
  if (!sender?.emailVerified) {
    const error = new Error('Verify your email before liking profiles');
    error.statusCode = 403;
    error.code = 'EMAIL_UNVERIFIED';
    throw error;
  }
  if (!profile?.faceVerified) {
    const error = new Error('Verify your face before liking profiles');
    error.statusCode = 403;
    error.code = 'FACE_REQUIRED';
    throw error;
  }

  if (kind === 'greeting') {
    const greetAccess = await canSendGreetings(fromUserId);
    if (!greetAccess.allowed) {
      const error = new Error('Upgrade to send greetings on profiles you like.');
      error.statusCode = 402;
      error.code = 'SUBSCRIPTION_REQUIRED';
      error.feature = 'greetings';
      throw error;
    }
  }

  const subscription = await currentSubscription(fromUserId);
  const eligible = isEligible(subscription);
  const paid = Boolean(eligible && isPaidPlan(subscription?.planId));
  const plan = paid ? await planForSubscription(subscription) : null;
  const likeLimitPaid = parseQuota(plan?.likeLimit, -1);
  const greetingLimitPaid = parseQuota(plan?.greetingLimit, -1);
  const paidUnlimited = paid && likeLimitPaid < 0;
  const [quota, settings] = await Promise.all([
    freeLikeLimitForUser(fromUserId),
    getSettings(),
  ]);
  const freeLikeLimit = quota.limit;
  const since = paid ? windowStartForPlan(subscription) : periodStartedAt(settings);
  let consumedFree = false;
  let slot = null;

  if (kind === 'greeting' && paid && greetingLimitPaid >= 0) {
    const greetUsed = await greetingsUsedSince(fromUserId, since);
    if (greetingLimitPaid === 0 || greetUsed >= greetingLimitPaid) {
      const error = new Error('Your plan greetings are used up for this period.');
      error.statusCode = 402;
      error.code = 'GREETINGS_EXHAUSTED';
      throw error;
    }
  }

  if (!paidUnlimited) {
    const cap = paid ? likeLimitPaid : freeLikeLimit;
    slot = await consumeFreeLikeSlot(fromUserId, cap, since);
    if (!slot) {
      const error = new Error(
        paid
          ? 'Your plan likes are used up for this period. Renew or pick a higher plan.'
          : 'Your free likes are exhausted. Upgrade to keep liking profiles.',
      );
      error.statusCode = 402;
      error.code = 'LIKES_EXHAUSTED';
      throw error;
    }
    consumedFree = !paid;
  }

  let like;
  try {
    like = await Like.create({
      fromUser: fromUserId,
      toUser: toUserId,
      consumedFree,
      kind,
      photoIndex,
      comment,
    });
  } catch (error) {
    if (consumedFree) await releaseFreeLikeSlot(fromUserId);
    if (error && error.code === 11000) {
      const raced = await Like.findOne({ fromUser: fromUserId, toUser: toUserId });
      return { like: raced, created: false, matched: false, entitlement: await entitlementFor(fromUserId) };
    }
    throw error;
  }

  if (consumedFree) {
    const usedNow = Math.max(
      await likesUsedSince(fromUserId, since),
      Number(slot?.freeLikesConsumed) || 0,
    );
    const remaining = Math.max(0, freeLikeLimit - usedNow);
    if (remaining === 2 || remaining === 1) {
      await notifyOnce(fromUserId, {
        dedupeKey: `likes-remaining:${fromUserId}:${remaining}`,
        type: 'likes_remaining',
        title: `You have ${remaining} free like${remaining === 1 ? '' : 's'} remaining`,
        body: remaining === 1
          ? 'You have 1 free like remaining.'
          : `You have ${remaining} free likes remaining.`,
        data: { route: 'Discover' },
      });
    }
    if (remaining === 0) {
      const { notifyInOrder } = require('./notificationService');
      await notifyInOrder(fromUserId, [
        {
          dedupeKey: `likes-exhausted:${fromUserId}`,
          type: 'likes_exhausted',
          title: 'Your free likes are exhausted',
          body: 'Your free likes are exhausted.',
          data: { route: 'Subscription' },
        },
        {
          dedupeKey: `likes-upgrade:${fromUserId}`,
          type: 'likes_upgrade',
          title: 'Upgrade your package',
          body: 'Upgrade your package to continue liking profiles.',
          data: { route: 'Subscription' },
        },
      ]);
    }
  }

  const {
    buildLikeNotification,
    buildGreetingNotification,
    buildMatchNotification,
  } = require('./richNotificationService');

  const likePush =
    kind === 'greeting'
      ? await buildGreetingNotification({
          recipientId: toUserId,
          senderId: fromUserId,
          likeId: like._id,
          comment,
        })
      : await buildLikeNotification({
          recipientId: toUserId,
          senderId: fromUserId,
          likeId: like._id,
        });
  await notifyOnce(toUserId, {
    dedupeKey: kind === 'greeting' ? `greeting-you:${like._id}` : `liked-you:${like._id}`,
    type: likePush.type,
    title: likePush.title,
    body: likePush.body,
    imageUrl: likePush.imageUrl,
    fallbackImageUrl: likePush.fallbackImageUrl,
    actions: likePush.actions,
    data: likePush.data,
  });

  let matched = false;
  let conversationId = null;
  const reciprocal = await Like.findOne({ fromUser: toUserId, toUser: fromUserId });
  if (reciprocal) {
    const key = pairKeyFor(fromUserId, toUserId);
    let match = await Match.findOne({ pairKey: key });
    if (!match) {
      const conversation = await openMatchConversation(fromUserId, toUserId);
      conversationId = conversation?._id ? String(conversation._id) : null;
      try {
        match = await Match.create({
          users: [fromUserId, toUserId],
          pairKey: key,
          conversationId: conversation._id,
        });
      } catch (error) {
        if (error && error.code === 11000) {
          match = await Match.findOne({ pairKey: key });
        } else {
          throw error;
        }
      }
      if (match) {
        conversationId = match.conversationId
          ? String(match.conversationId)
          : conversationId;
        const convId = conversationId || String(conversation._id);
        const forLiker = await buildMatchNotification({
          recipientId: fromUserId,
          matchUserId: toUserId,
          conversationId: convId,
          matchKey: key,
        });
        const forLiked = await buildMatchNotification({
          recipientId: toUserId,
          matchUserId: fromUserId,
          conversationId: convId,
          matchKey: key,
        });
        await notifyOnce(fromUserId, {
          dedupeKey: `match:${key}:${fromUserId}`,
          type: forLiker.type,
          title: forLiker.title,
          body: forLiker.body,
          imageUrl: forLiker.imageUrl,
          fallbackImageUrl: forLiker.fallbackImageUrl,
          actions: forLiker.actions,
          data: forLiker.data,
        });
        await notifyOnce(toUserId, {
          dedupeKey: `match:${key}:${toUserId}`,
          type: forLiked.type,
          title: forLiked.title,
          body: forLiked.body,
          imageUrl: forLiked.imageUrl,
          fallbackImageUrl: forLiked.fallbackImageUrl,
          actions: forLiked.actions,
          data: forLiked.data,
        });
      }
    } else {
      conversationId = match.conversationId ? String(match.conversationId) : null;
    }
    matched = Boolean(match);
  }

  return {
    like,
    created: true,
    matched,
    conversationId,
    entitlement: await entitlementFor(fromUserId),
  };
};

const ageFromBirthday = (birthday) => {
  if (!birthday) return null;
  const d = new Date(birthday);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  return age > 0 && age < 120 ? age : null;
};

/** People who liked the current user — pending first, matched ones flagged. */
const listReceivedLikes = async (userId) => {
  const inbound = await Like.find({ toUser: userId })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  if (!inbound.length) return [];

  const fromIds = inbound.map((row) => row.fromUser);
  const [profiles, myOutbound, matches, popularCounts] = await Promise.all([
    Profile.find({ userId: { $in: fromIds } })
      .select(LIKES_PROFILE_SELECT)
      .lean(),
    Like.find({ fromUser: userId, toUser: { $in: fromIds } }).select('toUser').lean(),
    Match.find({ users: userId }).select('users pairKey conversationId').lean(),
    Like.aggregate([
      { $match: { toUser: { $in: fromIds } } },
      { $group: { _id: '$toUser', count: { $sum: 1 } } },
    ]),
  ]);

  const profileByUser = new Map(profiles.map((p) => [String(p.userId), p]));
  const likedBack = new Set(myOutbound.map((row) => String(row.toUser)));
  const likesOnThem = new Map(popularCounts.map((row) => [String(row._id), row.count]));
  const matchByUser = new Map();
  matches.forEach((m) => {
    (m.users || []).forEach((id) => {
      if (String(id) !== String(userId)) matchByUser.set(String(id), m);
    });
  });

  const rows = inbound
    .map((row) => {
      const fromId = String(row.fromUser);
      const profile = profileByUser.get(fromId);
      if (!profile?.name) return null;
      // Matched likes stay visible (flagged) so the person doesn't silently vanish.
      const match = matchByUser.get(fromId);
      const isGreeting = row.kind === 'greeting';
      const received = likesOnThem.get(fromId) || 0;
      const isTop = received >= 8;
      return {
        id: String(row._id),
        userId: fromId,
        name: profile.name,
        photo:
          (Number.isFinite(row.photoIndex) && profile.photos?.[row.photoIndex]) ||
          profile.photos?.[0] ||
          null,
        photos: Array.isArray(profile.photos) ? profile.photos.filter(Boolean).slice(0, 6) : [],
        city: profile.city || '',
        state: profile.state || '',
        age: ageFromBirthday(profile.birthday),
        gender: profile.gender || '',
        sexuality: sexualityOf(profile),
        orientation: sexualityOf(profile),
        occupation: profile.occupation || '',
        height: profile.height || '',
        education: profile.education || '',
        religion: profile.religion || '',
        intention: profile.intention || '',
        drinking: profile.drinking || '',
        smoking: profile.smoking || '',
        languages: Array.isArray(profile.languages) ? profile.languages.filter(Boolean) : [],
        bio: profile.bio || '',
        isBoosted: Boolean(profile.boostedUntil && new Date(profile.boostedUntil) > new Date()),
        faceVerified: Boolean(profile.faceVerified),
        kind: isGreeting ? 'greeting' : 'like',
        isGreeting,
        isTop,
        isPopular: isTop,
        greetingNote: isGreeting
          ? String(row.comment || '').trim() || 'Sent you a greeting'
          : '',
        likedMessage: !isGreeting
          ? profile.prompt || profile.bio || 'Liked your profile'
          : '',
        comment: isGreeting
          ? String(row.comment || '').trim() || 'Sent you a greeting'
          : profile.prompt || profile.bio || 'Liked your profile',
        likedPrompt: profile.prompt || '',
        likedBack: likedBack.has(fromId),
        matched: Boolean(match),
        conversationId: match?.conversationId ? String(match.conversationId) : null,
        createdAt: row.createdAt,
      };
    })
    .filter(Boolean);

  // Pending likes first (top + greetings boosted), matched ones after, newest within each.
  rows.sort((a, b) => {
    const score = (row) =>
      (row.matched ? -1000 : 0) +
      (row.isTop ? 100 : 0) +
      (row.isGreeting ? 40 : 0) +
      (row.createdAt ? new Date(row.createdAt).getTime() / 1e13 : 0);
    return score(b) - score(a);
  });
  return rows;
};

/** Profiles the current user liked — matches flagged for mutual likes. */
const listSentLikes = async (userId) => {
  const outbound = await Like.find({ fromUser: userId })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  if (!outbound.length) return [];

  const toIds = outbound.map((row) => row.toUser);
  const [profiles, inbound, matches] = await Promise.all([
    Profile.find({ userId: { $in: toIds } })
      .select(LIKES_PROFILE_SELECT)
      .lean(),
    Like.find({ fromUser: { $in: toIds }, toUser: userId }).select('fromUser kind comment').lean(),
    Match.find({ users: userId }).select('users pairKey conversationId').lean(),
  ]);

  const profileByUser = new Map(profiles.map((p) => [String(p.userId), p]));
  const likedYouBy = new Map(
    inbound.map((row) => [String(row.fromUser), row]),
  );
  const matchByUser = new Map();
  matches.forEach((m) => {
    (m.users || []).forEach((id) => {
      if (String(id) !== String(userId)) matchByUser.set(String(id), m);
    });
  });

  const rows = outbound
    .map((row) => {
      const toId = String(row.toUser);
      const profile = profileByUser.get(toId);
      if (!profile?.name) return null;
      const match = matchByUser.get(toId);
      const theirLike = likedYouBy.get(toId);
      const isGreeting = row.kind === 'greeting';
      const matched = Boolean(match);
      return {
        id: String(row._id),
        userId: toId,
        name: profile.name,
        photo:
          (Number.isFinite(row.photoIndex) && profile.photos?.[row.photoIndex]) ||
          profile.photos?.[0] ||
          null,
        photos: Array.isArray(profile.photos) ? profile.photos.filter(Boolean).slice(0, 6) : [],
        city: profile.city || '',
        state: profile.state || '',
        age: ageFromBirthday(profile.birthday),
        gender: profile.gender || '',
        sexuality: sexualityOf(profile),
        orientation: sexualityOf(profile),
        occupation: profile.occupation || '',
        height: profile.height || '',
        education: profile.education || '',
        religion: profile.religion || '',
        intention: profile.intention || '',
        drinking: profile.drinking || '',
        smoking: profile.smoking || '',
        languages: Array.isArray(profile.languages) ? profile.languages.filter(Boolean) : [],
        bio: profile.bio || '',
        isBoosted: Boolean(profile.boostedUntil && new Date(profile.boostedUntil) > new Date()),
        faceVerified: Boolean(profile.faceVerified),
        kind: isGreeting ? 'greeting' : 'like',
        isGreeting,
        comment: row.comment || '',
        greetingNote: isGreeting ? row.comment || '' : '',
        likedYouBack: Boolean(theirLike),
        theirGreetingNote:
          theirLike?.kind === 'greeting' ? theirLike.comment || '' : '',
        matched,
        conversationId: match?.conversationId ? String(match.conversationId) : null,
        createdAt: row.createdAt,
      };
    })
    .filter(Boolean);

  rows.sort((a, b) => {
    const score = (row) =>
      (row.matched ? 200 : 0) +
      (row.likedYouBack && !row.matched ? 80 : 0) +
      (row.createdAt ? new Date(row.createdAt).getTime() / 1e13 : 0);
    return score(b) - score(a);
  });
  return rows;
};

const assertChatAllowed = async (senderId, conversation) => {
  if (conversation.isBot) return { ok: true };
  const [sender, senderProfile] = await Promise.all([
    User.findById(senderId).select('emailVerified').lean(),
    Profile.findOne({ userId: senderId }).select('faceVerified').lean(),
  ]);
  if (!sender?.emailVerified) {
    return {
      ok: false,
      status: 403,
      code: 'EMAIL_UNVERIFIED',
      message: 'Verify your email before sending messages.',
    };
  }
  if (!senderProfile?.faceVerified) {
    return {
      ok: false,
      status: 403,
      code: 'FACE_REQUIRED',
      message: 'Verify your face before sending messages.',
    };
  }
  const others = conversation.participants.filter((id) => String(id) !== String(senderId));
  const otherId = others[0];
  if (!otherId) return { ok: false, status: 403, code: 'MATCH_REQUIRED', message: 'Chat opens after you both like each other.' };
  const match = await Match.findOne({ pairKey: pairKeyFor(senderId, otherId) });
  if (!match) {
    return {
      ok: false,
      status: 403,
      code: 'MATCH_REQUIRED',
      message: 'Chat opens after you both like each other.',
    };
  }
  return { ok: true };
};

const createPass = async (fromUserId, toUserId) => {
  if (!toUserId || String(fromUserId) === String(toUserId)) {
    const error = new Error('Choose another profile');
    error.statusCode = 400;
    throw error;
  }
  const target = await User.findById(toUserId).select('_id role').lean();
  if (!target || target.role === 'admin') {
    const error = new Error('Profile not found');
    error.statusCode = 404;
    throw error;
  }
  const existingLike = await Like.findOne({ fromUser: fromUserId, toUser: toUserId });
  if (existingLike) {
    const match = await Match.findOne({ pairKey: pairKeyFor(fromUserId, toUserId) });
    if (match?.conversationId) {
      const realMsg = await Message.findOne({
        conversationId: match.conversationId,
        type: { $nin: ['system', 'bot'] },
      }).lean();
      if (realMsg) {
        const error = new Error('You already started chatting. This like cannot be passed.');
        error.statusCode = 409;
        error.code = 'CHAT_STARTED';
        throw error;
      }
    }
    if (match) await Match.deleteOne({ _id: match._id });
    await Like.deleteOne({ _id: existingLike._id });
  }

  try {
    const pass = await Pass.create({ fromUser: fromUserId, toUser: toUserId });
    return { pass, created: true };
  } catch (error) {
    if (error && error.code === 11000) {
      const existing = await Pass.findOne({ fromUser: fromUserId, toUser: toUserId });
      return { pass: existing, created: false };
    }
    throw error;
  }
};

const undoLastSwipe = async (fromUserId) => {
  const [lastLike, lastPass] = await Promise.all([
    Like.findOne({ fromUser: fromUserId }).sort({ createdAt: -1 }),
    Pass.findOne({ fromUser: fromUserId }).sort({ createdAt: -1 }),
  ]);
  const latest = pickLatestSwipe(lastLike, lastPass);
  if (!latest) {
    const error = new Error('Nothing to undo');
    error.statusCode = 404;
    error.code = 'NOTHING_TO_UNDO';
    throw error;
  }

  if (latest.kind === 'pass') {
    await Pass.deleteOne({ _id: latest.doc._id });
    return { undone: 'pass', toUserId: latest.toUserId };
  }

  const toUserId = latest.toUserId;
  const match = await Match.findOne({ pairKey: pairKeyFor(fromUserId, toUserId) });
  if (match?.conversationId) {
    const realMsg = await Message.findOne({
      conversationId: match.conversationId,
      type: { $nin: ['system', 'bot'] },
    }).lean();
    if (realMsg) {
      const error = new Error('You already started chatting. This like cannot be undone.');
      error.statusCode = 409;
      error.code = 'CHAT_STARTED';
      throw error;
    }
  }
  if (match) {
    await Match.deleteOne({ _id: match._id });
  }
  await Like.deleteOne({ _id: latest.doc._id });
  return {
    undone: 'like',
    toUserId,
    entitlement: await entitlementFor(fromUserId),
  };
};

module.exports = {
  createLike,
  createPass,
  undoLastSwipe,
  entitlementFor,
  assertChatAllowed,
  pairKeyFor,
  openMatchConversation,
  listReceivedLikes,
  listSentLikes,
};
