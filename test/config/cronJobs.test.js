const test = require('node:test');
const assert = require('node:assert');

const JRP_ENV_NAMES = [
	'CRON_FEED_FETCH_JRP_ENABLED',
	'CRON_FEED_FETCH_JRP_SCHEDULE',
	'CRON_FEED_APPLY_JRP_ENABLED',
	'CRON_FEED_APPLY_JRP_SCHEDULE',
	'CRON_SEED_NIAGARA_ENABLED',
	'CRON_SEED_NIAGARA_SCHEDULE',
	'CRON_SEED_MYTRUCKPOINT_ENABLED',
	'CRON_SEED_MYTRUCKPOINT_SCHEDULE',
	'CRON_SEED_OFFROAD_ENABLED',
	'CRON_SEED_OFFROAD_SCHEDULE',
	'CRON_SEED_TPS_ENABLED',
	'CRON_SEED_TPS_SCHEDULE',
];

// config/cron-jobs.js reads env at load, so each case loads a fresh copy.
function loadCronJobs(env) {
	const saved = Object.fromEntries(JRP_ENV_NAMES.map((name) => [name, process.env[name]]));
	JRP_ENV_NAMES.forEach((name) => delete process.env[name]);
	Object.assign(process.env, env);
	const modulePath = require.resolve('../../config/cron-jobs');
	delete require.cache[modulePath];
	try {
		return require(modulePath);
	} finally {
		JRP_ENV_NAMES.forEach((name) => {
			if (saved[name] === undefined) delete process.env[name];
			else process.env[name] = saved[name];
		});
		delete require.cache[modulePath];
	}
}

function findJob(cronJobs, command) {
	return cronJobs.getCronJobDefinitions({ includeDisabled: true }).find((job) => job.command === command);
}

test('JRP fetch and apply crons are off by default with their default schedules', () => {
	const cronJobs = loadCronJobs({});
	const fetchJob = findJob(cronJobs, 'feed-fetch-jrp');
	const applyJob = findJob(cronJobs, 'feed-apply-jrp');

	assert.strictEqual(fetchJob.enabled, false);
	assert.strictEqual(fetchJob.schedule, '20 9 * * *');
	assert.strictEqual(fetchJob.reportLogFile, 'logs/feed-fetch-jrp.log');
	assert.strictEqual(applyJob.enabled, false);
	assert.strictEqual(applyJob.schedule, '50 9 * * *');
	assert.strictEqual(applyJob.reportLogFile, 'logs/feed-apply-jrp.log');
	const enabledCommands = cronJobs.getCronJobDefinitions().map((job) => job.command);
	assert.ok(!enabledCommands.includes('feed-fetch-jrp'));
	assert.ok(!enabledCommands.includes('feed-apply-jrp'));
});

test('JRP crons turn on only with the exact value true and honour schedule overrides', () => {
	const cronJobs = loadCronJobs({
		CRON_FEED_FETCH_JRP_ENABLED: 'true',
		CRON_FEED_FETCH_JRP_SCHEDULE: '25 9 * * *',
		CRON_FEED_APPLY_JRP_ENABLED: 'yes',
	});

	assert.strictEqual(findJob(cronJobs, 'feed-fetch-jrp').enabled, true);
	assert.strictEqual(findJob(cronJobs, 'feed-fetch-jrp').schedule, '25 9 * * *');
	assert.strictEqual(findJob(cronJobs, 'feed-apply-jrp').enabled, false);
});

test('the MyTruckPoint cron is born off, evenings Monday to Saturday, and turns on only with true', () => {
	const off = findJob(loadCronJobs({}), 'seed-mytruckpoint');
	assert.strictEqual(off.enabled, false);
	assert.strictEqual(off.schedule, '17 22 * * 1-6');
	assert.strictEqual(off.jobName, 'MyTruckPoint Competitor Prices');
	assert.strictEqual(off.reportLogFile, 'prisma/seeds/logs/seed-mytruckpoint.log');
	assert.ok(!loadCronJobs({}).getCronJobDefinitions().some((job) => job.command === 'seed-mytruckpoint'));

	const on = findJob(loadCronJobs({ CRON_SEED_MYTRUCKPOINT_ENABLED: 'true', CRON_SEED_MYTRUCKPOINT_SCHEDULE: '17 22 * * 1,3,5' }), 'seed-mytruckpoint');
	assert.strictEqual(on.enabled, true);
	assert.strictEqual(on.schedule, '17 22 * * 1,3,5');
	assert.strictEqual(findJob(loadCronJobs({ CRON_SEED_MYTRUCKPOINT_ENABLED: 'yes' }), 'seed-mytruckpoint').enabled, false);
});

test('the off-road.ca cron is born off, at 20:23 Monday to Saturday, and turns on only with true', () => {
	const off = findJob(loadCronJobs({}), 'seed-offroad');
	assert.strictEqual(off.enabled, false);
	assert.strictEqual(off.schedule, '23 20 * * 1-6');
	assert.strictEqual(off.jobName, 'Off-Road.ca Competitor Prices');
	assert.strictEqual(off.reportLogFile, 'prisma/seeds/logs/seed-offroad.log');
	assert.ok(!loadCronJobs({}).getCronJobDefinitions().some((job) => job.command === 'seed-offroad'));

	const on = findJob(loadCronJobs({ CRON_SEED_OFFROAD_ENABLED: 'true', CRON_SEED_OFFROAD_SCHEDULE: '23 20 * * 2' }), 'seed-offroad');
	assert.strictEqual(on.enabled, true);
	assert.strictEqual(on.schedule, '23 20 * * 2');
	assert.strictEqual(findJob(loadCronJobs({ CRON_SEED_OFFROAD_ENABLED: 'yes' }), 'seed-offroad').enabled, false);
});

test('the Truck Part Superstore cron is born off, at 23:11 Monday to Saturday, and turns on only with true', () => {
	const off = findJob(loadCronJobs({}), 'seed-tps');
	assert.strictEqual(off.enabled, false);
	assert.strictEqual(off.schedule, '11 23 * * 1-6');
	assert.strictEqual(off.jobName, 'Truck Part Superstore Competitor Prices');
	assert.strictEqual(off.reportLogFile, 'prisma/seeds/logs/seed-tps.log');
	assert.ok(!loadCronJobs({}).getCronJobDefinitions().some((job) => job.command === 'seed-tps'));

	const on = findJob(loadCronJobs({ CRON_SEED_TPS_ENABLED: 'true', CRON_SEED_TPS_SCHEDULE: '57 20 * * 1-6' }), 'seed-tps');
	assert.strictEqual(on.enabled, true);
	assert.strictEqual(on.schedule, '57 20 * * 1-6');
	assert.strictEqual(findJob(loadCronJobs({ CRON_SEED_TPS_ENABLED: 'yes' }), 'seed-tps').enabled, false);
});

test('the Niagara Jeeps cron is born off, at 04:13, and turns on only with true', () => {
	const off = findJob(loadCronJobs({}), 'seed-niagara');
	assert.strictEqual(off.enabled, false);
	assert.strictEqual(off.schedule, '13 4 * * *');
	assert.strictEqual(off.reportLogFile, 'prisma/seeds/logs/seed-niagara.log');
	assert.ok(!loadCronJobs({}).getCronJobDefinitions().some((job) => job.command === 'seed-niagara'));

	const on = findJob(loadCronJobs({ CRON_SEED_NIAGARA_ENABLED: 'true', CRON_SEED_NIAGARA_SCHEDULE: '33 4 * * *' }), 'seed-niagara');
	assert.strictEqual(on.enabled, true);
	assert.strictEqual(on.schedule, '33 4 * * *');
	assert.strictEqual(findJob(loadCronJobs({ CRON_SEED_NIAGARA_ENABLED: '1' }), 'seed-niagara').enabled, false);
});
