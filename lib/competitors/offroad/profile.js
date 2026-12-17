// The off-road.ca store profile (REQ-161, DD-024). A Shopify store like
// Niagara Jeeps: the vendor text of a listing is the brand, so purity is the
// Niagara vendor rule, and the SKU is either the bare part number (Rough
// Country 111900) or letters glued to it (ARB + BP5160034R), stripped with the
// measured offroad_sku_prefixes. Twin listings keep the purchasable copy, and
// snapshots are gzipped because the store is large. It has no server-side
// brand page. Its collections index is far longer than the 20 pages the
// collector reads (tens of thousands of vehicle collections), so reading it
// would cost 20 requests a night for nothing: one page is read, the collector
// then skips the handle check, and a wrong handle fails its brand on the 404.
// Pure.

const { defineStoreProfile } = require('../shopify/profile');
const { COMPETITOR } = require('../../../config/offroad');

const OFFROAD_PROFILE = defineStoreProfile({
	key: 'offroad',
	errorPrefix: 'OFFROAD',
	shortName: 'Off-Road.ca',
	competitor: COMPETITOR,
	mapping: { handleField: 'offroad_code', prefixesField: 'offroad_sku_prefixes' },
	maxIndexPages: 1,
	purity: 'vendor',
	// The Rough Country collection carries Fuel wheels and other brands
	// (31% on 2026-12-17); only listings whose vendor is the brand are kept,
	// so a higher share is safe here. Above half, the brand is not dominant.
	maxForeignShare: 0.5,
	preferAvailable: true,
	gzipSnapshots: true,
});

module.exports = { OFFROAD_PROFILE };
