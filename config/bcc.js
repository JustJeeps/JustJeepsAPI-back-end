// Big Country Customs competitor prices (REQ-239, DD-028): env -> config for the
// page-store collector and the ingest guards, read from BCC_* through the
// shared competitor config reader (config/shopifyCompetitor.js). Pure:
// process.env and literals only, same rule as config/cron-jobs.js.

const { createShopifyCompetitorConfig } = require('./shopifyCompetitor');

const COMPETITOR = Object.freeze({ name: 'Big Country Customs', website: 'https://www.bigcountrycustoms.com/' });

// The store has no JSON feed. Its search page lists a brand's products with
// sku, price and link on the card (24 per page; 39 for "metalcloak" on
// 2026-12-21, so 2 pages). A run is 2 or 3 requests, 5 s apart. Floors are
// provisional until the first real run measures them (BCC_MIN_ITEMS,
// BCC_MIN_MATCHED in config/deploy.yml). maxInvalidRatio is 25%: only about 16
// listings have a single price, so 2 odd cards would already pass the shared
// 10% and fail every night. The host needs www: the bare domain
// answers 404 on /shop/search/.
const DEFAULTS = Object.freeze({
	baseUrl: 'https://www.bigcountrycustoms.com',
	pageSize: 24,
	requestDelayMs: 5000,
	jitterMs: 1000,
	timeoutMs: 30000,
	maxPrice: 50000,
	maxAttempts: 2,
	backoffMs: 5000,
	retryAfterCapMs: 180000,
	challengeRetryDelayMs: 60000,
	consecutiveFailureLimit: 3,
	maxRequests: 10,
	maxRunMinutes: 5,
	maxPagesPerBrand: 5,
	snapshotMaxAgeHours: 72,
	minItems: 8,
	minMatched: 3,
	maxFailedRequestRatio: 0.1,
	maxBrandsFailedRatio: 0.2,
	maxInvalidRatio: 0.25,
	matchDropRatio: 0.8,
});

const { getConfig: getBccConfig, getOfflineConfig: getBccOfflineConfig } = createShopifyCompetitorConfig({ envPrefix: 'BCC', defaults: DEFAULTS });

module.exports = { getBccConfig, getBccOfflineConfig, COMPETITOR, DEFAULTS };
