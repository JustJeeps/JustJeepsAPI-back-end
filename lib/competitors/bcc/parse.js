// Big Country Customs search page -> product cards (DD-028). The page is HTML
// rendered by the store (htmx "load more"); every card carries the brand (the
// logo link says "... by Metal Cloak"), the title, the link, the SKU and one
// price text: "$408.99" or, for a kit with options, a range "$5142.99 to
// $8653.99". The search shows no stock and no struck-through price. The SKU
// may carry a stray "*" ("*A1255", "A1645*"). Pure.

const ENTITIES = { '&quot;': '"', '&amp;': '&', '&#x27;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };
const decode = (text) => String(text).replace(/&(?:quot|amp|lt|gt|nbsp|#x27|#39);/g, (m) => ENTITIES[m]);
const strip = (html) => decode(String(html).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const CARD = /<article class="bcc-product-card"[\s\S]*?<\/article>/g;
const SINGLE_PRICE = /^\$\s?([\d,]+(?:\.\d{1,2})?)$/;
const RANGE_PRICE = /^\$\s?[\d,]+(?:\.\d{1,2})?\s+to\s+\$\s?[\d,]+(?:\.\d{1,2})?$/i;

// "*A1255" and "A1645*" are the part numbers A1255 and A1645.
const cleanSku = (text) => String(text).replace(/\*/g, '').replace(/\s+/g, '').toUpperCase();

function parseCard(html) {
	const href = (/<h3[^>]*>\s*<a href="(\/product\/[^"]+)"/.exec(html) || /href="(\/product\/[^"]+)"/.exec(html) || [])[1] || '';
	const title = strip((/<h3[^>]*>([\s\S]*?)<\/h3>/.exec(html) || [])[1] || '');
	const skuText = (/bcc-product-sku[^>]*>\s*SKU\s*([^<]*)</.exec(html) || [])[1] || '';
	const priceText = strip((/bcc-normal-price"[^>]*>([\s\S]*?)<\/div>/.exec(html) || [])[1] || '');
	const brandName = decode((/aria-label="[^"]*\sby\s([^"]+)"/.exec(html) || [])[1] || '').trim();
	return { href, title, rawSku: strip(skuText), sku: cleanSku(skuText), priceText, brandName };
}

// kind: 'single' (price is the number), 'range' (a kit with options) or 'none'.
function classifyPrice(priceText) {
	const single = SINGLE_PRICE.exec(priceText);
	if (single) return { kind: 'single', price: Number(single[1].replace(/,/g, '')) };
	if (RANGE_PRICE.test(priceText)) return { kind: 'range', price: null };
	return { kind: 'none', price: null };
}

// total: the "Showing 1 to 24 of 39 products" figure, or null when the page has none.
function parseSearchPage(html) {
	const cards = [...String(html).matchAll(CARD)].map((m) => parseCard(m[0])).filter((c) => c.href);
	const count = /Showing\s+\d+(?:\s+to\s+\d+)?\s+of\s+(\d+)\s+products/i.exec(String(html));
	return { cards, total: count ? Number(count[1]) : null };
}

module.exports = { parseSearchPage, parseCard, classifyPrice, cleanSku };
