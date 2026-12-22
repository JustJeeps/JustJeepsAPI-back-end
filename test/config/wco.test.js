const test = require('node:test');
const assert = require('node:assert');

const { getWcoConfig, getWcoOfflineConfig, COMPETITOR, DEFAULTS } = require('../../config/wco');

const env = { SCRAPER_CONTACT_EMAIL: 'ops@example.com' };

test('West Coast Off Roaders defaults: 5 s pacing, a budget for about 112 reads, 3% failed requests', () => {
	const config = getWcoConfig(env);
	assert.strictEqual(config.baseUrl, 'https://westcoastoffroaders.com');
	assert.strictEqual(config.requestDelayMs, 5000);
	assert.strictEqual(config.maxRequests, 150, 'room for 3 vendor pages plus 108 product reads');
	assert.strictEqual(config.maxPagesPerBrand, 8);
	assert.strictEqual(config.thresholds.maxFailedRequestRatio, 0.03, 'only 14 of 108 products carry a price, so a lost read matters');
	assert.strictEqual(config.thresholds.maxInvalidRatio, 0.2);
	assert.strictEqual(config.userAgent, 'JustJeepsPriceMonitor/1.0 (+ops@example.com)');
	assert.strictEqual(COMPETITOR.name, 'West Coast Off Roaders');
});

test('West Coast Off Roaders reads WCO_* only and needs a contact email', () => {
	assert.throws(() => getWcoConfig({}), /SCRAPER_CONTACT_EMAIL/);
	assert.strictEqual(getWcoConfig({ ...env, WCO_MIN_ITEMS: '12', BCC_MIN_ITEMS: '99' }).thresholds.minItems, 12);
	assert.strictEqual(getWcoOfflineConfig({}).thresholds.minItems, DEFAULTS.minItems);
});
