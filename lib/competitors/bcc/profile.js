// The Big Country Customs store profile (REQ-239, DD-028). bigcountrycustoms.com
// is a custom store (not Shopify, CAD). A brand is read from its search page
// (/shop/search/?q=<bcc_code>); the card names the brand, so purity is the
// vendor rule. Names the feed, the codes and the competitor row for the shared
// snapshot, ingest and runner. Pure.

const { defineStoreProfile } = require('../shopify/profile');
const { COMPETITOR } = require('../../../config/bcc');

const BCC_PROFILE = defineStoreProfile({
	key: 'bcc',
	errorPrefix: 'BCC',
	shortName: 'Big Country Customs',
	competitor: COMPETITOR,
	mapping: { handleField: 'bcc_code', prefixesField: 'bcc_sku_prefixes' },
	purity: 'vendor',
	preferAvailable: false,
});

module.exports = { BCC_PROFILE };
