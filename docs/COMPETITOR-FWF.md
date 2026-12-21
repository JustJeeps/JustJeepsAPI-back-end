# Four Wheel Freedom competitor prices: runbook

Design and decisions: [dd-027-fwf-competitor-scraper.md](./design/dd-027-fwf-competitor-scraper.md).
It runs on the shared Shopify competitor code, the same as Niagara Jeeps, MyTruckPoint, off-road.ca and
Truck Part Superstore ([COMPETITOR-TPS.md](./COMPETITOR-TPS.md) explains the summary and the brand lines, which are the same here).

## What runs

`npm run seed-fwf` reads the public Shopify collection JSON of fourwheelfreedom.com for every brand
mapped in `vendors_prefix.js` (`fwf_code`; today only MetalCloak, `metalcloak`), keeps the listings whose
vendor is the collection's main vendor, matches them to our products of that brand by part number, and
writes `CompetitorProduct` rows for the competitor named `Four Wheel Freedom` (selling price and product
link). It never deletes anything.

| Piece | Where |
|---|---|
| Config | `config/fwf.js` (`FWF_*` env) |
| Store profile | `lib/competitors/fwf/profile.js` |
| Runner | `prisma/seeds/seed-individual/seed-fwf.js` |
| Cron (opt-in) | `CRON_SEED_FWF_ENABLED`, `CRON_SEED_FWF_SCHEDULE` (default `7 21 * * 1-6`) |
| Snapshots | `prisma/seeds/logs/fwf/` |
| Run record | `IngestRun` rows with `feed = 'fwf'` |

A run is about 3 requests, 5 s apart. If the store ever answers 429, raise `FWF_REQUEST_DELAY_MS` to 8000
and `FWF_JITTER_MS` to 2000; never change the User-Agent or the address.

## How to run

```bash
npm run seed-fwf -- --collect-only                       # read the site only, no database
npm run seed-fwf -- --dry-run --from-snapshot <snapshot> # match + summary, write nothing
npm run seed-fwf -- --from-snapshot <snapshot>           # write what the snapshot holds
npm run seed-fwf                                         # collect + write
```

In production: `set -a; source .env.production; set +a; kamal app exec --reuse "npm run -s seed-fwf -- --collect-only"`.
Avoid 19:32 to 20:40 (seed-all, off-road.ca) and 22:00 to 23:00, and do not deploy while it runs.

## Before the first real run

Check, read-only, that no competitor row already has this name in another spelling and that the
Competitor id sequence is at or above `max(id)`. The first real run creates the row.

## When it fails

| Code | Meaning | What to do |
|---|---|---|
| `FWF_SOURCE_UNAVAILABLE` | 3 requests in a row failed, usually 429 | nothing was written; try another night with slower pacing; if it repeats, tell Ricardo |
| `FWF_CANARY_FAILED` | too few items, too few matches, or too many invalid listings | nothing was written; read the message, compare with the last run, then adjust the floors or investigate the site |
| `FWF_CHALLENGED` | a challenge page instead of JSON | nothing was written; do not bypass it; tell Ricardo |
| `FWF_NO_BRANDS` | no brand mapped (`fwf_code`) | nothing was done; check `vendors_prefix.js` |

## After the first real run

Set `FWF_MIN_ITEMS` and `FWF_MIN_MATCHED` in `config/deploy.yml` to about 80% of what the run measured,
then set `CRON_SEED_FWF_ENABLED: "true"` and deploy.

## Turning it off

Set `CRON_SEED_FWF_ENABLED: "false"` in `config/deploy.yml` and redeploy. Existing rows stay.
