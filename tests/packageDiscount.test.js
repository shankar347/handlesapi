const { salePriceFrom, pricedDuration, clampDiscount } = require('../src/services/packageCatalogService');

describe('package sale discount', () => {
  test('keeps the original price when discount is 0', () => {
    expect(salePriceFrom(999, 0)).toBe(999);
    expect(pricedDuration({ price: 999, discountPercent: 0 })).toEqual({
      originalPrice: 999,
      discountPercent: 0,
      price: 999,
      salePrice: 999,
    });
  });

  test('slashes the list price by the sale percent', () => {
    expect(salePriceFrom(999, 20)).toBe(799);
    expect(pricedDuration({ price: 4999, discountPercent: 10 })).toMatchObject({
      originalPrice: 4999,
      discountPercent: 10,
      price: 4499,
      salePrice: 4499,
    });
  });

  test('clamps discount and never charges below 1 rupee', () => {
    expect(clampDiscount(150)).toBe(99);
    expect(salePriceFrom(10, 99)).toBe(1);
  });
});
