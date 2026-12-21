// West Coast Off Roaders competitor prices (REQ-239, DD-029): env -> config for
// the page-store collector and the ingest guards, read from WCO_* through the
// shared competitor config reader (config/shopifyCompetitor.js). Pure:
// process.env and literals only, same rule as config/cron-jobs.js.

const { createShopifyCompetitorConfig } = require('./shopifyCompetitor');

const COMPETITOR = Object.freeze({ name: 'West Coast Off Roaders', website: 'https://westcoastoffroaders.com/' });

// A Shopify store with no MetalCloak collection and a vendor feed that comes
// back empty, so the products are found on the vendor page
// (/collections/vendors?q=metalcloak, 3 pages, 108 products on 2026-12-21) and
// each is read from its own /products/<handle>.json: about 112 requests, 5 s
// apart, 10 to 12 minutes. Only 14 of the 108 carry a price (the rest are 0.00,
// quote only). The floors are provisional until the first real run measures
// them (WCO_MIN_ITEMS, WCO_MIN_MATCHED in config/deploy.yml). Only 14 of the
// 108 products carry a price, so a failed read can drop a priced row: the
// failed-request ratio is 3%, not the shared 10% (3 of about 112 reads).
const DEFAULTS = Object.freeze({
	baseUrl: 'https://westcoastoffroaders.com',
	pageSize: 250,
	requestDelayMs: 5000,
	jitterMs: 1000,
	timeoutMs: 30000,
	maxPrice: 50000,
	maxAttempts: 2,
	backoffMs: 5000,
	retryAfterCapMs: 180000,
	challengeRetryDelayMs: 60000,
	consecutiveFailureLimit: 3,
	maxRequests: 150,
	maxRunMinutes: 25,
	maxPagesPerBrand: 8,
	snapshotMaxAgeHours: 72,
	minItems: 6,
	minMatched: 3,
	maxFailedRequestRatio: 0.03,
	maxBrandsFailedRatio: 0.2,
	maxInvalidRatio: 0.2,
	matchDropRatio: 0.8,
});

const { getConfig: getWcoConfig, getOfflineConfig: getWcoOfflineConfig } = createShopifyCompetitorConfig({ envPrefix: 'WCO', defaults: DEFAULTS });

module.exports = { getWcoConfig, getWcoOfflineConfig, COMPETITOR, DEFAULTS };
