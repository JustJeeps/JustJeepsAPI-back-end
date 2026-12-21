// Page-store competitor collector (DD-027): the collector for a competitor
// whose prices are not in a Shopify brand collection (Big Country Customs
// reads its search pages, West Coast Off Roaders its vendor pages and product
// JSON). It owns what every store needs and nothing about any one store:
// pacing, the request budget, the stop after consecutive failures, the
// counters, the duplicate rule, the canaries and the payload. Each store gives
// readBrand, which reads one mapped brand and returns
//   { stats, items, invalid, skipped }
// in the shapes below. The payload is the Shopify payload v1, so the snapshot
// check, the ingest, the report and the runner are the shared ones.
//
// stats: { jjPrefix, handle, pages, products, variants, items, invalid, foreign,
//          status } with status ok | empty | failed | over-budget | impure.
// items: { competitorSku (upper case), price, regularPrice, available, url,
//          vendor, jjPrefix, handle }.
// invalid: { competitorSku, price, reason }, listings with no usable sku or price.
// skipped: { competitorSku, url, reason, detail }, listings left out on purpose
//          (a price range): counted and reported, never invalid.
// Pure: fetch, sleep, clock and random are injected; nothing touches the database.

const { createPageClient } = require('./pageClient');
const { createRequester } = require('../shopify/requester');
const { dedupeItems } = require('../shopify/normalize');
const { checkCollection } = require('../shopify/canaries');
const { CompetitorCollectError, SCHEMA_VERSION, createGuard, collectionStats, SAMPLE_LIMIT } = require('../shopify/collect');

const SKIPPED_LIMIT = 500;

// guard.request answers a Symbol when the run is over its budget.
const isBudget = (result) => typeof result === 'symbol';

const emptyBrandStats = (brand) => ({
	jjPrefix: brand.jjPrefix, handle: brand.handle, expectedCount: null, pages: 0, products: 0, variants: 0,
	items: 0, invalid: 0, foreign: 0, skipped: 0, failedReads: 0, dominantVendor: '', status: 'ok',
});

function createPageCollector(profile, { readBrand }) {
	const { code, tag } = profile;

	async function collect({ fetch, config, brands, runId = null, logger, sleep, now = () => new Date(), random = Math.random, sample = null }) {
		const startedAt = now();
		const client = createPageClient({ fetch, baseUrl: config.baseUrl, userAgent: config.userAgent, timeoutMs: config.timeoutMs, profile });
		const requester = createRequester({
			sleep, random, delayMs: config.requestDelayMs, jitterMs: config.jitterMs, maxAttempts: config.maxAttempts,
			backoffMs: config.backoffMs, retryAfterCapMs: config.retryAfterCapMs, challengeRetryDelayMs: config.challengeRetryDelayMs, logger, profile,
		});
		const guard = createGuard({ requester, config, now, startedAt, logger, profile });
		const samplePages = sample && sample.maxPages ? sample.maxPages : null;
		const maxPages = Math.min(config.maxPagesPerBrand, samplePages || Infinity);

		const brandStats = [];
		const collected = [];
		const invalid = [];
		const skipped = [];
		for (const brand of brands) {
			const result = await readBrand({ brand, client, guard, config, maxPages, sampled: Boolean(samplePages), logger, profile, isBudget, emptyBrandStats });
			brandStats.push(result.stats);
			collected.push(...result.items);
			invalid.push(...result.invalid);
			skipped.push(...(result.skipped || []));
			const s = result.stats;
			logger.info(`${tag} brand ${brand.jjPrefix} (${brand.handle}): ${s.status} pages=${s.pages} products=${s.products} items=${s.items} skipped=${s.skipped || 0} foreign=${s.foreign}`);
			if (s.failedReads) logger.warn(`${tag} brand ${brand.jjPrefix}: ${s.failedReads} product reads failed, those rows keep their last price this run`);
		}

		const { items, duplicates } = dedupeItems(collected, { preferAvailable: profile.preferAvailable });
		const collection = {
			...collectionStats({ brandStats, mixedStats: null, requester, guard, invalid, items, duplicates, durationMs: now().getTime() - startedAt.getTime(), profile }),
			skippedCount: skipped.length,
		};
		const verdict = checkCollection(collection, config.thresholds, { sample: Boolean(sample) });
		if (!verdict.ok) throw new CompetitorCollectError(code('CANARY_FAILED'), verdict.failures.map((f) => f.message).join('; '), verdict.failures);

		return {
			payload: {
				schemaVersion: SCHEMA_VERSION, source: profile.key, runId, capturedAt: startedAt.toISOString(), sample, collection, brandStats,
				items, skipped: skipped.slice(0, SKIPPED_LIMIT), failures: guard.failures,
			},
			invalidSample: invalid.slice(0, SAMPLE_LIMIT),
		};
	}

	return collect;
}

module.exports = { createPageCollector, emptyBrandStats, isBudget };
