const mongoose = require('mongoose');

const likeSchema = new mongoose.Schema(
  {
    fromUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    toUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    consumedFree: { type: Boolean, default: false },
    kind: {
      type: String,
      enum: ['like', 'greeting'],
      default: 'like',
      index: true,
    },
    photoIndex: { type: Number, default: null },
    comment: { type: String, default: '', maxlength: 280 },
  },
  { timestamps: true },
);

likeSchema.index({ fromUser: 1, toUser: 1 }, { unique: true });

module.exports = mongoose.model('Like', likeSchema);
