// Offline audit of a Truck Part Superstore collect snapshot (REQ-164, DD-025),
// before any write. Per mapped brand: the ds_ codes its kept listings carry
// and whether each is mapped, the letters glued to a part number (Dorman
// D1858112) learned against our catalog, the odd SKUs (a trailing '?'), how
// many listings match our catalog with the current mapping and with the
// proposed prefixes, and the requests each match costs. Answers two questions:
// are the prefixes complete, and which brands cost many requests for few
// prices. Verdicts: keep, review (over MAX_PAGES_PER_MATCH pages per match),
// unmap (read to the end, 0 matched) and not-collected (look before deciding).
// Pure.

const { codeOf } = require('./discovery');
const { learnSkuPrefix } = require('../offroad/discovery');
const { buildIndexes, matchItems } = require('../shopify/match');

const MIN_CODE_SHARE = 0.02;
const MAX_PAGES_PER_MATCH = 5;
const ODD_TAIL = /[^A-Z0-9]$/i;

function codesOf(items, mapped) {
	const counts = new Map();
	for (const item of items) {
		const code = codeOf(item.competitorSku);
		if (code) counts.set(code, (counts.get(code) || 0) + 1);
	}
	return [...counts]
		.map(([code, count]) => ({ code, count, mapped: mapped.includes(code) }))
		.sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1));
}

const matchedBy = (items, catalog, brands) => matchItems(items, { indexes: buildIndexes(catalog), brands }).byBrand;

// Statuses after which a brand with no match was read to the end: only then
// is 0 matched a reason to unmap it. Any other (failed, over-budget, impure,
// missing-handle, or a brand the snapshot does not hold) needs a look first.
const READ_TO_THE_END = new Set(['ok', 'page-cap', 'empty']);

function verdictOf(status, matched, pagesPerMatch) {
	if (!matched) return READ_TO_THE_END.has(status) ? 'unmap' : 'not-collected';
	return pagesPerMatch > MAX_PAGES_PER_MATCH ? 'review' : 'keep';
}

// The mapped prefixes stay (one may not show up in a single snapshot), then
// the codes and letters this snapshot adds.
const union = (...lists) => [...new Set(lists.flat())];

// brands: the current mapping (createBrandReader(TPS_PROFILE).readBrands);
// catalog: [{ sku, searchable_sku, status, jj_prefix }] of our products.
function auditBrands({ items, brandStats, brands, catalog }) {
	const statsOf = new Map((brandStats || []).map((s) => [s.jjPrefix, s]));
	const itemsOf = (jjPrefix) => (items || []).filter((i) => i.jjPrefix === jjPrefix);
	const proposals = (brands || []).map((brand) => {
		const own = itemsOf(brand.jjPrefix);
		const codes = codesOf(own, brand.skuPrefixes || []);
		const coded = codes.reduce((n, c) => n + c.count, 0);
		const keptCodes = codes.filter((c) => c.count / coded >= MIN_CODE_SHARE).map((c) => c.code);
		const uncoded = own.map((i) => i.competitorSku).filter((sku) => !codeOf(sku));
		const brandCatalog = (catalog || []).filter((p) => p.jj_prefix === brand.jjPrefix);
		const learnedLetters = learnSkuPrefix(uncoded, brandCatalog).prefixes;
		return { brand, own, codes, uncoded, learnedLetters, proposedPrefixes: union(brand.skuPrefixes || [], keptCodes, learnedLetters) };
	});
	const now = matchedBy(items || [], catalog, brands);
	const proposed = matchedBy(items || [], catalog, proposals.map((p) => ({ ...p.brand, skuPrefixes: p.proposedPrefixes })));
	return proposals.map(({ brand, own, codes, uncoded, learnedLetters, proposedPrefixes }) => {
		const stats = statsOf.get(brand.jjPrefix) || { status: 'not-collected', pages: 0, products: 0, foreign: 0 };
		const matchedProposed = proposed[brand.jjPrefix]?.matched || 0;
		const pagesPerMatch = matchedProposed ? stats.pages / matchedProposed : null;
		return {
			jjPrefix: brand.jjPrefix, brandName: brand.brandName, handle: brand.handle, status: stats.status, pages: stats.pages,
			products: stats.products, items: own.length, foreign: stats.foreign, codes, uncoded: uncoded.length,
			oddSkus: own.filter((i) => ODD_TAIL.test(i.competitorSku)).length, learnedLetters, proposedPrefixes,
			matchedNow: now[brand.jjPrefix]?.matched || 0, matchedProposed, pagesPerMatch, verdict: verdictOf(stats.status, matchedProposed, pagesPerMatch),
		};
	});
}

function proposalLines(rows) {
	return (rows || [])
		.filter((r) => r.verdict === 'keep')
		.map((r) => `${r.jjPrefix}: tps_code: "${r.handle}", tps_sku_prefixes: [${r.proposedPrefixes.map((p) => `"${p}"`).join(', ')}]`);
}

module.exports = { auditBrands, proposalLines, MAX_PAGES_PER_MATCH };
