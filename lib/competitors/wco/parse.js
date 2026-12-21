// West Coast Off Roaders pages -> what the collector needs (DD-029). Pure.
//
// The vendor page (/collections/vendors?q=<term>&page=N) lists the vendor's
// products as links /collections/vendors/products/<handle>, handle as the
// store prints it (percent-encoded: "...rate%E2%84%A2-coils-rear-7678").
// The store's own SKU on the product is an internal number or empty, so the
// MetalCloak part number comes from the end of the handle (-7043, -a2825,
// -6200-al-bpc), which is how the store names every MetalCloak part.

const LINK = /href="[^"]*?\/products\/([^"?#\/]+)/g;
// the last token: 3 to 6 digits with an optional letter in front, then up to
// three short letter suffixes (6200-al-bpc).
const MPN_AT_END = /(?:^|-)([a-z]?\d{3,6}(?:-[a-z]{1,4}){0,3})$/;

function parseVendorPage(html) {
	return [...new Set([...String(html).matchAll(LINK)].map((m) => m[1]))];
}

function decodeHandle(handle) {
	try {
		return decodeURIComponent(handle);
	} catch (error) {
		return handle;
	}
}

// The part number in upper case, or '' when the handle does not end in one.
function mpnFromHandle(handle) {
	const match = MPN_AT_END.exec(decodeHandle(handle).toLowerCase());
	return match ? match[1].toUpperCase() : '';
}

module.exports = { parseVendorPage, mpnFromHandle, decodeHandle };
