const mongoose = require('mongoose');

const featureSchema = new mongoose.Schema(
  {
    key: { type: String, default: '' },
    label: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    enabled: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
  },
  { _id: true },
);

const durationSchema = new mongoose.Schema(
  {
    duration: {
      type: String,
      enum: ['week', 'month', 'year', 'once'],
      required: true,
    },
    planId: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 1 },
    days: { type: Number, default: 0, min: 0 },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    periodLabel: { type: String, default: '' },
    active: { type: Boolean, default: true },
    // -1 = unlimited for this billing window; 0 = none; >0 = cap
    likeLimit: { type: Number, default: -1 },
    greetingLimit: { type: Number, default: -1 },
  },
  { _id: true },
);

const subscriptionPackageSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    kind: {
      type: String,
      enum: ['subscription', 'boost'],
      default: 'subscription',
      index: true,
    },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    subtitle: { type: String, default: '', trim: true },
    badge: { type: String, default: '', trim: true },
    displayOrder: { type: Number, default: 100, index: true },
    status: {
      type: String,
      enum: ['active', 'inactive', 'archived'],
      default: 'active',
      index: true,
    },
    accentColor: { type: String, default: '#00ABBB' },
    iconUrl: { type: String, default: '' },
    ctaLabel: { type: String, default: '' },
    terms: {
      type: String,
      default: 'Auto-renews at the end of each period. Cancel anytime before renewal.',
    },
    weight: {
      type: String,
      enum: ['accessible', 'aspirational', 'exclusive', 'utility'],
      default: 'accessible',
    },
    lightOnDark: { type: Boolean, default: false },
    boostCount: { type: Number, default: 0, min: 0 },
    features: { type: [featureSchema], default: [] },
    durations: { type: [durationSchema], default: [] },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true },
);

subscriptionPackageSchema.index({ 'durations.planId': 1 });
subscriptionPackageSchema.index({ kind: 1, status: 1, displayOrder: 1 });

module.exports = mongoose.model('SubscriptionPackage', subscriptionPackageSchema);
