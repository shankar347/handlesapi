const crypto = require('crypto');
const env = require('../config/env');

const hashCode = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');

const deliverViaTwilio = async ({ to, text }) => {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM;
  if (!sid || !token || !from) return null;

  const auth = Buffer.from(`${sid}:${token}`).toString('base64');
  const body = new URLSearchParams({ To: to, From: from, Body: text });
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || `Twilio failed (${response.status})`);
  }
  return { delivered: true, provider: 'twilio', id: payload?.sid || null };
};

const deliverSms = async ({ to, text }) => {
  try {
    const twilio = await deliverViaTwilio({ to, text });
    if (twilio) return twilio;
    return {
      delivered: false,
      provider: 'none',
      error: 'SMS provider not configured (set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM)',
    };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[sms] send failed', error.message);
    return {
      delivered: false,
      provider: 'error',
      error: error.message || 'SMS send failed',
    };
  }
};

const issuePhoneCode = async (user) => {
  const code = String(crypto.randomInt(1000, 10000));
  user.phoneVerifyHash = hashCode(code);
  user.phoneVerifyExpires = new Date(Date.now() + 10 * 60 * 1000);
  user.phoneVerifySentAt = new Date();
  await user.save();

  const text = `${code} is your Handles login code.`;
  const delivery = await deliverSms({ to: user.phone, text });
  const allowDevCode =
    !env.isProduction ||
    process.env.SMS_RETURN_DEV_CODE === 'true' ||
    !delivery.delivered;

  // eslint-disable-next-line no-console
  console.log(
    `[sms] otp issued to=${user.phone} delivered=${delivery.delivered} provider=${delivery.provider}${
      allowDevCode ? ` code=${code}` : ''
    }`,
  );

  return {
    sent: Boolean(delivery.delivered),
    provider: delivery.provider,
    error: delivery.error,
    devCode: allowDevCode ? code : undefined,
  };
};

const phoneCodeMatches = (user, code) => {
  if (!user?.phoneVerifyHash || !user?.phoneVerifyExpires) return false;
  if (user.phoneVerifyExpires.getTime() < Date.now()) return false;
  const given = hashCode(String(code || '').trim());
  const a = Buffer.from(user.phoneVerifyHash);
  const b = Buffer.from(given);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

module.exports = {
  issuePhoneCode,
  phoneCodeMatches,
};
