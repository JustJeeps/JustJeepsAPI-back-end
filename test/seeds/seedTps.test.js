// Truck Part Superstore run end to end on fakes (REQ-164, DD-025): the real
// shared collector, snapshot, report, ingest and runner over a fake
// truckpartsuperstore.ca and a fake prisma. Checks what is this store's own:
// feed, lock and file names, codes, the competitor it writes to, the ds_ code
// match, the vendor purity, and that a rate limit stops the run with nothing
// written.

const test = require('node:test');
const assert = require('node:assert');

// Safe to require: the CLI wiring only runs when the file is the entry point.
const { runSeedTps, noBrandsMessage } = require('../../prisma/seeds/seed-individual/seed-tps');
const { TPS_PROFILE } = require('../../lib/competitors/tps/profile');
const { getTpsConfig } = require('../../config/tps');
const { createBrandReader } = require('../../lib/competitors/shopify/brands');
const { createCollector } = require('../../lib/competitors/shopify/collect');
const { createSnapshot } = require('../../lib/competitors/shopify/snapshot');
const { buildReportCsv } = require('../../lib/competitors/shopify/report');
const { createShopifyIngest } = require('../../services/competitors/shopifyIngest');

const CLOCK = new Date('2026-12-18T04:11:00.000Z');
const BASE = 'https://www.truckpartsuperstore.ca';
const env = { SCRAPER_CONTACT_EMAIL: 'ops@example.com', INGEST_TRIGGER: 'cron', TPS_MIN_ITEMS: '1', TPS_MIN_MATCHED: '1' };
const vendorsPrefix = [
	{ jj_prefix: 'WAR', brand_name: 'WARN', mytruckpoint_code: 'warn', mytruckpoint_sku_prefixes: ['BCSQ_'], tps_code: 'warn', tps_sku_prefixes: ['DS_BCSQ_'] },
	{ jj_prefix: 'D18', brand_name: 'Dorman', tps_code: 'dorman', tps_sku_prefixes: ['D'] },
	{ jj_prefix: 'BIL', brand_name: 'Bilstein', mytruckpoint_code: 'bilstein', mytruckpoint_sku_prefixes: ['BBGL_'] },
];
const products = [
	{ sku: 'WAR-100970', searchable_sku: '100970', status: 1, jj_prefix: 'WAR' },
	{ sku: 'WAR-101255', searchable_sku: '101255', status: 1, jj_prefix: 'WAR' },
	{ sku: 'D18-1858112', searchable_sku: '1858112', status: 1, jj_prefix: 'D18' },
];
const listing = (id, sku, vendor, price, available = true) => ({ id, handle: `item-${id}`, vendor, variants: [{ id: id * 10, sku, price, available }] });
const ROUTES = {
	// A full first page of part-type collections, like the real 36-page index:
	// the brand handles are not on it, so the collector must not check them.
	'/collections.json?page=1': { collections: Array.from({ length: 250 }, (_, i) => ({ handle: `part-type-${i}`, products_count: 3 })) },
	'/collections/warn/products.json?page=1': { products: [
		listing(1, 'ds_BCSQ_100970', 'Warn', '899.99'), listing(2, 'ds_BCSQ_100970', 'Warn', '849.99', false),
		listing(3, 'ds_BCSQ_101255', 'Warn', '120.00'), listing(4, 'ds_BCSQ_999?', 'Warn', '10.00'),
		listing(5, 'ds_BBGL_24-186728', 'Bilstein', '150.00'),
	] },
	'/collections/dorman/products.json?page=1': { products: [listing(6, 'D1858112', 'DORMAN', '57.60')] },
};
const json = (body) => ({ status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(body) });

function setup({ argv = [], competitor = { id: 12, name: 'Truck Part Superstore' }, answer = null } = {}) {
	const out = { logs: [], files: {}, sql: [], findFirst: [], created: [], startRun: [], lock: [], urls: [], sleeps: [], headers: [] };
	const logger = { info: (m) => out.logs.push(m), warn: (m) => out.logs.push(m), error: (m) => out.logs.push(m) };
	const config = getTpsConfig(env);
	const { readBrands, filterBrands } = createBrandReader(TPS_PROFILE);
	const brands = readBrands(vendorsPrefix);
	const { snapshotFileName, validateSnapshot, latestSnapshotName } = createSnapshot(TPS_PROFILE);
	const fetch = async (url, init) => {
		out.urls.push(url);
		out.headers.push(init.headers);
		if (answer) return answer(url);
		const { pathname, searchParams } = new URL(url);
		return json(ROUTES[`${pathname}?page=${searchParams.get('page')}`] || { products: [] });
	};
	let opened = 0;
	const prisma = {
		ingestRun: { findFirst: async () => null },
		product: { findMany: async (q) => products.filter((p) => q.where.jj_prefix.in.includes(p.jj_prefix)) },
		competitor: {
			findFirst: async (q) => { out.findFirst.push(q); return competitor; },
			create: async (q) => { out.created.push(q.data); return { id: 13, ...q.data }; },
		},
		$queryRawUnsafe: async (sql, ...params) => { out.sql.push({ sql, params }); return [{ stale: 0 }]; },
		$executeRawUnsafe: (sql, ...params) => { out.sql.push({ sql, params }); return 1; },
		$transaction: async (list) => list,
	};
	const sleep = async (ms) => { out.sleeps.push(ms); };
	const deps = {
		argv, env, logger, now: () => CLOCK, baseUrl: config.baseUrl, brands, filterBrands, snapshotFileName, buildReportCsv, snapshotDir: '/snap', latestSnapshotName,
		validateSnapshot: (p) => validateSnapshot(p, { now: () => CLOCK, maxAgeHours: 72, maxPrice: config.maxPrice, thresholds: config.thresholds }),
		readFile: (f) => out.files[f], writeFile: (f, body) => { out.files[f] = body; },
		collect: ({ brands: selected, runId, sample }) => createCollector(TPS_PROFILE)({ fetch, config, brands: selected, runId, logger, sample, sleep, random: () => 0, now: () => CLOCK }),
		getPrisma: () => { opened += 1; return prisma; },
		startRun: async (feed, opts) => { out.startRun.push([feed, opts]); return { id: 91, finish: async () => {} }; },
		ingest: (input) => createShopifyIngest(TPS_PROFILE)({ ...input, brands, thresholds: config.thresholds, logger }),
		archive: async (input) => ({ archived: false, reason: 'test', input }),
		leaseMinutes: 150,
		lock: { acquire: async (feed) => { out.lock.push(feed); return true; }, release: async (feed) => { out.lock.push(`release ${feed}`); } },
	};
	return { deps, out, opened: () => opened, brands };
}

const written = (out) => JSON.parse(out.sql.find((q) => q.sql.includes('UPDATE')).params[1]);

test('only rows mapped with tps_code are Truck Part Superstore brands, prefixes upper-cased', () => {
	const { brands } = setup();
	assert.deepStrictEqual(brands, [
		{ jjPrefix: 'WAR', brandName: 'WARN', handle: 'warn', skuPrefixes: ['DS_BCSQ_'] },
		{ jjPrefix: 'D18', brandName: 'Dorman', handle: 'dorman', skuPrefixes: ['D'] },
	]);
});

test('a full run writes the ds_ code and letters matches under the Truck Part Superstore competitor, scoped by its id', async () => {
	const { deps, out } = setup();
	const result = await runSeedTps(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.startRun[0], ['tps', { sourceKind: 'api', sourceRef: BASE, startedBy: 'cron' }]);
	assert.deepStrictEqual(out.lock, ['tps', 'release tps']);
	assert.deepStrictEqual(out.findFirst[0], { where: { name: { equals: 'Truck Part Superstore', mode: 'insensitive' } } });
	assert.ok(out.sql.every((q) => q.params[0] === 12), 'every query is scoped by the Truck Part Superstore competitor id');
	assert.ok(out.sql.every((q) => !/DELETE/i.test(q.sql)), 'never a DELETE');
	assert.deepStrictEqual(written(out), [
		{ product_sku: 'WAR-100970', competitor_sku: 'DS_BCSQ_100970', competitor_price: 899.99, product_url: `${BASE}/products/item-1` },
		{ product_sku: 'WAR-101255', competitor_sku: 'DS_BCSQ_101255', competitor_price: 120, product_url: `${BASE}/products/item-3` },
		{ product_sku: 'D18-1858112', competitor_sku: 'D1858112', competitor_price: 57.6, product_url: `${BASE}/products/item-6` },
	]);
	const report = out.files['/snap/tps-run-91-report-2026-12-18T04-11-00-000Z.csv'];
	assert.ok(report.includes('DS_BCSQ_999?'), 'a SKU ending in ? stays unmatched and is reported');
	assert.ok(out.files['/snap/tps-run-91-2026-12-18T04-11-00-000Z.json.gz']);
	assert.ok(out.urls.every((u) => u.startsWith(`${BASE}/`) && !u.includes('sort_by')));
	assert.ok(out.headers.every((h) => h['user-agent'] === 'JustJeepsPriceMonitor/1.0 (+ops@example.com)'), 'always the honest User-Agent');
	assert.strictEqual(out.urls.filter((u) => u.includes('/collections.json')).length, 1, 'one index page only');
	assert.ok(out.sleeps.length > 0 && out.sleeps.every((ms) => ms >= 5000), 'paced at 5 s or more');
});

test('a Bilstein listing inside the WARN collection is dropped by vendor, never written as WARN', async () => {
	const { deps, out } = setup();
	await runSeedTps(deps);
	assert.ok(!written(out).some((r) => r.competitor_sku.startsWith('DS_BBGL_')));
});

test('the first real run creates the Truck Part Superstore competitor only after the guards', async () => {
	const { deps, out } = setup({ competitor: null });
	const result = await runSeedTps(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, [{ name: 'Truck Part Superstore', website: 'https://www.truckpartsuperstore.ca/' }]);
	assert.ok(out.sql.filter((q) => !q.sql.includes('stale')).every((q) => q.params[0] === 13));
});

test('a dry run on a missing competitor writes nothing and creates nothing', async () => {
	const { deps, out } = setup({ argv: ['--dry-run'], competitor: null });
	const result = await runSeedTps(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, []);
	assert.deepStrictEqual(out.sql, []);
});

test('--collect-only never opens the database', async () => {
	const { deps, out, opened } = setup({ argv: ['--collect-only'] });
	const result = await runSeedTps(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.strictEqual(opened(), 0);
	assert.deepStrictEqual(out.startRun, []);
	assert.ok(out.files['/snap/tps-collect-2026-12-18T04-11-00-000Z.json.gz']);
});

test('a lasting 429 is waited out once per request, then the run stops with nothing written', async () => {
	const tooMany = () => ({ status: 429, headers: new Headers({ 'retry-after': '60', 'content-type': 'text/plain' }), text: async () => 'rate limited' });
	const { deps, out } = setup({ answer: tooMany });
	const result = await runSeedTps(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^TPS_SOURCE_UNAVAILABLE/);
	assert.ok(out.sleeps.includes(60000), 'Retry-After is honoured');
	assert.ok(out.urls.length <= 6, `stopped after ${out.urls.length} requests`);
	assert.deepStrictEqual(out.sql, []);
	assert.deepStrictEqual(out.created, []);
});

test('a busy lock answers with the Truck Part Superstore code', async () => {
	const { deps } = setup();
	const result = await runSeedTps({ ...deps, lock: { acquire: async () => false, release: async () => {} } });
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^TPS_BUSY: another Truck Part Superstore run holds the lock/);
});

async function collectedSnapshot() {
	const { deps, out } = setup({ argv: ['--collect-only'] });
	await runSeedTps(deps);
	return JSON.parse(out.files['/snap/tps-collect-2026-12-18T04-11-00-000Z.json.gz']);
}

async function replay(payload) {
	const { deps, out } = setup({ argv: ['--from-snapshot', '/snap/replay.json.gz'] });
	out.files['/snap/replay.json.gz'] = JSON.stringify(payload);
	return { result: await runSeedTps(deps), out };
}

test('a snapshot replay writes the same rows as the live run, with no request to the store', async () => {
	const { result, out } = await replay(await collectedSnapshot());
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(written(out).map((r) => r.competitor_sku), ['DS_BCSQ_100970', 'DS_BCSQ_101255', 'D1858112']);
	assert.ok(!out.urls.length);
});

test('a MyTruckPoint snapshot is refused by the Truck Part Superstore run', async () => {
	const { result, out } = await replay({ ...(await collectedSnapshot()), source: 'mytruckpoint' });
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^TPS_BAD_SNAPSHOT: not a Truck Part Superstore payload/);
	assert.deepStrictEqual(out.sql, []);
});

test('with no brand mapped, a live run is refused with TPS_NO_BRANDS; a replay is not', () => {
	assert.match(noBrandsMessage([], []), /^TPS_NO_BRANDS: no brand is mapped to Truck Part Superstore yet/);
	assert.strictEqual(noBrandsMessage([], ['--from-snapshot', 'x.json.gz']), null);
	assert.strictEqual(noBrandsMessage([{ jjPrefix: 'WAR' }], []), null);
});
