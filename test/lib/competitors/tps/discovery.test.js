// Truck Part Superstore discovery rules (REQ-164, DD-025): the ds_ code reader,
// the scope of the brands, the measure of a first page and the decision of each
// candidate. Pure, no network.

const test = require('node:test');
const assert = require('node:assert');

const { codeOf, scopeRows, measureSample, decideAll, proposalLines, LISTING_CAP } = require('../../../../lib/competitors/tps/discovery');

const product = (vendor, sku, extra = {}) => ({ vendor, variants: [{ sku, price: '10.00', available: true, ...extra }] });
const rows = [
	{ jj_prefix: 'WAR', brand_name: 'WARN', mytruckpoint_code: 'warn', mytruckpoint_sku_prefixes: ['BCSQ_'] },
	{ jj_prefix: 'BIL', brand_name: 'Bilstein', mytruckpoint_code: 'bilstein', mytruckpoint_sku_prefixes: ['BBGL_'] },
	{ jj_prefix: 'ROU', brand_name: 'Rough Country' },
];
const candidate = (jjPrefix, brandName, handle, tier = 'exact', productsCount = 100) => ({ jjPrefix, brandName, handle, title: brandName, productsCount, tier });

test('the ds_ code is read without case; a bare or letters SKU has none', () => {
	assert.strictEqual(codeOf('ds_BCSQ_100970'), 'DS_BCSQ_');
	assert.strictEqual(codeOf(' DS_bbgl_24-186728 '), 'DS_BBGL_');
	assert.strictEqual(codeOf('BCSQ_100970'), '', 'the MyTruckPoint form without ds_ is not this store');
	assert.strictEqual(codeOf('D1858112'), '');
	assert.strictEqual(codeOf('ds_BCSQ_'), '', 'a code with no part number after it');
});

test('scope v1 keeps the rows mapped to MyTruckPoint; all keeps every brand row', () => {
	assert.deepStrictEqual(scopeRows(rows, 'v1').map((r) => r.jj_prefix), ['WAR', 'BIL']);
	assert.deepStrictEqual(scopeRows(rows, 'all').map((r) => r.jj_prefix), ['WAR', 'BIL', 'ROU']);
	assert.throws(() => scopeRows(rows, 'some'), /scope must be v1 or all/);
});

test('a first page is measured: vendor share, codes, the MyTruckPoint code, uncoded and odd SKUs', () => {
	const m = measureSample([
		product('Warn', 'ds_BCSQ_100970'), product('WARN', 'ds_BCSQ_101255', { available: false }), product('Warn', 'ds_BCSQ_999?'), product('Bilstein', 'ds_BBGL_24-1'),
	], { mytruckpointPrefixes: ['BCSQ_'] });
	assert.strictEqual(m.products, 4);
	assert.strictEqual(m.vendor, 'WARN');
	assert.strictEqual(m.vendorShare, 0.75);
	assert.deepStrictEqual(m.codes.map((c) => [c.code, c.count]), [['DS_BCSQ_', 3], ['DS_BBGL_', 1]]);
	assert.strictEqual(m.sameAsMytruckpoint, true);
	assert.deepStrictEqual(m.oddSkus, ['ds_BCSQ_999?']);
	assert.strictEqual(m.available, 3);
	assert.deepStrictEqual(m.uncodedSamples, []);
});

test('an exact name, one vendor that is our brand and one code is auto, with its ds_ prefix', () => {
	const measures = { warn: measureSample([product('Warn', 'ds_BCSQ_1'), product('Warn', 'ds_BCSQ_2')], {}) };
	const [d] = decideAll([candidate('WAR', 'WARN', 'warn')], measures);
	assert.strictEqual(d.status, 'auto');
	assert.deepStrictEqual(d.prefixes, ['DS_BCSQ_']);
	assert.deepStrictEqual(proposalLines([d]), ['WAR: tps_code: "warn", tps_sku_prefixes: ["DS_BCSQ_"]']);
});

test('the decisions: empty, category, over the cap, mixed vendor, other vendor name and loose name', () => {
	const measures = {
		empty: measureSample([], {}),
		category: measureSample([product('A', 'ds_AAAA_1'), product('B', 'ds_BBBB_1'), product('C', 'ds_CCCC_1')], {}),
		ebc: measureSample([product('EBC Brakes', 'ds_EEEE_1')], {}),
		mixed: measureSample([product('Moog', 'ds_MMMM_1'), product('Moog', 'ds_MMMM_2'), product('Moog', 'ds_MMMM_3'), product('Other', 'ds_OOOO_1')], {}),
		named: measureSample([product('XD Series', 'ds_FFFF_1')], {}),
		generic: measureSample([product('Fuel Off-Road', 'ds_GGGG_1')], {}),
		loose: measureSample([product('Aries', 'ds_RRRR_1')], {}),
	};
	const byHandle = Object.fromEntries(decideAll([
		candidate('E', 'Empty', 'empty'), candidate('C', 'Category', 'category'), candidate('EBC', 'EBC Brakes', 'ebc', 'exact', LISTING_CAP + 1),
		candidate('MOO', 'Moog', 'mixed'), candidate('FUE', 'Fuel', 'named'), candidate('FOR', 'Fuel', 'generic'), candidate('ARI', 'Aries', 'loose', 'loose'),
	], measures).map((d) => [d.handle, d]));
	assert.strictEqual(byHandle.empty.status, 'rejected');
	assert.strictEqual(byHandle.category.status, 'rejected');
	assert.strictEqual(byHandle.ebc.status, 'flagged');
	assert.strictEqual(byHandle.mixed.status, 'review');
	assert.match(byHandle.mixed.reason, /75%/);
	assert.strictEqual(byHandle.named.status, 'review');
	assert.match(byHandle.named.reason, /vendor text XD SERIES/);
	assert.strictEqual(byHandle.generic.status, 'auto', 'generic words (Off-Road) do not tell brands apart');
	assert.strictEqual(byHandle.loose.status, 'review');
	assert.deepStrictEqual(proposalLines(Object.values(byHandle)), ['FOR: tps_code: "generic", tps_sku_prefixes: ["DS_GGGG_"]']);
});

test('one handle proposed for two of our brands goes to review, even with no code to compare', () => {
	const measures = { shared: measureSample([product('Gamma', 'G1858112'), product('Gamma', 'G1858113')], {}) };
	const decided = decideAll([candidate('GAM', 'Gamma', 'shared'), candidate('GMA', 'Gamma', 'shared')], measures);
	assert.deepStrictEqual(decided.map((d) => d.status), ['review', 'review']);
	assert.match(decided[0].reason, /collection shared also proposed for GMA/);
});

test('one code on two brands, or one brand on two collections, goes to review', () => {
	const measures = { a: measureSample([product('Alpha', 'ds_SAME_1')], {}), b: measureSample([product('Beta', 'ds_SAME_2')], {}), c: measureSample([product('Alpha', 'ds_CCCC_1')], {}) };
	const decided = decideAll([candidate('ALP', 'Alpha', 'a'), candidate('BET', 'Beta', 'b'), candidate('ALP', 'Alpha', 'c')], measures);
	assert.deepStrictEqual(decided.map((d) => d.status), ['review', 'review', 'review']);
	assert.match(decided[1].reason, /code DS_SAME_ also measured on ALP/);
});
