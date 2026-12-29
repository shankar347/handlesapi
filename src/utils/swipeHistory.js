const pickLatestSwipe = (likeDoc, passDoc) => {
  const likeTime = likeDoc?.createdAt ? new Date(likeDoc.createdAt).getTime() : 0;
  const passTime = passDoc?.createdAt ? new Date(passDoc.createdAt).getTime() : 0;
  if (!likeTime && !passTime) return null;
  if (passTime >= likeTime) {
    return { kind: 'pass', doc: passDoc, toUserId: String(passDoc.toUser) };
  }
  return { kind: 'like', doc: likeDoc, toUserId: String(likeDoc.toUser) };
};

const clampDistanceKm = (value, fallback = 100) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(500, Math.round(n)));
};

module.exports = { pickLatestSwipe, clampDistanceKm };
