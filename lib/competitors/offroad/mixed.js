// off-road.ca mixed collections (DD-024 v2): which collections to read, how a
// product's vendor text becomes one of our brands, and the prefixes the match
// tries for every brand found. Nightly runs assign only through the reviewed
// table (vendors.js). Discovery mode (OFFROAD_VENDOR_DISCOVERY=true, allowed
// with --collect-only only) also takes a vendor whose name equals exactly one
// of our brand names, so the snapshot shows what the table is missing; it
// never writes. Pure.

const { compact, core } = require('../shopify/brandMap');
const { JEEP_COLLECTIONS } = require('./jeepCollections');
const { OFFROAD_VENDORS } = require('./vendors');

const vendorKey = (vendor) => String(vendor ?? '').trim().toUpperCase();

// One of our brands whose name equals the vendor text, compared whole and then
// without generic words; two brands with that name give none.
function nameAssigner(vendorsPrefix) {
	const byForm = (form) => {
		const map = new Map();
		for (const row of vendorsPrefix || []) {
			if (!row.jj_prefix || !row.brand_name) continue;
			const key = form(row.brand_name);
			if (!key) continue;
			map.set(key, new Set([...(map.get(key) || []), row.jj_prefix]));
		}
		return map;
	};
	const forms = [[compact, byForm(compact)], [core, byForm(core)]];
	return (vendor) => {
		for (const [form, map] of forms) {
			const found = map.get(form(vendor));
			if (found) return found.size === 1 ? [...found][0] : null;
		}
		return null;
	};
}

function buildOffroadMixed(brands, { vendorsPrefix = [], vendors = OFFROAD_VENDORS, collections = JEEP_COLLECTIONS, discovery = false } = {}) {
	const table = new Map(Object.entries(vendors).map(([vendor, entry]) => [vendorKey(vendor), entry]));
	const byName = discovery ? nameAssigner(vendorsPrefix) : () => null;
	const assign = (vendor) => {
		const entry = table.get(vendorKey(vendor));
		return entry ? entry.jjPrefix : byName(vendor);
	};
	const prefixes = new Map(brands.map((b) => [b.jjPrefix, new Set(b.skuPrefixes || [])]));
	for (const entry of table.values()) {
		const set = prefixes.get(entry.jjPrefix) || new Set();
		(entry.skuPrefixes || []).forEach((p) => set.add(p));
		prefixes.set(entry.jjPrefix, set);
	}
	const matchBrands = [...prefixes].map(([jjPrefix, set]) => ({ jjPrefix, skuPrefixes: [...set] }));
	return { collections: [...collections], assign, matchBrands };
}

// A saved snapshot may come from a discovery collect, whose Jeep-collection
// items were given to brands by name, unreviewed. Before a replay is matched,
// keep from those collections only the items whose vendor the reviewed table
// gives to that same brand (none when the Jeep collections are off). Items of
// the brand collections pass as they are.
function restrictToTable(payload, { vendors = OFFROAD_VENDORS, collections = JEEP_COLLECTIONS, enabled = true } = {}) {
	const mixedHandles = new Set(collections);
	const table = new Map(Object.entries(vendors).map(([vendor, entry]) => [vendorKey(vendor), entry.jjPrefix]));
	const keep = (item) => !mixedHandles.has(item.handle) || (enabled && table.get(vendorKey(item.vendor)) === item.jjPrefix);
	const items = payload.items.filter(keep);
	return { payload: { ...payload, items }, dropped: payload.items.length - items.length };
}

module.exports = { buildOffroadMixed, nameAssigner, vendorKey, restrictToTable };
