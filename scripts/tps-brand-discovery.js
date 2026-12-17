/* eslint-disable no-console */
// Read-only brand discovery for Truck Part Superstore (REQ-164, DD-025). Runs
// from the production server, paced like the nightly run, and never opens the
// database. Steps:
//   1. gate: collections index page 1 with our honest User-Agent; a 429 is
//      waited out once (Retry-After, capped), then it or a challenge stops the
//      script (ask Ricardo, never work around it)
//   2. the rest of the collections index (36 pages in December 2026), for
//      every collection's handle, title and product count
//   3. page 1 of every collection named like one of our brands in scope
//      (--scope v1: the brands mapped to MyTruckPoint; all: every brand), measured
// Writes, under prisma/seeds/logs/tps/discovery/ (TPS_DISCOVERY_DIR moves it):
//   discovery.json   candidates with their measure and decision, and our brands not found
//   proposal.txt     vendors_prefix.js lines of the auto brands (ds_ codes only); a partial
//                    run marks it "# PARTIAL" on the first line: rerun to the end before using it
//   team-review.csv  the brands a person must confirm
//   cache/           every good answer (and 404s of sampled collections), slimmed, so a rerun
//                    resumes and repeats no request; errors are never cached
// Pacing and retries come from TPS_* like the nightly run (config/tps.js); the
// cache keeps the answers until the folder is removed, so remove it for a fresh read.
// Exit codes: 0 done, 1 stopped (gate, 429, challenge, error), 2 partial (request budget).
// Nothing is written to the database or to vendors_prefix.js.
//
//   SCRAPER_CONTACT_EMAIL=... node scripts/tps-brand-discovery.js [--max-requests 160] [--scope v1|all]

const fs = require('fs');
const path = require('path');

const vendorsPrefix = require('../prisma/seeds/hard-code_data/vendors_prefix');
const { TPS_PROFILE } = require('../lib/competitors/tps/profile');
const { DEFAULTS, getTpsConfig } = require('../config/tps');
const { createShopifyClient } = require('../lib/competitors/shopify/shopifyClient');
const { createRequester } = require('../lib/competitors/shopify/requester');
const { createCookieJar } = require('../lib/competitors/shopify/cookieJar');
const { toCsv } = require('../lib/competitors/shopify/csv');
const { slimProducts } = require('../lib/competitors/offroad/discovery');
const { scopeRows, nameCandidates, measureSample, decideAll, proposalLines } = require('../lib/competitors/tps/discovery');

const PAGE_SIZE = 250;
// The index stopped at 36 pages in December 2026; past 80 something is wrong.
const MAX_INDEX_PAGES = 80;
const OUT_DIR = process.env.TPS_DISCOVERY_DIR || path.join(__dirname, '..', 'prisma', 'seeds', 'logs', 'tps', 'discovery');
const CACHE_DIR = path.join(OUT_DIR, 'cache');
const logger = { info: (m) => console.log(m), warn: (m) => console.warn(m), error: (m) => console.error(m) };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const profile = TPS_PROFILE;
const BUDGET = 'TPS_DISCOVERY_BUDGET';

const KNOWN_ARGS = ['--max-requests', '--scope'];
// --name 5 and --name=5 both work; an unknown flag is an error, never ignored.
function argValue(argv, name) {
	const flags = argv.slice(2).filter((a) => a.startsWith('--'));
	const unknown = flags.find((a) => !KNOWN_ARGS.includes(a.split('=')[0]));
	if (unknown) throw new Error(`unknown argument ${unknown}; known: ${KNOWN_ARGS.join(', ')}`);
	const inline = argv.find((a) => a.startsWith(`${name}=`));
	const i = argv.indexOf(name);
	return inline ? inline.slice(name.length + 1) : i >= 0 ? argv[i + 1] : undefined;
}

function numberArg(argv, name, fallback, min, max) {
	const raw = argValue(argv, name);
	const value = raw === undefined ? fallback : Number(raw);
	if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
	return value;
}

const safeName = (name) => name.replace(/[^a-zA-Z0-9_.-]+/g, '_');
async function cached(name, fetchFn) {
	const file = path.join(CACHE_DIR, `${safeName(name)}.json`);
	if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
	const value = await fetchFn();
	// Written whole: a kill mid-write must not leave a broken cache entry.
	fs.writeFileSync(`${file}.tmp`, JSON.stringify(value));
	fs.renameSync(`${file}.tmp`, file);
	return value;
}

function budgeted(requester, maxRequests) {
	return (label, fn) => {
		if (requester.stats().requests >= maxRequests) {
			const error = new Error(`stopped at --max-requests ${maxRequests} before ${label}; rerun to resume from the cache`);
			error.code = BUDGET;
			throw error;
		}
		return requester.run(label, fn);
	};
}

const slimCollections = (list) => (list || []).map((c) => ({ handle: c.handle, title: c.title, products_count: c.products_count }));
const indexPage = (run, client, page) => cached(`index-${page}`, async () => ({ collections: slimCollections((await run(`collections index page ${page}`, () => client.fetchCollectionsIndex(page, PAGE_SIZE))).collections) }));

// Fills collections as it reads, so a budget stop keeps the pages already read.
async function readIndex(run, client, collections) {
	for (let page = 1; page <= MAX_INDEX_PAGES; page += 1) {
		const body = await indexPage(run, client, page);
		collections.push(...body.collections);
		if (body.collections.length < PAGE_SIZE) return;
	}
	throw new Error(`the collections index has more than ${MAX_INDEX_PAGES} pages: stop and check the site by hand`);
}

// A collection in the index may still answer 404 on its JSON feed: it is an
// empty sample, which the rules reject, and the 404 is cached.
async function samplePage(run, client, handle) {
	return cached(`page1-${handle}`, async () => {
		try {
			return { products: slimProducts((await run(`sample ${handle}`, () => client.fetchCollectionPage({ handle, page: 1, limit: PAGE_SIZE }))).products) };
		} catch (error) {
			if (error.code === profile.code('NOT_FOUND')) return { products: [], notFound: true };
			throw error;
		}
	});
}

const percent = (ratio) => `${Math.round(ratio * 100)}%`;
function reviewRows(decisions) {
	return decisions.filter((d) => d.status === 'review' || d.status === 'flagged').map((d) => ({
		'Truck Part Superstore collection': d.handle, Link: `${DEFAULTS.baseUrl}/collections/${d.handle}`, 'Their count': d.productsCount,
		'Listed on page 1': d.products, 'Top vendor there': `${d.vendor} (${percent(d.vendorShare)})`, 'Our brand': `${d.brandName} (${d.jjPrefix})`,
		'Same brand? (yes/no)': '', Why: d.reason,
	}));
}

// A partial run has not measured every candidate, so the rival checks of
// decideAll did not see them all: its proposal is marked, and no brand is
// reported as missing yet.
function writeOutputs({ rows, collections, decisions, partial }) {
	const found = new Set(decisions.filter((d) => d.status !== 'rejected').map((d) => d.jjPrefix));
	const notFound = partial ? null : [...new Map(rows.filter((r) => !found.has(r.jj_prefix)).map((r) => [r.jj_prefix, r.brand_name]))];
	fs.writeFileSync(path.join(OUT_DIR, 'discovery.json'), JSON.stringify({ partial, collections: collections.length, decisions, notFound }, null, 1));
	const header = partial ? [`# PARTIAL (${partial}): do not paste these lines yet`] : [];
	fs.writeFileSync(path.join(OUT_DIR, 'proposal.txt'), `${[...header, ...proposalLines(decisions)].join('\n')}\n`);
	const review = reviewRows(decisions);
	fs.writeFileSync(path.join(OUT_DIR, 'team-review.csv'), toCsv(Object.keys(review[0] || { 'Truck Part Superstore collection': '' }), review));
	const count = (s) => decisions.filter((d) => d.status === s).length;
	const pages = decisions.filter((d) => d.status === 'auto').reduce((n, d) => n + Math.ceil(d.productsCount / PAGE_SIZE), 0);
	if (partial) logger.warn(`[tps] PARTIAL: ${partial}`);
	logger.info(`[tps] discovery: ${collections.length} collections; ${decisions.length} candidates: auto=${count('auto')} review=${count('review')} flagged=${count('flagged')} rejected=${count('rejected')}; ${notFound ? notFound.length : 'unknown (partial)'} of our brands in scope without a collection`);
	logger.info(`[tps] auto brands need about ${pages} pages a run (${Math.round((pages * (DEFAULTS.requestDelayMs + DEFAULTS.jitterMs / 2)) / 60000)} min at the default pacing)`);
	logger.info(`[tps] outputs in ${OUT_DIR}`);
}

async function main() {
	const config = getTpsConfig(process.env);
	const maxRequests = numberArg(process.argv, '--max-requests', 160, 2, 5000);
	const rows = scopeRows(vendorsPrefix, argValue(process.argv, '--scope') || 'v1');
	fs.mkdirSync(CACHE_DIR, { recursive: true });
	const client = createShopifyClient({ fetch, baseUrl: config.baseUrl, userAgent: config.userAgent, timeoutMs: config.timeoutMs, jar: createCookieJar(), profile });
	const requester = createRequester({
		sleep, delayMs: config.requestDelayMs, jitterMs: config.jitterMs, maxAttempts: config.maxAttempts,
		backoffMs: config.backoffMs, retryAfterCapMs: config.retryAfterCapMs, challengeRetryDelayMs: config.challengeRetryDelayMs, logger, profile,
	});
	const run = budgeted(requester, maxRequests);

	// 1. Gate: any failure here ends the script before anything else is read.
	const first = await indexPage(run, client, 1);
	if (!first.collections.length) throw new Error('collections index page 1 is empty: stop and check the site by hand');
	logger.info('[tps] gate passed: the collections index answered');

	// 2 and 3. On the request budget, the outputs are still written for what
	// was read (exit 2), and a rerun resumes from the cache. Any other error
	// stops the script with nothing written.
	const collections = [];
	const measures = {};
	let candidates = [];
	let partial = null;
	try {
		await readIndex(run, client, collections);
		candidates = nameCandidates(collections, rows);
		const mtpPrefixes = new Map(rows.map((r) => [r.jj_prefix, r.mytruckpoint_sku_prefixes || []]));
		for (const c of candidates) {
			if (measures[c.handle]) continue;
			const page = await samplePage(run, client, c.handle);
			measures[c.handle] = measureSample(page.products, { mytruckpointPrefixes: mtpPrefixes.get(c.jjPrefix) });
		}
	} catch (error) {
		if (error.code !== BUDGET) throw error;
		partial = error.message;
	}
	if (!collections.length) collections.push(...first.collections);
	const measured = candidates.filter((c) => measures[c.handle]);
	writeOutputs({ rows, collections, decisions: decideAll(measured, measures), partial });
	if (partial) process.exitCode = 2;
	logger.info(`[tps] requests made this run: ${requester.stats().requests} (rate limited ${requester.stats().rateLimited}, challenged ${requester.stats().challenged})`);
}

module.exports = { main };

if (require.main === module) {
	main().catch((error) => {
		console.error(`[tps] discovery STOPPED: ${error.message}`);
		process.exitCode = 1;
	});
}
