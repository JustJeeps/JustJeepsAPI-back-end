// Four Wheel Freedom competitor prices (REQ-239, DD-027): env -> config for the
// collector and the ingest guards, read from FWF_* through the shared Shopify
// competitor reader (config/shopifyCompetitor.js). Pure: process.env and
// literals only, same rule as config/cron-jobs.js.

const { createShopifyCompetitorConfig } = require('./shopifyCompetitor');

const COMPETITOR = Object.freeze({ name: 'Four Wheel Freedom', website: 'https://fourwheelfreedom.com/' });

// Only the MetalCloak collection is read (42 listings on 2026-12-21, one page
// of 250), plus one collections index page, so a run is about 3 requests.
// Paced at 5 s like Truck Part Superstore. The floors are provisional until the
// first real run measures them (FWF_MIN_ITEMS, FWF_MIN_MATCHED in
// config/deploy.yml). maxInvalidRatio is 10%, not the shared 2%: with 42
// listings one priced 0.00 (kit A4445, 2026-12-21) is already 2.4%, and that
// would fail every night.
const DEFAULTS = Object.freeze({
	baseUrl: 'https://fourwheelfreedom.com',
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
	maxRequests: 20,
	maxRunMinutes: 10,
	maxPagesPerBrand: 5,
	snapshotMaxAgeHours: 72,
	minItems: 20,
	minMatched: 5,
	maxFailedRequestRatio: 0.1,
	maxBrandsFailedRatio: 0.2,
	maxInvalidRatio: 0.1,
	matchDropRatio: 0.8,
});

const { getConfig: getFwfConfig, getOfflineConfig: getFwfOfflineConfig } = createShopifyCompetitorConfig({ envPrefix: 'FWF', defaults: DEFAULTS });

module.exports = { getFwfConfig, getFwfOfflineConfig, COMPETITOR, DEFAULTS };
