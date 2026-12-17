// Read-only brand discovery rules for off-road.ca (REQ-161, DD-024). The
// store has tens of thousands of collections, mostly vehicle and lift height
// pages, more than its collections index can list, so brand collections are
// found among the handles of its collection sitemaps, by name, and each
// candidate's first products page is measured. Its listings carry clean vendor
// text, so a brand collection is proposed as is only when the name is exact
// and nearly every listing carries our brand as vendor. The text glued before
// the part number (ARB for ARB) is learned against our catalog, offline, with
// the same canonical matcher the nightly match uses. Pure.

const { compact, core, dominantVendor, GENERIC_WORDS } = require('../shopify/brandMap');
const { buildProductIndex, canonicalPartNumber } = require('../skuMatch');

const MIN_VENDOR_SHARE = 0.5;
const AUTO_VENDOR_SHARE = 0.9;
const SAMPLE_SIZE = 5;
const MAX_PREFIX_LENGTH = 5;
const MIN_PREFIX_GAIN = 2;
const MIN_PREFIX_SHARE = 0.5;
const PREFIX_SHAPE = /^[A-Z][A-Z0-9]*$/;
// A loose name (rough-country-lift-kits) is only tried for a brand with no
// exact collection, and only a few: each one costs a paced request.
const MAX_LOOSE_PER_BRAND = 3;

const words = (text) => String(text ?? '').toLowerCase().replace(/&/g, ' and ').split(/[^a-z0-9]+/).filter(Boolean);
const upper = (text) => String(text ?? '').trim().toUpperCase();
const unescapeXml = (text) => text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const locsOf = (xml) => [...String(xml ?? '').matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => unescapeXml(m[1]));

// The store's own sitemaps of one kind ("collections", "products"), as paths
// with their query, ready for a request to the same store.
function sitemapPaths(indexXml, kind, baseUrl) {
	const pattern = new RegExp(`^/sitemap_${kind}_\\d+\\.xml$`);
	const out = [];
	for (const loc of locsOf(indexXml)) {
		let url;
		try {
			url = new URL(loc);
		} catch {
			continue;
		}
		if (url.origin !== new URL(baseUrl).origin || !pattern.test(url.pathname)) continue;
		out.push(`${url.pathname}${url.search}`);
	}
	return out;
}

// A sitemap may percent-encode a handle (caf%C3%A9); the client encodes it
// again, so it must go out decoded or the request 404s.
function decodeHandle(text) {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

function handlesFromSitemap(xml) {
	const handles = locsOf(xml)
		.map((loc) => loc.match(/\/collections\/([^/?#]+)$/))
		.filter(Boolean)
		.map((m) => decodeHandle(m[1]).toLowerCase());
	return [...new Set(handles)];
}

const MIN_SHORT_HANDLE = 4;
const opensWith = (long, short) => short.length > 0 && short.length < long.length && short.every((w, i) => long[i] === w);
// "K&N" is k-n in a handle and "S&B Filters" is s-b-filters: "and" never tells brands apart.
const nameWords = (text) => words(text).filter((w) => w !== 'and');

// exact: the handle is our brand name. loose: our name opens a longer handle
// (rough-country-lift-kits); a short handle opens our name (skyjacker for
// Skyjacker Suspension, omix for OMIX-ADA, weathertech for "WeatherTech
// (MAP)"); or the handle is our name without its generic words (fox for Fox
// Racing). A name made only of generic words is a category, never matched.
function tierOfHandle(brandName, handle) {
	const brandWords = nameWords(brandName);
	if (!brandWords.length || brandWords.every((w) => GENERIC_WORDS.has(w))) return null;
	const handleWords = nameWords(handle);
	const handleText = handleWords.join('');
	if (!handleText) return null;
	if (brandWords.join('') === handleText) return 'exact';
	if (opensWith(handleWords, brandWords)) return 'loose';
	if (handleWords.every((w) => GENERIC_WORDS.has(w))) return null;
	if (opensWith(brandWords, handleWords) && handleText.length >= MIN_SHORT_HANDLE) return 'loose';
	return core(brandName) === handleText ? 'loose' : null;
}

// Loose handles closest in length to our name first: skyjacker before
// skyjacker-suspension-lift-kits-for-jeep.
const closeness = (brandName) => (c) => Math.abs(nameWords(c.handle).join('').length - nameWords(brandName).join('').length);

function nameCandidates(handles, vendorsPrefix) {
	const seen = new Set();
	const out = [];
	for (const row of vendorsPrefix || []) {
		if (!row.jj_prefix || !row.brand_name) continue;
		const tiers = (handles || []).map((handle) => ({ handle, tier: tierOfHandle(row.brand_name, handle) })).filter((c) => c.tier);
		const exact = tiers.filter((c) => c.tier === 'exact');
		const loose = tiers.filter((c) => c.tier === 'loose').sort((a, b) => closeness(row.brand_name)(a) - closeness(row.brand_name)(b));
		const ordered = exact.length ? exact : loose.slice(0, MAX_LOOSE_PER_BRAND);
		for (const { handle, tier } of ordered) {
			const key = `${row.jj_prefix}|${handle}`;
			if (seen.has(key)) continue;
			seen.add(key);
			out.push({ jjPrefix: row.jj_prefix, brandName: row.brand_name, handle, tier });
		}
	}
	return out;
}

function vendorHistogram(products, previous = {}) {
	const out = { ...previous };
	for (const p of products || []) {
		const vendor = upper(p.vendor);
		if (vendor) out[vendor] = (out[vendor] || 0) + 1;
	}
	return out;
}

const variantsOf = (products) => (products || []).flatMap((p) => (p.variants || []).map((v) => ({
	sku: String(v.sku ?? '').trim(), price: Number(v.price), available: Boolean(v.available),
})));

function measureVendorSample(products, { maxPrice }) {
	const variants = variantsOf(products);
	const skus = variants.map((v) => v.sku).filter(Boolean);
	const unique = [...new Set(skus)];
	const { vendor, share } = dominantVendor((products || []).map((p) => p.vendor));
	const outliers = variants.filter((v) => v.sku && (!Number.isFinite(v.price) || v.price < 1 || v.price > maxPrice)).map((v) => v.sku);
	return {
		products: (products || []).length,
		vendor,
		vendorShare: share,
		twins: skus.length - unique.length,
		availableShare: variants.length ? variants.filter((v) => v.available).length / variants.length : 0,
		priceOutliers: [...new Set(outliers)],
		samples: unique.slice(0, SAMPLE_SIZE),
	};
}

const percent = (ratio) => `${Math.round(ratio * 100)}%`;

function classify(candidate, m) {
	if (!m.products) return { status: 'rejected', reason: 'empty first page' };
	if (m.vendorShare < MIN_VENDOR_SHARE) return { status: 'rejected', reason: `top vendor on ${percent(m.vendorShare)} only: a category, not a brand` };
	if (candidate.tier !== 'exact') return { status: 'review', reason: 'name matches loosely' };
	if (m.vendorShare < AUTO_VENDOR_SHARE) return { status: 'review', reason: `top vendor on ${percent(m.vendorShare)} of listings` };
	if (compact(m.vendor) !== compact(candidate.brandName)) return { status: 'review', reason: `listings say ${m.vendor}` };
	return { status: 'auto', reason: `exact name, vendor on ${percent(m.vendorShare)}` };
}

const demote = (decision, reason) => ({ ...decision, status: decision.status === 'auto' ? 'review' : decision.status, reason });

// One handle for two of our brands, or two auto collections for one brand,
// cannot be decided by a rule: a person picks.
function decideAll(candidates, measures) {
	const decided = candidates.map((c) => {
		const m = measures[c.handle] || measureVendorSample([], { maxPrice: Infinity });
		return { ...c, ...m, prefixes: [], ...classify(c, m) };
	});
	const live = decided.filter((d) => d.status !== 'rejected');
	const byHandle = decided.map((d) => {
		if (d.status === 'rejected') return d;
		const others = [...new Set(live.filter((o) => o.handle === d.handle && o.jjPrefix !== d.jjPrefix).map((o) => o.jjPrefix))];
		return others.length ? demote(d, `handle ${d.handle} also proposed for ${others.join(', ')}`) : d;
	});
	return byHandle.map((d) => {
		const autos = byHandle.filter((o) => o.jjPrefix === d.jjPrefix && o.status === 'auto');
		return d.status === 'auto' && autos.length > 1 ? demote(d, 'two collections proposed for one brand') : d;
	});
}

// The text a store glues before the part number for one brand, learned from
// its SKUs and our products of that brand. The longest text that leaves a
// known part number wins (RC1234 is RC + 1234, not R + C1234). A prefix is
// proposed only when it is a letter then letters or digits, matches at least
// MIN_PREFIX_GAIN SKUs that the raw SKU does not, and is either the brand's
// scheme (on at least half of its SKUs: SKY on every Skyjacker listing, even
// when we sell few of them) or matches at least half of the SKUs it starts.
// A shorter text inside an accepted longer one (SK inside SKY) is chance:
// it is dropped.
function learnSkuPrefix(skus, brandProducts) {
	const index = buildProductIndex((brandProducts || []).filter((p) => String(p.searchable_sku ?? '').trim()));
	const known = (text) => {
		const key = canonicalPartNumber(text);
		return Boolean(key) && index.has(key);
	};
	const list = [...new Set((skus || []).map((s) => String(s ?? '').trim()).filter(Boolean))];
	const rawMatched = list.filter(known).length;
	const votes = new Map();
	for (const sku of list) {
		if (known(sku)) continue;
		for (let k = Math.min(MAX_PREFIX_LENGTH, sku.length - 1); k >= 1; k -= 1) {
			const prefix = sku.slice(0, k).toUpperCase();
			if (!PREFIX_SHAPE.test(prefix)) continue;
			if (known(sku.slice(k))) {
				votes.set(prefix, (votes.get(prefix) || 0) + 1);
				break;
			}
		}
	}
	const detail = [...votes]
		.map(([prefix, gained]) => ({ prefix, gained, startsWith: list.filter((s) => s.toUpperCase().startsWith(prefix)).length }))
		.sort((a, b) => b.gained - a.gained || (a.prefix < b.prefix ? -1 : 1));
	const qualifies = (d) => d.gained >= MIN_PREFIX_GAIN
		&& (d.gained / d.startsWith >= MIN_PREFIX_SHARE || d.startsWith / list.length >= MIN_PREFIX_SHARE);
	const accepted = [];
	for (const d of [...detail].sort((a, b) => b.prefix.length - a.prefix.length)) {
		if (!qualifies(d)) continue;
		if (accepted.some((longer) => longer.prefix.startsWith(d.prefix))) continue;
		accepted.push(d);
	}
	accepted.sort((a, b) => b.gained - a.gained || (a.prefix < b.prefix ? -1 : 1));
	return {
		total: list.length,
		rawMatched,
		matchedWithPrefixes: rawMatched + accepted.reduce((sum, d) => sum + d.gained, 0),
		prefixes: accepted.map((d) => d.prefix),
		detail,
	};
}

function proposalLines(decisions) {
	return decisions
		.filter((d) => d.status === 'auto')
		.map((d) => `${d.jjPrefix}: offroad_code: "${d.handle}", offroad_sku_prefixes: [${(d.prefixes || []).map((p) => `"${p}"`).join(', ')}]`);
}

// What the discovery cache keeps of a products page: enough to measure and to
// learn prefixes, a small fraction of the full JSON.
function slimProducts(products) {
	return (products || []).map((p) => ({
		handle: p.handle,
		vendor: p.vendor,
		variants: (p.variants || []).map((v) => ({ sku: v.sku, price: v.price, available: v.available })),
	}));
}

module.exports = {
	sitemapPaths, handlesFromSitemap, tierOfHandle, nameCandidates, vendorHistogram, measureVendorSample,
	classify, decideAll, learnSkuPrefix, proposalLines, slimProducts,
};
