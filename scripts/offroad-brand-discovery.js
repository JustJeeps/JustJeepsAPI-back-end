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
//   cache/           every good answer (and 404s of sampled collections), slimmed, so a rerun
//                    resumes and repeats no request; errors are never cached
// Exit codes: 0 done, 1 stopped (gate, 429, challenge, error), 2 partial (request budget).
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
const { compact, core } = require('../lib/competitors/shopify/brandMap');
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

const KNOWN_ARGS = ['--feed-pages', '--max-requests'];
// --name 5 and --name=5 both work; an unknown flag is an error, never ignored.
function numberArg(argv, name, fallback, min, max) {
	const flags = argv.slice(2).filter((a) => a.startsWith('--'));
	const unknown = flags.find((a) => !KNOWN_ARGS.includes(a.split('=')[0]));
	if (unknown) throw new Error(`unknown argument ${unknown}; known: ${KNOWN_ARGS.join(', ')}`);
	const inline = argv.find((a) => a.startsWith(`${name}=`));
	const i = argv.indexOf(name);
	const raw = inline ? inline.slice(name.length + 1) : i >= 0 ? argv[i + 1] : undefined;
	const value = raw === undefined ? fallback : Number(raw);
	if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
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
		// Any other HTTP error is thrown too, so it is never cached as an answer;
		// a 5xx is retried by the requester.
		if (verdict.kind === 'error') throw makeError(profile.code('HTTP_ERROR'), `${url} answered HTTP ${res.status}`, { status: res.status, retryable: res.status >= 500 });
		return { status: res.status, body: bodyText };
	};
}

const BUDGET = 'OFFROAD_DISCOVERY_BUDGET';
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

// A collection listed in the sitemap may still answer 404 on its JSON feed
// (unpublished, or not on that sales channel): it is an empty sample, which
// the rules reject, and the 404 is cached so a rerun does not ask again.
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

// Informational: a failed probe is logged, never cached.
async function probeVendorListing(run, readText, histogram) {
	const top = Object.entries(histogram).sort((a, b) => b[1] - a[1])[0];
	if (!top) return null;
	try {
		return await cached('vendor-probe', async () => {
			const answer = await run('vendor listing probe', () => readText(`/collections/vendors?q=${encodeURIComponent(top[0])}`));
			// Any /products/ link on the page counts, menus included: a hint only.
			return { vendor: top[0], status: answer.status, productLinksOnPage: (answer.body.match(/\/products\/[a-z0-9-]+/g) || []).length };
		});
	} catch (error) {
		if (error.code === BUDGET) throw error;
		return { vendor: top[0], error: error.message };
	}
}

// Fills feed as it reads, so a budget stop keeps the pages already read.
async function readFeed(run, client, pages, feed) {
	for (let page = 1; page <= pages; page += 1) {
		const body = await cached(`feed-${page}`, async () => ({ products: slimProducts((await run(`feed page ${page}`, () => client.fetchCollectionPage({ handle: 'all', page, limit: PAGE_SIZE }))).products) }));
		feed.histogram = vendorHistogram(body.products, feed.histogram);
		feed.read += body.products.length;
		if (body.products.length < PAGE_SIZE) return;
	}
}

function vendorRows(histogram) {
	const rows = vendorsPrefix.filter((r) => r.jj_prefix && r.brand_name);
	const label = (r) => `${r.brand_name} (${r.jj_prefix})`;
	const byCompact = new Map(rows.map((r) => [compact(r.brand_name), label(r)]));
	// Fallback without generic words: "SKYJACKER" for Skyjacker Suspension.
	const byCore = new Map(rows.map((r) => [core(r.brand_name), label(r)]));
	return Object.entries(histogram).sort((a, b) => b[1] - a[1]).map(([vendor, listings]) => ({
		Vendor: vendor, 'Listings in sample': listings, 'Our brand (same name)': byCompact.get(compact(vendor)) || byCore.get(core(vendor)) || '',
	}));
}

function reviewRows(decisions) {
	return decisions.filter((d) => d.status === 'review').map((d) => ({
		'Off-Road.ca collection': d.handle, Link: `${DEFAULTS.baseUrl}/collections/${d.handle}`, 'Top vendor there': `${d.vendor} (${Math.round(d.vendorShare * 100)}%)`,
		'Our brand': `${d.brandName} (${d.jjPrefix})`, 'Same brand? (yes/no)': '', Why: d.reason,
	}));
}

function writeOutputs({ handles, feed, decisions, vendorProbe, partial }) {
	const mapped = new Set(decisions.filter((d) => d.status !== 'rejected').map((d) => d.jjPrefix));
	const notFound = [...new Map(vendorsPrefix.filter((r) => r.jj_prefix && r.brand_name && !mapped.has(r.jj_prefix)).map((r) => [r.jj_prefix, r.brand_name]))];
	fs.writeFileSync(path.join(OUT_DIR, 'discovery.json'), JSON.stringify({ partial, handles: handles.length, feedListingsRead: feed.read, vendorProbe, decisions, notFound }, null, 1));
	const vendors = vendorRows(feed.histogram);
	fs.writeFileSync(path.join(OUT_DIR, 'vendors.csv'), toCsv(Object.keys(vendors[0] || { Vendor: '' }), vendors));
	fs.writeFileSync(path.join(OUT_DIR, 'proposal.txt'), `${proposalLines(decisions).join('\n')}\n`);
	const rows = reviewRows(decisions);
	fs.writeFileSync(path.join(OUT_DIR, 'team-review.csv'), toCsv(Object.keys(rows[0] || { 'Off-Road.ca collection': '' }), rows));
	const count = (s) => decisions.filter((d) => d.status === s).length;
	if (partial) logger.warn(`[offroad] PARTIAL: ${partial}`);
	logger.info(`[offroad] discovery: ${handles.length} collection handles, ${feed.read} feed listings, ${Object.keys(feed.histogram).length} vendors; ${decisions.length} candidates: auto=${count('auto')} review=${count('review')} rejected=${count('rejected')}; ${notFound.length} of our brands without a collection`);
	logger.info(`[offroad] outputs in ${OUT_DIR}`);
}

async function main() {
	const contactEmail = String(process.env.SCRAPER_CONTACT_EMAIL || '').trim();
	if (!contactEmail) throw new Error('SCRAPER_CONTACT_EMAIL is required: it identifies us in the User-Agent');
	// The feed stops at page 100 (25,000 listings), so more pages cannot be read.
	const feedPages = numberArg(process.argv, '--feed-pages', 40, 1, 100);
	const maxRequests = numberArg(process.argv, '--max-requests', 400, 4, 5000);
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
	// An index that lists no collection sitemap of this store (another origin,
	// an HTML page) is never cached: nothing below could be trusted.
	const index = await cached('sitemap-index', async () => {
		const answer = await run('sitemap index', () => readText('/sitemap.xml'));
		if (!sitemapPaths(answer.body, 'collections', DEFAULTS.baseUrl).length) throw new Error('the sitemap index lists no collection sitemap of off-road.ca: stop and check the site by hand');
		return answer;
	});
	await cached('collections-index-1', async () => ({ count: (await run('collections index page 1', () => client.fetchCollectionsIndex(1, PAGE_SIZE))).collections.length }));
	await cached('feed-1', async () => ({ products: slimProducts((await run('feed page 1', () => client.fetchCollectionPage({ handle: 'all', page: 1, limit: PAGE_SIZE }))).products) }));
	logger.info('[offroad] gate passed: sitemap index, collections index and the products feed answered');

	// 2 to 5. On the request budget, the outputs are still written for what
	// was read (exit 2), and a rerun with a larger --max-requests resumes from
	// the cache. Any other error stops the script with nothing written.
	const handles = new Set();
	const feed = { histogram: {}, read: 0 };
	const measures = {};
	let candidates = [];
	let vendorProbe = null;
	let partial = null;
	try {
		// 2. Collection handles from the collection sitemaps.
		for (const sitemap of sitemapPaths(index.body, 'collections', DEFAULTS.baseUrl)) {
			const page = await cached(`sitemap-${sitemap}`, async () => ({ handles: handlesFromSitemap((await run(`sitemap ${sitemap}`, () => readText(sitemap))).body) }));
			page.handles.forEach((h) => handles.add(h));
		}
		if (!handles.size) throw new Error('the collection sitemaps hold no collection handle: stop and check the site by hand');
		logger.info(`[offroad] ${handles.size} collection handles`);

		// 3. Vendor histogram from the all-products feed (page 1 came with the gate, from the cache).
		await readFeed(run, client, feedPages, feed);

		// 4. Page 1 of every brand-named collection.
		candidates = nameCandidates([...handles], vendorsPrefix);
		for (const handle of [...new Set(candidates.map((c) => c.handle))]) {
			const page = await samplePage(run, client, handle);
			measures[handle] = measureVendorSample(page.products, { maxPrice: DEFAULTS.maxPrice });
		}

		// 5. One probe of the vendor listing page, for the contingency of DD-024.
		vendorProbe = await probeVendorListing(run, readText, feed.histogram);
	} catch (error) {
		if (error.code !== BUDGET) throw error;
		partial = error.message;
	}
	const measured = candidates.filter((c) => measures[c.handle]);

	writeOutputs({ handles: [...handles], feed, decisions: decideAll(measured, measures), vendorProbe, partial });
	if (partial) process.exitCode = 2;
	logger.info(`[offroad] requests made this run: ${requester.stats().requests} (rate limited ${requester.stats().rateLimited}, challenged ${requester.stats().challenged})`);
}

module.exports = { main };

if (require.main === module) {
	main().catch((error) => {
		console.error(`[offroad] discovery STOPPED: ${error.message}`);
		process.exitCode = 1;
	});
}
