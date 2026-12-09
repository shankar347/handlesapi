const mongoose = require('mongoose');

// Image bytes live in Mongo because the Vercel filesystem is ephemeral.
const mediaSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    kind: { type: String, default: 'profile' },
    mime: { type: String, default: 'image/jpeg' },
    size: { type: Number, default: 0 },
    data: { type: Buffer, required: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model('Media', mediaSchema);
