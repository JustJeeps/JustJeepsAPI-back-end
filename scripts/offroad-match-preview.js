/* eslint-disable no-console */
// Offline match preview for off-road.ca (REQ-161, DD-024). Reads the output of
// scripts/offroad-brand-discovery.js (copied from the server) and one
// read-only export of our products, and for every candidate brand that was
// not rejected learns the text glued before the part number (learnSkuPrefix)
// and measures how many sampled SKUs would match. No network, no database.
// Writes next to the discovery output:
//   preview.csv                    per candidate: SKUs sampled, raw matches, matches with the learned prefixes, prefixes
//   proposal-with-prefixes.txt     vendors_prefix.js lines of the auto brands, prefixes filled in
//   shared-bare-skus.csv           sampled SKUs that raw-match products of two of our brands (written for neither)
//
//   node scripts/offroad-match-preview.js --discovery <dir> --catalog <products.json>
// products.json: [{ "sku", "searchable_sku", "status", "jj_prefix" }, ...]

const fs = require('fs');
const path = require('path');

const { learnSkuPrefix, proposalLines } = require('../lib/competitors/offroad/discovery');
const { buildProductIndex, canonicalPartNumber } = require('../lib/competitors/skuMatch');
const { toCsv } = require('../lib/competitors/shopify/csv');

function arg(argv, name) {
	const i = argv.indexOf(name);
	if (i < 0 || !argv[i + 1]) throw new Error(`${name} <path> is required`);
	return argv[i + 1];
}

const safeName = (name) => name.replace(/[^a-zA-Z0-9_.-]+/g, '_');
const skusOf = (page) => (page.products || []).flatMap((p) => (p.variants || []).map((v) => String(v.sku ?? '').trim())).filter(Boolean);

function groupByBrand(catalog) {
	const byBrand = new Map();
	for (const p of catalog) byBrand.set(p.jj_prefix, [...(byBrand.get(p.jj_prefix) || []), p]);
	return byBrand;
}

function sharedBareSkus(samples, byBrand) {
	const indexes = new Map([...byBrand].map(([prefix, list]) => [prefix, buildProductIndex(list.filter((p) => String(p.searchable_sku ?? '').trim()))]));
	const rows = [];
	for (const { jjPrefix, skus } of samples) {
		for (const sku of skus) {
			const key = canonicalPartNumber(sku);
			const others = [...indexes].filter(([prefix, index]) => prefix !== jjPrefix && index.has(key)).map(([prefix]) => prefix);
			if (others.length && indexes.get(jjPrefix)?.has(key)) rows.push({ 'Off-Road.ca SKU': sku, 'Our brand': jjPrefix, 'Also matches': others.join(' ') });
		}
	}
	return rows;
}

function main(argv = process.argv) {
	const dir = arg(argv, '--discovery');
	const catalog = JSON.parse(fs.readFileSync(arg(argv, '--catalog'), 'utf8'));
	const { decisions } = JSON.parse(fs.readFileSync(path.join(dir, 'discovery.json'), 'utf8'));
	const byBrand = groupByBrand(catalog);
	const samples = [];
	const learned = decisions.filter((d) => d.status !== 'rejected').map((d) => {
		const page = JSON.parse(fs.readFileSync(path.join(dir, 'cache', `${safeName(`page1-${d.handle}`)}.json`), 'utf8'));
		const skus = skusOf(page);
		samples.push({ jjPrefix: d.jjPrefix, skus });
		return { ...d, ...learnSkuPrefix(skus, byBrand.get(d.jjPrefix) || []) };
	});
	const rows = learned.map((d) => ({
		'Our brand': `${d.brandName} (${d.jjPrefix})`, Collection: d.handle, Status: d.status, 'SKUs sampled': d.total,
		'Raw matches': d.rawMatched, 'With prefixes': d.matchedWithPrefixes, Prefixes: d.prefixes.join(' '),
		'Match rate': d.total ? `${Math.round((d.matchedWithPrefixes / d.total) * 100)}%` : '0%', 'Our products': (byBrand.get(d.jjPrefix) || []).length,
	}));
	fs.writeFileSync(path.join(dir, 'preview.csv'), toCsv(Object.keys(rows[0] || { 'Our brand': '' }), rows));
	fs.writeFileSync(path.join(dir, 'proposal-with-prefixes.txt'), `${proposalLines(learned).join('\n')}\n`);
	const shared = sharedBareSkus(samples, byBrand);
	fs.writeFileSync(path.join(dir, 'shared-bare-skus.csv'), toCsv(Object.keys(shared[0] || { 'Off-Road.ca SKU': '' }), shared));
	const sum = (field) => learned.reduce((n, d) => n + d[field], 0);
	console.log(`[offroad] preview: ${learned.length} candidates, ${sum('total')} SKUs sampled, ${sum('rawMatched')} raw matches, ${sum('matchedWithPrefixes')} with prefixes; ${shared.length} SKUs shared by two brands`);
}

module.exports = { main };

if (require.main === module) {
	try {
		main();
	} catch (error) {
		console.error(`[offroad] preview FAILED: ${error.message}`);
		process.exitCode = 1;
	}
}
