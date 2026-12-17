# Truck Part Superstore competitor prices: runbook

Design and decisions: [dd-025-tps-competitor-scraper.md](./design/dd-025-tps-competitor-scraper.md).
It runs on the shared Shopify competitor code, the same as Niagara Jeeps, MyTruckPoint and off-road.ca
([COMPETITOR-MYTRUCKPOINT.md](./COMPETITOR-MYTRUCKPOINT.md) explains the summary and the brand lines, which are the same here).

## What runs

`npm run seed-tps` reads the public Shopify collection JSON of truckpartsuperstore.ca for every brand
mapped in `vendors_prefix.js` (`tps_code`), keeps the listings whose vendor is the collection's main
vendor, matches them to our products of that brand (raw SKU first, then without the brand's
`tps_sku_prefixes`, such as `DS_BCSQ_` for WARN), and writes `CompetitorProduct` rows for the
competitor named `Truck Part Superstore` (price and product link). It never deletes anything.

| Piece | Where |
|---|---|
| Config | `config/tps.js` (`TPS_*` env) |
| Store profile | `lib/competitors/tps/profile.js` |
| Runner | `prisma/seeds/seed-individual/seed-tps.js` |
| Cron (opt-in) | `CRON_SEED_TPS_ENABLED`, `CRON_SEED_TPS_SCHEDULE` (default `11 23 * * 1-6`) |
| Snapshots | `prisma/seeds/logs/tps/tps-run-<id>[-dry-run][-sample]-<stamp>.json.gz`, `tps-collect-<stamp>.json.gz` |
| Review CSV | `prisma/seeds/logs/tps/tps-run-<id>-report-<stamp>.csv` |
| Run record | `IngestRun` rows with `feed = 'tps'` |

Run large reads from the production server only. Requests go 5 s apart plus jitter. If the store
ever answers 429, raise `TPS_REQUEST_DELAY_MS` to 8000 and `TPS_JITTER_MS` to 2000; never change the
User-Agent or the address.

## How to run

```bash
npm run seed-tps -- --collect-only --brands=WAR,BIL --max-pages=1   # read the site only, no database
npm run seed-tps -- --collect-only                                  # full collect, snapshot only
npm run seed-tps -- --dry-run --from-snapshot <snapshot>            # match + summary, write nothing
npm run seed-tps -- --from-snapshot <snapshot>                      # write what the snapshot holds, no second crawl
npm run seed-tps                                                    # collect + write
```

In production: `set -a; source .env.production; set +a; kamal app exec --reuse "npm run -s seed-tps -- --dry-run"`,
inside tmux. A full collect runs longer than `kamal app exec` holds: start it detached with
`docker exec -d <web container> sh -c 'mkdir -p /app/prisma/seeds/logs/tps && npm run -s seed-tps -- --collect-only > /app/prisma/seeds/logs/tps/collect-only.log 2>&1'`.
Avoid 19:32 to 20:40 (seed-all, off-road.ca), 22:17 to 23:00 (MyTruckPoint) and 01:30 to 08:05,
and do not deploy while it runs.

## Before the first real run

Check, read-only, that no competitor row already has this name in another spelling (the runner
finds it without case, the exports match `Truck Part Superstore` exactly) and that the Competitor
id sequence is at or above `max(id)`.

## When it fails

Same codes as MyTruckPoint with the `TPS_` prefix. The ones that matter most here:

| Code | Meaning | What to do |
|---|---|---|
| `TPS_SOURCE_UNAVAILABLE` | 3 requests in a row failed, usually 429 after waiting `Retry-After` once | nothing was written; try another night with the slower pacing. If it repeats, stop and tell Ricardo |
| `TPS_CHALLENGED` | Cloudflare challenge page | nothing was written; same as above |
| `TPS_NO_BRANDS` | no brand mapped yet (a run by hand before the mapping) | nothing was done; run the discovery first |

## Adding or fixing a brand

1. In production: `kamal app exec --reuse "node scripts/tps-brand-discovery.js --max-requests 80"`
   (read-only, cached, resumes; `--scope v1` (default) covers the brands mapped to MyTruckPoint,
   `--scope all` every brand of ours). Exit 0 done, 1 stopped (429, challenge, error: nothing
   written), 2 partial (budget: rerun, it resumes from the cache). Outputs under
   `/var/lib/justjeeps-api/prisma-seeds-logs/tps/discovery/` on the host; copy the folder with
   `scp -r`. Read `proposal.txt` and `team-review.csv`. A partial run marks `proposal.txt` with
   `# PARTIAL` on its first line: rerun until it finishes before pasting anything. The cache keeps
   every answer; remove the `discovery` folder for a fresh read.
2. Add `tps_code: "<handle>"` and `tps_sku_prefixes: ["DS_XXXX_"]` to the approved brands' rows in
   `vendors_prefix.js`. The file is kept by a colleague: add lines only and show the diff. Deploy.
3. A full `--collect-only` in production, copy the `tps-collect-*.json.gz`, then on a laptop:
   `node scripts/tps-snapshot-audit.js --snapshot <file> --catalog <products.json> --out <dir>`
   with a read-only export of `sku, searchable_sku, status, jj_prefix`. Read `audit.csv`,
   `proposal-with-prefixes.txt` and `unmapped-prefixes.csv`; fix the mapping before any write.
   Verdicts: `keep`, `review` (over 5 pages per match), `unmap` (read to the end, 0 matched) and
   `not-collected` (the collect did not finish the brand: look before deciding).
4. `npm test` (the mapping test and the golden of the other stores' brand lists).

## Turning it off

Set `CRON_SEED_TPS_ENABLED: "false"` in `config/deploy.yml` and redeploy. Existing rows stay.
