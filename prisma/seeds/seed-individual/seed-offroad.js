// off-road.ca competitor prices (REQ-161, DD-024). Thin entry: the run is the shared
// Shopify competitor run (services/competitors/shopifyCompetitorRun.js) bound
// to the off-road.ca profile. The brands come from the rows of
// vendors_prefix.js that carry offroad_code and offroad_sku_prefixes.
//
//   npm run seed-offroad                                   # collect + write
//   npm run seed-offroad -- --dry-run                      # collect + match report, no writes
//   npm run seed-offroad -- --collect-only                 # collect + snapshot, never opens the database
//   npm run seed-offroad -- --brands=ROU,ARB --max-pages=2 # sample run (skips the size floors)
//   npm run seed-offroad -- --from-snapshot <file>         # ingest a saved snapshot (.json.gz), no network
//
// Besides the brand collections, the run reads the store's Jeep vehicle
// collections and keeps the products whose vendor is in the reviewed table
// (lib/competitors/offroad/vendors.js), DD-024 v2. OFFROAD_MIXED_COLLECTIONS=false
// turns that off. OFFROAD_VENDOR_DISCOVERY=true (with --collect-only only) also
// keeps vendors named exactly like one of our brands, to propose the table.
//
// Exit codes: 0 success, 1 failed (nothing written, except
// OFFROAD_WRITE_FAILED and OFFROAD_RUN_NOT_RECORDED, which say what
// was), 2 partial (written, the crawl stopped on its budget). Nothing is ever
// deleted: rows not seen are counted and reported.

const path = require('path');

const { createCompetitorRun, errorDetail } = require('../../../services/competitors/shopifyCompetitorRun');
const { OFFROAD_PROFILE } = require('../../../lib/competitors/offroad/profile');

const SNAPSHOT_DIR = path.join(__dirname, '..', 'logs', 'offroad');
const { runSeed: runSeedOffroad, parseArgs, lastFullRunRows, EXIT_PARTIAL } = createCompetitorRun(OFFROAD_PROFILE);

// The mixed collections of a run, or null when turned off (DD-024 v2).
function mixedOf(env, vendorsPrefix) {
	if (env.OFFROAD_MIXED_COLLECTIONS === 'false') return null;
	const { buildOffroadMixed } = require('../../../lib/competitors/offroad/mixed');
	return (brands) => buildOffroadMixed(brands, { vendorsPrefix, discovery: env.OFFROAD_VENDOR_DISCOVERY === 'true' });
}

function buildDeps(argv, env = process.env) {
	const { buildCompetitorDeps } = require('../../../services/competitors/shopifyCompetitorDeps');
	const { getOffroadConfig, getOffroadOfflineConfig, DEFAULTS } = require('../../../config/offroad');
	const vendorsPrefix = require('../hard-code_data/vendors_prefix');
	const deps = buildCompetitorDeps({
		profile: OFFROAD_PROFILE, argv, getConfig: getOffroadConfig, getOfflineConfig: getOffroadOfflineConfig, defaults: DEFAULTS,
		snapshotDir: SNAPSHOT_DIR, vendorsPrefix, mixed: mixedOf(env, vendorsPrefix),
	});
	return { ...deps, validateSnapshot: replayGuard(deps.validateSnapshot, env, deps.logger) };
}

// A replayed snapshot keeps only reviewed vendors from the Jeep collections.
function replayGuard(validateSnapshot, env, logger) {
	const { restrictToTable } = require('../../../lib/competitors/offroad/mixed');
	return (payload) => {
		const { payload: kept, dropped } = restrictToTable(validateSnapshot(payload), { enabled: env.OFFROAD_MIXED_COLLECTIONS !== 'false' });
		if (dropped) logger.warn(`[offroad] replay: ${dropped} items of the Jeep collections are not in the reviewed vendor table and were left out`);
		return kept;
	};
}

// Discovery assigns vendors by name, unreviewed: it may only feed a snapshot
// for the review, never a write.
function discoveryMessage(env, argv) {
	if (env.OFFROAD_VENDOR_DISCOVERY !== 'true' || argv.includes('--collect-only')) return null;
	return 'OFFROAD_DISCOVERY_WRITE: OFFROAD_VENDOR_DISCOVERY=true is allowed with --collect-only only';
}

// Until the discovery maps brands (offroad_code), a run by hand would take
// the lock, record a failed run and call the store for nothing: say why instead.
function noBrandsMessage(brands, argv) {
	if (brands.length || argv.some((a) => a.startsWith('--from-snapshot'))) return null;
	return 'OFFROAD_NO_BRANDS: no brand is mapped to off-road.ca yet (offroad_code in vendors_prefix.js); run scripts/offroad-brand-discovery.js first, see docs/COMPETITOR-OFFROAD.md';
}

async function main() {
	let deps = null;
	try {
		const argv = process.argv.slice(2);
		const discovery = discoveryMessage(process.env, argv);
		if (discovery) {
			console.error(`[offroad] ${discovery}`);
			process.exitCode = 1;
			return;
		}
		deps = buildDeps(argv);
		const refusal = noBrandsMessage(deps.brands, deps.argv);
		if (refusal) {
			console.error(`[offroad] ${refusal}`);
			process.exitCode = 1;
			return;
		}
		const result = await runSeedOffroad(deps);
		process.exitCode = result.exitCode;
	} catch (error) {
		console.error(`[offroad] fatal: ${errorDetail(error)}`);
		process.exitCode = 1;
	} finally {
		if (deps) await deps.disconnect();
	}
}

if (require.main === module) main();
module.exports = { runSeedOffroad, parseArgs, lastFullRunRows, EXIT_PARTIAL, buildDeps, noBrandsMessage, discoveryMessage, mixedOf, replayGuard };
