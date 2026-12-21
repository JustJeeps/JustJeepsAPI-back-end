// Big Country Customs search parsing (REQ-239, DD-028) on the real pages
// (trimmed, 2026-12-21). Pure.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { parseSearchPage, classifyPrice, cleanSku } = require('../../../../lib/competitors/bcc/parse');

const page = (n) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'fixtures', 'bcc', `search-page-${n}.html`), 'utf8');

test('the first page has 24 cards and the total of 39 results, the second the other 15', () => {
	const one = parseSearchPage(page(1));
	const two = parseSearchPage(page(2));
	assert.strictEqual(one.cards.length, 24);
	assert.strictEqual(two.cards.length, 15);
	assert.strictEqual(one.total, 39);
	assert.strictEqual(two.total, 39);
});

test('a card gives the link, the decoded title, the SKU, the price text and the brand', () => {
	const [first] = parseSearchPage(page(1)).cards;
	assert.deepStrictEqual(first, {
		href: '/product/2021-bronco-non-sasquatch-2-5-spacer-kit-metalcloak/',
		title: '2021+ Bronco (non-sasquatch) 2.5" Spacer Kit-MetalCloak',
		rawSku: 'B0320', sku: 'B0320', priceText: '$408.99', brandName: 'Metal Cloak',
	});
	assert.ok(parseSearchPage(page(1)).cards.concat(parseSearchPage(page(2)).cards).every((c) => c.brandName === 'Metal Cloak'));
});

test('a stray * is dropped from the SKU, before or after the part number', () => {
	assert.strictEqual(cleanSku('*A1255'), 'A1255');
	assert.strictEqual(cleanSku('A1645*'), 'A1645');
	assert.strictEqual(cleanSku(' 7141* '), '7141');
	assert.strictEqual(cleanSku('r60265'), 'R60265');
});

test('a plain price is a number, a "to" price is a range, anything else is none', () => {
	assert.deepStrictEqual(classifyPrice('$408.99'), { kind: 'single', price: 408.99 });
	assert.deepStrictEqual(classifyPrice('$1,843.99'), { kind: 'single', price: 1843.99 });
	assert.deepStrictEqual(classifyPrice('$5142.99 to $8653.99'), { kind: 'range', price: null });
	assert.deepStrictEqual(classifyPrice(''), { kind: 'none', price: null });
	assert.deepStrictEqual(classifyPrice('Call for price'), { kind: 'none', price: null });
});

test('a page with no cards and no count parses to nothing', () => {
	assert.deepStrictEqual(parseSearchPage('<html><body>No products found</body></html>'), { cards: [], total: null });
});
