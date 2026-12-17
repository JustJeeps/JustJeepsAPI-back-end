// off-road.ca run end to end on fakes (REQ-161, DD-024): the real shared
// collector, snapshot, report, ingest and runner over a fake off-road.ca and a
// fake prisma. Checks what is off-road.ca's own: feed, lock and file names,
// codes, the competitor it writes to, the ARB prefix match, and that a rate
// limit or a challenge stops the run with nothing written.

const test = require('node:test');
const assert = require('node:assert');

// Safe to require: the CLI wiring only runs when the file is the entry point.
const { runSeedOffroad } = require('../../prisma/seeds/seed-individual/seed-offroad');
const { OFFROAD_PROFILE } = require('../../lib/competitors/offroad/profile');
const { getOffroadConfig } = require('../../config/offroad');
const { createBrandReader } = require('../../lib/competitors/shopify/brands');
const { createCollector } = require('../../lib/competitors/shopify/collect');
const { createSnapshot } = require('../../lib/competitors/shopify/snapshot');
const { buildReportCsv } = require('../../lib/competitors/shopify/report');
const { createShopifyIngest } = require('../../services/competitors/shopifyIngest');

const CLOCK = new Date('2026-12-16T20:23:00.000Z');
const env = { SCRAPER_CONTACT_EMAIL: 'ops@example.com', INGEST_TRIGGER: 'cron', OFFROAD_MIN_ITEMS: '1', OFFROAD_MIN_MATCHED: '1' };
const vendorsPrefix = [
	{ jj_prefix: 'ARB', brand_name: 'ARB', offroad_code: 'arb', offroad_sku_prefixes: ['ARB'] },
	{ jj_prefix: 'WAR', brand_name: 'WARN', mytruckpoint_code: 'warn', mytruckpoint_sku_prefixes: ['BCSQ_'] },
];
const products = [
	{ sku: 'ARB-BP5160034R', searchable_sku: 'BP5160034R', status: 1, jj_prefix: 'ARB' },
	{ sku: 'ARB-3500010', searchable_sku: '3500010', status: 1, jj_prefix: 'ARB' },
	{ sku: 'YUK-YA-D44', searchable_sku: 'YA D44', status: 1, jj_prefix: 'YUK' },
];
const listing = (id, sku, vendor, price, available = true) => ({ id, handle: `arb-${id}`, vendor, variants: [{ id: id * 10, sku, price, available }] });
const ROUTES = {
	'/collections.json?page=1': { collections: [{ handle: 'arb', products_count: 4 }] },
	'/collections/arb/products.json?page=1': { products: [
		listing(1, 'ARBBP5160034R', 'ARB', '1038.95'), listing(2, 'ARBBP5160034R', 'ARB', '999.00', false),
		listing(3, '3500010', 'ARB', '120.00'), listing(4, 'ARB9999999', 'ARB', '10.00'),
	] },
	'/collections/jeep-wrangler/products.json?page=1': { products: [
		listing(5, 'YUKYA-D44', 'Yukon Gear & Axle', '410.00'), listing(1, 'ARBBP5160034R', 'ARB', '1038.95'), listing(6, 'PRP1', 'PRP Seats', '99.00'),
	] },
};
const json = (body) => ({ status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(body) });

function setup({ argv = [], competitor = { id: 12, name: 'Off-Road.ca' }, answer = null, mixed = null } = {}) {
	const out = { logs: [], files: {}, sql: [], findFirst: [], created: [], startRun: [], lock: [], urls: [], sleeps: [], headers: [] };
	const logger = { info: (m) => out.logs.push(m), warn: (m) => out.logs.push(m), error: (m) => out.logs.push(m) };
	const config = getOffroadConfig(env);
	const { readBrands, filterBrands } = createBrandReader(OFFROAD_PROFILE);
	const brands = readBrands(vendorsPrefix);
	const { snapshotFileName, validateSnapshot, latestSnapshotName } = createSnapshot(OFFROAD_PROFILE);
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
		collect: ({ brands: selected, runId, sample }) => createCollector(OFFROAD_PROFILE)({ fetch, config, brands: selected, runId, logger, sample, mixed, sleep, random: () => 0, now: () => CLOCK }),
		getPrisma: () => { opened += 1; return prisma; },
		startRun: async (feed, opts) => { out.startRun.push([feed, opts]); return { id: 88, finish: async () => {} }; },
		ingest: (input) => createShopifyIngest(OFFROAD_PROFILE)({ ...input, brands: mixed ? mixed.matchBrands : brands, thresholds: config.thresholds, logger }),
		archive: async (input) => ({ archived: false, reason: 'test', input }),
		leaseMinutes: 135,
		lock: { acquire: async (feed) => { out.lock.push(feed); return true; }, release: async (feed) => { out.lock.push(`release ${feed}`); } },
	};
	return { deps, out, opened: () => opened, brands };
}

test('only rows mapped with offroad_code are off-road.ca brands', () => {
	const { brands } = setup();
	assert.deepStrictEqual(brands, [{ jjPrefix: 'ARB', brandName: 'ARB', handle: 'arb', skuPrefixes: ['ARB'] }]);
});

test('a full run writes the purchasable twin and the ARB prefix match under the off-road.ca competitor, scoped by its id', async () => {
	const { deps, out } = setup();
	const result = await runSeedOffroad(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.startRun[0], ['offroad', { sourceKind: 'api', sourceRef: 'https://off-road.ca', startedBy: 'cron' }]);
	assert.deepStrictEqual(out.lock, ['offroad', 'release offroad']);
	assert.deepStrictEqual(out.findFirst[0], { where: { name: { equals: 'Off-Road.ca', mode: 'insensitive' } } });
	assert.ok(out.sql.every((q) => q.params[0] === 12), 'every query is scoped by the off-road.ca competitor id');
	assert.ok(out.sql.every((q) => !/DELETE/i.test(q.sql)), 'never a DELETE');
	const written = JSON.parse(out.sql.find((q) => q.sql.includes('UPDATE')).params[1]);
	assert.deepStrictEqual(written, [
		{ product_sku: 'ARB-BP5160034R', competitor_sku: 'ARBBP5160034R', competitor_price: 1038.95, product_url: 'https://off-road.ca/products/arb-1' },
		{ product_sku: 'ARB-3500010', competitor_sku: '3500010', competitor_price: 120, product_url: 'https://off-road.ca/products/arb-3' },
	]);
	assert.ok(out.files['/snap/offroad-run-88-2026-12-16T20-23-00-000Z.json.gz']);
	assert.ok(out.files['/snap/offroad-run-88-report-2026-12-16T20-23-00-000Z.csv'].includes('ARB9999999'));
	assert.ok(out.urls.every((u) => u.startsWith('https://off-road.ca/')));
	assert.ok(out.headers.every((h) => h['user-agent'] === 'JustJeepsPriceMonitor/1.0 (+ops@example.com)'), 'always the honest User-Agent');
	assert.strictEqual(out.urls.filter((u) => u.includes('/collections.json')).length, 1, 'one index page only');
	assert.ok(out.sleeps.length > 0 && out.sleeps.every((ms) => ms >= 8000), 'paced at 8 s or more');
});

test('the first real run creates the off-road.ca competitor only after the guards', async () => {
	const { deps, out } = setup({ competitor: null });
	const result = await runSeedOffroad(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, [{ name: 'Off-Road.ca', website: 'https://off-road.ca/' }]);
	assert.ok(out.sql.filter((q) => !q.sql.includes('stale')).every((q) => q.params[0] === 13));
});

test('a dry run on a missing competitor writes nothing and creates nothing', async () => {
	const { deps, out } = setup({ argv: ['--dry-run'], competitor: null });
	const result = await runSeedOffroad(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, []);
	assert.deepStrictEqual(out.sql, []);
});

test('--collect-only never opens the database', async () => {
	const { deps, out, opened } = setup({ argv: ['--collect-only'] });
	const result = await runSeedOffroad(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.strictEqual(opened(), 0);
	assert.deepStrictEqual(out.startRun, []);
	assert.ok(out.files['/snap/offroad-collect-2026-12-16T20-23-00-000Z.json.gz']);
});

test('a lasting 429 is waited out once per request, then the run stops with nothing written', async () => {
	const tooMany = () => ({ status: 429, headers: new Headers({ 'retry-after': '60', 'content-type': 'text/plain' }), text: async () => 'local_rate_limited' });
	const { deps, out } = setup({ answer: tooMany });
	const result = await runSeedOffroad(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^OFFROAD_SOURCE_UNAVAILABLE/);
	assert.ok(out.sleeps.includes(60000), 'Retry-After is honoured');
	assert.ok(out.urls.length <= 4, `stopped after ${out.urls.length} requests`);
	assert.deepStrictEqual(out.sql, []);
	assert.deepStrictEqual(out.created, []);
});

test('a challenge page stops the run with the off-road.ca code and nothing written', async () => {
	const challenge = () => ({ status: 403, headers: new Headers({ 'content-type': 'text/html' }), text: async () => '<html>challenge-platform</html>' });
	const { deps, out } = setup({ answer: challenge });
	const result = await runSeedOffroad(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^OFFROAD_CHALLENGED/);
	assert.deepStrictEqual(out.sql, []);
});

test('a busy lock answers with the off-road.ca code', async () => {
	const { deps } = setup();
	const result = await runSeedOffroad({ ...deps, lock: { acquire: async () => false, release: async () => {} } });
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^OFFROAD_BUSY: another Off-Road.ca run holds the lock/);
});

// A collect-only payload of the fake store, to replay with --from-snapshot.
async function collectedSnapshot() {
	const { deps, out } = setup({ argv: ['--collect-only'] });
	await runSeedOffroad(deps);
	return JSON.parse(out.files['/snap/offroad-collect-2026-12-16T20-23-00-000Z.json.gz']);
}

async function replay(payload) {
	const { deps, out } = setup({ argv: ['--from-snapshot', '/snap/replay.json.gz'] });
	out.files['/snap/replay.json.gz'] = JSON.stringify(payload);
	return { result: await runSeedOffroad(deps), out };
}

test('a snapshot replay writes the same rows as the live run', async () => {
	const { result, out } = await replay(await collectedSnapshot());
	assert.strictEqual(result.exitCode, 0);
	const written = JSON.parse(out.sql.find((q) => q.sql.includes('UPDATE')).params[1]);
	assert.deepStrictEqual(written.map((r) => r.competitor_sku), ['ARBBP5160034R', '3500010']);
	assert.ok(!out.urls.length, 'no request to the store');
});

test('a thin snapshot is refused and nothing is written', async () => {
	const payload = await collectedSnapshot();
	const { result, out } = await replay({ ...payload, items: [], collection: { ...payload.collection, items: 0 } });
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^OFFROAD_BAD_SNAPSHOT: .*BELOW_MIN_ITEMS/);
	assert.deepStrictEqual(out.sql, []);
});

test('a MyTruckPoint snapshot is refused by the off-road.ca run', async () => {
	const { result, out } = await replay({ ...(await collectedSnapshot()), source: 'mytruckpoint' });
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^OFFROAD_BAD_SNAPSHOT: not a Off-Road.ca payload/);
	assert.deepStrictEqual(out.sql, []);
});

test('with no brand mapped, a run by hand is refused before the lock and the store, unless it replays a snapshot', () => {
	const { noBrandsMessage } = require('../../prisma/seeds/seed-individual/seed-offroad');
	assert.match(noBrandsMessage([], ['--dry-run']), /^OFFROAD_NO_BRANDS: /);
	assert.strictEqual(noBrandsMessage([], ['--from-snapshot', 'x.json.gz']), null);
	assert.strictEqual(noBrandsMessage([{ jjPrefix: 'ARB' }], []), null);
});

test('the Jeep collections add brands without a collection of their own, by the reviewed vendor table', async () => {
	const { buildOffroadMixed } = require('../../lib/competitors/offroad/mixed');
	const { brands } = setup();
	const mixed = buildOffroadMixed(brands, {
		vendorsPrefix,
		vendors: { ARB: { jjPrefix: 'ARB', skuPrefixes: ['ARB'] }, 'YUKON GEAR & AXLE': { jjPrefix: 'YUK', skuPrefixes: ['YUK'] } },
		collections: ['jeep-wrangler'],
	});
	const { deps, out } = setup({ mixed });
	const result = await runSeedOffroad(deps);
	assert.strictEqual(result.exitCode, 0);
	const written = JSON.parse(out.sql.find((q) => q.sql.includes('UPDATE')).params[1]);
	assert.deepStrictEqual(written.map((r) => [r.product_sku, r.competitor_sku, r.competitor_price]), [
		['ARB-BP5160034R', 'ARBBP5160034R', 1038.95],
		['ARB-3500010', '3500010', 120],
		['YUK-YA-D44', 'YUKYA-D44', 410],
	], 'the ARB product seen in both places is one row; PRP Seats is not ours');
	assert.ok(out.logs.some((l) => /mixed jeep-wrangler: ok pages=1 products=3 items=2 unassigned=1/.test(l)));
});

test('the Jeep collections are on by default, can be turned off, and discovery never writes', () => {
	const { mixedOf, discoveryMessage } = require('../../prisma/seeds/seed-individual/seed-offroad');
	const on = mixedOf({}, vendorsPrefix)([]);
	assert.ok(on.collections.length > 60 && on.collections[0] === 'jeep-wrangler-aftermarket-performance-upgrade-parts');
	assert.strictEqual(on.assign('Yukon Gear & Axle'), null, 'not in the reviewed table, not guessed');
	assert.strictEqual(on.assign('rough country'), 'RC');
	assert.strictEqual(mixedOf({ OFFROAD_MIXED_COLLECTIONS: 'false' }, vendorsPrefix), null);
	const discovery = mixedOf({ OFFROAD_VENDOR_DISCOVERY: 'true' }, [...vendorsPrefix, { jj_prefix: 'YUK', brand_name: 'Yukon' }])([]);
	assert.strictEqual(discovery.assign('Yukon Gear & Axle'), 'YUK');
	assert.match(discoveryMessage({ OFFROAD_VENDOR_DISCOVERY: 'true' }, ['--dry-run']), /^OFFROAD_DISCOVERY_WRITE: /);
	assert.strictEqual(discoveryMessage({ OFFROAD_VENDOR_DISCOVERY: 'true' }, ['--collect-only']), null);
	assert.strictEqual(discoveryMessage({}, []), null);
});

test('replaying a discovery snapshot writes only the reviewed vendors of the Jeep collections', async () => {
	const { replayGuard } = require('../../prisma/seeds/seed-individual/seed-offroad');
	const { deps, out } = setup({ argv: ['--from-snapshot', '/snap/disc.json.gz'] });
	const jeep = 'jeep-wrangler-aftermarket-performance-upgrade-parts';
	const base = await (async () => {
		const c = setup({ argv: ['--collect-only'] });
		await runSeedOffroad(c.deps);
		return JSON.parse(c.out.files['/snap/offroad-collect-2026-12-16T20-23-00-000Z.json.gz']);
	})();
	out.files['/snap/disc.json.gz'] = JSON.stringify({ ...base, items: [...base.items, { ...base.items[0], competitorSku: 'ARB-GUESSED', vendor: 'Unreviewed Name', handle: jeep }] });
	const warned = [];
	const guarded = { ...deps, validateSnapshot: replayGuard(deps.validateSnapshot, {}, { warn: (m) => warned.push(m) }) };
	const result = await runSeedOffroad(guarded);
	assert.strictEqual(result.exitCode, 0);
	const written = JSON.parse(out.sql.find((q) => q.sql.includes('UPDATE')).params[1]);
	assert.ok(written.every((r) => r.competitor_sku !== 'ARB-GUESSED'));
	assert.match(warned[0], /1 items of the Jeep collections are not in the reviewed vendor table/);
});
