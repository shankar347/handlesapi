const User = require('../models/User');
const Profile = require('../models/Profile');
const Like = require('../models/Like');
const Match = require('../models/Match');
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const Subscription = require('../models/Subscription');
const Payment = require('../models/Payment');
const FaceAttempt = require('../models/FaceAttempt');
const { success, failure } = require('../utils/apiResponse');
const {
  getSettings,
  updateSettings,
  isEligible,
  daysUntil,
  ensurePlatform,
} = require('../services/platformService');
const { BOT_EMAIL } = require('../services/botService');
const { sendToUserIds, getFirebaseStatus } = require('../services/pushService');
const { parsePaging, pagingMeta, escapeRegex } = require('../utils/paginate');
const { grantTrial, adminGrantPlan } = require('../services/subscriptionService');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const AppNotification = require('../models/AppNotification');
const { emitToUser } = require('../services/ioHub');

const memberQuery = { role: 'user', email: { $ne: BOT_EMAIL } };

const absoluteUpload = (req, relativePath) => {
  if (!relativePath) return '';
  if (/^https?:\/\//i.test(relativePath) || relativePath.startsWith('data:')) {
    return relativePath;
  }
  const origin = `${req.protocol}://${req.get('host')}`;
  return `${origin}${relativePath.startsWith('/') ? '' : '/'}${relativePath}`;
};

const summary = async (req, res, next) => {
  try {
    const settings = await getSettings();
    const now = new Date();
    const users = await User.find(memberQuery).select('_id emailVerified onboardingComplete homeReachedAt createdAt').lean();
    const ids = users.map((user) => user._id);
    const profiles = await Profile.find({ userId: { $in: ids } })
      .select('userId faceVerified faceSkipped faceVerifiedAt')
      .lean();
    const profileByUser = new Map(profiles.map((profile) => [String(profile.userId), profile]));

    let emailVerified = 0;
    let onboardingComplete = 0;
    let homeReached = 0;
    let faceVerified = 0;
    let faceSkipped = 0;
    let faceIncomplete = 0;
    users.forEach((user) => {
      if (user.emailVerified) emailVerified += 1;
      if (user.onboardingComplete) onboardingComplete += 1;
      if (user.homeReachedAt) homeReached += 1;
      const profile = profileByUser.get(String(user._id));
      if (profile?.faceVerified) faceVerified += 1;
      else if (profile?.faceSkipped) faceSkipped += 1;
      else faceIncomplete += 1;
    });

    const [attempts, attemptSuccess, freeLikesUsed, totalLikes, totalMatches, activeConversations, totalMessages] =
      await Promise.all([
        FaceAttempt.countDocuments({ userId: { $in: ids } }),
        FaceAttempt.countDocuments({ userId: { $in: ids }, success: true }),
        Like.countDocuments({ consumedFree: true, fromUser: { $in: ids } }),
        Like.countDocuments({ fromUser: { $in: ids } }),
        Match.countDocuments({ users: { $in: ids } }),
        Conversation.countDocuments({ isBot: { $ne: true }, participants: { $in: ids } }),
        Message.countDocuments({ type: { $ne: 'bot' } }),
      ]);

    const subs = await Subscription.find({ userId: { $in: ids } }).lean();
    const tally = {
      trial: 0,
      active: 0,
      expired: 0,
      cancelled: 0,
      expiringIn5Days: 0,
      expiringTomorrow: 0,
      renewed: 0,
    };
    subs.forEach((sub) => {
      const days = daysUntil(sub.expiresAt, now);
      const live = isEligible(sub);
      if (sub.renewedAt) tally.renewed += 1;
      if (sub.status === 'cancelled') tally.cancelled += 1;
      if (!live || sub.status === 'expired') tally.expired += 1;
      else if (sub.status === 'trial') tally.trial += 1;
      else if (sub.status === 'active') tally.active += 1;
      if (live && days === 5) tally.expiringIn5Days += 1;
      if (live && days === 1) tally.expiringTomorrow += 1;
    });

    const freeLikeCounts = await Like.aggregate([
      { $match: { consumedFree: true, fromUser: { $in: ids } } },
      { $group: { _id: '$fromUser', used: { $sum: 1 } } },
    ]);
    const usedMap = new Map(freeLikeCounts.map((row) => [String(row._id), row.used]));
    const paidUserIds = new Set(
      (await Payment.find({ userId: { $in: ids }, status: 'paid' }).select('userId').lean()).map((row) =>
        String(row.userId),
      ),
    );
    let exhausted = 0;
    let remaining = 0;
    let purchasedAfterExhaust = 0;
    users.forEach((user) => {
      const profile = profileByUser.get(String(user._id));
      if (!profile?.faceVerified) return;
      const used = usedMap.get(String(user._id)) || 0;
      if (used >= settings.freeLikeLimit) {
        exhausted += 1;
        if (paidUserIds.has(String(user._id))) purchasedAfterExhaust += 1;
      } else {
        remaining += 1;
      }
    });

    return success(res, {
      message: 'Admin summary',
      data: {
        settings,
        push: getFirebaseStatus(),
        onboarding: {
          registered: users.length,
          onboardingComplete,
          emailVerified,
          emailUnverified: users.length - emailVerified,
          faceVerified,
          faceSkipped,
          faceIncomplete,
          homeReached,
        },
        face: {
          verified: faceVerified,
          unverified: users.length - faceVerified,
          attempts,
          successful: attemptSuccess,
          failed: attempts - attemptSuccess,
        },
        swipes: {
          freeLikesUsed,
          exhausted,
          withRemaining: remaining,
          purchasedAfterExhaust,
          limit: settings.freeLikeLimit,
          limitWoman: settings.freeLikeLimitWoman,
          limitMan: settings.freeLikeLimitMan,
        },
        subscriptions: tally,
        matching: {
          likes: totalLikes,
          matches: totalMatches,
          activeConversations,
          messages: totalMessages,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

const normalizePhone = (raw, dialCode = '+91') => {
  const trimmed = String(raw || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  const dialDigits = String(dialCode || '+91').replace(/\D/g, '') || '91';
  if (trimmed.startsWith('+') && digits.length >= 8) return `+${digits}`;
  if (digits.startsWith(dialDigits) && digits.length - dialDigits.length >= 6) return `+${digits}`;
  if (digits.length >= 6 && digits.length <= 15) return `+${dialDigits}${digits}`;
  return null;
};

const presentAdminUser = (req, user, profile) => {
  const facePhoto = profile?.facePhotoUrl
    ? absoluteUpload(req, profile.facePhotoUrl)
    : profile?.photos?.[0]
      ? absoluteUpload(req, profile.photos[0])
      : '';
  return {
    id: String(user._id),
    email: user.email,
    name: profile?.name || '',
    city: profile?.city || '',
    gender: profile?.gender || '',
    createdAt: user.createdAt,
    emailVerified: user.emailVerified,
    onboardingComplete: user.onboardingComplete,
    homeReachedAt: user.homeReachedAt,
    faceVerified: Boolean(profile?.faceVerified),
    faceSkipped: Boolean(profile?.faceSkipped),
    facePhotoUrl: facePhoto,
    photos: (profile?.photos || []).map((photo) => absoluteUpload(req, photo)),
    status: user.status,
    phone: user.phone || '',
  };
};

const listUsers = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePaging(req.query);
    const filter = { ...memberQuery, status: { $ne: 'deleted' } };
    const q = String(req.query.q || '').trim();
    if (q) {
      const regex = new RegExp(escapeRegex(q), 'i');
      const named = await Profile.find({ name: regex }).select('userId').lean();
      filter.$or = [
        { email: regex },
        { phone: regex },
        { _id: { $in: named.map((row) => row.userId) } },
      ];
    }
    const genderFilter = String(req.query.gender || '').trim();
    if (genderFilter && genderFilter.toLowerCase() !== 'all') {
      const genderRe = new RegExp(`^${escapeRegex(genderFilter)}$`, 'i');
      const gendered = await Profile.find({ gender: genderRe }).select('userId').lean();
      const genderIds = gendered.map((row) => row.userId);
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { _id: { $in: genderIds } }];
        delete filter.$or;
      } else if (filter._id?.$in) {
        const allow = new Set(genderIds.map(String));
        filter._id = { $in: filter._id.$in.filter((id) => allow.has(String(id))) };
      } else {
        filter._id = { $in: genderIds };
      }
    }

    if (String(req.query.hasFace || '') === '1') {
      const withFace = await Profile.find({
        $or: [
          { faceVerified: true },
          { facePhotoUrl: { $nin: [null, ''] } },
          { 'photos.0': { $exists: true, $nin: [null, ''] } },
        ],
      })
        .select('userId')
        .lean();
      const faceIds = withFace.map((row) => row.userId);
      filter._id = filter._id ? { $in: faceIds } : { $in: faceIds };
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { _id: { $in: faceIds } }];
        delete filter.$or;
        delete filter._id;
      }
    }

    const total = await User.countDocuments(filter);
    const users = await User.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    const ids = users.map((user) => user._id);
    const profiles = await Profile.find({ userId: { $in: ids } })
      .select('userId name faceVerified faceSkipped facePhotoUrl photos city gender birthday')
      .lean();
    const byUser = new Map(profiles.map((profile) => [String(profile.userId), profile]));
    return success(res, {
      message: 'Users loaded',
      pagination: pagingMeta(page, limit, total),
      data: {
        users: users.map((user) => presentAdminUser(req, user, byUser.get(String(user._id)))),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const REASON_LABELS = {
  found_someone: 'Found someone',
  not_meeting_people: 'Not meeting people they like',
  too_many_notifications: 'Too many notifications',
  privacy: 'Privacy concerns',
  taking_break: 'Taking a break',
  other: 'Other',
};

const listDeletedAccounts = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePaging(req.query);
    const filter = { ...memberQuery, status: 'deleted' };
    const total = await User.countDocuments(filter);
    const users = await User.find(filter)
      .sort({ deletedAt: -1, updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    const ids = users.map((user) => user._id);
    const profiles = await Profile.find({ userId: { $in: ids } })
      .select('userId name city gender')
      .lean();
    const byUser = new Map(profiles.map((profile) => [String(profile.userId), profile]));
    return success(res, {
      message: 'Deleted accounts loaded',
      pagination: pagingMeta(page, limit, total),
      data: {
        accounts: users.map((user) => {
          const profile = byUser.get(String(user._id));
          return {
            id: String(user._id),
            email: user.email || '',
            phone: user.phone || '',
            name: profile?.name || '',
            city: profile?.city || '',
            gender: profile?.gender || '',
            reason: user.deletionReason || '',
            reasonLabel: REASON_LABELS[user.deletionReason] || user.deletionReason || '—',
            note: user.deletionNote || '',
            deletedAt: user.deletedAt || user.updatedAt,
            createdAt: user.createdAt,
          };
        }),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const userDetail = async (req, res, next) => {
  try {
    const user = await User.findOne({ _id: req.params.id, ...memberQuery }).lean();
    if (!user) return failure(res, { message: 'User not found', statusCode: 404 });
    const [profile, likesUsed, matchCount, subscription, payments, attempts] = await Promise.all([
      Profile.findOne({ userId: user._id }).lean(),
      Like.countDocuments({ fromUser: user._id, consumedFree: true }),
      Match.countDocuments({ users: user._id }),
      Subscription.findOne({ userId: user._id }).sort({ expiresAt: -1 }).lean(),
      Payment.find({ userId: user._id }).sort({ createdAt: -1 }).limit(5).lean(),
      FaceAttempt.find({ userId: user._id }).sort({ createdAt: -1 }).limit(10).select('success reason createdAt').lean(),
    ]);
    const settings = await getSettings();
    const trial = subscription && subscription.planId === 'trial' ? subscription : null;
    return success(res, {
      message: 'User loaded',
      data: {
        user: {
          id: String(user._id),
          email: user.email,
          name: profile?.name || '',
          city: profile?.city || '',
          gender: profile?.gender || '',
          registeredAt: user.createdAt,
          emailVerified: user.emailVerified,
          faceVerified: Boolean(profile?.faceVerified),
          faceVerifiedAt: profile?.faceVerifiedAt || null,
          faceSkipped: Boolean(profile?.faceSkipped),
          faceSkippedAt: profile?.faceSkippedAt || null,
          facePhotoUrl: profile?.facePhotoUrl
            ? absoluteUpload(req, profile.facePhotoUrl)
            : '',
          photos: (profile?.photos || []).map((photo) => absoluteUpload(req, photo)),
          onboardingComplete: user.onboardingComplete,
          homeReachedAt: user.homeReachedAt,
          freeLikesUsed: likesUsed,
          freeLikesRemaining: Math.max(
            0,
            (String(profile?.gender || '').toLowerCase().includes('wom')
              ? settings.freeLikeLimitWoman
              : settings.freeLikeLimitMan) - likesUsed,
          ),
          freeLikeLimit: String(profile?.gender || '').toLowerCase().includes('wom')
            ? settings.freeLikeLimitWoman
            : settings.freeLikeLimitMan,
          subscription: subscription
            ? {
                planId: subscription.planId,
                planName: subscription.planName,
                status: isEligible(subscription) ? subscription.status : 'expired',
                startsAt: subscription.startsAt,
                expiresAt: subscription.expiresAt,
              }
            : { status: 'free', planName: null, startsAt: null, expiresAt: null },
          trialStartsAt: trial?.startsAt || null,
          trialExpiresAt: trial?.expiresAt || null,
          matchCount,
          accountStatus: user.status,
          phone: user.phone || '',
          deletionReason: user.deletionReason || '',
          deletionReasonLabel: REASON_LABELS[user.deletionReason] || user.deletionReason || '',
          deletionNote: user.deletionNote || '',
          deletedAt: user.deletedAt || null,
          payments: payments.map((payment) => ({
            id: String(payment._id),
            planId: payment.planId,
            amount: payment.amount,
            status: payment.status,
            createdAt: payment.createdAt,
          })),
          faceAttempts: attempts.map((attempt) => ({
            success: attempt.success,
            reason: attempt.reason,
            createdAt: attempt.createdAt,
          })),
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

const broadcastPush = async (req, res, next) => {
  try {
    const title = String(req.body?.title || '').trim();
    const body = String(req.body?.body || req.body?.message || '').trim();
    if (!title || !body) {
      return failure(res, {
        message: 'Title and message are required',
        statusCode: 400,
      });
    }
    if (title.length > 80 || body.length > 240) {
      return failure(res, {
        message: 'Keep title under 80 characters and message under 240',
        statusCode: 400,
      });
    }

    const audience = String(req.body?.audience || 'all').trim().toLowerCase();
    const genderRaw = Array.isArray(req.body?.genders)
      ? req.body.genders
      : req.body?.gender
        ? [req.body.gender]
        : [];
    const genders = genderRaw.map((g) => String(g || '').trim()).filter(Boolean);
    const userIdsRaw = Array.isArray(req.body?.userIds) ? req.body.userIds : [];

    let members = [];
    if (audience === 'users') {
      const ids = userIdsRaw.map((id) => String(id || '')).filter(Boolean);
      if (!ids.length) {
        return failure(res, { message: 'Select at least one member', statusCode: 400 });
      }
      members = await User.find({
        ...memberQuery,
        status: { $ne: 'deleted' },
        _id: { $in: ids },
      })
        .select('_id')
        .lean();
    } else if (audience === 'gender') {
      if (!genders.length) {
        return failure(res, { message: 'Select at least one gender', statusCode: 400 });
      }
      const profiles = await Profile.find({
        $or: genders.map((g) => ({ gender: new RegExp(`^${escapeRegex(g)}$`, 'i') })),
      })
        .select('userId')
        .lean();
      members = await User.find({
        ...memberQuery,
        status: { $ne: 'deleted' },
        _id: { $in: profiles.map((row) => row.userId) },
      })
        .select('_id')
        .lean();
    } else {
      members = await User.find({ ...memberQuery, status: { $ne: 'deleted' } })
        .select('_id')
        .lean();
    }

    const result = await sendToUserIds(
      members.map((user) => user._id),
      {
        title,
        body,
        data: { type: 'admin_broadcast', route: 'Notifications' },
      },
    );

    // Also store an in-app alert for each member (best-effort, capped).
    const stamp = Date.now();
    const docs = members.slice(0, 500).map((user) => ({
      userId: user._id,
      type: 'admin_broadcast',
      title,
      body,
      data: { route: 'Notifications' },
      dedupeKey: `admin-broadcast:${stamp}:${user._id}`,
      read: false,
    }));
    if (docs.length) {
      await AppNotification.insertMany(docs, { ordered: false }).catch(() => {});
      members.slice(0, 500).forEach((user) => {
        emitToUser(user._id, 'notification:new', {
          type: 'admin_broadcast',
          title,
          body,
          data: { type: 'admin_broadcast', route: 'Notifications' },
        });
      });
    }

    return success(res, {
      message: 'Broadcast queued',
      data: {
        ...result,
        usersTargeted: members.length,
        title,
        body,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const listSubscriptions = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePaging(req.query);
    const total = await Subscription.countDocuments();
    const rows = await Subscription.find().sort({ expiresAt: 1 }).skip(skip).limit(limit).lean();
    const ids = rows.map((row) => row.userId);
    const users = await User.find({ _id: { $in: ids } }).select('email').lean();
    const byId = new Map(users.map((user) => [String(user._id), user.email]));
    return success(res, {
      message: 'Subscriptions loaded',
      pagination: pagingMeta(page, limit, total),
      data: {
        subscriptions: rows.map((row) => ({
          id: String(row._id),
          userId: String(row.userId),
          email: byId.get(String(row.userId)) || '',
          planId: row.planId,
          planName: row.planName,
          status: isEligible(row) ? row.status : row.status === 'cancelled' ? 'cancelled' : 'expired',
          startsAt: row.startsAt,
          expiresAt: row.expiresAt,
          daysLeft: daysUntil(row.expiresAt),
        })),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const listMatches = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePaging(req.query);
    const total = await Match.countDocuments();
    const matches = await Match.find().sort({ createdAt: -1 }).skip(skip).limit(limit).lean();
    return success(res, {
      message: 'Matches loaded',
      pagination: pagingMeta(page, limit, total),
      data: {
        matches: matches.map((match) => ({
          id: String(match._id),
          users: match.users.map(String),
          createdAt: match.createdAt,
          conversationId: match.conversationId ? String(match.conversationId) : null,
        })),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const patchSettings = async (req, res, next) => {
  try {
    const settings = await updateSettings(req.body || {});
    return success(res, { message: 'Settings saved', data: { settings } });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

const grantPackage = async (req, res, next) => {
  try {
    const userId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return failure(res, { message: 'Invalid user', statusCode: 400 });
    }
    const planId = String(req.body?.planId || '').trim();
    if (!planId) {
      return failure(res, { message: 'Select a package duration (plan ID)', statusCode: 400 });
    }
    const user = await User.findOne({
      _id: userId,
      ...memberQuery,
      status: { $ne: 'deleted' },
    });
    if (!user) return failure(res, { message: 'User not found', statusCode: 404 });
    const result = await adminGrantPlan(user._id, planId);
    return success(res, {
      message: `Package granted to ${user.email || user.phone}`,
      data: {
        subscription: result.subscription,
        payment: result.payment,
        boostCredits: result.boostCredits,
      },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

const onboardUser = async (req, res, next) => {
  try {
    const {
      email,
      password,
      phone,
      dialCode,
      name,
      city,
      gender,
      planId,
      completeOnboarding,
    } = req.body || {};

    const normalizedPhone = normalizePhone(phone, dialCode);
    if (!normalizedPhone) {
      return failure(res, { message: 'A valid phone number is required', statusCode: 400 });
    }
    if (!password || String(password).length < 6) {
      return failure(res, { message: 'Password (min 6 chars) is required', statusCode: 400 });
    }

    const phoneTaken = await User.findOne({ phone: normalizedPhone });
    if (phoneTaken) {
      return failure(res, { message: 'Phone number already registered', statusCode: 409 });
    }

    let emailNorm = null;
    if (email != null && String(email).trim() !== '') {
      emailNorm = String(email).toLowerCase().trim();
      if (!emailNorm.includes('@')) {
        return failure(res, { message: 'Valid email is required when provided', statusCode: 400 });
      }
      const existingEmail = await User.findOne({ email: emailNorm });
      if (existingEmail) {
        return failure(res, { message: 'Email already registered', statusCode: 409 });
      }
    }

    await ensurePlatform();
    const passwordHash = await bcrypt.hash(String(password), 10);
    const finishOnboarding = Boolean(completeOnboarding);
    const createPayload = {
      passwordHash,
      phone: normalizedPhone,
      phoneVerified: true,
      emailVerified: Boolean(emailNorm),
      onboardingComplete: finishOnboarding,
      homeReachedAt: finishOnboarding ? new Date() : null,
    };
    if (emailNorm) createPayload.email = emailNorm;

    const user = await User.create(createPayload);
    await Profile.create({
      userId: user._id,
      name: String(name || '').trim(),
      city: String(city || '').trim(),
      gender: String(gender || '').trim(),
    });
    await grantTrial(user._id);

    let granted = null;
    if (planId) {
      granted = await adminGrantPlan(user._id, String(planId).trim());
    }

    return success(res, {
      message: finishOnboarding
        ? 'Member created and marked onboarded'
        : 'Member created. They can finish onboarding in the app.',
      statusCode: 201,
      data: {
        user: {
          id: String(user._id),
          email: user.email || '',
          phone: user.phone,
          onboardingComplete: user.onboardingComplete,
        },
        subscription: granted?.subscription || null,
      },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

module.exports = {
  summary,
  listUsers,
  listDeletedAccounts,
  userDetail,
  listSubscriptions,
  listMatches,
  patchSettings,
  broadcastPush,
  grantPackage,
  onboardUser,
};
