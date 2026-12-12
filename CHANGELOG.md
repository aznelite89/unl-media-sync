# Changelog

## 2026-12-12

### Fixed
- This Week Specials needs a whole piece in the warehouse; half pairs (0.5) were picked but Shopify shows them as 0, so they never appeared
- This Week Specials waits for the collection to hold exactly the picks (checked every 20s, up to 5 min) before ordering it, so late arrivals are no longer left at the end

## 2026-12-11

### Changed
- This Week Specials: Divya, Inah and Lotus stock can be picked when neither it nor anything in the same bin has sold in 48 months (`WEEKLY_SPECIALS_LONG_UNSOLD_SUPPLIERS`, `WEEKLY_SPECIALS_LONG_UNSOLD_MONTHS`)
- This Week Specials email says sales before March 2024 are not in Unleashed

## 2026-12-08

### Fixed
- Order sync keeps retrying a held website order after it is older than `ORDER_SYNC_LOOKBACK_HOURS`, so an order whose customer is mapped later still goes into Unleashed (web#3327)

## 2026-11-16

### Fixed
- Order sync line totals round the way Unleashed does (half up on the decimal value), so a line landing on half a cent is no longer refused (web#3267)

## 2026-11-06

### Changed
- Order sync is live: `ORDER_SYNC_SHADOW=false`, the timer creates website orders in Unleashed
- Hub cutover setting is Shopify Order Status = Paid (not Fulfilled) with Customer Synchronization off; README cutover and rollback steps updated

## 2026-10-26

### Added
- Shopify → Unleashed order sync (`orderSync` timer every 5 min + `shopifyOrderWebhook` on `orders/create`), gated by `SYNC_SHOPIFY_ORDERS`: creates `web#NNNN` sales orders, chain as one line per piece in grams, per-piece as one line with quantity, AIOD discount as the line rate, a FREIGHT line; the customer is chosen (mapping metafield, then unique email) and never created or edited; an unidentified customer holds the order and emails the office once.
- `custom.unleashed_customer_code` customer metafield as the office's mapping; `order-sync-cli.js --seed-mapping` fills it from past web orders.
- `scripts/order-sync-cli.js` (`--order`, `--compare`, `--since`, `--customer`, `--map`, `--seed-mapping`, `--ensure-definition`, `--state`), `scripts/register-shopify-order-webhook.js`, `scripts/order-sync-self-test.js`.
- `scripts/restore-notes-2026-10-26.sh`: puts back the 27 customer Notes the connector blanked when the mapping metafield was first written.
- `ORDER_SYNC_SHADOW` trial mode: the timer compares each planned order with the hub's `web#NNNN` line by line and records a verdict (`same`/`edited`/`different`/`not-planned`) without writing to Unleashed or emailing; CLI `--shadow` and `--shadow-report`.

### Fixed
- Shadow passes plan an unmatched or ambiguous order again on later runs instead of keeping the first verdict forever
- `--seed-mapping` read zero hub orders (it called a client method that was never exported, behind optional chaining); the client now has `listShopifyOrdersSince` and the seed fails loudly instead.
- Shadow verdicts treat the connector's own lowercase `shopify` follow-up write as untouched, so a hub order nobody edited reads `different`, not `edited`.
- Unleashed GET requests sign the decoded query string, so filters with `#` or `@` (order numbers, emails) no longer 403.

## 2026-10-16

### Added
- `imageDriftSweep` nightly timer: syncs products whose Unleashed images never reached Shopify, independent of `LastModifiedOn`.
- `sync-cli.js --drift [--apply]`.
- Warning log with field names when a webhook delivery has no readable event type.

### Fixed
- Webhook reads `EventType`/`Data` as well as `eventType`/`data`; every delivery had been ignored as `undefined`.

## 2026-10-12

### Changed
- Lotus no longer a current supplier, so its stock can be a This Week Specials pick.

## 2026-10-09

### Added
- `scripts/customer-fields-restore-cli.js`: puts blank customer fields back from a Customers export (the sandbox copy from before the 2026-10-07 wipe), whole record sent, fill-the-blank only, re-read and drift-checked; preview and applied CSVs under `reports/`.

## 2026-10-08

### Added
- `WEEKLY_SPECIALS_MIN_PRICE` setting (default `80`).
- Variant price on the Shopify SKU listing.
- Price in the This Week Specials email, CSV and CLI output.

### Changed
- This Week Specials only picks products priced over $80.
- This Week Specials collection ordered most expensive first.

## 2026-10-07

### Added
- `WEEKLY_SPECIALS_CURRENT_SUPPLIERS` setting (default `Divya, Inah Co Ltd - 9k CZ Huggies, Forval, Lotus, D.N. Jewels, DAUB A.D`).
- Self-tests for the new This Week Specials rules.

### Changed
- This Week Specials leaves out stock from current suppliers.
- This Week Specials leaves out a product when anything in the same `WH` bin location sold in the window (other lengths, sizes, alloys).
- `WEEKLY_SPECIALS_UNSOLD_MONTHS` default 18 to 24.
- This Week Specials ordered oldest landed first; stock with no purchase order counts as landed before March 2024 and goes first; ties by longest unsold, then a weekly shuffle.
- One This Week Specials pick per bin location.
- This Week Specials email lists the picks, with supplier, landed date and last related sale in the CSV.

### Removed
- This Week Specials "no landed date" list and `specials-without-landed-date.csv`.

## 2026-10-05

### Added
- `MISSING_IMAGE_EXCLUDE_CODES` setting (default `RETURN-ITEM, Air Freight`): product codes the products-without-images email never lists.
- `weeklySpecials` timer, Monday 04:30 AEST: picks This Week Specials (12 each of chains & bracelets, earrings, rings, pendants; in stock in `WH`, unsold 18 months, most recently landed first), moves the `weekly-special` tag, orders the `sale` collection and emails the office the picks and the qualifying stock with no landed date (`SYNC_WEEKLY_SPECIALS`, default `false`).
- `WEEKLY_SPECIALS_PER_CATEGORY` (default `12`), `WEEKLY_SPECIALS_UNSOLD_MONTHS` (default `18`), `WEEKLY_SPECIALS_WAREHOUSE` (default `WH`) and `WEEKLY_SPECIALS_COLLECTION_HANDLE` (default `sale`) settings.
- `scripts/weekly-specials-cli.js`: report only, `--apply`, `--force`, `--email`, `--csv`.
- Unleashed client: `listStockOnHand`, `listPurchaseOrders`, `listProducts`.
- Shopify client: `listAllVariantSkus` entries carry `productType` and `onWebsite`.
- Self-tests for This Week Specials.
- `weeklyMissingImages` timer, Monday 09:30 AEST: emails products created in Unleashed in the last 12 months that have no image, with `products-without-images.csv` attached.
- `MISSING_IMAGE_MONTHS` setting (default `12`).
- `scripts/sync-cli.js --missing-images [--csv]`.
- Shopify client: `listAllVariantSkus` entries carry `hasImage`.
- Self-tests for the products-without-images report.

### Fixed
- `scripts/weekly-specials-cli.js --apply` no longer crashes printing successful tag changes.

### Changed
- New Arrivals tag and collection-order helpers shared with This Week Specials (`applyTagChanges`, `orderCollection`, `newestFirst` take the date to order by).

## 2026-10-02

### Added
- `newArrivals` timer, daily 04:15 AEST: tags products created in Unleashed in the last 6 months `new-arrival`, untags aged-out ones, orders the `new-arrivals` collection newest first (`SYNC_NEW_ARRIVALS`, default `false`).
- `NEW_ARRIVAL_MONTHS` (default `6`) and `NEW_ARRIVAL_COLLECTION_HANDLE` (default `new-arrivals`) settings.
- `scripts/new-arrivals-cli.js`: report only, `--apply`, `--force`.
- Shopify client: `listProductIdsWithTag`, `addTags`, `removeTags`, `getCollectionProducts`, `reorderCollection`.
- Self-tests for New Arrivals.

## 2026-09-29

### Added
- `WEEKLY_LOOKBACK_HOURS` setting (default `168`).
- `reconcile` options `concurrency` and `budgetMs`; a budget stop is reported as `truncated` with the reason.
- Daily report names the reason when its check did not finish.

### Changed
- `[OK] Image sync — nothing outstanding` email is sent weekly, Monday 08:00 AEST, instead of daily.
- Monday's `dailyReport` pass checks the last 7 days; other days check the last 24 hours.
- `dailyReport` still runs every day; WARN and ALERT emails are sent the day they happen.
- Healthy daily summaries are logged to Application Insights on the days they are not emailed.
- `dailyReport` checks 4 products at once and stops itself after 7 minutes; the live sync stays sequential.
- Report window reads as "7 days" instead of "168h".

## 2026-09-28

### Added
- Customer notes guard: puts back Unleashed customer Notes the Shopify connector wipes on a website order (`GUARD_CUSTOMER_NOTES`, default `false`).
- Notes snapshot in the `customer-notes` blob container, with a daily copy under `history/` as a restore point.
- `scripts/customer-notes-cli.js`: `--report`, `--run`, `--code`, `--restore`, `--export`.
- Unleashed client: `listShopifyOrdersForCustomer`.
- `@azure/storage-blob` dependency.
- Self-tests for the notes guard.

### Changed
- `fillCustomerSuburb` timer renamed `customerUpkeep`; runs the notes guard, then the suburb fill.

## 2026-09-08

### Added
- `fillCustomerSuburb` timer (every 15 min) and `scripts/customer-suburb-cli.js`: copy City into an empty Suburb on Unleashed customer addresses. The Shopify connector writes Shopify's "Suburb" (its `city` field) into Unleashed City and leaves Suburb blank; the hub has no address mapping to change. 142 addresses on 130 customers affected at the time of writing.
- `FILL_CUSTOMER_SUBURB` (default `false`) and `SUBURB_LOOKBACK_MINUTES` (default `60`) settings.
- Unleashed client: `post`, `getCustomerByGuid`, `iterateCustomers`, `updateCustomer`.

### Fixed
- Customer update body is an allowlist of the documented POST fields. Sending the GET record back verbatim, or with only the timestamp fields removed, is answered with a bare HTTP 500: `Contacts`, `XeroContactId`, `SourceId`, `Reminder`, address `Guid`s, `SellPriceTierReference`, and the `LastModifiedOn` / `Obsolete` / `WarehouseName` keys inside `Currency`, `SalesPerson` and `DefaultWarehouse` all trigger it. Found on the first live runs, 8 Sep 2026; the post-write re-read showed none of the omitted fields were blanked.

## 2026-08-21

### Added
- `retained` sync outcome. An image deleted in Unleashed that is still on the Shopify product now reports as `retained` instead of `synced` or `unchanged`, both of which the daily report drops as noise. Surfaced when a team member deleted an image around 19 Aug and it stayed on the website: the note explaining it (`"N previously synced image(s) no longer in Unleashed, left in place"`) had been written since the beginning, but `reconcile.js` filters `unchanged` out of `details` and `DAILY_REPORTED_OUTCOMES` never contained `synced`, so it could not reach anyone through any path. There was no `log.warn` either. Same reasoning that created `capped`.
- `retained` covers a detach that *failed* as well as one that was never attempted, so with removal now on, an `ACCESS_DENIED` on `fileUpdate` no longer reports as a clean sync.
- The daily report carries a `Deleted in Unleashed, still on Shopify` count, and warns on it only when `DELETE_REMOVED_MEDIA` is on — with removal off it is the documented steady state, and warning daily on a setting nobody intends to change is how a report earns an inbox filter. `report.removalEnabled` is what tells the two apart.

### Changed
- `DELETE_REMOVED_MEDIA=true` in production. Deleting an image in Unleashed now takes it off the Shopify product on the next reconcile. This was step 5 of the documented rollout, unblocked by the 11 Aug metafield cleanup; the code default stays `false`.

### Fixed
- Deleting the **last** image a product has now removes it from Shopify. `syncUnleashedProduct` returned `no_images` before its first Shopify call and `reconcile` skipped image-less products before that, so a product whose Unleashed image list dropped to zero was never examined at all: no detach even with removal on, no state rewrite, no note, and `no_images` is not a reported outcome. Found while writing the tests for the above, and verified directly against the sync with removal enabled — Shopify was not contacted.
- Acting on an empty `Images[]` is guarded rather than unconditional, because a transient Unleashed fault returning products with their images stripped is indistinguishable, per product, from a deliberate deletion — and getting it wrong takes every photograph off a live product. `reconcile` now holds image-less products back during the walk and only acts once the feed can be vouched for: at least `EMPTY_IMAGES_CORROBORATION_MIN` (5) products carrying images. Confirmed products then go through the ordinary plan, so sibling-owned media, unmanaged media and `DELETE_REMOVED_MEDIA` all still apply.
- The corroboration falls back to a **one-page catalogue probe** when the run's own window cannot supply it. Caught on the live deployment: the first two runs after it went out scanned 35 products with 4 carrying images, then 26 with 0 — a ten-minute window almost never clears a threshold of 5, so removal would effectively never have fired, and a product not modified again drops out of the window and is never visited again. The probe asks Unleashed for one unfiltered page and counts products with images, which is a direct test of the only thing in doubt: whether the feed is serving image data at all. One request, only on runs that saw an empty list. A probe that throws is not confirmation — it removes nothing and says so.
- The webhook path never corroborates — one delivery says nothing about the feed — and leaves image-less products to the next scheduled run. `syncByProductCode` does, so `--sku <CODE>` is the way to clear one by hand.
- `EMPTY_IMAGES_MAX_PER_RUN` (200) caps how many image-less products one run checks against Shopify. Holding them back instead of skipping them means each now costs a `findProductsBySku` plus a `getProduct`, and on live windows every product in the run has no images — trivial over ten minutes, but `--all` walks thousands and would have spent its whole timeout confirming that products with no pictures still have none. What the cap drops is logged, and the next run takes it.
- `warnOnTruncation` on `iterateProducts`, off for the corroboration probe. Caught on the live deployment: the probe reads one page deliberately, and `iterateProducts` reported that as `Unleashed has 33 pages; this run stops at page 1. Continue with --start-page 2` — a truncated-sync warning, in every run that probes, for a run that was not truncated. Stopping short is news for a reconcile and not for a sampler.

### Notes
- `withImages` in the run report now counts products that actually had images rather than the size of `results`, which image-less products can now enter.
- Deployed 2026-08-21. `func` Core Tools is not installed here, so the package went to the `function-releases` container and `WEBSITE_RUN_FROM_PACKAGE` was pointed at it with a read SAS by hand; that path is now written up in the README under "Deploying without Core Tools". Verified live in Application Insights — the 01:30 run logged `1 product(s) list no images; 163 of 200 product(s) in a catalogue probe carry images (1 in this run's own window), so the feed is sound`: the window was short of the threshold, the probe supplied the evidence, and the image-less product was checked rather than skipped.

## 2026-08-11

### Fixed
- Content adoption no longer gives up on a JPEG whose frame header sits past the first 4 KB. `IMAGE_PROBE_BYTES` was documented as clearing "even a long EXIF block"; it does not. The 9KDR251SIZE* eternity ring photographs carry an ICC profile that puts the dimensions beyond 16 KB, so `readImageSize` returned null, the fingerprint with it, and adoption fell through to uploading — every sibling product code adding its own copy of one photograph. `fetchImageFingerprint` now re-probes at `IMAGE_PROBE_BYTES_MAX` (64 KB) when, and only when, the first read finds a file it cannot measure. Caught by the cleanup below: a fresh duplicate appeared within 90 minutes of the store being verified clean, on code deployed an hour earlier. `9KDR251SIZEN` now adopts by content instead of uploading.
- Replacing a product's image in Unleashed no longer strands the old one in Shopify forever. With `DELETE_REMOVED_MEDIA` off the old media is deliberately left on the page, but `buildState` rewrote this product code's entries from the new image list alone, so the ownership record was dropped while the picture stayed. It then looked hand-added — and this sync never removes media it did not add — putting it permanently beyond both `DELETE_REMOVED_MEDIA` and `--duplicates --apply`. Reported by Christina on 18KDP240/9KDP240, whose old low-quality default had already become unowned this way.

### Added
- `IMAGE_PROBE_BYTES_MAX`, and an escalating second probe in `fetchImageFingerprint`. The common case still costs one 4 KB request; only an image whose dimensions are not in it pays for a second. An image unmeasurable even at 64 KB still falls back to uploading, so an odd file can never cost a product its pictures — but it now says so in the log rather than failing silently.
- `retained` on `buildState`. Media this code owns that Unleashed dropped but which is still on the page — deletion disabled, or the detach threw — keeps its entry, recorded as no longer default. Both call sites pass it: the early-return path retains everything, the main path retains only what the detach did not actually remove, so a thrown detach cannot lose the record either.

### Notes
- **Production had been running the 4 Aug build.** The package behind `WEBSITE_RUN_FROM_PACKAGE` was `20260804011604`, so none of the 5 Aug work — content-based adoption, sibling sharing, duplicate reporting, `weeklyDuplicateAudit` — was ever live, and the deployed function list was missing that function entirely. Filename-only matching is why 18KDP240 and 9KDP240 each uploaded their own copy of one photograph an hour apart on 10 Aug. Replaying the 07:40 decision against the repo adopts the sibling's copy instead: 0 uploads.
- That also explains most of "duplicates started reappearing within minutes" from 5 Aug. Against a clean re-scan on 5 Aug, 99 products had re-accumulated a duplicated picture and 154 removable copies in six days. 86 are `all_managed` — two sync-uploaded copies, i.e. this bug — and 13 `mixed`, which remain the unidentified second writer's.
- `--duplicates` is capped by `DUPLICATE_SCAN_BUDGET_MS` (7 min) and a first pass today stopped at 46 products. Its 46 were an exact subset of the 99 the next pass saw, so the cap — not new damage — accounts for the difference. The summary does say when it truncated; that line was lost to a `tail` on the way past. **A single figure from `--duplicates` is a floor until the summary is read in full and shows no truncation.**
- Deployed 2026-08-11 00:32 UTC, package `20260811000742-08bcd12e…`. `az functionapp deployment source config-zip` cannot be used on this app: SCM basic publishing credentials are disabled (`basicPublishingCredentialsPolicies/scm` → `allow: false`), so the Kudu ZipDeploy endpoint returns 401 and Azure records no deployment at all. The working path is the one `func` itself uses — upload the package to the `function-releases` container, then point `WEBSITE_RUN_FROM_PACKAGE` at it with a read SAS. `scripts/deploy.sh` shipped in the 4 Aug package but is not in the repo; it assumed Core Tools. Confirmed live by the host logging `6 functions loaded` where the old package had 5.
- The old low-resolution default image was detached from both reported products — `36674331082905` (YG, 1000x729, uploaded 3 Jul) and `35719963246745` (WG, 1000x729, uploaded 29 Jan). Both predate this service and no state entry claimed them, so neither `DELETE_REMOVED_MEDIA` nor `--duplicates --apply` would ever have removed them; this was a deliberate one-off. The high-resolution Unleashed image is now each product's default.

- Backlog cleared again, 2026-08-11. `--duplicates --apply` detached 154 copies across 99 products with no failures, and a full read-only re-scan of all 3,378 products afterwards reports zero duplicates and no truncation. The eight products that lost the most copies were checked individually and all still carry images. Both reported products are down to a single image — the high-resolution Unleashed one — where each had three.
- Across a 120-image sample of the Unleashed catalogue, 110 were measurable from the 4 KB probe, 9 needed the 64 KB re-probe and 1 could not be measured at either size. Every PNG (44) was fine; 10 of 76 JPEGs were not. So roughly 7% of images were silently unfingerprintable and duplicated once per sibling product code — a steady drip, not a one-off. The one image unreadable at 64 KB still falls back to uploading and will still duplicate; it is logged now rather than silent.
- Final state: a read-only scan of all 3,399 products after both fixes were deployed reports zero duplicates, with no truncation. Unlike 5 Aug, the fixes that stop these being recreated are now actually deployed, so this cleanup should hold. `weeklyDuplicateAudit` (Mondays 09:00 AEST) is live for the first time and will say so if it does not.

## 2026-08-05 (later)

### Added
- Duplicate surveillance in the daily verification report. `syncUnleashedProduct` already fetches a product's media and ownership state, so `findDuplicateGroups` runs on data it is already holding — no extra API call. The count, the products, and both filenames of each duplicated picture ride in the existing email, with `image-sync-duplicates.csv` attached. Seeing `9c5255af-….png` beside `9KDR704YSIZEM_1.png` makes a second writer self-evident without opening Shopify.
- `weeklyDuplicateAudit` — Monday 09:00 AEST whole-store census, deliberately its own function rather than part of `weeklyAudit`. `host.json` caps an invocation at 10 minutes, that audit already spends a couple, and a sweep killed by the host sends NO email — the exact silent failure this watch exists to prevent.
- `auditDuplicates` now stops on its own `DUPLICATE_SCAN_BUDGET_MS` (7 min) and survives a mid-sweep throttle, reporting a partial result flagged as a lower bound instead of losing every finding to one thrown page.
- `summariseDuplicateGroups` and `isForeignDuplicate`, shared by both reports so their arithmetic cannot drift apart. `src/utils/state.js` holds `parseState`/`buildState`, which is what lets the sync use the duplicate scanner without the two importing each other.

### Changed
- Only **foreign** duplicates — a copy no state entry owns — move the daily verdict, and it is WARN, never ALERT. A product whose Unleashed images include two byte-identical files uploads both, producing a duplicate on every run forever; warning daily on that self-inflicted steady state is how a report earns an inbox filter. Those are still counted and listed.
- The daily duplicate count is stated as a floor over the products checked, never as a store-wide total: a second writer can touch products Unleashed has not changed, which the daily pass never visits. Without that wording the weekly census reporting a larger number would read as a bug.
- Duplicate findings are carried separately from `details`, which drops `unchanged` results — and a duplicate almost always sits on a product whose images are otherwise correct, so riding on `details` would have discarded most of them.
- Duplicate findings are keyed by Shopify product id, so sibling Unleashed codes resolving to one product (18K101-3, -4, -5 …) report their shared duplicate once rather than once per code.
- `DUPLICATE_SCAN_MEDIA_SIZE` 50 → 20. Four times the page cap, and the sweep is throttle-bound, so this roughly halves its wall-clock.

### Notes
- Verified live: the daily incremental pass found exactly the same 3 products / 5 pictures / 6 wasted slots as the full-store sweep. One of them, 9KDR715YSIZEM, is already `capped` — its duplicates have consumed the 5-image page cap and are blocking a real image.

## 2026-08-05

### Fixed
- The sync no longer uploads a second copy of a picture already on the Shopify product under a different filename. Image identity was filename-only, and Unleashed's API returns just a GUID URL — never the human filename shown in its UI — so any photo someone had already uploaded to Shopify by hand looked like a new image. Reported on 9KDP663-1: three images in Unleashed, four in the shop. Replayed against live data, the run that created it now ends with three images instead of four.
- Variants sharing one photograph no longer show it once per Unleashed product code. Alloy and size are Shopify variant options, so several codes map to one product, and each held its own copy of the same file under its own GUID — on 9KBELY040* that was five codes each adding the identical 127,626-byte image, one picture filling the whole five-image page. Adoption now claims a sibling code's copy instead of adding another. Replayed against live data, the family goes from 4 uploads and 5 images to 0 uploads and 1 image.
- A product code that drops an image can no longer detach media a sibling code still points at. Sharing one media item between codes is new, and without the guard one variant losing interest would take the photograph off the page for every other variant using it.

### Added
- Content-based image identity in `imageFingerprint.js`. Shopify's media query already returns `originalSource.fileSize`, `image.width/height` and `thumbhash`, so the Shopify side costs no extra request; the Unleashed side is one 4 KB ranged GET whose `Content-Range` carries the file size and whose body carries the dimensions. No image is ever downloaded.
- Adoption by content: an untracked Unleashed image whose bytes and dimensions match media already on the page — whether uploaded by hand or placed by a sibling product code — is adopted rather than uploaded. Recorded as `adopted_by_content` and persisted to state, so it costs one probe once and nothing thereafter.
- `node scripts/sync-cli.js --duplicates [--csv path] [--apply]` — scans the store for the same picture appearing more than once on one product. Read-only unless `--apply`. It only ever detaches copies this sync owns, always leaves one copy in place, and never touches media added by hand. Detaching removes the reference; the file stays in Shopify's library.
- `MEDIA_ORIGIN.ADOPTED_BY_CONTENT`, `ADOPTED_ORIGINS`, `DUPLICATE_KIND` and the duplicate-scan paging constants.
- `iterateProductsWithMedia` on the Shopify client, and `buildDuplicateCsv` / `buildDuplicateSummary` on the reporter.
### Notes
- Backlog cleared, 2026-08-05. Across 3,375 products, 613 carried a duplicated picture — 60 a hand-uploaded copy alongside one this sync added, 571 sibling codes duplicating one photograph. All 1,197 wasted image slots were detached in one `--apply` run with no failures, and a re-scan reports zero duplicates remaining. 9KDP663-1 went from 4 images to 3, and the 9KBELY040* belcher from 5 identical images to 1. Dry runs confirm the affected codes re-adopt the surviving copy by content rather than re-uploading.
- The `UnlShopSync` custom app was granted `read_files` and `write_files`, which `fileUpdate` needs. Adding scopes to an installed legacy custom app did NOT rotate the Admin API token, so no credential update was required. Note the store also has a similarly named `Unleashed Sync` app that this service does not use.
- **Duplicates started reappearing within minutes of the cleanup — a second writer is active, and it has NOT been identified.** Byte-identical copies of Unleashed photographs keep appearing under their human filenames (`9KDR704YSIZEM_1.png`) beside the GUID-named copies this service uploads, owned by no state entry. Ruled out: Unleashed's own connector (image toggle off, and it only ever did the single default image, never numbered `_1`/`_2` files); `Syncio Multi Store Sync` (`for-discovery` is a **Source-only** store in Syncio — it pushes out to Speirs Jewellers and Quarter Carat and is not a destination, so Syncio never writes into it; the `syncio-hidden` tag on 79% of products marks its own source catalogue); and the legacy C# syncs (no image handling in the code). The likeliest remaining explanation is photographs uploaded into Shopify by hand — the filenames are exactly the ones the team uses in Unleashed, and `9KDR650Y-1SIZEO12.png` was uploaded for a SKU that does not exist in Unleashed at all. Shopify logs no event and exposes no creator field for file uploads, not even for this service's own, so this cannot be settled from the API; it needs someone who knows the team's workflow.

### Changed
- `--duplicates --apply` now stops on the first `ACCESS_DENIED` instead of retrying every remaining product. A missing scope is a property of the token, not of the product, so the first run printed the same error 613 times and buried the one line that mattered. It now reports which scope is missing and that nothing was changed.
- `syncUnleashedProduct` takes an injectable `fetchImpl`, so the one call that does not go through the Shopify client is testable like the rest.
- The fingerprint pass runs only when it can change the answer — an upload is pending AND the page holds measurable media this sync does not own. A fingerprint that cannot be taken falls back to uploading, so an unreachable CDN never costs a product its images.

## 2026-08-04

### Added
- The daily report now names the products behind every count — pending, unmatched, ambiguous, capped and failed — worst outcome first, with the number of images at stake, the Unleashed description and the reason. Previously only the totals were shown, so answering "which SKUs?" meant opening Application Insights.
- The full list attaches as `image-sync-detail.csv`, so a long day can be sorted and worked through in a spreadsheet rather than read off a truncated table.
- Sync results carry `imageCount` and `description`, so a report row can identify a product without a second Unleashed lookup.
- `DAILY_REPORTED_OUTCOMES`, `OUTCOME_LABEL`, `DAILY_INLINE_LIMIT` and `REPORT_NOTE_MAX_CHARS` constants.

### Changed
- Named products appear on healthy reports too, not just WARN and ALERT. An OK verdict routinely carries pending, unmatched and capped rows, and those are exactly the ones people ask about.
- Report rows are labelled in English (`pending`, `unmatched SKU`, `declined by the image cap`) instead of raw outcome values like `dry_run`, and carry every note rather than only the first — a capped product's cap note came second and was being dropped.

## 2026-08-03

### Fixed
- Unleashed rejects percent-encoded colons in the signed query string with a bare HTTP 403, so every request carrying `modifiedSince` was failing while parameter-free requests succeeded. The reconcile timer had been dead — the webhook path masked it, since it looks products up by Guid. Colons are now sent raw. Found within minutes of the new daily report going live, by the report itself.

### Added
- `weeklyAudit` timer (Sun 22:30 UTC / Mon 08:30 AEST): whole-catalogue audit of Unleashed products that hold images but have no matching Shopify SKU — photographed stock no shopper can ever see. The daily report cannot find these because it only looks at the last 24 hours. First run: 195 products, 18 of them likely SKU typos with a suggested match, 2 SKUs on more than one Shopify product.
- The full unmatched list attaches as `unmatched-skus.csv`, and `scripts/sync-cli.js --audit [--csv <path>]` runs the same audit on demand.
- Zero-activity alert: a day with no Unleashed changes is re-checked against `ZERO_ACTIVITY_PROBE_DAYS` (7). Silent for a day is a quiet day; silent for a week means the sync has stopped seeing Unleashed.
- `shopify.listAllVariantSkus()` and `unleashed.countProductsModifiedSince()`.

### Changed
- Reports are delivered by email through Resend — the sender `searay-email-func` already uses — instead of Slack. Recipients come from `EMAIL_TO` and change without a redeploy. Report bodies are now plain text plus table-based HTML that survives Outlook, with all Unleashed free text escaped.

### Removed
- `SLACK_WEBHOOK_URL` and the Slack delivery path.

## 2026-07-31 (evening)

### Added
- `dailyReport` timer function (22:00 UTC / 08:00 AEST): re-verifies the last 24 hours in dry-run mode and reports health. Anything still pending means the live sync failed or fell behind — otherwise invisible, since a broken sync looks like a quiet day. `dryRun` is forced on so the reporting job can never become a second writer.
- Health verdict rules: any failure alerts, pending beyond `PENDING_WARN_THRESHOLD` warns, unmatched and capped counts are reported but never alert.
- Optional Slack delivery via `SLACK_WEBHOOK_URL`; without it the summary still reaches Application Insights, and a delivery failure never breaks the sync.
- GitHub Actions CI: module parse check, the offline test suite, a Functions-host load check for every trigger, and a guard that fails if a Shopify token or `local.settings.json` is ever committed.

## 2026-07-31 (later)

### Added
- `MAX_MEDIA_PER_PRODUCT` (default 5) — ceiling on total images on one Shopify product, counting media the sync did not add. Agreed with Christina: "5 per unleashed product, cap each web page at 5 as well".
- Images beyond the cap are skipped and reported per product in the run result and logs, never dropped silently. Because images are ordered default-first, the default image is the one that survives the cut.
- `mediaOnPage` in the sync result, so reports show how full a product already was.

## 2026-07-31

### Added
- Deployed to Azure Function App `searay-unleashed-sync` (resource group `searay-func-rg`, australiaeast, Linux consumption, Node 22) with storage account `searayunleashedsync`.
- Registered the Unleashed webhook subscription `51295e09-4053-4d02-a618-a25f2ff01bec` for `product.created` / `product.updated`.
- `scripts/deploy.sh` — idempotent create-and-publish, resolving the Core Tools binary rather than assuming it is on PATH.
- `scripts/push-settings.py` — pushes app settings via a temp file so values never reach the process list or terminal.
- `scripts/import-token.py` — copies an existing Shopify token from the legacy C# sync projects without displaying it.
- `RECONCILE_MAX_PAGES` is now configurable; the default of 25 would have silently truncated a whole-catalogue pass at ~33 pages.

### Changed
- `DRY_RUN=true` in the deployed app pending a decision on the per-page image ceiling. The reconcile timer runs and reports but changes nothing.
- `scripts/register-webhook.js` writes the returned `signatureKey` straight into `local.settings.json` instead of printing it, and refuses to create a duplicate subscription for a URL that already has one.

## 2026-07-30

### Fixed
- Scoped media ownership per Unleashed product code, since several Unleashed products share one Shopify product when alloy/size are variant options. Previously siblings overwrote each other's state, and with deletion enabled would have detached each other's images on alternate runs.
- Suppressed reordering when a sibling Unleashed product owns media on the same Shopify product.
- Stopped re-issuing a reorder mutation on every pass when the media order was already correct.

### Added
- Unleashed → Shopify product media sync service (Azure Functions v4, Node).
- `unleashedWebhook` HTTP trigger with HMAC-SHA256 verification of `{timestamp}.{body}` and a 5-minute freshness window.
- `reconcileMedia` timer trigger running every 10 minutes over an overlapping `modifiedSince` window.
- `backfillMedia` HTTP trigger (function key) supporting `?sku=`, `?since=`, `?all=true`, `&limit=`, `&dryRun=true`.
- Adoption of existing Shopify media by filename so the image Unleashed's built-in connector already pushed is claimed instead of duplicated.
- Ownership tracking in the `custom.unleashed_media` product metafield; only tracked media is ever removable.
- `scripts/sync-cli.js` for local runs and `scripts/register-webhook.js` for subscription setup.
- `scripts/self-test.js` covering image identity, plan decisions, request signing and webhook verification.
