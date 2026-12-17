// off-road.ca competitor prices (REQ-161, DD-024): env -> config for the
// collector and the ingest guards, read from OFFROAD_* through the shared
// Shopify competitor reader (config/shopifyCompetitor.js). Pure: process.env
// and literals only, same rule as config/cron-jobs.js.

const { createShopifyCompetitorConfig } = require('./shopifyCompetitor');

const COMPETITOR = Object.freeze({ name: 'Off-Road.ca', website: 'https://off-road.ca/' });

// The store rate limits: a short burst earned HTTP 429 with Retry-After 60
// that lasted minutes (2026-12-16), while requests 8 s apart from the
// production server were answered. So this store is paced slower than any
// other, retries once after Retry-After, and stops after two failures in a
// row with nothing written. Request and run caps and the floors are
// provisional until the discovery and the first real run measure them
// (OFFROAD_MAX_REQUESTS, OFFROAD_MIN_ITEMS, OFFROAD_MIN_MATCHED in config/deploy.yml).
const DEFAULTS = Object.freeze({
	baseUrl: 'https://off-road.ca',
	pageSize: 250,
	requestDelayMs: 8000,
	jitterMs: 2000,
	timeoutMs: 30000,
	maxPrice: 20000,
	maxAttempts: 2,
	backoffMs: 5000,
	retryAfterCapMs: 180000,
	challengeRetryDelayMs: 60000,
	consecutiveFailureLimit: 2,
	maxRequests: 700,
	maxRunMinutes: 105,
	maxPagesPerBrand: 100,
	snapshotMaxAgeHours: 72,
	minItems: 2000,
	minMatched: 300,
	maxFailedRequestRatio: 0.1,
	maxBrandsFailedRatio: 0.2,
	maxInvalidRatio: 0.02,
	matchDropRatio: 0.8,
});

const { getConfig: getOffroadConfig, getOfflineConfig: getOffroadOfflineConfig } = createShopifyCompetitorConfig({ envPrefix: 'OFFROAD', defaults: DEFAULTS });

module.exports = { getOffroadConfig, getOffroadOfflineConfig, COMPETITOR, DEFAULTS };
