# DD-027: Four Wheel Freedom Competitor Scraper (MetalCloak)

## Document Information

| Attribute | Value |
|-----------|-------|
| Version | 0.1.0 |
| Status | Built, tested on the real feed; not deployed; cron off |
| Created | 2026-12-21 |
| Last Updated | 2026-12-21 |
| Author | Ricardo Tassio, with Claude Code (plan by a Fable 5.2 planning pass) |
| Parent PRD | [competitor-price-tracking-prd.md](../prd/competitor-price-tracking-prd.md) |
| Siblings | [dd-021](./dd-021-niagara-competitor-scraper.md), [dd-022](./dd-022-mytruckpoint-competitor-scraper.md), [dd-024](./dd-024-offroad-competitor-scraper.md), [dd-025](./dd-025-tps-competitor-scraper.md) |

## Context

Request REQ-239 (Tess): collect MetalCloak prices from three Canadian competitors (West Coast
Off Roaders, Big Country Customs, Four Wheel Freedom) to judge whether our MetalCloak prices can
rise 5 to 10%. Data collection only: nothing changes in Magento.

Decision (Ricardo, 2026-12-21): all three become permanent competitors, collected on the
production server every day, with the same rules as the existing scrapers. This document covers
Four Wheel Freedom (FWF). Big Country Customs and West Coast Off Roaders get their own documents,
because neither is a plain Shopify brand collection (see section 4).

Runbook: [COMPETITOR-FWF.md](../COMPETITOR-FWF.md). The token `fwf` names everything of this store
(`seed-fwf`, `FWF_*` env and error codes, the `fwf` IngestRun feed, `fwf_code` in `vendors_prefix.js`).

## 1. What the site offers (measured 2026-12-21)

| Topic | Measured |
|---|---|
| Store | Shopify, CAD, `fourwheelfreedom.com` |
| MetalCloak | one collection, `/collections/metalcloak/products.json?limit=250`: 42 products, one request |
| Vendor text | `Metal Cloak` (with a space) on every listing |
| SKU | the bare MetalCloak part number, one variant per product |
| Sale price | `price` is the selling price; `compare_at_price` is `"0.00"` or null when not on sale |
| Odd data | one kit (SKU `A4445`) is priced `0.00` |

## 2. How it works

It is a sixth profile on the shared Shopify code (`lib/competitors/shopify`), which is not changed.

- **Mapping:** the MTK row of `vendors_prefix.js` gets `fwf_code: "metalcloak"`. No SKU prefixes: the
  store uses our part numbers as they are.
- **Price stored:** the selling price (`price`), like every other competitor. The struck-through
  price, stock and product name are not stored; `CompetitorProduct` has no column for them.
  Improving this later is a schema change and is not part of this ticket.
- **Purity:** by vendor, like Niagara and TPS. A listing of another vendor inside the collection is
  dropped, never written as MetalCloak.
- **Pacing:** 5 s plus up to 1 s, at most 20 requests, stop after 3 failures in a row. A run is about
  3 requests.
- **Never deletes:** a listing that leaves the store keeps its old row.

## 3. Decisions

- **`maxInvalidRatio` is 10%, not the shared 2%.** One listing of 42 is priced 0.00 (2.4%), which would
  fail every night with `FWF_CANARY_FAILED`. The bad listing is skipped, the rest is written.
- **Floors `FWF_MIN_ITEMS` and `FWF_MIN_MATCHED` start provisional** (20 and 5). After the first real run,
  set them to about 80% of what it measured, in `config/deploy.yml`.
- **Cron slot `7 21 * * 1-6`:** after off-road.ca (20:23, up to 30 min), before the 22:00 SKU status
  report and MyTruckPoint (22:17). Born off (`CRON_SEED_FWF_ENABLED: "false"`).

## 4. The other two stores

Each has its own document, because neither is a plain Shopify brand collection. Both use the
page-store collector (`lib/competitors/pageStore`), which produces the same payload as the Shopify
collector and shares the snapshot check, the canaries, the ingest and the runner.

- **Big Country Customs:** [dd-028](./dd-028-bcc-competitor-scraper.md). Custom store; the search
  page of the brand has the sku and price on each card. Kits priced as a range are left out.
- **West Coast Off Roaders:** [dd-029](./dd-029-wco-competitor-scraper.md). Shopify without a
  MetalCloak collection; 14 of 108 products have a price, and the part number comes from the handle.

## 5. Rollout

1. Merge, deploy (cron stays off).
2. `seed-fwf --collect-only` on the server, read the snapshot.
3. Real run from the snapshot, check the rows in the Pricing Tool.
4. Set the floors from that run, turn the cron on.
