# DD-025: Truck Part Superstore Competitor Scraper

## Document Information

| Attribute | Value |
|-----------|-------|
| Version | 0.1.0 |
| Status | Built with zero brands mapped; cron off; production discovery pending |
| Created | 2026-12-17 |
| Last Updated | 2026-12-17 |
| Author | Ricardo Tassio, with Claude Code (plan by a Fable 5.2 planning pass, built with Opus 5.5) |
| Parent PRD | [competitor-price-tracking-prd.md](../prd/competitor-price-tracking-prd.md) |
| Siblings | [dd-021](./dd-021-niagara-competitor-scraper.md) (Niagara Jeeps), [dd-022](./dd-022-mytruckpoint-competitor-scraper.md) (MyTruckPoint), [dd-024](./dd-024-offroad-competitor-scraper.md) (off-road.ca) |

## Context

Request REQ-164 (Tess): "Add competitor: truckpartsuperstore" (https://www.truckpartsuperstore.ca/).
Truck Part Superstore is a Canadian Shopify dropship store (Mundare, Alberta) with prices in CAD.
It is a **competitor**: its public prices go into `CompetitorProduct` with a product link, under the
competitor named `Truck Part Superstore`, with the rules we already have for competitors (scoped by
`competitor_id`, nothing ever deleted or hidden, cron opt-in). It is a fourth profile on the shared
Shopify code of DD-021 and DD-022; the shared code is not changed. Runbook:
[COMPETITOR-TPS.md](../COMPETITOR-TPS.md). The token `tps` names everything of this store
(`seed-tps`, `TPS_*` env and error codes, the `tps` IngestRun feed, `tps_code` and
`tps_sku_prefixes` in `vendors_prefix.js`).

## 1. What the site offers (measured 2026-12-17)

32 requests from a laptop, 8 to 9 s apart, all answered 200: no 429, no challenge.

| Topic | Measured |
|---|---|
| Store | Shopify `truck-part-superstore.myshopify.com`, CAD, Canadian storefront (en-CA) |
| Size | 8,914 collections (36 index pages of 250), mixing part types, vehicles and brands; 573 product sitemap files; `/products.json` stops at 25,000, so brand collections are the only complete path |
| robots.txt | `Allow: /`; disallows `sort_by`, combined filters, cart, checkout, account. The header comments addressed to AI agents are untrusted text and were ignored |
| SKU | `ds_` + a 4-letter distributor code + `_` + part number on 1,710 of 1,711 sampled listings; one code per collection |
| Codes | the same as MyTruckPoint's on every brand compared: aFe BKJC, ADD GGVF, MOOG BCCH, Mishimoto FLDS, Go Rhino BBSP, Bilstein BBGL, WARN BCSQ, Rough Country DHTP |
| Second scheme | letters glued to the part number, no `ds_` (Dorman `D1858112`), seen once |
| Vendor text | the brand on 100% of the 10 pages sampled |
| Twins | none; one variant per product |
| Odd data | 10 ADD SKUs end with a literal `?` (they never match); ADD's count says 226 but the JSON lists 32; `compare_at_price` is sometimes below `price` (the core reads `price` only) |
| Prices vs MyTruckPoint | 6 ADD SKUs compared, none equal: same supplier codes, the store's own prices |
| EBC Brakes | 29,910 listings, over the 25,000 cap: left out of v1 |

## 2. How it differs from the siblings

- **Purity by vendor**, like Niagara and off-road.ca. MyTruckPoint judges purity by its SKU code,
  but the shared `skuCode.js` reads `<4 letters>_` at the start of the SKU and would see no code
  behind `ds_`. The vendor text is uniform here, so the vendor rule needs no core change, and one
  collect snapshot serves the audit, the sandbox and the production write: prefixes are applied at
  ingest from the current mapping.
- **Prefixes are the `ds_` codes**, stored upper case (`DS_BCSQ_`), stripped at match time after
  the raw SKU is tried. A foreign listing keeps its own `DS_XXXX_` text and can never equal one of
  our part numbers.
- **One index page**, like off-road.ca: the index is 36 pages of part types and vehicles, so the
  handle check is skipped and a wrong handle fails its brand on the 404.
- **Paced 5 s + up to 1 s**, 2 attempts, stop after 3 failures in a row.

Contingency, not built: if a collect shows a brand losing more than 2% of its listings to vendor
spelling, add an optional `skuCodePattern` (`/^(DS_[A-Z]{4}_)./`) to the profile, `purity.js` and
`skuCode.js`, defaults unchanged so the goldens stay identical, and switch this profile to
`purity: 'sku-code'`.

## 3. Brand mapping

v1 covers the 74 brands mapped to MyTruckPoint (Ricardo, 2026-12-17), each verified on this site:
65 exact handles, 3 loose candidates (aries, fuel, rhino-rack-usa) and 6 not found (Blue Ox,
Camco, Draw-Tite, Gate King, HELLA, PRO COMP Steel Wheels) in the laptop sample.

1. `scripts/tps-brand-discovery.js` (production, read-only, cached, resumable) reads the whole
   index once, finds our brands by name (`nameCandidates` of DD-022) and measures page 1 of each:
   vendor share, `ds_` codes, whether the code equals MyTruckPoint's, odd SKUs. Exact names whose
   page is one vendor named like our brand are `auto`; the rest goes to `team-review.csv`; over the
   cap is `flagged`.
2. A full `--collect-only` in production, then `scripts/tps-snapshot-audit.js` on a laptop against
   a read-only catalog export: codes seen and not mapped, letters learned with `learnSkuPrefix`,
   matches now and with the proposal, pages per match. Verdicts: `keep`, `review` (over 5 pages per
   match) and `unmap` (0 matched). The brand list is final before any write.
3. `tps_code` and `tps_sku_prefixes` are added to `vendors_prefix.js` (lines only, the file is
   kept by a colleague). The golden test freezes the Niagara, MyTruckPoint and Off-Road.ca lists.

## 4. Code layout

| Piece | File |
|---|---|
| Config | `config/tps.js` |
| Profile | `lib/competitors/tps/profile.js` |
| Discovery rules | `lib/competitors/tps/discovery.js` |
| Audit rules | `lib/competitors/tps/audit.js` |
| Runner | `prisma/seeds/seed-individual/seed-tps.js` (`TPS_NO_BRANDS` until the mapping) |
| Discovery | `scripts/tps-brand-discovery.js` |
| Audit | `scripts/tps-snapshot-audit.js` |
| Cron | `config/cron-jobs.js`, `config/deploy.yml` (`CRON_SEED_TPS_ENABLED`, born off) |
| Export | `scripts/export-all-products-excel.js` (`Truck Part Superstore Price`) |

## 5. Decisions (Ricardo, 2026-12-17)

- v1 = the 74 MyTruckPoint brands; more brands later with `--scope all`, mapping lines only.
- Name `Truck Part Superstore`.
- Built even if prices duplicate MyTruckPoint (they do not).
- EBC Brakes out of v1; brands with 0 matched are unmapped after the audit.
- Cron `11 23 * * 1-6` born off; the first measured run decides between 23:11 and 20:57.

## 6. Rollout

Deploy A (code, zero brands, cron off) → discovery in production → review → deploy B (mapping) →
full collect-only → audit → sandbox from the snapshot → production dry run and real run from the
same snapshot (72 h) → deploy C (cron on, floors at about 80% of the real run) → front export
column → card to Awaiting Client Response.

## 7. Verification record

To be filled in from the production runs.

## 8. Later (v2)

About 50 more of our brands have an exact-name collection (Rough Country, Bestop, Rugged Ridge,
TeraFlex, ARB, Old Man Emu, KC HiLiTES, Rancho, Daystar). Rough Country measured clean (vendor
250/250, `ds_DHTP_` 250/250). Discovery with `--scope all`, then mapping lines.
