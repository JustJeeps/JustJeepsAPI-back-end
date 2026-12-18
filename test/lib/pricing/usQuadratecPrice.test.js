const test = require('node:test');
const assert = require('node:assert');

const {
	DEFAULT_OPTIONS,
	quadratecBenchmark,
	priceForUsStore,
	auditLivePrice,
} = require('../../../lib/pricing/usQuadratecPrice.js');

// Ticket #238 (2026-12-18): Jerry saw CVR-12056-2004 at $589 on our US site
// while Quadratec sold it at $464.99 (25% sale started 2026-12-17). The sale
// only shows up in Quadratec's daily wholesale file as a lower cost.
const JERRY_BUMPER = { regularPrice: 619.99, regularCost: 433.99, currentCost: 325.49, map: 619.99 };

test('benchmark is the regular price when the cost did not drop', () => {
	const result = quadratecBenchmark({ ...JERRY_BUMPER, currentCost: 433.99 });
	assert.deepStrictEqual(result, { price: 619.99, onSale: false });
});

test('benchmark follows the Quadratec sale through the daily cost', () => {
	const result = quadratecBenchmark(JERRY_BUMPER);
	assert.deepStrictEqual(result, { price: 464.99, onSale: true });
});

test('a cost increase never lifts the benchmark above the regular price', () => {
	const result = quadratecBenchmark({ ...JERRY_BUMPER, currentCost: 480 });
	assert.deepStrictEqual(result, { price: 619.99, onSale: false });
});

test('small cost noise under the sale threshold is not a sale', () => {
	const result = quadratecBenchmark({ ...JERRY_BUMPER, currentCost: 430 });
	assert.strictEqual(result.onSale, false);
});

test('benchmark ignores the daily cost when followSales is off', () => {
	const result = quadratecBenchmark(JERRY_BUMPER, { followSales: false });
	assert.deepStrictEqual(result, { price: 619.99, onSale: false });
});

test('benchmark falls back to the regular price without a daily cost', () => {
	const result = quadratecBenchmark({ ...JERRY_BUMPER, currentCost: null });
	assert.deepStrictEqual(result, { price: 619.99, onSale: false });
});

test('legacy mode reproduces the current script: 692.95 base, 589.01 paid', () => {
	const result = priceForUsStore(JERRY_BUMPER, { followSales: false });
	assert.strictEqual(result.basePrice, 692.95);
	assert.strictEqual(result.customerPrice, 589.01);
	assert.strictEqual(result.reason, 'rule');
});

test('Jerry case: during the sale we land 5% under 464.99', () => {
	const result = priceForUsStore(JERRY_BUMPER);
	assert.strictEqual(result.basePrice, 519.95);
	assert.strictEqual(result.customerPrice, 441.96);
	assert.strictEqual(result.benchmark, 464.99);
	assert.strictEqual(result.onSale, true);
	assert.strictEqual(result.aboveBenchmark, false);
	assert.strictEqual(result.reason, 'rule');
});

test('when the sale ends the price goes back up to the regular rule', () => {
	const result = priceForUsStore({ ...JERRY_BUMPER, currentCost: 433.99 });
	assert.strictEqual(result.basePrice, 692.95);
	assert.strictEqual(result.onSale, false);
});

test('margin floor uses the current cost and wins over the benchmark', () => {
	// Cost is 90% of the regular price: 5% under Quadratec loses money.
	const result = priceForUsStore({ regularPrice: 100, regularCost: 90, currentCost: 90, map: null });
	assert.strictEqual(result.reason, 'margin_floor');
	assert.strictEqual(result.basePrice, 121.95);
	assert.strictEqual(result.aboveBenchmark, true);
	assert.ok(result.marginPct >= 15);
});

test('retail equal to cost keeps the legacy 20% markup', () => {
	const result = priceForUsStore({ regularPrice: 50, regularCost: 50, currentCost: 50, map: null });
	assert.strictEqual(result.reason, 'retail_equals_cost');
	assert.strictEqual(result.basePrice, 70.95);
});

test('minimum price wins on cheap items', () => {
	const result = priceForUsStore({ regularPrice: 5, regularCost: 2, currentCost: 2, map: null });
	assert.strictEqual(result.basePrice, DEFAULT_OPTIONS.minPrice);
	assert.strictEqual(result.reason, 'min_price');
});

test('respectMap keeps the customer price at or above MAP', () => {
	const result = priceForUsStore(JERRY_BUMPER, { respectMap: true });
	assert.strictEqual(result.reason, 'map');
	assert.ok(result.customerPrice >= 619.99);
});

test('beatPct is configurable', () => {
	const result = priceForUsStore(JERRY_BUMPER, { beatPct: 1 });
	assert.ok(result.customerPrice < 464.99);
	assert.ok(result.customerPrice > 441.96);
});

test('missing regular price returns a skip with a reason', () => {
	const result = priceForUsStore({ regularPrice: null, regularCost: 10, currentCost: 10, map: null });
	assert.deepStrictEqual(result, { skip: true, reason: 'missing_regular_price' });
});

test('auditLivePrice flags drift and price above the benchmark', () => {
	const expected = priceForUsStore(JERRY_BUMPER);
	assert.deepStrictEqual(auditLivePrice(519.95, expected), { status: 'ok' });
	const drift = auditLivePrice(692.95, expected);
	assert.strictEqual(drift.status, 'drift');
	assert.strictEqual(drift.liveAboveBenchmark, true);
	assert.strictEqual(auditLivePrice(null, expected).status, 'missing_live_price');
});

// Review fixes (2026-12-18): parity edge cases with the legacy script and
// guards against bad daily-file values.

test('legacy parity: margin is rounded to 4 decimals before the 15% check', () => {
	// Legacy rounds 0.14997 to 0.1500 and keeps 38.95.
	const result = priceForUsStore({ regularPrice: 34.97, regularCost: 28.79, currentCost: null, map: null }, { followSales: false });
	assert.strictEqual(result.basePrice, 38.95);
});

test('legacy parity: a retail so small the rule gives zero is skipped', () => {
	const result = priceForUsStore({ regularPrice: 0.29, regularCost: 0.28, currentCost: null, map: null }, { followSales: false });
	assert.deepStrictEqual(result, { skip: true, reason: 'invalid_price' });
});

test('numbers sent as text are read as numbers', () => {
	const result = priceForUsStore({ regularPrice: '619.99', regularCost: '433.99', currentCost: '325.49', map: '619.99' });
	assert.strictEqual(result.basePrice, 519.95);
});

test('a daily cost below 40% of the regular cost is suspect, not a sale', () => {
	const result = priceForUsStore({ ...JERRY_BUMPER, currentCost: 0.5 });
	assert.strictEqual(result.onSale, false);
	assert.strictEqual(result.suspectDailyCost, true);
	assert.strictEqual(result.basePrice, 692.95);
});

test('a cost drop of exactly the threshold is not a sale', () => {
	const result = quadratecBenchmark({ regularPrice: 100, regularCost: 100, currentCost: 98 });
	assert.strictEqual(result.onSale, false);
});

test('retail equal to cost keeps the legacy markup even during a sale', () => {
	const result = priceForUsStore({ regularPrice: 50, regularCost: 50, currentCost: 40, map: null });
	assert.strictEqual(result.reason, 'retail_equals_cost');
});

test('MAP is applied after the margin floor and before the minimum price', () => {
	const result = priceForUsStore({ regularPrice: 100, regularCost: 90, currentCost: 90, map: 110 }, { respectMap: true });
	assert.strictEqual(result.reason, 'map');
	assert.ok(result.customerPrice >= 110);
});
