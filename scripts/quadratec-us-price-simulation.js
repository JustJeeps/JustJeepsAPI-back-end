#!/usr/bin/env node
// Offline simulation of the US Quadratec price rule (ticket #238).
// Reads snapshot files only: no database, no Magento, nothing is written
// except the optional --out CSV.
//
// Inputs:
//   --scope  JSONL export of active products whose vendors is exactly
//            "Quadratec" (lines "ROW {sku, brand_name, quadratec_pn,
//            vendorProducts:[{quadratec_sku, vendor_retail_price_usd,
//            vendor_cost_usd}]}")
//   --dealer Quadratec daily wholesale CSV (Quadratec Part No, Cost, MAP)
//   --live   JSON {sku: base price live on the US store view us_sv}
//   --dealer-before  optional older wholesale CSV, to measure day-to-day churn
//   --out    optional CSV with one row per SKU
//
// Usage:
//   node scripts/quadratec-us-price-simulation.js --scope s.jsonl \
//     --dealer d.csv --live live.json [--dealer-before d0.csv] [--out out.csv]

const fs = require('fs');
const { parse } = require('csv-parse/sync');
const { priceForUsStore, auditLivePrice } = require('../lib/pricing/usQuadratecPrice');

const SITE_KEEP = 0.85;
const NOTICEABLY_ABOVE = 1.01; // more than 1% over Quadratec, not just cents from .95 rounding
const customerPaysLive = (basePrice) => Math.round(basePrice * SITE_KEEP * 100) / 100;

function parseArgs(argv) {
	const args = {};
	for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
	for (const required of ['scope', 'dealer', 'live']) {
		if (!args[required]) throw new Error(`--${required} is required`);
	}
	return args;
}

function loadScope(file) {
	return fs.readFileSync(file, 'utf8').split('\n')
		.filter((line) => line.startsWith('ROW '))
		.map((line) => JSON.parse(line.slice(4)));
}

function loadDealer(file) {
	const rows = parse(fs.readFileSync(file), { columns: true, skip_empty_lines: true, relax_quotes: true });
	const byPart = new Map();
	for (const row of rows) {
		const cost = Number(row.Cost);
		const map = row.MAP === '' ? null : Number(row.MAP);
		byPart.set(String(row['Quadratec Part No']).trim(), { cost: Number.isFinite(cost) ? cost : null, map });
	}
	return byPart;
}

function inputFor(product, dealer) {
	const vp = product.vendorProducts[0] || {};
	const part = String(vp.quadratec_sku || product.quadratec_pn || '').trim();
	const daily = dealer.get(part) || {};
	return {
		regularPrice: vp.vendor_retail_price_usd ?? null,
		regularCost: vp.vendor_cost_usd ?? null,
		currentCost: daily.cost ?? null,
		map: daily.map ?? null,
		inDailyFile: dealer.has(part),
	};
}

const median = (values) => {
	if (!values.length) return null;
	const sorted = [...values].sort((a, b) => a - b);
	return Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10;
};
const pct = (after, before) => ((after / before) - 1) * 100;
const countBy = (items, key) => items.reduce((acc, item) => ({ ...acc, [item[key]]: (acc[item[key]] || 0) + 1 }), {});

function evaluate(scope, dealer, live) {
	return scope.map((product) => {
		const input = inputFor(product, dealer);
		const legacy = priceForUsStore(input, { followSales: false });
		const next = priceForUsStore(input);
		const strictMap = priceForUsStore(input, { respectMap: true });
		const livePrice = live[product.sku] ?? null;
		return { sku: product.sku, brand: product.brand_name, input, legacy, next, strictMap, livePrice, audit: auditLivePrice(livePrice, next) };
	});
}

function summarize(rows) {
	const priced = rows.filter((row) => !row.next.skip && Number.isFinite(row.livePrice));
	const aboveToday = (customerPrice, row) => customerPrice >= row.next.benchmark;
	const liveAbove = priced.filter((row) => aboveToday(customerPaysLive(row.livePrice), row));
	// Why each live price is above Quadratec today.
	const liveAboveWhy = liveAbove.map((row) => {
		if (row.next.onSale) return { why: 'quadratec_sale' };
		if (Math.abs(row.livePrice - row.legacy.basePrice) >= 0.01) return { why: 'old_price_from_october' };
		return { why: 'profit_floor_or_min_price' };
	});
	const legacyAbove = priced.filter((row) => aboveToday(row.legacy.customerPrice, row));
	const nextAbove = priced.filter((row) => row.next.aboveBenchmark);
	const changed = priced.filter((row) => Math.abs(row.next.basePrice - row.livePrice) >= 0.01);
	const down = changed.filter((row) => row.next.basePrice < row.livePrice);
	const up = changed.filter((row) => row.next.basePrice > row.livePrice);
	const marginOf = (customerPrice, row) => {
		const cost = row.input.currentCost || row.input.regularCost;
		return cost ? ((customerPrice - cost) / cost) * 100 : null;
	};
	const liveMargins = priced.map((row) => marginOf(row.livePrice * SITE_KEEP, row)).filter(Number.isFinite);
	const nextMargins = priced.map((row) => marginOf(row.next.customerPrice, row)).filter(Number.isFinite);
	const belowMap = (customerPrice, row) => row.input.map && customerPrice < row.input.map - 0.005;
	const skipped = rows.filter((row) => row.next.skip);

	return {
		products: rows.length,
		priced: priced.length,
		skippedNoRegularPrice: skipped.length,
		skippedButInDailyFileWithMap: skipped.filter((row) => row.input.map).length,
		onQuadratecSaleToday: priced.filter((row) => row.next.onSale).length,
		aboveQuadratecToday: {
			liveNow: liveAbove.length,
			liveNowByCause: countBy(liveAboveWhy, 'why'),
			ifWeOnlyRerunTheCurrentScript: legacyAbove.length,
			withNewRule: nextAbove.length,
			withNewRuleByReason: countBy(nextAbove.map((row) => row.next), 'reason'),
			withNewRuleAndMapRespected: priced.filter((row) => row.strictMap.aboveBenchmark).length,
			withNewRuleAndMapRespectedMoreThan1Pct: priced.filter((row) => row.strictMap.customerPrice > row.next.benchmark * NOTICEABLY_ABOVE).length,
		},
		priceChangesVsLive: {
			changed: changed.length,
			down: down.length,
			medianDownPct: median(down.map((row) => pct(row.next.basePrice, row.livePrice))),
			up: up.length,
			medianUpPct: median(up.map((row) => pct(row.next.basePrice, row.livePrice))),
		},
		margin: {
			medianLivePct: median(liveMargins),
			medianNewRulePct: median(nextMargins),
			under15PctLive: liveMargins.filter((m) => m < 15 - 0.01).length,
			under15PctNewRule: nextMargins.filter((m) => m < 15 - 0.01).length,
		},
		belowMap: {
			liveNow: priced.filter((row) => belowMap(customerPaysLive(row.livePrice), row)).length,
			withNewRule: priced.filter((row) => belowMap(row.next.customerPrice, row)).length,
		},
		dailyCheck: countBy(rows.map((row) => row.audit), 'status'),
		dailyCheckDriftAboveQuadratec: rows.filter((row) => row.audit.liveAboveBenchmark).length,
		suspectDailyCost: rows.filter((row) => row.next.suspectDailyCost).length,
	};
}

// Day-to-day view: prices that change, and sale flags seen on one day or both.
function compareDays(scope, dealerBefore, dealerAfter) {
	const result = { pricesChanging: 0, onSaleBothDays: 0, onSaleOnlyLaterDay: 0, onSaleOnlyEarlierDay: 0 };
	for (const product of scope) {
		const before = priceForUsStore(inputFor(product, dealerBefore));
		const after = priceForUsStore(inputFor(product, dealerAfter));
		if (before.skip || after.skip) continue;
		if (Math.abs(before.basePrice - after.basePrice) >= 0.01) result.pricesChanging += 1;
		if (before.onSale && after.onSale) result.onSaleBothDays += 1;
		else if (after.onSale) result.onSaleOnlyLaterDay += 1;
		else if (before.onSale) result.onSaleOnlyEarlierDay += 1;
	}
	return result;
}

function writeCsv(file, rows) {
	const header = 'sku,brand,quadratec_regular,quadratec_today,on_sale,live_customer_price,new_customer_price,new_reason,new_margin_pct,daily_check';
	const lines = rows.map((row) => [
		row.sku, `"${String(row.brand || '').replace(/"/g, '""')}"`,
		row.input.regularPrice ?? '', row.next.benchmark ?? '', row.next.onSale ? 'yes' : 'no',
		Number.isFinite(row.livePrice) ? customerPaysLive(row.livePrice).toFixed(2) : '',
		row.next.customerPrice ?? '', row.next.reason, row.next.marginPct ?? '', row.audit.status,
	].join(','));
	fs.writeFileSync(file, `${header}\n${lines.join('\n')}\n`);
}

function main() {
	const args = parseArgs(process.argv.slice(2));
	const scope = loadScope(args.scope);
	const dealer = loadDealer(args.dealer);
	const live = JSON.parse(fs.readFileSync(args.live, 'utf8'));
	const rows = evaluate(scope, dealer, live);
	const report = summarize(rows);
	if (args['dealer-before']) report.betweenTheTwoDailyFiles = compareDays(scope, loadDealer(args['dealer-before']), dealer);
	const sample = (sku) => rows.find((row) => row.sku === sku);
	const jerry = sample('CVR-12056-2004');
	if (jerry) report.jerryBumper = { live: jerry.livePrice, legacy: jerry.legacy, next: jerry.next, audit: jerry.audit };
	if (args.out) writeCsv(args.out, rows);
	console.log(JSON.stringify(report, null, 2));
}

main();
