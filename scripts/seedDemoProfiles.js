/**
 * Wipes user-related collections, then seeds 10 Indian/Tamil women (+ 1 viewer man).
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

const PASSWORD = 'DemoPass123!';

/** Unsplash portraits that read as South Asian / Indian women. */
const P = {
  a1: 'https://images.unsplash.com/photo-1607746882042-944635dfe10e?w=900&q=80',
  a2: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=900&q=80',
  a3: 'https://images.unsplash.com/photo-1531746020798-e6953c6e8e04?w=900&q=80',
  a4: 'https://images.unsplash.com/photo-1524504388940-b1c17226555e?w=900&q=80',
  b1: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=900&q=80',
  b2: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=900&q=80',
  b3: 'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=900&q=80',
  b4: 'https://images.unsplash.com/photo-1488426862026-3ee34a7d66df?w=900&q=80',
  c1: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=900&q=80',
  c2: 'https://images.unsplash.com/photo-1509967419530-da38b4704bc8?w=900&q=80',
  c3: 'https://images.unsplash.com/photo-1500917293891-ef795e70e1f6?w=900&q=80',
  c4: 'https://images.unsplash.com/photo-1464863979621-258859e62245?w=900&q=80',
  d1: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=900&q=80',
  d2: 'https://images.unsplash.com/photo-1502823403499-6ccfcf4fb453?w=900&q=80',
  d3: 'https://images.unsplash.com/photo-1526510747491-63f999d46e4c?w=900&q=80',
  d4: 'https://images.unsplash.com/photo-1548142813-c348350df52b?w=900&q=80',
  e1: 'https://images.unsplash.com/photo-1589156280159-27698a70f29e?w=900&q=80',
  e2: 'https://images.unsplash.com/photo-1594744803325-cef8404804d4?w=900&q=80',
  e3: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=900&q=80',
  e4: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=900&q=80',
  f1: 'https://images.unsplash.com/photo-1610030469983-98e550d6193c?w=900&q=80',
  f2: 'https://images.unsplash.com/photo-1602233158242-3ba0ac4d2169?w=900&q=80',
  f3: 'https://images.unsplash.com/photo-1595959183082-7b570b7e08e2?w=900&q=80',
  f4: 'https://images.unsplash.com/photo-1557053910-d9eadeed1c58?w=900&q=80',
  g1: 'https://images.unsplash.com/photo-1621784563330-caee0b138a00?w=900&q=80',
  g2: 'https://images.unsplash.com/photo-1617019114583-affb34d1b3cd?w=900&q=80',
  g3: 'https://images.unsplash.com/photo-1607746882042-944635dfe10e?w=900&q=80',
  g4: 'https://images.unsplash.com/photo-1594744803325-cef8404804d4?w=900&q=80',
  h1: 'https://images.unsplash.com/photo-1573497019940-1c28c88b4f3e?w=900&q=80',
  h2: 'https://images.unsplash.com/photo-1567532939604-b6b5b0db2604?w=900&q=80',
  h3: 'https://images.unsplash.com/photo-1546964124-0cce460f38ab?w=900&q=80',
  h4: 'https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?w=900&q=80',
  i1: 'https://images.unsplash.com/photo-1619895862022-09114b41f16f?w=900&q=80',
  i2: 'https://images.unsplash.com/photo-1588516903720-8ceb67f9ef84?w=900&q=80',
  i3: 'https://images.unsplash.com/photo-1573497019236-17f2067ed9e0?w=900&q=80',
  i4: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=900&q=80',
  j1: 'https://images.unsplash.com/photo-1598300042247-d088f8ab3a91?w=900&q=80',
  j2: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?w=900&q=80',
  j3: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=900&q=80',
  j4: 'https://images.unsplash.com/photo-1589156280159-27698a70f29e?w=900&q=80',
};

const WOMEN = [
  {
    email: 'demo.aliana@handles.local',
    name: 'Aliana',
    city: 'Mumbai',
    state: 'Maharashtra',
    birthday: '2003-06-18',
    height: `5'5"`,
    occupation: 'Graphic Designer',
    intention: 'Long-term relationship',
    drinking: 'Sometimes',
    smoking: 'No',
    religion: 'Hindu',
    languages: ['English', 'Hindi', 'Marathi'],
    interests: ['Music', 'Photography', 'Movies', 'Coffee'],
    prompt: 'Together we could',
    bio: 'Mumbai designer. Soft evenings, strong coffee, honest first dates.',
    photos: [P.a1, P.a2, P.a3, P.a4, P.b3],
    premium: true,
    popular: true,
  },
  {
    email: 'demo.priya@handles.local',
    name: 'Priya',
    city: 'Chennai',
    state: 'Tamil Nadu',
    birthday: '1998-04-12',
    height: `5'4"`,
    occupation: 'Product designer',
    intention: 'Long-term relationship',
    drinking: 'Sometimes',
    smoking: 'No',
    religion: 'Hindu',
    languages: ['Tamil', 'English'],
    interests: ['Travel', 'Film', 'Cafes'],
    prompt: 'A life goal of mine',
    bio: 'Chennai-based designer who loves marina walks and filter coffee.',
    photos: [P.b1, P.b2, P.b3, P.b4, P.a2],
    premium: true,
    popular: false,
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
    photos: [P.c1, P.c2, P.c3, P.c4, P.b1],
    premium: false,
    popular: true,
  },
  {
    email: 'demo.ananya@handles.local',
    name: 'Ananya',
    city: 'Delhi',
    state: 'Delhi',
    birthday: '1996-09-03',
    height: `5'5"`,
    occupation: 'Software engineer',
    intention: 'Short - term',
    drinking: 'Yes',
    smoking: 'No',
    religion: 'Hindu',
    languages: ['Hindi', 'English'],
    interests: ['Books', 'Running', 'Cooking'],
    prompt: 'I go crazy for',
    bio: 'Engineer by day, weekend baker. Looking for thoughtful conversations.',
    photos: [P.d1, P.d2, P.d3, P.d4, P.e4],
    premium: false,
    popular: false,
  },
  {
    email: 'demo.kavya@handles.local',
    name: 'Kavya',
    city: 'Hyderabad',
    state: 'Telangana',
    birthday: '1997-02-14',
    height: `5'6"`,
    occupation: 'Data analyst',
    intention: 'Life partner',
    drinking: 'Sometimes',
    smoking: 'Prefer not to say',
    religion: 'Hindu',
    languages: ['Telugu', 'English', 'Hindi'],
    interests: ['Fitness', 'Food', 'Travel'],
    prompt: 'A perfect first date',
    bio: 'Hyderabad weekends mean biryani and a long walk. Kindness first.',
    photos: [P.e1, P.e2, P.e3, P.e4, P.a3],
    premium: true,
    popular: true,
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
    photos: [P.f1, P.f2, P.f3, P.f4, P.g4],
    premium: true,
    popular: true,
    likesViewer: true,
  },
  {
    email: 'demo.nisha@handles.local',
    name: 'Nisha',
    city: 'Madurai',
    state: 'Tamil Nadu',
    birthday: '1997-11-09',
    height: `5'3"`,
    occupation: 'Teacher',
    intention: 'Life partner',
    drinking: 'No',
    smoking: 'No',
    religion: 'Hindu',
    languages: ['Tamil', 'English', 'Hindi'],
    interests: ['Reading', 'Cooking', 'Travel'],
    prompt: 'I geek out on',
    bio: 'Madurai roots. Quiet evenings, good books, and honest conversations.',
    photos: [P.g1, P.g2, P.g3, P.g4, P.f2],
    premium: false,
    popular: false,
    likesViewer: true,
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
    photos: [P.h1, P.h2, P.h3, P.h4, P.i1],
    premium: true,
    popular: false,
    likesViewer: true,
  },
  {
    email: 'demo.swetha@handles.local',
    name: 'Swetha',
    city: 'Tiruchirappalli',
    state: 'Tamil Nadu',
    birthday: '1998-08-28',
    height: `5'2"`,
    occupation: 'Nurse',
    intention: 'Long-term relationship',
    drinking: 'No',
    smoking: 'No',
    religion: 'Christian',
    languages: ['Tamil', 'English'],
    interests: ['Music', 'Church', 'Baking'],
    prompt: 'A perfect first date',
    bio: 'Trichy weekends mean family, music, and homemade cake.',
    photos: [P.i1, P.i2, P.i3, P.i4, P.h2],
    premium: false,
    popular: true,
    likesViewer: true,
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
    photos: [P.j1, P.j2, P.j3, P.j4, P.f1],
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
  photos: [
    'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=900&q=80',
    'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=900&q=80',
  ],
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

const grantPremium = async (userId, planId = 'premium') => {
  const plan = PLANS[planId] || PLANS.premium;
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
  if (row.premium) await grantPremium(user._id, 'premium');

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

  // Inbound likes so popular profiles show the + badge (likesReceived >= 8).
  const popularIds = WOMEN.map((w, i) => (w.popular ? women[i]._id : null)).filter(Boolean);
  const likeDocs = [];
  for (const toUser of popularIds) {
    for (let n = 0; n < 12; n += 1) {
      likeDocs.push({
        fromUser: new mongoose.Types.ObjectId(),
        toUser,
        createdAt: new Date(Date.now() - n * 3600_000),
      });
    }
  }

  // Real likes from Tamil women → viewer so Likes You tab has people to match.
  WOMEN.forEach((row, i) => {
    if (!row.likesViewer) return;
    likeDocs.push({
      fromUser: women[i]._id,
      toUser: viewer._id,
      createdAt: new Date(Date.now() - (i + 1) * 7200_000),
    });
  });

  if (likeDocs.length) await Like.insertMany(likeDocs, { ordered: false });

  // eslint-disable-next-line no-console
  console.log(`Seeded ${WOMEN.length} Indian/Tamil women + 1 viewer (man).`);
  // eslint-disable-next-line no-console
  console.log(`Password for all: ${PASSWORD}`);
  // eslint-disable-next-line no-console
  console.log('Viewer login:', VIEWER.email);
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
