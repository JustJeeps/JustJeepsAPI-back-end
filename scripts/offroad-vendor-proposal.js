/* eslint-disable no-console */
// Proposes the off-road.ca vendor table (lib/competitors/offroad/vendors.js,
// DD-024 v2) from a discovery collect: a snapshot written by
//   OFFROAD_VENDOR_DISCOVERY=true npm run seed-offroad -- --collect-only
// and one read-only export of our products. For every vendor text found in
// the snapshot it learns the store's prefix before the part number
// (learnSkuPrefix) against that brand's products and counts the matches. No
// network, no database. Writes into --out:
//   vendor-proposal.csv      one line per vendor: our brand, listings, raw and prefix matches, prefixes, suggestion
//   vendors-proposal.txt     table lines for the vendors suggested "add", to review and paste into vendors.js
//   unassigned-vendors.csv   vendors of the mixed collections that no rule gave to our brands (for names like ICON)
//
//   node scripts/offroad-vendor-proposal.js --snapshot <collect.json.gz> --catalog <products.json> --out <dir>
// products.json: [{ "sku", "searchable_sku", "status", "jj_prefix" }, ...]

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const { learnSkuPrefix } = require('../lib/competitors/offroad/discovery');
const { OFFROAD_VENDORS } = require('../lib/competitors/offroad/vendors');
const { vendorKey } = require('../lib/competitors/offroad/mixed');
const { toCsv } = require('../lib/competitors/shopify/csv');

// A vendor is suggested for the table only with this many matches: one or
// two can be chance, and the review sees them as "review".
const MIN_MATCHES_TO_ADD = 3;

function arg(argv, name) {
	const i = argv.indexOf(name);
	if (i < 0 || !argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${name} <path> is required`);
	return argv[i + 1];
}

function readSnapshot(file) {
	const body = fs.readFileSync(file);
	const payload = JSON.parse((file.endsWith('.gz') ? zlib.gunzipSync(body) : body).toString('utf8'));
	if (!payload || payload.source !== 'offroad' || !Array.isArray(payload.items)) throw new Error(`${file} is not an off-road.ca snapshot`);
	if (!Array.isArray(payload.mixedStats)) throw new Error(`${file} has no mixed collections: collect with the Jeep collections on`);
	return payload;
}

function groupItems(items) {
	const groups = new Map();
	for (const item of items) {
		const key = `${vendorKey(item.vendor)}|${item.jjPrefix}`;
		const group = groups.get(key) || { vendor: vendorKey(item.vendor), jjPrefix: item.jjPrefix, skus: [] };
		group.skus.push(item.competitorSku);
		groups.set(key, group);
	}
	return [...groups.values()];
}

function suggestionOf(group, learned) {
	if (OFFROAD_VENDORS[group.vendor]) return OFFROAD_VENDORS[group.vendor].jjPrefix === group.jjPrefix ? 'in table' : 'CONFLICT with table';
	if (learned.matchedWithPrefixes >= MIN_MATCHES_TO_ADD) return 'add';
	return learned.matchedWithPrefixes > 0 ? 'review' : 'leave out';
}

function unassignedRows(mixedStats) {
	const total = {};
	for (const m of mixedStats) for (const [vendor, n] of Object.entries(m.unassignedVendors || {})) total[vendor] = (total[vendor] || 0) + n;
	return Object.entries(total).sort((a, b) => b[1] - a[1]).map(([vendor, n]) => ({ Vendor: vendor, Products: n }));
}

function main(argv = process.argv) {
	const payload = readSnapshot(arg(argv, '--snapshot'));
	const catalog = JSON.parse(fs.readFileSync(arg(argv, '--catalog'), 'utf8'));
	const out = arg(argv, '--out');
	fs.mkdirSync(out, { recursive: true });
	const byBrand = new Map();
	for (const p of catalog) byBrand.set(p.jj_prefix, [...(byBrand.get(p.jj_prefix) || []), p]);

	const groups = groupItems(payload.items).map((group) => {
		const learned = learnSkuPrefix(group.skus, byBrand.get(group.jjPrefix) || []);
		return { ...group, learned, suggestion: suggestionOf(group, learned) };
	}).sort((a, b) => b.learned.matchedWithPrefixes - a.learned.matchedWithPrefixes || (a.vendor < b.vendor ? -1 : 1));

	const rows = groups.map((g) => ({
		Vendor: g.vendor, 'Our brand': g.jjPrefix, Listings: g.learned.total, 'Raw matches': g.learned.rawMatched,
		'With prefixes': g.learned.matchedWithPrefixes, Prefixes: g.learned.prefixes.join(' '), 'Our products': (byBrand.get(g.jjPrefix) || []).length,
		Suggestion: g.suggestion,
	}));
	fs.writeFileSync(path.join(out, 'vendor-proposal.csv'), toCsv(Object.keys(rows[0] || { Vendor: '' }), rows));
	// The vendor text comes from the store: every value is written as a JSON
	// string literal, so no text of theirs can end the literal or the line.
	const lines = groups.filter((g) => g.suggestion === 'add')
		.map((g) => `\t${JSON.stringify(g.vendor)}: { jjPrefix: ${JSON.stringify(g.jjPrefix)}, skuPrefixes: ${JSON.stringify(g.learned.prefixes)} }, // ${g.learned.matchedWithPrefixes} of ${g.learned.total}`);
	fs.writeFileSync(path.join(out, 'vendors-proposal.txt'), `${lines.join('\n')}\n`);
	const unassigned = unassignedRows(payload.mixedStats);
	fs.writeFileSync(path.join(out, 'unassigned-vendors.csv'), toCsv(['Vendor', 'Products'], unassigned));
	const count = (s) => groups.filter((g) => g.suggestion === s).length;
	const added = groups.filter((g) => g.suggestion === 'add').reduce((n, g) => n + g.learned.matchedWithPrefixes, 0);
	console.log(`[offroad] vendor proposal: ${groups.length} vendors; add ${count('add')} (${added} matches), review ${count('review')}, leave out ${count('leave out')}, in table ${count('in table')}, conflicts ${count('CONFLICT with table')}; ${unassigned.length} vendors left out of the mixed collections`);
	return { groups, unassigned };
}

module.exports = { main, MIN_MATCHES_TO_ADD };

if (require.main === module) {
	try {
		main();
	} catch (error) {
		console.error(`[offroad] vendor proposal FAILED: ${error.message}`);
		process.exitCode = 1;
	}
}
