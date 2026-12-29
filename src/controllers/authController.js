const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Profile = require('../models/Profile');
const { success, failure } = require('../utils/apiResponse');
const { JWT_SECRET } = require('../middleware/auth');
const { issueEmailCode, codeMatches } = require('../services/emailService');
const { issuePhoneCode, phoneCodeMatches } = require('../services/smsService');
const { notifyOnce, scheduleNotifyOnce } = require('../services/notificationService');
const { ensurePlatform } = require('../services/platformService');
const { grantTrial } = require('../services/subscriptionService');
const { entitlementFor } = require('../services/likeService');
const {
  GOOGLE_ACCOUNT_NOT_FOUND,
  googleSignInIntent,
} = require('../utils/googleSignInIntent');

const normalizePhone = (raw, dialCode = '+91') => {
  const trimmed = String(raw || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  const dialDigits = String(dialCode || '+91').replace(/\D/g, '') || '91';

  // Already E.164 / starts with +
  if (trimmed.startsWith('+') && digits.length >= 8) {
    return `+${digits}`;
  }

  // Full number including country digits (e.g. 9198…)
  if (digits.startsWith(dialDigits) && digits.length - dialDigits.length >= 6) {
    return `+${digits}`;
  }

  // Local national number + dial code
  if (digits.length >= 6 && digits.length <= 15) {
    return `+${dialDigits}${digits}`;
  }

  return null;
};

const signToken = (user) =>
  jwt.sign(
    {
      sub: user._id.toString(),
      email: user.email || undefined,
      phone: user.phone || undefined,
      role: user.role,
    },
    JWT_SECRET,
    { expiresIn: process.env.JWT_ACCESS_EXPIRES || '7d' },
  );

const publicUser = (user, profile, entitlement = null) => ({
  id: user._id,
  email: user.email,
  phone: user.phone,
  phoneVerified: Boolean(user.phoneVerified),
  role: user.role,
  emailVerified: Boolean(user.emailVerified),
  onboardingComplete: user.onboardingComplete,
  homeReachedAt: user.homeReachedAt,
  faceVerified: Boolean(profile?.faceVerified),
  faceSkipped: Boolean(profile?.faceSkipped),
  likes: entitlement,
  profile: profile
    ? {
        name: profile.name,
        birthday: profile.birthday,
        gender: profile.gender,
        interestedIn: profile.interestedIn,
        city: profile.city,
        state: profile.state,
        intention: profile.intention,
        height: profile.height,
        education: profile.education,
        occupation: profile.occupation,
        drinking: profile.drinking,
        smoking: profile.smoking,
        religion: profile.religion,
        languages: profile.languages,
        interests: profile.interests,
        prompt: profile.prompt,
        bio: profile.bio,
        photos: profile.photos,
      }
    : null,
});

const register = async (req, res, next) => {
  try {
    const { email, password, phone, dialCode } = req.body || {};
    const normalizedPhone = normalizePhone(phone, dialCode);
    if (!normalizedPhone) {
      return failure(res, {
        message: 'A valid phone number is required',
        statusCode: 400,
      });
    }
    if (!password || String(password).length < 6) {
      return failure(res, {
        message: 'Password (min 6 chars) is required',
        statusCode: 400,
      });
    }
    const phoneTaken = await User.findOne({ phone: normalizedPhone });
    if (phoneTaken) {
      return failure(res, { message: 'Phone number already registered', statusCode: 409 });
    }

    let emailNorm = null;
    if (email != null && String(email).trim() !== '') {
      emailNorm = String(email).toLowerCase().trim();
      if (!emailNorm.includes('@')) {
        return failure(res, { message: 'Valid email is required when provided', statusCode: 400 });
      }
      const existingEmail = await User.findOne({ email: emailNorm });
      if (existingEmail) {
        return failure(res, { message: 'Email already registered', statusCode: 409 });
      }
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    await ensurePlatform();
    // Omit email when unset — never store null (breaks unique email index).
    const createPayload = {
      passwordHash,
      phone: normalizedPhone,
      emailVerified: false,
    };
    if (emailNorm) createPayload.email = emailNorm;

    const user = await User.create(createPayload);
    await Profile.create({ userId: user._id });

    let verification = null;
    if (emailNorm) {
      verification = await issueEmailCode(user);
      await notifyOnce(user._id, {
        dedupeKey: `verify-email:${user._id}`,
        type: 'verify_email',
        title: 'Verify your email',
        body: 'Confirm your email so you can unlock likes and chat.',
        data: { route: 'EmailVerify' },
      });
    }

    await grantTrial(user._id);
    await scheduleNotifyOnce(user._id, {
      dedupeKey: `welcome:${user._id}`,
      type: 'welcome',
      title: 'Welcome to Handles 👋',
      body: 'Glad you’re here. Finish your profile and we’ll help you meet people nearby.',
      data: { route: 'Discover' },
    });
    const token = signToken(user);
    const profile = await Profile.findOne({ userId: user._id });

    setImmediate(() => {
      try {
        // eslint-disable-next-line global-require
        const { onboardNewUser } = require('../services/botService');
        const io = req.app.get('io');
        onboardNewUser(user._id, io);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.warn('Onboard bot failed', error.message);
      }
    });

    const message = emailNorm
      ? verification?.emailDelivered
        ? 'Account created — check your email for the code'
        : 'Account created — use the verification code shown in the app'
      : 'Account created';

    return success(res, {
      message,
      statusCode: 201,
      data: {
        token,
        user: publicUser(user, profile),
        devCode: verification?.devCode,
        emailDelivered: Boolean(verification?.emailDelivered),
        emailProvider: verification?.provider,
        emailPreviewUrl: verification?.previewUrl,
        emailError: verification?.error,
      },
    });
  } catch (error) {
    if (error?.code === 11000) {
      const key = Object.keys(error.keyPattern || error.keyValue || {})[0] || '';
      if (key === 'phone') {
        return failure(res, { message: 'Phone number already registered', statusCode: 409 });
      }
      if (key === 'email') {
        return failure(res, { message: 'Email already registered', statusCode: 409 });
      }
      return failure(res, {
        message: 'This account already exists. Try signing in.',
        statusCode: 409,
      });
    }
    return next(error);
  }
};

const login = async (req, res, next) => {
  try {
    const { email, phone, password } = req.body || {};
    if (!password) {
      return failure(res, { message: 'Password is required', statusCode: 400 });
    }
    if (!email && !phone) {
      return failure(res, { message: 'Email or phone is required', statusCode: 400 });
    }

    let user;
    if (email) {
      user = await User.findOne({ email: String(email).toLowerCase().trim() });
    } else {
      const normalizedPhone = normalizePhone(phone);
      if (!normalizedPhone) {
        return failure(res, { message: 'Valid phone number is required', statusCode: 400 });
      }
      user = await User.findOne({ phone: normalizedPhone });
    }
    if (!user) {
      return failure(res, { message: 'Invalid credentials', statusCode: 401 });
    }
    if (user.status === 'deleted' || user.status === 'banned') {
      return failure(res, {
        message: 'This account was closed. Contact support if this is a mistake.',
        statusCode: 403,
        data: { code: 'ACCOUNT_CLOSED' },
      });
    }
    if (!user.passwordHash) {
      return failure(res, {
        message: 'This account uses Google. Continue with Google to sign in.',
        statusCode: 401,
      });
    }
    const ok = await bcrypt.compare(String(password), user.passwordHash);
    if (!ok) {
      return failure(res, { message: 'Invalid credentials', statusCode: 401 });
    }
    await ensurePlatform();
    const profile = await Profile.findOne({ userId: user._id });
    const entitlement = await entitlementFor(user._id);
    const token = signToken(user);
    return success(res, {
      message: 'Logged in',
      data: { token, user: publicUser(user, profile, entitlement) },
    });
  } catch (error) {
    return next(error);
  }
};

const verifyGoogleIdToken = async (idToken) => {
  // eslint-disable-next-line global-require
  const { OAuth2Client } = require('google-auth-library');
  const audiences = [
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_ANDROID_CLIENT_ID,
    process.env.GOOGLE_IOS_CLIENT_ID,
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const client = new OAuth2Client(audiences[0] || undefined);
  const ticket = await client.verifyIdToken({
    idToken: String(idToken || ''),
    audience: audiences.length ? audiences : undefined,
  });
  return ticket.getPayload() || {};
};

const loginGoogle = async (req, res, next) => {
  try {
    const idToken = String(req.body?.idToken || '').trim();
    if (!idToken) {
      return failure(res, { message: 'Google id token is required', statusCode: 400 });
    }

    let payload;
    try {
      payload = await verifyGoogleIdToken(idToken);
    } catch (error) {
      return failure(res, {
        message: error?.message || 'Google sign-in could not be verified',
        statusCode: 401,
      });
    }

    const googleId = String(payload.sub || '').trim();
    const emailNorm = String(payload.email || '').toLowerCase().trim();
    if (!googleId || !emailNorm) {
      return failure(res, { message: 'Google did not return an email', statusCode: 400 });
    }

    let user = await User.findOne({ googleId });
    if (!user) user = await User.findOne({ email: emailNorm });

    let created = false;
    if (!user) {
      if (googleSignInIntent(req.body?.mode) !== 'signup') {
        return failure(res, GOOGLE_ACCOUNT_NOT_FOUND);
      }
      await ensurePlatform();
      user = await User.create({
        email: emailNorm,
        googleId,
        emailVerified: Boolean(payload.email_verified),
        passwordHash: await bcrypt.hash(`google:${googleId}:${Date.now()}`, 10),
      });
      await Profile.create({
        userId: user._id,
        name: String(payload.name || '').trim(),
      });
      created = true;
      await grantTrial(user._id);
      await scheduleNotifyOnce(user._id, {
        dedupeKey: `welcome:${user._id}`,
        type: 'welcome',
        title: 'Welcome to Handles 👋',
        body: 'Glad you’re here. Finish your profile and we’ll help you meet people nearby.',
        data: { route: 'Discover' },
      });
      setImmediate(() => {
        try {
          // eslint-disable-next-line global-require
          const { onboardNewUser } = require('../services/botService');
          onboardNewUser(user._id, req.app.get('io'));
        } catch (error) {
          // eslint-disable-next-line no-console
          console.warn('Onboard bot failed', error.message);
        }
      });
    } else {
      if (user.status === 'deleted' || user.status === 'banned') {
        return failure(res, {
          message: 'This account was closed. Contact support if this is a mistake.',
          statusCode: 403,
          data: { code: 'ACCOUNT_CLOSED' },
        });
      }
      user.googleId = googleId;
      if (payload.email_verified) user.emailVerified = true;
      if (!user.email) user.email = emailNorm;
      await user.save();
    }

    await ensurePlatform();
    const profile = await Profile.findOne({ userId: user._id });
    const entitlement = await entitlementFor(user._id);
    const token = signToken(user);
    return success(res, {
      message: created ? 'Account created' : 'Logged in',
      statusCode: created ? 201 : 200,
      data: { token, user: publicUser(user, profile, entitlement), created },
    });
  } catch (error) {
    return next(error);
  }
};

const me = async (req, res, next) => {
  try {
    const profile = await Profile.findOne({ userId: req.user._id });
    const entitlement = await entitlementFor(req.user._id);
    return success(res, {
      message: 'Session loaded',
      data: { user: publicUser(req.user, profile, entitlement) },
    });
  } catch (error) {
    return next(error);
  }
};

const verifyEmail = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user.email) {
      return failure(res, { message: 'No email on this account', statusCode: 400 });
    }
    if (user.emailVerified) {
      const profile = await Profile.findOne({ userId: user._id });
      return success(res, {
        message: 'Email already verified',
        data: { emailVerified: true, user: publicUser(user, profile) },
      });
    }
    if (!codeMatches(user, req.body?.code)) {
      return failure(res, { message: 'That code is invalid or expired', statusCode: 400 });
    }
    user.emailVerified = true;
    user.emailVerifyHash = null;
    user.emailVerifyExpires = null;
    await user.save();
    req.user.emailVerified = true;
    const profile = await Profile.findOne({ userId: user._id });
    return success(res, {
      message: 'Email verified',
      data: { emailVerified: true, user: publicUser(user, profile) },
    });
  } catch (error) {
    return next(error);
  }
};

const resendVerification = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user.email) {
      return failure(res, { message: 'Add an email address first', statusCode: 400 });
    }
    if (user.emailVerified) {
      return success(res, { message: 'Email already verified', data: { emailVerified: true } });
    }
    if (user.emailVerifySentAt && Date.now() - user.emailVerifySentAt.getTime() < 30000) {
      return failure(res, { message: 'Wait a few seconds before requesting another code', statusCode: 429 });
    }
    const verification = await issueEmailCode(user);
    await notifyOnce(user._id, {
      dedupeKey: `verify-email:${user._id}`,
      type: 'verify_email',
      title: 'Please verify your email',
      body: 'Please verify your email.',
      data: { route: 'EmailVerify' },
    });
    return success(res, {
      message: verification.emailDelivered
        ? 'Verification email sent'
        : 'Code ready — check the app if email is not configured yet',
      data: {
        sent: true,
        emailDelivered: Boolean(verification.emailDelivered),
        emailProvider: verification.provider,
        emailPreviewUrl: verification.previewUrl,
        emailError: verification.error,
        devCode: verification.devCode,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const updateEmail = async (req, res, next) => {
  try {
    const email = String(req.body?.email || '')
      .toLowerCase()
      .trim();
    if (!email || !email.includes('@')) {
      return failure(res, { message: 'Valid email is required', statusCode: 400 });
    }
    const existing = await User.findOne({ email, _id: { $ne: req.user._id } });
    if (existing) {
      return failure(res, { message: 'Email already registered', statusCode: 409 });
    }
    const user = await User.findById(req.user._id);
    const sameEmail = user.email && user.email === email;
    if (sameEmail && user.emailVerified) {
      const profile = await Profile.findOne({ userId: user._id });
      return success(res, {
        message: 'Email already verified',
        data: {
          sent: false,
          email: user.email,
          emailVerified: true,
          user: publicUser(user, profile),
        },
      });
    }
    if (user.emailVerifySentAt && Date.now() - user.emailVerifySentAt.getTime() < 30000) {
      return failure(res, { message: 'Wait a few seconds before requesting another code', statusCode: 429 });
    }
    user.email = email;
    if (!sameEmail) {
      user.emailVerified = false;
      user.emailVerifyHash = null;
      user.emailVerifyExpires = null;
    }

    const verification = await issueEmailCode(user);
    await notifyOnce(user._id, {
      dedupeKey: `verify-email:${user._id}`,
      type: 'verify_email',
      title: 'Please verify your email',
      body: 'Please verify your email.',
      data: { route: 'EmailVerify' },
    });
    const profile = await Profile.findOne({ userId: user._id });
    return success(res, {
      message: verification.emailDelivered
        ? 'Verification email sent'
        : 'Code ready — check the app if email is not configured yet',
      data: {
        sent: true,
        email: user.email,
        emailVerified: false,
        emailDelivered: Boolean(verification.emailDelivered),
        emailProvider: verification.provider,
        emailPreviewUrl: verification.previewUrl,
        emailError: verification.error,
        devCode: verification.devCode,
        user: publicUser(user, profile),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const markHomeReached = async (req, res, next) => {
  try {
    const profile = await Profile.findOne({ userId: req.user._id })
      .select('faceVerified faceSkipped')
      .lean();
    const faceVerified = Boolean(profile?.faceVerified);
    const hasEmail = Boolean(req.user.email);

    if (faceVerified) {
      // Phone-first: face verified is enough for Home
    } else if (hasEmail) {
      if (!req.user.emailVerified) {
        return failure(res, {
          message: 'Verify your email before opening Home',
          statusCode: 403,
          data: { code: 'EMAIL_UNVERIFIED' },
        });
      }
    } else {
      return failure(res, {
        message: 'Verify your face before opening Home',
        statusCode: 403,
        data: { code: 'FACE_REQUIRED' },
      });
    }

    if (!req.user.homeReachedAt) {
      req.user.homeReachedAt = new Date();
      await req.user.save();
    }
    return success(res, {
      message: 'Home reached',
      data: { homeReachedAt: req.user.homeReachedAt },
    });
  } catch (error) {
    return next(error);
  }
};

const checkEmail = async (req, res, next) => {
  try {
    const email = String(req.body?.email || '')
      .toLowerCase()
      .trim();
    if (!email || !email.includes('@')) {
      return failure(res, { message: 'Valid email is required', statusCode: 400 });
    }
    const existing = await User.findOne({ email }).select('_id').lean();
    if (existing) {
      return failure(res, { message: 'Email already registered', statusCode: 409 });
    }
    return success(res, {
      message: 'Email available',
      data: { available: true },
    });
  } catch (error) {
    return next(error);
  }
};

const checkPhone = async (req, res, next) => {
  try {
    const normalized = normalizePhone(req.body?.phone, req.body?.dialCode);
    if (!normalized) {
      return failure(res, { message: 'Valid phone number is required', statusCode: 400 });
    }
    const existing = await User.findOne({ phone: normalized }).select('_id').lean();
    if (existing) {
      return failure(res, { message: 'Phone number already registered', statusCode: 409 });
    }
    return success(res, {
      message: 'Phone available',
      data: { available: true, phone: normalized },
    });
  } catch (error) {
    return next(error);
  }
};

const sendPhoneOtp = async (req, res, next) => {
  try {
    const normalized = normalizePhone(req.body?.phone, req.body?.dialCode);
    if (!normalized) {
      return failure(res, { message: 'Valid phone number is required', statusCode: 400 });
    }
    const user = await User.findOne({ phone: normalized });
    if (!user) {
      return failure(res, {
        message: 'No account found with this number',
        statusCode: 404,
        data: { code: 'PHONE_NOT_FOUND' },
      });
    }
    if (user.status === 'deleted' || user.status === 'banned') {
      return failure(res, {
        message: 'This account was closed. Contact support if this is a mistake.',
        statusCode: 403,
        data: { code: 'ACCOUNT_CLOSED' },
      });
    }
    const lastSent = user.phoneVerifySentAt ? new Date(user.phoneVerifySentAt).getTime() : 0;
    if (Date.now() - lastSent < 20 * 1000) {
      return failure(res, {
        message: 'Wait a moment before requesting another code',
        statusCode: 429,
        data: { code: 'OTP_COOLDOWN' },
      });
    }
    const issued = await issuePhoneCode(user);
    return success(res, {
      message: issued.sent ? 'Code sent' : 'Code generated',
      data: {
        phone: normalized,
        sent: issued.sent,
        devCode: issued.devCode,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const verifyPhoneOtp = async (req, res, next) => {
  try {
    const normalized = normalizePhone(req.body?.phone, req.body?.dialCode);
    const code = String(req.body?.code || '').replace(/\D/g, '');
    if (!normalized) {
      return failure(res, { message: 'Valid phone number is required', statusCode: 400 });
    }
    if (code.length !== 4) {
      return failure(res, { message: 'Enter the 4-digit code', statusCode: 400 });
    }
    const user = await User.findOne({ phone: normalized });
    if (!user) {
      return failure(res, { message: 'No account found with this number', statusCode: 404 });
    }
    if (user.status === 'deleted' || user.status === 'banned') {
      return failure(res, {
        message: 'This account was closed. Contact support if this is a mistake.',
        statusCode: 403,
        data: { code: 'ACCOUNT_CLOSED' },
      });
    }
    if (!phoneCodeMatches(user, code)) {
      return failure(res, { message: 'That code is incorrect or expired', statusCode: 400 });
    }
    user.phoneVerified = true;
    user.phoneVerifyHash = null;
    user.phoneVerifyExpires = null;
    await user.save();
    await ensurePlatform();
    const profile = await Profile.findOne({ userId: user._id });
    const entitlement = await entitlementFor(user._id);
    const token = signToken(user);
    return success(res, {
      message: 'Logged in',
      data: { token, user: publicUser(user, profile, entitlement) },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  register,
  login,
  loginGoogle,
  me,
  verifyEmail,
  resendVerification,
  updateEmail,
  markHomeReached,
  checkEmail,
  checkPhone,
  sendPhoneOtp,
  verifyPhoneOtp,
  normalizePhone,
};