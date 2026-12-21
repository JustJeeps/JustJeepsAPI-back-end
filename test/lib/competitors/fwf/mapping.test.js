// The real Four Wheel Freedom mapping in vendors_prefix.js (REQ-239, DD-027):
// only MetalCloak is mapped, to the "metalcloak" collection, with no SKU prefix
// (the store lists the bare part number), and no handle or jj_prefix is mapped
// twice.

const test = require('node:test');
const assert = require('node:assert');

const vendorsPrefix = require('../../../../prisma/seeds/hard-code_data/vendors_prefix');
const { createBrandReader } = require('../../../../lib/competitors/shopify/brands');
const { FWF_PROFILE } = require('../../../../lib/competitors/fwf/profile');

const brands = createBrandReader(FWF_PROFILE).readBrands(vendorsPrefix);

test('MetalCloak is the only brand mapped to Four Wheel Freedom, by its collection handle', () => {
	assert.deepStrictEqual(brands, [{ jjPrefix: 'MTK', brandName: 'MetalCloak', handle: 'metalcloak', skuPrefixes: [] }]);
});

test('no handle or jj_prefix is mapped twice', () => {
	const seen = (values) => values.filter((v, i) => values.indexOf(v) !== i);
	assert.deepStrictEqual(seen(brands.map((b) => b.handle)), []);
	assert.deepStrictEqual(seen(brands.map((b) => b.jjPrefix)), []);
});
