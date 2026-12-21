# Big Country Customs competitor prices: runbook

Design and decisions: [dd-028-bcc-competitor-scraper.md](./design/dd-028-bcc-competitor-scraper.md).
It runs on the shared competitor code with the page-store collector (`lib/competitors/pageStore`).
The summary, the brand lines and the failure codes work as in [COMPETITOR-FWF.md](./COMPETITOR-FWF.md), with the `BCC_` prefix.

## What runs

`npm run seed-bcc` reads the MetalCloak search of `www.bigcountrycustoms.com` (2 pages), keeps the
listings of the mapped brand (`bcc_code`, the search term) that have a plain price, matches them to our
products of that brand by part number, and writes `CompetitorProduct` rows for the competitor named
`Big Country Customs` (price and product link). Kits priced as a range are left out and counted. It
never deletes anything.

| Piece | Where |
|---|---|
| Config | `config/bcc.js` (`BCC_*` env) |
| Store profile | `lib/competitors/bcc/profile.js` |
| Reader | `lib/competitors/bcc/read.js`, `parse.js` |
| Runner | `prisma/seeds/seed-individual/seed-bcc.js` |
| Cron (opt-in) | `CRON_SEED_BCC_ENABLED`, `CRON_SEED_BCC_SCHEDULE` (default `12 21 * * 1-6`) |
| Snapshots | `prisma/seeds/logs/bcc/` |
| Run record | `IngestRun` rows with `feed = 'bcc'` |

## How to run

```bash
npm run seed-bcc -- --collect-only                       # read the site only, no database
npm run seed-bcc -- --dry-run --from-snapshot <snapshot> # match + summary, write nothing
npm run seed-bcc -- --from-snapshot <snapshot>           # write what the snapshot holds
npm run seed-bcc                                         # collect + write
```

In production: `set -a; source .env.production; set +a; kamal app exec --reuse "npm run -s seed-bcc -- --collect-only"`.
Use the host with `www`: the bare domain answers 404 on the search.

## Reading the snapshot

`collection.skippedCount` is the number of kits left out for a price range, and `skipped` lists them
with the range text. If it jumps, the store changed how it prices (compare with the page by eye).
`brandStats[0].foreign` counts cards of another brand.

## Before the first real run, after it, turning it off

As in the Four Wheel Freedom runbook: check the competitor name and id sequence read-only, set
`BCC_MIN_ITEMS` and `BCC_MIN_MATCHED` to about 80% of the first run, then `CRON_SEED_BCC_ENABLED: "true"`.
To stop: set it to `"false"` and redeploy. Existing rows stay.
