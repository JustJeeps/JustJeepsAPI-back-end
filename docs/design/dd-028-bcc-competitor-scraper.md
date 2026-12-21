# DD-028: Big Country Customs Competitor Scraper (MetalCloak)

## Document Information

| Attribute | Value |
|-----------|-------|
| Version | 0.1.0 |
| Status | Built, tested on the real pages; not deployed; cron off |
| Created | 2026-12-21 |
| Last Updated | 2026-12-21 |
| Author | Ricardo Tassio, with Claude Code |
| Parent PRD | [competitor-price-tracking-prd.md](../prd/competitor-price-tracking-prd.md) |
| Siblings | [dd-027](./dd-027-fwf-competitor-scraper.md) (Four Wheel Freedom), [dd-029](./dd-029-wco-competitor-scraper.md) (West Coast Off Roaders) |

## Context

Request REQ-239 (Tess), same as DD-027. Big Country Customs (BCC) becomes a permanent competitor:
its public MetalCloak prices go into `CompetitorProduct` under the competitor `Big Country Customs`,
collected on the production server every day. Runbook: [COMPETITOR-BCC.md](../COMPETITOR-BCC.md).
The token `bcc` names everything of this store (`seed-bcc`, `BCC_*`, the `bcc` IngestRun feed,
`bcc_code` in `vendors_prefix.js`).

## 1. What the site offers (measured 2026-12-21)

| Topic | Measured |
|---|---|
| Store | custom site (not Shopify), prices in CAD, `https://www.bigcountrycustoms.com`. The bare domain answers 404 on `/shop/search/`; use `www` |
| robots.txt | `Allow: /` |
| MetalCloak | `/shop/search/?q=metalcloak`: 39 results, 24 per page, second page `&page=2`. Each page is about 1.2 MB of HTML |
| Card | link, title, brand (the logo link says "by Metal Cloak"), `SKU <part number>`, one price text |
| Not on the card | stock, struck-through price. Neither is stored |
| SKU | the MetalCloak part number, sometimes with a stray `*` (`*A1255`, `A1645*`) |
| Price | 16 of 39 are a plain price. 23 are kits with options priced as a range (`$5142.99 to $8653.99`) |

## 2. How it works

A page-store collector (`lib/competitors/pageStore`, new, shared with DD-029) produces the same
payload as the Shopify collector, so the snapshot check, the canaries, the ingest, the report and
the runner are the shared ones. Only the reading of the store is new (`lib/competitors/bcc`).

- **Mapping:** the MTK row of `vendors_prefix.js` gets `bcc_code: "metalcloak"`, the search term.
- **Request budget:** the search pages only, 2 requests, 5 s apart. No product page is opened.
- **Part number:** the SKU without `*`, upper case, matched inside MetalCloak with the shared matcher.
- **Price stored:** the plain price. A kit priced as a range is **left out and counted**
  (`collection.skippedCount`, `skipped` in the snapshot), never written as one price. Decision by
  Ricardo, 2026-12-21. If Tess wants the "from" price of the kits, that is a later change here.
- **Purity:** by brand on the card. A card of another brand is dropped; over 25% foreign drops the brand.
- **A failed page** drops the whole brand: no partial price list is written.
- **Never deletes.**

## 3. Decisions

- Floors `BCC_MIN_ITEMS` (8) and `BCC_MIN_MATCHED` (3) are provisional: set them to about 80% of the first real run.
- `maxInvalidRatio` 25%: only about 16 listings have a single price, so two odd cards must not fail every night. A range is not an invalid listing.
- A run over its request or time budget fails (exit 1, nothing written): there is no partial run for this store.
- A search with more pages than the cap is reported as `page-cap`.
- Cron slot `12 21 * * 1-6`, born off.

## 4. Rollout

Same as DD-027: deploy, `seed-bcc --collect-only` on the server, real run from the snapshot, set the
floors, turn the cron on.
