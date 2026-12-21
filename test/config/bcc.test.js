const test = require('node:test');
const assert = require('node:assert');

const { getBccConfig, getBccOfflineConfig, DEFAULTS } = require('../../config/bcc');

const env = { SCRAPER_CONTACT_EMAIL: 'ops@example.com' };

test('Big Country Customs defaults: the www host, 5 s pacing, a tiny request budget', () => {
	const config = getBccConfig(env);
	assert.strictEqual(config.baseUrl, 'https://www.bigcountrycustoms.com', 'the bare domain answers 404 on /shop/search/');
	assert.strictEqual(config.requestDelayMs, 5000);
	assert.strictEqual(config.maxRequests, 10);
	assert.strictEqual(config.thresholds.maxInvalidRatio, 0.25, 'two odd cards of about 16 must not fail the run');
	assert.strictEqual(config.userAgent, 'JustJeepsPriceMonitor/1.0 (+ops@example.com)');
});

test('Big Country Customs reads BCC_* only and needs a contact email', () => {
	assert.throws(() => getBccConfig({}), /SCRAPER_CONTACT_EMAIL/);
	assert.strictEqual(getBccConfig({ ...env, BCC_MIN_ITEMS: '12', FWF_MIN_ITEMS: '99' }).thresholds.minItems, 12);
	assert.strictEqual(getBccOfflineConfig({}).thresholds.minItems, DEFAULTS.minItems);
});
