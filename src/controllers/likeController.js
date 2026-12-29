const { success, failure } = require('../utils/apiResponse');
const Like = require('../models/Like');
const Pass = require('../models/Pass');
const { pickLatestSwipe } = require('../utils/swipeHistory');
const {
  createLike,
  createPass,
  undoLastSwipe,
  entitlementFor,
  listReceivedLikes,
  listSentLikes,
} = require('../services/likeService');
const { canSeeWhoLikedYou, FEATURE } = require('../services/entitlementService');

const status = async (req, res, next) => {
  try {
    const [entitlement, seeLikes, lastLike, lastPass] = await Promise.all([
      entitlementFor(req.user._id),
      canSeeWhoLikedYou(req.user._id),
      Like.findOne({ fromUser: req.user._id }).sort({ createdAt: -1 }).select('toUser createdAt').lean(),
      Pass.findOne({ fromUser: req.user._id }).sort({ createdAt: -1 }).select('toUser createdAt').lean(),
    ]);
    const latest = pickLatestSwipe(lastLike, lastPass);
    return success(res, {
      message: 'Like status',
      data: {
        ...entitlement,
        hasUndo: Boolean(latest),
        lastSwipe: latest
          ? { kind: latest.kind, toUserId: latest.toUserId }
          : null,
        features: {
          [FEATURE.SEE_LIKES]: Boolean(seeLikes.allowed),
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

const teaserLike = (like) => ({
  id: like.id,
  userId: like.userId,
  name: 'Someone',
  photo: like.photo || null,
  photos: Array.isArray(like.photos) ? like.photos.slice(0, 2) : [],
  blurred: true,
});

const received = async (req, res, next) => {
  try {
    const likes = await listReceivedLikes(req.user._id);
    const access = await canSeeWhoLikedYou(req.user._id);
    if (!access.allowed) {
      return success(res, {
        message: 'Likes teaser',
        data: {
          blurred: true,
          count: likes.length,
          likes: likes.map(teaserLike),
          code: 'SUBSCRIPTION_REQUIRED',
          feature: FEATURE.SEE_LIKES,
        },
      });
    }
    return success(res, {
      message: 'Likes you',
      data: { likes, blurred: false, count: likes.length },
    });
  } catch (error) {
    return next(error);
  }
};

const sent = async (req, res, next) => {
  try {
    const likes = await listSentLikes(req.user._id);
    return success(res, { message: 'Profiles you liked', data: { likes } });
  } catch (error) {
    return next(error);
  }
};

const likeProfile = async (req, res, next) => {
  try {
    const result = await createLike(req.user._id, req.body?.toUserId, {
      kind: req.body?.kind,
      photoIndex: req.body?.photoIndex,
      comment: req.body?.comment,
    });
    return success(res, {
      message: result.matched ? 'It is a match' : result.created ? 'Like saved' : 'Like already saved',
      statusCode: result.created ? 201 : 200,
      data: {
        created: result.created,
        matched: result.matched,
        conversationId: result.conversationId || null,
        entitlement: result.entitlement,
      },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, {
        message: error.message,
        statusCode: error.statusCode,
        data: {
          code: error.code || null,
          feature: error.feature || null,
        },
      });
    }
    return next(error);
  }
};

const passProfile = async (req, res, next) => {
  try {
    const result = await createPass(req.user._id, req.body?.toUserId);
    return success(res, {
      message: result.created ? 'Passed' : 'Already passed',
      data: { created: result.created },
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

const undoSwipe = async (req, res, next) => {
  try {
    const result = await undoLastSwipe(req.user._id);
    return success(res, {
      message: result.undone === 'like' ? 'Like undone' : 'Pass undone',
      data: result,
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

module.exports = { status, received, sent, likeProfile, passProfile, undoSwipe };
