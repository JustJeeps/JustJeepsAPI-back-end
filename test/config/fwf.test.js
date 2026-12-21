const test = require('node:test');
const assert = require('node:assert');

const { getFwfConfig, getFwfOfflineConfig, COMPETITOR } = require('../../config/fwf');
const { FWF_PROFILE } = require('../../lib/competitors/fwf/profile');

const contact = { SCRAPER_CONTACT_EMAIL: 'ops@example.com' };

test('Four Wheel Freedom defaults: the store URL, 5 s pacing, a small request budget and a stop after three failures', () => {
	const config = getFwfConfig(contact);
	assert.strictEqual(config.baseUrl, 'https://fourwheelfreedom.com');
	assert.strictEqual(config.pageSize, 250);
	assert.strictEqual(config.requestDelayMs, 5000);
	assert.strictEqual(config.consecutiveFailureLimit, 3);
	assert.strictEqual(config.maxRequests, 20);
	assert.strictEqual(config.maxRunMinutes, 10);
	assert.strictEqual(config.thresholds.minItems, 20);
	assert.strictEqual(config.thresholds.maxInvalidRatio, 0.1, 'one 0.00 listing in 42 must not fail the run');
	assert.strictEqual(config.userAgent, 'JustJeepsPriceMonitor/1.0 (+ops@example.com)');
});

test('Four Wheel Freedom reads FWF_* only and needs a contact email', () => {
	const config = getFwfConfig({ ...contact, FWF_MIN_MATCHED: '30', TPS_MIN_MATCHED: '7', MYTRUCKPOINT_MIN_MATCHED: '8' });
	assert.strictEqual(config.thresholds.minMatched, 30);
	assert.strictEqual(getFwfOfflineConfig({ FWF_MAX_PRICE: '900' }).maxPrice, 900);
	assert.strictEqual(getFwfConfig({ ...contact, FWF_REQUEST_DELAY_MS: '10' }).requestDelayMs, 1000, 'the shared floor still holds');
	assert.throws(() => getFwfConfig({}), /SCRAPER_CONTACT_EMAIL/);
});

test('the profile names the competitor row, the feed key and the mapping field', () => {
	assert.strictEqual(COMPETITOR.name, 'Four Wheel Freedom');
	assert.strictEqual(FWF_PROFILE.key, 'fwf');
	assert.strictEqual(FWF_PROFILE.command, 'seed-fwf');
	assert.strictEqual(FWF_PROFILE.mapping.handleField, 'fwf_code');
	assert.strictEqual(FWF_PROFILE.purity, 'vendor');
	assert.strictEqual(FWF_PROFILE.code('BUSY'), 'FWF_BUSY');
});
