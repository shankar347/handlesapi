const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      lowercase: true,
      trim: true,
      // Unique only when a real string is set — see partial indexes below.
    },
    passwordHash: { type: String, required: false },
    googleId: { type: String, default: null, index: true },
    phone: {
      type: String,
      trim: true,
    },
    phoneVerified: { type: Boolean, default: false },
    phoneVerifyHash: { type: String, default: null },
    phoneVerifyExpires: { type: Date, default: null },
    phoneVerifySentAt: { type: Date, default: null },
    emailVerified: { type: Boolean, default: false },
    emailVerifyHash: { type: String, default: null },
    emailVerifyExpires: { type: Date, default: null },
    emailVerifySentAt: { type: Date, default: null },
    deletionReason: { type: String, default: '' },
    deletionNote: { type: String, default: '' },
    deletedAt: { type: Date, default: null },
    onboardingComplete: { type: Boolean, default: false },
    homeReachedAt: { type: Date, default: null },
    /** Successful free likes counted toward the unpaid allowance. */
    freeLikesConsumed: { type: Number, default: 0 },
    notificationPrefs: {
      push: { type: Boolean, default: true },
      inApp: { type: Boolean, default: true },
      likes: { type: Boolean, default: true },
      matches: { type: Boolean, default: true },
      messages: { type: Boolean, default: true },
      recommendations: { type: Boolean, default: true },
      verification: { type: Boolean, default: true },
      subscription: { type: Boolean, default: true },
      /** When false, message pushes hide message body text. */
      messagePreview: { type: Boolean, default: true },
    },
    privacySettings: {
      hideAppPreview: { type: Boolean, default: true },
      showLastActive: { type: Boolean, default: true },
      shareProfileEnabled: { type: Boolean, default: true },
      screenshotProtection: { type: Boolean, default: false },
      profileVisibleInDiscover: { type: Boolean, default: true },
    },
    discoverySettings: {
      ageMin: { type: Number, default: 18 },
      ageMax: { type: Number, default: 55 },
      distanceKm: { type: Number, default: 100 },
      gender: { type: String, default: 'Everyone' },
      hopingToMeet: { type: [String], default: [] },
      intention: { type: String, default: 'Any' },
      drinking: { type: String, default: 'Any' },
      smoking: { type: String, default: 'Any' },
      religion: { type: String, default: 'Any' },
      sexuality: { type: String, default: 'Any' },
      languages: { type: [String], default: [] },
      city: { type: String, default: '' },
      education: { type: String, default: '' },
      occupation: { type: String, default: '' },
      originLat: { type: Number, default: null },
      originLng: { type: Number, default: null },
      ageDealbreaker: { type: Boolean, default: false },
    },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    status: {
      type: String,
      enum: ['active', 'paused', 'banned', 'deleted'],
      default: 'active',
    },
    pausedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

userSchema.index(
  { email: 1 },
  {
    unique: true,
    name: 'email_unique_partial',
    partialFilterExpression: { email: { $type: 'string' } },
  },
);

userSchema.index(
  { phone: 1 },
  {
    unique: true,
    name: 'phone_unique_partial',
    partialFilterExpression: { phone: { $type: 'string' } },
  },
);

/**
 * Drop legacy unique indexes that indexed `null`, unset null contact fields,
 * and sync partial unique indexes so phone-first signups work.
 */
const ensureUserEmailIndex = async () => {
  try {
    const collection = mongoose.connection.collection('users');
    await collection.updateMany({ email: null }, { $unset: { email: '' } });
    await collection.updateMany({ phone: null }, { $unset: { phone: '' } });

    const indexes = await collection.indexes();
    for (const name of ['email_1', 'phone_1']) {
      if (indexes.some((idx) => idx.name === name)) {
        await collection.dropIndex(name);
      }
    }

    await mongoose.model('User').syncIndexes();
    // eslint-disable-next-line no-console
    console.log('User email/phone unique indexes ready (partial)');
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('ensureUserEmailIndex:', error.message);
  }
};

const User = mongoose.model('User', userSchema);
User.ensureUserEmailIndex = ensureUserEmailIndex;
module.exports = User;
