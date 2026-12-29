const Coupon = require('../models/Coupon');
const CouponRedemption = require('../models/CouponRedemption');
const { resolvePlan } = require('./packageCatalogService');

const fail = (message, statusCode = 400, code = 'COUPON_INVALID') => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
};

const money = (value) => Math.max(0, Math.round(Number(value) || 0));

const normalizeCode = (value) => String(value || '').trim().toUpperCase();

const presentCoupon = (row) => ({
  id: String(row._id),
  code: row.code,
  title: row.title,
  description: row.description || '',
  discountType: row.discountType,
  discountValue: money(row.discountValue),
  maxDiscount: money(row.maxDiscount),
  minAmount: money(row.minAmount),
  appliesTo: row.appliesTo || 'all',
  planIds: Array.isArray(row.planIds) ? row.planIds.map(String) : [],
  active: row.active !== false,
  startsAt: row.startsAt || null,
  expiresAt: row.expiresAt || null,
  usageLimit: money(row.usageLimit),
  usedCount: money(row.usedCount),
  perUserLimit: Math.max(0, Math.round(Number(row.perUserLimit) || 0)),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const parseCouponInput = (body = {}, { partial = false } = {}) => {
  const patch = {};
  if (!partial || body.code != null) {
    const code = normalizeCode(body.code);
    if (!code) throw fail('Coupon code is required');
    patch.code = code;
  }
  if (!partial || body.title != null) {
    const title = String(body.title || '').trim();
    if (!title) throw fail('Coupon title is required');
    patch.title = title;
  }
  if (!partial || body.description != null) {
    patch.description = String(body.description || '').trim();
  }
  if (!partial || body.discountType != null) {
    const discountType = String(body.discountType || '').trim();
    if (!['percent', 'flat'].includes(discountType)) {
      throw fail('Discount type must be percent or flat');
    }
    patch.discountType = discountType;
  }
  if (!partial || body.discountValue != null) {
    const discountValue = Number(body.discountValue);
    if (!Number.isFinite(discountValue) || discountValue < 0) {
      throw fail('Discount cannot be negative');
    }
    patch.discountValue = discountValue;
  }
  if (patch.discountType === 'percent' || body.discountType === 'percent') {
    const value = patch.discountValue != null ? patch.discountValue : Number(body.discountValue);
    if (Number.isFinite(value) && value > 100) {
      throw fail('Percent discount cannot be more than 100');
    }
  }
  if (body.maxDiscount != null) {
    const maxDiscount = Number(body.maxDiscount);
    if (!Number.isFinite(maxDiscount) || maxDiscount < 0) {
      throw fail('Max discount cannot be negative');
    }
    patch.maxDiscount = money(maxDiscount);
  }
  if (body.minAmount != null) {
    const minAmount = Number(body.minAmount);
    if (!Number.isFinite(minAmount) || minAmount < 0) {
      throw fail('Minimum amount cannot be negative');
    }
    patch.minAmount = money(minAmount);
  }
  if (!partial || body.appliesTo != null) {
    const appliesTo = String(body.appliesTo || 'all').trim();
    if (!['all', 'plans', 'boosts', 'selected'].includes(appliesTo)) {
      throw fail('Choose all, plans, boosts, or selected items');
    }
    patch.appliesTo = appliesTo;
  }
  if (!partial || body.planIds != null) {
    patch.planIds = Array.isArray(body.planIds)
      ? [...new Set(body.planIds.map((id) => String(id || '').trim()).filter(Boolean))]
      : [];
  }
  if ((patch.appliesTo || body.appliesTo) === 'selected' && !(patch.planIds || body.planIds || []).length) {
    throw fail('Select at least one plan or Boost');
  }
  if (body.active != null) patch.active = Boolean(body.active);
  if (body.startsAt !== undefined) patch.startsAt = body.startsAt ? new Date(body.startsAt) : null;
  if (body.expiresAt !== undefined) patch.expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
  if (body.usageLimit != null) {
    const usageLimit = Number(body.usageLimit);
    if (!Number.isFinite(usageLimit) || usageLimit < 0) throw fail('Usage limit cannot be negative');
    patch.usageLimit = Math.round(usageLimit);
  }
  if (body.perUserLimit != null) {
    const perUserLimit = Number(body.perUserLimit);
    if (!Number.isFinite(perUserLimit) || perUserLimit < 0) {
      throw fail('Per-user limit cannot be negative');
    }
    patch.perUserLimit = Math.round(perUserLimit);
  }
  return patch;
};

const couponAppliesToPlan = (coupon, plan) => {
  const appliesTo = coupon.appliesTo || 'all';
  if (appliesTo === 'all') return true;
  if (appliesTo === 'plans') return plan.kind === 'subscription';
  if (appliesTo === 'boosts') return plan.kind === 'boost';
  const ids = new Set((coupon.planIds || []).map(String));
  return ids.has(String(plan.id)) || ids.has(String(plan.packageId));
};

const computeDiscount = (amount, coupon) => {
  const price = money(amount);
  if (coupon.discountType === 'percent') {
    let off = Math.round((price * Number(coupon.discountValue || 0)) / 100);
    const cap = money(coupon.maxDiscount);
    if (cap > 0) off = Math.min(off, cap);
    off = Math.min(price, Math.max(0, off));
    return { discountAmount: off, payable: Math.max(0, price - off) };
  }
  const off = Math.min(price, money(coupon.discountValue));
  return { discountAmount: off, payable: Math.max(0, price - off) };
};

const couponWindowOpen = (coupon, now = new Date()) => {
  if (coupon.active === false) return 'This coupon is turned off';
  if (coupon.startsAt && new Date(coupon.startsAt).getTime() > now.getTime()) {
    return 'This coupon is not active yet';
  }
  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() <= now.getTime()) {
    return 'This coupon has expired';
  }
  if (money(coupon.usageLimit) > 0 && money(coupon.usedCount) >= money(coupon.usageLimit)) {
    return 'This coupon has been fully used';
  }
  return '';
};

const quoteForPlan = async (userId, plan, coupon) => {
  const amount = money(plan.price);
  const closed = couponWindowOpen(coupon);
  if (closed) return { eligible: false, reason: closed, discountAmount: 0, payable: amount };
  if (!couponAppliesToPlan(coupon, plan)) {
    return {
      eligible: false,
      reason: 'This coupon does not apply to the selected plan',
      discountAmount: 0,
      payable: amount,
    };
  }
  if (amount < money(coupon.minAmount)) {
    return {
      eligible: false,
      reason: `Add ₹${money(coupon.minAmount) - amount} more to use this coupon`,
      discountAmount: 0,
      payable: amount,
    };
  }
  const perUserLimit = Math.max(0, Math.round(Number(coupon.perUserLimit) || 0));
  if (userId && perUserLimit > 0) {
    const used = await CouponRedemption.countDocuments({ couponId: coupon._id, userId });
    if (used >= perUserLimit) {
      return {
        eligible: false,
        reason: 'You already used this coupon',
        discountAmount: 0,
        payable: amount,
      };
    }
  }
  const priced = computeDiscount(amount, coupon);
  return { eligible: true, reason: '', ...priced };
};

const listCouponsAdmin = async () => {
  const rows = await Coupon.find({}).sort({ createdAt: -1 }).lean();
  return rows.map(presentCoupon);
};

const createCoupon = async (body) => {
  const patch = parseCouponInput(body);
  try {
    const row = await Coupon.create(patch);
    return presentCoupon(row.toObject());
  } catch (error) {
    if (error && error.code === 11000) throw fail('That coupon code already exists', 409);
    throw error;
  }
};

const updateCoupon = async (id, body) => {
  const patch = parseCouponInput(body, { partial: true });
  const row = await Coupon.findByIdAndUpdate(id, { $set: patch }, { new: true });
  if (!row) throw fail('Coupon not found', 404);
  return presentCoupon(row.toObject());
};

const deleteCoupon = async (id) => {
  const row = await Coupon.findByIdAndDelete(id);
  if (!row) throw fail('Coupon not found', 404);
  return presentCoupon(row.toObject());
};

const listAvailableCoupons = async (userId, planId) => {
  const plan = await resolvePlan(planId, { forPurchase: true });
  if (!plan) throw fail('Unknown package', 400, 'UNKNOWN_PLAN');
  const rows = await Coupon.find({ active: true }).sort({ createdAt: -1 }).lean();
  const coupons = [];
  for (const row of rows) {
    const quote = await quoteForPlan(userId, plan, row);
    coupons.push({
      ...presentCoupon(row),
      eligible: quote.eligible,
      reason: quote.reason,
      saveAmount: quote.discountAmount,
      payable: quote.payable,
    });
  }
  coupons.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.saveAmount - a.saveAmount);
  return {
    plan: {
      id: plan.id,
      name: plan.name,
      kind: plan.kind,
      price: money(plan.price),
    },
    coupons,
  };
};

const applyCouponToPlan = async (userId, plan, couponCode) => {
  const amount = money(plan.price);
  const code = normalizeCode(couponCode);
  if (!code) {
    return {
      plan: { ...plan, price: amount },
      coupon: null,
      originalAmount: amount,
      discountAmount: 0,
      payable: amount,
    };
  }
  const coupon = await Coupon.findOne({ code });
  if (!coupon) throw fail('Coupon not found', 404, 'COUPON_NOT_FOUND');
  const quote = await quoteForPlan(userId, plan, coupon);
  if (!quote.eligible) throw fail(quote.reason || 'This coupon cannot be used');
  return {
    plan: { ...plan, price: quote.payable },
    coupon,
    originalAmount: amount,
    discountAmount: quote.discountAmount,
    payable: quote.payable,
  };
};

const redeemCoupon = async ({ coupon, userId, paymentId, planId, discountAmount }) => {
  if (!coupon?._id || !userId) return null;
  await Coupon.updateOne({ _id: coupon._id }, { $inc: { usedCount: 1 } });
  return CouponRedemption.create({
    couponId: coupon._id,
    userId,
    paymentId: paymentId || null,
    planId: planId || '',
    discountAmount: money(discountAmount),
  });
};

module.exports = {
  presentCoupon,
  computeDiscount,
  parseCouponInput,
  listCouponsAdmin,
  createCoupon,
  updateCoupon,
  deleteCoupon,
  listAvailableCoupons,
  applyCouponToPlan,
  redeemCoupon,
  normalizeCode,
};
