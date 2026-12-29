const mongoose = require('mongoose');

const scheduledNotificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    dedupeKey: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    sendAt: { type: Date, required: true, index: true },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true },
);

scheduledNotificationSchema.index({ dedupeKey: 1 }, { unique: true });
scheduledNotificationSchema.index({ sentAt: 1, sendAt: 1 });

module.exports = mongoose.model('ScheduledNotification', scheduledNotificationSchema);
