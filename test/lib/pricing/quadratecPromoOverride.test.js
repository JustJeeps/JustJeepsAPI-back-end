const test = require('node:test');
const assert = require('node:assert');

const {
  toBasePrice,
  planPromoOverride,
  parsePromoCsv,
} = require('../../../lib/pricing/quadratecPromoOverride');

test('toBasePrice turns the customer price into a .95 base price (Jerry case)', () => {
  // customer pays base * 0.85; 441.96 / 0.85 = 519.95
  assert.strictEqual(toBasePrice(441.96), 519.95);
});

test('planPromoOverride lowers the price when the new base is below the current one', () => {
  const plan = planPromoOverride({
    sku: 'CVR-12056-2004',
    currentCustomerPrice: 589.01,
    targetCustomerPrice: 441.96,
    costToday: 325.49,
  });
  assert.strictEqual(plan.action, 'update');
  assert.strictEqual(plan.basePrice, 519.95);
  assert.ok(plan.margin >= 0.15);
});

test('planPromoOverride never raises a price', () => {
  const plan = planPromoOverride({
    sku: 'X-1',
    currentCustomerPrice: 100,
    targetCustomerPrice: 120,
    costToday: 50,
  });
  assert.strictEqual(plan.action, 'skip');
  assert.strictEqual(plan.reason, 'not-lower');
});

test('planPromoOverride skips when the margin at today cost is below 15%', () => {
  const plan = planPromoOverride({
    sku: 'X-2',
    currentCustomerPrice: 200,
    targetCustomerPrice: 100,
    costToday: 95,
  });
  assert.strictEqual(plan.action, 'skip');
  assert.strictEqual(plan.reason, 'margin-below-floor');
});

test('planPromoOverride skips rows with missing or invalid numbers', () => {
  const plan = planPromoOverride({
    sku: 'X-3',
    currentCustomerPrice: NaN,
    targetCustomerPrice: 100,
    costToday: 50,
  });
  assert.strictEqual(plan.action, 'skip');
  assert.strictEqual(plan.reason, 'invalid-input');
});

test('parsePromoCsv reads the candidates file columns', () => {
  const csv = [
    'sku,price_if_5pct_below_now,our_us_price_customer_pays,quadratec_cost_today',
    'CVR-12056-2004,441.96,589.01,325.49',
  ].join('\n');
  assert.deepStrictEqual(parsePromoCsv(csv), [
    {
      sku: 'CVR-12056-2004',
      targetCustomerPrice: 441.96,
      currentCustomerPrice: 589.01,
      costToday: 325.49,
    },
  ]);
});

test('parsePromoCsv throws when a required column is missing', () => {
  assert.throws(() => parsePromoCsv('sku,foo\nA,1'), /missing column/i);
});
