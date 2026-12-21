// Four Wheel Freedom run end to end on fakes (REQ-239, DD-027): the real shared
// collector, snapshot, report, ingest and runner over a fake fourwheelfreedom.com
// (a trimmed copy of the real MetalCloak collection feed, 2026-12-21) and a fake
// prisma. Checks what is this store's own: feed, lock and file names, the
// competitor it writes to, bare part number matches, the sale price rule, the
// vendor purity, and that a rate limit stops the run with nothing written.

const test = require('node:test');
const assert = require('node:assert');

const { runSeedFwf, noBrandsMessage } = require('../../prisma/seeds/seed-individual/seed-fwf');
const { FWF_PROFILE } = require('../../lib/competitors/fwf/profile');
const { getFwfConfig } = require('../../config/fwf');
const { createBrandReader } = require('../../lib/competitors/shopify/brands');
const { createCollector } = require('../../lib/competitors/shopify/collect');
const { createSnapshot } = require('../../lib/competitors/shopify/snapshot');
const { buildReportCsv } = require('../../lib/competitors/shopify/report');
const { createShopifyIngest } = require('../../services/competitors/shopifyIngest');
const realFeed = require('../fixtures/fwf/metalcloak-products.json');

const CLOCK = new Date('2026-12-22T02:07:00.000Z');
const BASE = 'https://fourwheelfreedom.com';
const env = { SCRAPER_CONTACT_EMAIL: 'ops@example.com', INGEST_TRIGGER: 'cron', FWF_MIN_ITEMS: '1', FWF_MIN_MATCHED: '1' };
const vendorsPrefix = [
	{ jj_prefix: 'MTK', brand_name: 'MetalCloak', fwf_code: 'metalcloak' },
	{ jj_prefix: 'WAR', brand_name: 'WARN', tps_code: 'warn' },
];
// Our MetalCloak catalog: three part numbers the store lists (one of them on
// sale there) and one the store does not carry.
const products = [
	{ sku: 'MTK-8900', searchable_sku: '8900', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-6387', searchable_sku: '6387', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-7216', searchable_sku: '7216', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-0000', searchable_sku: '0000', status: 1, jj_prefix: 'MTK' },
];
const foreign = { id: 999, handle: 'warn-winch', title: 'Warn winch', vendor: 'WARN', variants: [{ id: 9990, sku: '8900', price: '1.00', compare_at_price: '0.00', available: true }] };
const ROUTES = {
	'/collections.json?page=1': { collections: [{ handle: 'metalcloak', products_count: realFeed.products.length + 1 }, { handle: 'jeep-parts', products_count: 500 }] },
	'/collections/metalcloak/products.json?page=1': { products: [...realFeed.products, foreign] },
};
const json = (body) => ({ status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(body) });

function setup({ argv = [], competitor = { id: 14, name: 'Four Wheel Freedom' }, answer = null } = {}) {
	const out = { logs: [], files: {}, sql: [], findFirst: [], created: [], startRun: [], lock: [], urls: [], sleeps: [], headers: [] };
	const logger = { info: (m) => out.logs.push(m), warn: (m) => out.logs.push(m), error: (m) => out.logs.push(m) };
	const config = getFwfConfig(env);
	const { readBrands, filterBrands } = createBrandReader(FWF_PROFILE);
	const brands = readBrands(vendorsPrefix);
	const { snapshotFileName, validateSnapshot, latestSnapshotName } = createSnapshot(FWF_PROFILE);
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
			create: async (q) => { out.created.push(q.data); return { id: 15, ...q.data }; },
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
		collect: ({ brands: selected, runId, sample }) => createCollector(FWF_PROFILE)({ fetch, config, brands: selected, runId, logger, sample, sleep, random: () => 0, now: () => CLOCK }),
		getPrisma: () => { opened += 1; return prisma; },
		startRun: async (feed, opts) => { out.startRun.push([feed, opts]); return { id: 91, finish: async () => {} }; },
		ingest: (input) => createShopifyIngest(FWF_PROFILE)({ ...input, brands, thresholds: config.thresholds, logger }),
		archive: async (input) => ({ archived: false, reason: 'test', input }),
		leaseMinutes: 40,
		lock: { acquire: async (feed) => { out.lock.push(feed); return true; }, release: async (feed) => { out.lock.push(`release ${feed}`); } },
	};
	return { deps, out, opened: () => opened, brands };
}

const written = (out) => JSON.parse(out.sql.find((q) => q.sql.includes('UPDATE')).params[1]);
const fileNamed = (out, part) => out.files[Object.keys(out.files).find((f) => f.includes(part))];

test('only rows mapped with fwf_code are Four Wheel Freedom brands', () => {
	const { brands } = setup();
	assert.deepStrictEqual(brands, [{ jjPrefix: 'MTK', brandName: 'MetalCloak', handle: 'metalcloak', skuPrefixes: [] }]);
});

test('a full run writes the bare part number matches under the Four Wheel Freedom competitor, scoped by its id', async () => {
	const { deps, out } = setup();
	const result = await runSeedFwf(deps);
	assert.strictEqual(result.exitCode, 0, result.error);
	assert.deepStrictEqual(out.startRun[0], ['fwf', { sourceKind: 'api', sourceRef: BASE, startedBy: 'cron' }]);
	assert.deepStrictEqual(out.lock, ['fwf', 'release fwf']);
	assert.deepStrictEqual(out.findFirst[0], { where: { name: { equals: 'Four Wheel Freedom', mode: 'insensitive' } } });
	assert.ok(out.sql.every((q) => q.params[0] === 14), 'every query is scoped by the Four Wheel Freedom competitor id');
	assert.ok(out.sql.every((q) => !/DELETE/i.test(q.sql)), 'never a DELETE');
	const rows = written(out);
	assert.deepStrictEqual(rows.map((r) => r.product_sku).sort(), ['MTK-6387', 'MTK-7216', 'MTK-8900']);
	const byPart = Object.fromEntries(rows.map((r) => [r.competitor_sku, r]));
	assert.strictEqual(byPart['8900'].competitor_price, 141.56);
	assert.strictEqual(byPart['8900'].product_url, `${BASE}/products/metal-cloak-deadman-pedal-jeep-jl-jt`);
	assert.ok(out.urls.every((u) => u.startsWith(`${BASE}/`)));
	assert.ok(out.headers.every((h) => h['user-agent'] === 'JustJeepsPriceMonitor/1.0 (+ops@example.com)'), 'always the honest User-Agent');
	assert.ok(out.sleeps.length > 0 && out.sleeps.every((ms) => ms >= 5000), 'paced at 5 s or more');
});

test('an item on sale is stored at its selling price, never at the struck-through price', async () => {
	const { deps, out } = setup();
	await runSeedFwf(deps);
	const sale = written(out).find((r) => r.competitor_sku === '6387');
	assert.strictEqual(sale.competitor_price, 2815, 'compare_at_price 3513.63 is the regular price, not what is charged');
});

test('a listing of another vendor in the collection is dropped, never written as MetalCloak', async () => {
	const { deps, out } = setup();
	await runSeedFwf(deps);
	assert.ok(!written(out).some((r) => r.competitor_price === 1), 'the WARN listing with SKU 8900 is not used');
});

test('the first real run creates the Four Wheel Freedom competitor only after the guards', async () => {
	const { deps, out } = setup({ competitor: null });
	const result = await runSeedFwf(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, [{ name: 'Four Wheel Freedom', website: 'https://fourwheelfreedom.com/' }]);
	assert.ok(out.sql.filter((q) => !q.sql.includes('stale')).every((q) => q.params[0] === 15));
});

test('a dry run on a missing competitor writes nothing and creates nothing', async () => {
	const { deps, out } = setup({ argv: ['--dry-run'], competitor: null });
	const result = await runSeedFwf(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, []);
	assert.deepStrictEqual(out.sql, []);
});

test('--collect-only never opens the database', async () => {
	const { deps, out, opened } = setup({ argv: ['--collect-only'] });
	const result = await runSeedFwf(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.strictEqual(opened(), 0);
	assert.deepStrictEqual(out.startRun, []);
	assert.ok(fileNamed(out, 'fwf-collect-'));
});

test('a lasting 429 is waited out once per request, then the run stops with nothing written', async () => {
	const tooMany = () => ({ status: 429, headers: new Headers({ 'retry-after': '60', 'content-type': 'text/plain' }), text: async () => 'rate limited' });
	const { deps, out } = setup({ answer: tooMany });
	const result = await runSeedFwf(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^FWF_(SOURCE_UNAVAILABLE|CANARY_FAILED)/, "one brand only: the canary can fire before the source check");
	assert.ok(out.sleeps.includes(60000), 'Retry-After is honoured');
	assert.ok(out.urls.length <= 6, `stopped after ${out.urls.length} requests`);
	assert.deepStrictEqual(out.sql, []);
	assert.deepStrictEqual(out.created, []);
});

test('a busy lock answers with the Four Wheel Freedom code', async () => {
	const { deps } = setup();
	const result = await runSeedFwf({ ...deps, lock: { acquire: async () => false, release: async () => {} } });
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^FWF_BUSY: another Four Wheel Freedom run holds the lock/);
});

test('a snapshot replay writes the same rows as the live run, with no request to the store', async () => {
	const first = setup({ argv: ['--collect-only'] });
	await runSeedFwf(first.deps);
	const payload = fileNamed(first.out, 'fwf-collect-');
	const { deps, out } = setup({ argv: ['--from-snapshot', '/snap/replay.json'] });
	out.files['/snap/replay.json'] = payload;
	const result = await runSeedFwf(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(written(out).map((r) => r.competitor_sku).sort(), ['6387', '7216', '8900']);
	assert.ok(!out.urls.length);
});

test('with no brand mapped, a live run is refused with FWF_NO_BRANDS; a replay is not', () => {
	assert.match(noBrandsMessage([], []), /^FWF_NO_BRANDS: no brand is mapped to Four Wheel Freedom/);
	assert.strictEqual(noBrandsMessage([], ['--from-snapshot', '/x']), null);
	assert.strictEqual(noBrandsMessage([{ jjPrefix: 'MTK' }], []), null);
});
