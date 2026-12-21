// Four Wheel Freedom competitor prices (REQ-239, DD-027). Thin entry: the run
// is the shared Shopify competitor run
// (services/competitors/shopifyCompetitorRun.js) bound to the Four Wheel
// Freedom profile. The brands come from the rows of vendors_prefix.js that
// carry fwf_code (today only MetalCloak, collection "metalcloak").
//
//   npm run seed-fwf                                   # collect + write
//   npm run seed-fwf -- --dry-run                      # collect + match report, no writes
//   npm run seed-fwf -- --collect-only                 # collect + snapshot, never opens the database
//   npm run seed-fwf -- --from-snapshot <file>         # ingest a saved snapshot, no network
//
// Exit codes: 0 success, 1 failed (nothing written, except FWF_WRITE_FAILED
// and FWF_RUN_NOT_RECORDED, which say what was), 2 partial (written, the
// crawl stopped on its budget). Nothing is ever deleted: rows not seen are
// counted and reported.

const path = require('path');

const { createCompetitorRun, errorDetail } = require('../../../services/competitors/shopifyCompetitorRun');
const { FWF_PROFILE } = require('../../../lib/competitors/fwf/profile');

const SNAPSHOT_DIR = path.join(__dirname, '..', 'logs', 'fwf');
const { runSeed: runSeedFwf, parseArgs, lastFullRunRows, EXIT_PARTIAL } = createCompetitorRun(FWF_PROFILE);

function buildDeps(argv) {
	const { buildCompetitorDeps } = require('../../../services/competitors/shopifyCompetitorDeps');
	const { getFwfConfig, getFwfOfflineConfig, DEFAULTS } = require('../../../config/fwf');
	return buildCompetitorDeps({
		profile: FWF_PROFILE, argv, getConfig: getFwfConfig, getOfflineConfig: getFwfOfflineConfig, defaults: DEFAULTS,
		snapshotDir: SNAPSHOT_DIR, vendorsPrefix: require('../hard-code_data/vendors_prefix'),
	});
}

// A run by hand with no brand mapped would take the lock, record a failed run
// and call the store for nothing: say why instead.
function noBrandsMessage(brands, argv) {
	if (brands.length || argv.some((a) => a.startsWith('--from-snapshot'))) return null;
	return 'FWF_NO_BRANDS: no brand is mapped to Four Wheel Freedom (fwf_code in vendors_prefix.js)';
}

async function main() {
	let deps = null;
	try {
		deps = buildDeps(process.argv.slice(2));
		const refusal = noBrandsMessage(deps.brands, deps.argv);
		if (refusal) {
			console.error(`[fwf] ${refusal}`);
			process.exitCode = 1;
			return;
		}
		const result = await runSeedFwf(deps);
		process.exitCode = result.exitCode;
	} catch (error) {
		console.error(`[fwf] fatal: ${errorDetail(error)}`);
		process.exitCode = 1;
	} finally {
		if (deps) await deps.disconnect();
	}
}

if (require.main === module) main();
module.exports = { runSeedFwf, parseArgs, lastFullRunRows, EXIT_PARTIAL, buildDeps, noBrandsMessage };
