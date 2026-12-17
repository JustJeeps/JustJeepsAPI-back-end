// Truck Part Superstore competitor prices (REQ-164, DD-025): env -> config for
// the collector and the ingest guards, read from TPS_* through the shared
// Shopify competitor reader (config/shopifyCompetitor.js). Pure: process.env
// and literals only, same rule as config/cron-jobs.js.

const { createShopifyCompetitorConfig } = require('./shopifyCompetitor');

const COMPETITOR = Object.freeze({ name: 'Truck Part Superstore', website: 'https://www.truckpartsuperstore.ca/' });

// 32 requests 8 to 9 s apart answered 200 with no 429 or challenge
// (2026-12-17), so this store is paced at 5 s, between MyTruckPoint (3 s) and
// Off-Road.ca (8 s, which rate limits). If the first collect meets a 429, go to
// 8000 + 2000 through TPS_REQUEST_DELAY_MS and TPS_JITTER_MS. Request and run
// caps and the floors are provisional until the first real run measures them
// (TPS_MAX_REQUESTS, TPS_MIN_ITEMS, TPS_MIN_MATCHED in config/deploy.yml).
const DEFAULTS = Object.freeze({
	baseUrl: 'https://www.truckpartsuperstore.ca',
	pageSize: 250,
	requestDelayMs: 5000,
	jitterMs: 1000,
	timeoutMs: 30000,
	maxPrice: 20000,
	maxAttempts: 2,
	backoffMs: 5000,
	retryAfterCapMs: 180000,
	challengeRetryDelayMs: 60000,
	consecutiveFailureLimit: 3,
	maxRequests: 900,
	maxRunMinutes: 120,
	maxPagesPerBrand: 100,
	snapshotMaxAgeHours: 72,
	minItems: 2000,
	minMatched: 300,
	maxFailedRequestRatio: 0.1,
	maxBrandsFailedRatio: 0.2,
	maxInvalidRatio: 0.02,
	matchDropRatio: 0.8,
});

const { getConfig: getTpsConfig, getOfflineConfig: getTpsOfflineConfig } = createShopifyCompetitorConfig({ envPrefix: 'TPS', defaults: DEFAULTS });

module.exports = { getTpsConfig, getTpsOfflineConfig, COMPETITOR, DEFAULTS };
