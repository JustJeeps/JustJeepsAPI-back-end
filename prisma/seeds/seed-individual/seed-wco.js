// West Coast Off Roaders competitor prices (REQ-239, DD-029). Thin entry: the run
// is the shared competitor run (services/competitors/shopifyCompetitorRun.js)
// bound to the West Coast Off Roaders profile, with the page-store collector
// (lib/competitors/pageStore) reading the vendor pages and the JSON of each product. The brands come
// from the rows of vendors_prefix.js that carry wco_code (today only MetalCloak,
// vendor term "metalcloak").
//
//   npm run seed-wco                                   # collect + write
//   npm run seed-wco -- --dry-run                      # collect + match report, no writes
//   npm run seed-wco -- --collect-only                 # collect + snapshot, never opens the database
//   npm run seed-wco -- --from-snapshot <file>         # ingest a saved snapshot, no network
//
// Exit codes: 0 success, 1 failed (nothing written, except WCO_WRITE_FAILED
// and WCO_RUN_NOT_RECORDED, which say what was). A run over its request or
// time budget fails (exit 1, nothing written): this store has no partial run.
// Nothing is ever deleted: rows not seen are counted and reported.

const path = require('path');

const { createCompetitorRun, errorDetail } = require('../../../services/competitors/shopifyCompetitorRun');
const { WCO_PROFILE } = require('../../../lib/competitors/wco/profile');

const SNAPSHOT_DIR = path.join(__dirname, '..', 'logs', 'wco');
const { runSeed: runSeedWco, parseArgs, lastFullRunRows, EXIT_PARTIAL } = createCompetitorRun(WCO_PROFILE);

function buildDeps(argv) {
	const { buildCompetitorDeps } = require('../../../services/competitors/shopifyCompetitorDeps');
	const { createPageCollector } = require('../../../lib/competitors/pageStore/collect');
	const { readBrand } = require('../../../lib/competitors/wco/read');
	const { getWcoConfig, getWcoOfflineConfig, DEFAULTS } = require('../../../config/wco');
	return buildCompetitorDeps({
		profile: WCO_PROFILE, argv, getConfig: getWcoConfig, getOfflineConfig: getWcoOfflineConfig, defaults: DEFAULTS,
		snapshotDir: SNAPSHOT_DIR, vendorsPrefix: require('../hard-code_data/vendors_prefix'),
		collector: createPageCollector(WCO_PROFILE, { readBrand }),
	});
}

// A run by hand with no brand mapped would take the lock, record a failed run
// and call the store for nothing: say why instead.
function noBrandsMessage(brands, argv) {
	if (brands.length || argv.some((a) => a.startsWith('--from-snapshot'))) return null;
	return 'WCO_NO_BRANDS: no brand is mapped to West Coast Off Roaders (wco_code in vendors_prefix.js)';
}

async function main() {
	let deps = null;
	try {
		deps = buildDeps(process.argv.slice(2));
		const refusal = noBrandsMessage(deps.brands, deps.argv);
		if (refusal) {
			console.error(`[wco] ${refusal}`);
			process.exitCode = 1;
			return;
		}
		const result = await runSeedWco(deps);
		process.exitCode = result.exitCode;
	} catch (error) {
		console.error(`[wco] fatal: ${errorDetail(error)}`);
		process.exitCode = 1;
	} finally {
		if (deps) await deps.disconnect();
	}
}

if (require.main === module) main();
module.exports = { runSeedWco, parseArgs, lastFullRunRows, EXIT_PARTIAL, buildDeps, noBrandsMessage };
