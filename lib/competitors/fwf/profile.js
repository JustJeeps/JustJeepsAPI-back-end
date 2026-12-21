// The Four Wheel Freedom store profile (REQ-239, DD-027). fourwheelfreedom.com
// is a Shopify store (CAD). Only its MetalCloak collection is read: the vendor
// text of every listing is "Metal Cloak" (42 of 42 on 2026-12-21) and the
// variant SKU is the bare MetalCloak part number, so purity is the vendor rule
// and no SKU prefix is needed. compare_at_price is "0.00" or null when an item
// is not on sale; the price we keep is the selling price (variant price), the
// same rule as every other competitor. One collections index page is read: a
// longer index skips the handle check and a wrong handle fails its brand on
// the 404. Pure.

const { defineStoreProfile } = require('../shopify/profile');
const { COMPETITOR } = require('../../../config/fwf');

const FWF_PROFILE = defineStoreProfile({
	key: 'fwf',
	errorPrefix: 'FWF',
	shortName: 'Four Wheel Freedom',
	competitor: COMPETITOR,
	mapping: { handleField: 'fwf_code', prefixesField: 'fwf_sku_prefixes' },
	maxIndexPages: 1,
	purity: 'vendor',
	preferAvailable: true,
});

module.exports = { FWF_PROFILE };
