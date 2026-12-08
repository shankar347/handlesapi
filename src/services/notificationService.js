const AppNotification = require('../models/AppNotification');
const User = require('../models/User');
const { sendToUser } = require('./pushService');
const { emitToUser } = require('./ioHub');
const {
  typeCategory,
  categoryEnabled,
  normalizePrefs,
} = require('./richNotificationService');

const notifyOnce = async (
  userId,
  {
    dedupeKey,
    type,
    title,
    body,
    data = {},
    push = true,
    imageUrl = '',
    fallbackImageUrl = '',
    actions = [],
    category,
  },
) => {
  if (!userId || !dedupeKey) return null;

  const user = await User.findById(userId).select('notificationPrefs status').lean();
  if (!user) return null;
  if (user.status === 'banned') return null;

  const prefs = normalizePrefs(user.notificationPrefs);
  const resolvedCategory = category || typeCategory(type);
  if (!categoryEnabled(prefs, resolvedCategory)) return null;
  if (prefs.inApp === false && prefs.push === false) return null;

  const media = String(imageUrl || data.imageUrl || '').trim();
  const fallback = String(fallbackImageUrl || data.fallbackImageUrl || '').trim();
  const actionList = Array.isArray(actions) && actions.length ? actions : [];

  const storedData = {
    ...data,
    type,
    ...(media ? { imageUrl: media } : {}),
    ...(fallback ? { fallbackImageUrl: fallback } : {}),
    ...(actionList.length ? { actions: actionList } : {}),
  };

  try {
    const doc = await AppNotification.create({
      userId,
      type,
      title,
      body,
      data: storedData,
      dedupeKey,
      read: false,
    });

    const payload = {
      id: String(doc._id),
      type,
      title,
      body,
      imageUrl: media,
      fallbackImageUrl: fallback,
      actions: actionList,
      data: {
        ...storedData,
        type,
        notificationId: String(doc._id),
      },
      createdAt: doc.createdAt,
    };

    if (prefs.inApp !== false) {
      emitToUser(userId, 'notification:new', payload);
    }

    if (push && prefs.push !== false) {
      await sendToUser(userId, {
        title,
        body,
        imageUrl: media,
        actions: actionList,
        data: payload.data,
      });
    }
    return doc;
  } catch (error) {
    if (error && error.code === 11000) return null;
    throw error;
  }
};

/** Re-push recent unread alerts after an FCM token is registered (signup race). */
const flushPendingPushes = async (userId, { minutes = 30, limit = 8 } = {}) => {
  if (!userId) return { sent: 0 };
  const since = new Date(Date.now() - minutes * 60 * 1000);
  const rows = await AppNotification.find({
    userId,
    read: false,
    createdAt: { $gte: since },
  })
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean();

  let sent = 0;
  for (const row of rows) {
    const result = await sendToUser(userId, {
      title: row.title,
      body: row.body,
      imageUrl: row.data?.imageUrl || '',
      actions: row.data?.actions || [],
      data: {
        ...(row.data || {}),
        type: row.type,
        notificationId: String(row._id),
      },
    });
    if (result?.sent > 0) sent += result.sent;
  }
  return { sent, queued: rows.length };
};

module.exports = { notifyOnce, flushPendingPushes };
