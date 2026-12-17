// Truck Part Superstore snapshot audit rules (REQ-164, DD-025): per brand,
// which ds_ codes and letters prefixes the collected listings carry, which are
// mapped, how many listings match our catalog now and with the proposed
// prefixes, and what each match costs in requests. Pure.

const test = require('node:test');
const assert = require('node:assert');

const { auditBrands, proposalLines } = require('../../../../lib/competitors/tps/audit');

const item = (jjPrefix, competitorSku) => ({ jjPrefix, competitorSku, price: 10, url: `u/${competitorSku}` });
const catalog = [
	{ sku: 'WAR-100970', searchable_sku: '100970', status: 1, jj_prefix: 'WAR' },
	{ sku: 'WAR-101255', searchable_sku: '101255', status: 1, jj_prefix: 'WAR' },
	{ sku: 'D18-1858112', searchable_sku: '1858112', status: 1, jj_prefix: 'D18' },
	{ sku: 'D18-1858113', searchable_sku: '1858113', status: 1, jj_prefix: 'D18' },
	{ sku: 'D18-1858114', searchable_sku: '1858114', status: 1, jj_prefix: 'D18' },
];
const brands = [
	{ jjPrefix: 'WAR', brandName: 'WARN', handle: 'warn', skuPrefixes: ['DS_BCSQ_'] },
	{ jjPrefix: 'D18', brandName: 'Dorman', handle: 'dorman', skuPrefixes: [] },
	{ jjPrefix: 'GAT', brandName: 'Gate King', handle: 'gate-king', skuPrefixes: ['DS_GKGK_'] },
];
const brandStats = [
	{ jjPrefix: 'WAR', handle: 'warn', status: 'ok', pages: 2, products: 300, items: 5, foreign: 1 },
	{ jjPrefix: 'D18', handle: 'dorman', status: 'ok', pages: 1, products: 4, items: 4, foreign: 0 },
	{ jjPrefix: 'GAT', handle: 'gate-king', status: 'ok', pages: 3, products: 600, items: 0, foreign: 0 },
];
const items = [
	item('WAR', 'DS_BCSQ_100970'), item('WAR', 'DS_BCSQ_101255'), item('WAR', 'DS_BCSX_101255'), item('WAR', 'DS_BCSQ_999?'), item('WAR', 'DS_BCSQ_5'),
	item('D18', 'D1858112'), item('D18', 'D1858113'), item('D18', 'D1858114'), item('D18', 'DS_DDDD_77'),
];

const byPrefix = (rows) => Object.fromEntries(rows.map((r) => [r.jjPrefix, r]));

test('per brand: codes seen and mapped, odd SKUs, matches now and with the proposed prefixes', () => {
	const rows = byPrefix(auditBrands({ items, brandStats, brands, catalog }));
	const war = rows.WAR;
	assert.deepStrictEqual(war.codes, [{ code: 'DS_BCSQ_', count: 4, mapped: true }, { code: 'DS_BCSX_', count: 1, mapped: false }]);
	assert.strictEqual(war.oddSkus, 1);
	assert.strictEqual(war.matchedNow, 2);
	assert.deepStrictEqual(war.proposedPrefixes, ['DS_BCSQ_', 'DS_BCSX_']);
	assert.strictEqual(war.matchedProposed, 2, 'the BCSX twin hits the same product and loses as a collision');
	assert.strictEqual(war.pagesPerMatch, 1);
	assert.strictEqual(war.verdict, 'keep');
});

test('letters glued to the part number are learned from our catalog, and a code the brand carries is proposed', () => {
	const d18 = byPrefix(auditBrands({ items, brandStats, brands, catalog })).D18;
	assert.strictEqual(d18.matchedNow, 0);
	assert.deepStrictEqual(d18.learnedLetters, ['D']);
	assert.deepStrictEqual(d18.proposedPrefixes, ['DS_DDDD_', 'D']);
	assert.strictEqual(d18.matchedProposed, 3);
});

test('a brand that matches nothing is proposed for unmapping, with its cost', () => {
	const gat = byPrefix(auditBrands({ items, brandStats, brands, catalog })).GAT;
	assert.strictEqual(gat.matchedProposed, 0);
	assert.strictEqual(gat.verdict, 'unmap');
	assert.strictEqual(gat.pagesPerMatch, null);
});

test('the proposal lists the kept brands with their final prefixes, never an unmapped one', () => {
	const lines = proposalLines(auditBrands({ items, brandStats, brands, catalog }));
	assert.deepStrictEqual(lines, [
		'WAR: tps_code: "warn", tps_sku_prefixes: ["DS_BCSQ_", "DS_BCSX_"]',
		'D18: tps_code: "dorman", tps_sku_prefixes: ["DS_DDDD_", "D"]',
	]);
});

test('a brand the collect did not finish is not-collected, never unmapped', () => {
	const stats = brandStats.map((s) => (s.jjPrefix === 'GAT' ? { ...s, status: 'failed' } : s));
	assert.strictEqual(byPrefix(auditBrands({ items, brandStats: stats, brands, catalog })).GAT.verdict, 'not-collected');
	const missing = byPrefix(auditBrands({ items, brandStats: [], brands, catalog })).GAT;
	assert.strictEqual(missing.status, 'not-collected');
	assert.strictEqual(missing.verdict, 'not-collected');
});

test('a mapped prefix the snapshot did not show again is kept in the proposal', () => {
	const mapped = brands.map((b) => (b.jjPrefix === 'WAR' ? { ...b, skuPrefixes: ['DS_BCSQ_', 'WRN'] } : b));
	assert.deepStrictEqual(byPrefix(auditBrands({ items, brandStats, brands: mapped, catalog })).WAR.proposedPrefixes, ['DS_BCSQ_', 'WRN', 'DS_BCSX_']);
});

test('a brand above 5 pages per match is sent to review', () => {
	const stats = brandStats.map((s) => (s.jjPrefix === 'WAR' ? { ...s, pages: 40 } : s));
	assert.strictEqual(byPrefix(auditBrands({ items, brandStats: stats, brands, catalog })).WAR.verdict, 'review');
});
