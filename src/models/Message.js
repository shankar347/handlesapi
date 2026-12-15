const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    /** Display / preview text. Voice notes use a short placeholder. */
    text: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ['text', 'system', 'bot', 'voice'],
      default: 'text',
    },
    audioUrl: { type: String, default: '' },
    audioDuration: { type: Number, default: 0 },
    audioFormat: { type: String, default: '' },
    audioSize: { type: Number, default: 0 },
    readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    deletedFor: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true },
);

module.exports = mongoose.model('Message', messageSchema);
