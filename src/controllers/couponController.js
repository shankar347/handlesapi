const { success, failure } = require('../utils/apiResponse');
const couponService = require('../services/couponService');

const listAvailable = async (req, res, next) => {
  try {
    const planId = String(req.query.planId || '').trim();
    if (!planId) {
      return failure(res, { message: 'planId is required', statusCode: 400 });
    }
    const data = await couponService.listAvailableCoupons(req.user._id, planId);
    return success(res, { message: 'Coupons loaded', data });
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

module.exports = { listAvailable };
