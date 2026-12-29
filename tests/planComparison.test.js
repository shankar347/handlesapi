const {
  buildComparison,
  planIncludesFeature,
} = require('../src/utils/planComparison');

const plus = {
  id: 'plus',
  displayOrder: 10,
  features: [
    { key: 'likes', label: 'Unlimited likes while subscribed', enabled: true },
    { key: 'who', label: 'See who liked you', enabled: true },
  ],
};
const premium = {
  id: 'pro',
  displayOrder: 20,
  features: [
    { key: 'plus', label: 'Everything in Plus', enabled: true },
    { key: 'priority', label: 'Priority likes in Discover', enabled: true },
  ],
};
const ultra = {
  id: 'premium',
  displayOrder: 30,
  features: [
    { key: 'premium', label: 'Everything in Premium', enabled: true },
    { key: 'undo', label: 'Undo last pass', enabled: true },
  ],
};

describe('plan comparison', () => {
  test('higher plans include lower-plan feature labels', () => {
    const rows = buildComparison([plus, premium, ultra]);
    const likes = rows.find((row) => row.label.startsWith('Unlimited likes'));
    expect(likes.levels.plus).toBe(true);
    expect(likes.levels.pro).toBe(true);
    expect(likes.levels.premium).toBe(true);
    const priority = rows.find((row) => row.label.startsWith('Priority likes'));
    expect(priority.levels.plus).toBe(false);
    expect(priority.levels.pro).toBe(true);
    expect(priority.levels.premium).toBe(true);
    const undo = rows.find((row) => row.label.startsWith('Undo'));
    expect(undo.levels.plus).toBe(false);
    expect(undo.levels.pro).toBe(false);
    expect(undo.levels.premium).toBe(true);
  });

  test('turning a row off on a higher plan stops inheritance', () => {
    const gated = {
      ...ultra,
      features: [
        ...ultra.features,
        { key: 'who', label: 'See who liked you', enabled: false },
      ],
    };
    expect(planIncludesFeature(gated, 'See who liked you', [plus, premium, gated])).toBe(false);
  });
});
