const mongoose = require('mongoose');

/**
 * Static app images (city landmarks, empty-state PNGs, branding).
 * Bytes live in Atlas — Vercel has no durable disk.
 */
const appAssetSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    kind: {
      type: String,
      enum: ['city', 'png', 'jpg'],
      default: 'png',
      index: true,
    },
    cityId: { type: String, default: '' },
    label: { type: String, default: '' },
    state: { type: String, default: '' },
    sortOrder: { type: Number, default: 0 },
    mime: { type: String, default: 'image/jpeg' },
    size: { type: Number, default: 0 },
    data: { type: Buffer, required: true, select: false },
  },
  { timestamps: true },
);

appAssetSchema.index({ kind: 1, sortOrder: 1 });

module.exports = mongoose.model('AppAsset', appAssetSchema);
