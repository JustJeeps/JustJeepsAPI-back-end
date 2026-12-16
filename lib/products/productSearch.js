// Where clause of the Items screen search (GET /api/products?search=).
// Besides our own SKU, name, brand and searchable SKU, it matches any vendor's
// SKU: purchasers often hold only the vendor's code (JRP writes BIL33-292984
// for our BIL-33-292984). Costs ~250ms more per search on prod (EXISTS over
// ~160k VendorProduct rows, measured 2026-11-02); add a trigram index if
// that grows.
//
// It also finds the parts that REPLACE a Crown/OE number (REQ-165): Omix-ADA
// and Rugged Ridge products carry that number in replace_oe, and the Items
// screen shows it as CRO-{n}, CRO-J{n}, CRO-J0{n} or CRO-J00{n}. Typing any of
// those forms, with or without "CRO-", matches replace_oe exactly (no partial
// match: short numbers would pull hundreds of unrelated rows).

const CROWN_PREFIX = /^cro-/i;
const J_FORMS = [/^j/i, /^j0/i, /^j00/i];
const MIN_OE_LENGTH = 4;
// Prisma's insensitive equals runs as ILIKE, so these would act as wildcards.
const LIKE_WILDCARDS = /[%_\\]/;

function isUsableOe(value) {
	return value.length >= MIN_OE_LENGTH && !/^0+$/.test(value) && !LIKE_WILDCARDS.test(value);
}

// replace_oe values a typed Crown/OE number can stand for, most literal first.
function crownOeCandidates(search) {
	const rest = String(search ?? '').trim().replace(CROWN_PREFIX, '');
	if (!rest) return [];
	const stripped = J_FORMS.filter((form) => form.test(rest)).map((form) => rest.replace(form, ''));
	return [...new Set([rest, ...stripped])].filter(isUsableOe);
}

function buildProductSearchWhere(search) {
	const clean = String(search ?? '').trim();
	if (!clean) return {};
	const term = { contains: clean, mode: 'insensitive' };
	return {
		OR: [
			{ sku: term },
			{ name: term },
			{ brand_name: term },
			{ searchable_sku: term },
			{ vendorProducts: { some: { vendor_sku: term } } },
			...crownOeCandidates(clean).map((value) => ({ replace_oe: { equals: value, mode: 'insensitive' } })),
		],
	};
}

module.exports = { buildProductSearchWhere, crownOeCandidates };
