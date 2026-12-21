# DD-029: West Coast Off Roaders Competitor Scraper (MetalCloak)

## Document Information

| Attribute | Value |
|-----------|-------|
| Version | 0.1.0 |
| Status | Built, tested on the real pages and product JSON; not deployed; cron off |
| Created | 2026-12-21 |
| Last Updated | 2026-12-21 |
| Author | Ricardo Tassio, with Claude Code |
| Parent PRD | [competitor-price-tracking-prd.md](../prd/competitor-price-tracking-prd.md) |
| Siblings | [dd-027](./dd-027-fwf-competitor-scraper.md) (Four Wheel Freedom), [dd-028](./dd-028-bcc-competitor-scraper.md) (Big Country Customs) |

## Context

Request REQ-239 (Tess), same as DD-027. West Coast Off Roaders (WCO) becomes a permanent competitor
under the name `West Coast Off Roaders`. Runbook: [COMPETITOR-WCO.md](../COMPETITOR-WCO.md). The token
`wco` names everything of this store (`seed-wco`, `WCO_*`, the `wco` IngestRun feed, `wco_code`).

## 1. What the site offers (measured 2026-12-21)

All 108 products were read, 6 s apart, no 429 and no challenge.

| Topic | Measured |
|---|---|
| Store | Shopify, CAD, `https://westcoastoffroaders.com` |
| MetalCloak | no collection (`/collections/metalcloak` is 404), and `/collections/vendors/products.json?q=` comes back empty. The vendor page `/collections/vendors?q=MetalCloak` lists them: 3 pages (40, 40, 28), a fourth empty |
| Product JSON | `/products/<handle>.json` works; vendor text is `MetalCloak` on all 108 |
| Price | **only 14 of 108 have a price**; the other 94 are `0.00` (quote only) |
| Store SKU | an internal number (`2100000xxxxx`) on 88, empty on 14. It is never the MetalCloak part number |
| Part number | the end of the handle on 99 of 108 (`-7043`, `-a2825`, `-6200-al-bpc`); the 9 without one are all unpriced |
| Handles | percent-encoded (`...rate%E2%84%A2-coils-rear-7678`); requested as printed |

Cross-check: part 7043 is `$130.00` here and `$146.99` at Big Country Customs, so the handle rule
points at the same part.

## 2. How it works

Same page-store collector as DD-028, new reader (`lib/competitors/wco`).

- **Mapping:** the MTK row gets `wco_code: "metalcloak"`, the vendor term.
- **Requests:** the vendor pages until one is empty (4), then one JSON per product (108): about 112
  requests, 5 s apart, 10 to 12 minutes. Budget 150 requests and 25 minutes.
- **Part number:** from the end of the handle (`lib/competitors/wco/parse.js`), upper case.
- **Price stored:** the selling price. A product at `0.00` is **left out and counted** (not invalid).
  A priced product with no part number in its handle is invalid and listed in the log.
- **One variant only:** a product with several variants is left out and counted (none today).
- **Purity:** by vendor text. Foreign over 25% drops the brand.
- **A failed product** costs only its row, but it is never silent: the brand is marked `short`, `failedReads`
  is in the snapshot and the run logs it. The canary stops the run when more than 3% of the requests fail
  (only 14 products carry a price, so a failed read can drop a priced row). **A failed vendor page**, or a
  run over its request or time budget, drops the brand and fails the run (exit 1, nothing written).
- **A vendor with more pages than the cap** is reported as `page-cap`.
- **Never deletes.**

## 3. Decisions and honest limits

- The value is low today: 14 prices from 112 requests a day. It stays permanent as decided, cron off
  until Ricardo turns it on; if the store starts pricing its quote-only items the same run picks them up.
- Floors `WCO_MIN_ITEMS` (6) and `WCO_MIN_MATCHED` (3) are provisional.
- `maxInvalidRatio` 20%: a handle without a part number is the only invalid case.
- Cron slot `20 21 * * 1-6`, born off. It ends before the 22:00 SKU status report and MyTruckPoint.

## 4. Rollout

Same as DD-027. The first `--collect-only` takes 10 to 12 minutes: run it in `tmux` on the server.
