const test = require('node:test');
const assert = require('node:assert');

const { getTpsConfig, getTpsOfflineConfig, COMPETITOR, DEFAULTS } = require('../../config/tps');
const { TPS_PROFILE } = require('../../lib/competitors/tps/profile');

const contact = { SCRAPER_CONTACT_EMAIL: 'ops@example.com' };

test('Truck Part Superstore defaults: the store URL, 5 s pacing, two attempts and a stop after three failures', () => {
	const config = getTpsConfig(contact);
	assert.strictEqual(config.baseUrl, 'https://www.truckpartsuperstore.ca');
	assert.strictEqual(config.pageSize, 250);
	assert.strictEqual(config.requestDelayMs, 5000);
	assert.strictEqual(config.jitterMs, 1000);
	assert.strictEqual(config.maxAttempts, 2);
	assert.strictEqual(config.retryAfterCapMs, 180000);
	assert.strictEqual(config.consecutiveFailureLimit, 3);
	assert.strictEqual(config.maxRequests, 900);
	assert.strictEqual(config.maxRunMinutes, 120);
	assert.strictEqual(config.maxPrice, 20000);
	assert.strictEqual(config.thresholds.minItems, 2000);
	assert.strictEqual(config.thresholds.minMatched, 300);
	assert.strictEqual(config.userAgent, 'JustJeepsPriceMonitor/1.0 (+ops@example.com)');
});

test('Truck Part Superstore reads TPS_* only, never another store prefix, and needs a contact email', () => {
	const config = getTpsConfig({ ...contact, TPS_MIN_MATCHED: '5000', MYTRUCKPOINT_MIN_MATCHED: '7', OFFROAD_MIN_MATCHED: '8' });
	assert.strictEqual(config.thresholds.minMatched, 5000);
	assert.strictEqual(getTpsOfflineConfig({ TPS_MAX_PRICE: '900' }).maxPrice, 900);
	assert.strictEqual(getTpsConfig({ ...contact, TPS_REQUEST_DELAY_MS: '10' }).requestDelayMs, 1000, 'the shared floor still holds');
	assert.throws(() => getTpsConfig({}), /SCRAPER_CONTACT_EMAIL is required/);
	assert.ok(Object.isFrozen(DEFAULTS));
});

test('the Truck Part Superstore profile: its own competitor, codes, fields, vendor purity, twins, gzip and a one-page index', () => {
	assert.deepStrictEqual(COMPETITOR, { name: 'Truck Part Superstore', website: 'https://www.truckpartsuperstore.ca/' });
	assert.deepStrictEqual(TPS_PROFILE.competitor, COMPETITOR);
	assert.strictEqual(TPS_PROFILE.key, 'tps');
	assert.strictEqual(TPS_PROFILE.command, 'seed-tps');
	assert.strictEqual(TPS_PROFILE.code('BUSY'), 'TPS_BUSY');
	assert.strictEqual(TPS_PROFILE.tag, '[tps]');
	assert.deepStrictEqual(TPS_PROFILE.mapping, { handleField: 'tps_code', prefixesField: 'tps_sku_prefixes' });
	assert.strictEqual(TPS_PROFILE.purity, 'vendor', 'the sku-code rule does not read the ds_ codes');
	assert.strictEqual(TPS_PROFILE.maxForeignShare, 0.25);
	assert.strictEqual(TPS_PROFILE.preferAvailable, true);
	assert.strictEqual(TPS_PROFILE.gzipSnapshots, true);
	assert.strictEqual(TPS_PROFILE.brandPagePath, null);
	assert.strictEqual(TPS_PROFILE.maxIndexPages, 1, 'the index is too long to check handles against');
});
