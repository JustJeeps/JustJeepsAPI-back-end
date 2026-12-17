const test = require('node:test');
const assert = require('node:assert');

const { getOffroadConfig, getOffroadOfflineConfig, COMPETITOR, DEFAULTS } = require('../../config/offroad');
const { OFFROAD_PROFILE } = require('../../lib/competitors/offroad/profile');

const contact = { SCRAPER_CONTACT_EMAIL: 'ops@example.com' };

test('off-road.ca defaults: the store URL and pacing slower than any other store, because it rate limits', () => {
	const config = getOffroadConfig(contact);
	assert.strictEqual(config.baseUrl, 'https://off-road.ca');
	assert.strictEqual(config.pageSize, 250);
	assert.strictEqual(config.requestDelayMs, 8000);
	assert.strictEqual(config.jitterMs, 2000);
	assert.strictEqual(config.maxAttempts, 2);
	assert.strictEqual(config.retryAfterCapMs, 180000);
	assert.strictEqual(config.consecutiveFailureLimit, 2);
	assert.strictEqual(config.maxRequests, 700);
	assert.strictEqual(config.maxRunMinutes, 105);
	assert.strictEqual(config.maxPrice, 20000);
	assert.strictEqual(config.thresholds.minItems, 2000);
	assert.strictEqual(config.thresholds.minMatched, 300);
	assert.strictEqual(config.userAgent, 'JustJeepsPriceMonitor/1.0 (+ops@example.com)');
});

test('off-road.ca reads OFFROAD_* only, never another store prefix, and needs a contact email', () => {
	const config = getOffroadConfig({ ...contact, OFFROAD_MIN_MATCHED: '5000', MYTRUCKPOINT_MIN_MATCHED: '7', NIAGARA_MIN_MATCHED: '8' });
	assert.strictEqual(config.thresholds.minMatched, 5000);
	assert.strictEqual(getOffroadOfflineConfig({ OFFROAD_MAX_PRICE: '900' }).maxPrice, 900);
	assert.strictEqual(getOffroadConfig({ ...contact, OFFROAD_REQUEST_DELAY_MS: '10' }).requestDelayMs, 1000, 'the shared floor still holds');
	assert.throws(() => getOffroadConfig({}), /SCRAPER_CONTACT_EMAIL is required/);
	assert.ok(Object.isFrozen(DEFAULTS));
});

test('the off-road.ca profile: its own competitor, codes, fields, vendor purity, twins, gzip and a one-page index', () => {
	assert.deepStrictEqual(COMPETITOR, { name: 'Off-Road.ca', website: 'https://off-road.ca/' });
	assert.deepStrictEqual(OFFROAD_PROFILE.competitor, COMPETITOR);
	assert.strictEqual(OFFROAD_PROFILE.key, 'offroad');
	assert.strictEqual(OFFROAD_PROFILE.command, 'seed-offroad');
	assert.strictEqual(OFFROAD_PROFILE.code('BUSY'), 'OFFROAD_BUSY');
	assert.strictEqual(OFFROAD_PROFILE.tag, '[offroad]');
	assert.deepStrictEqual(OFFROAD_PROFILE.mapping, { handleField: 'offroad_code', prefixesField: 'offroad_sku_prefixes' });
	assert.strictEqual(OFFROAD_PROFILE.purity, 'vendor');
	assert.strictEqual(OFFROAD_PROFILE.preferAvailable, true);
	assert.strictEqual(OFFROAD_PROFILE.gzipSnapshots, true);
	assert.strictEqual(OFFROAD_PROFILE.brandPagePath, null);
	assert.strictEqual(OFFROAD_PROFILE.maxIndexPages, 1, 'the index is too long to check handles against');
});
