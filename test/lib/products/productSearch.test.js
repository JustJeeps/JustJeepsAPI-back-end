const test = require('node:test');
const assert = require('node:assert');

const { buildProductSearchWhere, crownOeCandidates } = require('../../../lib/products/productSearch');
const { buildCrownVariants } = require('../../../lib/productReplacements/omixOeImport');

const BASE_FIELDS = (term) => [
	{ sku: term },
	{ name: term },
	{ brand_name: term },
	{ searchable_sku: term },
	{ vendorProducts: { some: { vendor_sku: term } } },
];
const oe = (value) => ({ replace_oe: { equals: value, mode: 'insensitive' } });

test('no search term means no filter', () => {
	assert.deepStrictEqual(buildProductSearchWhere(''), {});
	assert.deepStrictEqual(buildProductSearchWhere('   '), {});
	assert.deepStrictEqual(buildProductSearchWhere(undefined), {});
});

test('searches the product fields and every vendor SKU', () => {
	// A purchaser often has only the vendor's code (JRP's "BIL33-292984" for
	// our "BIL-33-292984"); before 2026-11-02 that found nothing at all.
	const where = buildProductSearchWhere(' BIL33-292984 ');
	const term = { contains: 'BIL33-292984', mode: 'insensitive' };

	assert.deepStrictEqual(where, {
		OR: [...BASE_FIELDS(term), oe('BIL33-292984')],
	});
});

test('a Crown number also finds the Omix part that replaces it (REQ-165)', () => {
	// OA-18676.37 carries replace_oe = 83502829; David types the Crown number.
	const term = { contains: 'CRO-J83502829', mode: 'insensitive' };
	assert.deepStrictEqual(buildProductSearchWhere('CRO-J83502829'), {
		OR: [...BASE_FIELDS(term), oe('J83502829'), oe('83502829')],
	});
});

test('crownOeCandidates strips the CRO- prefix and the J, J0, J00 forms', () => {
	assert.deepStrictEqual(crownOeCandidates('83502829'), ['83502829']);
	assert.deepStrictEqual(crownOeCandidates('CRO-83502829'), ['83502829']);
	assert.deepStrictEqual(crownOeCandidates('  cro-83502829 '), ['83502829']);
	assert.deepStrictEqual(crownOeCandidates('CRO-J83502829'), ['J83502829', '83502829']);
	assert.deepStrictEqual(crownOeCandidates('CRO-J0120376'), ['J0120376', '0120376', '120376']);
	assert.deepStrictEqual(crownOeCandidates('cro-j00512345'), ['j00512345', '00512345', '0512345', '512345']);
	assert.deepStrictEqual(crownOeCandidates('04666024AD'), ['04666024AD']);
});

test('crownOeCandidates drops short, zero-only and wildcard values', () => {
	// 12 products in prod carry replace_oe = "0": junk that must never match.
	assert.deepStrictEqual(crownOeCandidates('CRO-J00123'), ['J00123', '00123', '0123']);
	for (const value of ['0', '000', '0000', 'CRO-', 'J', '', undefined, null, '50%', 'A_B1234', 'AB\\1234']) {
		assert.deepStrictEqual(crownOeCandidates(value), [], `expected no candidate for ${JSON.stringify(value)}`);
	}
});

test('every Crown variant of a base leads back to that base', () => {
	// Keeps this list in step with buildCrownVariants (omixOeImport.js) and
	// buildCroSkuVariants on the Items screen.
	for (const base of ['83502829', '52002750', 'J5465719', '04666024AD']) {
		for (const variant of buildCrownVariants(base)) {
			assert.ok(crownOeCandidates(variant).includes(base), `${variant} should yield ${base}`);
			const bare = variant.replace(/^CRO-/, '');
			assert.ok(crownOeCandidates(bare).includes(base), `${bare} should yield ${base}`);
		}
	}
});
