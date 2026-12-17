// The Truck Part Superstore discovery end to end (REQ-164, DD-025): the real
// script over a fake store, in a temporary folder, with the real
// vendors_prefix.js (scope v1 = the brands mapped to MyTruckPoint). No network,
// no database, no waiting (timers run at once).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = 'https://www.truckpartsuperstore.ca';
const product = (handle, vendor, sku) => ({ id: handle, handle, vendor, body_html: '<p>x</p>', variants: [{ id: 1, sku, price: '100.00', available: true }] });
const filler = (n) => Array.from({ length: n }, (_, i) => ({ handle: `part-type-${i}`, title: `Part Type ${i}`, products_count: 3 }));
const INDEX = {
	1: filler(250),
	2: [
		{ handle: 'warn', title: 'Warn', products_count: 812 },
		{ handle: 'bilstein', title: 'Bilstein', products_count: 2400 },
		{ handle: 'ebc-brakes', title: 'EBC Brakes', products_count: 29910 },
		{ handle: 'rough-country', title: 'Rough Country', products_count: 5000 },
	],
};
const PAGES = {
	'/collections/warn/products.json': { products: [product('a', 'Warn', 'ds_BCSQ_100970'), product('b', 'Warn', 'ds_BCSQ_101255')] },
	'/collections/bilstein/products.json': { products: [product('c', 'Bilstein', 'ds_BBGL_24-1'), product('d', 'Skyjacker', 'ds_SKYJ_1')] },
	'/collections/ebc-brakes/products.json': { products: [product('e', 'EBC Brakes', 'ds_EBCB_1')] },
};

async function runDiscovery(t, { answer = {}, argv = [], dir = null } = {}) {
	const folder = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'tps-discovery-'));
	const saved = { fetch: global.fetch, setTimeout: global.setTimeout, email: process.env.SCRAPER_CONTACT_EMAIL, dir: process.env.TPS_DISCOVERY_DIR, log: console.log, warn: console.warn, argv: process.argv, exitCode: process.exitCode };
	t.after(() => {
		Object.assign(global, { fetch: saved.fetch, setTimeout: saved.setTimeout });
		Object.assign(console, { log: saved.log, warn: saved.warn });
		process.argv = saved.argv;
		process.exitCode = saved.exitCode;
		if (saved.email === undefined) delete process.env.SCRAPER_CONTACT_EMAIL; else process.env.SCRAPER_CONTACT_EMAIL = saved.email;
		if (saved.dir === undefined) delete process.env.TPS_DISCOVERY_DIR; else process.env.TPS_DISCOVERY_DIR = saved.dir;
		if (!dir) fs.rmSync(folder, { recursive: true, force: true });
	});
	const requests = [];
	global.fetch = async (url, init) => {
		const { pathname, searchParams } = new URL(url);
		requests.push({ url, agent: init.headers['user-agent'] });
		if (answer[pathname]) return answer[pathname]();
		const body = pathname === '/collections.json' ? { collections: INDEX[searchParams.get('page')] || [] } : PAGES[pathname];
		if (!body) return { status: 404, headers: new Headers({ 'content-type': 'application/json' }), text: async () => '{"errors":"Not Found"}' };
		return { status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(body) };
	};
	global.setTimeout = (fn) => { fn(); return 0; };
	console.log = () => {};
	console.warn = () => {};
	process.argv = ['node', 'discovery', ...argv];
	process.exitCode = undefined;
	process.env.SCRAPER_CONTACT_EMAIL = 'ops@example.com';
	process.env.TPS_DISCOVERY_DIR = folder;
	const discoveryPath = require.resolve('../../scripts/tps-brand-discovery');
	delete require.cache[discoveryPath];
	let error = null;
	try {
		await require(discoveryPath).main();
	} catch (err) {
		error = err;
	}
	return { dir: folder, requests, error, exitCode: process.exitCode };
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('discovery reads the whole index and page 1 of the v1 brands, politely, and proposes WARN', async (t) => {
	const { dir, requests, error, exitCode } = await runDiscovery(t);
	assert.strictEqual(error, null);
	assert.strictEqual(exitCode, undefined);
	const out = readJson(path.join(dir, 'discovery.json'));
	const byHandle = Object.fromEntries(out.decisions.map((d) => [d.handle, d]));
	assert.strictEqual(out.collections, 254);
	assert.strictEqual(byHandle.warn.status, 'auto');
	assert.strictEqual(byHandle.warn.sameAsMytruckpoint, true);
	assert.strictEqual(byHandle.bilstein.status, 'review', 'half Skyjacker on page 1');
	assert.strictEqual(byHandle['ebc-brakes'].status, 'flagged', 'over the 25,000 listing cap');
	assert.ok(!byHandle['rough-country'], 'Rough Country is not mapped to MyTruckPoint, so it is out of v1');
	assert.match(fs.readFileSync(path.join(dir, 'proposal.txt'), 'utf8'), /^WAR: tps_code: "warn", tps_sku_prefixes: \["DS_BCSQ_"\]$/m);
	const review = fs.readFileSync(path.join(dir, 'team-review.csv'), 'utf8');
	assert.match(review, /bilstein/);
	assert.match(review, /ebc-brakes/);
	assert.ok(requests.every((r) => r.url.startsWith(`${BASE}/`) && r.agent === 'JustJeepsPriceMonitor/1.0 (+ops@example.com)'));
	assert.ok(!requests.some((r) => /sort_by|filter|sitemap_products/.test(r.url)));
	assert.ok(out.notFound.length > 0, 'our v1 brands without a collection are listed');
	assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['cache', 'discovery.json', 'proposal.txt', 'team-review.csv']);
});

test('--scope all adds our brands that are not mapped to MyTruckPoint', async (t) => {
	const { dir, error } = await runDiscovery(t, { argv: ['--scope', 'all'] });
	assert.strictEqual(error, null);
	assert.ok(readJson(path.join(dir, 'discovery.json')).decisions.some((d) => d.handle === 'rough-country'));
});

test('the request budget stops with exit 2 and the outputs; a rerun resumes from the cache', async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tps-discovery-resume-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const first = await runDiscovery(t, { argv: ['--max-requests', '3'], dir });
	assert.strictEqual(first.exitCode, 2);
	const partial = readJson(path.join(dir, 'discovery.json'));
	assert.match(partial.partial, /--max-requests 3/);
	assert.strictEqual(partial.notFound, null, 'brands not sampled yet are not reported as missing');
	assert.match(fs.readFileSync(path.join(dir, 'proposal.txt'), 'utf8'), /^# PARTIAL/, 'a partial proposal says so on its first line');
	const second = await runDiscovery(t, { dir });
	assert.strictEqual(second.exitCode, undefined);
	assert.ok(!second.requests.some((r) => first.requests.some((f) => f.url === r.url)), 'no request is repeated');
	assert.strictEqual(readJson(path.join(dir, 'discovery.json')).partial, null);
	assert.doesNotMatch(fs.readFileSync(path.join(dir, 'proposal.txt'), 'utf8'), /PARTIAL/);
	assert.ok(!fs.readdirSync(path.join(dir, 'cache')).some((f) => f.endsWith('.tmp')), 'cache files are written whole');
});

test('a 429 on the gate stops the script with nothing written; an unknown flag is an error', async (t) => {
	const tooMany = () => ({ status: 429, headers: new Headers({ 'retry-after': '60', 'content-type': 'text/plain' }), text: async () => 'slow down' });
	const { dir, error } = await runDiscovery(t, { answer: { '/collections.json': tooMany } });
	assert.match(error.message, /429/);
	assert.ok(!fs.existsSync(path.join(dir, 'discovery.json')));
	const bad = await runDiscovery(t, { argv: ['--max-pages', '3'] });
	assert.match(bad.error.message, /unknown argument --max-pages/);
});
