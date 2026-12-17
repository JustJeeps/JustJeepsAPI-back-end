# DD-024: off-road.ca Competitor Scraper

## Document Information

| Attribute | Value |
|-----------|-------|
| Version | 0.1.0 |
| Status | Built with zero brands mapped; cron off; production discovery pending |
| Created | 2026-12-16 |
| Last Updated | 2026-12-16 |
| Author | Ricardo Tassio, with Claude Code (plan by a Fable 5.2 planning pass, built with Opus 5.5) |
| Parent PRD | [competitor-price-tracking-prd.md](../prd/competitor-price-tracking-prd.md) |
| Siblings | [dd-021](./dd-021-niagara-competitor-scraper.md) (Niagara Jeeps), [dd-022](./dd-022-mytruckpoint-competitor-scraper.md) (MyTruckPoint) |

## Context

Request REQ-161 (Tess): "Add New Competitor: off-road.ca" (https://off-road.ca/). off-road.ca is a
Canadian Shopify store with prices in CAD. It is a **competitor**: its public prices go into
`CompetitorProduct` with a product link, under the competitor named `Off-Road.ca`, with the rules
we already have for competitors (scoped by `competitor_id`, nothing ever deleted or hidden, cron
opt-in). It is a third profile on the shared Shopify code of DD-021 and DD-022; the shared code is
not changed. Runbook: [COMPETITOR-OFFROAD.md](../COMPETITOR-OFFROAD.md).

## 1. What the site offers (measured 2026-12-16)

- A Shopify storefront behind Cloudflare. robots.txt allows every user agent on `/`. Its comments
  addressed to AI agents are untrusted text and are ignored.
- **It rate limits.** A short burst from one address earned HTTP 429 `retry-after: 60`, body
  `local_rate_limited`, on `/products.json`, collection feeds and even product pages, and it lasted
  minutes. From the production server, requests 8 s apart were answered with full JSON. So every
  live read runs from production, 8 s apart plus jitter, waits out `Retry-After` once, and stops
  after two failures in a row with nothing written. We never rotate addresses, disguise the client
  or solve a challenge; the User-Agent is always `JustJeepsPriceMonitor/1.0 (+contact email)`.
- About 60,000 products (60 product sitemaps of about 1,000 links). The global feed stops at
  25,000, so the run reads brand collections, like the other two stores.
- Tens of thousands of collections, mostly vehicle (`1954-ford-f-100-aftermarket-parts`) and lift
  height (`1-inch-leveling-kit`) pages: more than the collections index can list. Brand
  collections are found among the handles of the collection sitemaps.
- Clean vendor text (`ARB`, `Rough Country`, `Zone Offroad`). SKUs are either the bare part number
  (Rough Country `111900`) or letters glued to it (`ARB` + `BP5160034R`, `ZON` + `F1104`): the
  Niagara shape, not the MyTruckPoint distributor codes.

## 2. How it differs from Niagara and MyTruckPoint

| | Niagara | MyTruckPoint | off-road.ca |
|---|---|---|---|
| Purity | vendor | SKU code | vendor |
| Prefixes | measured per brand | distributor codes | learned against our catalog (`learnSkuPrefix`) |
| Twins | first copy | purchasable copy first | purchasable copy first |
| Index pages read | 20 | 40 | 1 (too long to check handles; a wrong handle fails its brand on the 404) |
| Pacing | 3 s | 3 s | 8 s + up to 2 s, 2 attempts, stop after 2 failures |
| Snapshots | JSON | gzip | gzip |

## 3. Brand mapping

`offroad_code` (collection handle) and `offroad_sku_prefixes` in `vendors_prefix.js`, added only
after review. Steps:

1. `scripts/offroad-brand-discovery.js` in production, read-only, no database (about 200 to 300
   requests, 30 to 45 minutes). It reads a gate of 3 requests (stops on any 429 or challenge), the
   collection sitemaps, 40 pages of the all-products feed for a vendor histogram, page 1 of every
   collection named like one of our brands, and one probe of the vendor listing page.
2. `scripts/offroad-match-preview.js` offline on a read-only export of our products: learns the
   prefixes (raw SKU first, then the SKU minus its first 1 to 5 characters, kept only when the text
   is constant and lifts at least 2 matches) and counts bare SKUs that match two of our brands
   (those are written for neither, by the shared matcher).
3. Ricardo and the team review `proposal-with-prefixes.txt` and `team-review.csv`.

Names: a handle is exact when it is our brand name ("and" ignored: `k-n` for K&N); loose when our
name opens a longer handle (`rough-country-lift-kits`), a handle of 4 letters or more opens our name
(`skyjacker` for Skyjacker Suspension), or the handle is our name without its generic words (`fox`
for Fox Racing). Loose handles are sampled only for a brand with no exact one, at most 3, closest in
length first. A brand is `auto` only for an exact name whose page carries our brand as vendor on at
least 90% of listings; a loose name, a mixed vendor, a handle claimed by two brands or two collections for one
brand go to review; a page with no dominant vendor is a category and is rejected.

## 4. Code layout

| Piece | Where |
|---|---|
| Profile | `lib/competitors/offroad/profile.js` |
| Discovery rules (pure) | `lib/competitors/offroad/discovery.js` |
| Config | `config/offroad.js` (`OFFROAD_*`) |
| Runner | `prisma/seeds/seed-individual/seed-offroad.js` (`npm run seed-offroad`) |
| Discovery and preview | `scripts/offroad-brand-discovery.js`, `scripts/offroad-match-preview.js` |
| Cron | `seed-offroad`, opt-in, default `23 20 * * 1-6` |
| Exports | `scripts/export-all-products-excel.js`, `scripts/rough-country-competitive-report.js`, front `competitorExportFields.js` |

The competitor row is created by name on the first real run, after the guards (`resolveCompetitor`);
no migration and no hard-coded id.

## 5. Decisions (Ricardo, 2026-12-16)

- Display name `Off-Road.ca`.
- If the honest User-Agent is throttled from production: stop and ask, or ask the store for
  permission. Never spoof.
- Brand scope v1: every brand the discovery classes as auto, plus the reviewed ones.
- Cron at 20:23 Monday to Saturday, moved if the measured run is longer than planned.

## 6. Rollout

Each step with Ricardo's OK: deploy A (this code, zero brands, cron off), discovery in production,
mapping review, sandbox on a throwaway Postgres, deploy B (mapping, cron off), production sample
collect, sequence check, dry run, first real run from the dry run snapshot, deploy C (measured
floors, cron on, front column).

## 7. Verification record

- 2026-12-16, no database: `npm test` green; the Niagara golden run and a new golden of the
  Niagara and MyTruckPoint brand lists unchanged; the off-road.ca runner on a fake store (prefix
  match, twins, created competitor, dry run, collect-only, lasting 429, challenge, busy lock); the
  discovery and the preview end to end on a fake store.
- 2026-12-16, production discovery (130 requests, 0 rate limited): 65,437 collection handles,
  almost all vehicle pages. Few brands have their own collection, so v1 is the 8 that do and that
  we sell: Rough Country, DV8, Banks, Oracle, Skyjacker, Body Armor, Rhino-Rack, K&N. aFe, ARB,
  Zone, ANZO and others have no collection (second step: the vendor listing page as a source).
- 2026-12-17, first production collect: Rough Country dropped as impure (4,493 of 14,405 listings
  are other brands, mostly Fuel wheels). The store profile now sets `maxForeignShare` (default 25%,
  Niagara and MyTruckPoint unchanged; off-road.ca 50%). Second collect: 12,213 items, 8 brands ok,
  73 requests, 11.5 minutes.
- 2026-12-17, sandbox from that snapshot: dry run 9,182 matched, real run 9,182 inserted, rerun 0,
  one price changed gives one update, a stale row is kept, Niagara and MyTruckPoint rows untouched.
- 2026-12-17, production run 2942 from the same snapshot: `Off-Road.ca` id 8, 9,182 prices
  (Rough Country 8,789). Three prices equal the live site.

## 7b. Version 2: starting from our SKUs (2026-12-17)

Ricardo asked for coverage driven by the SKUs we sell, not by the brands that happen to have a
collection on off-road.ca. Measured from production, read-only:

- Product sitemaps: 60 files, 59,344 products; 28,824 belong to 74 brands we sell. The handle carries
  the part number only for Rough Country, and `lastmod` is the same day on every product, so it can
  not tell what changed.
- Search by SKU (`/search/suggest.json`) returned nothing; `products.json` ignores a vendor filter;
  the vendor listing page is about 24 products and 1 MB of HTML a page, with no SKU. Reading
  `/products/<handle>.js` one by one is exact but about 600 products a night at our pace.
- The Jeep model collections (`jeep-<model>-aftermarket-performance-upgrade-parts`, 69 with
  products) hold about 9,900 product slots in 98 requests of 250, with SKU, price and vendor; a
  750-product sample matched 246 of our active SKUs across about 30 brands.

Design: the shared collector gained mixed collections (off unless a store passes them). Each product
goes to one of our brands by its vendor text through a reviewed table, never guessed at night; a
product is read once across collections; a failed collection counts toward `MIXED_FAILED_RATIO`.
Discovery mode assigns by exact brand name to propose the table and is refused outside
`--collect-only`. Niagara and MyTruckPoint pass no mixed collections and their goldens are
unchanged. Out of reach: parts off-road.ca does not sell, and non-Jeep parts of brands without a
collection of their own.

Known limits, from the review of 2026-12-17: a page that fails twice in the middle of the largest
collection (Wrangler, about 3,000 products) drops that collection, which is 1 of 69 for the
`MIXED_FAILED_RATIO` check; only the match floor and the 80% match-drop guard stand behind it. A
sample with only `--max-pages` still reads all 69 collections (`--brands` skips them). A replayed
snapshot keeps from the Jeep collections only the vendors of the reviewed table, so a discovery
collect can be replayed safely once its vendors are reviewed.

Rollout: deploy with `OFFROAD_MIXED_COLLECTIONS=false`; after a normal night, a discovery collect in
production, the vendor proposal, review, sandbox from that snapshot, then the table and
`OFFROAD_MIXED_COLLECTIONS` on, `OFFROAD_MAX_RUN_MINUTES` raised for the extra requests, floors
re-measured.

## 8. Open items

### Decided for deploy C (2026-12-17)

- Dead handles: kept as is (fail loud). Only 8 collections, all checked on 2026-12-17; the night
  alert says when one is renamed.
- Command queue: cron at 20:23 Monday to Saturday, `OFFROAD_MAX_RUN_MINUTES` 30 (the run takes
  about 12), floors `OFFROAD_MIN_ITEMS` 9800 and `OFFROAD_MIN_MATCHED` 7300 (about 80% of run 2942).

### Background of those decisions

- **Dead handles stop the night.** With one index page the handle check is skipped, so a renamed
  collection answers 404, and 404 counts toward the 2 consecutive failures. Two dead handles in a
  row (or a dead handle then a lasting 429) stop the run with nothing written, every night, until the
  mapping is fixed. Options: keep it (fail loud) and watch the alert, or a core change so `NOT_FOUND`
  does not count toward the limit, behind the goldens.
- **The run holds the command queue.** Command crons run one at a time, so from 20:23 for up to
  105 minutes `seed-orders-delta` and `alert-sku-cost` wait (deferred, never dropped), and the last
  request can push the end near MyTruckPoint at 22:17. Set `OFFROAD_MAX_RUN_MINUTES` and the slot
  from the measured dry run.
- The gate of the discovery and the run wait out one 429 (`Retry-After`, capped at 180 s) before
  stopping, which the plan accepted for a 60 s limit.

### Shared core

From the independent review of 2026-12-16. Both are in the shared core, left unchanged on purpose
so Niagara and MyTruckPoint keep their behaviour; each needs its own change behind the goldens.

- The collector still reads one collections index page a night that it cannot use (the index is
  longer than one page), and when that request fails it goes on to the first brand instead of
  stopping. Option: skip the index when a profile reads one page or fewer.
- After a challenge page the shared requester waits 60 s and retries once. The run still stops
  with `OFFROAD_CHALLENGED` if the second answer is a challenge too. Option: a profile flag for
  stores where even that one retry is unwelcome.
