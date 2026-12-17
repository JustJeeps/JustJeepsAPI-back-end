# DD-026: Action Trucks competitor prices (REQ-163), blocked

Status: **blocked** since 2026-12-17. The store answers our client with a bot challenge on every path. Nothing is built until Action Trucks opens an allowed path (section 3).

## 1. Request

REQ-163 "Add competitor: actiontrucks" (requester Tess, assignee Ricardo). Goal: retail prices from https://www.actiontrucks.com/ in CompetitorProduct for the SKUs we sell, like Niagara Jeeps (6), MyTruckPoint (7), Off-Road.ca (8) and Truck Part Superstore (9).

## 2. Measurement

On 2026-12-17 at about 14:25 ET we made 2 requests, 6 s apart, with User-Agent `JustJeepsPriceMonitor/1.0` and no other client changes.

| # | URL | Status | Content type | Body |
|---|---|---|---|---|
| 1 | `/robots.txt` | 200 | `text/html` | 3,038 bytes, `<title>Client Challenge</title>` |
| 2 | `/` | 200 | `text/html` | the same challenge page, byte for byte |

What the challenge is:

- A Fastly JavaScript client challenge. The page loads `/_fs-ch-<id>/script.js`.
- It sets a `_fs_ch_st_*` cookie (Max-Age 10) and a `Fastly-Session` cookie.
- Its noscript text says JavaScript is disabled.
- It was served from the Toronto edge (`x-served-by: cache-yyz`, `via: 1.1 varnish`).
- Even `robots.txt` is challenged, so the store's crawl rules cannot be read.

What could not be measured because of the block:

- the platform (a Fastly edge suggests it is not a standard Shopify store, but that is an inference);
- currency and country;
- how SKUs and prices are exposed;
- brand coverage and counts;
- whether its prices differ from MyTruckPoint and Truck Part Superstore.

Passing the challenge takes a headless browser, a browser User-Agent or a replayed challenge cookie. We do none of these: they work around a protection the store chose to put up. We stopped after the 2 requests.

The shared Shopify core already handles a challenge as fatal and writes nothing. `lib/competitors/shopify/challenge.js` classifies HTML on a JSON endpoint as `challenge`, and the requester then stops with `<PREFIX>_CHALLENGED`. Its `CHALLENGE_MARKERS` list only Cloudflare strings. The Fastly markers (`_fs-ch-`, `Client Challenge`) are added only if a later design reads HTML from this store.

## 3. Ways forward

| Path | What it takes | What happens next |
|---|---|---|
| Allowlist | Action Trucks lets `JustJeepsPriceMonitor/1.0` and our server address through | Measure again (at most 40 requests, 8 s apart), then build |
| Price file or API | They share SKU, brand, price and link | An ingest like the JRP feed, with no crawl |
| Decline | No answer within 30 days, or a no | The card is closed as not feasible, with this record |

Tess owns the contact with Action Trucks. Any crawl needs their written consent first.

## 4. Design if a path opens

The naming and the rollout are set now. The collector shape waits for the measurement.

- **Token** `actiontrucks`:
  - `npm run seed-actiontrucks`;
  - env and error codes `ACTIONTRUCKS_*`;
  - IngestRun feed `actiontrucks`;
  - logs in `prisma/seeds/logs/actiontrucks/`.
- **Competitor row:** `{ name: 'Action Trucks', website: 'https://www.actiontrucks.com/' }`.
- **Mapping:** `actiontrucks_code` and `actiontrucks_sku_prefixes`, added as lines in `vendors_prefix.js`. v1 covers the brands mapped to MyTruckPoint.
- **Collector, by the platform found:**
  - Shopify with open JSON: a profile on the shared core, like `lib/competitors/tps/`;
  - another platform with an allowed API: its own collector, like TDOT or Lowriders, but with no stale delete;
  - a price file: an ingest like JRP.
- **Pacing:** 8 s plus up to 2 s jitter, 2 attempts, stop after 3 failures in a row.
  - A challenge is retried once after 60 s, then the run stops with `ACTIONTRUCKS_CHALLENGED` and writes nothing.
  - The User-Agent and the address never change.
- **Limits:** 400 requests and 60 minutes. Floors at 500 items and 100 matched until the first real run sets them to about 80% of it.
- **Cron:** 21:03 Monday to Saturday, born off. It sits after Off-Road.ca (ends by 20:53) and before MyTruckPoint (22:17). Fallback: 00:31.
- **Rollout:** the same as DD-025, with each production step approved by Ricardo:
  - deploy A (code, cron off);
  - discovery;
  - deploy B (mapping);
  - collect-only and offline audit;
  - sandbox;
  - dry run, then the real run from the same snapshot;
  - deploy C (cron on with floors);
  - front column;
  - card update.
- **Never:** delete or deactivate rows, or change what the other stores collect.
