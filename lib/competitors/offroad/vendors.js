// off-road.ca vendor text -> our brand, for products read from its mixed
// (Jeep vehicle) collections (DD-024 v2). An explicit, reviewed list: a
// vendor missing here is left out of the nightly run, never guessed. Keys are
// the vendor text in upper case; skuPrefixes are the store's codes before the
// part number for that brand, measured against our catalog (the raw SKU is
// always tried first). Proposed by scripts/offroad-vendor-proposal.js from a
// discovery collect, then reviewed. The 8 brands with a collection of their
// own (offroad_code in vendors_prefix.js) are listed too, with the vendor
// text their collections carry, so a product found in both places is one item.

const OFFROAD_VENDORS = Object.freeze({
	'BANKS POWER': { jjPrefix: 'BAP', skuPrefixes: ['GBE'] },
	'BODY ARMOR 4X4': { jjPrefix: 'BOA', skuPrefixes: ['BOD'] },
	'DV8 OFFROAD': { jjPrefix: 'DV8', skuPrefixes: ['DVE'] },
	'K&N ENGINEERING': { jjPrefix: 'K&N', skuPrefixes: ['KNN'] },
	'ORACLE LIGHTING': { jjPrefix: 'ORL', skuPrefixes: ['ORL'] },
	'RHINO-RACK': { jjPrefix: 'RHI', skuPrefixes: ['RHR'] },
	'ROUGH COUNTRY': { jjPrefix: 'RC', skuPrefixes: [] },
	'SKYJACKER': { jjPrefix: 'SKY', skuPrefixes: ['SKY'] },
});

module.exports = { OFFROAD_VENDORS };
