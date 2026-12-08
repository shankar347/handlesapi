const Block = require('../models/Block');
const User = require('../models/User');
const Profile = require('../models/Profile');
const { success, failure } = require('../utils/apiResponse');
const { absolutize } = require('../services/profileMediaService');

const listBlocked = async (req, res, next) => {
  try {
    const rows = await Block.find({ blockerId: req.user._id }).sort({ createdAt: -1 }).lean();
    const ids = rows.map((r) => r.blockedId);
    const [users, profiles] = await Promise.all([
      User.find({ _id: { $in: ids } }).select('email status').lean(),
      Profile.find({ userId: { $in: ids } }).select('userId name photos primaryPhotoIndex').lean(),
    ]);
    const byUser = new Map(users.map((u) => [String(u._id), u]));
    const byProfile = new Map(profiles.map((p) => [String(p.userId), p]));
    return success(res, {
      message: 'Blocked users loaded',
      data: {
        blocked: rows.map((row) => {
          const profile = byProfile.get(String(row.blockedId));
          const photos = profile?.photos || [];
          const photo = photos[profile?.primaryPhotoIndex || 0] || photos[0] || '';
          return {
            id: String(row._id),
            userId: String(row.blockedId),
            name: profile?.name || 'Member',
            photo: absolutize(photo) || photo,
            blockedAt: row.createdAt,
            status: byUser.get(String(row.blockedId))?.status || 'unknown',
          };
        }),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const blockUser = async (req, res, next) => {
  try {
    const blockedId = String(req.body?.userId || req.params.userId || '').trim();
    if (!blockedId) {
      return failure(res, { message: 'userId is required', statusCode: 400 });
    }
    if (blockedId === String(req.user._id)) {
      return failure(res, { message: 'You cannot block yourself', statusCode: 400 });
    }
    const exists = await User.findById(blockedId).select('_id').lean();
    if (!exists) {
      return failure(res, { message: 'User not found', statusCode: 404 });
    }
    await Block.findOneAndUpdate(
      { blockerId: req.user._id, blockedId },
      { blockerId: req.user._id, blockedId },
      { upsert: true, new: true },
    );
    return success(res, { message: 'User blocked', statusCode: 201, data: { blockedId } });
  } catch (error) {
    return next(error);
  }
};

const unblockUser = async (req, res, next) => {
  try {
    const blockedId = String(req.params.userId || '').trim();
    await Block.deleteOne({ blockerId: req.user._id, blockedId });
    return success(res, { message: 'User unblocked', data: { blockedId } });
  } catch (error) {
    return next(error);
  }
};

module.exports = { listBlocked, blockUser, unblockUser };
