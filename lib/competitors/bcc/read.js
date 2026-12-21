// Reads one brand from the Big Country Customs search (DD-028): the search
// page of the brand's term, page after page until every result is seen, then
// the cards are sorted into items, kits left out for a price range, listings
// with no usable sku or price, and listings of another brand. One request per
// page, paced by the shared requester. Plain price only: a range is skipped
// and reported, never written as a single price. Pure given the injected client.

const { parseSearchPage, classifyPrice } = require('./parse');

const alnum = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function searchPath(term, page) {
	const base = `/shop/search/?q=${encodeURIComponent(term)}`;
	return page > 1 ? `${base}&page=${page}` : base;
}

// Fetches the pages. Returns { cards, total, pages } or { stop: <stats patch> }
// when the brand must be dropped: a failed page in the middle loses part of
// the brand, so no partial price list is written.
async function readPages({ brand, client, guard, maxPages, sampled, isBudget, stats }) {
	const seen = new Set();
	const cards = [];
	let total = null;
	let pageCap = false;
	for (let page = 1; page <= maxPages; page += 1) {
		const result = await guard.request(`brand ${brand.handle} page ${page}`, () => client.getHtml(searchPath(brand.handle, page)));
		if (isBudget(result)) return { stop: { pages: page - 1, status: 'over-budget' } };
		if (result.error || result.value === null) return { stop: { pages: page - 1, status: 'failed' } };
		const parsed = parseSearchPage(result.value);
		stats.pages = page;
		if (parsed.total !== null) total = parsed.total;
		const fresh = parsed.cards.filter((c) => !seen.has(c.href));
		fresh.forEach((c) => seen.add(c.href));
		cards.push(...fresh);
		if (!fresh.length) break;
		if (total !== null && cards.length >= total) break;
		if (page === maxPages && !sampled) pageCap = true;
	}
	return { cards, total, pageCap };
}

async function readBrand({ brand, client, guard, config, maxPages, sampled, profile, isBudget, emptyBrandStats }) {
	const stats = emptyBrandStats(brand);
	const read = await readPages({ brand, client, guard, maxPages, sampled, isBudget, stats });
	if (read.stop) return { stats: { ...stats, ...read.stop }, items: [], invalid: [], skipped: [] };
	const { cards, total } = read;
	if (!cards.length) return { stats: { ...stats, status: 'empty' }, items: [], invalid: [], skipped: [] };

	const wanted = alnum(brand.brandName);
	const items = [];
	const invalid = [];
	const skipped = [];
	let foreign = 0;
	for (const card of cards) {
		const url = `${config.baseUrl}${card.href}`;
		if (alnum(card.brandName) !== wanted) {
			foreign += 1;
			continue;
		}
		const price = classifyPrice(card.priceText);
		if (price.kind === 'range') skipped.push({ competitorSku: card.sku, url, reason: 'price-range', detail: card.priceText });
		else if (!card.sku) invalid.push({ competitorSku: '', price: card.priceText, reason: 'no-sku', url });
		else if (price.kind === 'none' || price.price <= 0 || price.price > config.maxPrice) invalid.push({ competitorSku: card.sku, price: card.priceText, reason: 'invalid-price', url });
		else items.push({ competitorSku: card.sku, price: price.price, regularPrice: null, available: true, url, vendor: card.brandName, jjPrefix: brand.jjPrefix, handle: brand.handle });
	}

	const counted = { ...stats, products: cards.length, variants: cards.length - skipped.length - foreign, invalid: invalid.length, foreign, skipped: skipped.length, dominantVendor: brand.brandName };
	if (foreign / cards.length > profile.maxForeignShare) return { stats: { ...counted, items: 0, status: 'impure' }, items: [], invalid, skipped: [] };
	const short = total !== null && cards.length < total * 0.9;
	const status = read.pageCap ? 'page-cap' : short ? 'short' : 'ok';
	return { stats: { ...counted, items: items.length, status }, items, invalid, skipped };
}

module.exports = { readBrand, searchPath };
