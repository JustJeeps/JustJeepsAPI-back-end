// Central cron job definitions (single source for server.js, for the
// scripts/verify-cron-scripts.js checker and for CI).
//
// IMPORTANT: this module must stay "pure": only process.env and literal data.
// Do not require prisma/express/nodemailer here, so that validation scripts can
// load it without starting the server.

const cronEnabled = process.env.CRON_ENABLED !== 'false';
const cronTimezone = process.env.CRON_TIMEZONE || 'America/Toronto';
const commandCronNotifyOnSuccess = process.env.CRON_COMMAND_NOTIFY_ON_SUCCESS !== 'false';
const dailySeedEnabled = process.env.CRON_SEED_ALL_ENABLED !== 'false';
const dailySeedSchedule = process.env.CRON_SEED_ALL_SCHEDULE || '0 6,19 * * *';
const ordersDeltaSeedEnabled = process.env.CRON_SEED_ORDERS_DELTA_ENABLED !== 'false';
const ordersDeltaSeedSchedule = process.env.CRON_SEED_ORDERS_DELTA_SCHEDULE || '*/5 * * * *';
const allProductsSeedEnabled = process.env.CRON_SEED_ALL_PRODUCTS_ENABLED !== 'false';
const allProductsSeedSchedule = process.env.CRON_SEED_ALL_PRODUCTS_SCHEDULE || '45 */6 * * *';
const meyerSeedEnabled = process.env.CRON_SEED_MEYER_ENABLED !== 'false';
const meyerSeedSchedule = process.env.CRON_SEED_MEYER_SCHEDULE || '7 */4 * * *';
const roughCountrySeedEnabled = process.env.CRON_SEED_ROUGH_COUNTRY_ENABLED !== 'false';
const roughCountrySeedSchedule = process.env.CRON_SEED_ROUGH_COUNTRY_SCHEDULE || '37 */4 * * *';
// Misleading historical names: "PRIORITY" controls the magento-attributes-daily
// job and "ROUGH" controls magento-attributes-weekly. Kept for compatibility
// with deploy.yml and existing environments.
const magentoAttributesPriorityEnabled = process.env.CRON_MAGENTO_ATTRIBUTES_PRIORITY_ENABLED !== 'false';
const magentoAttributesPrioritySchedule = process.env.CRON_MAGENTO_ATTRIBUTES_PRIORITY_SCHEDULE || '20 2 * * *';
const magentoAttributesRoughEnabled = process.env.CRON_MAGENTO_ATTRIBUTES_ROUGH_ENABLED !== 'false';
const magentoAttributesRoughSchedule = process.env.CRON_MAGENTO_ATTRIBUTES_ROUGH_SCHEDULE || '20 15 * * *';
const skuCostAlertEnabled = process.env.CRON_SKU_COST_ALERT_ENABLED !== 'false';
const skuCostAlertSchedule = process.env.CRON_SKU_COST_ALERT_SCHEDULE || '*/30 * * * *';
const skuCostAlertSku = process.env.SKU_COST_ALERT_SKU || 'TH-635801';
const cadDisabledUsWeeklyEnabled = process.env.CRON_CAD_US_WEEKLY_ENABLED !== 'false';
const cadDisabledUsWeeklySchedule = process.env.CRON_CAD_US_WEEKLY_SCHEDULE || '30 6 * * 1';
// Keystone feed fetch (FTP -> Spaces): opt-in until the bucket is provisioned
// (DO_SPACES_*). 9:30 is after the vendor's weekday publishing window (see
// config/deploy.yml); the 12:47 catch-up covers the Sundays the vendor
// publishes late. The catch-up is the same script under its own npm name,
// because crons are keyed by command (runner, gate, history). When nothing
// changed it ends with "identical to the current batch".
const keystoneFeedFetchEnabled = process.env.CRON_FEED_FETCH_KEYSTONE_ENABLED === 'true';
const keystoneFeedFetchSchedule = process.env.CRON_FEED_FETCH_KEYSTONE_SCHEDULE || '30 10 * * *';
const keystoneFeedFetchCatchupEnabled = process.env.CRON_FEED_FETCH_KEYSTONE_CATCHUP_ENABLED === 'true';
const keystoneFeedFetchCatchupSchedule = process.env.CRON_FEED_FETCH_KEYSTONE_CATCHUP_SCHEDULE || '47 12 * * *';
// Keystone prices: applies the batch the 9:30 fetch brought without waiting
// for the 19:32 seed-all (same chain as the panel's Run now plus the codes
// pass). If the fetch is still running the gate defers this until it ends; if
// the fetch brought nothing new the seed sees the same file hash and skips.
const keystoneFeedApplyEnabled = process.env.CRON_FEED_APPLY_KEYSTONE_ENABLED === 'true';
const keystoneFeedApplySchedule = process.env.CRON_FEED_APPLY_KEYSTONE_SCHEDULE || '30 11 * * *';
// JRP feed (FTPS -> Spaces, then VendorProduct): opt-in. JRP writes JUSJEE.csv
// around 8:42 ET, so the fetch runs at 9:20, apart from the Keystone fetch at
// 9:30, and the apply at 9:50 (feed-sync + seed-jrp). If the fetch is still
// running the gate defers the apply; an unchanged file is skipped by its hash.
const jrpFeedFetchEnabled = process.env.CRON_FEED_FETCH_JRP_ENABLED === 'true';
const jrpFeedFetchSchedule = process.env.CRON_FEED_FETCH_JRP_SCHEDULE || '20 9 * * *';
const jrpFeedApplyEnabled = process.env.CRON_FEED_APPLY_JRP_ENABLED === 'true';
const jrpFeedApplySchedule = process.env.CRON_FEED_APPLY_JRP_SCHEDULE || '50 9 * * *';
// Feeds retention prune (Spaces): opt-in, mesma razao do fetch acima. 6:17
// fica fora da grade */5 do delta e antes do seed-all das 7:32 (e o
// commandGate serializa de qualquer forma). Roda antes do fetch do dia, o que
// nao e problema: o que o prune pode apagar vem do catalogo, nunca da idade
// do objeto.
const feedsPruneEnabled = process.env.CRON_FEEDS_PRUNE_ENABLED === 'true';
const feedsPruneSchedule = process.env.CRON_FEEDS_PRUNE_SCHEDULE || '17 6 * * *';
// Lowriders competitor prices (DD-018): public JSON API, 8 to 16 requests a
// day. Opt-in; 03:13 is off the orders-delta grid and hours before seed-all.
const lowridersSeedEnabled = process.env.CRON_SEED_LOWRIDERS_ENABLED === 'true';
const lowridersSeedSchedule = process.env.CRON_SEED_LOWRIDERS_SCHEDULE || '13 3 * * *';
// TDOT competitor prices (DD-019): own job, out of seed-all, opt-in until the
// parity run sets TDOT_MIN_MATCHED. 01:43 sits off the */5 grid, before Lowriders.
const tdotSeedEnabled = process.env.CRON_SEED_TDOT_ENABLED === 'true';
const tdotSeedSchedule = process.env.CRON_SEED_TDOT_SCHEDULE || '43 1 * * *';
// Niagara Jeeps competitor prices (DD-021): Shopify collections, ~200 paced
// requests a night. Opt-in; 04:13 is after Lowriders and off the */5 grid.
const niagaraSeedEnabled = process.env.CRON_SEED_NIAGARA_ENABLED === 'true';
const niagaraSeedSchedule = process.env.CRON_SEED_NIAGARA_SCHEDULE || '13 4 * * *';
// MyTruckPoint competitor prices (DD-022): Shopify collections, ~900 paced
// requests, about 50 to 75 minutes. Opt-in. 22:17 starts after the 19:32
// seed-all and ends before the 01:43 chain even at the 120-minute cap; Sunday
// is left out because the Magento attribute jobs hold the queue that day.
const mytruckpointSeedEnabled = process.env.CRON_SEED_MYTRUCKPOINT_ENABLED === 'true';
const mytruckpointSeedSchedule = process.env.CRON_SEED_MYTRUCKPOINT_SCHEDULE || '17 22 * * 1-6';
// off-road.ca competitor prices (REQ-161, DD-024): Shopify collections, paced
// 8 s apart because the store rate limits, capped at 105 minutes. Opt-in.
// 20:23 starts after the 19:32 seed-all and ends before MyTruckPoint at 22:17
// even at the cap; Sunday is left out for the Magento attribute jobs.
const offroadSeedEnabled = process.env.CRON_SEED_OFFROAD_ENABLED === 'true';
const offroadSeedSchedule = process.env.CRON_SEED_OFFROAD_SCHEDULE || '23 20 * * 1-6';
// Truck Part Superstore competitor prices (REQ-164, DD-025): Shopify
// collections, paced 5 s apart, capped at 120 minutes. Opt-in. 23:11 starts
// after MyTruckPoint (22:17, about 42 minutes); jobs it overlaps (Meyer 00:07,
// the 00:10 digest) are deferred, never dropped. The first measured run
// decides between this slot and 20:57 (if it takes under about 45 minutes).
// Sunday is left out for the Magento attribute jobs.
const tpsSeedEnabled = process.env.CRON_SEED_TPS_ENABLED === 'true';
const tpsSeedSchedule = process.env.CRON_SEED_TPS_SCHEDULE || '11 23 * * 1-6';
// Four Wheel Freedom competitor prices (REQ-239, DD-027): only the MetalCloak
// collection, about 3 paced requests, a minute or two. 21:07 sits after
// Off-Road.ca (20:23, up to 30 minutes) and before the 22:00 SKU status
// report and MyTruckPoint (22:17). Opt-in: off until the first real run.
const fwfSeedEnabled = process.env.CRON_SEED_FWF_ENABLED === 'true';
const fwfSeedSchedule = process.env.CRON_SEED_FWF_SCHEDULE || '7 21 * * 1-6';
// Big Country Customs competitor prices (REQ-239, DD-028): the MetalCloak
// search, 2 or 3 paced requests. 21:12, five minutes after Four Wheel Freedom.
// Opt-in: off until the first real run.
const bccSeedEnabled = process.env.CRON_SEED_BCC_ENABLED === 'true';
const bccSeedSchedule = process.env.CRON_SEED_BCC_SCHEDULE || '12 21 * * 1-6';
// West Coast Off Roaders competitor prices (REQ-239, DD-029): the vendor pages
// and the JSON of each MetalCloak product, about 112 paced requests, 10 to 12
// minutes. 21:20 ends by about 21:35, before the 22:00 SKU status report and
// MyTruckPoint (22:17). Opt-in: off until the first real run.
const wcoSeedEnabled = process.env.CRON_SEED_WCO_ENABLED === 'true';
const wcoSeedSchedule = process.env.CRON_SEED_WCO_SCHEDULE || '20 21 * * 1-6';
const testCronEnabled = process.env.CRON_TEST_ENABLED === 'true';
const testCronSchedule = process.env.CRON_TEST_SCHEDULE || '*/5 * * * *';
const testCronCommand = process.env.CRON_TEST_COMMAND || 'seed-orders';
const testCronJobName = process.env.CRON_TEST_JOB_NAME || 'Cron Test Job';
const testCronLogFile = process.env.CRON_TEST_LOG_FILE || `prisma/seeds/logs/${testCronCommand}.log`;
const testCronNotifyOnSuccess = process.env.CRON_TEST_NOTIFY_ON_SUCCESS
	? process.env.CRON_TEST_NOTIFY_ON_SUCCESS !== 'false'
	: commandCronNotifyOnSuccess;
const cancellationReportEnabled = process.env.CRON_CANCELLATION_REPORT_ENABLED !== 'false';
const cancellationReportSchedule = process.env.CRON_CANCELLATION_REPORT_SCHEDULE || '59 23 * * *';
const cancellationReportTimezone = process.env.CRON_CANCELLATION_REPORT_TIMEZONE || cronTimezone;
const skuStatusReportEnabled = process.env.CRON_SKU_STATUS_REPORT_ENABLED !== 'false';
const skuStatusReportSchedule = process.env.CRON_SKU_STATUS_REPORT_SCHEDULE || '0 22 * * *';
const skuStatusReportTimezone = process.env.CRON_SKU_STATUS_REPORT_TIMEZONE || cronTimezone;
const skuStatusWeeklyReportEnabled = process.env.CRON_SKU_STATUS_WEEKLY_REPORT_ENABLED !== 'false';
const skuStatusWeeklyReportSchedule = process.env.CRON_SKU_STATUS_WEEKLY_REPORT_SCHEDULE || '0 18 * * 5';
const skuStatusWeeklyReportTimezone = process.env.CRON_SKU_STATUS_WEEKLY_REPORT_TIMEZONE || skuStatusReportTimezone;
const cronDigestEnabled = process.env.CRON_DIGEST_ENABLED === 'true';
const cronDigestSchedule = process.env.CRON_DIGEST_SCHEDULE || '10 0 * * *';
const cronDigestTimezone = process.env.CRON_DIGEST_TIMEZONE || cronTimezone;
const qbFreshnessReportEnabled = process.env.CRON_QB_FRESHNESS_REPORT_ENABLED !== 'false';
const qbFreshnessReportSchedule = process.env.CRON_QB_FRESHNESS_REPORT_SCHEDULE || '15 9 * * *';
const qbFreshnessReportTimezone = process.env.CRON_QB_FRESHNESS_REPORT_TIMEZONE || cronTimezone;
// Requests digest (internal tickets): opt-in until the meeting decides the
// schedule and recipients (both are 100% env-driven).
const requestsDigestEnabled = process.env.CRON_REQUESTS_DIGEST_ENABLED === 'true';
const requestsDigestSchedule = process.env.CRON_REQUESTS_DIGEST_SCHEDULE || '0 8 * * *';
const requestsDigestTimezone = process.env.CRON_REQUESTS_DIGEST_TIMEZONE || cronTimezone;
const requestsWeeklyStatusEnabled = process.env.CRON_REQUESTS_WEEKLY_STATUS_ENABLED === 'true';
const requestsWeeklyStatusSchedule = process.env.CRON_REQUESTS_WEEKLY_STATUS_SCHEDULE || '15 8 * * 1';
const requestsWeeklyStatusTimezone = process.env.CRON_REQUESTS_WEEKLY_STATUS_TIMEZONE || requestsDigestTimezone;
// QuickBooks snapshot age thresholds (days). The lookup feeds fraud triage:
// stale data silently degrades the decision.
const qbStaleWarnDays = Number(process.env.QB_STALE_WARN_DAYS || 14);
const qbStaleCritDays = Number(process.env.QB_STALE_CRIT_DAYS || 30);
const cronChildTimeoutMs = Number(process.env.CRON_CHILD_TIMEOUT_MS || 10 * 60 * 60 * 1000);
const cronChildKillGraceMs = Number(process.env.CRON_CHILD_KILL_GRACE_MS || 10000);

// Command crons: executed via spawn("npm run <command>"). Every `command` MUST
// exist in package.json.scripts (validated at boot and by verify-cron).
function getCronJobDefinitions({ includeDisabled = false } = {}) {
	const jobs = [
		{
			enabled: dailySeedEnabled,
			schedule: dailySeedSchedule,
			command: 'seed-all',
			jobName: 'Daily Vendor Sync (seed-all)',
			logPrefix: 'Daily seed-all',
			reportLogFile: 'prisma/seeds/logs/seed-all.log',
			readSummaryFile: 'prisma/seeds/logs/seed-all-summary.json',
		},
		{
			enabled: ordersDeltaSeedEnabled,
			schedule: ordersDeltaSeedSchedule,
			command: 'seed-orders-delta',
			jobName: 'Orders Incremental Sync (delta)',
			logPrefix: 'Orders delta sync',
			reportLogFile: 'prisma/seeds/logs/seed-orders-delta.log',
			// Runs every few minutes: success stays silent, only failures notify
			notifyOnSuccess: false,
		},
		{
			enabled: allProductsSeedEnabled,
			schedule: allProductsSeedSchedule,
			command: 'seed-allProducts',
			jobName: 'Magento Products Sync',
			logPrefix: 'Magento products sync',
			reportLogFile: 'prisma/seeds/logs/seed-allProducts.log',
		},
		{
			enabled: meyerSeedEnabled,
			schedule: meyerSeedSchedule,
			command: 'seed-meyer',
			jobName: 'Meyer Sync',
			logPrefix: 'Meyer sync',
			reportLogFile: 'prisma/seeds/logs/seed-meyer.log',
		},
		{
			enabled: roughCountrySeedEnabled,
			schedule: roughCountrySeedSchedule,
			command: 'seed-roughCountry',
			jobName: 'Rough Country Sync',
			logPrefix: 'Rough Country sync',
			reportLogFile: 'prisma/seeds/logs/seed-roughCountry.log',
		},
		{
			enabled: magentoAttributesPriorityEnabled,
			schedule: magentoAttributesPrioritySchedule,
			command: 'magento-attributes-daily',
			jobName: 'Magento Attributes Daily Sync (Rough Country + KeyParts)',
			logPrefix: 'Magento attributes daily sync',
			reportLogFile: 'logs/magento-attributes-daily.log',
		},
		{
			enabled: magentoAttributesRoughEnabled,
			schedule: magentoAttributesRoughSchedule,
			command: 'magento-attributes-weekly',
			jobName: 'Magento Attributes Weekly Sync (Omix + AEV + MetalCloak)',
			logPrefix: 'Magento attributes weekly sync',
			reportLogFile: 'logs/magento-attributes-weekly.log',
		},
		{
			enabled: skuCostAlertEnabled,
			schedule: skuCostAlertSchedule,
			command: 'alert-sku-cost',
			jobName: `SKU Cost Alert Watch (${skuCostAlertSku})`,
			logPrefix: `SKU cost alert watch (${skuCostAlertSku})`,
			reportLogFile: 'logs/alert-sku-cost.log',
		},
		{
			enabled: cadDisabledUsWeeklyEnabled,
			schedule: cadDisabledUsWeeklySchedule,
			command: 'cad-disabled-us-enabled-weekly',
			jobName: 'CAD/US Status Weekly Fix',
			logPrefix: 'CAD/US weekly status fix',
			reportLogFile: 'logs/cad-disabled-us-enabled-weekly.log',
		},
		{
			enabled: keystoneFeedFetchEnabled,
			schedule: keystoneFeedFetchSchedule,
			command: 'feed-fetch-keystone',
			jobName: 'Keystone FTP Feed Fetch',
			logPrefix: 'Keystone FTP feed fetch',
			reportLogFile: 'logs/feed-fetch-keystone.log',
		},
		{
			enabled: keystoneFeedFetchCatchupEnabled,
			schedule: keystoneFeedFetchCatchupSchedule,
			command: 'feed-fetch-keystone-catchup',
			jobName: 'Keystone FTP Feed Fetch (catch-up)',
			logPrefix: 'Keystone FTP feed fetch catch-up',
			reportLogFile: 'logs/feed-fetch-keystone-catchup.log',
		},
		{
			enabled: keystoneFeedApplyEnabled,
			schedule: keystoneFeedApplySchedule,
			command: 'feed-apply-keystone',
			jobName: 'Keystone Prices Apply',
			logPrefix: 'Keystone prices apply',
			reportLogFile: 'logs/feed-apply-keystone.log',
		},
		{
			enabled: jrpFeedFetchEnabled,
			schedule: jrpFeedFetchSchedule,
			command: 'feed-fetch-jrp',
			jobName: 'JRP FTP Feed Fetch',
			logPrefix: 'JRP FTP feed fetch',
			reportLogFile: 'logs/feed-fetch-jrp.log',
		},
		{
			enabled: jrpFeedApplyEnabled,
			schedule: jrpFeedApplySchedule,
			command: 'feed-apply-jrp',
			jobName: 'JRP Prices Apply',
			logPrefix: 'JRP prices apply',
			reportLogFile: 'logs/feed-apply-jrp.log',
		},
		{
			enabled: feedsPruneEnabled,
			schedule: feedsPruneSchedule,
			command: 'feed-prune-apply',
			jobName: 'Feeds Retention Prune',
			logPrefix: 'Feeds retention prune',
			reportLogFile: 'logs/feed-prune.log',
		},
		{
			enabled: lowridersSeedEnabled,
			schedule: lowridersSeedSchedule,
			command: 'seed-lowriders',
			jobName: 'Lowriders Competitor Prices',
			logPrefix: 'Lowriders competitor prices',
			reportLogFile: 'prisma/seeds/logs/seed-lowriders.log',
		},
		{
			enabled: tdotSeedEnabled,
			schedule: tdotSeedSchedule,
			command: 'seed-tdot',
			jobName: 'TDOT Competitor Prices',
			logPrefix: 'TDOT competitor prices',
			reportLogFile: 'prisma/seeds/logs/seed-tdot.log',
		},
		{
			enabled: niagaraSeedEnabled,
			schedule: niagaraSeedSchedule,
			command: 'seed-niagara',
			jobName: 'Niagara Jeeps Competitor Prices',
			logPrefix: 'Niagara Jeeps competitor prices',
			reportLogFile: 'prisma/seeds/logs/seed-niagara.log',
		},
		{
			enabled: mytruckpointSeedEnabled,
			schedule: mytruckpointSeedSchedule,
			command: 'seed-mytruckpoint',
			jobName: 'MyTruckPoint Competitor Prices',
			logPrefix: 'MyTruckPoint competitor prices',
			reportLogFile: 'prisma/seeds/logs/seed-mytruckpoint.log',
		},
		{
			enabled: offroadSeedEnabled,
			schedule: offroadSeedSchedule,
			command: 'seed-offroad',
			jobName: 'Off-Road.ca Competitor Prices',
			logPrefix: 'Off-Road.ca competitor prices',
			reportLogFile: 'prisma/seeds/logs/seed-offroad.log',
		},
		{
			enabled: tpsSeedEnabled,
			schedule: tpsSeedSchedule,
			command: 'seed-tps',
			jobName: 'Truck Part Superstore Competitor Prices',
			logPrefix: 'Truck Part Superstore competitor prices',
			reportLogFile: 'prisma/seeds/logs/seed-tps.log',
		},
		{
			enabled: fwfSeedEnabled,
			schedule: fwfSeedSchedule,
			command: 'seed-fwf',
			jobName: 'Four Wheel Freedom Competitor Prices',
			logPrefix: 'Four Wheel Freedom competitor prices',
			reportLogFile: 'prisma/seeds/logs/seed-fwf.log',
		},
		{
			enabled: bccSeedEnabled,
			schedule: bccSeedSchedule,
			command: 'seed-bcc',
			jobName: 'Big Country Customs Competitor Prices',
			logPrefix: 'Big Country Customs competitor prices',
			reportLogFile: 'prisma/seeds/logs/seed-bcc.log',
		},
		{
			enabled: wcoSeedEnabled,
			schedule: wcoSeedSchedule,
			command: 'seed-wco',
			jobName: 'West Coast Off Roaders Competitor Prices',
			logPrefix: 'West Coast Off Roaders competitor prices',
			reportLogFile: 'prisma/seeds/logs/seed-wco.log',
		},
		{
			enabled: testCronEnabled,
			schedule: testCronSchedule,
			command: testCronCommand,
			jobName: testCronJobName,
			logPrefix: testCronJobName,
			reportLogFile: testCronLogFile,
			notifyOnSuccess: testCronNotifyOnSuccess,
		},
	];

	return jobs
		.filter((job) => includeDisabled || job.enabled !== false)
		.map((job) => ({
			notifyOnSuccess: commandCronNotifyOnSuccess,
			...job,
		}));
}

// Report crons: they run in-process inside server.js (with their own handlers).
// The `command` here is only a dashboard identifier: it is NOT an npm script.
function getReportCronJobDefinitions({ includeDisabled = false } = {}) {
	return [
		{
			enabled: cancellationReportEnabled,
			schedule: cancellationReportSchedule,
			command: 'report-order-cancellations-daily',
			jobName: 'Daily Cancelled Orders Report',
			logPrefix: 'Daily cancelled orders report',
			reportLogFile: 'logs/report-order-cancellations-daily.log',
			timezone: cancellationReportTimezone,
		},
		{
			enabled: skuStatusReportEnabled,
			schedule: skuStatusReportSchedule,
			command: 'report-sku-status-daily',
			jobName: 'Daily SKU Status Change Report',
			logPrefix: 'Daily SKU status change report',
			reportLogFile: 'logs/report-sku-status-daily.log',
			timezone: skuStatusReportTimezone,
		},
		{
			enabled: skuStatusWeeklyReportEnabled,
			schedule: skuStatusWeeklyReportSchedule,
			command: 'report-sku-status-weekly',
			jobName: 'Weekly SKU Status Change Report',
			logPrefix: 'Weekly SKU status change report',
			reportLogFile: 'logs/report-sku-status-weekly.log',
			timezone: skuStatusWeeklyReportTimezone,
		},
		{
			enabled: cronDigestEnabled,
			schedule: cronDigestSchedule,
			command: 'report-cron-digest-daily',
			jobName: 'Daily Cron Activity Digest',
			logPrefix: 'Daily cron activity digest',
			reportLogFile: 'logs/report-cron-digest-daily.log',
			timezone: cronDigestTimezone,
		},
		{
			enabled: qbFreshnessReportEnabled,
			schedule: qbFreshnessReportSchedule,
			command: 'report-quickbooks-freshness',
			jobName: 'QuickBooks Data Freshness Check',
			logPrefix: 'QuickBooks data freshness check',
			reportLogFile: 'logs/report-quickbooks-freshness.log',
			timezone: qbFreshnessReportTimezone,
		},
		{
			enabled: requestsDigestEnabled,
			schedule: requestsDigestSchedule,
			command: 'report-requests-digest',
			jobName: 'Daily Requests New Tickets Report',
			logPrefix: 'Daily requests new tickets report',
			reportLogFile: 'logs/report-requests-digest.log',
			timezone: requestsDigestTimezone,
		},
		{
			enabled: requestsWeeklyStatusEnabled,
			schedule: requestsWeeklyStatusSchedule,
			command: 'report-requests-status-weekly',
			jobName: 'Weekly Requests Status Report',
			logPrefix: 'Weekly requests status report',
			reportLogFile: 'logs/report-requests-status-weekly.log',
			timezone: requestsWeeklyStatusTimezone,
		},
	].filter((job) => includeDisabled || job.enabled !== false);
}

function getCronDashboardDefinitions() {
	return [
		...getCronJobDefinitions(),
		...getReportCronJobDefinitions(),
	];
}

module.exports = {
	getCronJobDefinitions,
	getReportCronJobDefinitions,
	getCronDashboardDefinitions,
	config: {
		cronEnabled,
		cronTimezone,
		commandCronNotifyOnSuccess,
		dailySeedEnabled,
		dailySeedSchedule,
		ordersDeltaSeedEnabled,
		ordersDeltaSeedSchedule,
		allProductsSeedEnabled,
		allProductsSeedSchedule,
		meyerSeedEnabled,
		meyerSeedSchedule,
		roughCountrySeedEnabled,
		roughCountrySeedSchedule,
		magentoAttributesPriorityEnabled,
		magentoAttributesPrioritySchedule,
		magentoAttributesRoughEnabled,
		magentoAttributesRoughSchedule,
		skuCostAlertEnabled,
		skuCostAlertSchedule,
		skuCostAlertSku,
		cadDisabledUsWeeklyEnabled,
		cadDisabledUsWeeklySchedule,
		keystoneFeedFetchEnabled,
		keystoneFeedFetchSchedule,
		keystoneFeedFetchCatchupEnabled,
		keystoneFeedFetchCatchupSchedule,
		keystoneFeedApplyEnabled,
		keystoneFeedApplySchedule,
		jrpFeedFetchEnabled,
		jrpFeedFetchSchedule,
		jrpFeedApplyEnabled,
		jrpFeedApplySchedule,
		feedsPruneEnabled,
		feedsPruneSchedule,
		lowridersSeedEnabled,
		lowridersSeedSchedule,
		niagaraSeedEnabled,
		niagaraSeedSchedule,
		mytruckpointSeedEnabled,
		mytruckpointSeedSchedule,
		offroadSeedEnabled,
		offroadSeedSchedule,
		tpsSeedEnabled,
		tpsSeedSchedule,
		fwfSeedEnabled,
		fwfSeedSchedule,
		bccSeedEnabled,
		bccSeedSchedule,
		wcoSeedEnabled,
		wcoSeedSchedule,
		testCronEnabled,
		testCronSchedule,
		testCronCommand,
		testCronJobName,
		testCronLogFile,
		testCronNotifyOnSuccess,
		cancellationReportEnabled,
		cancellationReportSchedule,
		cancellationReportTimezone,
		skuStatusReportEnabled,
		skuStatusReportSchedule,
		skuStatusReportTimezone,
		skuStatusWeeklyReportEnabled,
		skuStatusWeeklyReportSchedule,
		skuStatusWeeklyReportTimezone,
		cronDigestEnabled,
		cronDigestSchedule,
		cronDigestTimezone,
		qbFreshnessReportEnabled,
		qbFreshnessReportSchedule,
		qbFreshnessReportTimezone,
		requestsDigestEnabled,
		requestsDigestSchedule,
		requestsDigestTimezone,
		requestsWeeklyStatusEnabled,
		requestsWeeklyStatusSchedule,
		requestsWeeklyStatusTimezone,
		qbStaleWarnDays,
		qbStaleCritDays,
		cronChildTimeoutMs,
		cronChildKillGraceMs,
	},
};
