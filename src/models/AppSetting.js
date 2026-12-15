const mongoose = require('mongoose');

const appSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    freeLikeLimit: { type: Number, default: 5 },
    freeLikeLimitWoman: { type: Number, default: 5 },
    freeLikeLimitMan: { type: Number, default: 5 },
    /** never | daily | every_5_days | weekly | monthly | custom */
    freeLikeReset: { type: String, default: 'never' },
    /** Used when freeLikeReset is custom (or every_5_days). */
    freeLikeResetDays: { type: Number, default: 5 },
    trialDays: { type: Number, default: 7 },
    eliteEyebrow: { type: String, default: 'Handles Premium' },
    eliteTitle: { type: String, default: 'Connect with more meaningful matches' },
    eliteSubtitle: {
      type: String,
      default:
        'Choose Plus, Premium, or Ultra — then pick weekly, monthly, or yearly billing. Prices and benefits come from your live catalog.',
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model('AppSetting', appSettingSchema);
