// The off-road.ca discovery and match preview end to end (REQ-161, DD-024):
// the real scripts over a fake store and a fake catalog, in a temporary
// folder. No network, no database, no waiting (timers run at once).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = 'https://off-road.ca';
const product = (handle, vendor, sku) => ({ id: handle, handle, vendor, body_html: '<p>x</p>', variants: [{ id: 1, sku, price: '100.00', available: true }] });
const PAGES = {
	'/sitemap.xml': `<sitemapindex><sitemap><loc>${BASE}/sitemap_collections_1.xml?from=1&amp;to=9</loc></sitemap><sitemap><loc>${BASE}/sitemap_products_1.xml?from=1&amp;to=9</loc></sitemap></sitemapindex>`,
	'/sitemap_collections_1.xml': `<urlset><url><loc>${BASE}/collections/arb</loc></url><url><loc>${BASE}/collections/rough-country</loc></url><url><loc>${BASE}/collections/1-inch-leveling-kit</loc></url></urlset>`,
	'/collections.json': { collections: [{ handle: 'arb' }] },
	'/collections/all/products.json': { products: [product('a', 'ARB', 'ARBBP5160034R'), product('b', 'Rough Country', '111900'), product('c', 'Zone Offroad', 'ZONF1104')] },
	'/collections/arb/products.json': { products: [product('a', 'ARB', 'ARBBP5160034R'), product('d', 'ARB', 'ARB3500010'), product('e', 'ARB', 'ARB4146LX')] },
	'/collections/rough-country/products.json': { products: [product('b', 'Rough Country', '111900'), product('f', 'Rough Country', '51139')] },
	'/collections/vendors': '<html><a href="/products/a">a</a></html>',
};

test('discovery reads the fake store politely and the preview learns ARB, with nothing outside the temp folder', async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offroad-discovery-'));
	const saved = { fetch: global.fetch, setTimeout: global.setTimeout, email: process.env.SCRAPER_CONTACT_EMAIL, dir: process.env.OFFROAD_DISCOVERY_DIR, log: console.log };
	t.after(() => {
		global.fetch = saved.fetch;
		global.setTimeout = saved.setTimeout;
		console.log = saved.log;
		if (saved.email === undefined) delete process.env.SCRAPER_CONTACT_EMAIL; else process.env.SCRAPER_CONTACT_EMAIL = saved.email;
		if (saved.dir === undefined) delete process.env.OFFROAD_DISCOVERY_DIR; else process.env.OFFROAD_DISCOVERY_DIR = saved.dir;
		fs.rmSync(dir, { recursive: true, force: true });
	});
	const requests = [];
	global.fetch = async (url, init) => {
		const { pathname } = new URL(url);
		requests.push({ url, agent: init.headers['user-agent'] });
		const body = PAGES[pathname] ?? { products: [] };
		const isText = typeof body === 'string';
		return { status: 200, headers: new Headers({ 'content-type': isText ? 'text/html' : 'application/json' }), text: async () => (isText ? body : JSON.stringify(body)) };
	};
	global.setTimeout = (fn) => { fn(); return 0; };
	console.log = () => {};
	process.env.SCRAPER_CONTACT_EMAIL = 'ops@example.com';
	process.env.OFFROAD_DISCOVERY_DIR = dir;
	const discoveryPath = require.resolve('../../scripts/offroad-brand-discovery');
	delete require.cache[discoveryPath];
	const discovery = require(discoveryPath);

	await discovery.main();
	const out = JSON.parse(fs.readFileSync(path.join(dir, 'discovery.json'), 'utf8'));
	const status = Object.fromEntries(out.decisions.map((d) => [d.handle, d.status]));
	assert.strictEqual(status.arb, 'auto');
	assert.strictEqual(status['rough-country'], 'auto');
	assert.strictEqual(out.handles, 3);
	assert.deepStrictEqual(out.vendorProbe, { vendor: 'ARB', status: 200, productLinks: 1 });
	assert.ok(requests.every((r) => r.url.startsWith(`${BASE}/`) && r.agent === 'JustJeepsPriceMonitor/1.0 (+ops@example.com)'));
	assert.ok(!requests.some((r) => r.url.includes('sitemap_products')), 'product sitemaps are never read');
	assert.match(fs.readFileSync(path.join(dir, 'vendors.csv'), 'utf8'), /ROUGH COUNTRY/);

	const before = requests.length;
	await discovery.main();
	assert.strictEqual(requests.length, before, 'a rerun is served from the cache');

	const catalog = path.join(dir, 'products.json');
	fs.writeFileSync(catalog, JSON.stringify([
		{ sku: 'ARB-BP5160034R', searchable_sku: 'BP5160034R', status: 1, jj_prefix: 'ARB' },
		{ sku: 'ARB-3500010', searchable_sku: '3500010', status: 1, jj_prefix: 'ARB' },
		{ sku: 'RC-111900', searchable_sku: '111900', status: 1, jj_prefix: 'RC' },
		{ sku: 'RC-51139', searchable_sku: '51139', status: 1, jj_prefix: 'RC' },
		{ sku: 'XYZ-51139', searchable_sku: '51139', status: 1, jj_prefix: 'XYZ' },
	]));
	require('../../scripts/offroad-match-preview').main(['node', 'x', '--discovery', dir, '--catalog', catalog]);
	const proposal = fs.readFileSync(path.join(dir, 'proposal-with-prefixes.txt'), 'utf8');
	assert.match(proposal, /^ARB: offroad_code: "arb", offroad_sku_prefixes: \["ARB"\]$/m);
	assert.match(proposal, /^RC: offroad_code: "rough-country", offroad_sku_prefixes: \[\]$/m);
	assert.match(fs.readFileSync(path.join(dir, 'shared-bare-skus.csv'), 'utf8'), /51139.*XYZ/);
});
