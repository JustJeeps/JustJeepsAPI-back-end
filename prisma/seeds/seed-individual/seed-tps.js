// Truck Part Superstore competitor prices (REQ-164, DD-025). Thin entry: the
// run is the shared Shopify competitor run
// (services/competitors/shopifyCompetitorRun.js) bound to the Truck Part
// Superstore profile. The brands come from the rows of vendors_prefix.js that
// carry tps_code and tps_sku_prefixes.
//
//   npm run seed-tps                                   # collect + write
//   npm run seed-tps -- --dry-run                      # collect + match report, no writes
//   npm run seed-tps -- --collect-only                 # collect + snapshot, never opens the database
//   npm run seed-tps -- --brands=WAR,BIL --max-pages=2 # sample run (skips the size floors)
//   npm run seed-tps -- --from-snapshot <file>         # ingest a saved snapshot (.json.gz), no network
//
// Exit codes: 0 success, 1 failed (nothing written, except TPS_WRITE_FAILED
// and TPS_RUN_NOT_RECORDED, which say what was), 2 partial (written, the
// crawl stopped on its budget). Nothing is ever deleted: rows not seen are
// counted and reported.

const path = require('path');

const { createCompetitorRun, errorDetail } = require('../../../services/competitors/shopifyCompetitorRun');
const { TPS_PROFILE } = require('../../../lib/competitors/tps/profile');

const SNAPSHOT_DIR = path.join(__dirname, '..', 'logs', 'tps');
const { runSeed: runSeedTps, parseArgs, lastFullRunRows, EXIT_PARTIAL } = createCompetitorRun(TPS_PROFILE);

function buildDeps(argv) {
	const { buildCompetitorDeps } = require('../../../services/competitors/shopifyCompetitorDeps');
	const { getTpsConfig, getTpsOfflineConfig, DEFAULTS } = require('../../../config/tps');
	return buildCompetitorDeps({
		profile: TPS_PROFILE, argv, getConfig: getTpsConfig, getOfflineConfig: getTpsOfflineConfig, defaults: DEFAULTS,
		snapshotDir: SNAPSHOT_DIR, vendorsPrefix: require('../hard-code_data/vendors_prefix'),
	});
}

// Until the discovery maps brands (tps_code), a run by hand would take the
// lock, record a failed run and call the store for nothing: say why instead.
function noBrandsMessage(brands, argv) {
	if (brands.length || argv.some((a) => a.startsWith('--from-snapshot'))) return null;
	return 'TPS_NO_BRANDS: no brand is mapped to Truck Part Superstore yet (tps_code in vendors_prefix.js); run scripts/tps-brand-discovery.js first, see docs/COMPETITOR-TPS.md';
}

async function main() {
	let deps = null;
	try {
		deps = buildDeps(process.argv.slice(2));
		const refusal = noBrandsMessage(deps.brands, deps.argv);
		if (refusal) {
			console.error(`[tps] ${refusal}`);
			process.exitCode = 1;
			return;
		}
		const result = await runSeedTps(deps);
		process.exitCode = result.exitCode;
	} catch (error) {
		console.error(`[tps] fatal: ${errorDetail(error)}`);
		process.exitCode = 1;
	} finally {
		if (deps) await deps.disconnect();
	}
}

if (require.main === module) main();
module.exports = { runSeedTps, parseArgs, lastFullRunRows, EXIT_PARTIAL, buildDeps, noBrandsMessage };
