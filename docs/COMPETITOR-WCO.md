# West Coast Off Roaders competitor prices: runbook

Design and decisions: [dd-029-wco-competitor-scraper.md](./design/dd-029-wco-competitor-scraper.md).
It runs on the shared competitor code with the page-store collector (`lib/competitors/pageStore`).
The summary, the brand lines and the failure codes work as in [COMPETITOR-FWF.md](./COMPETITOR-FWF.md), with the `WCO_` prefix.

## What runs

`npm run seed-wco` reads the MetalCloak vendor pages of `westcoastoffroaders.com` (3 pages), then the
JSON of each product (108 on 2026-12-21), keeps the products of the mapped vendor (`wco_code`, the
vendor term) that have a price, takes the part number from the end of the handle, matches it to our
products of that brand, and writes `CompetitorProduct` rows for the competitor named
`West Coast Off Roaders`. Products priced 0.00 (94 of 108, quote only) are left out and counted. It
never deletes anything.

| Piece | Where |
|---|---|
| Config | `config/wco.js` (`WCO_*` env) |
| Store profile | `lib/competitors/wco/profile.js` |
| Reader | `lib/competitors/wco/read.js`, `parse.js` |
| Runner | `prisma/seeds/seed-individual/seed-wco.js` |
| Cron (opt-in) | `CRON_SEED_WCO_ENABLED`, `CRON_SEED_WCO_SCHEDULE` (default `20 21 * * 1-6`) |
| Snapshots | `prisma/seeds/logs/wco/` |
| Run record | `IngestRun` rows with `feed = 'wco'` |

A run is about 112 requests, 5 s apart: 10 to 12 minutes. Do not deploy while it runs. If the store
ever answers 429, raise `WCO_REQUEST_DELAY_MS` to 8000 and `WCO_JITTER_MS` to 2000 (and
`WCO_MAX_RUN_MINUTES` to 40); never change the User-Agent or the address.

## How to run

```bash
npm run seed-wco -- --collect-only                       # read the site only, no database
npm run seed-wco -- --dry-run --from-snapshot <snapshot> # match + summary, write nothing
npm run seed-wco -- --from-snapshot <snapshot>           # write what the snapshot holds
npm run seed-wco                                         # collect + write
```

In production, inside `tmux`: `set -a; source .env.production; set +a; kamal app exec --reuse "npm run -s seed-wco -- --collect-only"`.
It runs longer than 10 minutes: if `kamal app exec` cannot hold it, start it detached with `docker exec -d`, as in the TPS runbook.

## Reading the snapshot

`collection.skippedCount` is the products left out (priced 0.00 are the bulk); `brandStats[0].noPrice`
is the 0.00 count. A priced product with no part number in its handle is `invalid` (listed in the log
as `no-mpn`): if several appear, the store changed how it names handles and `parse.js` needs a look.

## Before the first real run, after it, turning it off

As in the Four Wheel Freedom runbook, with `WCO_MIN_ITEMS` and `WCO_MIN_MATCHED` (provisional 6 and 3;
set them to about 80% of the first run) and `CRON_SEED_WCO_ENABLED`. To stop: `"false"` and redeploy.
Existing rows stay.
