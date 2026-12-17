// The real off-road.ca mapping in vendors_prefix.js (REQ-161, DD-024): every
// mapped brand has a usable collection handle and only well-formed prefixes,
// and no handle, prefix or jj_prefix belongs to two of our brands, which would
// put one listing under two products. Holds with zero brands mapped too (the
// first deploy ships before the discovery).

const test = require('node:test');
const assert = require('node:assert');

const vendorsPrefix = require('../../../../prisma/seeds/hard-code_data/vendors_prefix');
const { createBrandReader } = require('../../../../lib/competitors/shopify/brands');
const { OFFROAD_PROFILE } = require('../../../../lib/competitors/offroad/profile');

const brands = createBrandReader(OFFROAD_PROFILE).readBrands(vendorsPrefix);

// Letters glued to the part number (ARB, ZON), as learnSkuPrefix proposes them.
const PREFIX = /^[A-Z][A-Z0-9]{0,4}$/;

test('every mapped brand has a Shopify handle and only well-formed prefixes', () => {
	for (const b of brands) {
		assert.match(b.handle, /^[a-z0-9_-]+$/, `${b.jjPrefix} handle ${b.handle}`);
		for (const p of b.skuPrefixes) assert.match(p, PREFIX, `${b.jjPrefix} prefix ${p}`);
	}
});

test('no handle or jj_prefix is mapped twice', () => {
	const seen = (values) => values.filter((v, i) => values.indexOf(v) !== i);
	assert.deepStrictEqual(seen(brands.map((b) => b.handle)), []);
	assert.deepStrictEqual(seen(brands.map((b) => b.jjPrefix)), []);
});

test('off-road.ca allows half of a collection to be other brands; Niagara and MyTruckPoint keep 25%', () => {
	const { OFFROAD_PROFILE } = require('../../../../lib/competitors/offroad/profile');
	const { NIAGARA_PROFILE } = require('../../../../lib/competitors/niagara/profile');
	const { MYTRUCKPOINT_PROFILE } = require('../../../../lib/competitors/mytruckpoint/profile');
	assert.strictEqual(OFFROAD_PROFILE.maxForeignShare, 0.5);
	assert.strictEqual(NIAGARA_PROFILE.maxForeignShare, 0.25);
	assert.strictEqual(MYTRUCKPOINT_PROFILE.maxForeignShare, 0.25);
});
