const test = require('node:test');
const assert = require('node:assert');

const {
	normalizeKeystoneCode,
	getEquivalentKeystoneCodes,
	buildKeystoneCodeIndex,
	matchSku,
} = require('../../../lib/ingest/keystoneMatch');
const vendorsPrefix = require('../../../prisma/seeds/hard-code_data/vendors_prefix');

test('every keystone_code prefix is uppercase, like the Keystone FTP VCPNs', () => {
	const lowercase = vendorsPrefix
		.filter((v) => v.keystone_code && v.keystone_code !== v.keystone_code.toUpperCase())
		.map((v) => `${v.jj_prefix}: ${v.keystone_code}`);
	assert.deepStrictEqual(lowercase, []);
});

test('normalizeKeystoneCode trims and uppercases', () => {
	assert.strictEqual(normalizeKeystoneCode(' i24EVO1103 '), 'I24EVO1103');
	assert.strictEqual(normalizeKeystoneCode(null), '');
});

test('matches an uppercase FTP VCPN to a product stored with a lowercase prefix', () => {
	const index = buildKeystoneCodeIndex([{ sku: 'INJ-EVO1103', keystone_code: 'i24EVO1103' }]);
	assert.strictEqual(matchSku(index.codeToSku, 'I24EVO1103', 'I24', 'EVO1103'), 'INJ-EVO1103');
});

test('falls back to VendorCode + ManufacturerPartNo, case-insensitively', () => {
	const index = buildKeystoneCodeIndex([{ sku: 'ICO-21020', keystone_code: 'i4321020' }]);
	assert.strictEqual(matchSku(index.codeToSku, 'X', 'I43', '21020'), 'ICO-21020');
});

test('returns null when nothing matches', () => {
	const index = buildKeystoneCodeIndex([{ sku: 'INJ-EVO1103', keystone_code: 'I24EVO1103' }]);
	assert.strictEqual(matchSku(index.codeToSku, 'I24NOPE', 'I24', 'NOPE'), null);
});

test('keeps the Revolution Gear RGAEV / RGAREV equivalence', () => {
	assert.deepStrictEqual(getEquivalentKeystoneCodes('rgaev123'), ['RGAEV123', 'RGAREV123']);
	assert.deepStrictEqual(getEquivalentKeystoneCodes('RGAREV123'), ['RGAREV123', 'RGAEV123']);
	const index = buildKeystoneCodeIndex([{ sku: 'RGA-REV123', keystone_code: 'RGAREV123' }]);
	assert.strictEqual(matchSku(index.codeToSku, 'RGAEV123', '', ''), 'RGA-REV123');
});

test('on a collision prefers the SKU that does not end with a dash', () => {
	const index = buildKeystoneCodeIndex([
		{ sku: 'INJ-EVO1103-', keystone_code: 'I24EVO1103' },
		{ sku: 'INJ-EVO1103', keystone_code: 'i24evo1103' },
	]);
	assert.strictEqual(index.codeToSku.get('I24EVO1103'), 'INJ-EVO1103');
	assert.strictEqual(index.collisionsResolved, 1);
});
