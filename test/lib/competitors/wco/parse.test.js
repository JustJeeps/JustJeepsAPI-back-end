// West Coast Off Roaders parsing (REQ-239, DD-029) on the real vendor pages and
// handles (trimmed, 2026-12-21). Pure.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { parseVendorPage, mpnFromHandle } = require('../../../../lib/competitors/wco/parse');

const page = (n) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'fixtures', 'wco', `vendor-page-${n}.html`), 'utf8');

test('the vendor pages list 40, 40 and 28 handles, the fourth none', () => {
	assert.deepStrictEqual([1, 2, 3, 4].map((n) => parseVendorPage(page(n)).length), [40, 40, 28, 0]);
});

test('a handle keeps the percent encoding the store prints, so it can be requested as is', () => {
	const handles = parseVendorPage(page(1)).concat(parseVendorPage(page(2)), parseVendorPage(page(3)));
	assert.ok(handles.some((h) => h.includes('%E2%84%A2')));
	assert.strictEqual(new Set(handles).size, handles.length, 'no handle twice');
});

test('the part number is the end of the handle, upper case', () => {
	const cases = {
		'metalcloack-chromoly-dog-legged-tie-rod-jl-wrangler-jt-gladiator-7622': '7622',
		'metalcloack-jeep-jl-wrangler-2-5-rocklander%C2%AE-overland-suspension-lift-kit-a2825': 'A2825',
		'metalcloak-jl-wrangler-jt-gladiator-rear-pair-powder-coated-black-6500-al': '6500-AL',
		'metalcloak-overland-tube-fenders-front-pair-powder-coated-black-6200-al-bpc': '6200-AL-BPC',
		'metalcloack-jl-wrangler-true-dual-rate%E2%84%A2-coils-4-door-3-5-2-door-4-5-rear-pair-7608': '7608',
		'metalcloak-jt-gladiator-sway-bar-link-kit-12-25-7271': '7271',
		'metalclaok-4-door-pro-rack-bushman-edition-jk-wrangler': '',
		'metalcloack-jeep-jt-gladiator-2-5-true-dual-rate-lift-kita3130': '',
	};
	for (const [handle, mpn] of Object.entries(cases)) assert.strictEqual(mpnFromHandle(handle), mpn, handle);
});

test('a number inside the handle that is not at the end is not a part number', () => {
	assert.strictEqual(mpnFromHandle('metalcloak-jk-3-5-4-link-system'), '');
	assert.strictEqual(mpnFromHandle('metalcloak-12-25'), '');
});
