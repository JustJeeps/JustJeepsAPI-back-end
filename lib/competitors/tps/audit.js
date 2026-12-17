// Offline audit of a Truck Part Superstore collect snapshot (REQ-164, DD-025),
// before any write. Per mapped brand: the ds_ codes its kept listings carry
// and whether each is mapped, the letters glued to a part number (Dorman
// D1858112) learned against our catalog, the odd SKUs (a trailing '?'), how
// many listings match our catalog with the current mapping and with the
// proposed prefixes, and the requests each match costs. Answers two questions:
// are the prefixes complete, and which brands cost many requests for few
// prices. Pure.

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

function verdictOf(matched, pagesPerMatch) {
	if (!matched) return 'unmap';
	return pagesPerMatch > MAX_PAGES_PER_MATCH ? 'review' : 'keep';
}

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
		return { brand, own, codes, uncoded, learnedLetters, proposedPrefixes: [...keptCodes, ...learnedLetters] };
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
			matchedNow: now[brand.jjPrefix]?.matched || 0, matchedProposed, pagesPerMatch, verdict: verdictOf(matchedProposed, pagesPerMatch),
		};
	});
}

function proposalLines(rows) {
	return (rows || [])
		.filter((r) => r.verdict === 'keep')
		.map((r) => `${r.jjPrefix}: tps_code: "${r.handle}", tps_sku_prefixes: [${r.proposedPrefixes.map((p) => `"${p}"`).join(', ')}]`);
}

module.exports = { auditBrands, proposalLines, MAX_PAGES_PER_MATCH };
