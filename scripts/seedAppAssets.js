/**
 * Uploads city photos + app PNGs into MongoDB Atlas (AppAsset collection).
 * Usage: node scripts/seedAppAssets.js
 * Optional: --force  replace existing blobs even if size matches
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const env = require('../src/config/env');
const AppAsset = require('../src/models/AppAsset');

const FORCE = process.argv.includes('--force');
const ASSET_ROOT = path.resolve(
  __dirname,
  '../../mobileapp/hingeapp/src/assets',
);

const CITIES = [
  ['Mumbai', 'Maharashtra'],
  ['Delhi', 'Delhi'],
  ['Bengaluru', 'Karnataka'],
  ['Chennai', 'Tamil Nadu'],
  ['Hyderabad', 'Telangana'],
  ['Kolkata', 'West Bengal'],
  ['Pune', 'Maharashtra'],
  ['Ahmedabad', 'Gujarat'],
  ['Jaipur', 'Rajasthan'],
  ['Kochi', 'Kerala'],
  ['Goa', 'Goa'],
  ['Chandigarh', 'Chandigarh'],
  ['Coimbatore', 'Tamil Nadu'],
  ['Madurai', 'Tamil Nadu', 'Madurai'],
  ['Tiruchirappalli', 'Tamil Nadu', 'Trichy'],
  ['Salem', 'Tamil Nadu'],
  ['Tirunelveli', 'Tamil Nadu'],
  ['Vellore', 'Tamil Nadu'],
  ['Thanjavur', 'Tamil Nadu'],
  ['Nagercoil', 'Tamil Nadu'],
  ['Hosur', 'Tamil Nadu'],
  ['Tiruppur', 'Tamil Nadu'],
  ['Pondicherry', 'Puducherry'],
  ['Visakhapatnam', 'Andhra Pradesh', 'Vizag'],
  ['Vijayawada', 'Andhra Pradesh'],
  ['Mysuru', 'Karnataka'],
  ['Thiruvananthapuram', 'Kerala'],
  ['Lucknow', 'Uttar Pradesh'],
  ['Kanpur', 'Uttar Pradesh'],
  ['Varanasi', 'Uttar Pradesh'],
  ['Agra', 'Uttar Pradesh'],
  ['Indore', 'Madhya Pradesh'],
  ['Nagpur', 'Maharashtra'],
  ['Vadodara', 'Gujarat'],
  ['Kozhikode', 'Kerala'],
  ['Guwahati', 'Assam'],
  ['Patna', 'Bihar'],
  ['Bhubaneswar', 'Odisha'],
  ['Shimla', 'Himachal Pradesh'],
  ['Amritsar', 'Punjab'],
  ['Jodhpur', 'Rajasthan'],
  ['Udaipur', 'Rajasthan'],
];

const mimeFor = (filePath) => {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
};

const slug = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const upsertFile = async ({ key, kind, filePath, extra = {}, sortOrder = 0 }) => {
  if (!fs.existsSync(filePath)) {
    console.warn(`skip missing ${filePath}`);
    return 'missing';
  }
  const data = fs.readFileSync(filePath);
  const existing = await AppAsset.findOne({ key }).select('size').lean();
  if (existing && existing.size === data.length && !FORCE) {
    return 'skip';
  }
  await AppAsset.findOneAndUpdate(
    { key },
    {
      key,
      kind,
      mime: mimeFor(filePath),
      size: data.length,
      data,
      sortOrder,
      ...extra,
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
  return existing ? 'update' : 'insert';
};

const walkPngs = (dir, acc = []) => {
  if (!fs.existsSync(dir)) return acc;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      if (name === 'splash-frames') continue;
      walkPngs(full, acc);
      continue;
    }
    if (/\.(png|jpg|jpeg|webp)$/i.test(name)) acc.push(full);
  }
  return acc;
};

const run = async () => {
  if (!env.mongodbUri) throw new Error('MONGO_URI / MONGODB_URI missing');
  await mongoose.connect(env.mongodbUri);
  const counts = { insert: 0, update: 0, skip: 0, missing: 0 };

  const cityMeta = Object.fromEntries(
    CITIES.map(([id, state, label]) => [slug(id), { id, state, label: label || id }]),
  );
  const cityDir = path.join(ASSET_ROOT, 'cities');
  const cityFiles = fs
    .readdirSync(cityDir)
    .filter((name) => /\.jpe?g$/i.test(name) && !/^(gender_|meet_)/i.test(name));
  let order = 0;
  for (const name of cityFiles.sort()) {
    const idSlug = slug(name.replace(/\.jpe?g$/i, ''));
    const meta = cityMeta[idSlug] || {
      id: idSlug.replace(/(^|-)([a-z])/g, (_, a, b) => (a ? ' ' : '') + b.toUpperCase()),
      state: '',
      label: null,
    };
    const status = await upsertFile({
      key: `city:${idSlug}`,
      kind: 'city',
      filePath: path.join(cityDir, name),
      sortOrder: order,
      extra: {
        cityId: meta.id,
        label: meta.label || meta.id,
        state: meta.state,
      },
    });
    counts[status] = (counts[status] || 0) + 1;
    order += 1;
  }

  const pngRoots = [
    path.join(ASSET_ROOT, 'empty'),
    path.join(ASSET_ROOT, 'branding'),
    path.join(ASSET_ROOT, 'face'),
  ];
  let pngOrder = 1000;
  for (const root of pngRoots) {
    for (const filePath of walkPngs(root)) {
      const rel = path
        .relative(ASSET_ROOT, filePath)
        .replace(/\\/g, '/')
        .replace(/\.(png|jpe?g|webp)$/i, '');
      const key = `png:${rel.replace(/\//g, '.')}`;
      const status = await upsertFile({
        key,
        kind: path.extname(filePath).toLowerCase() === '.png' ? 'png' : 'jpg',
        filePath,
        sortOrder: pngOrder,
        extra: { label: path.basename(filePath), cityId: '', state: '' },
      });
      counts[status] = (counts[status] || 0) + 1;
      pngOrder += 1;
    }
  }

  const total = await AppAsset.countDocuments();
  console.log('AppAsset seed done', counts, `collection size ${total}`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error.message || error);
  try {
    await mongoose.disconnect();
  } catch (_) {
    /* ignore */
  }
  process.exit(1);
});
