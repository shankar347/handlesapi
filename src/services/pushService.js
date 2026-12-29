const fs = require('fs');
const path = require('path');
const DeviceToken = require('../models/DeviceToken');

let firebaseApp = null;
const CHANNEL_ID = 'handles_branded';

const backendRoot = path.resolve(__dirname, '../..');

const parseServiceAccountJson = (raw) => {
  if (!raw) return null;
  const text = String(raw).trim();
  if (!text) return null;
  return JSON.parse(text);
};

const loadServiceAccount = () => {
  const {
    FIREBASE_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY,
    FIREBASE_SERVICE_ACCOUNT_JSON,
    FIREBASE_SERVICE_ACCOUNT_PATH,
    GOOGLE_APPLICATION_CREDENTIALS,
  } = process.env;

  if (FIREBASE_SERVICE_ACCOUNT_JSON) {
    try {
      return parseServiceAccountJson(FIREBASE_SERVICE_ACCOUNT_JSON);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('Push: FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON —', error.message);
      return null;
    }
  }

  const pathCandidates = [
    FIREBASE_SERVICE_ACCOUNT_PATH,
    GOOGLE_APPLICATION_CREDENTIALS,
    path.join(backendRoot, 'firebase-service-account.json'),
    path.resolve(process.cwd(), 'firebase-service-account.json'),
    path.resolve(process.cwd(), 'backend/firebase-service-account.json'),
  ]
    .filter(Boolean)
    .map((filePath) =>
      path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath),
    );

  for (const filePath of pathCandidates) {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  }

  if (FIREBASE_PROJECT_ID && FIREBASE_CLIENT_EMAIL && FIREBASE_PRIVATE_KEY) {
    return {
      project_id: FIREBASE_PROJECT_ID,
      client_email: FIREBASE_CLIENT_EMAIL,
      private_key: String(FIREBASE_PRIVATE_KEY).replace(/\\n/g, '\n'),
    };
  }

  return null;
};

const getFirebaseStatus = () => {
  try {
    const ready = Boolean(initFirebase());
    return {
      configured: ready,
      hint: ready
        ? ''
        : 'Firebase Admin is missing on this server. Add FIREBASE_SERVICE_ACCOUNT_JSON (full service-account JSON) or FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY, then restart the API.',
    };
  } catch (error) {
    return {
      configured: false,
      hint: `Firebase init failed: ${error.message}`,
    };
  }
};

const initFirebase = () => {
  if (firebaseApp) return firebaseApp;
  try {
    const serviceAccount = loadServiceAccount();
    if (!serviceAccount) {
      // eslint-disable-next-line no-console
      console.log('Push: Firebase not configured — tokens stored, pushes logged only.');
      return null;
    }

    // eslint-disable-next-line global-require
    const admin = require('firebase-admin');
    if (admin.apps.length) {
      firebaseApp = admin.app();
      return firebaseApp;
    }

    firebaseApp = admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      projectId: serviceAccount.project_id || process.env.FIREBASE_PROJECT_ID,
    });
    // eslint-disable-next-line no-console
    console.log('Push: Firebase Admin ready');
    return firebaseApp;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('Push: Firebase init failed —', error.message);
    return null;
  }
};

const INVALID_TOKEN_CODES = new Set([
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered',
  'messaging/invalid-argument',
]);

const deactivateBadTokens = async (tokens, responses = []) => {
  const bad = [];
  responses.forEach((entry, index) => {
    if (entry.success) return;
    const code = entry.error?.code || '';
    if (INVALID_TOKEN_CODES.has(code) || /registration-token|not-registered/i.test(code)) {
      bad.push(tokens[index]);
    }
  });
  if (!bad.length) return;
  await DeviceToken.updateMany({ token: { $in: bad } }, { active: false });
};

const stringifyData = (data = {}, title, body) =>
  Object.fromEntries(
    Object.entries({
      ...data,
      title: title || data.title || '',
      body: body || data.body || '',
    })
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => {
        if (typeof v === 'object') return [k, JSON.stringify(v)];
        return [k, String(v)];
      }),
  );

/** FCM only fetches HTTPS images for lock-screen / shade photos. */
const fcmImageUrl = (value) => {
  const raw = String(value || '').trim();
  if (/^https:\/\//i.test(raw)) return raw;
  if (/^http:\/\//i.test(raw) || !raw) return '';
  const base = String(
    process.env.PUBLIC_API_URL ||
      process.env.API_PUBLIC_URL ||
      process.env.BACKEND_PUBLIC_URL ||
      '',
  ).replace(/\/$/, '');
  if (!/^https:\/\//i.test(base)) return '';
  return `${base}${raw.startsWith('/') ? raw : `/${raw}`}`;
};

/**
 * Send FCM to all active devices for a user.
 * Supports optional rich imageUrl (Android large image + APNs mutable-content hint).
 */
const sendToUser = async (
  userId,
  { title, body, data = {}, imageUrl = '', actions = [] } = {},
) => {
  const rows = await DeviceToken.find({ userId, active: true }).lean();
  if (!rows.length) {
    // eslint-disable-next-line no-console
    console.log(`[push] skip user=${userId} reason=no_tokens title="${title}"`);
    return { sent: 0, reason: 'no_tokens' };
  }

  const app = initFirebase();
  if (!app) {
    // eslint-disable-next-line no-console
    console.log(`[push:dry-run] user=${userId} title="${title}" body="${body}" image=${imageUrl || '-'}`);
    return { sent: 0, dryRun: true, tokens: rows.length };
  }

  // eslint-disable-next-line global-require
  const admin = require('firebase-admin');
  const media = fcmImageUrl(imageUrl || data.imageUrl || '');
  const stringData = stringifyData(
    {
      ...data,
      imageUrl: media,
      fallbackImageUrl: data.fallbackImageUrl || '',
      actions: Array.isArray(actions) && actions.length ? actions : data.actions || [],
    },
    title,
    body,
  );

  const androidNotification = {
    channelId: CHANNEL_ID,
    icon: 'ic_stat_handles',
    color: '#00ABBB',
    defaultSound: true,
    defaultVibrateTimings: true,
    priority: 'high',
    visibility: 'public',
    notificationCount: 1,
    tag: stringData.notificationId || stringData.type || 'handles',
  };
  // HTTPS image → Android expanded rich image when OS/FCM supports it.
  if (media && /^https:\/\//i.test(media)) {
    androidNotification.imageUrl = media;
  }

  const message = {
    notification: {
      title: title || 'Handles',
      body: body || '',
      ...(media && /^https:\/\//i.test(media) ? { image: media } : {}),
    },
    data: stringData,
    android: {
      priority: 'high',
      ttl: 3600 * 1000,
      notification: androidNotification,
    },
    apns: {
      payload: {
        aps: {
          alert: { title: title || 'Handles', body: body || '' },
          sound: 'default',
          badge: 1,
          // Enables Notification Service Extension to attach remote images on iOS.
          'mutable-content': 1,
        },
      },
      fcmOptions: media && /^https:\/\//i.test(media) ? { image: media } : undefined,
    },
    tokens: rows.map((t) => t.token),
  };

  try {
    const result = await admin.messaging().sendEachForMulticast(message);
    await deactivateBadTokens(
      rows.map((t) => t.token),
      result.responses,
    );
    if (result.failureCount) {
      const sample = result.responses.find((r) => !r.success);
      // eslint-disable-next-line no-console
      console.warn(
        `[push] user=${userId} sent=${result.successCount} failed=${result.failureCount}` +
          (sample?.error ? ` err=${sample.error.code}` : ''),
      );
    } else {
      // eslint-disable-next-line no-console
      console.log(`[push] user=${userId} sent=${result.successCount} title="${title}"`);
    }
    return {
      sent: result.successCount,
      failed: result.failureCount,
    };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`[push] user=${userId} error=${error.message}`);
    return { sent: 0, error: error.message };
  }
};

/** @deprecated Prefer rich notifyOnce — kept for bot onboarding tips. */
const notifyNewMessage = async (recipientId, { senderName, text, conversationId, imageUrl }) =>
  sendToUser(recipientId, {
    title: senderName || 'New message',
    body: text?.slice(0, 120) || 'You have a new message',
    imageUrl: imageUrl || '',
    data: {
      type: 'chat_message',
      conversationId: String(conversationId || ''),
      route: 'Chat',
    },
  });

const notifyWelcome = async (userId) =>
  sendToUser(userId, {
    title: 'Welcome to Handles',
    body: 'You’re new here — complete your profile and say hello to someone nearby.',
    data: { type: 'welcome', route: 'Discover' },
  });

const notifyProfileTip = async (userId) =>
  sendToUser(userId, {
    title: 'Tip for more likes',
    body: 'Profiles with 3+ photos and a prompt get noticed faster.',
    data: { type: 'engagement_tip', route: 'Discover' },
  });

const notifyMatch = async (userId, { name, imageUrl, conversationId }) =>
  sendToUser(userId, {
    title: "It's a Match! 💚",
    body: `You and ${name || 'someone'} liked each other. Start the chat.`,
    imageUrl: imageUrl || '',
    data: {
      type: 'new_match',
      route: 'Chat',
      conversationId: String(conversationId || ''),
    },
  });

const sendToTokens = async (rows, { title, body, data = {}, imageUrl = '' }) => {
  if (!rows.length) {
    return { sent: 0, failed: 0, devices: 0, reason: 'no_tokens' };
  }

  const app = initFirebase();
  if (!app) {
    const status = getFirebaseStatus();
    // eslint-disable-next-line no-console
    console.log(`[push:broadcast:dry-run] devices=${rows.length} title="${title}"`);
    return {
      sent: 0,
      dryRun: true,
      devices: rows.length,
      reason: 'firebase_not_configured',
      hint: status.hint,
    };
  }

  // eslint-disable-next-line global-require
  const admin = require('firebase-admin');
  const media = fcmImageUrl(imageUrl || data.imageUrl || '');
  const stringData = stringifyData(
    {
      ...data,
      type: data.type || 'admin_broadcast',
      imageUrl: media,
    },
    title,
    body,
  );

  let sent = 0;
  let failed = 0;
  const chunkSize = 500;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const message = {
      notification: {
        title: title || 'Handles',
        body: body || '',
        ...(media && /^https:\/\//i.test(media) ? { image: media } : {}),
      },
      data: stringData,
      android: {
        priority: 'high',
        notification: {
          channelId: CHANNEL_ID,
          icon: 'ic_stat_handles',
          color: '#00ABBB',
          defaultSound: true,
          defaultVibrateTimings: true,
          priority: 'high',
          visibility: 'public',
          ...(media && /^https:\/\//i.test(media) ? { imageUrl: media } : {}),
        },
      },
      tokens: chunk.map((row) => row.token),
    };
    // eslint-disable-next-line no-await-in-loop
    const result = await admin.messaging().sendEachForMulticast(message);
    sent += result.successCount;
    failed += result.failureCount;
    // eslint-disable-next-line no-await-in-loop
    await deactivateBadTokens(
      chunk.map((row) => row.token),
      result.responses,
    );
  }

  // eslint-disable-next-line no-console
  console.log(`[push:broadcast] devices=${rows.length} sent=${sent} failed=${failed}`);
  return { sent, failed, devices: rows.length };
};

/** Admin broadcast — every active device token. */
const sendToAll = async (payload) => {
  const rows = await DeviceToken.find({ active: true }).lean();
  return sendToTokens(rows, payload);
};

/** Admin targeted push — active tokens for the given user ids. */
const sendToUserIds = async (userIds, payload) => {
  const ids = [...new Set((userIds || []).map((id) => String(id)))].filter(Boolean);
  if (!ids.length) {
    return { sent: 0, failed: 0, devices: 0, reason: 'no_users' };
  }
  const rows = await DeviceToken.find({
    active: true,
    userId: { $in: ids },
  }).lean();
  return sendToTokens(rows, payload);
};

module.exports = {
  initFirebase,
  getFirebaseStatus,
  sendToUser,
  sendToAll,
  sendToUserIds,
  notifyNewMessage,
  notifyWelcome,
  notifyProfileTip,
  notifyMatch,
  CHANNEL_ID,
};
