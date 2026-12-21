// Big Country Customs run end to end on fakes (REQ-239, DD-028): the real
// page-store collector, snapshot, report, ingest and runner over a fake
// www.bigcountrycustoms.com (two pages of the real MetalCloak search,
// 2026-12-21: 39 results, 24 on the first page) and a fake prisma. Checks what
// is this store's own: the search paging, kits with a price range left out and
// counted, the "*" in a SKU, the brand rule, the competitor it writes to, and
// that a rate limit stops the run with nothing written.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { runSeedBcc, noBrandsMessage } = require('../../prisma/seeds/seed-individual/seed-bcc');
const { BCC_PROFILE } = require('../../lib/competitors/bcc/profile');
const { getBccConfig } = require('../../config/bcc');
const { createBrandReader } = require('../../lib/competitors/shopify/brands');
const { createPageCollector } = require('../../lib/competitors/pageStore/collect');
const { readBrand } = require('../../lib/competitors/bcc/read');
const { createSnapshot } = require('../../lib/competitors/shopify/snapshot');
const { buildReportCsv } = require('../../lib/competitors/shopify/report');
const { createShopifyIngest } = require('../../services/competitors/shopifyIngest');

const fixture = (name) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'bcc', name), 'utf8');
const CLOCK = new Date('2026-12-22T02:07:00.000Z');
const BASE = 'https://www.bigcountrycustoms.com';
const env = { SCRAPER_CONTACT_EMAIL: 'ops@example.com', INGEST_TRIGGER: 'cron', BCC_MIN_ITEMS: '1', BCC_MIN_MATCHED: '1' };
const vendorsPrefix = [
	{ jj_prefix: 'MTK', brand_name: 'MetalCloak', bcc_code: 'metalcloak' },
	{ jj_prefix: 'WAR', brand_name: 'WARN', tps_code: 'warn' },
];
// Our MetalCloak catalog: a spacer kit, a bump stop and a kit the store lists
// with a price range (it must never get a price), plus a part it does not carry.
const products = [
	{ sku: 'MTK-B0320', searchable_sku: 'B0320', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-7043', searchable_sku: '7043', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-A1255', searchable_sku: 'A1255', status: 1, jj_prefix: 'MTK' },
	{ sku: 'MTK-0000', searchable_sku: '0000', status: 1, jj_prefix: 'MTK' },
];
// A card of another brand with the same SKU as ours, added to the second page.
const foreignCard = '<article class="bcc-product-card"><h3 class="t"><a href="/product/warn-winch/">Warn winch</a></h3>'
	+ '<a aria-label="View Warn winch by WARN"></a><div class="bcc-product-sku bcc-product-meta">SKU 7043</div>'
	+ '<div class="bcc-price-block "><div class="bcc-normal-price">$1.00</div></div></article>';
const page2 = () => fixture('search-page-2.html').replace('</div></main>', `${foreignCard}\n</div></main>`).replace('of 39 products', 'of 40 products');
const ROUTES = {
	'/shop/search/?q=metalcloak': () => fixture('search-page-1.html').replace('of 39 products', 'of 40 products'),
	'/shop/search/?q=metalcloak&page=2': page2,
};
const html = (body) => ({ status: 200, headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }), text: async () => body });

function setup({ argv = [], competitor = { id: 21, name: 'Big Country Customs' }, answer = null, envExtra = {}, routes = ROUTES } = {}) {
	const out = { logs: [], files: {}, sql: [], findFirst: [], created: [], startRun: [], lock: [], urls: [], sleeps: [], headers: [] };
	const logger = { info: (m) => out.logs.push(m), warn: (m) => out.logs.push(m), error: (m) => out.logs.push(m) };
	const config = getBccConfig({ ...env, ...envExtra });
	const { readBrands, filterBrands } = createBrandReader(BCC_PROFILE);
	const brands = readBrands(vendorsPrefix);
	const { snapshotFileName, validateSnapshot, latestSnapshotName } = createSnapshot(BCC_PROFILE);
	const fetch = async (url, init) => {
		out.urls.push(url);
		out.headers.push(init.headers);
		if (answer) return answer(url);
		const route = routes[url.slice(BASE.length)];
		return route ? html(route()) : { status: 404, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => 'Not Found' };
	};
	let opened = 0;
	const prisma = {
		ingestRun: { findFirst: async () => null },
		product: { findMany: async (q) => products.filter((p) => q.where.jj_prefix.in.includes(p.jj_prefix)) },
		competitor: {
			findFirst: async (q) => { out.findFirst.push(q); return competitor; },
			create: async (q) => { out.created.push(q.data); return { id: 22, ...q.data }; },
		},
		$queryRawUnsafe: async (sql, ...params) => { out.sql.push({ sql, params }); return [{ stale: 0 }]; },
		$executeRawUnsafe: (sql, ...params) => { out.sql.push({ sql, params }); return 1; },
		$transaction: async (list) => list,
	};
	const sleep = async (ms) => { out.sleeps.push(ms); };
	const collector = createPageCollector(BCC_PROFILE, { readBrand });
	const deps = {
		argv, env: { ...env, ...envExtra }, logger, now: () => CLOCK, baseUrl: config.baseUrl, brands, filterBrands, snapshotFileName, buildReportCsv, snapshotDir: '/snap', latestSnapshotName,
		validateSnapshot: (p) => validateSnapshot(p, { now: () => CLOCK, maxAgeHours: 72, maxPrice: config.maxPrice, thresholds: config.thresholds }),
		readFile: (f) => out.files[f], writeFile: (f, body) => { out.files[f] = body; },
		collect: ({ brands: selected, runId, sample }) => collector({ fetch, config, brands: selected, runId, logger, sample, sleep, random: () => 0, now: () => CLOCK }),
		getPrisma: () => { opened += 1; return prisma; },
		startRun: async (feed, opts) => { out.startRun.push([feed, opts]); return { id: 71, finish: async () => {} }; },
		ingest: (input) => createShopifyIngest(BCC_PROFILE)({ ...input, brands, thresholds: config.thresholds, logger }),
		archive: async (input) => ({ archived: false, reason: 'test', input }),
		leaseMinutes: 35,
		lock: { acquire: async (feed) => { out.lock.push(feed); return true; }, release: async (feed) => { out.lock.push(`release ${feed}`); } },
	};
	return { deps, out, opened: () => opened, brands };
}

const written = (out) => JSON.parse(out.sql.find((q) => q.sql.includes('UPDATE')).params[1]);
const fileNamed = (out, part) => out.files[Object.keys(out.files).find((f) => f.includes(part))];

test('only rows mapped with bcc_code are Big Country Customs brands', () => {
	const { brands } = setup();
	assert.deepStrictEqual(brands, [{ jjPrefix: 'MTK', brandName: 'MetalCloak', handle: 'metalcloak', skuPrefixes: [] }]);
});

test('a full run reads both search pages and writes the single-price matches under the Big Country Customs competitor', async () => {
	const { deps, out } = setup();
	const result = await runSeedBcc(deps);
	assert.strictEqual(result.exitCode, 0, result.error);
	assert.deepStrictEqual(out.urls, [`${BASE}/shop/search/?q=metalcloak`, `${BASE}/shop/search/?q=metalcloak&page=2`]);
	assert.deepStrictEqual(out.startRun[0], ['bcc', { sourceKind: 'api', sourceRef: BASE, startedBy: 'cron' }]);
	assert.deepStrictEqual(out.lock, ['bcc', 'release bcc']);
	assert.ok(out.sql.every((q) => q.params[0] === 21), 'every query is scoped by the Big Country Customs competitor id');
	assert.ok(out.sql.every((q) => !/DELETE/i.test(q.sql)), 'never a DELETE');
	const rows = written(out);
	assert.deepStrictEqual(rows.map((r) => r.product_sku).sort(), ['MTK-7043', 'MTK-B0320']);
	const byPart = Object.fromEntries(rows.map((r) => [r.competitor_sku, r]));
	assert.strictEqual(byPart['B0320'].competitor_price, 408.99);
	assert.strictEqual(byPart['B0320'].product_url, `${BASE}/product/2021-bronco-non-sasquatch-2-5-spacer-kit-metalcloak/`);
	assert.strictEqual(byPart['7043'].competitor_price, 146.99, 'the MetalCloak 7043, not the WARN one at 1.00');
	assert.ok(out.headers.every((h) => h['user-agent'] === 'JustJeepsPriceMonitor/1.0 (+ops@example.com)'), 'always the honest User-Agent');
	assert.ok(out.sleeps.length > 0 && out.sleeps.every((ms) => ms >= 5000), 'paced at 5 s or more');
});

test('a kit priced as a range is left out and counted, never written as one price', async () => {
	const { deps, out } = setup({ argv: ['--collect-only'] });
	await runSeedBcc(deps);
	const payload = JSON.parse(fileNamed(out, 'bcc-collect-'));
	assert.strictEqual(payload.collection.skippedCount, 23);
	assert.ok(payload.skipped.every((s) => s.reason === 'price-range'));
	assert.ok(payload.skipped.some((s) => s.competitorSku === 'A1255' && /\$5142\.99 to \$8653\.99/.test(s.detail)), 'the stray * of "*A1255" is dropped');
	assert.ok(!payload.items.some((i) => i.competitorSku === 'A1255'));
	assert.strictEqual(payload.items.length, 16);
	assert.strictEqual(payload.collection.invalidCount, 0, 'a range is not an invalid listing');
});

test('a card of another brand is dropped, never written as MetalCloak', async () => {
	const { deps, out } = setup({ argv: ['--collect-only'] });
	await runSeedBcc(deps);
	const payload = JSON.parse(fileNamed(out, 'bcc-collect-'));
	assert.strictEqual(payload.brandStats[0].foreign, 1);
	assert.ok(!payload.items.some((i) => i.price === 1));
});

test('the first real run creates the Big Country Customs competitor only after the guards', async () => {
	const { deps, out } = setup({ competitor: null });
	const result = await runSeedBcc(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, [{ name: 'Big Country Customs', website: 'https://www.bigcountrycustoms.com/' }]);
	assert.ok(out.sql.filter((q) => !q.sql.includes('stale')).every((q) => q.params[0] === 22));
});

test('a dry run on a missing competitor writes nothing and creates nothing', async () => {
	const { deps, out } = setup({ argv: ['--dry-run'], competitor: null });
	const result = await runSeedBcc(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(out.created, []);
	assert.deepStrictEqual(out.sql, []);
});

test('--collect-only never opens the database', async () => {
	const { deps, out, opened } = setup({ argv: ['--collect-only'] });
	const result = await runSeedBcc(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.strictEqual(opened(), 0);
	assert.deepStrictEqual(out.startRun, []);
});

test('a lasting 429 is waited out, then the run stops with nothing written', async () => {
	const tooMany = () => ({ status: 429, headers: new Headers({ 'retry-after': '60', 'content-type': 'text/plain' }), text: async () => 'rate limited' });
	const { deps, out } = setup({ answer: tooMany });
	const result = await runSeedBcc(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^BCC_(SOURCE_UNAVAILABLE|CANARY_FAILED)/);
	assert.ok(out.sleeps.includes(60000), 'Retry-After is honoured');
	assert.ok(out.urls.length <= 4, `stopped after ${out.urls.length} requests`);
	assert.deepStrictEqual(out.sql, []);
	assert.deepStrictEqual(out.created, []);
});

test('a challenge page stops the run and is never parsed', async () => {
	const challenge = () => html('<html><body>Verifying your connection <script src="/cdn-cgi/challenge-platform/x.js"></script></body></html>');
	const { deps, out } = setup({ answer: challenge });
	const result = await runSeedBcc({ ...deps, collect: (o) => deps.collect(o) });
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^BCC_CHALLENGED/);
	assert.deepStrictEqual(out.sql, []);
});

test('a failed second page drops the brand: no partial price list is written', async () => {
	const answer = (url) => (url.includes('page=2') ? { status: 500, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => 'boom' } : html(ROUTES['/shop/search/?q=metalcloak']()));
	const { deps, out } = setup({ answer });
	const result = await runSeedBcc(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.deepStrictEqual(out.sql, []);
});

test('a card with no SKU is invalid and reported, the run goes on', async () => {
	const noSku = '<article class="bcc-product-card"><h3 class="t"><a href="/product/no-sku/">No sku</a></h3><a aria-label="View x by Metal Cloak"></a>'
		+ '<div class="bcc-product-sku bcc-product-meta">SKU </div><div class="bcc-price-block "><div class="bcc-normal-price">$99.00</div></div></article>';
	const routes = { ...ROUTES, '/shop/search/?q=metalcloak&page=2': () => page2().replace('</div></main>', `${noSku}\n</div></main>`) };
	const { deps, out } = setup({ argv: ['--collect-only'], routes });
	const result = await runSeedBcc(deps);
	assert.strictEqual(result.exitCode, 0, result.error);
	const payload = JSON.parse(fileNamed(out, 'bcc-collect-'));
	assert.strictEqual(payload.collection.invalidCount, 1);
	assert.ok(out.logs.some((l) => l.includes('invalid sample') && l.includes('no-sku')));
});

test('a run over its request budget fails with nothing written (this store has no partial run)', async () => {
	const { deps, out } = setup({ envExtra: { BCC_MAX_REQUESTS: '1' } });
	const result = await runSeedBcc(deps);
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^BCC_CANARY_FAILED: .*brands failed/);
	assert.deepStrictEqual(out.sql, []);
});

test('a search with more pages than the cap is reported as page-cap, not ok', async () => {
	const { deps, out } = setup({ argv: ['--collect-only'], envExtra: { BCC_MAX_PAGES_PER_BRAND: '1' } });
	await runSeedBcc(deps);
	const payload = JSON.parse(fileNamed(out, 'bcc-collect-'));
	assert.strictEqual(payload.brandStats[0].status, 'page-cap');
	assert.strictEqual(payload.brandStats[0].pages, 1);
});

test('a busy lock answers with the Big Country Customs code', async () => {
	const { deps } = setup();
	const result = await runSeedBcc({ ...deps, lock: { acquire: async () => false, release: async () => {} } });
	assert.strictEqual(result.exitCode, 1);
	assert.match(result.error, /^BCC_BUSY: another Big Country Customs run holds the lock/);
});

test('a snapshot replay writes the same rows as the live run, with no request to the store', async () => {
	const first = setup({ argv: ['--collect-only'] });
	await runSeedBcc(first.deps);
	const payload = fileNamed(first.out, 'bcc-collect-');
	const { deps, out } = setup({ argv: ['--from-snapshot', '/snap/replay.json'] });
	out.files['/snap/replay.json'] = payload;
	const result = await runSeedBcc(deps);
	assert.strictEqual(result.exitCode, 0);
	assert.deepStrictEqual(written(out).map((r) => r.competitor_sku).sort(), ['7043', 'B0320']);
	assert.ok(!out.urls.length);
});

test('with no brand mapped, a live run is refused with BCC_NO_BRANDS; a replay is not', () => {
	assert.match(noBrandsMessage([], []), /^BCC_NO_BRANDS: no brand is mapped to Big Country Customs/);
	assert.strictEqual(noBrandsMessage([], ['--from-snapshot', '/x']), null);
	assert.strictEqual(noBrandsMessage([{ jjPrefix: 'MTK' }], []), null);
});
