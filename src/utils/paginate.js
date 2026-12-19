const parsePaging = (query = {}, { defaultLimit = 20, maxLimit = 100 } = {}) => {
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const limit = Math.min(maxLimit, Math.max(1, Math.floor(Number(query.limit) || defaultLimit)));
  const skip = (page - 1) * limit;
  return { page, limit, skip };
};

const pagingMeta = (page, limit, total) => {
  const safeTotal = Math.max(0, Number(total) || 0);
  return {
    page,
    limit,
    total: safeTotal,
    pages: Math.max(1, Math.ceil(safeTotal / limit) || 1),
  };
};

const escapeRegex = (value) => String(value || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { parsePaging, pagingMeta, escapeRegex };
