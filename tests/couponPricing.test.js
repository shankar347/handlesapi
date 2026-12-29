const { computeDiscount, parseCouponInput } = require('../src/services/couponService');

describe('coupon pricing', () => {
  test('percent discount applies to the plan amount', () => {
    expect(computeDiscount(999, { discountType: 'percent', discountValue: 10 })).toEqual({
      discountAmount: 100,
      payable: 899,
    });
  });

  test('flat discount cannot exceed the plan amount', () => {
    expect(computeDiscount(399, { discountType: 'flat', discountValue: 500 })).toEqual({
      discountAmount: 399,
      payable: 0,
    });
  });

  test('negative coupon values are rejected', () => {
    expect(() =>
      parseCouponInput({
        code: 'SAVE10',
        title: 'Save',
        discountType: 'flat',
        discountValue: -20,
      }),
    ).toThrow('Discount cannot be negative');
  });
});
