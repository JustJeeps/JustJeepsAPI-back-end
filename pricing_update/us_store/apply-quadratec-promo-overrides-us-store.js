#!/usr/bin/env node

// One-off for ticket #238: lowers the US base price of Quadratec house-brand SKUs that are
// on a Quadratec promo, so we stay slightly under Quadratec's current price.
// Input is the reviewed promo candidates CSV. Dry run is the default; pass --apply to write.
//
// Usage:
//   node pricing_update/us_store/apply-quadratec-promo-overrides-us-store.js --file <csv> [--apply]

const fs = require('fs');
const axios = require('axios');
const { planPromoOverride, parsePromoCsv } = require('../../lib/pricing/quadratecPromoOverride');

const STORE_ID_US = 2;
const MAGENTO_REST_BASE_URL = 'https://justjeeps.com/rest/default/V1';
const MAGENTO_TIMEOUT_MS = 30000;
const BATCH_SIZE = 100;
const DELAY_BETWEEN_BATCHES_MS = 1500;
const ERROR_DETAILS_MAX_LENGTH = 400;

function parseArgs(argv) {
  const fileIndex = argv.indexOf('--file');
  const file = fileIndex >= 0 ? argv[fileIndex + 1] : null;
  if (!file) throw new Error('--file <promo candidates csv> is required');
  return { file, apply: argv.includes('--apply') };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postBasePrices(prices, token) {
  const response = await axios.post(
    `${MAGENTO_REST_BASE_URL}/products/base-prices`,
    { prices },
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'JustJeepsAPI/price-update',
      },
      timeout: MAGENTO_TIMEOUT_MS,
    }
  );
  // Magento answers 200 with the list of rejected rows; an empty list means all were saved.
  return Array.isArray(response.data) ? response.data : [];
}

function summarize(plans) {
  const skipped = plans.filter((plan) => plan.action === 'skip');
  const reasons = skipped.reduce((acc, plan) => ({ ...acc, [plan.reason]: (acc[plan.reason] || 0) + 1 }), {});
  console.log(`Planned updates: ${plans.length - skipped.length}`);
  console.log(`Skipped: ${skipped.length}`, reasons);
}

async function sendBatches(updates, token) {
  let sent = 0;
  const rejected = [];
  for (let i = 0; i < updates.length; i += BATCH_SIZE) {
    const batch = updates.slice(i, i + BATCH_SIZE);
    const prices = batch.map((plan) => ({ sku: plan.sku, store_id: STORE_ID_US, price: plan.basePrice }));
    try {
      const failures = await postBasePrices(prices, token);
      sent += prices.length - failures.length;
      rejected.push(...failures);
      console.log(`Batch ${i / BATCH_SIZE + 1}: ${prices.length} sent, ${failures.length} rejected`);
    } catch (error) {
      const details = JSON.stringify(error.response?.data || error.message).slice(0, ERROR_DETAILS_MAX_LENGTH);
      throw new Error(`Batch ${i / BATCH_SIZE + 1} failed (${error.response?.status || 'ERR'}): ${details}`);
    }
    await sleep(DELAY_BETWEEN_BATCHES_MS);
  }
  return { sent, rejected };
}

async function main() {
  const { file, apply } = parseArgs(process.argv.slice(2));
  const token = process.env.MAGENTO_KEY;
  if (apply && !token) throw new Error('MAGENTO_KEY is required with --apply');

  const plans = parsePromoCsv(fs.readFileSync(file, 'utf8')).map(planPromoOverride);
  summarize(plans);

  const updates = plans.filter((plan) => plan.action === 'update');
  if (!apply) {
    console.log('Dry run. Nothing sent. First 10 updates:', updates.slice(0, 10));
    return;
  }

  const { sent, rejected } = await sendBatches(updates, token);
  console.log(`Done. Sent ${sent}/${updates.length}. Rejected: ${rejected.length}`);
  if (rejected.length > 0) {
    console.log('Rejected samples:', rejected.slice(0, 10));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('Fatal error:', error.message || error);
  process.exitCode = 1;
});
