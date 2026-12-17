const test = require('node:test');
const assert = require('node:assert');

const { defineStoreProfile } = require('../../../../lib/competitors/shopify/profile');
const { createCollector } = require('../../../../lib/competitors/shopify/collect');

const profile = defineStoreProfile({
	key: 'shopx', errorPrefix: 'SHOPX', shortName: 'Shop X', competitor: { name: 'Shop X', website: 'https://shopx.test/' },
	mapping: { handleField: 'shopx_code', prefixesField: 'shopx_sku_prefixes' }, purity: 'sku-code',
});
const thresholds = { minItems: 1, minMatched: 1, maxFailedRequestRatio: 0.5, maxBrandsFailedRatio: 0.5, maxInvalidRatio: 0.5, matchDropRatio: 0.8 };
const config = {
	baseUrl: 'https://shopx.test', userAgent: 'ua', timeoutMs: 1000, pageSize: 250, maxPrice: 20000,
	requestDelayMs: 0, jitterMs: 0, maxAttempts: 1, backoffMs: 0, retryAfterCapMs: 0, challengeRetryDelayMs: 0,
	consecutiveFailureLimit: 5, maxRequests: 100, maxRunMinutes: 60, maxPagesPerBrand: 10, thresholds,
};
const product = (id, sku, vendor, extra = {}) => ({ id, handle: `h-${id}`, vendor, variants: [{ id: id * 10, sku, price: '10.00', available: true, ...extra }] });
const json = (body) => ({ status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(body) });

function site(routes) {
	const calls = [];
	const fetch = async (url) => {
		calls.push(url);
		const { pathname, searchParams } = new URL(url);
		return json(routes[`${pathname}?page=${searchParams.get('page')}`] || (pathname === '/collections.json' ? { collections: [] } : { products: [] }));
	};
	return { fetch, calls };
}

const collect = createCollector(profile);
const quiet = { info() {}, warn() {}, error() {} };

test('a sku-code store keeps a brand whose vendor text varies and counts SKUs without a code', async () => {
	const lines = [];
	const { fetch } = site({
		'/collections.json?page=1': { collections: [{ handle: 'warn', products_count: 4 }] },
		'/collections/warn/products.json?page=1': { products: [
			product(1, 'BCSQ_100970', 'WARN IND.'), product(2, 'BCSQ_100969', 'Warn'), product(3, 'BCSQ_101255', 'Warn'), product(4, 'warn-9', 'Warn'),
		] },
	});
	const { payload } = await collect({ fetch, config, brands: [{ jjPrefix: 'WAR', handle: 'warn', skuPrefixes: ['BCSQ_'] }], logger: { ...quiet, info: (m) => lines.push(m) }, sleep: async () => {}, random: () => 0 });
	assert.deepStrictEqual(payload.items.map((i) => i.competitorSku), ['BCSQ_100970', 'BCSQ_100969', 'BCSQ_101255']);
	assert.strictEqual(payload.source, 'shopx');
	assert.strictEqual(payload.brandStats[0].uncoded, 1);
	assert.strictEqual(payload.collection.uncodedCount, 1);
	assert.match(lines.find((l) => l.includes('brand WAR')), /^\[shopx\] brand WAR \(warn\): ok .* foreign=0 uncoded=1$/);
});

test('a handle with an underscore is crawled as is and the store never sorts', async () => {
	const { fetch, calls } = site({
		'/collections.json?page=1': { collections: [{ handle: 'afe_power', products_count: 1 }] },
		'/collections/afe_power/products.json?page=1': { products: [product(1, 'BKJC_50-1', 'aFe')] },
	});
	const { payload } = await collect({ fetch, config, brands: [{ jjPrefix: 'AFE', handle: 'afe_power', skuPrefixes: ['BKJC_'] }], logger: quiet, sleep: async () => {}, random: () => 0 });
	assert.strictEqual(payload.items.length, 1);
	assert.ok(calls.some((u) => u.startsWith('https://shopx.test/collections/afe_power/products.json?limit=250&page=1')));
	assert.ok(calls.every((u) => !u.includes('sort_by') && !u.includes('+')));
});

const vendorProfile = defineStoreProfile({
	key: 'shopy', errorPrefix: 'SHOPY', shortName: 'Shop Y', competitor: { name: 'Shop Y', website: 'https://shopy.test/' },
	mapping: { handleField: 'shopy_code', prefixesField: 'shopy_sku_prefixes' }, purity: 'vendor',
});
const collectY = createCollector(vendorProfile);
const assign = (vendor) => ({ YUKON: 'YUK', 'ROCK JOCK': 'RKJ' }[String(vendor).toUpperCase()] || null);

test('mixed collections give each product to our brand by its vendor and count the rest', async () => {
	const lines = [];
	const { fetch } = site({
		'/collections/jeep-wrangler/products.json?page=1': { products: [product(1, 'YUK1', 'Yukon'), product(2, 'RKJ9', 'Rock Jock'), product(3, 'X1', 'Nobody')] },
		'/collections/jeep-cj7/products.json?page=1': { products: [product(1, 'YUK1', 'Yukon'), product(4, 'YUK4', 'YUKON')] },
	});
	const { payload } = await collectY({ fetch, config, brands: [], logger: { ...quiet, info: (m) => lines.push(m) }, sleep: async () => {}, random: () => 0, mixed: { collections: ['jeep-wrangler', 'jeep-cj7'], assign } });
	assert.deepStrictEqual(payload.items.map((i) => `${i.jjPrefix} ${i.competitorSku} ${i.handle}`), ['YUK YUK1 jeep-wrangler', 'RKJ RKJ9 jeep-wrangler', 'YUK YUK4 jeep-cj7']);
	assert.deepStrictEqual(payload.mixedStats.map((m) => [m.handle, m.status, m.products, m.items, m.unassigned]), [['jeep-wrangler', 'ok', 3, 2, 1], ['jeep-cj7', 'ok', 1, 1, 0]]);
	assert.deepStrictEqual(payload.mixedStats[0].unassignedVendors, { Nobody: 1 });
	assert.strictEqual(payload.collection.mixedPlanned, 2);
	assert.strictEqual(payload.collection.mixedFailed, 0);
	assert.strictEqual(payload.collection.unassignedCount, 1);
	assert.strictEqual(payload.collection.duplicateCount, 0, 'a product seen in two collections is read once');
	assert.ok(lines.some((l) => l === '[shopy] mixed jeep-wrangler: ok pages=1 products=3 items=2 unassigned=1'));
});

test('a mixed collection that fails gives up its products to a later one and is counted', async () => {
	const fetch = async (url) => {
		const { pathname } = new URL(url);
		if (pathname === '/collections/dead/products.json') return { status: 404, headers: new Headers({ 'content-type': 'text/html' }), text: async () => 'nope' };
		if (pathname === '/collections/alive/products.json') return json({ products: [product(1, 'YUK1', 'Yukon')] });
		return json(pathname === '/collections.json' ? { collections: [] } : { products: [] });
	};
	const { payload } = await collectY({ fetch, config, brands: [], logger: quiet, sleep: async () => {}, random: () => 0, mixed: { collections: ['dead', 'alive'], assign } });
	assert.deepStrictEqual(payload.mixedStats.map((m) => m.status), ['missing-handle', 'ok']);
	assert.strictEqual(payload.collection.mixedFailed, 1);
	assert.deepStrictEqual(payload.items.map((i) => i.competitorSku), ['YUK1']);
});

test('too many failed mixed collections stop the collect', async () => {
	const fetch = async (url) => (new URL(url).pathname.endsWith('/products.json')
		? { status: 404, headers: new Headers({ 'content-type': 'text/html' }), text: async () => 'nope' }
		: json({ collections: [] }));
	await assert.rejects(
		collectY({ fetch, config, brands: [], logger: quiet, sleep: async () => {}, random: () => 0, mixed: { collections: ['a', 'b'], assign } }),
		/2 of 2 mixed collections failed/,
	);
});

test('a sample naming brands skips the mixed collections; a store without them keeps its payload keys', async () => {
	const { fetch, calls } = site({
		'/collections.json?page=1': { collections: [{ handle: 'yuk', products_count: 1 }] },
		'/collections/yuk/products.json?page=1': { products: [product(1, 'YUK1', 'Yukon')] },
	});
	const sampled = await collectY({ fetch, config, brands: [{ jjPrefix: 'YUK', handle: 'yuk', skuPrefixes: [] }], logger: quiet, sleep: async () => {}, random: () => 0, sample: { brands: ['YUK'], maxPages: null }, mixed: { collections: ['jeep-wrangler'], assign } });
	assert.deepStrictEqual(sampled.payload.mixedStats, []);
	assert.ok(calls.every((u) => !u.includes('jeep-wrangler')));
	const plain = await collectY({ fetch, config, brands: [{ jjPrefix: 'YUK', handle: 'yuk', skuPrefixes: [] }], logger: quiet, sleep: async () => {}, random: () => 0 });
	assert.ok(!('mixedStats' in plain.payload));
	assert.ok(!('mixedPlanned' in plain.payload.collection));
});
