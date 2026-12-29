const Profile = require('../models/Profile');
const User = require('../models/User');
const {
  currentSubscription,
  isEligible,
} = require('./platformService');
const { isPaidPlan } = require('./matchPreferences');

const APP_LOGO_PATH = '/uploads/branding/app-logo.png';
const CATEGORY_KEYS = [
  'likes',
  'matches',
  'messages',
  'recommendations',
  'verification',
  'subscription',
];

const DEFAULT_PREFS = {
  push: true,
  inApp: true,
  likes: true,
  matches: true,
  messages: true,
  recommendations: true,
  verification: true,
  subscription: true,
  messagePreview: true,
};

const typeCategory = (type) => {
  const t = String(type || '').toLowerCase();
  if (t === 'liked_you' || t === 'new_like' || t === 'greeting_you') return 'likes';
  if (t === 'new_match' || t === 'match') return 'matches';
  if (t === 'chat_message' || t === 'unread_messages' || t === 'waiting_reply') return 'messages';
  if (t === 'new_recommendation' || t === 'new_user') return 'recommendations';
  if (t === 'face_verified' || t === 'profile_verified') return 'verification';
  if (
    t.startsWith('subscription') ||
    t.startsWith('trial') ||
    t.startsWith('plan') ||
    t.startsWith('payment') ||
    t === 'renew_chat'
  ) {
    return 'subscription';
  }
  return null;
};

const publicBaseUrl = () => {
  const raw =
    process.env.PUBLIC_API_URL ||
    process.env.API_PUBLIC_URL ||
    process.env.BACKEND_PUBLIC_URL ||
    '';
  return String(raw).replace(/\/$/, '');
};

const absolutizeMediaUrl = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('file:') || raw.startsWith('content:')) return '';
  const base = publicBaseUrl();
  if (!base) {
    // Relative paths only work for clients that already know the API host.
    return raw.startsWith('/') ? raw : '';
  }
  if (raw.startsWith('/')) return `${base}${raw}`;
  return `${base}/${raw}`;
};

const appLogoUrl = () => absolutizeMediaUrl(APP_LOGO_PATH) || absolutizeMediaUrl('/uploads/branding/app-logo.png');

/**
 * Fresh entitlement check — never trust client flags.
 * Eligible = live subscription window AND a paid plan (not free trial alone for photo reveal).
 */
const recipientCanSeeProfileMedia = async (recipientId) => {
  if (!recipientId) return false;
  const user = await User.findById(recipientId).select('status').lean();
  if (!user || user.status === 'banned' || user.status === 'paused') return false;
  const subscription = await currentSubscription(recipientId);
  if (!subscription || !isEligible(subscription)) return false;
  // Trial users stay on branded notifications; paid Plus/Premium/Ultra get photos.
  if (subscription.planId === 'trial') return false;
  return isPaidPlan(subscription.planId);
};

const pickProfilePhoto = (profile) => {
  if (!profile) return '';
  const photos = Array.isArray(profile.photos) ? profile.photos : [];
  const candidate = photos.find((p) => typeof p === 'string' && p.trim()) || profile.facePhotoUrl || '';
  return absolutizeMediaUrl(candidate);
};

const loadSenderCard = async (senderId) => {
  if (!senderId) return { name: 'Someone', photoUrl: '' };
  const profile = await Profile.findOne({ userId: senderId })
    .select('name photos facePhotoUrl')
    .lean();
  return {
    name: profile?.name?.trim() || 'Someone',
    photoUrl: pickProfilePhoto(profile),
  };
};

const normalizePrefs = (prefs = {}) => ({
  ...DEFAULT_PREFS,
  ...(prefs || {}),
});

const categoryEnabled = (prefs, category) => {
  if (!category) return true;
  const normalized = normalizePrefs(prefs);
  if (normalized.push === false && normalized.inApp === false) return false;
  if (normalized[category] === false) return false;
  return true;
};

/**
 * Build privacy-aware rich payload for a social event.
 * Never includes sender photo URL for ineligible recipients unless forceRevealIdentity.
 */
const buildSocialRichPayload = async ({
  type,
  recipientId,
  senderId,
  titlePaid,
  bodyPaid,
  titleFree,
  bodyFree,
  route,
  entityId,
  conversationId,
  deepLink,
  actionsPaid,
  actionsFree,
  extraData = {},
  forceRevealIdentity = false,
}) => {
  const canSee =
    forceRevealIdentity || (await recipientCanSeeProfileMedia(recipientId));
  const sender = await loadSenderCard(senderId);
  const logo = appLogoUrl();
  const imageUrl = canSee && sender.photoUrl ? sender.photoUrl : logo;
  const revealIdentity = canSee;

  return {
    type,
    title: revealIdentity ? titlePaid(sender) : titleFree(sender),
    body: revealIdentity ? bodyPaid(sender) : bodyFree(sender),
    imageUrl: imageUrl || '',
    fallbackImageUrl: logo || '',
    richMedia: Boolean(canSee && sender.photoUrl),
    senderId: revealIdentity ? String(senderId || '') : '',
    entityId: entityId ? String(entityId) : '',
    conversationId: conversationId ? String(conversationId) : '',
    deepLink: deepLink || '',
    actions: revealIdentity ? actionsPaid : actionsFree,
    data: {
      route,
      type,
      richMedia: canSee && sender.photoUrl ? '1' : '0',
      imageUrl: imageUrl || '',
      fallbackImageUrl: logo || '',
      ...(revealIdentity && sender.name ? { senderName: sender.name } : {}),
      ...(revealIdentity && senderId ? { senderId: String(senderId), fromUserId: String(senderId) } : {}),
      ...(conversationId ? { conversationId: String(conversationId) } : {}),
      ...(entityId ? { entityId: String(entityId) } : {}),
      ...extraData,
    },
  };
};

const buildLikeNotification = async ({ recipientId, senderId, likeId }) =>
  buildSocialRichPayload({
    type: 'liked_you',
    recipientId,
    senderId,
    entityId: likeId,
    route: 'Likes',
    deepLink: 'handles://likes',
    // Lock-screen photo like Instagram — even when the app is closed.
    forceRevealIdentity: true,
    titlePaid: (sender) => `${sender.name} liked you ❤️`,
    bodyPaid: (sender) => `${sender.name} liked your profile.`,
    titleFree: (sender) => `${sender.name} liked you ❤️`,
    bodyFree: (sender) => `${sender.name} liked your profile.`,
    actionsPaid: [
      { id: 'VIEW_LIKES', label: 'View Likes' },
      { id: 'OPEN_SUBSCRIPTION', label: 'Membership' },
    ],
    actionsFree: [
      { id: 'VIEW_LIKES', label: 'View Likes' },
      { id: 'OPEN_SUBSCRIPTION', label: 'Membership' },
    ],
  });

const buildGreetingNotification = async ({ recipientId, senderId, likeId, comment = '' }) => {
  const note = String(comment || '').trim().slice(0, 120);
  return buildSocialRichPayload({
    type: 'greeting_you',
    recipientId,
    senderId,
    entityId: likeId,
    route: 'Likes',
    deepLink: 'handles://likes',
    forceRevealIdentity: true,
    titlePaid: (sender) => `${sender.name} sent a greeting`,
    bodyPaid: (sender) => note || `${sender.name} sent you a greeting.`,
    titleFree: (sender) => `${sender.name} sent a greeting`,
    bodyFree: (sender) => note || `${sender.name} sent you a greeting.`,
    actionsPaid: [{ id: 'VIEW_LIKES', label: 'View greeting' }],
    actionsFree: [{ id: 'VIEW_LIKES', label: 'View greeting' }],
  });
};

const buildMatchNotification = async ({ recipientId, matchUserId, conversationId, matchKey }) =>
  buildSocialRichPayload({
    type: 'new_match',
    recipientId,
    senderId: matchUserId,
    entityId: matchKey,
    conversationId,
    route: 'Chat',
    deepLink: conversationId ? `handles://chat/${conversationId}` : 'handles://matches',
    forceRevealIdentity: true,
    titlePaid: (sender) => `You matched with ${sender.name} 💚`,
    bodyPaid: (sender) => `You and ${sender.name} liked each other. Start a conversation!`,
    titleFree: (sender) => `You matched with ${sender.name} 💚`,
    bodyFree: (sender) => `You and ${sender.name} liked each other. Start a conversation!`,
    actionsPaid: [
      { id: 'SEND_MESSAGE', label: 'Send Message' },
      { id: 'VIEW_MATCH', label: 'View Match' },
    ],
    actionsFree: [
      { id: 'VIEW_MATCH', label: 'View Match' },
      { id: 'OPEN_SUBSCRIPTION', label: 'Membership' },
    ],
    extraData: { matchUserId: String(matchUserId || '') },
  });

const buildMessageNotification = async ({
  recipientId,
  senderId,
  conversationId,
  text,
  messageId,
  messagePreviewEnabled = true,
}) => {
  // Matched chats already know each other — WhatsApp-style: name + avatar + message.
  const previewOn = messagePreviewEnabled !== false;
  const safeText = String(text || '').trim().slice(0, 120);
  const body = previewOn && safeText ? safeText : 'Sent you a message';
  return buildSocialRichPayload({
    type: 'chat_message',
    recipientId,
    senderId,
    entityId: messageId,
    conversationId,
    route: 'Chat',
    deepLink: conversationId ? `handles://chat/${conversationId}` : 'handles://matches',
    forceRevealIdentity: true,
    titlePaid: (sender) => sender.name || 'Someone',
    bodyPaid: () => body,
    titleFree: (sender) => sender.name || 'Someone',
    bodyFree: () => body,
    actionsPaid: [
      { id: 'OPEN_CHAT', label: 'Open Chat' },
      { id: 'REPLY', label: 'Reply' },
    ],
    actionsFree: [
      { id: 'OPEN_CHAT', label: 'Open Chat' },
      { id: 'REPLY', label: 'Reply' },
    ],
  });
};

const buildRecommendationNotification = async ({ recipientId, profileUserId }) =>
  buildSocialRichPayload({
    type: 'new_recommendation',
    recipientId,
    senderId: profileUserId,
    entityId: profileUserId,
    route: 'Discover',
    deepLink: 'handles://discover',
    forceRevealIdentity: true,
    titlePaid: (sender) => `${sender.name} matches what you’re looking for`,
    bodyPaid: (sender) => `Meet ${sender.name} — a new profile that fits your filters.`,
    titleFree: (sender) => `${sender.name} matches what you’re looking for`,
    bodyFree: (sender) => `Meet ${sender.name} — a new profile that fits your filters.`,
    actionsPaid: [{ id: 'DISCOVER_PROFILE', label: 'Discover Profile' }],
    actionsFree: [
      { id: 'DISCOVER_PROFILE', label: 'Discover' },
      { id: 'OPEN_SUBSCRIPTION', label: 'Membership' },
    ],
  });

const buildBrandedNotification = ({
  type,
  title,
  body,
  route = 'Discover',
  actions = [{ id: 'DEFAULT', label: 'Open' }],
  extraData = {},
}) => {
  const logo = appLogoUrl();
  return {
    type,
    title,
    body,
    imageUrl: logo || '',
    fallbackImageUrl: logo || '',
    richMedia: false,
    actions,
    data: {
      route,
      type,
      imageUrl: logo || '',
      fallbackImageUrl: logo || '',
      richMedia: '0',
      ...extraData,
    },
  };
};

module.exports = {
  DEFAULT_PREFS,
  CATEGORY_KEYS,
  typeCategory,
  normalizePrefs,
  categoryEnabled,
  absolutizeMediaUrl,
  appLogoUrl,
  recipientCanSeeProfileMedia,
  loadSenderCard,
  pickProfilePhoto,
  buildLikeNotification,
  buildGreetingNotification,
  buildMatchNotification,
  buildMessageNotification,
  buildRecommendationNotification,
  buildBrandedNotification,
};
