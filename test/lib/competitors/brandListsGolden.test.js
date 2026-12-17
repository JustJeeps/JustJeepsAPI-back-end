// Golden (REQ-161, DD-024; REQ-164): the brand lists the Niagara Jeeps,
// MyTruckPoint and Off-Road.ca runs crawl, frozen from vendors_prefix.js.
// Adding another store's fields (offroad_*, then tps_*) must never change what
// the others crawl or how they strip prefixes. If one of these mappings is
// changed on purpose, regenerate its key of the fixture in that same commit.

const test = require('node:test');
const assert = require('node:assert');

const vendorsPrefix = require('../../../prisma/seeds/hard-code_data/vendors_prefix');
const { createBrandReader } = require('../../../lib/competitors/shopify/brands');
const { NIAGARA_PROFILE } = require('../../../lib/competitors/niagara/profile');
const { MYTRUCKPOINT_PROFILE } = require('../../../lib/competitors/mytruckpoint/profile');
const { OFFROAD_PROFILE } = require('../../../lib/competitors/offroad/profile');
const golden = require('./fixtures/shopify-brand-lists.golden.json');

test('the Niagara Jeeps brand list is unchanged', () => {
	assert.deepStrictEqual(createBrandReader(NIAGARA_PROFILE).readBrands(vendorsPrefix), golden.niagara);
});

test('the MyTruckPoint brand list is unchanged', () => {
	assert.deepStrictEqual(createBrandReader(MYTRUCKPOINT_PROFILE).readBrands(vendorsPrefix), golden.mytruckpoint);
});

test('the Off-Road.ca brand list is unchanged', () => {
	assert.deepStrictEqual(createBrandReader(OFFROAD_PROFILE).readBrands(vendorsPrefix), golden.offroad);
});
