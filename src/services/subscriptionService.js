const Payment = require('../models/Payment');
const Profile = require('../models/Profile');
const Subscription = require('../models/Subscription');
const Like = require('../models/Like');
const { notifyOnce, notifyInOrder } = require('./notificationService');
const {
  getSettings,
  currentSubscription,
  isEligible,
  daysUntil,
  startTrial,
} = require('./platformService');
const { resolvePlan } = require('./packageCatalogService');
const razorpayService = require('./razorpayService');
const { publicBaseUrl } = require('./profileMediaService');

/** Razorpay fetches this URL from their servers — must be public HTTPS (not LAN/localhost). */
const razorpayLogoUrl = () => {
  const base = String(
    process.env.MEDIA_PUBLIC_URL ||
      process.env.PUBLIC_API_URL ||
      process.env.API_PUBLIC_URL ||
      'https://handlesapi.vercel.app',
  ).replace(/\/$/, '');
  const file =
    String(process.env.RAZORPAY_LOGO_FILE || 'app-logo.png').trim() || 'app-logo.png';
  return `${base}/uploads/branding/${file}`;
};

const markPaymentPaid = async (userId, plan, paymentMeta = {}) => {
  let payment = null;
  if (paymentMeta.paymentId) {
    payment = await Payment.findByIdAndUpdate(
      paymentMeta.paymentId,
      {
        $set: {
          status: 'paid',
          provider: paymentMeta.provider || 'razorpay',
          razorpayOrderId: paymentMeta.razorpayOrderId || '',
          razorpayPaymentId: paymentMeta.razorpayPaymentId || '',
          razorpaySignature: paymentMeta.razorpaySignature || '',
        },
      },
      { new: true },
    );
  }
  if (!payment) {
    payment = await Payment.create({
      userId,
      planId: plan.id,
      amount: plan.price,
      originalAmount: paymentMeta.originalAmount || plan.price,
      discountAmount: paymentMeta.discountAmount || 0,
      couponCode: paymentMeta.coupon?.code || '',
      couponId: paymentMeta.coupon?._id || null,
      currency: 'INR',
      status: 'paid',
      provider: paymentMeta.provider || 'internal',
      razorpayOrderId: paymentMeta.razorpayOrderId || '',
      razorpayPaymentId: paymentMeta.razorpayPaymentId || '',
      razorpaySignature: paymentMeta.razorpaySignature || '',
    });
  }
  if (payment?.couponId) {
    const CouponRedemption = require('../models/CouponRedemption');
    const already = await CouponRedemption.findOne({ paymentId: payment._id }).lean();
    if (!already) {
      const Coupon = require('../models/Coupon');
      const coupon = paymentMeta.coupon || (await Coupon.findById(payment.couponId));
      if (coupon) {
        const { redeemCoupon } = require('./couponService');
        await redeemCoupon({
          coupon,
          userId,
          paymentId: payment._id,
          planId: plan.id,
          discountAmount: payment.discountAmount || paymentMeta.discountAmount || 0,
        }).catch(() => null);
      }
    }
  }
  return payment;
};

/** One-time Boost packs — credit profile without touching subscription. */
const activateBoostPack = async (userId, plan, paymentMeta = {}) => {
  const credits = Math.max(1, Number(plan.boostCount) || 1);
  const profile = await Profile.findOneAndUpdate(
    { userId },
    { $inc: { boostCredits: credits } },
    { new: true },
  );
  if (!profile) {
    const error = new Error('Profile not found');
    error.statusCode = 404;
    throw error;
  }
  const payment = await markPaymentPaid(userId, plan, paymentMeta);
  await notifyOnce(userId, {
    dedupeKey: `payment:${payment._id}`,
    type: 'payment_success',
    title: 'Boost pack ready',
    body: `${plan.name} added. You have ${profile.boostCredits} Boost${
      profile.boostCredits === 1 ? '' : 's'
    } to use.`,
    data: { route: 'Subscription', planId: plan.id },
  });
  const subscription = await currentSubscription(userId);
  return { subscription, payment, boostCredits: profile.boostCredits };
};

const activatePaidPlan = async (userId, plan, paymentMeta = {}) => {
  if (plan.kind === 'boost') {
    return activateBoostPack(userId, plan, paymentMeta);
  }

  const previous = await currentSubscription(userId);
  const hadPaid = previous && previous.planId !== 'trial';
  const startsAt = new Date();
  const base = previous && isEligible(previous) ? new Date(previous.expiresAt) : startsAt;
  const expiresAt = new Date(base.getTime() + plan.days * 24 * 60 * 60 * 1000);

  let subscription = previous;
  if (!subscription) {
    subscription = await Subscription.create({
      userId,
      planId: plan.id,
      planName: plan.name,
      status: 'active',
      startsAt,
      expiresAt,
    });
  } else {
    subscription.planId = plan.id;
    subscription.planName = plan.name;
    subscription.status = 'active';
    subscription.startsAt = subscription.startsAt || startsAt;
    subscription.expiresAt = expiresAt;
    subscription.cancelledAt = null;
    if (hadPaid) subscription.renewedAt = new Date();
    await subscription.save();
  }

  const payment = await markPaymentPaid(userId, plan, paymentMeta);

  const { buildBrandedNotification } = require('./richNotificationService');
  const welcome = buildBrandedNotification({
    type: 'plan_active',
    title: plan.kind === 'boost' ? 'Boost pack ready' : `Welcome to ${plan.name}!`,
    body:
      plan.kind === 'boost'
        ? `${plan.name} is ready to use.`
        : hadPaid
          ? `Your ${plan.name} membership was renewed through ${expiresAt.toDateString()}.`
          : `Your ${plan.name} membership is now active.`,
    route: 'Subscription',
    actions: [{ id: 'EXPLORE_PREMIUM', label: 'Explore Premium' }],
    extraData: { planId: plan.id },
  });
  const paymentNotes = [
    {
      dedupeKey: `payment:${payment._id}`,
      type: 'payment_success',
      title: 'Payment confirmation',
      body: `${plan.name} · payment successful.`,
      imageUrl: welcome.imageUrl,
      actions: welcome.actions,
      data: { ...welcome.data, type: 'payment_success', planId: plan.id },
    },
    {
      dedupeKey: `plan-active:${subscription._id}:${plan.id}:${expiresAt.toISOString()}`,
      type: welcome.type,
      title: welcome.title,
      body: welcome.body,
      imageUrl: welcome.imageUrl,
      actions: welcome.actions,
      data: welcome.data,
    },
  ];
  if (hadPaid) {
    paymentNotes.push({
      dedupeKey: `renewed:${subscription._id}:${expiresAt.toISOString()}`,
      type: 'subscription_renewed',
      title: 'Subscription renewed',
      body: `Your ${plan.name} subscription has been renewed.`,
      imageUrl: welcome.imageUrl,
      data: { route: 'Subscription', type: 'subscription_renewed' },
    });
  }
  await notifyInOrder(userId, paymentNotes);
  return { subscription, payment };
};

const planRank = (plan) => {
  const order = Number(plan?.displayOrder);
  if (Number.isFinite(order) && order > 0) return order;
  return Number(plan?.price) || 0;
};

const sameMembershipPackage = (currentPlan, nextPlan) => {
  if (!currentPlan || !nextPlan) return false;
  if (currentPlan.packageId && nextPlan.packageId) {
    return String(currentPlan.packageId) === String(nextPlan.packageId);
  }
  if (currentPlan.tier && nextPlan.tier) {
    return String(currentPlan.tier) === String(nextPlan.tier);
  }
  return String(currentPlan.id) === String(nextPlan.id);
};

/** Paid memberships: no repurchase of the same package; only a higher package. Boost packs can repeat. */
const assertCanPurchasePlan = async (userId, plan) => {
  if (!plan || plan.kind === 'boost') return;
  const current = await currentSubscription(userId);
  if (!current || !isEligible(current) || current.planId === 'trial') return;

  let currentPlan = null;
  try {
    currentPlan = await resolvePlan(current.planId, { forPurchase: false });
  } catch {
    currentPlan = null;
  }

  if (
    String(current.planId) === String(plan.id) ||
    sameMembershipPackage(currentPlan, plan)
  ) {
    const error = new Error(
      'You already have this package. Choose a higher Elite plan to upgrade.',
    );
    error.statusCode = 409;
    error.code = 'SAME_PACKAGE';
    throw error;
  }

  if (currentPlan && planRank(plan) < planRank(currentPlan)) {
    const error = new Error(
      'You already have a higher plan. Upgrade only — downgrades are not available.',
    );
    error.statusCode = 409;
    error.code = 'DOWNGRADE_NOT_ALLOWED';
    throw error;
  }
};

/** Dev/internal purchase (no gateway). Prefer Razorpay when keys exist. */
const quoteCheckout = async (userId, planId, couponCode) => {
  const plan = await resolvePlan(planId, { forPurchase: true });
  if (!plan) {
    const error = new Error('Unknown package');
    error.statusCode = 400;
    throw error;
  }
  await assertCanPurchasePlan(userId, plan);
  const { applyCouponToPlan } = require('./couponService');
  return applyCouponToPlan(userId, plan, couponCode);
};

const purchasePlan = async (userId, planId, extras = {}) => {
  const quote = await quoteCheckout(userId, planId, extras.couponCode);
  const result = await activatePaidPlan(userId, quote.plan, {
    provider: 'internal',
    coupon: quote.coupon,
    originalAmount: quote.originalAmount,
    discountAmount: quote.discountAmount,
  });
  return result;
};

const createRazorpayOrder = async (userId, planId, extras = {}) => {
  const quote = await quoteCheckout(userId, planId, extras.couponCode);
  const plan = quote.plan;
  if (quote.payable <= 0) {
    const paid = await activatePaidPlan(userId, plan, {
      provider: 'coupon',
      coupon: quote.coupon,
      originalAmount: quote.originalAmount,
      discountAmount: quote.discountAmount,
    });
    return { plan, payment: paid.payment, order: null, freeCheckout: true, subscription: paid.subscription };
  }
  if (!razorpayService.isConfigured()) {
    const error = new Error(
      'Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to enable checkout. Until then use the test purchase in development.',
    );
    error.statusCode = 503;
    error.code = 'RAZORPAY_NOT_CONFIGURED';
    throw error;
  }

  const payment = await Payment.create({
    userId,
    planId: plan.id,
    amount: quote.payable,
    originalAmount: quote.originalAmount,
    discountAmount: quote.discountAmount,
    couponCode: quote.coupon?.code || '',
    couponId: quote.coupon?._id || null,
    currency: 'INR',
    status: 'pending',
    provider: 'razorpay',
  });

  const order = await razorpayService.createOrder({
    amountInr: quote.payable,
    receipt: `h_${String(payment._id).slice(-10)}`,
    notes: {
      userId: String(userId),
      planId: plan.id,
      paymentId: String(payment._id),
    },
  });

  payment.razorpayOrderId = order.orderId;
  await payment.save();

  return {
    plan,
    payment,
    order: {
      ...order,
      paymentId: String(payment._id),
      planId: plan.id,
      planName: plan.name,
      amountInr: quote.payable,
      originalAmount: quote.originalAmount,
      discountAmount: quote.discountAmount,
      couponCode: quote.coupon?.code || '',
      logoUrl: razorpayLogoUrl(),
    },
  };
};

const verifyRazorpayPayment = async (
  userId,
  { planId, razorpay_order_id, razorpay_payment_id, razorpay_signature },
) => {
  // Allow inactive packages for verification so in-flight checkouts still complete.
  let plan;
  try {
    plan = await resolvePlan(planId, { forPurchase: false });
  } catch {
    plan = null;
  }
  if (!plan) {
    const error = new Error('Unknown package');
    error.statusCode = 400;
    throw error;
  }
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    const error = new Error('Missing Razorpay payment fields');
    error.statusCode = 400;
    throw error;
  }

  const payment = await Payment.findOne({
    userId,
    planId: plan.id,
    razorpayOrderId: razorpay_order_id,
  });
  if (!payment) {
    const error = new Error('Payment order not found');
    error.statusCode = 404;
    throw error;
  }
  if (payment.status === 'paid') {
    const subscription = await currentSubscription(userId);
    return { subscription, payment, alreadyPaid: true };
  }

  const ok = razorpayService.verifySignature({
    orderId: razorpay_order_id,
    paymentId: razorpay_payment_id,
    signature: razorpay_signature,
  });
  if (!ok) {
    payment.status = 'failed';
    await payment.save();
    const error = new Error('Payment signature verification failed');
    error.statusCode = 400;
    error.code = 'INVALID_SIGNATURE';
    throw error;
  }

  return activatePaidPlan(userId, plan, {
    paymentId: payment._id,
    provider: 'razorpay',
    razorpayOrderId: razorpay_order_id,
    razorpayPaymentId: razorpay_payment_id,
    razorpaySignature: razorpay_signature,
  });
};

const cancelSubscription = async (userId) => {
  const subscription = await currentSubscription(userId);
  if (!subscription || !isEligible(subscription)) {
    const error = new Error('No active subscription to cancel');
    error.statusCode = 400;
    throw error;
  }
  subscription.status = 'cancelled';
  subscription.cancelledAt = new Date();
  await subscription.save();
  await notifyOnce(userId, {
    dedupeKey: `cancelled:${subscription._id}:${subscription.cancelledAt.toISOString()}`,
    type: 'subscription_cancelled',
    title: 'Subscription cancelled',
    body: 'Your Elite plan is cancelled. Renew anytime to unlock likes and other Elite features.',
    data: { route: 'Subscription' },
  });
  return subscription;
};

const runSubscriptionCycle = async (now = new Date()) => {
  const rows = await Subscription.find({
    status: { $in: ['trial', 'active', 'cancelled'] },
  });
  for (const row of rows) {
    const days = daysUntil(row.expiresAt, now);
    const stamp = new Date(row.expiresAt).toISOString();
    const trial = row.status === 'trial' || row.planId === 'trial';
    if (days <= 0) {
      const expiredStatus = row.status === 'cancelled' ? 'cancelled' : 'expired';
      if (row.status !== 'cancelled') {
        row.status = 'expired';
        await row.save();
      }
      await notifyInOrder(row.userId, [
        {
          dedupeKey: `expired:${row._id}:${stamp}`,
          type: 'subscription_expired',
          title: 'Your subscription has expired',
          body: trial ? 'Your free trial has expired.' : 'Your subscription has expired.',
          data: { route: 'Subscription' },
        },
        {
          dedupeKey: `renew-chat:${row.userId}:${stamp}`,
          type: 'renew_chat',
          title: 'Renew your subscription to continue chatting',
          body: 'Renew your subscription to continue chatting.',
          data: { route: 'Subscription' },
        },
      ]);
      if (expiredStatus === 'cancelled') {
        // Status stays cancelled; expiry notification still fires once.
      }
      continue;
    }
    if (trial && days === 5) {
      await notifyInOrder(row.userId, [
        {
          dedupeKey: `trial-soon:${row._id}:${stamp}`,
          type: 'trial_ending',
          title: 'Your free trial is about to expire',
          body: 'Your free trial is about to expire.',
          data: { route: 'Subscription' },
        },
        {
          dedupeKey: `trial-5d:${row._id}:${stamp}`,
          type: 'trial_5_days',
          title: 'Only 5 days left on your free trial',
          body: 'Your free trial expires in 5 days.',
          data: { route: 'Subscription' },
        },
      ]);
    }
    if (trial && days === 1) {
      await notifyOnce(row.userId, {
        dedupeKey: `trial-tomorrow:${row._id}:${stamp}`,
        type: 'trial_tomorrow',
        title: 'Your free trial expires tomorrow',
        body: 'Your free trial expires tomorrow.',
        data: { route: 'Subscription' },
      });
    }
    if (!trial && days === 1) {
      await notifyOnce(row.userId, {
        dedupeKey: `sub-tomorrow:${row._id}:${stamp}`,
        type: 'subscription_tomorrow',
        title: 'Your subscription expires tomorrow',
        body: 'Your subscription expires tomorrow.',
        data: { route: 'Subscription' },
      });
    }
    if (!trial && days === 5) {
      await notifyOnce(row.userId, {
        dedupeKey: `sub-5d:${row._id}:${stamp}`,
        type: 'subscription_5_days',
        title: 'Your subscription is about to expire',
        body: 'Only 5 days left on your subscription.',
        data: { route: 'Subscription' },
      });
    }
  }
};

const grantTrial = async (userId) => {
  const subscription = await startTrial(userId);
  if (subscription?.planId === 'trial') {
    const { trialDays } = await getSettings();
    await notifyOnce(userId, {
      dedupeKey: `trial-started:${userId}`,
      type: 'trial_started',
      title: 'Your free trial has started',
      body: `You have ${trialDays} days of premium access — likes, matches, and chat included.`,
      data: { route: 'Subscription' },
    });
  }
  return subscription;
};

const purchasedAfterFreeLikes = async (userId, limit) => {
  const [used, paid] = await Promise.all([
    Like.countDocuments({ fromUser: userId, consumedFree: true }),
    Payment.exists({ userId, status: 'paid' }),
  ]);
  return used >= limit && Boolean(paid);
};

const adminGrantPlan = async (userId, planId) => {
  const plan = await resolvePlan(planId, { forPurchase: false });
  if (!plan) {
    const error = new Error('Unknown package');
    error.statusCode = 400;
    throw error;
  }
  return activatePaidPlan(userId, plan, { provider: 'admin' });
};

module.exports = {
  purchasePlan,
  createRazorpayOrder,
  verifyRazorpayPayment,
  cancelSubscription,
  runSubscriptionCycle,
  grantTrial,
  adminGrantPlan,
  purchasedAfterFreeLikes,
  getSettings,
};
