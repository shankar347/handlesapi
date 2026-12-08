/**
 * Wipes user-related collections, then seeds 5 Indian women (+ 1 viewer man)
 * with same-person multi photos, inbound likes/greetings, and one ready match.
 * Usage: node scripts/seedDemoProfiles.js
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const env = require('../src/config/env');
const User = require('../src/models/User');
const Profile = require('../src/models/Profile');
const Subscription = require('../src/models/Subscription');
const Like = require('../src/models/Like');
const Match = require('../src/models/Match');
const Conversation = require('../src/models/Conversation');
const Message = require('../src/models/Message');
const { grantTrial } = require('../src/services/subscriptionService');
const { PLANS } = require('../src/services/platformService');
const { pairKeyFor, openMatchConversation } = require('../src/services/likeService');

const PASSWORD = 'DemoPass123!';

/** Same Unsplash id + different crops = same person, different framing. */
const personShots = (id) => [
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&h=1200&q=80&crop=faces`,
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&h=1200&q=80&crop=top`,
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&h=1100&q=80&crop=center`,
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&h=1200&q=80&crop=entropy`,
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=800&h=1000&q=80&crop=bottom`,
];

const WOMEN = [
  {
    email: 'demo.priya@handles.local',
    name: 'Priya',
    city: 'Chennai',
    state: 'Tamil Nadu',
    birthday: '2003-04-12',
    height: `5'4"`,
    occupation: 'Product designer',
    intention: 'Long-term relationship',
    drinking: 'Sometimes',
    smoking: 'No',
    religion: 'Hindu',
    languages: ['Tamil', 'English'],
    interests: ['Travel', 'Film', 'Cafes', 'Music'],
    prompt: 'A life goal of mine',
    bio: 'Chennai designer who loves marina walks and filter coffee.',
    photos: personShots('photo-1607746882042-944635dfe10e'),
    premium: true,
    popular: true,
    likesViewer: true,
    greeting: true,
  },
  {
    email: 'demo.meera@handles.local',
    name: 'Meera',
    city: 'Bengaluru',
    state: 'Karnataka',
    birthday: '1999-01-21',
    height: `5'3"`,
    occupation: 'UX researcher',
    intention: 'Figuring it out',
    drinking: 'No',
    smoking: 'No',
    religion: 'Spiritual',
    languages: ['Kannada', 'English', 'Hindi'],
    interests: ['Hiking', 'Podcasts', 'Art'],
    prompt: 'Best travel story',
    bio: 'Bengaluru nights, Indiranagar cafes, and curiosity over small talk.',
    photos: personShots('photo-1589156280159-27698a70f29e'),
    premium: false,
    popular: true,
    likesViewer: true,
    greeting: false,
  },
  {
    email: 'demo.divya@handles.local',
    name: 'Divya',
    city: 'Coimbatore',
    state: 'Tamil Nadu',
    birthday: '1999-07-22',
    height: `5'4"`,
    occupation: 'Fashion stylist',
    intention: 'Long-term relationship',
    drinking: 'No',
    smoking: 'No',
    religion: 'Hindu',
    languages: ['Tamil', 'English'],
    interests: ['Fashion', 'Dance', 'Temple festivals'],
    prompt: 'Typical Sunday',
    bio: 'Coimbatore girl. Temple mornings, filter coffee, and late movie nights.',
    photos: personShots('photo-1594744803325-cef8404804d4'),
    premium: true,
    popular: true,
    likesViewer: true,
    mutualMatch: true,
  },
  {
    email: 'demo.lakshmi@handles.local',
    name: 'Lakshmi',
    city: 'Chennai',
    state: 'Tamil Nadu',
    birthday: '2000-03-15',
    height: `5'5"`,
    occupation: 'Content creator',
    intention: 'Figuring it out',
    drinking: 'Sometimes',
    smoking: 'No',
    religion: 'Hindu',
    languages: ['Tamil', 'English'],
    interests: ['Reels', 'Food', 'Beach'],
    prompt: 'Together we could',
    bio: 'Chennai beach walks and idli breakfasts. Looking for someone kind.',
    photos: personShots('photo-1573496359142-b8d87734a5a2'),
    premium: true,
    popular: false,
    likesViewer: true,
    greeting: true,
  },
  {
    email: 'demo.keerthana@handles.local',
    name: 'Keerthana',
    city: 'Salem',
    state: 'Tamil Nadu',
    birthday: '1996-12-05',
    height: `5'6"`,
    occupation: 'Chartered accountant',
    intention: 'Life partner',
    drinking: 'Sometimes',
    smoking: 'Prefer not to say',
    religion: 'Hindu',
    languages: ['Tamil', 'English', 'Hindi'],
    interests: ['Fitness', 'Finance podcasts', 'Movies'],
    prompt: 'We’ll get along if',
    bio: 'Salem-based CA who loves hill trips and Tamil cinema.',
    photos: personShots('photo-1580489944761-15a19d654956'),
    premium: true,
    popular: true,
    likesViewer: true,
  },
];

const VIEWER = {
  email: 'demo.viewer@handles.local',
  name: 'Arjun',
  gender: 'Man',
  interestedIn: ['Women'],
  city: 'Mumbai',
  state: 'Maharashtra',
  birthday: '1995-11-02',
  height: `5'10"`,
  occupation: 'Architect',
  intention: 'Long-term relationship',
  photos: personShots('photo-1506794778202-cad84cf45f1d'),
};

const wipe = async () => {
  await Promise.all([
    Message.deleteMany({}),
    Conversation.deleteMany({}),
    Match.deleteMany({}),
    Like.deleteMany({}),
    Subscription.deleteMany({}),
    Profile.deleteMany({}),
    User.deleteMany({ role: 'user' }),
  ]);
};

const grantPremium = async (userId, planId = 'plus_monthly') => {
  const plan = PLANS[planId] || PLANS.plus_monthly;
  const startsAt = new Date();
  const expiresAt = new Date(startsAt.getTime() + 30 * 24 * 60 * 60 * 1000);
  await Subscription.create({
    userId,
    planId: plan.id,
    planName: plan.name,
    status: 'active',
    startsAt,
    expiresAt,
  });
};

const createWoman = async (row, passwordHash) => {
  const user = await User.create({
    email: row.email,
    passwordHash,
    role: 'user',
    status: 'active',
    emailVerified: true,
    onboardingComplete: true,
    homeReachedAt: new Date(),
  });
  await grantTrial(user._id).catch(() => {});
  if (row.premium) await grantPremium(user._id, 'plus_monthly');

  await Profile.create({
    userId: user._id,
    name: row.name,
    gender: 'Woman',
    interestedIn: ['Men'],
    city: row.city,
    state: row.state,
    birthday: new Date(row.birthday),
    height: row.height,
    education: 'Masters',
    occupation: row.occupation,
    intention: row.intention,
    drinking: row.drinking,
    smoking: row.smoking,
    religion: row.religion,
    languages: row.languages,
    interests: row.interests,
    prompt: row.prompt,
    bio: row.bio,
    photos: row.photos,
    faceVerified: true,
    faceVerifiedAt: new Date(),
    faceConsentAt: new Date(),
    faceSkipped: false,
  });

  return user;
};

const run = async () => {
  if (!env.mongodbUri) throw new Error('MONGO_URI / MONGODB_URI missing');
  await mongoose.connect(env.mongodbUri);

  // eslint-disable-next-line no-console
  console.log('Wiping users, profiles, likes, matches…');
  await wipe();

  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const women = [];
  for (const row of WOMEN) {
    women.push(await createWoman(row, passwordHash));
  }

  const viewer = await User.create({
    email: VIEWER.email,
    passwordHash,
    role: 'user',
    status: 'active',
    emailVerified: true,
    onboardingComplete: true,
    homeReachedAt: new Date(),
  });
  await grantTrial(viewer._id).catch(() => {});
  await Profile.create({
    userId: viewer._id,
    name: VIEWER.name,
    gender: VIEWER.gender,
    interestedIn: VIEWER.interestedIn,
    city: VIEWER.city,
    state: VIEWER.state,
    birthday: new Date(VIEWER.birthday),
    height: VIEWER.height,
    occupation: VIEWER.occupation,
    intention: VIEWER.intention,
    photos: VIEWER.photos,
    faceVerified: true,
    faceVerifiedAt: new Date(),
    faceConsentAt: new Date(),
  });

  // Fake inbound volume so popular profiles show as Top likes.
  const popularIds = WOMEN.map((w, i) => (w.popular ? women[i]._id : null)).filter(Boolean);
  const likeDocs = [];
  for (const toUser of popularIds) {
    for (let n = 0; n < 12; n += 1) {
      likeDocs.push({
        fromUser: new mongoose.Types.ObjectId(),
        toUser,
        kind: 'like',
        createdAt: new Date(Date.now() - n * 3600_000),
      });
    }
  }

  // Real likes / greetings from women → viewer.
  WOMEN.forEach((row, i) => {
    if (!row.likesViewer || row.mutualMatch) return;
    likeDocs.push({
      fromUser: women[i]._id,
      toUser: viewer._id,
      kind: row.greeting ? 'greeting' : 'like',
      photoIndex: 0,
      comment: row.greeting ? 'Hey! Liked your vibe 👋' : '',
      createdAt: new Date(Date.now() - (i + 1) * 7200_000),
    });
  });

  if (likeDocs.length) await Like.insertMany(likeDocs, { ordered: false });

  // Pre-seed mutual match (Divya ↔ Arjun) so chat is already unlocked.
  const matchIndex = WOMEN.findIndex((w) => w.mutualMatch);
  if (matchIndex >= 0) {
    const partner = women[matchIndex];
    await Like.create({
      fromUser: partner._id,
      toUser: viewer._id,
      kind: 'like',
      photoIndex: 1,
    });
    await Like.create({
      fromUser: viewer._id,
      toUser: partner._id,
      kind: 'like',
      photoIndex: 0,
    });
    const conversation = await openMatchConversation(viewer._id, partner._id);
    await Match.create({
      users: [viewer._id, partner._id],
      pairKey: pairKeyFor(viewer._id, partner._id),
      conversationId: conversation._id,
    });
  }

  // eslint-disable-next-line no-console
  console.log(`Seeded ${WOMEN.length} Indian women + 1 viewer (man).`);
  // eslint-disable-next-line no-console
  console.log(`Password for all: ${PASSWORD}`);
  // eslint-disable-next-line no-console
  console.log('\n=== Login details ===');
  // eslint-disable-next-line no-console
  console.log(`Viewer (man):  ${VIEWER.email} / ${PASSWORD}`);
  // eslint-disable-next-line no-console
  console.log(`Matched chat:  demo.divya@handles.local / ${PASSWORD}  (already mutual with Arjun)`);
  // eslint-disable-next-line no-console
  console.log('Likes you + greetings: Priya, Meera, Lakshmi, Keerthana');
  // eslint-disable-next-line no-console
  console.log(WOMEN.map((w) => w.email).join('\n'));
  await mongoose.disconnect();
};

run().catch(async (error) => {
  // eslint-disable-next-line no-console
  console.error(error);
  try {
    await mongoose.disconnect();
  } catch (_) {
    // ignore
  }
  process.exit(1);
});
