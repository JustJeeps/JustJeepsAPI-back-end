// The Truck Part Superstore store profile (REQ-164, DD-025). truckpartsuperstore.ca
// is a Shopify dropship store whose variant SKUs read ds_ + the same 4-letter
// distributor code MyTruckPoint uses + _ + part number (ds_BKJC_ is aFe,
// ds_DHTP_ is Rough Country). The vendor text of a listing is the brand on
// every page sampled (2026-12-17), so purity is the Niagara vendor rule: the
// sku-code rule reads <4 letters>_ at the start and would see no code here.
// The ds_ codes are stripped at match time with the tps_sku_prefixes of each
// brand. Twins keep the purchasable copy and snapshots are gzipped (a large
// store). Its collections index runs to 36 pages of part types and vehicles,
// so one page is read, the handle check is skipped and a wrong handle fails its
// brand on the 404. It has no server-side brand page. Pure.

const { defineStoreProfile } = require('../shopify/profile');
const { COMPETITOR } = require('../../../config/tps');

const TPS_PROFILE = defineStoreProfile({
	key: 'tps',
	errorPrefix: 'TPS',
	shortName: 'Truck Part Superstore',
	competitor: COMPETITOR,
	mapping: { handleField: 'tps_code', prefixesField: 'tps_sku_prefixes' },
	maxIndexPages: 1,
	purity: 'vendor',
	preferAvailable: true,
	gzipSnapshots: true,
});

module.exports = { TPS_PROFILE };
