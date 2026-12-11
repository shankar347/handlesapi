const AppAsset = require('../models/AppAsset');

const filePathForKey = (key) =>
  `/api/v1/catalog/file/${encodeURIComponent(String(key || '').trim())}`;

const toPublicAsset = (row) => ({
  key: row.key,
  kind: row.kind,
  cityId: row.cityId || '',
  id: row.cityId || row.key,
  label: row.label || row.cityId || row.key,
  state: row.state || '',
  sortOrder: row.sortOrder || 0,
  mime: row.mime,
  size: row.size || 0,
  imagePath: filePathForKey(row.key),
});

const listAssets = async ({ kind } = {}) => {
  const filter = {};
  if (kind) filter.kind = String(kind);
  const rows = await AppAsset.find(filter).sort({ sortOrder: 1, label: 1 }).lean();
  return rows.map(toPublicAsset);
};

const listCities = async () => {
  const rows = await AppAsset.find({ kind: 'city' }).sort({ sortOrder: 1, label: 1 }).lean();
  return rows.map((row) => ({
    id: row.cityId || row.label,
    label: row.label || row.cityId,
    state: row.state || '',
    imagePath: filePathForKey(row.key),
  }));
};

const loadAssetFile = async (rawKey) => {
  const key = decodeURIComponent(String(rawKey || '').trim());
  if (!key || key.length > 180 || !/^[a-z0-9][a-z0-9:._/-]*$/i.test(key)) {
    return null;
  }
  const row = await AppAsset.findOne({ key }).select('+data mime size key').lean();
  if (!row?.data) return null;
  const body = Buffer.isBuffer(row.data)
    ? row.data
    : Buffer.from(row.data.buffer || row.data);
  return { body, mime: row.mime || 'application/octet-stream', size: body.length };
};

module.exports = {
  filePathForKey,
  toPublicAsset,
  listAssets,
  listCities,
  loadAssetFile,
};
