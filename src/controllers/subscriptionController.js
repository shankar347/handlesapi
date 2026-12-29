const env = require('../config/env');
const Profile = require('../models/Profile');
const { success, failure } = require('../utils/apiResponse');
const { currentSubscription, isEligible } = require('../services/platformService');
const {
  purchasePlan,
  cancelSubscription,
  createRazorpayOrder,
  verifyRazorpayPayment,
} = require('../services/subscriptionService');
const { isPaidPlan, isBoostedNow } = require('../services/matchPreferences');
const packageCatalogService = require('../services/packageCatalogService');
const razorpayService = require('../services/razorpayService');

const BOOST_HOURS = 1;

const present = (subscription) => {
  if (!subscription) {
    return { status: 'free', eligible: false, planId: null, planName: null };
  }
  const eligible = isEligible(subscription);
  const expired = new Date(subscription.expiresAt).getTime() <= Date.now();
  let status = subscription.status || 'free';
  if (!eligible && status !== 'cancelled') {
    status = expired ? 'expired' : status;
  }
  return {
    planId: subscription.planId,
    planName: subscription.planName,
    status,
    startsAt: subscription.startsAt,
    expiresAt: subscription.expiresAt,
    eligible,
    cancelledAt: subscription.cancelledAt,
  };
};

const getMine = async (req, res, next) => {
  try {
    const [subscription, profile, catalog] = await Promise.all([
      currentSubscription(req.user._id),
      Profile.findOne({ userId: req.user._id }).select('boostedUntil boostCredits').lean(),
      packageCatalogService.listPackagesMobile(),
    ]);
    return success(res, {
      message: 'Subscription loaded',
      data: {
        subscription: present(subscription),
        boost: {
          active: isBoostedNow(profile),
          boostedUntil: profile?.boostedUntil || null,
          credits: Math.max(0, Number(profile?.boostCredits) || 0),
        },
        packages: catalog.packages,
        boosts: catalog.boosts,
        plans: catalog.plans,
        razorpayConfigured: razorpayService.isConfigured(),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const listPackages = async (req, res, next) => {
  try {
    const catalog = await packageCatalogService.listPackagesMobile();
    return success(res, {
      message: 'Subscription packages loaded',
      data: catalog,
    });
  } catch (error) {
    return next(error);
  }
};

/** Activate one Boost credit for 1 hour of Discover visibility. */
const activateBoost = async (req, res, next) => {
  try {
    const profile = await Profile.findOne({ userId: req.user._id });
    if (!profile) {
      return failure(res, { message: 'Profile not found', statusCode: 404 });
    }
    const credits = Math.max(0, Number(profile.boostCredits) || 0);
    const subscription = await currentSubscription(req.user._id);
    const hasPlan =
      subscription && isEligible(subscription) && isPaidPlan(subscription.planId);

    if (credits < 1 && !hasPlan) {
      return failure(res, {
        message: 'Buy a Boost pack or Handles+ to boost your profile.',
        statusCode: 402,
        data: { code: 'BOOST_CREDITS_REQUIRED' },
      });
    }

    if (credits >= 1) {
      profile.boostCredits = credits - 1;
    }

    const now = Date.now();
    const currentEnd = profile.boostedUntil ? new Date(profile.boostedUntil).getTime() : 0;
    const base = currentEnd > now ? currentEnd : now;
    profile.boostedUntil = new Date(base + BOOST_HOURS * 60 * 60 * 1000);
    await profile.save();
    return success(res, {
      message: 'Boost is on — you’re higher in Discover for 1 hour.',
      data: {
        boost: {
          active: true,
          boostedUntil: profile.boostedUntil,
          credits: Math.max(0, Number(profile.boostCredits) || 0),
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

/** Internal/dev purchase — blocked in production when Razorpay is configured. */
const purchase = async (req, res, next) => {
  try {
    if (env.isProduction && razorpayService.isConfigured()) {
      return failure(res, {
        message: 'Use Razorpay checkout in production',
        statusCode: 400,
        data: { code: 'USE_RAZORPAY' },
      });
    }
    const { subscription, payment } = await purchasePlan(req.user._id, req.body?.planId, {
      couponCode: req.body?.couponCode,
    });
    return success(res, {
      message: 'Payment was successful',
      statusCode: 201,
      data: {
        subscription: present(subscription),
        payment: { id: payment._id, amount: payment.amount, status: payment.status },
      },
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

const createOrder = async (req, res, next) => {
  try {
    const created = await createRazorpayOrder(req.user._id, req.body?.planId, {
      couponCode: req.body?.couponCode,
    });
    if (created.freeCheckout) {
      return success(res, {
        message: 'Coupon covered this purchase',
        statusCode: 201,
        data: {
          freeCheckout: true,
          order: null,
          subscription: created.subscription,
          payment: created.payment,
          plan: {
            id: created.plan.id,
            name: created.plan.name,
            price: created.plan.price,
            days: created.plan.days,
          },
        },
      });
    }
    return success(res, {
      message: 'Razorpay order created',
      statusCode: 201,
      data: {
        order: created.order,
        plan: {
          id: created.plan.id,
          name: created.plan.name,
          price: created.plan.price,
          days: created.plan.days,
        },
      },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, {
        message: error.message,
        statusCode: error.statusCode,
        data: { code: error.code },
      });
    }
    return next(error);
  }
};

const verifyPayment = async (req, res, next) => {
  try {
    const result = await verifyRazorpayPayment(req.user._id, {
      planId: req.body?.planId,
      razorpay_order_id: req.body?.razorpay_order_id,
      razorpay_payment_id: req.body?.razorpay_payment_id,
      razorpay_signature: req.body?.razorpay_signature,
    });
    return success(res, {
      message: 'Payment verified',
      data: {
        subscription: present(result.subscription),
        payment: {
          id: result.payment._id,
          amount: result.payment.amount,
          status: result.payment.status,
        },
        alreadyPaid: Boolean(result.alreadyPaid),
      },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, {
        message: error.message,
        statusCode: error.statusCode,
        data: { code: error.code },
      });
    }
    return next(error);
  }
};

const cancel = async (req, res, next) => {
  try {
    const subscription = await cancelSubscription(req.user._id);
    return success(res, {
      message: 'Subscription cancelled',
      data: { subscription: present(subscription) },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

module.exports = {
  getMine,
  listPackages,
  purchase,
  cancel,
  createOrder,
  verifyPayment,
  activateBoost,
};
