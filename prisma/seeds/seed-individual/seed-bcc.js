// Big Country Customs competitor prices (REQ-239, DD-028). Thin entry: the run
// is the shared competitor run (services/competitors/shopifyCompetitorRun.js)
// bound to the Big Country Customs profile, with the page-store collector
// (lib/competitors/pageStore) reading the store's search pages. The brands come
// from the rows of vendors_prefix.js that carry bcc_code (today only MetalCloak,
// search term "metalcloak").
//
//   npm run seed-bcc                                   # collect + write
//   npm run seed-bcc -- --dry-run                      # collect + match report, no writes
//   npm run seed-bcc -- --collect-only                 # collect + snapshot, never opens the database
//   npm run seed-bcc -- --from-snapshot <file>         # ingest a saved snapshot, no network
//
// Exit codes: 0 success, 1 failed (nothing written, except BCC_WRITE_FAILED
// and BCC_RUN_NOT_RECORDED, which say what was). A run over its request or
// time budget fails (exit 1, nothing written): this store has no partial run.
// Nothing is ever deleted: rows not seen are counted and reported.

const path = require('path');

const { createCompetitorRun, errorDetail } = require('../../../services/competitors/shopifyCompetitorRun');
const { BCC_PROFILE } = require('../../../lib/competitors/bcc/profile');

const SNAPSHOT_DIR = path.join(__dirname, '..', 'logs', 'bcc');
const { runSeed: runSeedBcc, parseArgs, lastFullRunRows, EXIT_PARTIAL } = createCompetitorRun(BCC_PROFILE);

function buildDeps(argv) {
	const { buildCompetitorDeps } = require('../../../services/competitors/shopifyCompetitorDeps');
	const { createPageCollector } = require('../../../lib/competitors/pageStore/collect');
	const { readBrand } = require('../../../lib/competitors/bcc/read');
	const { getBccConfig, getBccOfflineConfig, DEFAULTS } = require('../../../config/bcc');
	return buildCompetitorDeps({
		profile: BCC_PROFILE, argv, getConfig: getBccConfig, getOfflineConfig: getBccOfflineConfig, defaults: DEFAULTS,
		snapshotDir: SNAPSHOT_DIR, vendorsPrefix: require('../hard-code_data/vendors_prefix'),
		collector: createPageCollector(BCC_PROFILE, { readBrand }),
	});
}

// A run by hand with no brand mapped would take the lock, record a failed run
// and call the store for nothing: say why instead.
function noBrandsMessage(brands, argv) {
	if (brands.length || argv.some((a) => a.startsWith('--from-snapshot'))) return null;
	return 'BCC_NO_BRANDS: no brand is mapped to Big Country Customs (bcc_code in vendors_prefix.js)';
}

async function main() {
	let deps = null;
	try {
		deps = buildDeps(process.argv.slice(2));
		const refusal = noBrandsMessage(deps.brands, deps.argv);
		if (refusal) {
			console.error(`[bcc] ${refusal}`);
			process.exitCode = 1;
			return;
		}
		const result = await runSeedBcc(deps);
		process.exitCode = result.exitCode;
	} catch (error) {
		console.error(`[bcc] fatal: ${errorDetail(error)}`);
		process.exitCode = 1;
	} finally {
		if (deps) await deps.disconnect();
	}
}

if (require.main === module) main();
module.exports = { runSeedBcc, parseArgs, lastFullRunRows, EXIT_PARTIAL, buildDeps, noBrandsMessage };
