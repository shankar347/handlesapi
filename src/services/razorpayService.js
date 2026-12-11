const crypto = require('crypto');
const Razorpay = require('razorpay');

const getKeys = () => ({
  keyId: String(process.env.RAZORPAY_KEY_ID || '').trim(),
  keySecret: String(process.env.RAZORPAY_KEY_SECRET || '').trim(),
});

const isConfigured = () => {
  const { keyId, keySecret } = getKeys();
  return Boolean(keyId && keySecret);
};

const getClient = () => {
  const { keyId, keySecret } = getKeys();
  if (!keyId || !keySecret) {
    const error = new Error(
      'Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to backend/.env',
    );
    error.statusCode = 503;
    error.code = 'RAZORPAY_NOT_CONFIGURED';
    throw error;
  }
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
};

const createOrder = async ({
  amountInr,
  amountPaise: amountPaiseInput,
  currency = 'INR',
  receipt,
  notes = {},
}) => {
  const client = getClient();
  const amountPaise =
    amountPaiseInput != null
      ? Math.round(Number(amountPaiseInput))
      : Math.round(Number(amountInr) * 100);
  if (!Number.isFinite(amountPaise) || amountPaise < 100) {
    const error = new Error('Invalid payment amount');
    error.statusCode = 400;
    throw error;
  }
  let order;
  try {
    order = await client.orders.create({
      amount: amountPaise,
      currency: String(currency || 'INR').toUpperCase(),
      receipt: String(receipt).slice(0, 40),
      notes,
    });
  } catch (err) {
    const error = new Error(
      err?.error?.description || err?.message || 'Razorpay order creation failed',
    );
    error.statusCode = Number(err?.statusCode) === 401 ? 401 : 500;
    throw error;
  }
  return {
    orderId: order.id,
    order_id: order.id,
    amount: order.amount,
    currency: order.currency,
    keyId: getKeys().keyId,
    key_id: getKeys().keyId,
    receipt: order.receipt,
  };
};

const verifySignature = ({ orderId, paymentId, signature }) => {
  const { keySecret } = getKeys();
  if (!keySecret) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(String(signature), 'utf8'));
  } catch (_) {
    return expected === signature;
  }
};

module.exports = {
  isConfigured,
  createOrder,
  verifySignature,
  getKeys,
};
