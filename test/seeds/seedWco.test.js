// West Coast Off Roaders run end to end on fakes (REQ-239, DD-029): the real
// page-store collector, snapshot, report, ingest and runner over a fake
// westcoastoffroaders.com (the real MetalCloak vendor pages and the JSON of all
// 108 products, trimmed, 2026-12-21) and a fake prisma. Checks what is this
// store's own: the part number taken from the handle, products priced 0.00 left
// out and counted (94 of 108), one failed product costing only its row, the
// vendor rule, and that a rate limit stops the run with nothing written.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { runSeedWco, noBrandsMessage } = require('../../prisma/seeds/seed-individual/seed-wco');
const { WCO_PROFILE } = require('../../lib/competitors/wco/profile');
const { getWcoConfig } = require('../../config/wco');
const { createBrandReader } = require('../../lib/competitors/shopify/brands');
const { createPageCollector } = require('../../lib/competitors/pageStore/collect');
const { readBrand } = require('../../lib/competitors/wco/read');
const { createSnapshot } = require('../../lib/competitors/shopify/snapshot');
const { buildReportCsv } = require('../../lib/competitors/shopify/report');
const { createShopifyIngest } = require('../../services/competitors/shopifyIngest');

const fixture = (name) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'wco', name), 'utf8');
const realProducts = JSON.parse(fixture('products.json'));
const CLOCK = new Date('2026-12-22T02:20:00.000Z');
const BASE = 'https://westcoastoffroaders.com';
const env = { SCRAPER_CONTACT_EMAIL: 'ops@example.com', INGEST_TRIGGER: 'cron', WCO_MIN_ITEMS: '1', WCO_MIN_MATCHED: '1' };
const vendorsPrefix = [
	{ jj_prefix: 'MTK', brand_name: 'MetalCloak', wco_code: 'metalcloak' },
	{ jj_prefix: 'WAR', brand_name: 'WARN', tps_code: 'warn' },
];
// Our MetalCloak catalog: three parts the store prices, a kit it lists at 0.00
// (must never get a price), and a part it does not carry.
const products = [
	{ sku: 'MTK-7043', searchable_sku: '7043', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-7684', searchable_sku: '7684', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-6500-AL', searchable_sku: '6500-AL', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-A2825', searchable_sku: 'A2825', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-0000', searchable_sku: '0000', status: 1, jj_prefix: 'MTK' },
];
const pageOf = (n) => () => fixture(`vendor-page-${n}.html`);
const html = (body) => ({ status: 200, headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }), text: async () => body });
const json = (body) => ({ status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(body) });
const handleOf = (suffix) => Object.keys(realProducts).find((h) => h.endsWith(suffix));

function route(url, overrides) {
	const rest = url.slice(BASE.length);
	const vendor = /^\/collections\/vendors\?q=metalcloak(?:&page=(\d))?$/.exec(rest);
	if (vendor) return html(pageOf(vendor[1] || 1)());
	const product = /^\/products\/(.+)\.json$/.exec(rest);
	if (product && overrides[product[1]]) return overrides[product[1]]();
	if (product && realProducts[product[1]]) return json(realProducts[product[1]]);
	return { status: 404, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => 'Not Found' };
}

function setup({ argv = [], competitor = { id: 31, name: 'West Coast Off Roaders' }, answer = null, overrides = {}, envExtra = {} } = {}) {
	const out = { logs: [], files: {}, sql: [], findFirst: [], created: [], startRun: [], lock: [], urls: [], sleeps: [], headers: [] };
	const logger = { info: (m) => out.logs.push(m), warn: (m) => out.logs.push(m), error: (m) => out.logs.push(m) };
	const config = getWcoConfig({ ...env, ...envExtra });
	const { readBrands, filterBrands } = createBrandReader(WCO_PROFILE);
	const brands = readBrands(vendorsPrefix);
	const { snapshotFileName, validateSnapshot, latestSnapshotName } = createSnapshot(WCO_PROFILE);
	const fetch = async (url, init) => {
		out.urls.push(url);
		out.headers.push(init.headers);
		return answer ? answer(url) : route(url, overrides);
	};
	let opened = 0;
	const prisma = {
		ingestRun: { findFirst: async () => null },
		product: { findMany: async (q) => products.filter((p) => q.where.jj_prefix.in.includes(p.jj_prefix)) },
		competitor: {
			findFirst: async (q) => { out.findFirst.push(q); return competitor; },
			create: async (q) => { out.created.push(q.data); return { id: 32, ...q.data }; },
		},
		$queryRawUnsafe: async (sql, ...params) => { out.sql.push({ sql, params }); return [{ stale: 0 }]; },
		$executeRawUnsafe: (sql, ...params) => { out.sql.push({ sql, params }); return 1; },
		$transaction: async (list) => list,
	};
	const sleep = async (ms) => { out.sleeps.push(ms); };
	const collector = createPageCollector(WCO_PROFILE, { readBrand });
	const deps = {
		argv, env: { ...env, ...envExtra }, logger, now: () => CLOCK, baseUrl: config.baseUrl, brands, filterBrands, snapshotFileName, buildReportCsv, snapshotDir: '/snap', latestSnapshotName,
		validateSnapshot: (p) => validateSnapshot(p, { now: () => CLOCK, maxAgeHours: 72, maxPrice: config.maxPrice, thresholds: config.thresholds }),
		readFile: (f) => out.files[f], writeFile: (f, body) => { out.files[f] = body; },
		collect: ({ brands: selected, runId, sample }) => collector({ fetch, config, brands: selected, runId, logger, sample, sleep, random: () => 0, now: () => CLOCK }),
		getPrisma: () => { opened += 1; return prisma; },
		startRun: async (feed, opts) => { out.startRun.push([feed, opts]); return { id: 81, finish: async () => {} }; },
		ingest: (input) => createShopifyIngest(WCO_PROFILE)({ ...input, brands, thresholds: config.thresholds, logger }),
		archive: async (input) => ({ archived: false, reason: 'test', input }),
		leaseMinutes: 55,
		lock: { acquire: async (feed) => { out.lock.push(feed); return true; }, release: async (feed) => { out.lock.push(`release ${feed}`); } },
	};
	return { deps, out, opened: () => opened, brands };
}

const written = (out) => JSON.parse(out.sql.find((q) => q.sql.includes('UPDATE')).params[1]);
const fileNamed = (out, part) => out.files[Object.keys(out.files).find((f) => f.includes(part))];
const collectOnly = async (options) => {
	const s = setup({ argv: ['--collect-only'], ...options });
	const result = await runSeedWco(s.deps);
	return { ...s, result, payload: fileNamed(s.out, 'wco-collect-') && JSON.parse(fileNamed(s.out, 'wco-collect-')) };
};

test('only rows mapped with wco_code are West Coast Off Roaders brands', () => {
	const { brands } = setup();
	assert.deepStrictEqual(brands, [{ jjPrefix: 'MTK', brandName: 'MetalCloak', handle: 'metalcloak', skuPrefixes: [] }]);
});

test('a full run reads the vendor pages and every product, and writes the priced matches under the West Coast Off Roaders competitor', async () => {
	const { deps, out } = setup();
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 0, result.error);
	assert.strictEqual(out.urls.length, 4 + 108, '3 vendor pages, 1 empty one, 108 products');
	assert.deepStrictEqual(out.urls.slice(0, 4), [`${BASE}/collections/vendors?q=metalcloak`, `${BASE}/collections/vendors?q=metalcloak&page=2`, `${BASE}/collections/vendors?q=metalcloak&page=3`, `${BASE}/collections/vendors?q=metalcloak&page=4`]);
	assert.deepStrictEqual(out.startRun[0], ['wco', { sourceKind: 'api', sourceRef: BASE, startedBy: 'cron' }]);
	assert.deepStrictEqual(out.lock, ['wco', 'release wco']);
	assert.ok(out.sql.every((q) => q.params[0] === 31), 'every query is scoped by the West Coast Off Roaders competitor id');
	assert.ok(out.sql.every((q) => !/DELETE/i.test(q.sql)), 'never a DELETE');
	const rows = written(out);
	assert.deepStrictEqual(rows.map((r) => r.product_sku).sort(), ['MTK-6500-AL', 'MTK-7043', 'MTK-7684']);
	const byPart = Object.fromEntries(rows.map((r) => [r.competitor_sku, r]));
	assert.strictEqual(byPart['7043'].competitor_price, 130);
	assert.strictEqual(byPart['7684'].competitor_price, 517.68);
	assert.match(byPart['7043'].product_url, new RegExp(`^${BASE}/products/.+-7043$`));
	assert.ok(out.headers.every((h) => h['user-agent'] === 'JustJeepsPriceMonitor/1.0 (+ops@example.com)'), 'always the honest User-Agent');
	assert.ok(out.sleeps.length > 100 && out.sleeps.every((ms) => ms >= 5000), 'paced at 5 s or more');
});

test('a product priced 0.00 is left out and counted, never written, and is not an invalid listing', async () => {
	const { payload } = await collectOnly();
	assert.strictEqual(payload.items.length, 14);
	assert.strictEqual(payload.collection.skippedCount, 94);
	assert.ok(payload.skipped.every((s) => s.reason === 'no-price'));
	assert.strictEqual(payload.collection.invalidCount, 0);
	assert.ok(!payload.items.some((i) => i.competitorSku === 'A2825'), 'the kit listed at 0.00 gets no price');
	assert.strictEqual(payload.brandStats[0].noPrice, 94);
});

test('the store SKU (an internal number) is never used; the part number comes from the handle', async () => {
	const { payload } = await collectOnly();
	assert.ok(payload.items.every((i) => !/^2100/.test(i.competitorSku)));
	assert.ok(payload.items.some((i) => i.competitorSku === '6200-AL-BPC'));
});

test('a product of another vendor is dropped, never written as MetalCloak', async () => {
	const handle = handleOf('-7043');
	const other = () => json({ product: { ...realProducts[handle].product, vendor: 'WARN', variants: [{ id: 1, sku: 'X', price: '1.00', compare_at_price: null }] } });
	const { payload } = await collectOnly({ overrides: { [handle]: other } });
	assert.strictEqual(payload.brandStats[0].foreign, 1);
	assert.ok(!payload.items.some((i) => i.competitorSku === '7043'));
});

test('a priced product with no part number in its handle is invalid and reported, the run goes on', async () => {
	const handle = handleOf('frame-built-bumper');
	const priced = () => json({ product: { ...realProducts[handle].product, variants: [{ id: 1, sku: '', price: '1500.00', compare_at_price: null }] } });
	const { result, payload, out } = await collectOnly({ overrides: { [handle]: priced } });
	assert.strictEqual(result.exitCode, 0, result.error);
	assert.strictEqual(payload.collection.invalidCount, 1);
	assert.strictEqual(payload.items.length, 14);
	assert.ok(out.logs.some((l) => l.includes('invalid sample') && l.includes('no-mpn')));
});

test('one product that fails to read costs only its own row, and the run says so', async () => {
	const handle = handleOf('-7684');
	const boom = () => ({ status: 500, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => 'boom' });
	const { deps, out } = setup({ overrides: { [handle]: boom } });
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 0, result.error);
	assert.deepStrictEqual(written(out).map((r) => r.competitor_sku).sort(), ['6500-AL', '7043']);
	assert.ok(out.logs.some((l) => l.includes('1 product reads failed')), 'the failed read is logged, not silent');
	assert.strictEqual(result.summary.collection.failedRequests, 1);
});

test('a failed read marks the brand short in the snapshot', async () => {
	const handle = handleOf('-7684');
	const boom = () => ({ status: 500, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => 'boom' });
	const { payload } = await collectOnly({ overrides: { [handle]: boom } });
	assert.strictEqual(payload.brandStats[0].status, 'short');
	assert.strictEqual(payload.brandStats[0].failedReads, 1);
});

test('more than 3% of the requests failing stops the run with nothing written', async () => {
	const boom = () => ({ status: 500, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => 'boom' });
	const overrides = Object.fromEntries(['-7684', '-7043', '-6500-al', '-7602'].map((suffix) => [handleOf(suffix), boom]));
	const { deps, out } = setup({ overrides });
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^WCO_CANARY_FAILED: .*requests failed/);
	assert.deepStrictEqual(out.sql, []);
});

test('a product that left the store (404) is left out and counted as gone', async () => {
	const handle = handleOf('-7684');
	const gone = () => ({ status: 404, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => 'Not Found' });
	const { payload } = await collectOnly({ overrides: { [handle]: gone } });
	assert.ok(payload.skipped.some((s) => s.reason === 'gone' && s.competitorSku === '7684'));
	assert.strictEqual(payload.items.length, 13);
});

test('a product with several variants is left out and counted, never given one price', async () => {
	const handle = handleOf('-7043');
	const two = () => json({ product: { ...realProducts[handle].product, variants: [{ id: 1, sku: 'A', price: '130.00', compare_at_price: null }, { id: 2, sku: 'B', price: '150.00', compare_at_price: null }] } });
	const { payload } = await collectOnly({ overrides: { [handle]: two } });
	assert.ok(payload.skipped.some((s) => s.reason === 'variants' && s.competitorSku === '7043'));
	assert.ok(!payload.items.some((i) => i.competitorSku === '7043'));
});

test('a run over its request budget fails with nothing written (this store has no partial run)', async () => {
	const { deps, out } = setup({ envExtra: { WCO_MAX_REQUESTS: '20' } });
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^WCO_CANARY_FAILED: .*brands failed/);
	assert.ok(out.urls.length <= 20, `${out.urls.length} requests`);
	assert.deepStrictEqual(out.sql, []);
	assert.deepStrictEqual(out.created, []);
});

test('a vendor with more pages than the cap is reported as page-cap, not ok', async () => {
	const { payload } = await collectOnly({ envExtra: { WCO_MAX_PAGES_PER_BRAND: '2' } });
	assert.strictEqual(payload.brandStats[0].status, 'page-cap');
	assert.strictEqual(payload.brandStats[0].pages, 2);
});

test('the first real run creates the West Coast Off Roaders competitor only after the guards', async () => {
	const { deps, out } = setup({ competitor: null });
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, [{ name: 'West Coast Off Roaders', website: 'https://westcoastoffroaders.com/' }]);
	assert.ok(out.sql.filter((q) => !q.sql.includes('stale')).every((q) => q.params[0] === 32));
});

test('a dry run on a missing competitor writes nothing and creates nothing', async () => {
	const { deps, out } = setup({ argv: ['--dry-run'], competitor: null });
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, []);
	assert.deepStrictEqual(out.sql, []);
});

test('--collect-only never opens the database', async () => {
	const { result, opened, out } = await collectOnly();
	assert.strictEqual(result.exitCode, 0);
	assert.strictEqual(opened(), 0);
	assert.deepStrictEqual(out.startRun, []);
});

test('a lasting 429 is waited out, then the run stops with nothing written', async () => {
	const tooMany = () => ({ status: 429, headers: new Headers({ 'retry-after': '60', 'content-type': 'text/plain' }), text: async () => 'rate limited' });
	const { deps, out } = setup({ answer: tooMany });
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^WCO_(SOURCE_UNAVAILABLE|CANARY_FAILED)/);
	assert.ok(out.sleeps.includes(60000), 'Retry-After is honoured');
	assert.ok(out.urls.length <= 4, `stopped after ${out.urls.length} requests`);
	assert.deepStrictEqual(out.sql, []);
	assert.deepStrictEqual(out.created, []);
});

test('a challenge page stops the run and is never parsed', async () => {
	const challenge = () => html('<html><body>Verifying your connection <script src="/cdn-cgi/challenge-platform/x.js"></script></body></html>');
	const { deps, out } = setup({ answer: challenge });
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^WCO_CHALLENGED/);
	assert.deepStrictEqual(out.sql, []);
});

test('a failed vendor page drops the brand: no partial list is written', async () => {
	const answer = (url) => (url.includes('page=3') ? { status: 500, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => 'boom' } : route(url, {}));
	const { deps, out } = setup({ answer });
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.deepStrictEqual(out.sql, []);
});

test('a busy lock answers with the West Coast Off Roaders code', async () => {
	const { deps } = setup();
	const result = await runSeedWco({ ...deps, lock: { acquire: async () => false, release: async () => {} } });
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^WCO_BUSY: another West Coast Off Roaders run holds the lock/);
});

test('a snapshot replay writes the same rows as the live run, with no request to the store', async () => {
	const first = await collectOnly();
	const { deps, out } = setup({ argv: ['--from-snapshot', '/snap/replay.json'] });
	out.files['/snap/replay.json'] = fileNamed(first.out, 'wco-collect-');
	const result = await runSeedWco(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(written(out).map((r) => r.competitor_sku).sort(), ['6500-AL', '7043', '7684']);
	assert.ok(!out.urls.length);
});

test('with no brand mapped, a live run is refused with WCO_NO_BRANDS; a replay is not', () => {
	assert.match(noBrandsMessage([], []), /^WCO_NO_BRANDS: no brand is mapped to West Coast Off Roaders/);
	assert.strictEqual(noBrandsMessage([], ['--from-snapshot', '/x']), null);
	assert.strictEqual(noBrandsMessage([{ jjPrefix: 'MTK' }], []), null);
});
