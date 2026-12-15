const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const Profile = require('../models/Profile');
const User = require('../models/User');
const { success, failure } = require('../utils/apiResponse');
const { notifyNewMessage } = require('../services/pushService');
const { assertChatAllowed } = require('../services/likeService');
const { notifyOnce } = require('../services/notificationService');
const { ensureBotUser, openBotConversation } = require('../services/botService');
const { buildMessageNotification, normalizePrefs } = require('../services/richNotificationService');
const {
  absolutizeAudioUrl,
  uploadVoiceFromPayload,
} = require('../services/chatAudioService');

const getIo = (req) => req.app.get('io');

const serializeMessage = (m, currentUserId) => {
  const row = typeof m?.toObject === 'function' ? m.toObject() : m;
  const type = row.type || 'text';
  return {
    id: String(row._id),
    text: row.text,
    type,
    senderId: String(row.senderId),
    mine: String(row.senderId) === String(currentUserId),
    createdAt: row.createdAt,
    read:
      Array.isArray(row.readBy) &&
      row.readBy.some((u) => String(u) !== String(row.senderId)),
    audioUrl: type === 'voice' ? absolutizeAudioUrl(row.audioUrl) : '',
    audioDuration: type === 'voice' ? Number(row.audioDuration) || 0 : 0,
    audioFormat: type === 'voice' ? row.audioFormat || '' : '',
    audioSize: type === 'voice' ? Number(row.audioSize) || 0 : 0,
  };
};

const serializeConversation = async (conversation, currentUserId) => {
  const otherId = conversation.participants
    .map((id) => String(id))
    .find((id) => id !== String(currentUserId));
  const [profile, myProfile, unread] = await Promise.all([
    Profile.findOne({ userId: otherId }).lean(),
    Profile.findOne({ userId: currentUserId }).lean(),
    Message.countDocuments({
      conversationId: conversation._id,
      senderId: { $ne: currentUserId },
      readBy: { $ne: currentUserId },
    }),
  ]);
  return {
    id: String(conversation._id),
    isBot: Boolean(conversation.isBot),
    otherUserId: otherId,
    name: profile?.name || (conversation.isBot ? 'Handles' : 'Match'),
    avatar: profile?.photos?.[0] || null,
    myAvatar: myProfile?.photos?.[0] || null,
    otherAvatar: profile?.photos?.[0] || null,
    preview: conversation.lastMessageText || '',
    lastMessageAt: conversation.lastMessageAt,
    unread,
  };
};

const listConversations = async (req, res, next) => {
  try {
    await ensureBotUser();
    await openBotConversation(req.user._id);

    const conversations = await Conversation.find({
      participants: req.user._id,
      hiddenFor: { $ne: req.user._id },
    })
      .sort({ lastMessageAt: -1 })
      .lean();

    const data = await Promise.all(
      conversations.map((c) => serializeConversation(c, req.user._id)),
    );
    return success(res, { message: 'Conversations loaded', data: { conversations: data } });
  } catch (error) {
    return next(error);
  }
};

const buildMatchContext = async (conversation, currentUserId) => {
  if (!conversation || conversation.isBot) return null;
  const otherId = conversation.participants
    .map((id) => String(id))
    .find((id) => id !== String(currentUserId));
  if (!otherId) return null;

  const Like = require('../models/Like');
  const [myLike, theirLike, otherProfile] = await Promise.all([
    Like.findOne({ fromUser: currentUserId, toUser: otherId }).lean(),
    Like.findOne({ fromUser: otherId, toUser: currentUserId }).lean(),
    Profile.findOne({ userId: otherId }).select('name photos faceVerified').lean(),
  ]);

  const pickPhoto = (like, profile) => {
    if (!like || !profile) return null;
    const idx = Number.isFinite(Number(like.photoIndex)) ? Number(like.photoIndex) : 0;
    const photos = Array.isArray(profile.photos) ? profile.photos : [];
    return photos[idx] || photos[0] || null;
  };

  return {
    otherUserId: otherId,
    otherName: otherProfile?.name || 'Match',
    faceVerified: Boolean(otherProfile?.faceVerified),
    myLike: myLike
      ? {
          kind: myLike.kind || 'like',
          photoIndex: myLike.photoIndex,
          comment: myLike.comment || '',
          photoUrl: pickPhoto(myLike, otherProfile),
        }
      : null,
    theirLike: theirLike
      ? {
          kind: theirLike.kind || 'like',
          photoIndex: theirLike.photoIndex,
          comment: theirLike.comment || '',
        }
      : null,
  };
};

const getMessages = async (req, res, next) => {
  try {
    const { id } = req.params;
    const conversation = await Conversation.findById(id);
    if (
      !conversation ||
      !conversation.participants.some((p) => String(p) === String(req.user._id))
    ) {
      return failure(res, { message: 'Conversation not found', statusCode: 404 });
    }

    const messages = await Message.find({
      conversationId: id,
      deletedFor: { $ne: req.user._id },
    })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();

    await Message.updateMany(
      {
        conversationId: id,
        senderId: { $ne: req.user._id },
        readBy: { $ne: req.user._id },
      },
      { $addToSet: { readBy: req.user._id } },
    );

    const matchContext = await buildMatchContext(conversation, req.user._id);

    return success(res, {
      message: 'Messages loaded',
      data: {
        conversationId: id,
        otherUserId: matchContext?.otherUserId || null,
        faceVerified: Boolean(matchContext?.faceVerified),
        matchContext,
        messages: messages.map((m) => serializeMessage(m, req.user._id)),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const unmatchConversation = async (req, res, next) => {
  try {
    const { id } = req.params;
    const conversation = await Conversation.findById(id);
    if (
      !conversation ||
      conversation.isBot ||
      !conversation.participants.some((p) => String(p) === String(req.user._id))
    ) {
      return failure(res, { message: 'Conversation not found', statusCode: 404 });
    }

    const otherId = conversation.participants
      .map((p) => String(p))
      .find((p) => p !== String(req.user._id));
    const { pairKeyFor } = require('../services/likeService');
    const Match = require('../models/Match');
    const Like = require('../models/Like');
    const pairKey = pairKeyFor(req.user._id, otherId);

    await Promise.all([
      Match.deleteOne({ pairKey }),
      Like.deleteMany({
        $or: [
          { fromUser: req.user._id, toUser: otherId },
          { fromUser: otherId, toUser: req.user._id },
        ],
      }),
      Message.deleteMany({ conversationId: conversation._id }),
      Conversation.deleteOne({ _id: conversation._id }),
    ]);

    return success(res, {
      message: 'Unmatched',
      data: { conversationId: id, otherUserId: otherId },
    });
  } catch (error) {
    return next(error);
  }
};

const sendMessage = async (req, res, next) => {
  try {
    const { id } = req.params;
    const requestedType = String(req.body?.type || 'text').toLowerCase();
    const hasAudioPayload = Boolean(
      req.body?.audioBase64 || req.body?.audio || req.body?.file,
    );
    const isVoice = requestedType === 'voice' || (requestedType === 'text' && hasAudioPayload);

    if (req.body?.image || req.body?.document || req.body?.fileUrl) {
      return failure(res, {
        message: 'Only text and voice messages are allowed. Photos and documents are disabled.',
        statusCode: 400,
        data: { code: 'UNSUPPORTED_MESSAGE' },
      });
    }
    if (!isVoice && requestedType !== 'text') {
      return failure(res, {
        message: 'Only text and voice messages are allowed.',
        statusCode: 400,
        data: { code: 'UNSUPPORTED_MESSAGE' },
      });
    }

    let text = String(req.body?.text || '').trim();
    let audioMeta = null;

    if (isVoice) {
      const audioPayload = req.body?.audioBase64 || req.body?.audio || req.body?.file;
      if (!audioPayload) {
        return failure(res, {
          message: 'Voice audio is required',
          statusCode: 400,
          data: { code: 'VOICE_REQUIRED' },
        });
      }
      try {
        audioMeta = uploadVoiceFromPayload(req.user._id, audioPayload, {
          duration: req.body?.audioDuration ?? req.body?.duration,
          format: req.body?.audioFormat || req.body?.format || 'm4a',
        });
      } catch (uploadError) {
        return failure(res, {
          message: uploadError.message || 'Could not save voice note',
          statusCode: uploadError.statusCode || 400,
          data: { code: uploadError.code || 'VOICE_UPLOAD_FAILED' },
        });
      }
      text = text || 'Voice message';
    } else if (!text) {
      return failure(res, { message: 'Message text required', statusCode: 400 });
    }

    const conversation = await Conversation.findById(id);
    if (
      !conversation ||
      !conversation.participants.some((p) => String(p) === String(req.user._id))
    ) {
      return failure(res, { message: 'Conversation not found', statusCode: 404 });
    }

    const allowed = await assertChatAllowed(req.user._id, conversation);
    if (!allowed.ok) {
      return failure(res, {
        message: allowed.message,
        statusCode: allowed.status,
        data: { code: allowed.code },
      });
    }

    const message = await Message.create({
      conversationId: conversation._id,
      senderId: req.user._id,
      text,
      type: isVoice ? 'voice' : 'text',
      audioUrl: audioMeta?.audioUrl || '',
      audioDuration: audioMeta?.audioDuration || 0,
      audioFormat: audioMeta?.audioFormat || '',
      audioSize: audioMeta?.audioSize || 0,
      readBy: [req.user._id],
    });

    conversation.lastMessageAt = new Date();
    conversation.lastMessageText = isVoice ? 'Voice message' : text;
    conversation.hiddenFor = [];
    await conversation.save();

    const serialized = serializeMessage(message, req.user._id);
    const payload = {
      conversationId: String(conversation._id),
      message: {
        ...serialized,
        mine: false,
      },
    };

    const io = getIo(req);
    const recipients = conversation.participants.filter(
      (p) => String(p) !== String(req.user._id),
    );

    const senderProfile = await Profile.findOne({ userId: req.user._id }).lean();
    const senderName = senderProfile?.name || 'Someone';
    const notifyText = isVoice ? 'Sent a voice message' : text;

    for (const recipientId of recipients) {
      if (io) {
        io.to(`user:${recipientId}`).emit('chat:message', {
          ...payload,
          message: { ...payload.message, mine: false },
        });
      }
      // Real + bot chats: WhatsApp-style push (sender name/photo + message body).
      const recipient = await User.findById(recipientId)
        .select('notificationPrefs')
        .lean();
      const prefs = normalizePrefs(recipient?.notificationPrefs);
      const rich = await buildMessageNotification({
        recipientId,
        senderId: req.user._id,
        conversationId: conversation._id,
        text: notifyText,
        messageId: message._id,
        messagePreviewEnabled: prefs.messagePreview !== false,
      });
      await notifyOnce(recipientId, {
        dedupeKey: `chat:${message._id}`,
        type: rich.type,
        title: rich.title,
        body: rich.body,
        imageUrl: rich.imageUrl,
        fallbackImageUrl: rich.fallbackImageUrl,
        actions: rich.actions,
        data: {
          ...rich.data,
          senderName: rich.data?.senderName || senderName,
        },
      });
    }

    if (io) {
      io.to(`user:${req.user._id}`).emit('chat:message', {
        ...payload,
        message: { ...serialized, mine: true },
      });
    }

    if (conversation.isBot && !isVoice) {
      setTimeout(async () => {
        try {
          const bot = await ensureBotUser();
          const replyText =
            'Got it — keep exploring Discover, and message people whose prompts actually interest you. That’s how Handles works best.';
          const reply = await Message.create({
            conversationId: conversation._id,
            senderId: bot._id,
            text: replyText,
            type: 'bot',
            readBy: [bot._id],
          });
          conversation.lastMessageAt = new Date();
          conversation.lastMessageText = replyText;
          await conversation.save();
          if (io) {
            io.to(`user:${req.user._id}`).emit('chat:message', {
              conversationId: String(conversation._id),
              message: {
                ...serializeMessage(reply, req.user._id),
                mine: false,
                fromBot: true,
              },
            });
          }
          await notifyNewMessage(req.user._id, {
            senderName: 'Handles',
            text: replyText,
            conversationId: conversation._id,
          });
        } catch (error) {
          // eslint-disable-next-line no-console
          console.warn('Bot reply failed', error.message);
        }
      }, 1200);
    }

    return success(res, {
      message: 'Message sent',
      statusCode: 201,
      data: {
        message: serialized,
      },
    });
  } catch (error) {
    return next(error);
  }
};

const startConversation = async (req, res, next) => {
  try {
    const otherUserId = req.body?.userId;
    if (!otherUserId) {
      return failure(res, { message: 'userId required', statusCode: 400 });
    }
    if (String(otherUserId) === String(req.user._id)) {
      return failure(res, { message: 'Cannot chat with yourself', statusCode: 400 });
    }
    const other = await User.findById(otherUserId);
    if (!other) {
      return failure(res, { message: 'User not found', statusCode: 404 });
    }
    const { pairKeyFor } = require('../services/likeService');
    const Match = require('../models/Match');
    const match = await Match.findOne({ pairKey: pairKeyFor(req.user._id, otherUserId) });
    if (!match) {
      return failure(res, {
        message: 'Chat opens after you both like each other.',
        statusCode: 403,
        data: { code: 'MATCH_REQUIRED' },
      });
    }

    let conversation = await Conversation.findOne({
      isBot: false,
      participants: { $all: [req.user._id, otherUserId], $size: 2 },
    });
    if (!conversation) {
      conversation = await Conversation.create({
        participants: [req.user._id, otherUserId],
        isBot: false,
      });
    }

    const data = await serializeConversation(conversation, req.user._id);
    return success(res, {
      message: 'Conversation ready',
      statusCode: 201,
      data: { conversation: data },
    });
  } catch (error) {
    return next(error);
  }
};

const loadOwnedConversation = async (id, userId) => {
  const conversation = await Conversation.findById(id);
  if (
    !conversation ||
    !conversation.participants.some((p) => String(p) === String(userId))
  ) {
    return null;
  }
  return conversation;
};

const hideConversation = async (req, res, next) => {
  try {
    const conversation = await loadOwnedConversation(req.params.id, req.user._id);
    if (!conversation) {
      return failure(res, { message: 'Conversation not found', statusCode: 404 });
    }
    await Conversation.updateOne(
      { _id: conversation._id },
      { $addToSet: { hiddenFor: req.user._id } },
    );
    return success(res, {
      message: 'Chat deleted',
      data: { conversationId: String(conversation._id) },
    });
  } catch (error) {
    return next(error);
  }
};

const clearMessages = async (req, res, next) => {
  try {
    const conversation = await loadOwnedConversation(req.params.id, req.user._id);
    if (!conversation) {
      return failure(res, { message: 'Conversation not found', statusCode: 404 });
    }
    await Message.updateMany(
      { conversationId: conversation._id },
      { $addToSet: { deletedFor: req.user._id } },
    );
    return success(res, {
      message: 'Chat cleared',
      data: { conversationId: String(conversation._id) },
    });
  } catch (error) {
    return next(error);
  }
};

const deleteMessages = async (req, res, next) => {
  try {
    const conversation = await loadOwnedConversation(req.params.id, req.user._id);
    if (!conversation) {
      return failure(res, { message: 'Conversation not found', statusCode: 404 });
    }
    const ids = Array.isArray(req.body?.messageIds)
      ? req.body.messageIds.map((id) => String(id)).filter(Boolean)
      : [];
    if (!ids.length) {
      return failure(res, { message: 'Select messages to delete', statusCode: 400 });
    }
    await Message.updateMany(
      { conversationId: conversation._id, _id: { $in: ids } },
      { $addToSet: { deletedFor: req.user._id } },
    );
    return success(res, {
      message: 'Messages deleted',
      data: { conversationId: String(conversation._id), messageIds: ids },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  listConversations,
  getMessages,
  sendMessage,
  startConversation,
  unmatchConversation,
  hideConversation,
  clearMessages,
  deleteMessages,
};
