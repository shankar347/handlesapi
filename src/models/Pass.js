const mongoose = require('mongoose');

const passSchema = new mongoose.Schema(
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
  },
  { timestamps: true },
);

passSchema.index({ fromUser: 1, toUser: 1 }, { unique: true });
passSchema.index({ fromUser: 1, createdAt: -1 });

module.exports = mongoose.model('Pass', passSchema);
