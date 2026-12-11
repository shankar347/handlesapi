const { success, failure } = require('../utils/apiResponse');
const {
  createLike,
  entitlementFor,
  listReceivedLikes,
  listSentLikes,
} = require('../services/likeService');
const { canSeeWhoLikedYou, FEATURE } = require('../services/entitlementService');

const status = async (req, res, next) => {
  try {
    const [entitlement, seeLikes] = await Promise.all([
      entitlementFor(req.user._id),
      canSeeWhoLikedYou(req.user._id),
    ]);
    return success(res, {
      message: 'Like status',
      data: {
        ...entitlement,
        features: {
          [FEATURE.SEE_LIKES]: Boolean(seeLikes.allowed),
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

const received = async (req, res, next) => {
  try {
    const access = await canSeeWhoLikedYou(req.user._id);
    if (!access.allowed) {
      return failure(res, {
        message: 'Upgrade to see who liked you',
        statusCode: 402,
        data: {
          code: 'SUBSCRIPTION_REQUIRED',
          feature: FEATURE.SEE_LIKES,
          likes: [],
          blurred: true,
        },
      });
    }
    const likes = await listReceivedLikes(req.user._id);
    return success(res, { message: 'Likes you', data: { likes } });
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

module.exports = { status, received, sent, likeProfile };
