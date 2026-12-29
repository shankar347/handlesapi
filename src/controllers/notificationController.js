const DeviceToken = require('../models/DeviceToken');
const AppNotification = require('../models/AppNotification');
const User = require('../models/User');
const { success, failure } = require('../utils/apiResponse');
const {
  notifyWelcome,
  notifyProfileTip,
  sendToUser,
} = require('../services/pushService');
const { flushPendingPushes } = require('../services/notificationService');

const registerDevice = async (req, res, next) => {
  try {
    const token = String(req.body?.token || '').trim();
    const platform = req.body?.platform || 'android';
    if (!token) {
      return failure(res, { message: 'FCM device token required', statusCode: 400 });
    }

    await DeviceToken.findOneAndUpdate(
      { token },
      {
        userId: req.user._id,
        token,
        platform,
        active: true,
      },
      { upsert: true, new: true },
    );

    // Signup can create alerts before FCM exists — push those once. Already-sent
    // alerts (payment, welcome, plan) are never replayed on later logins.
    const flushed = await flushPendingPushes(req.user._id).catch(() => ({ sent: 0 }));

    return success(res, {
      message: 'Device registered for push notifications',
      data: { registered: true, flushed },
    });
  } catch (error) {
    return next(error);
  }
};

const unregisterDevice = async (req, res, next) => {
  try {
    const token = String(req.body?.token || '').trim();
    if (token) {
      await DeviceToken.updateOne({ token }, { active: false });
    }
    return success(res, { message: 'Device unregistered' });
  } catch (error) {
    return next(error);
  }
};

/** Dev/helper: fire a sample notification to the current user. */
const sendTestPush = async (req, res, next) => {
  try {
    const type = req.body?.type || 'welcome';
    let result;
    if (type === 'tip') {
      result = await notifyProfileTip(req.user._id);
    } else if (type === 'custom') {
      result = await sendToUser(req.user._id, {
        title: req.body?.title || 'Handles',
        body: req.body?.body || 'Test notification',
        data: { type: 'custom' },
      });
    } else {
      result = await notifyWelcome(req.user._id);
    }
    return success(res, { message: 'Push queued', data: result });
  } catch (error) {
    return next(error);
  }
};

const listNotifications = async (req, res, next) => {
  try {
    const rows = await AppNotification.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return success(res, {
      message: 'Notifications loaded',
      data: {
        notifications: rows.map((row) => ({
          id: String(row._id),
          type: row.type,
          title: row.title,
          body: row.body,
          data: row.data,
          read: row.read,
          createdAt: row.createdAt,
        })),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const markRead = async (req, res, next) => {
  try {
    await AppNotification.updateOne(
      { _id: req.params.id, userId: req.user._id },
      { $set: { read: true } },
    );
    return success(res, { message: 'Notification read' });
  } catch (error) {
    return next(error);
  }
};

const updatePreferences = async (req, res, next) => {
  try {
    const { normalizePrefs, DEFAULT_PREFS, CATEGORY_KEYS } = require('../services/richNotificationService');
    const current = normalizePrefs(req.user.notificationPrefs);
    const nextPrefs = { ...current };
    const keys = ['push', 'inApp', 'messagePreview', ...CATEGORY_KEYS];
    for (const key of keys) {
      if (req.body?.[key] != null) nextPrefs[key] = Boolean(req.body[key]);
    }
    await User.findByIdAndUpdate(req.user._id, { notificationPrefs: nextPrefs });
    return success(res, {
      message: 'Preferences saved',
      data: { notificationPrefs: nextPrefs, defaults: DEFAULT_PREFS },
    });
  } catch (error) {
    return next(error);
  }
};

const getPreferences = async (req, res, next) => {
  try {
    const { normalizePrefs, DEFAULT_PREFS } = require('../services/richNotificationService');
    const user = await User.findById(req.user._id).select('notificationPrefs').lean();
    return success(res, {
      message: 'Preferences loaded',
      data: {
        notificationPrefs: normalizePrefs(user?.notificationPrefs),
        defaults: DEFAULT_PREFS,
      },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  registerDevice,
  unregisterDevice,
  sendTestPush,
  listNotifications,
  markRead,
  updatePreferences,
  getPreferences,
};
