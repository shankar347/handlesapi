const { success, failure } = require('../utils/apiResponse');
const razorpayService = require('../services/razorpayService');

const mapRazorpayError = (err) => {
  const status = Number(err?.statusCode || err?.status);
  if (status === 401) {
    return { statusCode: 401, message: 'Razorpay authentication failed. Check API keys.' };
  }
  const description = err?.error?.description || err?.message || 'Razorpay request failed';
  return { statusCode: status >= 400 && status < 600 ? status : 500, message: description };
};

/** Standard checkout: amount in paise (minimum 100). */
const createOrder = async (req, res, next) => {
  try {
    if (!razorpayService.isConfigured()) {
      return failure(res, {
        message: 'Razorpay is not configured on the server',
        statusCode: 503,
        data: { code: 'RAZORPAY_NOT_CONFIGURED' },
      });
    }

    const amountPaise = Math.round(Number(req.body?.amount));
    const currency = String(req.body?.currency || 'INR').trim().toUpperCase();
    const receipt = String(req.body?.receipt || `rcpt_${Date.now()}`).slice(0, 40);

    if (!Number.isFinite(amountPaise) || amountPaise < 100) {
      return failure(res, {
        message: 'amount must be at least 100 paise',
        statusCode: 400,
        data: { code: 'INVALID_AMOUNT' },
      });
    }

    let order;
    try {
      order = await razorpayService.createOrder({
        amountPaise,
        currency,
        receipt,
        notes: req.body?.notes || {},
      });
    } catch (err) {
      const mapped = mapRazorpayError(err);
      return failure(res, {
        message: mapped.message,
        statusCode: mapped.statusCode,
        data: { code: 'RAZORPAY_ORDER_FAILED' },
      });
    }

    return success(res, {
      message: 'Order created',
      statusCode: 201,
      data: {
        order_id: order.orderId,
        orderId: order.orderId,
        amount: order.amount,
        currency: order.currency,
        key_id: order.keyId,
        keyId: order.keyId,
        receipt: order.receipt,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const verifyPayment = async (req, res, next) => {
  try {
    const razorpay_order_id = String(req.body?.razorpay_order_id || '').trim();
    const razorpay_payment_id = String(req.body?.razorpay_payment_id || '').trim();
    const razorpay_signature = String(req.body?.razorpay_signature || '').trim();

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return failure(res, {
        message: 'razorpay_order_id, razorpay_payment_id, and razorpay_signature are required',
        statusCode: 400,
        data: { code: 'MISSING_FIELDS' },
      });
    }

    if (!razorpayService.isConfigured()) {
      return failure(res, {
        message: 'Razorpay is not configured on the server',
        statusCode: 503,
        data: { code: 'RAZORPAY_NOT_CONFIGURED' },
      });
    }

    const ok = razorpayService.verifySignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
    });

    if (!ok) {
      return failure(res, {
        message: 'Payment signature verification failed',
        statusCode: 400,
        data: { code: 'INVALID_SIGNATURE', verified: false },
      });
    }

    return success(res, {
      message: 'Payment verified',
      data: {
        verified: true,
        razorpay_order_id,
        razorpay_payment_id,
      },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = { createOrder, verifyPayment };