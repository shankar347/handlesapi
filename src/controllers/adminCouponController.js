const { success, failure } = require('../utils/apiResponse');
const couponService = require('../services/couponService');

const sendError = (res, error, next) => {
  if (error.statusCode) {
    return failure(res, {
      message: error.message,
      statusCode: error.statusCode,
      data: { code: error.code || null },
    });
  }
  return next(error);
};

const listCoupons = async (req, res, next) => {
  try {
    const coupons = await couponService.listCouponsAdmin();
    return success(res, { message: 'Coupons loaded', data: { coupons } });
  } catch (error) {
    return sendError(res, error, next);
  }
};

const createCoupon = async (req, res, next) => {
  try {
    const coupon = await couponService.createCoupon(req.body || {});
    return success(res, { message: 'Coupon created', statusCode: 201, data: { coupon } });
  } catch (error) {
    return sendError(res, error, next);
  }
};

const updateCoupon = async (req, res, next) => {
  try {
    const coupon = await couponService.updateCoupon(req.params.id, req.body || {});
    return success(res, { message: 'Coupon updated', data: { coupon } });
  } catch (error) {
    return sendError(res, error, next);
  }
};

const deleteCoupon = async (req, res, next) => {
  try {
    const coupon = await couponService.deleteCoupon(req.params.id);
    return success(res, { message: 'Coupon deleted', data: { coupon } });
  } catch (error) {
    return sendError(res, error, next);
  }
};

module.exports = { listCoupons, createCoupon, updateCoupon, deleteCoupon };
