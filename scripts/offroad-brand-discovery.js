/* eslint-disable no-console */
// Read-only brand discovery for off-road.ca (REQ-161, DD-024). Runs from the
// production server only (the store rate limits other addresses), slowly, and
// never opens the database. Steps:
//   1. gate: the sitemap index, one collections index page and one page of
//      the all-products feed, with our honest User-Agent; any 429 or
//      challenge stops the script (ask Ricardo, never work around it)
//   2. the collection sitemaps, for every collection handle
//   3. pages of the all-products feed, for a vendor histogram
//   4. page 1 of every collection named like one of our brands, measured
//   5. one probe of the vendor listing page (is a vendor source possible?)
// Writes, under prisma/seeds/logs/offroad/discovery/:
//   discovery.json   candidates with their measure and decision, vendors, our brands not found
//   vendors.csv      every vendor of the feed sample, with our brand when the name is the same
//   proposal.txt     vendors_prefix.js lines of the auto brands (prefixes come from the preview)
//   team-review.csv  the brands a person must confirm
//   cache/           every response, slimmed, so a rerun resumes and repeats no request
// Nothing is written to the database or to vendors_prefix.js.
//
//   SCRAPER_CONTACT_EMAIL=... node scripts/offroad-brand-discovery.js [--feed-pages 40] [--max-requests 400]

const fs = require('fs');
const path = require('path');

const vendorsPrefix = require('../prisma/seeds/hard-code_data/vendors_prefix');
const { OFFROAD_PROFILE } = require('../lib/competitors/offroad/profile');
const { DEFAULTS } = require('../config/offroad');
const { createShopifyClient, makeError } = require('../lib/competitors/shopify/shopifyClient');
const { createRequester } = require('../lib/competitors/shopify/requester');
const { createCookieJar } = require('../lib/competitors/shopify/cookieJar');
const { classifyResponse } = require('../lib/competitors/shopify/challenge');
const { compact } = require('../lib/competitors/shopify/brandMap');
const { toCsv } = require('../lib/competitors/shopify/csv');
const {
	sitemapPaths, handlesFromSitemap, nameCandidates, vendorHistogram, measureVendorSample, decideAll, proposalLines, slimProducts,
} = require('../lib/competitors/offroad/discovery');

const PAGE_SIZE = 250;
// OFFROAD_DISCOVERY_DIR moves the output (tests); the default is the host volume in production.
const OUT_DIR = process.env.OFFROAD_DISCOVERY_DIR || path.join(__dirname, '..', 'prisma', 'seeds', 'logs', 'offroad', 'discovery');
const CACHE_DIR = path.join(OUT_DIR, 'cache');
const logger = { info: (m) => console.log(m), warn: (m) => console.warn(m), error: (m) => console.error(m) };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const profile = OFFROAD_PROFILE;

function numberArg(argv, name, fallback, min) {
	const i = argv.indexOf(name);
	const value = i >= 0 ? Number(argv[i + 1]) : fallback;
	if (!Number.isFinite(value) || value < min) throw new Error(`${name} must be ${min} or more`);
	return value;
}

const safeName = (name) => name.replace(/[^a-zA-Z0-9_.-]+/g, '_');
async function cached(name, fetchFn) {
	const file = path.join(CACHE_DIR, `${safeName(name)}.json`);
	if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
	const value = await fetchFn();
	fs.writeFileSync(file, JSON.stringify(value));
	return value;
}

// XML pages (sitemaps) and the vendor probe are not JSON, which the shared
// client only reads for the brand page; this reads them with the same
// headers and the same challenge and rate-limit verdicts.
function createTextReader(userAgent) {
	return async (pathname) => {
		const url = `${DEFAULTS.baseUrl}${pathname}`;
		let res;
		let bodyText;
		try {
			res = await fetch(url, { headers: { 'user-agent': userAgent, accept: 'application/xml,text/html' }, signal: AbortSignal.timeout(DEFAULTS.timeoutMs) });
			bodyText = await res.text();
		} catch (err) {
			throw makeError(profile.code('FETCH_FAILED'), `${url}: ${err.message}`, { retryable: true });
		}
		const verdict = classifyResponse({ status: res.status, headers: res.headers, bodyText, expectJson: false });
		if (verdict.kind === 'rate-limited') throw makeError(profile.code('RATE_LIMITED'), `${url} answered HTTP 429`, { status: 429, retryable: true, retryAfterMs: verdict.retryAfterMs });
		if (verdict.kind === 'challenge') throw makeError(profile.code('CHALLENGED'), `${url}: ${verdict.reason}`, { status: res.status });
		return { status: res.status, body: bodyText };
	};
}

function budgeted(requester, maxRequests) {
	return (label, fn) => {
		if (requester.stats().requests >= maxRequests) throw new Error(`stopped at --max-requests ${maxRequests} before ${label}; rerun to resume from the cache`);
		return requester.run(label, fn);
	};
}

async function readFeed(run, client, pages) {
	let histogram = {};
	let read = 0;
	for (let page = 1; page <= pages; page += 1) {
		const body = await cached(`feed-${page}`, async () => ({ products: slimProducts((await run(`feed page ${page}`, () => client.fetchCollectionPage({ handle: 'all', page, limit: PAGE_SIZE }))).products) }));
		histogram = vendorHistogram(body.products, histogram);
		read += body.products.length;
		if (body.products.length < PAGE_SIZE) break;
	}
	return { histogram, read };
}

function vendorRows(histogram) {
	const ours = new Map(vendorsPrefix.filter((r) => r.jj_prefix && r.brand_name).map((r) => [compact(r.brand_name), `${r.brand_name} (${r.jj_prefix})`]));
	return Object.entries(histogram).sort((a, b) => b[1] - a[1]).map(([vendor, listings]) => ({ Vendor: vendor, 'Listings in sample': listings, 'Our brand (same name)': ours.get(compact(vendor)) || '' }));
}

function reviewRows(decisions) {
	return decisions.filter((d) => d.status === 'review').map((d) => ({
		'Off-Road.ca collection': d.handle, Link: `${DEFAULTS.baseUrl}/collections/${d.handle}`, 'Top vendor there': `${d.vendor} (${Math.round(d.vendorShare * 100)}%)`,
		'Our brand': `${d.brandName} (${d.jjPrefix})`, 'Same brand? (yes/no)': '', Why: d.reason,
	}));
}

function writeOutputs({ handles, feed, decisions, vendorProbe }) {
	const mapped = new Set(decisions.filter((d) => d.status !== 'rejected').map((d) => d.jjPrefix));
	const notFound = [...new Map(vendorsPrefix.filter((r) => r.jj_prefix && r.brand_name && !mapped.has(r.jj_prefix)).map((r) => [r.jj_prefix, r.brand_name]))];
	fs.writeFileSync(path.join(OUT_DIR, 'discovery.json'), JSON.stringify({ handles: handles.length, feedListingsRead: feed.read, vendorProbe, decisions, notFound }, null, 1));
	const vendors = vendorRows(feed.histogram);
	fs.writeFileSync(path.join(OUT_DIR, 'vendors.csv'), toCsv(Object.keys(vendors[0] || { Vendor: '' }), vendors));
	fs.writeFileSync(path.join(OUT_DIR, 'proposal.txt'), `${proposalLines(decisions).join('\n')}\n`);
	const rows = reviewRows(decisions);
	fs.writeFileSync(path.join(OUT_DIR, 'team-review.csv'), toCsv(Object.keys(rows[0] || { 'Off-Road.ca collection': '' }), rows));
	const count = (s) => decisions.filter((d) => d.status === s).length;
	logger.info(`[offroad] discovery: ${handles.length} collection handles, ${feed.read} feed listings, ${Object.keys(feed.histogram).length} vendors; ${decisions.length} candidates: auto=${count('auto')} review=${count('review')} rejected=${count('rejected')}; ${notFound.length} of our brands without a collection`);
	logger.info(`[offroad] outputs in ${OUT_DIR}`);
}

async function main() {
	const contactEmail = String(process.env.SCRAPER_CONTACT_EMAIL || '').trim();
	if (!contactEmail) throw new Error('SCRAPER_CONTACT_EMAIL is required: it identifies us in the User-Agent');
	const feedPages = numberArg(process.argv, '--feed-pages', 40, 1);
	const maxRequests = numberArg(process.argv, '--max-requests', 400, 3);
	fs.mkdirSync(CACHE_DIR, { recursive: true });
	const userAgent = `JustJeepsPriceMonitor/1.0 (+${contactEmail})`;
	const client = createShopifyClient({ fetch, baseUrl: DEFAULTS.baseUrl, userAgent, timeoutMs: DEFAULTS.timeoutMs, jar: createCookieJar(), profile });
	const requester = createRequester({
		sleep, delayMs: DEFAULTS.requestDelayMs, jitterMs: DEFAULTS.jitterMs, maxAttempts: DEFAULTS.maxAttempts,
		backoffMs: DEFAULTS.backoffMs, retryAfterCapMs: DEFAULTS.retryAfterCapMs, challengeRetryDelayMs: DEFAULTS.challengeRetryDelayMs, logger, profile,
	});
	const run = budgeted(requester, maxRequests);
	const readText = createTextReader(userAgent);

	// 1. Gate: any failure here ends the script before anything else is read.
	const index = await cached('sitemap-index', () => run('sitemap index', () => readText('/sitemap.xml')));
	await cached('collections-index-1', async () => ({ count: (await run('collections index page 1', () => client.fetchCollectionsIndex(1, PAGE_SIZE))).collections.length }));
	await cached('feed-1', async () => ({ products: slimProducts((await run('feed page 1', () => client.fetchCollectionPage({ handle: 'all', page: 1, limit: PAGE_SIZE }))).products) }));
	logger.info('[offroad] gate passed: sitemap index, collections index and the products feed answered');

	// 2. Collection handles from the collection sitemaps.
	const handles = new Set();
	for (const sitemap of sitemapPaths(index.body, 'collections', DEFAULTS.baseUrl)) {
		const page = await cached(`sitemap-${sitemap}`, async () => ({ handles: handlesFromSitemap((await run(`sitemap ${sitemap}`, () => readText(sitemap))).body) }));
		page.handles.forEach((h) => handles.add(h));
	}
	logger.info(`[offroad] ${handles.size} collection handles`);

	// 3. Vendor histogram from the all-products feed (page 1 came with the gate, from the cache).
	const feed = await readFeed(run, client, feedPages);

	// 4. Page 1 of every brand-named collection.
	const candidates = nameCandidates([...handles], vendorsPrefix);
	const measures = {};
	for (const handle of [...new Set(candidates.map((c) => c.handle))]) {
		const page = await cached(`page1-${handle}`, async () => ({ products: slimProducts((await run(`sample ${handle}`, () => client.fetchCollectionPage({ handle, page: 1, limit: PAGE_SIZE }))).products) }));
		measures[handle] = measureVendorSample(page.products, { maxPrice: DEFAULTS.maxPrice });
	}

	// 5. One probe of the vendor listing page, for the contingency of DD-024.
	const topVendor = Object.entries(feed.histogram).sort((a, b) => b[1] - a[1])[0];
	const vendorProbe = topVendor
		? await cached('vendor-probe', async () => {
			const answer = await run('vendor listing probe', () => readText(`/collections/vendors?q=${encodeURIComponent(topVendor[0])}`));
			return { vendor: topVendor[0], status: answer.status, productLinks: (answer.body.match(/\/products\/[a-z0-9-]+/g) || []).length };
		})
		: null;

	writeOutputs({ handles: [...handles], feed, decisions: decideAll(candidates, measures), vendorProbe });
	logger.info(`[offroad] requests made this run: ${requester.stats().requests} (rate limited ${requester.stats().rateLimited}, challenged ${requester.stats().challenged})`);
}

module.exports = { main };

if (require.main === module) {
	main().catch((error) => {
		console.error(`[offroad] discovery STOPPED: ${error.message}`);
		process.exitCode = 1;
	});
}
