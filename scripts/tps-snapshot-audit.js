/* eslint-disable no-console */
// Offline audit of a Truck Part Superstore collect snapshot (REQ-164, DD-025).
// Reads one collect-only snapshot (copied from the server) and one read-only
// export of our products, checks them against the current tps_* mapping in
// vendors_prefix.js and writes, under --out:
//   audit.csv                      per brand: status, pages, products, kept items, foreign, ds_ codes
//                                  (mapped or not), uncoded and odd SKUs, letters learned, matches now
//                                  and with the proposed prefixes, pages per match, verdict
//   proposal-with-prefixes.txt     vendors_prefix.js lines of the brands to keep, final prefixes
//   unmapped-prefixes.csv          ds_ codes seen on a brand's listings and not mapped to it
// No network, no database.
//
//   node scripts/tps-snapshot-audit.js --snapshot <tps-collect-*.json.gz> --catalog <products.json> --out <dir>
// products.json: [{ "sku", "searchable_sku", "status", "jj_prefix" }, ...]

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const vendorsPrefix = require('../prisma/seeds/hard-code_data/vendors_prefix');
const { TPS_PROFILE } = require('../lib/competitors/tps/profile');
const { createBrandReader } = require('../lib/competitors/shopify/brands');
const { toCsv } = require('../lib/competitors/shopify/csv');
const { auditBrands, proposalLines } = require('../lib/competitors/tps/audit');

const KNOWN_ARGS = ['--snapshot', '--catalog', '--out'];
function arg(argv, name) {
	const unknown = argv.slice(2).filter((a) => a.startsWith('--')).find((a) => !KNOWN_ARGS.includes(a));
	if (unknown) throw new Error(`unknown argument ${unknown}; known: ${KNOWN_ARGS.join(', ')}`);
	const i = argv.indexOf(name);
	if (i < 0 || !argv[i + 1]) throw new Error(`${name} <path> is required`);
	return argv[i + 1];
}

const readMaybeGzip = (file) => (file.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(file)) : fs.readFileSync(file)).toString('utf8');

function readSnapshot(file) {
	const payload = JSON.parse(readMaybeGzip(file));
	if (!payload || payload.source !== TPS_PROFILE.key) throw new Error(`${file} is not a ${TPS_PROFILE.competitor.name} snapshot`);
	if (!Array.isArray(payload.items) || !Array.isArray(payload.brandStats)) throw new Error(`${file} has no items or brandStats`);
	return payload;
}

const percent = (n) => (n === null ? '' : n.toFixed(2));
const auditRow = (r) => ({
	'Our brand': `${r.brandName} (${r.jjPrefix})`, Collection: r.handle, Status: r.status, Pages: r.pages, Products: r.products, 'Kept items': r.items,
	Foreign: r.foreign, 'ds_ codes': r.codes.map((c) => `${c.code}=${c.count}${c.mapped ? '' : ' (not mapped)'}`).join(' '), Uncoded: r.uncoded,
	'Odd SKUs': r.oddSkus, 'Letters learned': r.learnedLetters.join(' '), 'Matched now': r.matchedNow, 'Matched with proposal': r.matchedProposed,
	'Pages per match': percent(r.pagesPerMatch), Verdict: r.verdict,
});

function main(argv = process.argv) {
	const payload = readSnapshot(arg(argv, '--snapshot'));
	const catalog = JSON.parse(fs.readFileSync(arg(argv, '--catalog'), 'utf8'));
	const out = arg(argv, '--out');
	fs.mkdirSync(out, { recursive: true });
	const brands = createBrandReader(TPS_PROFILE).readBrands(vendorsPrefix);
	if (!brands.length) throw new Error('no brand is mapped to Truck Part Superstore (tps_code in vendors_prefix.js)');
	const rows = auditBrands({ items: payload.items, brandStats: payload.brandStats, brands, catalog });
	const audit = rows.map(auditRow);
	fs.writeFileSync(path.join(out, 'audit.csv'), toCsv(Object.keys(audit[0]), audit));
	fs.writeFileSync(path.join(out, 'proposal-with-prefixes.txt'), `${proposalLines(rows).join('\n')}\n`);
	const unmapped = rows.flatMap((r) => r.codes.filter((c) => !c.mapped).map((c) => ({ 'Our brand': `${r.brandName} (${r.jjPrefix})`, Code: c.code, Listings: c.count })));
	fs.writeFileSync(path.join(out, 'unmapped-prefixes.csv'), toCsv(['Our brand', 'Code', 'Listings'], unmapped));
	const sum = (field) => rows.reduce((n, r) => n + r[field], 0);
	const count = (v) => rows.filter((r) => r.verdict === v).length;
	console.log(`[tps] audit: ${rows.length} brands, ${payload.items.length} items; matched now ${sum('matchedNow')}, with the proposal ${sum('matchedProposed')}; keep=${count('keep')} review=${count('review')} unmap=${count('unmap')}; ${unmapped.length} unmapped codes`);
	console.log(`[tps] outputs in ${out}`);
}

module.exports = { main };

if (require.main === module) {
	try {
		main();
	} catch (error) {
		console.error(`[tps] audit FAILED: ${error.message}`);
		process.exitCode = 1;
	}
}
