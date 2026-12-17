const test = require('node:test');
const assert = require('node:assert');

const vendorsPrefix = require('../../../../prisma/seeds/hard-code_data/vendors_prefix');
const { OFFROAD_VENDORS } = require('../../../../lib/competitors/offroad/vendors');
const { JEEP_COLLECTIONS } = require('../../../../lib/competitors/offroad/jeepCollections');
const { buildOffroadMixed, nameAssigner } = require('../../../../lib/competitors/offroad/mixed');
const { OFFROAD_PROFILE } = require('../../../../lib/competitors/offroad/profile');
const { createBrandReader } = require('../../../../lib/competitors/shopify/brands');

const ourPrefixes = new Set(vendorsPrefix.map((r) => r.jj_prefix).filter(Boolean));

test('every vendor in the table is upper case and names one of our brands, with letter-led prefixes', () => {
	for (const [vendor, entry] of Object.entries(OFFROAD_VENDORS)) {
		assert.strictEqual(vendor, vendor.trim().toUpperCase(), vendor);
		assert.ok(ourPrefixes.has(entry.jjPrefix), `${vendor}: ${entry.jjPrefix} is not in vendors_prefix.js`);
		for (const p of entry.skuPrefixes) assert.match(p, /^[A-Z][A-Z0-9]{0,4}$/, `${vendor}: ${p}`);
	}
});

test('a brand with a collection of its own has the same prefixes in the table', () => {
	const brands = createBrandReader(OFFROAD_PROFILE).readBrands(vendorsPrefix);
	for (const brand of brands) {
		const entries = Object.values(OFFROAD_VENDORS).filter((e) => e.jjPrefix === brand.jjPrefix);
		assert.strictEqual(entries.length, 1, `${brand.jjPrefix} is listed once in the vendor table`);
		assert.deepStrictEqual(entries[0].skuPrefixes, brand.skuPrefixes, brand.jjPrefix);
	}
});

test('the Jeep collections are distinct Jeep model handles', () => {
	assert.strictEqual(new Set(JEEP_COLLECTIONS).size, JEEP_COLLECTIONS.length);
	for (const h of JEEP_COLLECTIONS) assert.match(h, /^jeep-[a-z0-9-]+-aftermarket-performance-upgrade-parts$/);
});

test('matching knows the prefixes of every brand the table can assign', () => {
	const mixed = buildOffroadMixed([{ jjPrefix: 'ARB', skuPrefixes: ['ARB'] }], { vendors: { 'YUKON GEAR & AXLE': { jjPrefix: 'YUK', skuPrefixes: ['YUK'] }, ARB: { jjPrefix: 'ARB', skuPrefixes: ['ARB'] } } });
	assert.deepStrictEqual(mixed.matchBrands, [{ jjPrefix: 'ARB', skuPrefixes: ['ARB'] }, { jjPrefix: 'YUK', skuPrefixes: ['YUK'] }]);
	assert.strictEqual(mixed.assign(' yukon gear & axle '), 'YUK');
	assert.strictEqual(mixed.assign('Yukon'), null);
});

test('discovery names a vendor only when exactly one of our brands has that name', () => {
	const assign = nameAssigner([
		{ jj_prefix: 'FOX', brand_name: 'Fox Racing' }, { jj_prefix: 'FX2', brand_name: 'Fox Shocks' },
		{ jj_prefix: 'RKJ', brand_name: 'RockJock' }, { jj_prefix: 'YUK', brand_name: 'Yukon' },
	]);
	assert.strictEqual(assign('Rock Jock'), 'RKJ');
	assert.strictEqual(assign('Yukon Gear & Axle'), 'YUK');
	assert.strictEqual(assign('FOX'), null, 'two of our brands are Fox');
	assert.strictEqual(assign('Nobody'), null);
});

test('a replay keeps only reviewed vendors from the Jeep collections, and none when they are off', () => {
	const { restrictToTable } = require('../../../../lib/competitors/offroad/mixed');
	const vendors = { 'YUKON GEAR & AXLE': { jjPrefix: 'YUK', skuPrefixes: ['YUK'] } };
	const collections = ['jeep-wrangler-aftermarket-performance-upgrade-parts'];
	const jeep = collections[0];
	const payload = { items: [
		{ competitorSku: 'ARB1', jjPrefix: 'ARB', vendor: 'ARB', handle: 'arb' },
		{ competitorSku: 'YUK1', jjPrefix: 'YUK', vendor: 'Yukon Gear & Axle', handle: jeep },
		{ competitorSku: 'FOX1', jjPrefix: 'FOX', vendor: 'Fox', handle: jeep },
		{ competitorSku: 'YUK2', jjPrefix: 'RKJ', vendor: 'Yukon Gear & Axle', handle: jeep },
	] };
	const on = restrictToTable(payload, { vendors, collections });
	assert.deepStrictEqual(on.payload.items.map((i) => i.competitorSku), ['ARB1', 'YUK1']);
	assert.strictEqual(on.dropped, 2);
	const off = restrictToTable(payload, { vendors, collections, enabled: false });
	assert.deepStrictEqual(off.payload.items.map((i) => i.competitorSku), ['ARB1']);
});
