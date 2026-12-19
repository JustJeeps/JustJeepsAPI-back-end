#!/usr/bin/env node

const axios = require('axios');
const dotenv = require('dotenv');
const prisma = require('../../lib/prisma');
const { ensureUsWebsiteAssignmentForSkus } = require('./ensure-us-website-assignment');

dotenv.config();

// ---------------------------------------------------------------------------
// Business constants
// ---------------------------------------------------------------------------

// Identifiers in our own database / Magento.
const VENDOR_ID_QUADRATEC = 4;
const STORE_ID_US = 2;

// Pricing formula: price = round((retail * multiplier) / NET_REVENUE_RATE) - PRICE_ENDING_OFFSET

// Standard case: we sell 5% below the vendor retail price (retail * 0.95).
const STANDARD_RETAIL_MULTIPLIER = 0.95;

// Edge case: when the vendor retail price equals the vendor cost, the "retail" value
// carries no real information (it is just the cost repeated), so we apply a 20% markup
// over it instead of the 5% discount (retail * 1.2).
const RETAIL_EQUALS_COST_MULTIPLIER = 1.2;

// Share of the sale price we keep after the 15% deduction built into the formula.
// Dividing by it inflates the price so the deduction does not eat the target revenue.
// It is also used to compute the final margin: ((price * 0.85) - cost) / cost.
const NET_REVENUE_RATE = 0.85;

// Subtracted from the rounded whole-dollar price so every price ends in .95 (e.g. 120 -> 119.95).
const PRICE_ENDING_OFFSET = 0.05;

// Minimum final margin (15%) over vendor cost. Prices below it are lifted to this margin.
const MIN_FINAL_MARGIN = 0.15;

// Lowest price (USD) we ever publish on the US store.
const MIN_PRICE_USD = 11.95;

// Two prices closer than this are considered equal (guards against floating point noise).
const PRICE_COMPARISON_TOLERANCE = 0.00001;

// Decimal places kept in prices and margins.
const PRICE_DECIMALS = 2;
const MARGIN_DECIMALS = 4;

// ---------------------------------------------------------------------------
// Runtime / Magento constants
// ---------------------------------------------------------------------------

const DEFAULT_MAGENTO_REST_BASE_URL = 'https://justjeeps.com/rest/default/V1';
const MAGENTO_WWW_HOST = 'https://www.justjeeps.com';
const MAGENTO_APEX_HOST = 'https://justjeeps.com';
const DEFAULT_MAGENTO_TIMEOUT_MS = 30000;

const DEFAULT_BATCH_SIZE = 250;
const DEFAULT_DELAY_BETWEEN_BATCHES_MS = 400;
const DEFAULT_WEBSITE_ASSIGNMENT_CONCURRENCY = 10;

const SAMPLE_SIZE = 20;
const ERROR_DETAILS_MAX_LENGTH = 400;
const HTTP_FORBIDDEN = 403;

function resolveMagentoRestBaseUrl() {
  const configured = (
    process.env.MAGENTO_BASE_URL ||
    process.env.M2_BASE_URL_DEFAULT ||
    process.env.M2_DEFAULT_BASE_URL ||
    process.env.M2_BASE_URL ||
    DEFAULT_MAGENTO_REST_BASE_URL
  ).trim();

  const base = configured || DEFAULT_MAGENTO_REST_BASE_URL;
  const withoutTrailingSlash = base.replace(/\/+$/, '');
  const withApexHost = (url) => url.replace(MAGENTO_WWW_HOST, MAGENTO_APEX_HOST);

  if (/\/rest\/[^/]+\/V1$/i.test(withoutTrailingSlash)) {
    return withApexHost(withoutTrailingSlash);
  }

  if (/\/rest\/V1$/i.test(withoutTrailingSlash)) {
    return withApexHost(withoutTrailingSlash.replace(/\/rest\/V1$/i, '/rest/default/V1'));
  }

  return `${withApexHost(withoutTrailingSlash)}/rest/default/V1`;
}

const MAGENTO_CONFIG = {
  baseURL: resolveMagentoRestBaseUrl(),
  token: process.env.MAGENTO_KEY,
  timeout: Number(process.env.MAGENTO_TIMEOUT_MS || DEFAULT_MAGENTO_TIMEOUT_MS),
};

// ---------------------------------------------------------------------------
// CLI options
// ---------------------------------------------------------------------------

function normalizeVendorName(value) {
  return (value || '').trim().toLowerCase();
}

function parseArgs(argv) {
  const options = {
    vendorName: 'quadratec',
    limit: null,
    batchSize: DEFAULT_BATCH_SIZE,
    delayMs: DEFAULT_DELAY_BETWEEN_BATCHES_MS,
    skipWebsiteAssignment: false,
    websiteAssignmentConcurrency: DEFAULT_WEBSITE_ASSIGNMENT_CONCURRENCY,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--vendor' && argv[i + 1]) {
      options.vendorName = argv[++i];
    } else if (arg === '--limit' && argv[i + 1]) {
      options.limit = Number(argv[++i]);
    } else if (arg === '--batch-size' && argv[i + 1]) {
      options.batchSize = Number(argv[++i]);
    } else if (arg === '--delay-ms' && argv[i + 1]) {
      options.delayMs = Number(argv[++i]);
    } else if (arg === '--website-assignment-concurrency' && argv[i + 1]) {
      options.websiteAssignmentConcurrency = Number(argv[++i]);
    } else if (arg === '--skip-website-assignment') {
      options.skipWebsiteAssignment = true;
    } else if (arg === '--sync-website-assignment') {
      options.skipWebsiteAssignment = false;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    }
  }

  return options;
}

function validateOptions(options) {
  if (!Number.isInteger(options.batchSize) || options.batchSize < 1) {
    throw new Error('Invalid --batch-size. Expected integer >= 1.');
  }

  if (!Number.isInteger(options.delayMs) || options.delayMs < 0) {
    throw new Error('Invalid --delay-ms. Expected integer >= 0.');
  }

  if (!Number.isInteger(options.websiteAssignmentConcurrency) || options.websiteAssignmentConcurrency < 1) {
    throw new Error('Invalid --website-assignment-concurrency. Expected integer >= 1.');
  }

  if (!options.dryRun && !MAGENTO_CONFIG.token) {
    throw new Error('MAGENTO_KEY is required unless --dry-run is used');
  }
}

function printUsage() {
  console.log('Update Magento US store base prices for products where vendors is Quadratec only.');
  console.log('Formula:');
  console.log(
    `  - Standard: round((vendor_retail_price_usd * ${STANDARD_RETAIL_MULTIPLIER}) / ${NET_REVENUE_RATE}, 0) - ${PRICE_ENDING_OFFSET}`
  );
  console.log(
    `  - Edge case (retail == cost): round((vendor_retail_price_usd * ${RETAIL_EQUALS_COST_MULTIPLIER}) / ${NET_REVENUE_RATE}, 0) - ${PRICE_ENDING_OFFSET}`
  );
  console.log(`  - Margin floor: if final margin < ${(MIN_FINAL_MARGIN * 100).toFixed(0)}%, lift to minimum and keep .95 ending`);
  console.log(`  - Min price floor: ${MIN_PRICE_USD.toFixed(2)}`);
  console.log('');
  console.log('Usage:');
  console.log('  node pricing_update/us_store/update-quadratec-only-prices-us-store.js [options]');
  console.log('');
  console.log('Options:');
  console.log('  --vendor <name>        Vendor value in Product.vendors (default: quadratec)');
  console.log('  --limit <number>       Limit products fetched from DB');
  console.log(`  --batch-size <number>  Prices per Magento request (default: ${DEFAULT_BATCH_SIZE})`);
  console.log(`  --delay-ms <number>    Delay between batches in milliseconds (default: ${DEFAULT_DELAY_BETWEEN_BATCHES_MS})`);
  console.log('  --skip-website-assignment  Skip website assignment sync step');
  console.log('  --sync-website-assignment  Run website assignment sync step even when the npm script skips it');
  console.log(
    `  --website-assignment-concurrency <n>  Workers for website sync (default: ${DEFAULT_WEBSITE_ASSIGNMENT_CONCURRENCY})`
  );
  console.log('  --dry-run              Print sample payload only, do not send updates');
}

// ---------------------------------------------------------------------------
// Pricing rules (pure functions)
// ---------------------------------------------------------------------------

function isSamePrice(a, b) {
  return Math.abs(Number(a) - Number(b)) < PRICE_COMPARISON_TOLERANCE;
}

/**
 * Standard price for the US store, before the margin and minimum price floors.
 * Returns null when the vendor retail price is missing, zero or not a number.
 */
function toUsStorePrice(vendorRetailPriceUsd, vendorCostUsd) {
  const retailUsd = Number(vendorRetailPriceUsd);
  const costUsd = Number(vendorCostUsd);
  if (!Number.isFinite(retailUsd) || retailUsd <= 0) return null;

  const retailEqualsCost = Number.isFinite(costUsd) && isSamePrice(retailUsd, costUsd);
  const multiplier = retailEqualsCost ? RETAIL_EQUALS_COST_MULTIPLIER : STANDARD_RETAIL_MULTIPLIER;
  const roundedWholePrice = Math.round((retailUsd * multiplier) / NET_REVENUE_RATE);
  const finalPrice = roundedWholePrice - PRICE_ENDING_OFFSET;

  return {
    price: Number(finalPrice.toFixed(PRICE_DECIMALS)),
    usedEdgeCaseMargin: retailEqualsCost,
  };
}

/** Margin over cost after the NET_REVENUE_RATE deduction, or null when it cannot be computed. */
function calculateFinalMargin(price, costUsd) {
  const computedPrice = Number(price);
  const cost = Number(costUsd);
  if (!Number.isFinite(computedPrice) || !Number.isFinite(cost) || cost <= 0) {
    return null;
  }

  const margin = (computedPrice * NET_REVENUE_RATE - cost) / cost;
  return Number(margin.toFixed(MARGIN_DECIMALS));
}

/** Lifts the price to the minimum margin (keeping the .95 ending) when it is below it. */
function applyMinMarginFloor(price, costUsd, minMargin = MIN_FINAL_MARGIN) {
  const cost = Number(costUsd);
  const currentPrice = Number(price);
  const unchanged = { price: currentPrice, marginFloorApplied: false };

  if (!Number.isFinite(cost) || cost <= 0 || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return unchanged;
  }

  const currentMargin = calculateFinalMargin(currentPrice, cost);
  if (currentMargin == null || currentMargin >= minMargin) {
    return unchanged;
  }

  const requiredPrice = (cost * (1 + minMargin)) / NET_REVENUE_RATE;
  const flooredToPoint95 = Math.ceil(requiredPrice + PRICE_ENDING_OFFSET) - PRICE_ENDING_OFFSET;

  return {
    price: Number(flooredToPoint95.toFixed(PRICE_DECIMALS)),
    marginFloorApplied: true,
  };
}

/** Raises the price to the minimum publishable price when it is below it. */
function applyMinPriceFloor(price, minPrice = MIN_PRICE_USD) {
  const currentPrice = Number(price);
  const unchanged = { price: currentPrice, minPriceFloorApplied: false };

  if (!Number.isFinite(currentPrice) || currentPrice <= 0 || currentPrice >= minPrice) {
    return unchanged;
  }

  return {
    price: Number(minPrice.toFixed(PRICE_DECIMALS)),
    minPriceFloorApplied: true,
  };
}

/**
 * Full pipeline for one vendor product: standard price, then margin floor, then min price floor.
 * Returns null when no valid price can be computed.
 */
function buildFinalPrice(vendorProduct) {
  const standard = toUsStorePrice(vendorProduct.vendor_retail_price_usd, vendorProduct.vendor_cost_usd);
  if (standard == null || standard.price <= 0) return null;

  const marginAdjusted = applyMinMarginFloor(standard.price, vendorProduct.vendor_cost_usd);
  const priceAdjusted = applyMinPriceFloor(marginAdjusted.price);

  return {
    price: priceAdjusted.price,
    finalMargin: calculateFinalMargin(priceAdjusted.price, vendorProduct.vendor_cost_usd),
    usedEdgeCaseMargin: standard.usedEdgeCaseMargin,
    marginFloorApplied: marginAdjusted.marginFloorApplied,
    minPriceFloorApplied: priceAdjusted.minPriceFloorApplied,
  };
}

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

function findActiveVendorProducts(vendorName, limit) {
  return prisma.product.findMany({
    where: {
      status: 1,
      vendors: {
        equals: vendorName,
        mode: 'insensitive',
      },
      sku: {
        not: {
          endsWith: '-',
        },
      },
    },
    select: {
      sku: true,
      vendors: true,
      vendorProducts: {
        where: { vendor_id: VENDOR_ID_QUADRATEC },
        select: {
          vendor_retail_price_usd: true,
          vendor_cost_usd: true,
        },
        take: 1,
      },
    },
    ...(limit ? { take: limit } : {}),
    orderBy: { sku: 'asc' },
  });
}

function createStats() {
  return {
    skippedVendorMismatch: 0,
    skippedMissingRetail: 0,
    skippedInvalidPrice: 0,
    usedEdgeCaseMarginCount: 0,
    rowsWithFinalMargin: 0,
    minFinalMargin: null,
    maxFinalMargin: null,
    sumFinalMargin: 0,
    minMarginFloorAppliedCount: 0,
    minPriceFloorAppliedCount: 0,
  };
}

function recordFinalMargin(stats, finalMargin) {
  if (finalMargin == null) return;

  stats.rowsWithFinalMargin++;
  stats.sumFinalMargin += finalMargin;
  stats.minFinalMargin = stats.minFinalMargin == null ? finalMargin : Math.min(stats.minFinalMargin, finalMargin);
  stats.maxFinalMargin = stats.maxFinalMargin == null ? finalMargin : Math.max(stats.maxFinalMargin, finalMargin);
}

async function getQuadratecOnlyPriceRows(vendorName, limit = null) {
  const normalizedVendor = normalizeVendorName(vendorName);
  if (!normalizedVendor) {
    throw new Error('--vendor requires a non-empty value');
  }

  const products = await findActiveVendorProducts(vendorName, limit);
  const stats = createStats();
  const rows = [];

  for (const product of products) {
    if (normalizeVendorName(product.vendors) !== normalizedVendor) {
      stats.skippedVendorMismatch++;
      continue;
    }

    const vendorProduct = product.vendorProducts?.[0];
    if (!vendorProduct || vendorProduct.vendor_retail_price_usd == null) {
      stats.skippedMissingRetail++;
      continue;
    }

    const result = buildFinalPrice(vendorProduct);
    if (result == null) {
      stats.skippedInvalidPrice++;
      continue;
    }

    if (result.usedEdgeCaseMargin) stats.usedEdgeCaseMarginCount++;
    if (result.marginFloorApplied) stats.minMarginFloorAppliedCount++;
    if (result.minPriceFloorApplied) stats.minPriceFloorAppliedCount++;
    recordFinalMargin(stats, result.finalMargin);

    rows.push({
      sku: product.sku,
      store_id: STORE_ID_US,
      price: result.price,
      vendor_cost_usd: vendorProduct.vendor_cost_usd,
      final_margin: result.finalMargin,
      min_margin_floor_applied: result.marginFloorApplied,
      min_price_floor_applied: result.minPriceFloorApplied,
    });
  }

  return {
    rows,
    scanned: products.length,
    skippedVendorMismatch: stats.skippedVendorMismatch,
    skippedMissingRetail: stats.skippedMissingRetail,
    skippedInvalidPrice: stats.skippedInvalidPrice,
    usedEdgeCaseMarginCount: stats.usedEdgeCaseMarginCount,
    rowsWithFinalMargin: stats.rowsWithFinalMargin,
    avgFinalMargin:
      stats.rowsWithFinalMargin > 0
        ? Number((stats.sumFinalMargin / stats.rowsWithFinalMargin).toFixed(MARGIN_DECIMALS))
        : null,
    minFinalMargin: stats.minFinalMargin,
    maxFinalMargin: stats.maxFinalMargin,
    minMarginFloorAppliedCount: stats.minMarginFloorAppliedCount,
    minPriceFloorAppliedCount: stats.minPriceFloorAppliedCount,
  };
}

// ---------------------------------------------------------------------------
// Magento
// ---------------------------------------------------------------------------

function postBasePricesBatch(prices) {
  const url = `${MAGENTO_CONFIG.baseURL}/products/base-prices`;

  return axios.post(
    url,
    { prices },
    {
      headers: {
        Authorization: `Bearer ${MAGENTO_CONFIG.token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'JustJeepsAPI/price-update',
      },
      maxBodyLength: Infinity,
      timeout: MAGENTO_CONFIG.timeout,
    }
  );
}

function isAccessDeniedError(error) {
  const status = error.response?.status;
  const details = String(error.response?.data || error.message || '').toLowerCase();

  return status === HTTP_FORBIDDEN || details.includes('sucuri website firewall') || details.includes('access denied');
}

function chunk(array, size) {
  const out = [];
  for (let index = 0; index < array.length; index += size) {
    out.push(array.slice(index, index + size));
  }
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Job steps
// ---------------------------------------------------------------------------

function printRunHeader(options) {
  console.log('🚀 US Store Quadratec-Only Price Update');
  console.log(`🏷️  Vendor filter: ${options.vendorName}`);
  console.log(
    `🧮 Formula: standard ${STANDARD_RETAIL_MULTIPLIER}, edge-case (retail == cost) ${RETAIL_EQUALS_COST_MULTIPLIER}, then /${NET_REVENUE_RATE}, round, -${PRICE_ENDING_OFFSET}`
  );
  console.log(`🌐 Magento REST base: ${MAGENTO_CONFIG.baseURL}`);
  console.log(`⚙️  BatchSize=${options.batchSize}, TimeoutMs=${MAGENTO_CONFIG.timeout}`);
}

function printPreparationSummary(summary) {
  console.log(`📦 Products scanned: ${summary.scanned}`);
  console.log(`✅ Price rows prepared: ${summary.rows.length}`);
  console.log(`⚠️ Skipped (vendor mismatch): ${summary.skippedVendorMismatch}`);
  console.log(`⚠️ Skipped (missing retail price): ${summary.skippedMissingRetail}`);
  console.log(`⚠️ Skipped (invalid computed price): ${summary.skippedInvalidPrice}`);
  console.log(`🧩 Edge-case formula used (retail == cost): ${summary.usedEdgeCaseMarginCount}`);
  console.log(`🛡️ Min-margin floor applied: ${summary.minMarginFloorAppliedCount}`);
  console.log(`🧱 Min-price floor applied (${MIN_PRICE_USD.toFixed(2)}): ${summary.minPriceFloorAppliedCount}`);
  console.log(`📈 Rows with final margin: ${summary.rowsWithFinalMargin}`);
  if (summary.rowsWithFinalMargin > 0) {
    console.log(`📈 Final margin avg/min/max: ${summary.avgFinalMargin} / ${summary.minFinalMargin} / ${summary.maxFinalMargin}`);
  }
}

async function syncUsWebsiteAssignment(rows, options) {
  if (options.skipWebsiteAssignment) {
    console.log('⏩ Skipping US website assignment sync (--skip-website-assignment).');
    return;
  }

  console.log(
    `🌐 Starting US website assignment sync for ${rows.length} SKUs (concurrency: ${options.websiteAssignmentConcurrency})...`
  );
  const startedAt = Date.now();

  const websiteSync = await ensureUsWebsiteAssignmentForSkus({
    skus: rows.map((row) => row.sku),
    websiteId: STORE_ID_US,
    magentoConfig: MAGENTO_CONFIG,
    concurrency: options.websiteAssignmentConcurrency,
  });

  console.log('🌐 US website assignment sync:', {
    total: websiteSync.total,
    assigned: websiteSync.assigned,
    alreadyAssigned: websiteSync.alreadyAssigned,
    missingInMagento: websiteSync.missingInMagento,
    failed: websiteSync.failed,
    accessDeniedFailures: websiteSync.accessDeniedFailures,
    aborted: websiteSync.aborted,
    abortReason: websiteSync.abortReason,
    elapsedSeconds: ((Date.now() - startedAt) / 1000).toFixed(1),
  });
  if (websiteSync.failedSamples.length > 0) {
    console.log('⚠️ Website assignment failure samples:', websiteSync.failedSamples);
  }

  if (websiteSync.aborted) {
    throw new Error(websiteSync.abortReason || 'Website assignment sync aborted');
  }
}

async function sendPriceBatches(rows, options) {
  const batches = chunk(rows, options.batchSize);
  const result = { sent: 0, failedBatches: 0, aborted: false, abortReason: null, samples: [] };

  for (let i = 0; i < batches.length && !result.aborted; i++) {
    const prices = batches[i].map(({ sku, store_id, price }) => ({ sku, store_id, price }));

    try {
      const response = await postBasePricesBatch(prices);
      result.sent += prices.length;
      result.samples.push(...prices.slice(0, SAMPLE_SIZE - result.samples.length));

      console.log(`✅ Batch ${i + 1}/${batches.length} sent (${prices.length} SKUs) | HTTP ${response.status}`);
    } catch (error) {
      result.failedBatches++;
      const status = error.response?.status || 'ERR';
      const details = JSON.stringify(error.response?.data || error.message).slice(0, ERROR_DETAILS_MAX_LENGTH);
      console.log(`❌ Batch ${i + 1}/${batches.length} failed | ${status} ${details}`);

      if (isAccessDeniedError(error)) {
        result.aborted = true;
        result.abortReason =
          'Aborted price batches after Magento/Sucuri access denied response. Retry later or lower batch size/delay.';
        console.log(`🛑 ${result.abortReason}`);
      }
    }

    const hasNextBatch = i + 1 < batches.length;
    if (hasNextBatch && options.delayMs > 0) {
      await sleep(options.delayMs);
    }
  }

  return result;
}

function printJobSummary({ preparedCount, startedAt, batchResult }) {
  const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);

  console.log('\n✅ Job complete');
  console.log(`   - Total prepared: ${preparedCount}`);
  console.log(`   - Total sent: ${batchResult.sent}`);
  console.log(`   - Failed batches: ${batchResult.failedBatches}`);
  console.log(`   - Aborted: ${batchResult.aborted}`);
  if (batchResult.abortReason) {
    console.log(`   - Abort reason: ${batchResult.abortReason}`);
  }
  console.log(`   - Elapsed: ${elapsedSeconds}s`);

  if (batchResult.samples.length > 0) {
    console.log(`   - Sample (${SAMPLE_SIZE}) updated SKUs:`, batchResult.samples);
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    printUsage();
    return;
  }

  const options = parseArgs(args);
  validateOptions(options);

  const startedAt = Date.now();
  printRunHeader(options);

  const summary = await getQuadratecOnlyPriceRows(options.vendorName, options.limit);
  printPreparationSummary(summary);

  if (summary.rows.length === 0) {
    console.log('Nothing to update.');
    return;
  }

  if (options.dryRun) {
    console.log('🧪 Dry run mode enabled. No Magento API calls sent.');
    console.log(`Sample (${SAMPLE_SIZE}) SKUs to update:`, summary.rows.slice(0, SAMPLE_SIZE));
    return;
  }

  await syncUsWebsiteAssignment(summary.rows, options);

  const batchResult = await sendPriceBatches(summary.rows, options);
  printJobSummary({ preparedCount: summary.rows.length, startedAt, batchResult });

  if (batchResult.failedBatches > 0) {
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error('❌ Fatal error:', error.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
