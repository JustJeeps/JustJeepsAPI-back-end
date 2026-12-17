const test = require('node:test');
const assert = require('node:assert');

const {
	sitemapPaths, handlesFromSitemap, tierOfHandle, nameCandidates, vendorHistogram, measureVendorSample,
	classify, decideAll, learnSkuPrefix, proposalLines, slimProducts,
} = require('../../../../lib/competitors/offroad/discovery');

const INDEX = `<?xml version="1.0"?><sitemapindex>
<sitemap><loc>https://off-road.ca/sitemap_products_1.xml?from=1&amp;to=2</loc></sitemap>
<sitemap><loc>https://off-road.ca/sitemap_collections_1.xml?from=3&amp;to=4</loc></sitemap>
<sitemap><loc>https://off-road.ca/sitemap_collections_2.xml?from=5&amp;to=6</loc></sitemap>
<sitemap><loc>https://evil.example/sitemap_collections_9.xml</loc></sitemap>
</sitemapindex>`;

test('sitemapPaths keeps only the store own sitemaps of one kind, as paths with their query', () => {
	assert.deepStrictEqual(sitemapPaths(INDEX, 'collections', 'https://off-road.ca'), [
		'/sitemap_collections_1.xml?from=3&to=4',
		'/sitemap_collections_2.xml?from=5&to=6',
	]);
	assert.deepStrictEqual(sitemapPaths('', 'collections', 'https://off-road.ca'), []);
});

test('handlesFromSitemap reads collection handles, lower case, once each', () => {
	const xml = '<urlset><url><loc>https://off-road.ca/collections/Rough-Country</loc></url><url><loc>https://off-road.ca/collections/arb</loc></url>'
		+ '<url><loc>https://off-road.ca/collections/arb</loc></url><url><loc>https://off-road.ca/products/x</loc></url>'
		+ '<url><loc>https://off-road.ca/collections/caf%C3%A9</loc></url><url><loc>https://off-road.ca/collections/bad%E0</loc></url></urlset>';
	assert.deepStrictEqual(handlesFromSitemap(xml), ['rough-country', 'arb', 'café', 'bad%e0']);
});

test('tierOfHandle: exact for the same name, loose when our name opens the handle, never for categories', () => {
	assert.strictEqual(tierOfHandle('Rough Country', 'rough-country'), 'exact');
	assert.strictEqual(tierOfHandle('ARB', 'arb'), 'exact');
	assert.strictEqual(tierOfHandle('Rough Country', 'rough-country-lift-kits'), 'loose');
	assert.strictEqual(tierOfHandle('Rough Country', '1-inch-leveling-kit'), null);
	assert.strictEqual(tierOfHandle('ARB', 'arbor-day'), null, 'whole words only');
	assert.strictEqual(tierOfHandle('Suspension', 'suspension'), null, 'a generic name is a category');
	assert.strictEqual(tierOfHandle('Skyjacker Suspension', 'skyjacker'), 'loose', 'a short handle opens our name');
	assert.strictEqual(tierOfHandle('OMIX-ADA', 'omix'), 'loose');
	assert.strictEqual(tierOfHandle('WeatherTech (MAP)', 'weathertech'), 'loose');
	assert.strictEqual(tierOfHandle('Fox Racing', 'fox'), 'loose', 'our name without its generic words');
	assert.strictEqual(tierOfHandle('K&N', 'k-n'), 'exact', 'and never tells brands apart');
	assert.strictEqual(tierOfHandle('S&B Filters', 's-b-filters'), 'exact');
	assert.strictEqual(tierOfHandle('Rough Country', 'rough'), 'loose');
	assert.strictEqual(tierOfHandle('Pro Comp', 'pro'), null, 'a short handle under 4 letters needs the generic-word rule');
	assert.strictEqual(tierOfHandle('Warn Industries', 'performance'), null, 'a generic handle never matches');
});

test('nameCandidates pairs our brands with handles once; loose names only without an exact one, at most 3', () => {
	const rows = [
		{ jj_prefix: 'ROU', brand_name: 'Rough Country' }, { jj_prefix: 'ROU', brand_name: 'Rough Country' },
		{ jj_prefix: 'ARB', brand_name: 'ARB' }, { jj_prefix: 'ZON', brand_name: 'Zone Offroad' }, { jj_prefix: 'XXX' },
	];
	const handles = ['rough-country-lift-kits', 'rough-country', 'arb', 'tires', 'zone-offroad-a', 'zone-offroad-b', 'zone-offroad-c', 'zone-offroad-d'];
	const out = nameCandidates(handles, rows);
	assert.deepStrictEqual(out.map((c) => [c.jjPrefix, c.handle, c.tier]), [
		['ROU', 'rough-country', 'exact'], ['ARB', 'arb', 'exact'],
		['ZON', 'zone-offroad-a', 'loose'], ['ZON', 'zone-offroad-b', 'loose'], ['ZON', 'zone-offroad-c', 'loose'],
	]);
});

const product = (sku, vendor, price = '10.00', available = true, extra = {}) => ({ handle: `h-${sku}`, vendor, variants: [{ sku, price, available }], ...extra });

test('vendorHistogram counts listings per vendor text without case, summed across pages', () => {
	const first = vendorHistogram([product('1', 'ARB'), product('2', 'arb'), product('3', 'Rough Country')]);
	const both = vendorHistogram([product('4', 'ARB')], first);
	assert.deepStrictEqual(both, { ARB: 3, 'ROUGH COUNTRY': 1 });
	assert.deepStrictEqual(first, { ARB: 2, 'ROUGH COUNTRY': 1 }, 'never mutates the previous histogram');
});

test('measureVendorSample measures vendor share, twins, availability and price outliers', () => {
	const m = measureVendorSample([
		product('111900', 'Rough Country', '2117.95'), product('111900', 'Rough Country', '2000.00', false),
		product('51139', 'Rough Country', '0.50'), product('ZONF1104', 'Zone Offroad', '25000'),
	], { maxPrice: 20000 });
	assert.strictEqual(m.products, 4);
	assert.strictEqual(m.vendor, 'ROUGH COUNTRY');
	assert.strictEqual(m.vendorShare, 0.75);
	assert.strictEqual(m.twins, 1);
	assert.strictEqual(m.availableShare, 0.75);
	assert.deepStrictEqual(m.priceOutliers, ['51139', 'ZONF1104']);
	assert.deepStrictEqual(m.samples, ['111900', '51139', 'ZONF1104']);
});

const candidate = (over = {}) => ({ jjPrefix: 'ROU', brandName: 'Rough Country', handle: 'rough-country', tier: 'exact', ...over });
const measure = (over = {}) => ({ products: 250, vendor: 'ROUGH COUNTRY', vendorShare: 0.98, ...over });

test('classify: auto only for an exact name whose listings carry our brand as vendor', () => {
	assert.strictEqual(classify(candidate(), measure()).status, 'auto');
	assert.strictEqual(classify(candidate({ tier: 'loose' }), measure()).status, 'review');
	assert.strictEqual(classify(candidate(), measure({ vendorShare: 0.8 })).status, 'review');
	assert.strictEqual(classify(candidate(), measure({ vendor: 'SUPERLIFT' })).status, 'review');
	assert.strictEqual(classify(candidate(), measure({ vendorShare: 0.4 })).status, 'rejected');
	assert.strictEqual(classify(candidate(), measure({ products: 0 })).status, 'rejected');
});

test('decideAll sends two auto collections for one brand, or one handle for two brands, to review', () => {
	const decisions = decideAll(
		[candidate(), candidate({ handle: 'rough-country-2' }), candidate({ jjPrefix: 'ARB', brandName: 'ARB', handle: 'arb' }), candidate({ jjPrefix: 'ARX', brandName: 'ARB', handle: 'arb' })],
		{ 'rough-country': measure(), 'rough-country-2': measure(), arb: measure({ vendor: 'ARB' }) },
	);
	assert.deepStrictEqual(decisions.map((d) => d.status), ['review', 'review', 'review', 'review']);
	assert.match(decisions[0].reason, /two collections/);
	assert.match(decisions[2].reason, /also proposed for ARX/);
});

const ours = (prefix, parts) => parts.map((p) => ({ sku: `${prefix}-${p}`, searchable_sku: p, status: 1, jj_prefix: prefix }));

test('learnSkuPrefix finds the 3 letters ARB glues to the part number, measured against our catalog', () => {
	const out = learnSkuPrefix(['ARBBP5160034R', 'ARB3500010', 'ARB4146LX', 'ARBNOPE'], ours('ARB', ['BP5160034R', '3500010', '4146LX']));
	assert.deepStrictEqual(out.prefixes, ['ARB']);
	assert.strictEqual(out.rawMatched, 0);
	assert.strictEqual(out.matchedWithPrefixes, 3);
	assert.strictEqual(out.total, 4);
});

test('learnSkuPrefix proposes nothing for bare part numbers (Rough Country)', () => {
	const out = learnSkuPrefix(['111900', '51139', '50013'], ours('ROU', ['111900', '51139', '50013']));
	assert.deepStrictEqual(out.prefixes, []);
	assert.strictEqual(out.rawMatched, 3);
});

test('learnSkuPrefix accepts the brand scheme even when we sell few of its parts (Skyjacker)', () => {
	const theirs = ['SKY9070', 'SKYB8511', ...Array.from({ length: 18 }, (_, i) => `SKYX${i}`)];
	const out = learnSkuPrefix(theirs, ours('SKY', ['9070', 'B8511']));
	assert.deepStrictEqual(out.prefixes, ['SKY'], '2 matches of 20, but every SKU carries SKY');
	assert.strictEqual(out.matchedWithPrefixes, 2);
});

test('learnSkuPrefix drops a shorter text inside an accepted prefix (SK inside SKY)', () => {
	const theirs = ['SKY9070', 'SKYB8511', 'SKYYJ1', 'SKYYJ2', 'SKYZZ'];
	// SKY + 9070 and SKY + B8511 are the scheme; SK + YYJ1 matches only by chance.
	const out = learnSkuPrefix(theirs, ours('SKY', ['9070', 'B8511', 'YYJ1', 'YYJ2']));
	assert.deepStrictEqual(out.prefixes, ['SKY']);
});

test('learnSkuPrefix takes the longest prefix and only letter-led text', () => {
	assert.deepStrictEqual(learnSkuPrefix(['RC1234', 'RC5678'], ours('RC', ['1234', 'C1234', '5678', 'C5678'])).prefixes, ['RC'], 'RC + 1234, never R + C1234');
	assert.deepStrictEqual(learnSkuPrefix(['W/100', 'W/200'], ours('XYZ', ['100', '200'])).prefixes, [], 'no punctuation');
	assert.deepStrictEqual(learnSkuPrefix(['1A100', '1A200'], ours('XYZ', ['100', '200'])).prefixes, [], 'starts with a letter');
});

test('learnSkuPrefix never proposes text that varies, digits only, or a prefix that helps by accident once', () => {
	assert.deepStrictEqual(learnSkuPrefix(['AB100', 'CD200', 'EF300'], ours('XYZ', ['100', '200', '300'])).prefixes, [], 'varying text, one match each');
	assert.deepStrictEqual(learnSkuPrefix(['1100', '1200', '1300'], ours('XYZ', ['100', '200', '300'])).prefixes, [], 'digits only');
	assert.deepStrictEqual(learnSkuPrefix(['ZONF1104', 'ZONX1', 'ZONX2', 'ZONX3'], ours('ZON', ['F1104'])).prefixes, [], 'one match out of four is not a scheme');
	assert.deepStrictEqual(learnSkuPrefix(['ZONF1104', 'ZONC2001', 'ZONX3'], ours('ZON', ['F1104', 'C2001'])).prefixes, ['ZON']);
});

test('proposalLines writes the vendors_prefix fields of the auto brands only', () => {
	const lines = proposalLines([
		{ ...candidate(), status: 'auto', prefixes: [] },
		{ ...candidate({ jjPrefix: 'ARB', handle: 'arb' }), status: 'auto', prefixes: ['ARB'] },
		{ ...candidate({ jjPrefix: 'ZON', handle: 'zone' }), status: 'review', prefixes: [] },
	]);
	assert.deepStrictEqual(lines, [
		'ROU: offroad_code: "rough-country", offroad_sku_prefixes: []',
		'ARB: offroad_code: "arb", offroad_sku_prefixes: ["ARB"]',
	]);
});

test('slimProducts keeps only what discovery and the preview need', () => {
	assert.deepStrictEqual(slimProducts([{ id: 1, handle: 'a', vendor: 'ARB', body_html: '<p>long</p>', variants: [{ sku: 'ARB1', price: '5', available: true, grams: 3 }] }]),
		[{ handle: 'a', vendor: 'ARB', variants: [{ sku: 'ARB1', price: '5', available: true }] }]);
});
