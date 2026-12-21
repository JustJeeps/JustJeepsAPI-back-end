// Shopify competitor collector (DD-021, DD-022): crawls the Shopify collection
// of every mapped brand (/collections/<handle>/products.json, 250 per page) one
// request at a time, and returns payload v1 for the ingest. Pure: fetch, sleep,
// clock and random are injected, and nothing here touches the database. The
// store profile gives the error codes, the log tag, the payload source, the
// index length it trusts and the purity rule.
//
// The whole-store /products.json stops at 25,000 products and the catalogs are
// larger, so brand collections are the only complete path. A collection can
// hold another brand's products: the purity rule drops them, and a brand where
// they pass 25% is dropped whole and counted as failed (the handle may point
// at a category). 5% was too tight: one house-brand product in an 8-product
// collection (dana-spicer) silently emptied the brand on every run.

const { createShopifyClient } = require('./shopifyClient');
const { createRequester } = require('./requester');
const { createCookieJar } = require('./cookieJar');
const { normalizeProduct, dedupeItems } = require('./normalize');
const { purityRule } = require('./purity');
const { checkCollection } = require('./canaries');

const SCHEMA_VERSION = 1;
const INDEX_PAGE_SIZE = 250;
const SHORT_RATIO = 0.9;
const SAMPLE_LIMIT = 25;
const BUDGET = Symbol('budget');

class CompetitorCollectError extends Error {
	constructor(code, message, failures = []) {
		super(`${code}: ${message}`);
		this.code = code;
		this.failures = failures;
	}
}

function createGuard({ requester, config, now, startedAt, logger, profile }) {
	const { code, tag } = profile;
	const counters = { failedRequests: 0, consecutiveFailures: 0 };
	const failures = [];
	let partial = false;
	const overBudget = () => requester.stats().requests >= config.maxRequests
		|| now().getTime() - startedAt.getTime() > config.maxRunMinutes * 60 * 1000;

	async function request(label, fn) {
		if (overBudget()) {
			partial = true;
			return BUDGET;
		}
		try {
			const value = await requester.run(label, fn);
			counters.consecutiveFailures = 0;
			return { value };
		} catch (error) {
			if (error.code === code('CHALLENGED')) {
				throw new CompetitorCollectError(code('CHALLENGED'), `${label}: the site answered with a Cloudflare challenge; nothing was written`);
			}
			counters.failedRequests += 1;
			counters.consecutiveFailures += 1;
			if (failures.length < SAMPLE_LIMIT) failures.push({ label, code: error.code || code('REQUEST_FAILED'), status: error.status ?? null, message: error.message });
			logger.warn(`${tag} step=fetch ${label} code=${error.code || '-'} status=${error.status ?? '-'} message="${error.message}"`);
			if (counters.consecutiveFailures >= config.consecutiveFailureLimit) {
				throw new CompetitorCollectError(code('SOURCE_UNAVAILABLE'), `${config.consecutiveFailureLimit} consecutive requests failed; last: ${error.code} ${error.message}`, failures);
			}
			return { error };
		}
	}

	return { request, counters, failures, isPartial: () => partial };
}

async function loadIndex({ client, guard, logger, profile }) {
	const { tag, maxIndexPages } = profile;
	const counts = new Map();
	for (let page = 1; page <= maxIndexPages; page += 1) {
		const result = await guard.request(`index page ${page}`, () => client.fetchCollectionsIndex(page, INDEX_PAGE_SIZE));
		if (result === BUDGET || result.error) {
			logger.warn(`${tag} collections index incomplete: handles are not checked against it`);
			return null;
		}
		for (const c of result.value.collections) counts.set(c.handle, Number(c.products_count) || 0);
		if (result.value.collections.length < INDEX_PAGE_SIZE) return counts;
	}
	// Every page was full, so the index may go on: calling a brand missing on
	// a cut list would fail it for nothing.
	logger.warn(`${tag} collections index has more than ${maxIndexPages} pages: handles are not checked against it`);
	return null;
}

const emptyStats = (brand, expectedCount) => ({
	jjPrefix: brand.jjPrefix, handle: brand.handle, expectedCount, pages: 0, products: 0, variants: 0,
	items: 0, invalid: 0, foreign: 0, dominantVendor: '', status: 'ok',
});

const errorStatus = (profile, code) => (code === profile.code('PAGE_CAP') ? 'page-cap' : code === profile.code('NOT_FOUND') ? 'missing-handle' : 'failed');

async function crawlBrand({ brand, client, guard, config, maxPages, expectedCount, sampled, profile }) {
	const stats = emptyStats(brand, expectedCount);
	const seen = new Set();
	// Only the vendor text of each product is kept: a 20,000-product brand held
	// as whole Shopify objects would weigh on the 2 GB container for nothing.
	const vendorLabels = [];
	const items = [];
	const invalid = [];
	for (let page = 1; page <= maxPages; page += 1) {
		const result = await guard.request(`brand ${brand.handle} page ${page}`, () => client.fetchCollectionPage({ handle: brand.handle, page, limit: config.pageSize }));
		if (result === BUDGET) return { stats: { ...stats, pages: page - 1, status: 'over-budget' }, items: [], invalid };
		if (result.error) {
			const status = errorStatus(profile, result.error.code);
			// A failed page in the middle loses part of the brand: drop the brand
			// rather than write a partial price list. The page cap keeps what came.
			if (status !== 'page-cap' || page === 1) return { stats: { ...stats, pages: page - 1, status }, items: [], invalid };
			stats.status = 'page-cap';
			break;
		}
		stats.pages = page;
		for (const product of result.value.products.filter((p) => !seen.has(p.id))) {
			seen.add(product.id);
			vendorLabels.push(product.vendor);
			const normalized = normalizeProduct(product, { baseUrl: config.baseUrl, maxPrice: config.maxPrice });
			stats.variants += (product.variants || []).length;
			items.push(...normalized.items.map((i) => ({ ...i, jjPrefix: brand.jjPrefix, handle: brand.handle })));
			invalid.push(...normalized.invalid.map((i) => ({ ...i, handle: brand.handle })));
		}
		if (result.value.products.length < config.pageSize) break;
		// The last allowed page came back full: there may be more products. A
		// sample stops early on purpose; a full run says so.
		if (page === maxPages && !sampled) stats.status = 'page-cap';
	}
	const counted = { ...stats, products: vendorLabels.length, invalid: invalid.length };
	if (!vendorLabels.length) return { stats: { ...counted, status: 'empty' }, items: [], invalid };

	const { kept, foreign, impure, stats: purityStats } = purityRule(profile.purity)(items, vendorLabels, brand, { maxForeignShare: profile.maxForeignShare });
	let status = counted.status;
	if (impure) status = 'impure';
	else if (status === 'ok' && expectedCount && vendorLabels.length < expectedCount * SHORT_RATIO) status = 'short';
	return { stats: { ...counted, ...purityStats, foreign, items: kept.length, status }, items: kept, invalid };
}

// Mixed collections (DD-024): a store whose brands mostly have no collection
// of their own lists them in collections of many brands (off-road.ca vehicle
// pages). Each product goes to one of our brands by its vendor text (assign
// returns a jj_prefix, or null and the product is counted as unassigned). A
// product already taken from an earlier mixed collection is skipped; ids are
// only claimed once a collection is read whole, so a failed collection never
// hides its products from a later one. A failed page drops the collection.
async function crawlMixed({ handle, client, guard, config, maxPages, sampled, assign, claimed, profile }) {
	const stats = { handle, pages: 0, products: 0, variants: 0, items: 0, invalid: 0, unassigned: 0, status: 'ok' };
	// Vendor text of the products left out, counted, so the review can see
	// which brands the assignment does not know yet.
	const unassignedVendors = {};
	const seen = new Set();
	const items = [];
	const invalid = [];
	for (let page = 1; page <= maxPages; page += 1) {
		const result = await guard.request(`mixed ${handle} page ${page}`, () => client.fetchCollectionPage({ handle, page, limit: config.pageSize }));
		if (result === BUDGET) return { stats: { ...stats, status: 'over-budget' }, items: [], invalid: [], seen: new Set() };
		if (result.error) {
			const status = errorStatus(profile, result.error.code);
			if (status !== 'page-cap' || page === 1) return { stats: { ...stats, status }, items: [], invalid: [], seen: new Set() };
			stats.status = 'page-cap';
			break;
		}
		stats.pages = page;
		for (const product of result.value.products.filter((p) => !claimed.has(p.id) && !seen.has(p.id))) {
			seen.add(product.id);
			stats.products += 1;
			stats.variants += (product.variants || []).length;
			const jjPrefix = assign(product.vendor);
			if (!jjPrefix) {
				stats.unassigned += 1;
				const label = String(product.vendor ?? '').trim();
				unassignedVendors[label] = (unassignedVendors[label] || 0) + 1;
				continue;
			}
			const normalized = normalizeProduct(product, { baseUrl: config.baseUrl, maxPrice: config.maxPrice });
			items.push(...normalized.items.map((i) => ({ ...i, jjPrefix, handle })));
			invalid.push(...normalized.invalid.map((i) => ({ ...i, handle })));
		}
		if (result.value.products.length < config.pageSize) break;
		if (page === maxPages && !sampled) stats.status = 'page-cap';
	}
	return { stats: { ...stats, items: items.length, invalid: invalid.length, unassignedVendors }, items, invalid, seen };
}

const FAILED_STATUSES = new Set(['failed', 'missing-handle', 'over-budget', 'impure']);

function summarize(brandStats) {
	const count = (s) => brandStats.filter((b) => b.status === s).length;
	return {
		brandsPlanned: brandStats.length,
		brandsOk: count('ok') + count('short') + count('page-cap'),
		brandsFailed: brandStats.filter((b) => FAILED_STATUSES.has(b.status)).length,
		brandsImpure: count('impure'),
		brandsEmpty: count('empty'),
	};
}

// Counts only a sku-code store reports; Niagara's summary keeps its keys.
function storeExtras(profile, brandStats) {
	if (profile.purity !== 'sku-code') return {};
	return { uncodedCount: brandStats.reduce((n, b) => n + (b.uncoded || 0), 0) };
}

// Counts only a store with mixed collections reports (DD-024).
function mixedExtras(mixedStats) {
	if (!mixedStats) return {};
	return {
		mixedPlanned: mixedStats.length,
		mixedFailed: mixedStats.filter((m) => FAILED_STATUSES.has(m.status)).length,
		unassignedCount: mixedStats.reduce((n, m) => n + m.unassigned, 0),
	};
}

function collectionStats({ brandStats, mixedStats, requester, guard, invalid, items, duplicates, durationMs, profile }) {
	const stats = requester.stats();
	const counted = [...brandStats, ...(mixedStats || [])];
	const total = (field) => counted.reduce((n, b) => n + b[field], 0);
	return {
		...summarize(brandStats),
		requests: stats.requests, httpAttempts: stats.httpAttempts, retries: stats.retries,
		rateLimited: stats.rateLimited, challenged: stats.challenged, failedRequests: guard.counters.failedRequests,
		rawProducts: total('products'), rawVariants: total('variants'), invalidCount: invalid.length,
		foreignCount: brandStats.reduce((n, b) => n + b.foreign, 0), duplicateCount: duplicates.length, items: items.length,
		partial: guard.isPartial(), durationMs,
		...storeExtras(profile, brandStats),
		...mixedExtras(mixedStats),
	};
}

// sample: null for a full run, or { brands, maxPages } for a sample run.
// mixed: null, or { collections: [handle], assign: (vendorText) => jjPrefix | null }
// for a store with mixed collections (DD-024); a sample naming brands skips them.
async function collectStore(profile, { fetch, config, brands, runId = null, logger, sleep, now = () => new Date(), random = Math.random, sample = null, mixed = null }) {
	const { code, tag } = profile;
	const startedAt = now();
	const client = createShopifyClient({ fetch, baseUrl: config.baseUrl, userAgent: config.userAgent, timeoutMs: config.timeoutMs, jar: createCookieJar(), profile });
	const requester = createRequester({
		sleep, random, delayMs: config.requestDelayMs, jitterMs: config.jitterMs, maxAttempts: config.maxAttempts,
		backoffMs: config.backoffMs, retryAfterCapMs: config.retryAfterCapMs, challengeRetryDelayMs: config.challengeRetryDelayMs, logger, profile,
	});
	const guard = createGuard({ requester, config, now, startedAt, logger, profile });
	const samplePages = sample && sample.maxPages ? sample.maxPages : null;
	const maxPages = Math.min(config.maxPagesPerBrand, samplePages || Infinity);

	const index = await loadIndex({ client, guard, logger, profile });
	const brandStats = [];
	const collected = [];
	const invalid = [];
	for (const brand of brands) {
		if (index && !index.has(brand.handle)) {
			brandStats.push({ ...emptyStats(brand, null), status: 'missing-handle' });
			logger.warn(`${tag} brand ${brand.jjPrefix}: collection "${brand.handle}" is not in the index`);
			continue;
		}
		const expectedCount = index && !samplePages ? index.get(brand.handle) : null;
		const result = await crawlBrand({ brand, client, guard, config, maxPages, expectedCount, sampled: Boolean(samplePages), profile });
		brandStats.push(result.stats);
		collected.push(...result.items);
		invalid.push(...result.invalid);
		const s = result.stats;
		logger.info(`${tag} brand ${brand.jjPrefix} (${brand.handle}): ${s.status} pages=${s.pages} products=${s.products} items=${s.items} foreign=${s.foreign}${s.uncoded === undefined ? '' : ` uncoded=${s.uncoded}`}`);
	}

	const mixedStats = await crawlAllMixed({ mixed, sample, client, guard, config, maxPages, samplePages, collected, invalid, logger, profile });

	const { items, duplicates } = dedupeItems(collected, { preferAvailable: profile.preferAvailable });
	const collection = collectionStats({ brandStats, mixedStats, requester, guard, invalid, items, duplicates, durationMs: now().getTime() - startedAt.getTime(), profile });
	const verdict = checkCollection(collection, config.thresholds, { sample: Boolean(sample) });
	if (!verdict.ok) {
		throw new CompetitorCollectError(code('CANARY_FAILED'), verdict.failures.map((f) => f.message).join('; '), verdict.failures);
	}

	return {
		payload: { schemaVersion: SCHEMA_VERSION, source: profile.key, runId, capturedAt: startedAt.toISOString(), sample, collection, brandStats, ...(mixedStats ? { mixedStats } : {}), items, failures: guard.failures },
		invalidSample: invalid.slice(0, SAMPLE_LIMIT),
	};
}

// Fills collected and invalid; returns the stats of each mixed collection, or
// null when the store has none (its payload then keeps the keys it had).
async function crawlAllMixed({ mixed, sample, client, guard, config, maxPages, samplePages, collected, invalid, logger, profile }) {
	if (!mixed) return null;
	if (sample && sample.brands && sample.brands.length) return [];
	const claimed = new Set();
	const mixedStats = [];
	for (const handle of mixed.collections) {
		const result = await crawlMixed({ handle, client, guard, config, maxPages, sampled: Boolean(samplePages), assign: mixed.assign, claimed, profile });
		mixedStats.push(result.stats);
		collected.push(...result.items);
		invalid.push(...result.invalid);
		result.seen.forEach((id) => claimed.add(id));
		const s = result.stats;
		logger.info(`${profile.tag} mixed ${handle}: ${s.status} pages=${s.pages} products=${s.products} items=${s.items} unassigned=${s.unassigned}`);
	}
	return mixedStats;
}

const createCollector = (profile) => (options) => collectStore(profile, options);

// createGuard, collectionStats and SAMPLE_LIMIT are shared with the page-store
// collector (DD-027), which reads stores that are not Shopify collections.
module.exports = { createCollector, CompetitorCollectError, SCHEMA_VERSION, createGuard, collectionStats, SAMPLE_LIMIT };
