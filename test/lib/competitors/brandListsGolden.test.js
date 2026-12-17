// Golden (REQ-161, DD-024): the brand lists the Niagara Jeeps and MyTruckPoint
// runs crawl, frozen from vendors_prefix.js before off-road.ca fields were
// added to it. Adding offroad_* fields must never change what the other two
// stores crawl or how they strip prefixes. If a Niagara or MyTruckPoint
// mapping is changed on purpose, regenerate the fixture in that same commit.

const test = require('node:test');
const assert = require('node:assert');

const vendorsPrefix = require('../../../prisma/seeds/hard-code_data/vendors_prefix');
const { createBrandReader } = require('../../../lib/competitors/shopify/brands');
const { NIAGARA_PROFILE } = require('../../../lib/competitors/niagara/profile');
const { MYTRUCKPOINT_PROFILE } = require('../../../lib/competitors/mytruckpoint/profile');
const golden = require('./fixtures/shopify-brand-lists.golden.json');

test('the Niagara Jeeps brand list is unchanged', () => {
	assert.deepStrictEqual(createBrandReader(NIAGARA_PROFILE).readBrands(vendorsPrefix), golden.niagara);
});

test('the MyTruckPoint brand list is unchanged', () => {
	assert.deepStrictEqual(createBrandReader(MYTRUCKPOINT_PROFILE).readBrands(vendorsPrefix), golden.mytruckpoint);
});
