const { parse } = require('csv-parse/sync');

// Same US formula as update-quadratec-only-prices-us-store.js: the customer pays
// base * NET_REVENUE_RATE (site-wide 15% discount) and every base price ends in .95.
const NET_REVENUE_RATE = 0.85;
const PRICE_ENDING_OFFSET = 0.05;
const MIN_FINAL_MARGIN = 0.15;
const MIN_PRICE_USD = 11.95;
const PRICE_DECIMALS = 2;
const MARGIN_DECIMALS = 4;

const REQUIRED_COLUMNS = [
  'sku',
  'price_if_5pct_below_now',
  'our_us_price_customer_pays',
  'quadratec_cost_today',
];

function toBasePrice(customerPrice) {
  const rounded = Math.round(customerPrice / NET_REVENUE_RATE);
  return Number((rounded - PRICE_ENDING_OFFSET).toFixed(PRICE_DECIMALS));
}

function skip(sku, reason) {
  return { sku, action: 'skip', reason };
}

/**
 * Decides what to do with one promo SKU. Only ever lowers a price, and only when the
 * margin at today's promo cost stays at or above the floor.
 */
function planPromoOverride({ sku, currentCustomerPrice, targetCustomerPrice, costToday }) {
  const numbers = [currentCustomerPrice, targetCustomerPrice, costToday];
  if (!sku || !numbers.every((n) => Number.isFinite(n) && n > 0)) {
    return skip(sku, 'invalid-input');
  }

  const basePrice = Math.max(toBasePrice(targetCustomerPrice), MIN_PRICE_USD);
  const currentBasePrice = currentCustomerPrice / NET_REVENUE_RATE;
  if (basePrice >= currentBasePrice - PRICE_ENDING_OFFSET) {
    return skip(sku, 'not-lower');
  }

  const margin = Number(((basePrice * NET_REVENUE_RATE - costToday) / costToday).toFixed(MARGIN_DECIMALS));
  if (margin < MIN_FINAL_MARGIN) {
    return skip(sku, 'margin-below-floor');
  }

  return { sku, action: 'update', basePrice, margin };
}

function parsePromoCsv(text) {
  const records = parse(text, { columns: true, skip_empty_lines: true, bom: true });
  const header = records.length > 0 ? Object.keys(records[0]) : [];
  const missing = REQUIRED_COLUMNS.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    throw new Error(`Promo CSV is missing column(s): ${missing.join(', ')}`);
  }

  return records.map((record) => ({
    sku: record.sku.trim(),
    targetCustomerPrice: Number(record.price_if_5pct_below_now),
    currentCustomerPrice: Number(record.our_us_price_customer_pays),
    costToday: Number(record.quadratec_cost_today),
  }));
}

module.exports = {
  toBasePrice,
  planPromoOverride,
  parsePromoCsv,
  MIN_FINAL_MARGIN,
};
