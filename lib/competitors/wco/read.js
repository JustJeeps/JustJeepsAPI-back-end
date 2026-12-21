// Reads one brand from West Coast Off Roaders (DD-029): the vendor pages give
// the product handles, then each product is read from /products/<handle>.json,
// one request at a time, paced by the shared requester. A product with no price
// (0.00, quote only) is counted and left out, not invalid; a product priced
// but with no part number in its handle is invalid; a product of another vendor
// is foreign. A product whose read fails costs only that row, but it is never
// silent: the brand counts it (failedReads), is marked short and the run logs
// it, and the canary judges the share of failed requests (3%). A vendor page
// that fails, or a run over its budget, drops the brand: no partial list is
// written, so for this store a budget overrun fails the run (exit 1). Pure
// given the client.

const { parseVendorPage, mpnFromHandle, decodeHandle } = require('./parse');

const alnum = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const toPrice = (value) => {
	const n = Number(value);
	return value === null || value === undefined || value === '' || !Number.isFinite(n) ? null : n;
};

function vendorPath(term, page) {
	const base = `/collections/vendors?q=${encodeURIComponent(term)}`;
	return page > 1 ? `${base}&page=${page}` : base;
}

// Handles of every page, or { stop } when the brand must be dropped.
async function readHandles({ brand, client, guard, maxPages, sampled, isBudget, stats }) {
	const handles = [];
	const seen = new Set();
	let pageCap = false;
	for (let page = 1; page <= maxPages; page += 1) {
		const result = await guard.request(`vendor ${brand.handle} page ${page}`, () => client.getHtml(vendorPath(brand.handle, page)));
		if (isBudget(result)) return { stop: { pages: page - 1, status: 'over-budget' } };
		if (result.error || result.value === null) return { stop: { pages: page - 1, status: 'failed' } };
		stats.pages = page;
		const fresh = parseVendorPage(result.value).filter((h) => !seen.has(h));
		fresh.forEach((h) => seen.add(h));
		if (!fresh.length) break;
		handles.push(...fresh);
		// The last allowed page still had products: the vendor may have more pages.
		if (page === maxPages && !sampled) pageCap = true;
	}
	return { handles, pageCap };
}

function itemOf({ product, handle, brand, config }) {
	const variant = product.variants[0];
	const price = toPrice(variant.price);
	const compare = toPrice(variant.compare_at_price);
	return {
		competitorSku: mpnFromHandle(handle),
		price,
		regularPrice: compare && compare > price ? compare : null,
		available: variant.available !== false,
		url: `${config.baseUrl}/products/${handle}`,
		vendor: String(product.vendor || '').trim(),
		jjPrefix: brand.jjPrefix,
		handle: brand.handle,
	};
}

// Sorts one product into items, invalid, skipped or foreign.
function classify({ product, handle, brand, config, wanted }) {
	if (alnum(product.vendor) !== wanted) return { kind: 'foreign' };
	const variants = Array.isArray(product.variants) ? product.variants : [];
	const url = `${config.baseUrl}/products/${handle}`;
	if (variants.length !== 1) return { kind: 'skipped', skip: { competitorSku: mpnFromHandle(handle), url, reason: 'variants', detail: `${variants.length} variants` } };
	const item = itemOf({ product: { ...product, variants }, handle, brand, config });
	if (item.price === null || item.price <= 0) return { kind: 'skipped', skip: { competitorSku: item.competitorSku, url, reason: 'no-price', detail: String(variants[0].price) } };
	if (!item.competitorSku) return { kind: 'invalid', invalid: { competitorSku: '', price: item.price, reason: 'no-mpn', url } };
	if (item.price > config.maxPrice) return { kind: 'invalid', invalid: { competitorSku: item.competitorSku, price: item.price, reason: 'invalid-price', url } };
	return { kind: 'item', item };
}

async function readBrand({ brand, client, guard, config, maxPages, sampled, profile, isBudget, emptyBrandStats }) {
	const stats = emptyBrandStats(brand);
	const read = await readHandles({ brand, client, guard, maxPages, sampled, isBudget, stats });
	if (read.stop) return { stats: { ...stats, ...read.stop }, items: [], invalid: [], skipped: [] };
	if (!read.handles.length) return { stats: { ...stats, status: 'empty' }, items: [], invalid: [], skipped: [] };

	const wanted = alnum(brand.brandName);
	const items = [];
	const invalid = [];
	const skipped = [];
	let foreign = 0;
	let read1 = 0;
	let failedReads = 0;
	for (const handle of read.handles) {
		const result = await guard.request(`product ${decodeHandle(handle)}`, () => client.getJson(`/products/${handle}.json`));
		if (isBudget(result)) return { stats: { ...stats, pages: stats.pages, products: read1, status: 'over-budget' }, items: [], invalid: [], skipped: [] };
		if (result.error) {
			failedReads += 1;
			continue;
		}
		if (result.value === null || !result.value.product) {
			skipped.push({ competitorSku: mpnFromHandle(handle), url: `${config.baseUrl}/products/${handle}`, reason: 'gone', detail: 'no product JSON' });
			continue;
		}
		read1 += 1;
		const sorted = classify({ product: result.value.product, handle, brand, config, wanted });
		if (sorted.kind === 'foreign') foreign += 1;
		else if (sorted.kind === 'skipped') skipped.push(sorted.skip);
		else if (sorted.kind === 'invalid') invalid.push(sorted.invalid);
		else items.push(sorted.item);
	}

	const noPrice = skipped.filter((s) => s.reason === 'no-price').length;
	const counted = { ...stats, products: read1, variants: items.length + invalid.length, invalid: invalid.length, foreign, skipped: skipped.length, noPrice, failedReads, dominantVendor: brand.brandName };
	if (read1 && foreign / read1 > profile.maxForeignShare) return { stats: { ...counted, items: 0, status: 'impure' }, items: [], invalid, skipped: [] };
	const status = failedReads ? 'short' : read.pageCap ? 'page-cap' : 'ok';
	return { stats: { ...counted, items: items.length, status }, items, invalid, skipped };
}

module.exports = { readBrand, vendorPath };
