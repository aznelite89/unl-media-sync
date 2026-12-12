# unleashed-media-sync

Syncs up to **5 product images** from Unleashed into Shopify **product media**, without
clobbering images added by hand in Shopify.

Unleashed's built-in Shopify connector syncs only the *default* image and replaces product
media when it runs, which wipes images uploaded directly into Shopify. This service replaces
that behaviour for images.

## Emergency stop

If anything looks wrong, put the sync into dry-run mode. It keeps running and keeps reporting,
but stops writing to Shopify. Takes effect within a few seconds — the app restarts on a settings
change — and needs no redeploy.

```bash
az functionapp config appsettings set -g searay-func-rg -n searay-unleashed-sync \
  --settings DRY_RUN=true -o none
```

Resume with the same command and `DRY_RUN=false`.

This does **not** undo anything already synced. To remove an image the sync added, delete it
from the product in Shopify admin; the sync will not put it back unless that product's entry is
also cleared from its `custom.unleashed_media` metafield.

## Why this is a separate service

Nothing here belongs in the theme repo (`Shopify/searay-theme-live`) — it never renders. It is
also deliberately **not** inside the existing `searay-email-func` Function App: that app serves
the live backorder email path, an Azure Function App has a single runtime stack, and a polling
job that hammers two external APIs shouldn't share a process with checkout-adjacent email.

It is **not** a Shopify App Store app either. It is server-to-server against one store, so a
Shopify **custom app** token is all it needs — no OAuth, no App Bridge, no embedded admin UI.

## How it decides what to do

For each Unleashed product:

1. `Images[]` is ordered **default first**, then Unleashed's own order, capped at `MAX_SYNCED_IMAGES`.
2. The Unleashed `ProductCode` is matched to a Shopify product via **variant SKU** (exact match,
   re-checked client-side because Shopify's search is fuzzy).
3. Existing state is read from the product metafield `custom.unleashed_media` — the record of
   **which media this service owns**.
4. Each Unleashed image resolves to one of:
   - **tracked** — already synced, nothing to do;
   - **adopted** — untracked, but existing Shopify media has the same filename, so it is claimed
     rather than duplicated (this is what stops the first run doubling up the image Unleashed's
     own connector already pushed — Shopify keeps the original basename and appends `_<uuid>`);
   - **adopted by content** — untracked, and the filename does not match, but the bytes do. This
     is the only way to recognise a photo somebody uploaded to Shopify by hand, or a sibling
     variant's copy of the same photograph: Unleashed's API returns just `{ Url, IsDefault }` with
     a GUID URL, and never the human filename its own UI shows, so the names can never agree. See
     [Content identity](#content-identity);
   - **upload** — appended via `productUpdate`, one image per call so each new media id can be
     mapped back to its Unleashed URL.
5. State is written back to the metafield.

### Content identity

Shopify re-hosts every image, so URLs can never be compared and the filename is normally all that
survives. That is enough for anything Unleashed's own connector pushed, and useless for the two
cases that produced every duplicate in this store:

- a photo a person uploaded into Shopify directly — it keeps its human name, and the Unleashed
  GUID never matches it (reported on **9KDP663-1**: three images in Unleashed, four in the shop);
- **variants sharing one photograph**. Alloy and size are Shopify variant options, so several
  Unleashed codes map to one Shopify product, and each holds its own copy of the same file under
  its own GUID. On **9KBELY040\*** that meant five codes each adding the identical 127,626-byte
  image — one picture filling the entire five-image page.

So when an upload is pending **and** the page holds media this product code does not already own,
both sides are fingerprinted and compared by **exact byte count plus exact pixel dimensions**:

| side | source | cost |
| --- | --- | --- |
| Shopify | `originalSource.fileSize`, `image.width/height` — already in the media query | nothing |
| Unleashed | one ranged GET of the first 4 KB; `Content-Range` gives the size, the body gives the dimensions | ~4 KB |

No image is ever downloaded, and the result is written to state as `adopted_by_content`, so it
costs one probe once and nothing on later runs. Byte count alone would be too weak and dimensions
alone far too weak — this catalogue is full of 1080x1080 product shots, and a dimensions-only
sweep flagged whole photoshoots as duplicates of each other. If a fingerprint cannot be taken the
image is uploaded exactly as before, so an unreachable CDN never costs a product its images.

Because a sibling's copy can now be claimed, **one media item can be referenced by several product
codes' state entries**. Removal accounts for that: a code that drops an image never detaches media
another code still points at, or the photograph would vanish for every variant still using it.

### Images Unleashed never reports

Adding or replacing an image attachment in Unleashed does **not** move the product's
`LastModifiedOn`. The 10-minute reconcile only asks for products modified in its window, so it never
sees the change. **9KC597** had a second image attached on 14 Oct 2026 while `LastModifiedOn` still
read 11 Aug, and the website kept showing one image. A catalogue-wide check that day found six more
the same way, two of them replaced photos still showing the old picture.

The webhook was no help either: from at least 16 Aug to 16 Oct 2026 every delivery was logged as
`webhook: ignoring undefined`. Unleashed's docs show `eventType`, but the live API uses PascalCase
elsewhere (its own subscription listing returns `EventTypes`), so the handler now reads both. A
delivery with no readable event type logs a warning with its field names, never its values, so the
next mismatch shows up in a day, not two months. Whether Unleashed sends `product.updated` for an
attachment at all is unconfirmed, so the sweep below does not rely on it.

`imageDriftSweep` runs nightly at 03:00 AEST. It reads the whole Unleashed catalogue, every SKU and
every product's `custom.unleashed_media` state, and syncs a product when:

- an image Unleashed lists (default first, capped at `MAX_SYNCED_IMAGES`) is in no state entry on
  its Shopify product, from any sibling code; or
- with `DELETE_REMOVED_MEDIA` on, an entry this code owns points at an image Unleashed dropped.

It goes through the ordinary sync, so every guard above still applies and `DRY_RUN` is honoured.
Skipped: obsolete, image-less (the last-image path handles those), unmatched and ambiguous codes,
and pages already at `MAX_MEDIA_PER_PRODUCT` with nothing of this code's to free a slot. At most
`IMAGE_DRIFT_MAX_SYNCS` (50) syncs per run inside an 8-minute budget; the rest wait a night. Each
drifted product is logged as a warning, because it means the webhook and reconcile both missed it.

```bash
node scripts/sync-cli.js --drift            # read-only list
node scripts/sync-cli.js --drift --apply    # sync each one
```

### The last image

Deleting the *last* image a product has is a different problem from deleting one of several.
`syncUnleashedProduct` used to return `no_images` **before its first Shopify call**, so nothing
happened at all: no detach even with `DELETE_REMOVED_MEDIA=true`, no state rewrite, no note, and
`no_images` is not a reported outcome. The picture stayed on the website in silence.

It cannot simply act on an empty `Images[]`, because a transient Unleashed fault returning products
with their images stripped is, from inside one product, indistinguishable from a deliberate
deletion — and getting it wrong takes *every* photograph off a live product. So the decision is
made from the run, not the product:

1. Products with no images are **held back** during the walk rather than skipped.
2. When the walk ends, the run checks its own evidence: did at least
   `EMPTY_IMAGES_CORROBORATION_MIN` (5) **other** products come back carrying images? If so the
   feed is demonstrably returning image data, and the empty ones are empty on purpose.
3. Usually it did not — a ten-minute window routinely holds a couple of dozen products and none
   with photos (a live pass: 35 scanned, 4 with images; the next, 26 scanned, 0). Waiting for the
   window to corroborate would mean never removing anything, because a product that is not
   modified again drops out of the window and stops being visited at all. So the run asks the
   catalogue directly instead: **one unfiltered page**, no `modifiedSince`. Products carrying
   images there prove Unleashed is serving image data right now, which is the only thing that
   needs proving. One extra request, only on runs that saw an empty list.
4. Only then are they synced, and only through the ordinary plan — so every existing guard still
   applies. Media a sibling code still points at is not touched, media this service never added is
   not touched, and nothing comes off unless `DELETE_REMOVED_MEDIA` is on.
5. At most `EMPTY_IMAGES_MAX_PER_RUN` (200) image-less products are checked against Shopify in one
   run. Most of the catalogue has no photographs and never did, so most of these lookups find
   nothing to do; a ten-minute window never comes close to the cap, but `--all` walks thousands and
   two Shopify calls apiece would spend the whole function timeout. What the cap drops is logged
   and picked up by the next run.
6. If neither the window nor the probe can vouch for the feed — including when the probe itself
   throws — nothing is touched and the run says so in the log. A probe that cannot be taken is
   never read as confirmation.

The webhook path never corroborates — one delivery is not evidence about the feed — and leaves
image-less products to the next scheduled pass. `--sku` **does**: a person naming one product code
is the corroboration, which makes

```bash
node scripts/sync-cli.js --sku <CODE>
```

the way to clear a product whose last image was deleted.

### The duplicate watch

A second writer putting its own copy of a photograph on a product is invisible from inside this
service: the sync completes, the images are correct, and one extra file sits on the page quietly
eating a cap slot. That is how the 9KDP663-1 duplicate survived months, and how 1,197 more
accumulated. So it is watched from two directions:

| | covers | cost | verdict |
| --- | --- | --- | --- |
| **daily**, inside the existing verification pass | only the products it synced that day | **free** — the media and state are already fetched | WARN when a copy this sync did not add is found |
| **weekly**, `weeklyDuplicateAudit` | the whole store | one sweep, its own 10-minute budget | WARN while anything is duplicated |

The daily number is a **floor, not a total**, and the email says so. A second writer can add a copy
to a product Unleashed has not changed, and the daily pass only visits products Unleashed *has*
changed — so the weekly census is the number to trust. Both emit the same `image-sync-duplicates.csv`
format, so they can be diffed directly.

Only **foreign** duplicates — groups holding a copy no state entry owns — move the daily verdict. A
product whose Unleashed images include two byte-identical files uploads both (dedup happens against
the Shopify page, not within one product's own `Images[]`), producing a duplicate on every run
forever. Those are counted and listed but never warned about; warning daily on a self-inflicted
steady state is how a report earns an inbox filter.

Neither job ever writes. `dailyReport` forces `DRY_RUN`, `weeklyDuplicateAudit` passes `apply: false`
as a literal — there is deliberately no app setting that could turn a reporting job into a writer.
Repair stays a human act, taken *after* confirming the other writer is off; auto-repairing against a
live second writer would just fight it in a loop on a customer-facing product.

### Finding duplicates that already exist

```bash
node scripts/sync-cli.js --duplicates --csv reports/duplicates.csv   # read-only
node scripts/sync-cli.js --duplicates --apply                        # detaches
```

Detection is exact and free: Shopify returns `thumbhash`, its own perceptual digest, alongside the
file size, so two media holding the same picture are identifiable without downloading anything.
Each duplicate group is classified by what can safely be done:

- **mixed** — one hand-uploaded copy plus one this sync added. `--apply` detaches the copy the sync
  added and keeps the other, which the next run re-adopts by content.
- **all managed** — sibling Unleashed codes each holding their own copy of one photograph.
  `--apply` keeps the first copy and detaches the rest; those codes re-adopt the survivor.
- **all unmanaged** — uploaded by hand more than once. Reported only; this sync did not create
  them and does not remove media it never added.

Nothing is deleted — `fileUpdate` removes the reference, and the file stays in Shopify's library.

### Guarantees

- **Media this service did not add is never removed, detached or replaced.** Only entries in
  `custom.unleashed_media` are ever candidates for removal.
- Removal additionally requires `DELETE_REMOVED_MEDIA=true` (**off by default in code; on in
  production since 2026-08-21**). When off, an image dropped in Unleashed stays in Shopify.
- Either way the product reports as `retained` — deliberately not `synced` or `unchanged`, both of
  which the daily report drops as noise. That filter is why a deleted image could sit on the live
  site unnoticed: the note explaining it existed, and nothing carried it to anyone.
- **A product whose Unleashed image list drops to zero is only acted on once the run corroborates
  that the feed is sound.** See [The last image](#the-last-image).
- Removal **detaches** the file from the product (`fileUpdate` + `referencesToRemove`); it does
  not delete the file from Files.
- Reordering is **skipped** when the product has any media this service didn't add, so a hero
  image someone deliberately positioned is never pushed down.
- Re-running is safe. Every decision is a diff against live Shopify state, so duplicate webhook
  deliveries and overlapping reconcile windows are no-ops.

### Many Unleashed products → one Shopify product

On this store, alloy and size are Shopify **variant options**, so several Unleashed
products routinely resolve to a single Shopify product. Confirmed live: `18K101-3`, `-4`,
`-5`, `-6`, `-7` and `-10` all resolve to `gid://shopify/Product/8225786200217`.

Those siblings therefore **share one `custom.unleashed_media` metafield**, so every entry
records the `productCode` that created it:

```json
{ "version": 1, "syncedAt": "…", "managed": [
  { "url": "https://unlappcdn…/d40d…png", "mediaId": "gid://shopify/MediaImage/368…",
    "origin": "synced", "isDefault": true, "productCode": "18KBA15858X48" }
]}
```

Consequences, all enforced in `planMediaChanges`:

- An image is **resolved** against entries from any product code — if a sibling already put
  that file on the product, it is reused rather than uploaded twice.
- Only entries owned by the **current** product code are detach candidates. Without this,
  syncing `-4` would detach `-3`'s image and the siblings would destroy each other's images
  on alternate runs.
- Writing state **preserves** sibling entries instead of overwriting them.
- Reordering is skipped when a sibling owns media here, otherwise each sibling would shove
  its own images to the front on every run.

**Open question for the business:** `MAX_SYNCED_IMAGES` is 5 *per Unleashed product code*.
A Shopify product grouping 6 Unleashed products can therefore accumulate up to 30 media.
If the intent is 5 per *Shopify product*, that needs a different rule — see Known limits.

## Setup

### 1. Unleashed API credentials

Unleashed → **Integration → Unleashed API Access** → API ID and API Key.
→ `UNLEASHED_API_ID`, `UNLEASHED_API_KEY`

### 2. Shopify custom app

Shopify admin → **Settings → Apps and sales channels → Develop apps → Create an app**.
Admin API scopes required:

| Scope | Used for |
|---|---|
| `read_products`, `write_products` | find product by SKU, append media, reorder, write the state metafield |
| `read_files`, `write_files` | detach media from a product (`fileUpdate`) |

Install the app, reveal the **Admin API access token** (`shpat_…`) → `SHOPIFY_ADMIN_TOKEN`.

> `write_files` is easy to miss, because everything the sync does day to day runs on
> `write_products` alone — only removal needs it. Without it `--duplicates --apply` and
> `DELETE_REMOVED_MEDIA=true` fail with `ACCESS_DENIED` on `fileUpdate` and change nothing.
> Check what the live token actually has before assuming:
>
> ```bash
> curl -s -X POST "https://$SHOPIFY_STORE_DOMAIN/admin/api/2026-07/graphql.json" \
>   -H "X-Shopify-Access-Token: $SHOPIFY_ADMIN_TOKEN" -H 'Content-Type: application/json' \
>   -d '{"query":"{ currentAppInstallation { accessScopes { handle } } }"}'
> ```
>
> Adding a scope to an installed custom app means **reinstalling it and reissuing the token**,
> so remember to update `SHOPIFY_ADMIN_TOKEN` in both `local.settings.json` and the Azure app
> settings.

### 3. Turn off image sync in Unleashed's own connector

**Required, or the two will fight.** Unleashed → **eCommerce Hub → Shopify → Configure →
Product Synchronization → Advanced Settings** → turn the product **image** toggle off. Leave the
rest of product sync alone.

### 4. Local run

```bash
cp local.settings.json.example local.settings.json   # then fill in the secrets
npm install

node scripts/self-test.js                            # offline logic checks, no credentials needed

node scripts/sync-cli.js --sku 9KCH37145CM --dry-run # prove one product, write nothing
node scripts/sync-cli.js --sku 9KCH37145CM           # then for real
node scripts/sync-cli.js --since 2026-07-01 --limit 25
node scripts/sync-cli.js --all                       # whole catalogue backfill
```

`local.settings.json` is gitignored. Never commit a token.

### 5. Deploy to Azure

```bash
brew install azure-cli azure-functions-core-tools@4
az login

RG=searay-func-rg
APP=searay-unleashed-sync
STORAGE=searayunleashedsync          # 3-24 chars, lowercase alphanumeric only

az storage account create -n $STORAGE -g $RG --sku Standard_LRS
az functionapp create -g $RG -n $APP \
  --storage-account $STORAGE \
  --consumption-plan-location australiaeast \
  --runtime node --runtime-version 22 --functions-version 4 --os-type Linux

az functionapp config appsettings set -g $RG -n $APP --settings \
  UNLEASHED_API_ID="…" UNLEASHED_API_KEY="…" \
  SHOPIFY_STORE_DOMAIN="for-discovery.myshopify.com" SHOPIFY_ADMIN_TOKEN="shpat_…" \
  MAX_SYNCED_IMAGES=5 DELETE_REMOVED_MEDIA=false REORDER_MEDIA=true DRY_RUN=false

func azure functionapp publish $APP
```

### Deploying without Core Tools

`func azure functionapp publish` is the supported path and does the right thing. If Core Tools is
not installed, the same result is reachable with `az` alone — `func` only uploads a package and
points the app at it. Note that `az functionapp deployment source config-zip` is **not** an option
here: SCM basic publishing credentials are disabled on this app, so Kudu ZipDeploy returns 401 and
Azure records no deployment at all.

```bash
# Package: exactly host.json, package.json, package-lock.json, src/ and node_modules/ at the root.
# No scripts/, no dotfiles at the root. With node_modules from `npm ci --omit=dev` the
# deployed package carries ~6,150 entries (29 Sep 2026).
NAME="$(date -u +%Y%m%d%H%M%S)-$(uuidgen | tr 'A-Z' 'a-z').zip"
KEY=$(az storage account keys list -g $RG -n $STORAGE --query "[0].value" -o tsv)

az storage blob upload --account-name $STORAGE --account-key "$KEY" \
  -c function-releases -n "$NAME" -f "$NAME"

SAS=$(az storage blob generate-sas --account-name $STORAGE --account-key "$KEY" \
  -c function-releases -n "$NAME" --permissions r --expiry 2036-08-21T00:00:00Z --https-only -o tsv)

# Read the blob through the SAS BEFORE pointing the app at it. A bad URL here is a
# dead app, and the host reports it only as a short function list.
curl -s -o /dev/null -w '%{http_code}\n' -r 0-1 "https://$STORAGE.blob.core.windows.net/function-releases/$NAME?$SAS"

az functionapp config appsettings set -g $RG -n $APP \
  --settings "WEBSITE_RUN_FROM_PACKAGE=https://$STORAGE.blob.core.windows.net/function-releases/$NAME?$SAS"
```

Confirm it took: `az functionapp function list -g $RG -n $APP --query "length(@)"` must report **11**,
and Application Insights should show the next `reconcileMedia` run within 10 minutes.

Secrets belong in app settings (or Key Vault references) — never in the repo, and never in
anything the theme renders.

### 6. Register the webhook (after deploying)

```bash
node scripts/register-webhook.js \
  https://searay-unleashed-sync.azurewebsites.net/api/unleashed/product-webhook
```

Copy the returned `signatureKey` — **shown once** — into the app setting
`UNLEASHED_WEBHOOK_SIGNATURE_KEY`. Until it is set, the endpoint rejects every delivery.

## Endpoints and schedule

| Function | Trigger | Purpose |
|---|---|---|
| `unleashedWebhook` | `POST /api/unleashed/product-webhook` (anonymous, HMAC-verified) | near-real-time sync on `product.created` / `product.updated` |
| `reconcileMedia` | timer, every 10 min | re-reads the last `RECONCILE_LOOKBACK_MINUTES` — covers dropped deliveries and downtime |
| `backfillMedia` | `GET|POST /api/unleashed/backfill` (function key) | operator runs: `?sku=`, `?since=YYYY-MM-DD`, `?all=true`, `&limit=`, `&dryRun=true` |
| `dailyReport` | timer, 22:00 UTC (08:00 AEST) | verifies the last day's changes every day, and the last 7 days on Monday. Emails a warning or alert the day it happens; a healthy `[OK]` summary is emailed on Monday only |
| `weeklyAudit` | timer, Sun 22:30 UTC (Mon 08:30 AEST) | whole-catalogue audit: products whose images can never reach the site |
| `weeklyDuplicateAudit` | timer, Sun 23:00 UTC (Mon 09:00 AEST) | whole-store duplicate census: the same picture on one product twice |
| `weeklyMissingImages` | timer, Sun 23:30 UTC (Mon 09:30 AEST) | emails the office the products created in Unleashed in the last 12 months that have no image ([Products without images](#products-without-images)) |
| `shopifyOrderWebhook` | `POST /api/shopify/order-webhook` (anonymous, HMAC-verified with `SHOPIFY_WEBHOOK_SECRET`) | creates the Unleashed sales order for a new website order ([Website orders](#website-orders-shopify--unleashed), `SYNC_SHOPIFY_ORDERS`) |
| `orderSync` | timer, every 5 min | catch-up for the order webhook: any website order from the last `ORDER_SYNC_LOOKBACK_HOURS` not yet in Unleashed is created; held orders are retried on every pass, however old, until they are created or cancelled. No-op until the setting is `true` |
| `customerUpkeep` | timer, every 15 min | undoes what the Shopify connector does to Unleashed customers on a website order: puts back wiped Notes ([Customer notes guard](#customer-notes-guard), `GUARD_CUSTOMER_NOTES`), then copies City into an empty Suburb ([Customer suburb fill](#customer-suburb-fill), `FILL_CUSTOMER_SUBURB`). Each part is a no-op until its setting is `true` |
| `newArrivals` | timer, 18:15 UTC (04:15 AEST) | keeps the New Arrivals collection to products created in Unleashed in the last six months ([New Arrivals](#new-arrivals), `SYNC_NEW_ARRIVALS`). No-op until the setting is `true` |
| `imageDriftSweep` | timer, 17:00 UTC (03:00 AEST) | syncs every product whose Unleashed images differ from what Shopify received, whatever `LastModifiedOn` says ([Images Unleashed never reports](#images-unleashed-never-reports)) |
| `weeklySpecials` | timer, Sun 18:30 UTC (Mon 04:30 AEST) | picks This Week Specials, 12 per category, and emails the office ([This Week Specials](#this-week-specials), `SYNC_WEEKLY_SPECIALS`). No-op until the setting is `true` |

### New Arrivals

The `new-arrivals` collection is products **created in Unleashed in the last six months that are
in stock** (Christina, 2026-10-02). It replaced a hand-picked collection, which is kept as a backup at
`/collections/new-arrivals-hand-picked-old`.

Shopify cannot tell a product's age: every product was re-created there by the 31 Aug 2026 reload,
so Shopify's created date is the reload date for all of them. The Unleashed `CreatedOn` is the real
one. Products from the original March 2024 Unleashed import all carry 1 Mar 2024.

- **The tag.** The timer reads every Unleashed product modified since the cutoff (a product is never
  modified before it was created, so none is missed), keeps the non-obsolete ones created since,
  matches them to Shopify by variant SKU and keeps the `new-arrival` tag on exactly those products.
  A product with several variants dates from its newest code.
- **In stock.** The collection itself is smart: tag `new-arrival` AND inventory greater than 0. Stock
  moves products in and out on its own, every time the Unleashed stock export runs.
- **Order.** The collection is sorted manually and the timer puts it newest first. A product that
  comes back into stock between runs sits at the end until the next run. If someone switches the
  sort in Shopify admin, the timer leaves the order alone.
- **Drafts** are tagged too (the services such as CAD, Air Freight), but drafts never show on the
  website.
- **Guards.** A walk that stops short of the last Unleashed page throws, and a run that would untag
  more than half of the tagged products (and at least 10) holds the removals back and logs it. Both
  protect against a short read emptying the collection.

```bash
node scripts/new-arrivals-cli.js                # report only
node scripts/new-arrivals-cli.js --apply        # tag, untag, order
node scripts/new-arrivals-cli.js --apply --force  # also make removals the guard held back
```

### This Week Specials

The `sale` collection, titled **This Week Specials**, is 48 pieces a week: 12 each of chains &
bracelets, earrings, rings and pendants (rules from the office, 2026-10-07, 2026-10-08 and 2026-12-07).

Unleashed's sales start in March 2024, so until March 2028 "48 months without a sale" means no sale on
record. The "in Unleashed for longer than" check stays at 24 months for every supplier: at 48, no product
would pass it.

- **Qualifies:** on the website, at least one whole piece in warehouse `WH` ("1. Warehouse"; half an
  earring pair is 0 on Shopify, so it never shows), and in Unleashed for
  longer than 24 months. Every one of its codes comes from a supplier not in
  `WEEKLY_SPECIALS_CURRENT_SUPPLIERS`; "Unknown" and no supplier count as not current.
  Nothing **related** sold in the last 24 months, or 48 months for stock from
  `WEEKLY_SPECIALS_LONG_UNSOLD_SUPPLIERS` (office, 2026-12-07) (Unleashed `DaysSinceLastSale`, all warehouses).
  Related means the same bin location in `WH`, which covers other lengths, sizes and alloys of a design
  (bin `FSY050` holds the 9k and 18k Franco chains in every length). A product with no bin is related to
  the other lengths and sizes of its design code. The category comes from the Shopify product type, the
  same words the four category collections use. Priced over `WEEKLY_SPECIALS_MIN_PRICE` ($80) on the
  website: the dearest in-stock variant's Shopify price must be more than that.
- **Which are picked:** oldest landed first. "Landed" is the latest purchase order receipt in Unleashed. Stock
  from the March 2024 Unleashed setup has no purchase order. It landed before every receipt, so it goes
  first and shows as "before Mar 2024". Ties go to the longest time since anything related sold. Any
  remaining ties are shuffled once a week (weeks start Monday 00:00 AEST), so the collection changes
  each Monday. One product per bin is picked.
- **Collection order:** most expensive first, by that variant's Shopify price.
  Shopify takes minutes to move retagged products in and out, and a product that arrives after the
  ordering sits at the end. So the job checks the collection every 20 seconds until it holds exactly the
  picks, for at most 5 minutes, then orders it. If it is still updating then, it orders what is there and
  the run log says so; the next run puts it right.
- **Free shipping:** the collection description offers code `SPECIALSHIP`, a Shopify free shipping code
  on orders over $80. Shopify Basic cannot limit a shipping code to carts holding a special (that needs
  a Shopify Function, and custom apps with Functions need Plus), so the $80 minimum stands in: every
  special costs more than that.
- **Email:** the picks go to `EMAIL_TO` every Monday as `this-week-specials.csv`. A category with fewer
  than 12 qualifying products makes the email a WARN.
- **The tag and the collection.** The timer moves the `weekly-special` tag onto the picks and off last
  week's. The collection is smart: tag `weekly-special` AND inventory greater than 0, sorted
  manually, so a piece that sells mid-week drops off and the timer sets the order.
- **Featured only:** prices are not changed.
- **Guard:** if nothing qualifies at all, that is taken as a failed read and last week's specials stay.

```bash
node scripts/weekly-specials-cli.js                  # report only
node scripts/weekly-specials-cli.js --csv            # also write the picks CSV to reports/
node scripts/weekly-specials-cli.js --apply          # tag, untag, order
node scripts/weekly-specials-cli.js --apply --email  # and send the office email
```

### Customer suburb fill

Unleashed's Shopify connector creates and updates Unleashed customers from Shopify orders
(the hub's **Customer Synchronization** toggle). Shopify's Australian address form labels its
`city` field "Suburb", and the connector writes that value into the Unleashed **City** field,
leaving **Suburb** empty. Every hand-entered Unleashed address uses Suburb, so Shopify-sourced
customers end up with their suburb in the wrong column. The hub offers no field mapping for
addresses, so this cannot be fixed with a setting.

The fill copies City into Suburb wherever Suburb is empty and City is not. City is left as it
was. Nothing else on the record is touched: the update sends the whole customer back exactly as
it was read, minus the read-only timestamp fields, because the API does not say which omitted
fields survive an update and which are blanked. After each write the record is re-read; the
outcome is `filled` only if every Suburb is now present, and any other top-level field that
changed is named in the log with a warning.

The connector re-writes the Postal address on every new Shopify order and blanks Suburb again,
which is why this is a timer and not a one-off backfill.

```bash
node scripts/customer-suburb-cli.js --all                      # report only, nothing written
node scripts/customer-suburb-cli.js --all --csv reports/suburb.csv
node scripts/customer-suburb-cli.js --code DAR001 --apply       # one customer, verified after write
node scripts/customer-suburb-cli.js --all --apply               # backfill
```

The CLI's `--apply` writes regardless of `FILL_CUSTOMER_SUBURB`; `DRY_RUN=true` blocks both.

### Customer fields restore

One-off repair, kept because the shape (export in, whole record out, nothing overwritten) is the
right one for the next time a field goes missing. On 2026-10-07 a partial-body customer update from
the attribute sync app blanked every field it did not send on 628 customers: Sales Person, Tax
Code/Rate, Discount, Default Warehouse, Delivery Method, Sales Group (the UI's Billing Type), GST
number, bank details, credit limit and Notes. The Notes came back from the notes guard's snapshot
(above). The rest come from a Customers export taken from the Unleashed **sandbox**, which was a copy
of production as at 2 Oct 2026.

The CLI maps export columns to API fields (`CUSTOMER_RESTORE_COLUMNS`), turns a salesperson
"Name: email" into the Guid other production customers carry, a warehouse code into its Guid, a
percentage discount into the API's fraction and a tax code into its rate, and writes a field **only
where production holds nothing**. A production value that differs from the export is listed as
`kept`, never overwritten, because it may have been typed since. Every write sends the whole record,
re-reads it and reports any unplanned field that moved.

```bash
node scripts/customer-fields-restore-cli.js --export reports/customers-sandbox-export-2026-10-09.csv --codes codes.txt          # preview CSV, nothing written
node scripts/customer-fields-restore-cli.js --export reports/customers-sandbox-export-2026-10-09.csv --code AJ027 --apply       # one customer, verified
node scripts/customer-fields-restore-cli.js --export reports/customers-sandbox-export-2026-10-09.csv --codes codes.txt --apply  # the lot; re-running is harmless
```

### Customer notes guard

On every website order the connector also copies the Shopify customer's `note` into the Unleashed
customer's **Notes**, and it does so when the Shopify note is blank. Searay keeps trading terms and
quoted prices in that box, so a first website order from a trade customer wipes them. Reproduced by
Jian on 21-22 Sep 2026: MB712 (Shopify `price@searay.net.au`) had a test note, web orders #3180,
#3181 and #3185 went through, and the Notes came back empty. Addresses on the **Physical** tab are
not touched; the **Postal** address is replaced by the Shopify one. The hub has no per-field
setting, only Customer Sync on or off.

The guard keeps a snapshot of every customer's Notes in the private `customer-notes` container of
the Function App's storage account (`snapshot.json`, plus `history/YYYY-MM-DD.json` as a daily
restore point). Each run reads the customers modified since the previous run (less 30 minutes of
slack) and, per customer:

| Seen | Done | Outcome |
|---|---|---|
| new or edited text | recorded; the replaced text is kept as `previous` | `recorded` |
| text replaced by different text **and** a web order since the last run | kept, flagged in the log; the old text is kept as `previous` | `replaced_with_web_order` |
| blank where the snapshot has text **and** a web order since the last run | the snapshot's text is written back, record re-read to confirm | `restored` |
| blank where the snapshot has text, **no** web order | a person cleared it: left blank, text kept in the snapshot | `cleared` |

A web order is a sales order with `CreatedBy = Shopify` (numbers `web#NNNN`); Unleashed records
the same user on connector and API customer edits, so `LastModifiedBy` cannot tell them apart. A
restore that fails, or is held back by `DRY_RUN`, stays `pending` in the snapshot and is retried
with its original window on every run until it lands. The first run is a baseline: it records
text and restores nothing. It was taken by hand on 28 Sep 2026 (768 of 1,440 customers had notes).

The guard runs before the suburb fill in the same timer, because the fill writes the whole record
back, Notes included, as it read it.

```bash
export NOTES_STORAGE_CONNECTION="$(az storage account show-connection-string -g searay-func-rg -n searayunleashedsync -o tsv)"
node scripts/customer-notes-cli.js --report                     # what the next run would do; writes nothing
node scripts/customer-notes-cli.js --code MB712 --apply         # one customer
node scripts/customer-notes-cli.js --restore MB712 --apply      # snapshot text back, web order or not
node scripts/customer-notes-cli.js --export reports/notes.json  # local copy of every customer's notes
```

### Website orders (Shopify → Unleashed)

The eCommerce Hub's order import and its Customer Synchronization are one feature: on every
website order the hub creates the sales order **and rewrites the Unleashed customer** from the
Shopify one — blank Notes over trading terms, the Postal address with the full state name, the
suburb in City. The hub offers no order-import-off switch short of closing the shop (which also
stops product and stock sync), and Unleashed does not allow the customer on a sales order to be
changed once it exists, so "import against one web customer and re-assign" is not possible either.
This service creates the sales orders itself and never touches a customer record.

What it creates is what the hub created, checked line for line against the hub's own untouched
output on web#3234, web#3225 and web#3195 (26 Oct 2026):

| Shopify | Unleashed |
|---|---|
| order `#3234` | `web#3234`, CustomerRef `Website Order #3234`, order note in Comments, Shopify order id in SourceId |
| chain (Unleashed unit of measure **Weight**), quantity 2 | **two lines**, OrderQuantity = grams (the variant weight), UnitPrice = Unleashed's per-gram price when it explains the website price, else website price ÷ grams — so each piece is weighed and corrected on its own line |
| anything sold each, quantity 5 | one line, OrderQuantity 5 |
| AIOD tier discount, a discount code | the line's DiscountRate (a whole percentage when it reproduces the cents) |
| shipping | a `FREIGHT` line at the shipping price, title in Comments |
| delivery address | DeliveryName `Company - Person`, Suburb = Shopify suburb, Region = the abbreviation (`VIC`), City empty — the office's own style |
| status | `ORDER_SYNC_STATUS`, `Placed` like the hub; warehouse `WH`; tax `G.S.T.`; the customer's sales group and salesperson |

**The customer is chosen, never created or edited.** In order:

1. the Shopify customer's **Unleashed customer code** field (`custom.unleashed_customer_code`,
   editable on the customer page in Shopify admin once `--ensure-definition --apply` has run);
2. the one active Unleashed customer whose `Email` is the order's email;
3. the one active Unleashed customer with a contact carrying that email.

Two customers with the same email (24 emails are shared, mostly `lucy@`/`info@`/`ron@searay`
placeholders), or none, means the order is **held, not guessed**: nothing is created, the office is
emailed once with the Shopify email and company, and the order is retried every five minutes until
the office fills in the code on the Shopify customer, adds the email to the Unleashed customer, or
names the code on the CLI. A SKU missing from Unleashed holds the order the same way. Cancelled
and test orders are skipped. Before every create the number `web#NNNN` is looked up in Unleashed,
so a webhook retry, a timer overlap or a lost state file cannot make a second order.

`--seed-mapping` fills the code field from history: every web order the hub created ties a
Shopify order number to an Unleashed customer, and the Shopify order ties it to a customer id;
the most recent order's customer wins, and a customer already carrying a different code is listed
and left alone. The hub kept its own link table — PP852's Unleashed email is `office@` while its
orders arrive from `craigieburn@` — which is why email alone is not enough and the seed matters.

```bash
node scripts/order-sync-self-test.js                                 # the line rules, no network
node scripts/order-sync-cli.js --compare 3234                        # our plan next to the hub's web#3234, line by line
node scripts/order-sync-cli.js --order 3236                          # what would be created for #3236
node scripts/order-sync-cli.js --order 3236 --customer KJ599 --apply # create it, naming the customer
node scripts/order-sync-cli.js --since 48h                           # one timer pass, dry run
node scripts/order-sync-cli.js --ensure-definition --apply           # show the code field on Shopify customer pages
node scripts/order-sync-cli.js --seed-mapping --csv reports/customer-mapping.csv   # preview; add --apply to write
node scripts/order-sync-cli.js --map 5141779349657 PP852 --apply    # one customer by hand
node scripts/register-shopify-order-webhook.js https://searay-unleashed-sync.azurewebsites.net/api/shopify/order-webhook
```

The Shopify custom app (**UnlShopSync**) needs `read_orders`, `read_customers`, `write_customers`
(the code field) and, for seeding from orders older than 60 days, `read_all_orders`. Deliveries
are signed with that app's API secret key: `SHOPIFY_WEBHOOK_SECRET`.

**Shadow run.** `SYNC_SHOPIFY_ORDERS=true` with `ORDER_SYNC_SHADOW=true` runs the timer beside the
hub for the trial week: every pass plans each new website order, looks up the `web#NNNN` the hub
created, and records a verdict per order (`same`, `edited` when the office has already re-weighed a
line, `different`, `not-planned` when the customer could not be chosen). Nothing is written to
Unleashed, no email goes to the office, and the webhook only acknowledges deliveries.
`node scripts/order-sync-cli.js --shadow-report` prints the tally; `--shadow 72h` runs one pass by
hand. Unlike `DRY_RUN`, shadow mode leaves the image sync running.

**Cutover (done 6 Nov 2026).**

1. Hub → Shopify → Configuration: **Customer Synchronization off**; **Shopify Order Status = Paid**.
   Website orders are trade orders paid on invoice and stay `Pending` in Shopify (1 of 402 since
   January was ever marked Paid), so the hub imports nothing. `Fulfilled` is not a safe choice: the
   office marks every website order fulfilled in Shopify by hand. A duplicate `web#NNNN` would be
   refused by Unleashed anyway (order numbers must be unique on create). Product and stock sync stay on.
2. `ORDER_SYNC_SHADOW=false`. The 5-minute timer creates the orders. The notes guard keeps running
   as a backstop.
3. Optional, for near-instant import: set `SHOPIFY_WEBHOOK_SECRET` (the custom app's API secret key)
   and run `scripts/register-shopify-order-webhook.js`. Not set up at cutover.

**Rollback.** Hub → Shopify Order Status back to **Authorized** and Save, then `ORDER_SYNC_SHADOW=true`.
The hub imports any website order from the last month that is not in Unleashed yet.

### Why the daily report exists

A broken sync looks exactly like a quiet day: no errors, no output, nothing on
the storefront. Every bug found during the first backfill produced a
clean-looking result while doing the wrong thing.

So the daily job re-checks the last 24 hours **in dry-run mode**. The webhook and
the 10-minute timer should already have handled all of it, so anything still
pending is evidence the live sync is failing or falling behind. `dryRun` is
forced on in that function regardless of the app setting — a reporting job must
never become a second writer.

| Signal | Verdict |
|---|---|
| any product errored | **alert** |
| pending > `PENDING_WARN_THRESHOLD` | **warn** — live sync is behind or broken |
| no Unleashed changes in 24h **and** none in `ZERO_ACTIVITY_PROBE_DAYS` days | **alert** — the sync has stopped seeing Unleashed |
| no changes in 24h but some within the probe window | OK — a quiet day, stated as such |
| unmatched SKUs, capped images | reported, never alerts — these are steady-state facts, and a daily alert on them trains everyone to ignore the report |

Every count in that email is backed by a named list. Under the summary table the
report names each product behind the pending, unmatched, ambiguous, capped and
failed counts — worst outcome first, with the number of images at stake, the
Unleashed description, and why the sync reached that conclusion. The first 40
rows appear in the email body (`DAILY_INLINE_LIMIT`); the complete list rides
along as `image-sync-detail.csv`.

This happens on a **healthy** report too. An OK verdict routinely carries a few
pending, unmatched and capped products, and printing only the counts meant the
answer to "which SKUs?" was in Application Insights, which is not where anyone
was going to look.

The check runs every day, but a healthy result is only **emailed on Monday at 08:00 AEST**
(`OK_REPORT_WEEKDAY`), and Monday's check looks back **7 days** (`WEEKLY_LOOKBACK_HOURS`) so that
one email covers the week. A warning or alert is emailed the day it happens, and every day's summary
still reaches Application Insights whether or not it was emailed. Seven "nothing outstanding"
emails a week were being read as noise. The cost is that the email is no longer a daily
heartbeat: if the function app itself stops, the first sign is a Monday with no email.

A week does not fit the 10-minute function timeout one product at a time: 587 products took 454s
on 2026-09-29. The report checks `REPORT_SYNC_CONCURRENCY` (4) products at once — it only reads,
and the time is network wait — which brought a 529-product week to 101s. The live sync stays
sequential. If a week is ever too big even so, the check stops itself at `REPORT_SCAN_BUDGET_MS`
(7 min) and the email says it did not finish and the counts are a lower bound, rather than the host
killing it and no email arriving at all.

The two-window check on activity is the point. A silent 24 hours is ordinary —
weekends, holidays, a week nobody edits products — so alerting on it alone would
fire most weekends and be filtered to trash before a real outage arrived. A
catalogue this size going a **full week** without one modification is not
ordinary, and that is what actually distinguishes quiet from broken.

### Why the weekly audit exists

195 Unleashed products hold photographs that no shopper can ever see, because no
Shopify variant carries their product code as a SKU. The daily report cannot
find them: it only looks at the last 24 hours, so a product mismatched months ago
never comes back round. Left alone the list quietly rots.

The audit is a **set difference**, not a sync pass: it reads every Shopify
variant SKU once (~25 requests) and diffs the whole Unleashed catalogue in
memory. Asking Shopify per product would be thousands of requests and could not
finish inside a function timeout.

It separates the two cases, because they need different people:

- **likely SKU typos** (18 of them) — a near-identical Shopify SKU exists, e.g.
  `18KDSC10` against `18KDSC10W`, `9KC240-1` against `9KC240`. A one-character
  data fix; the email names the suggestion.
- **genuinely absent from Shopify** — the product needs creating, or it is not
  meant to be online at all.

The full list rides along as `unmatched-skus.csv` so it can be worked through in
a spreadsheet rather than retyped out of an email. Only products that actually
hold images are counted — a product with no photos has nothing stranded.

This one **warns rather than alerts**, every week, until the count reaches zero.
That is deliberate: it is a worklist, and carrying the count in the subject line
makes progress visible without opening anything.

Run it on demand with `node scripts/sync-cli.js --audit --csv reports/x.csv`.

### Products without images

Every Monday the office is emailed the products that still need a photo: those **created in
Unleashed in the last 12 months** (`MISSING_IMAGE_MONTHS`) that hold no image. Obsolete products
are left out, as are the codes in `MISSING_IMAGE_EXCLUDE_CODES` (service and freight lines). Age is the Unleashed creation date, because the 31 Aug 2026 reload gave every Shopify
product the same one.

Each product is marked with where it stands on the website, and the list is in this order, newest
first within each:

- **on website, no image** — a shopper sees a blank product now
- **on website, image added in Shopify only** — the page has a picture; only Unleashed lacks one
- **not on website** — no Shopify variant carries the product code

The first 40 are in the email body and the full list is attached as `products-without-images.csv`.
The fix is to upload the photo to the product in Unleashed; the sync puts it on the website. Like
the catalogue audit it **warns** every week until the count is zero, and it only reads.

Run it on demand with `node scripts/sync-cli.js --missing-images --csv reports/no-images.csv`.

### Email delivery

Reports go out through **Resend**, the same sender `searay-email-func` already
uses for backorder notifications, so there is one verified sending domain rather
than two. Set `RESEND_API_KEY` (a send-only key), `EMAIL_FROM` and `EMAIL_TO`.

Without a key the summary still reaches Application Insights — email is how the
report finds people, not the only place it exists, and a mail outage never
breaks the sync.

**Known limit:** this catches a sync that runs and misbehaves, and now also one
that has stopped seeing Unleashed. It still cannot catch a Function App that
stops running altogether — no run, no email, and nothing can alert on silence
from inside the thing that went silent. An availability alert in Application
Insights would close that last gap.

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request:

1. every module parses (`node --check`)
2. the 49 offline tests — no credentials, so CI never touches the live store
3. each Function module imports and registers cleanly, which unit tests don't cover
4. a credential guard: fails if a `shpat_`-style token or `local.settings.json`
   is ever committed. The repo is public, so a leaked key would be live the
   instant it is pushed.

The webhook route is anonymous on purpose: authenticity comes from the HMAC signature over
`{timestamp}.{body}`, which — unlike a key in the URL — cannot leak via logs or referrers.
Deliveries older than 5 minutes are rejected.

## Configuration

| Setting | Default | Meaning |
|---|---|---|
| `MAX_SYNCED_IMAGES` | `5` | ceiling on images pushed per Unleashed product |
| `MAX_MEDIA_PER_PRODUCT` | `5` | ceiling on TOTAL images on one Shopify product, counting media the sync did not add. Uploads beyond it are skipped and reported; nothing is ever removed to make room |
| `DELETE_REMOVED_MEDIA` | `false` | detach media this service added once Unleashed no longer lists it. **Live setting is `true`** — the code default stays `false` so a fresh deployment never removes anything before its metafields are trusted |
| `EMPTY_IMAGES_CORROBORATION_MIN` | `5` | products in one run that must still carry images before an empty `Images[]` is believed and acted on. Compile-time constant, not an app setting — see [The last image](#the-last-image) |
| `EMPTY_IMAGES_MAX_PER_RUN` | `200` | image-less products checked against Shopify in one run. Compile-time constant. Keeps `--all` from spending its timeout confirming that products with no pictures still have none |
| `REORDER_MEDIA` | `true` | order synced media default-first (skipped if manual media is present) |
| `DRY_RUN` | `false` | log the plan, change nothing |
| `RECONCILE_LOOKBACK_MINUTES` | `60` | timer window |
| `RECONCILE_MAX_PAGES` | `25` | page cap per run, a runaway guard. The catalogue is ~33 pages at the default `pageSize=200`, so raise it for a whole-catalogue pass; when the cap truncates a run it is logged, never silent |
| `RESEND_API_KEY` | — | send-only Resend key, shared with `searay-email-func`. Unset means reports log only |
| `EMAIL_FROM` | `Searay Image Sync <no-reply@searay.net.au>` | must be on a domain verified in Resend |
| `EMAIL_TO` | `info@`, `christina.l@`, `thongz0819@live.com` | comma-separated; changing recipients needs no redeploy |
| `DAILY_LOOKBACK_HOURS` | `24` | daily verification window |
| `WEEKLY_LOOKBACK_HOURS` | `168` | Monday's verification window — the week the one healthy email covers |
| `MISSING_IMAGE_MONTHS` | `12` | how far back, by Unleashed creation date, the weekly products-without-images email looks |
| `MISSING_IMAGE_EXCLUDE_CODES` | `RETURN-ITEM, Air Freight` | comma-separated product codes that email never lists (service and freight lines); setting it replaces the default list |
| `PENDING_WARN_THRESHOLD` | `5` | pending products tolerated before the daily report warns |
| `ZERO_ACTIVITY_PROBE_DAYS` | `7` | how far back a silent day is checked before it counts as a fault |
| `FILL_CUSTOMER_SUBURB` | `false` | let the 15-minute timer write Suburb on customer addresses. Off so a deploy never starts editing customer records by itself; the CLI's `--apply` ignores it |
| `SUBURB_LOOKBACK_MINUTES` | `60` | customer modification window the suburb timer re-reads |
| `SYNC_NEW_ARRIVALS` | `false` | let the daily timer keep the `new-arrival` tag and the New Arrivals order. Off so a deploy never starts tagging products by itself; the CLI's `--apply` ignores it |
| `NEW_ARRIVAL_MONTHS` | `6` | how recently a product must have been created in Unleashed |
| `NEW_ARRIVAL_COLLECTION_HANDLE` | `new-arrivals` | the collection the timer orders |
| `SYNC_WEEKLY_SPECIALS` | `false` | let the Monday timer pick This Week Specials, move the `weekly-special` tag and email the office. Off so a deploy never starts tagging products by itself; the CLI's `--apply` ignores it |
| `WEEKLY_SPECIALS_PER_CATEGORY` | `12` | picks in each of the four categories |
| `WEEKLY_SPECIALS_UNSOLD_MONTHS` | `24` | how long a product and everything in its bin must have gone without a sale |
| `WEEKLY_SPECIALS_MIN_PRICE` | `80` | a special's website price must be more than this many dollars |
| `WEEKLY_SPECIALS_WAREHOUSE` | `WH` | the warehouse the stock must be in, and whose bin locations relate products |
| `WEEKLY_SPECIALS_LONG_UNSOLD_SUPPLIERS` | `Divya, Inah Co Ltd - 9k CZ Huggies, Lotus` | Unleashed supplier names whose stock must have gone the longer time without a related sale. Setting it replaces the list |
| `WEEKLY_SPECIALS_LONG_UNSOLD_MONTHS` | `48` | that longer time |
| `WEEKLY_SPECIALS_CURRENT_SUPPLIERS` | `Forval, D.N. Jewels, DAUB A.D` | Unleashed supplier names Searay still buys from; their stock is never a special. Setting it replaces the list |
| `WEEKLY_SPECIALS_COLLECTION_HANDLE` | `sale` | the collection the timer orders |
| `SYNC_SHOPIFY_ORDERS` | `false` | let the 5-minute timer and the order webhook create website orders in Unleashed. Off so a deploy never starts creating sales orders by itself; the CLI's `--apply` ignores it |
| `ORDER_SYNC_SHADOW` | `false` | with `SYNC_SHOPIFY_ORDERS=true`, compare each planned order with the hub's `web#NNNN` and record a verdict instead of creating anything; the webhook only acknowledges. Trial-week setting |
| `SHOPIFY_WEBHOOK_SECRET` | — | the custom app's API secret key; `orders/create` deliveries are rejected without it |
| `ORDER_SYNC_PREFIX` | `web` | order number prefix, `web#3234` |
| `ORDER_SYNC_STATUS` | `Placed` | status the sales order is created with (`Parked` does not allocate stock) |
| `ORDER_SYNC_WAREHOUSE` | `WH` | warehouse on the sales order |
| `ORDER_SYNC_FREIGHT_CODE` | `FREIGHT` | product for the shipping line |
| `ORDER_SYNC_TAX_CODE` / `ORDER_SYNC_TAX_RATE` | `G.S.T.` / `0.1` | tax on the order |
| `ORDER_SYNC_LOOKBACK_HOURS` | `48` | how far back the timer looks for website orders not yet in Unleashed |
| `ORDER_SYNC_STORAGE_CONNECTION` | `AzureWebJobsStorage` | where `order-sync/state.json` (what was done per order, who was emailed) lives |

## Suggested rollout

1. `node scripts/self-test.js`, then `--sku <one product> --dry-run`, then for real. Check the
   product in Shopify admin.
2. `--since <today> --limit 25` to watch a small batch behave.
3. `--all` for the catalogue backfill, `DELETE_REMOVED_MEDIA=false` throughout.
4. Deploy, register the webhook, confirm the timer in Application Insights.
5. Only then consider `DELETE_REMOVED_MEDIA=true`, once the `custom.unleashed_media` metafields
   are populated and trusted. **Done on this store 2026-08-21**, after the 11 Aug cleanup verified
   all 3,399 products clean.

## Known limits

- **The 5-image cap is per Unleashed product code, not per Shopify product.** Where several
  Unleashed products share one Shopify product, the media count multiplies. Enforcing a true
  per-Shopify-product ceiling would need a rule for which codes win the slots.
- **Pre-existing images that no longer match are not cleaned up.** If an image was replaced in
  Unleashed after the old connector pushed it, the old file has a different filename, so it is
  neither adopted nor removed — it stays as unmanaged media. It must be deleted by hand in
  Shopify if unwanted.
- **Content adoption cannot stop a SECOND writer from duplicating.** It stops this service adding a
  copy of a picture already on the page. It cannot stop another integration adding its copy
  *afterwards* — whoever writes second creates the duplicate.

  A second writer is demonstrably active. Byte-identical copies of Unleashed photographs keep
  appearing under their **human** filenames (`9KDR704YSIZEM_1.png`) alongside the GUID-named copies
  this service uploads, on products this service manages, owned by no state entry.

  **What it is has not been established.** Ruled out as of 2026-08-05:

  | Suspect | Ruled out because |
  | --- | --- |
  | Unleashed's own connector | `Default Image → Product Image` is off, and it only ever covered a single default image — never the numbered `_1`/`_2` files |
  | `Syncio Multi Store Sync` | `for-discovery` is a **Source-only** store in Syncio: it pushes out to Speirs Jewellers and Quarter Carat and is not a destination, so Syncio never writes into it. The `syncio-hidden` tag on 79% of products is Syncio marking its own source catalogue, not evidence of inbound writes |
  | The legacy C# syncs (`UnlShopSkuSync`, `UnlShopProductLevelSync`) | no image or media handling in the code at all |

  The likeliest remaining explanation is **photographs being uploaded into Shopify by hand**: the
  filenames are exactly the ones the team uses in Unleashed, and at least one (`9KDR650Y-1SIZEO12.png`)
  was for a SKU that does not exist in Unleashed at all, which no Unleashed-driven job could produce.
  If so the remedy is a process one — put photos into Unleashed only and let this service place them.

  > Shopify logs **no event** and exposes **no creator field** for file uploads — not even for this
  > service's own — so a writer cannot be identified from the API. Timing is not evidence either:
  > this service's backfills are bursty and look every bit as "human" as a person clicking upload.
  > Attribution needs someone who knows the team's workflow, not more querying.
- **Duplicates already in Shopify are not repaired by the sync itself.** Content adoption stops new
  ones; the copies added before it existed are cleared with `--duplicates --apply`.
- **Two Unleashed images of one product that are byte-identical still both upload.** Deduplication
  happens against what is on the Shopify page, not within a single product's own `Images[]`.
- **Unmatched SKUs are reported, not fixed.** If no Shopify variant carries the Unleashed
  product code, the product is skipped with outcome `unmatched`. A code resolving to more than
  one Shopify product is skipped as `ambiguous`.
- Media stuck in Shopify's `FAILED` state is reported and left alone; delete it in Shopify to
  retry rather than having the sync loop on it.
- No cross-invocation deduplication of webhook events. It isn't needed — the sync is
  diff-based — but two deliveries for one product landing in the same second could both upload.
  The reconcile pass reports any duplicate that results.
- `modifiedSince` reflects **any** product change, not image changes specifically; Unleashed
  offers no image-level event. Products without images are skipped before Shopify is touched.
