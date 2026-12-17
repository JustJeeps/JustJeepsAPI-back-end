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
// Exit codes: 0 success, 1 failed (nothing written, except
// OFFROAD_WRITE_FAILED and OFFROAD_RUN_NOT_RECORDED, which say what
// was), 2 partial (written, the crawl stopped on its budget). Nothing is ever
// deleted: rows not seen are counted and reported.

const path = require('path');

const { createCompetitorRun, errorDetail } = require('../../../services/competitors/shopifyCompetitorRun');
const { OFFROAD_PROFILE } = require('../../../lib/competitors/offroad/profile');

const SNAPSHOT_DIR = path.join(__dirname, '..', 'logs', 'offroad');
const { runSeed: runSeedOffroad, parseArgs, lastFullRunRows, EXIT_PARTIAL } = createCompetitorRun(OFFROAD_PROFILE);

function buildDeps(argv) {
	const { buildCompetitorDeps } = require('../../../services/competitors/shopifyCompetitorDeps');
	const { getOffroadConfig, getOffroadOfflineConfig, DEFAULTS } = require('../../../config/offroad');
	return buildCompetitorDeps({
		profile: OFFROAD_PROFILE, argv, getConfig: getOffroadConfig, getOfflineConfig: getOffroadOfflineConfig, defaults: DEFAULTS,
		snapshotDir: SNAPSHOT_DIR, vendorsPrefix: require('../hard-code_data/vendors_prefix'),
	});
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
		deps = buildDeps(process.argv.slice(2));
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
module.exports = { runSeedOffroad, parseArgs, lastFullRunRows, EXIT_PARTIAL, buildDeps, noBrandsMessage };
