// The West Coast Off Roaders store profile (REQ-239, DD-029). westcoastoffroaders.com
// is a Shopify store (CAD) read through its vendor page and the JSON of each
// product (the page-store collector), because it has no MetalCloak collection.
// A brand is its vendor search term (wco_code). The vendor text of the product
// names the brand, so purity is the vendor rule. Pure.

const { defineStoreProfile } = require('../shopify/profile');
const { COMPETITOR } = require('../../../config/wco');

const WCO_PROFILE = defineStoreProfile({
	key: 'wco',
	errorPrefix: 'WCO',
	shortName: 'West Coast Off Roaders',
	competitor: COMPETITOR,
	mapping: { handleField: 'wco_code', prefixesField: 'wco_sku_prefixes' },
	purity: 'vendor',
	preferAvailable: true,
});

module.exports = { WCO_PROFILE };
