// The real Truck Part Superstore mapping in vendors_prefix.js (REQ-164,
// DD-025): every mapped brand has a usable collection handle and only
// well-formed prefixes (a ds_ distributor code, or letters glued to the part
// number), and no handle, ds_ code or jj_prefix belongs to two of our brands,
// which would put one listing under two products. Holds with zero brands
// mapped too (the first deploy ships before the discovery).

const test = require('node:test');
const assert = require('node:assert');

const vendorsPrefix = require('../../../../prisma/seeds/hard-code_data/vendors_prefix');
const { createBrandReader } = require('../../../../lib/competitors/shopify/brands');
const { TPS_PROFILE } = require('../../../../lib/competitors/tps/profile');

const brands = createBrandReader(TPS_PROFILE).readBrands(vendorsPrefix);
const CODE = /^DS_[A-Z]{4}_$/;
const LETTERS = /^[A-Z][A-Z0-9]{0,4}-?$/;

test('every mapped brand has a Shopify handle and only well-formed prefixes', () => {
	for (const b of brands) {
		assert.match(b.handle, /^[a-z0-9_-]+$/, `${b.jjPrefix} handle ${b.handle}`);
		for (const p of b.skuPrefixes) assert.ok(CODE.test(p) || LETTERS.test(p), `${b.jjPrefix} prefix ${p}`);
	}
});

test('no handle, ds_ code or jj_prefix is mapped twice', () => {
	const seen = (values) => values.filter((v, i) => values.indexOf(v) !== i);
	assert.deepStrictEqual(seen(brands.map((b) => b.handle)), []);
	assert.deepStrictEqual(seen(brands.map((b) => b.jjPrefix)), []);
	assert.deepStrictEqual(seen(brands.flatMap((b) => b.skuPrefixes.filter((p) => CODE.test(p)))), []);
});
