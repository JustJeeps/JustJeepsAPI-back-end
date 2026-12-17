// Read-only brand discovery rules for Truck Part Superstore (REQ-164, DD-025).
// The store has no brand index: its 8,900 collections mix part types, vehicles
// and brands, so brands are found by name (the MyTruckPoint rule,
// nameCandidates), then each candidate's first products page is measured.
// A SKU reads ds_ + a 4-letter distributor code + _ + part number, the same
// codes MyTruckPoint uses; the vendor text of a listing is the brand. Only an
// exact name whose page is one vendor, the same name as our brand, is proposed
// for vendors_prefix.js as is; everything else goes to the team review sheet.
// Letters glued to the part number (Dorman D1858112) are never proposed here:
// the snapshot audit learns them against our catalog. Pure.

const { compact, core, dominantVendor } = require('../shopify/brandMap');
const { nameCandidates, LISTING_CAP } = require('../mytruckpoint/discovery');

const CODE_PATTERN = /^(DS_[A-Z]{4}_)./;
const MIN_VENDOR_SHARE = 0.5;
const AUTO_VENDOR_SHARE = 0.9;
const MIN_PREFIX_SHARE = 0.02;
const SAMPLE_SIZE = 5;
// A part number ends in a letter or a digit; '?' and other marks are store data errors.
const ODD_TAIL = /[^A-Z0-9]$/i;

function codeOf(sku) {
	const match = String(sku ?? '').trim().toUpperCase().match(CODE_PATTERN);
	return match ? match[1] : '';
}

// v1 (REQ-164): the brands already mapped to MyTruckPoint, whose codes are
// known; all: every brand of ours, for a later v2.
function scopeRows(vendorsPrefix, scope) {
	if (!['v1', 'all'].includes(scope)) throw new Error('scope must be v1 or all');
	const named = (vendorsPrefix || []).filter((r) => r.jj_prefix && r.brand_name);
	return scope === 'all' ? named : named.filter((r) => String(r.mytruckpoint_code || '').trim());
}

const upper = (text) => String(text ?? '').trim().toUpperCase();

function codeList(entries) {
	const counts = new Map();
	for (const { code } of entries) counts.set(code, (counts.get(code) || 0) + 1);
	return [...counts]
		.map(([code, count]) => ({ code, count, share: count / entries.length }))
		.sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1));
}

// mytruckpointPrefixes: the brand's MyTruckPoint codes (BCSQ_), to tell whether
// this store carries the same one behind ds_.
function measureSample(products, { mytruckpointPrefixes = [] } = {}) {
	const list = products || [];
	const entries = list.flatMap((p) => (p.variants || []).map((v) => ({ sku: String(v.sku || '').trim(), available: v.available !== false })));
	const coded = entries.filter((e) => codeOf(e.sku)).map((e) => ({ code: codeOf(e.sku) }));
	const codes = codeList(coded);
	const { vendor, share } = dominantVendor(list.map((p) => p.vendor));
	const known = new Set(mytruckpointPrefixes.map((p) => `DS_${upper(p)}`));
	return {
		products: list.length,
		variants: entries.length,
		available: entries.filter((e) => e.available).length,
		vendor,
		vendorShare: share,
		codes,
		codedShare: entries.length ? coded.length / entries.length : 0,
		sameAsMytruckpoint: codes.length ? known.has(codes[0].code) : null,
		oddSkus: entries.filter((e) => ODD_TAIL.test(e.sku)).map((e) => e.sku).slice(0, SAMPLE_SIZE),
		samples: entries.filter((e) => codeOf(e.sku)).slice(0, SAMPLE_SIZE).map((e) => e.sku),
		uncodedSamples: entries.filter((e) => !codeOf(e.sku)).slice(0, SAMPLE_SIZE).map((e) => e.sku),
	};
}

const percent = (ratio) => `${Math.round(ratio * 100)}%`;
const sameName = (a, b) => compact(a) === compact(b) || core(a) === core(b);

function classify(candidate, m) {
	if (!m.products) return { status: 'rejected', reason: 'empty first page', prefixes: [] };
	if (m.vendorShare < MIN_VENDOR_SHARE) return { status: 'rejected', reason: `top vendor on ${percent(m.vendorShare)} only: a category, not a brand`, prefixes: [] };
	const prefixes = m.codes.filter((c) => c.share >= MIN_PREFIX_SHARE).map((c) => c.code);
	if (candidate.productsCount > LISTING_CAP) return { status: 'flagged', reason: `over the ${LISTING_CAP} listing cap`, prefixes };
	if (m.vendorShare < AUTO_VENDOR_SHARE) return { status: 'review', reason: `top vendor ${m.vendor} on ${percent(m.vendorShare)} only`, prefixes };
	if (!sameName(m.vendor, candidate.brandName)) return { status: 'review', reason: `vendor text ${m.vendor} is not our name ${candidate.brandName}`, prefixes };
	if (candidate.tier !== 'exact') return { status: 'review', reason: 'name matches loosely', prefixes };
	return { status: 'auto', reason: prefixes.length > 1 ? `exact name, ${prefixes.length} codes under one vendor` : 'exact name, one vendor', prefixes };
}

const demote = (decision, reason) => ({ ...decision, status: decision.status === 'auto' ? 'review' : decision.status, reason });
const rivalsOf = (d, live, code) => live.filter((o) => o.jjPrefix !== d.jjPrefix && o.prefixes.includes(code));

// One code on two of our brands, one collection proposed for two of our
// brands (even with no code to compare), or one brand on two collections,
// cannot be decided by a rule: both go to review.
function decideAll(candidates, measures) {
	const decided = (candidates || []).map((c) => {
		const m = measures[c.handle] || measureSample([]);
		return { ...c, ...m, ...classify(c, m) };
	});
	const live = decided.filter((d) => d.status !== 'rejected');
	return decided.map((d) => {
		if (d.status === 'rejected') return d;
		const shared = d.prefixes.find((code) => rivalsOf(d, live, code).length);
		if (shared) return demote(d, `code ${shared} also measured on ${[...new Set(rivalsOf(d, live, shared).map((o) => o.jjPrefix))].join(', ')}`);
		const sameHandle = live.filter((o) => o.jjPrefix !== d.jjPrefix && o.handle === d.handle);
		if (sameHandle.length) return demote(d, `collection ${d.handle} also proposed for ${[...new Set(sameHandle.map((o) => o.jjPrefix))].join(', ')}`);
		const autos = live.filter((o) => o.jjPrefix === d.jjPrefix && o.status === 'auto');
		return autos.length > 1 ? demote(d, 'two collections proposed for one brand') : d;
	});
}

function proposalLines(decisions) {
	return (decisions || [])
		.filter((d) => d.status === 'auto')
		.map((d) => `${d.jjPrefix}: tps_code: "${d.handle}", tps_sku_prefixes: [${d.prefixes.map((p) => `"${p}"`).join(', ')}]`);
}

module.exports = { codeOf, scopeRows, measureSample, classify, decideAll, proposalLines, nameCandidates, LISTING_CAP };
