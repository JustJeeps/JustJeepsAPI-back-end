# off-road.ca competitor prices: runbook

Design and decisions: [dd-024-offroad-competitor-scraper.md](./design/dd-024-offroad-competitor-scraper.md).
It runs on the shared Shopify competitor code, the same as Niagara Jeeps and MyTruckPoint
([COMPETITOR-MYTRUCKPOINT.md](./COMPETITOR-MYTRUCKPOINT.md) explains the summary and the brand lines, which are the same here).

## What runs

`npm run seed-offroad` reads the public Shopify collection JSON of off-road.ca for every brand mapped
in `vendors_prefix.js` (`offroad_code`), keeps the listings whose vendor is the collection's main
vendor, matches them to our products of that brand (raw SKU first, then without the brand's
`offroad_sku_prefixes`), and writes `CompetitorProduct` rows for the competitor named `Off-Road.ca`
(price and product link). It never deletes anything.

It also reads the store's 69 Jeep vehicle collections (`lib/competitors/offroad/jeepCollections.js`,
about 100 requests), where most brands without a collection of their own are listed. A product
there is kept only when its vendor text is in the reviewed table `lib/competitors/offroad/vendors.js`
(vendor -> our `jj_prefix` and the store's prefixes); any other vendor is counted as unassigned and
listed in the snapshot (`mixedStats[].unassignedVendors`). `OFFROAD_MIXED_COLLECTIONS=false` turns
the Jeep collections off.

| Piece | Where |
|---|---|
| Config | `config/offroad.js` (`OFFROAD_*` env) |
| Store profile | `lib/competitors/offroad/profile.js` |
| Runner | `prisma/seeds/seed-individual/seed-offroad.js` |
| Cron (opt-in) | `CRON_SEED_OFFROAD_ENABLED`, `CRON_SEED_OFFROAD_SCHEDULE` (default `23 20 * * 1-6`) |
| Snapshots | `prisma/seeds/logs/offroad/offroad-run-<id>[-dry-run][-sample]-<stamp>.json.gz`, `latest-snapshot.json.gz` |
| Review CSV | `prisma/seeds/logs/offroad/offroad-run-<id>-report-<stamp>.csv` |
| Run record | `IngestRun` rows with `feed = 'offroad'` |

**The store rate limits.** Run it from the production server only, never from a laptop: a burst
from one address is blocked for minutes. Requests go 8 s apart plus jitter.

## How to run

```bash
npm run seed-offroad -- --collect-only --brands=RC,ARB --max-pages=1   # read the site only, no database
npm run seed-offroad -- --dry-run                                      # collect + match + summary, write nothing
npm run seed-offroad -- --from-snapshot <dry run snapshot>             # write what the dry run collected, no second crawl
npm run seed-offroad                                                   # collect + write
```

In production: `set -a; source .env.production; set +a; kamal app exec --reuse "npm run seed-offroad -- --dry-run"`,
inside tmux. Avoid 19:32 to 20:15 (seed-all), 22:17 to 23:00 (MyTruckPoint) and 01:43 to 08:05.

## Before the first real run

Check, read-only, that no competitor row already has this name in another spelling: the runner
finds the competitor by name without case (`off-road.ca` would be reused), while the exports and
the front match `Off-Road.ca` exactly, so a differently spelled row would leave every export empty.
Also check that the Competitor id sequence is at or above `max(id)`.

## When it fails

Same codes as MyTruckPoint with the `OFFROAD_` prefix. The ones that matter most here:

| Code | Meaning | What to do |
|---|---|---|
| `OFFROAD_SOURCE_UNAVAILABLE` | 2 requests in a row failed, usually 429 after waiting `Retry-After` once | nothing was written; try another night. If it repeats, stop and tell Ricardo: never change the User-Agent or the address |
| `OFFROAD_CHALLENGED` | Cloudflare challenge page | nothing was written; same as above |
| `OFFROAD_NO_BRANDS` | no brand mapped yet (a run by hand before the mapping) | nothing was done; run the discovery first |

## Adding or fixing a brand

1. In production: `kamal app exec --reuse "node scripts/offroad-brand-discovery.js"` (read-only,
   cached, resumes; `--max-requests` caps one sitting, default 400; `--feed-pages` up to 100).
   Exit 0 done, 1 stopped (gate, 429, challenge, error: nothing written), 2 partial (budget: outputs
   written for what was read; rerun with a larger `--max-requests`, it resumes from the cache).
   Outputs under `/var/lib/justjeeps-api/prisma-seeds-logs/offroad/discovery/` on the host. Copy the
   whole folder, `cache/` included (the preview reads `cache/page1-*.json`):
   `scp -r <host>:/var/lib/justjeeps-api/prisma-seeds-logs/offroad/discovery ./offroad-discovery`.
2. On a laptop: `node scripts/offroad-match-preview.js --discovery <dir> --catalog <products.json>`
   with a read-only export of `sku, searchable_sku, status, jj_prefix`. Read `preview.csv`,
   `proposal-with-prefixes.txt` and `shared-bare-skus.csv`.
3. Add `offroad_code: "<handle>"` and `offroad_sku_prefixes: [...]` to the approved brands' rows in
   `vendors_prefix.js`. The file is kept by a colleague: add lines only and show the diff.
4. `npm test` (the mapping test and the golden of the Niagara and MyTruckPoint brand lists), then a
   sample run in production: `npm run seed-offroad -- --dry-run --brands=<jj_prefix> --max-pages=1`.

## Adding vendors from the Jeep collections

1. In production, a discovery collect (reads the site, never opens the database):
   `kamal app exec --reuse "sh -c 'OFFROAD_MIXED_COLLECTIONS=true OFFROAD_VENDOR_DISCOVERY=true npm run -s seed-offroad -- --collect-only'"`.
   Discovery also keeps vendors named exactly like one of our brands; it is refused without
   `--collect-only`. Copy the `offroad-collect-*.json.gz` it names.
2. On a laptop: `node scripts/offroad-vendor-proposal.js --snapshot <file> --catalog <products.json> --out <dir>`.
   Read `vendor-proposal.csv` (add: 3 matches or more; review; leave out), `vendors-proposal.txt`
   (table lines) and `unassigned-vendors.csv` (vendors no rule gave to us, such as names spelled
   differently from ours).
3. Paste the approved lines into `vendors.js`, `npm test`, then a sandbox run from the same snapshot
   before the deploy.

## Turning it off

Set `CRON_SEED_OFFROAD_ENABLED: "false"` in `config/deploy.yml` and redeploy. Existing rows stay.
