const { pickLatestSwipe, clampDistanceKm } = require('../src/utils/swipeHistory');
const { haversineKm } = require('../src/services/matchPreferences');
const { coordsForCity } = require('../src/data/indiaCityCoords');

describe('swipe history', () => {
  test('returns null when there is nothing to undo', () => {
    expect(pickLatestSwipe(null, null)).toBe(null);
  });

  test('undoes the most recent pass over an older like', () => {
    const like = { toUser: 'a', createdAt: new Date('2026-01-01T10:00:00Z') };
    const pass = { toUser: 'b', createdAt: new Date('2026-01-01T11:00:00Z') };
    expect(pickLatestSwipe(like, pass)).toMatchObject({ kind: 'pass', toUserId: 'b' });
  });

  test('undoes the most recent like over an older pass', () => {
    const like = { toUser: 'a', createdAt: new Date('2026-01-01T12:00:00Z') };
    const pass = { toUser: 'b', createdAt: new Date('2026-01-01T11:00:00Z') };
    expect(pickLatestSwipe(like, pass)).toMatchObject({ kind: 'like', toUserId: 'a' });
  });
});

describe('distance helpers', () => {
  test('clamps custom km to 1–500', () => {
    expect(clampDistanceKm(0)).toBe(1);
    expect(clampDistanceKm(80)).toBe(80);
    expect(clampDistanceKm(900)).toBe(500);
  });

  test('haversine is ~0 for the same point and real for Chennai–Mumbai', () => {
    expect(haversineKm({ lat: 13.08, lng: 80.27 }, { lat: 13.08, lng: 80.27 })).toBe(0);
    const km = haversineKm(coordsForCity('Chennai'), coordsForCity('Mumbai'));
    expect(km).toBeGreaterThan(900);
    expect(km).toBeLessThan(1400);
  });
});
