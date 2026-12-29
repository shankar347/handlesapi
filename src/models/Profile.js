const mongoose = require('mongoose');

const profileSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    name: { type: String, trim: true, default: '' },
    birthday: { type: Date, default: null },
    gender: { type: String, default: '' },
    pronouns: { type: String, default: '' },
    sexuality: { type: String, default: '' },
    interestedIn: { type: [String], default: [] },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    intention: { type: String, default: '' },
    height: { type: String, default: '' },
    education: { type: String, default: '' },
    occupation: { type: String, default: '' },
    drinking: { type: String, default: '' },
    smoking: { type: String, default: '' },
    religion: { type: String, default: '' },
    languages: { type: [String], default: [] },
    interests: { type: [String], default: [] },
    prompt: { type: String, default: '' },
    bio: { type: String, default: '' },
    /** Ordered gallery — max 8 enforced in controllers. Index 0 is primary. */
    photos: { type: [String], default: [] },
    primaryPhotoIndex: { type: Number, default: 0, min: 0, max: 7 },
    /** Short profile video (public URL). */
    profileVideoUrl: { type: String, default: '' },
    profileVideoPosterUrl: { type: String, default: '' },
    /** Hinge-style voice prompt on profile. */
    voicePromptUrl: { type: String, default: '' },
    voicePromptDuration: { type: Number, default: 0, min: 0 },
    voicePromptTitle: { type: String, default: '' },
    prompts: {
      type: [
        {
          question: { type: String, default: '' },
          answer: { type: String, default: '' },
          order: { type: Number, default: 0 },
        },
      ],
      default: [],
    },
    facePhotoUrl: { type: String, default: '' },
    faceVerified: { type: Boolean, default: false },
    faceVerifiedAt: { type: Date, default: null },
    faceSkipped: { type: Boolean, default: false },
    faceSkippedAt: { type: Date, default: null },
    faceConsentAt: { type: Date, default: null },
    /** Profile Boost — elevated visibility until this time. */
    boostedUntil: { type: Date, default: null },
    /** Unused Boost pack credits (from boost_2 / boost_5 purchases). */
    boostCredits: { type: Number, default: 0 },
    /** Set after “new matching profile” alerts are sent — never announce twice. */
    discoverAnnouncedAt: { type: Date, default: null },
    /** Public share link token (opaque). */
    shareToken: { type: String, default: '', index: true },
    shareEnabled: { type: Boolean, default: true },
    shareRegeneratedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('Profile', profileSchema);
