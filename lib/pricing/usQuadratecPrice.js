// US store price rule for products bought from Quadratec (ticket #238).
//
// Pure functions only: no database, no Magento. The caller passes, per SKU:
//   regularPrice  Quadratec regular retail (gold sheet "Retail Price", USD)
//   regularCost   our regular cost from the same gold sheet (USD)
//   currentCost   today's cost from Quadratec's daily wholesale file (USD)
//   map           MAP column of the daily wholesale file (USD, may be null)
//
// Why currentCost matters: Quadratec runs sales that only show up in the
// daily file as a lower dealer cost (the dealer discount stays the same, so
// regularPrice * currentCost / regularCost is their sale price). The gold
// sheet is exported by hand and can be weeks old.
//
// Magento holds a "base" price; the US site applies a flat 15% discount, so
// the customer pays base * 0.85. All targets below are about what the
// customer pays.

const DEFAULT_OPTIONS = Object.freeze({
	beatPct: 5,                 // customer price this % under Quadratec
	followSales: true,          // use the daily cost to follow Quadratec sales
	saleThreshold: 0.02,        // cost drop smaller than this is noise, not a sale
	suspectCostRatio: 0.4,      // daily cost under 40% of regular = bad data, not a sale
	siteDiscount: 0.15,         // flat US site discount applied by Magento
	minMargin: 0.15,            // (customer price - cost) / cost floor
	minPrice: 11.95,            // lowest base price we publish
	respectMap: false,          // keep the customer price at or above MAP
	retailEqualsCostMarkup: 1.2, // legacy rule when the sheet repeats the cost as retail
});

const PRICE_TOLERANCE = 0.01;
const FLOAT_TOLERANCE = 0.00001;

const MARGIN_DECIMALS = 4;      // the legacy script rounds the margin before the floor check

const isPositive = (value) => Number.isFinite(value) && value > 0;
// Prices may arrive as text (JSON exports, Prisma Decimal); empty means missing.
const toNumber = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
const roundMargin = (value) => Number(value.toFixed(MARGIN_DECIMALS));
const round2 = (value) => Math.round(value * 100) / 100;
// Every published base price ends in .95.
const endIn95Nearest = (value) => round2(Math.round(value) - 0.05);
const endIn95AtLeast = (value) => round2(Math.ceil(value + 0.05) - 0.05);

function resolveOptions(overrides = {}) {
	return { ...DEFAULT_OPTIONS, ...overrides };
}

function quadratecBenchmark(input, overrides = {}) {
	const options = resolveOptions(overrides);
	const regularPrice = toNumber(input.regularPrice);
	const regularCost = toNumber(input.regularCost);
	const currentCost = toNumber(input.currentCost);
	const regular = { price: regularPrice, onSale: false };
	if (!options.followSales || !isPositive(regularCost) || !isPositive(currentCost)) return regular;

	const ratio = currentCost / regularCost;
	// A cost increase is not a reason to price above Quadratec's regular price.
	if (ratio >= 1 - options.saleThreshold) return regular;
	// A cost this low is a data error in the daily file, never a real sale.
	if (ratio < options.suspectCostRatio) return { ...regular, suspectDailyCost: true };
	return { price: round2(regularPrice * ratio), onSale: true };
}

function priceForUsStore(input, overrides = {}) {
	const options = resolveOptions(overrides);
	const regularPrice = toNumber(input.regularPrice);
	const regularCost = toNumber(input.regularCost);
	const currentCost = toNumber(input.currentCost);
	const map = toNumber(input.map);
	if (!isPositive(regularPrice)) return { skip: true, reason: 'missing_regular_price' };

	const keep = 1 - options.siteDiscount;
	const benchmark = quadratecBenchmark({ regularPrice, regularCost, currentCost }, options);
	const useDailyCost = options.followSales && isPositive(currentCost) && !benchmark.suspectDailyCost;
	const floorCost = useDailyCost ? currentCost : regularCost;

	let reason = 'rule';
	let basePrice;
	if (isPositive(regularCost) && Math.abs(regularPrice - regularCost) < FLOAT_TOLERANCE) {
		basePrice = endIn95Nearest((regularPrice * options.retailEqualsCostMarkup) / keep);
		reason = 'retail_equals_cost';
	} else {
		basePrice = endIn95Nearest((benchmark.price * (1 - options.beatPct / 100)) / keep);
	}
	// Same as the legacy script: a rule price of zero or less is a bad row.
	if (basePrice <= 0) return { skip: true, reason: 'invalid_price' };

	if (isPositive(floorCost) && roundMargin(((basePrice * keep) - floorCost) / floorCost) < options.minMargin) {
		basePrice = endIn95AtLeast((floorCost * (1 + options.minMargin)) / keep);
		reason = 'margin_floor';
	}

	if (options.respectMap && isPositive(map) && basePrice * keep < map) {
		basePrice = endIn95AtLeast(map / keep);
		reason = 'map';
	}

	if (basePrice < options.minPrice) {
		basePrice = options.minPrice;
		reason = 'min_price';
	}

	const customerPrice = round2(basePrice * keep);
	return {
		basePrice,
		customerPrice,
		benchmark: benchmark.price,
		onSale: benchmark.onSale,
		suspectDailyCost: Boolean(benchmark.suspectDailyCost),
		aboveBenchmark: customerPrice >= benchmark.price,
		marginPct: isPositive(floorCost) ? round2(((customerPrice - floorCost) / floorCost) * 100) : null,
		reason,
	};
}

// Daily check: is the price live on the US site the one the rule wants?
function auditLivePrice(livePrice, expected, overrides = {}) {
	if (expected.skip) return { status: 'skipped', reason: expected.reason };
	if (!Number.isFinite(livePrice)) return { status: 'missing_live_price' };
	if (Math.abs(livePrice - expected.basePrice) < PRICE_TOLERANCE) return { status: 'ok' };

	const keep = 1 - resolveOptions(overrides).siteDiscount;
	return {
		status: 'drift',
		livePrice,
		expectedPrice: expected.basePrice,
		liveAboveBenchmark: round2(livePrice * keep) >= expected.benchmark,
	};
}

module.exports = {
	DEFAULT_OPTIONS,
	quadratecBenchmark,
	priceForUsStore,
	auditLivePrice,
};
