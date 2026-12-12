import {
  LANDED_BEFORE_UNLEASHED,
  MS_PER_DAY,
  NO_SALE_ON_RECORD,
  SMART_COLLECTION_SETTLE_MAX_MS,
  SMART_COLLECTION_SETTLE_POLL_MS,
  SPECIAL_CATEGORY_ORDER,
  WEEKLY_SPECIAL_OUTCOME,
  WEEKLY_SPECIAL_TAG,
} from '../constants/index.js';
import { summarise } from './logger.js';
import { applyTagChanges, orderCollection, waitForCollection } from './newArrivals.js';
import { newArrivalCutoff } from './newArrivalsPlan.js';
import { byCode, landedDates, planWeeklySpecials, supplierSet } from './weeklySpecialsPlan.js';

const LABEL = 'weekly specials';

const toDay = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');

const describeSpecial = (change) => ({
  code: change.code ?? '',
  title: change.title ?? '',
  category: change.category ?? '',
  price: change.price ?? null,
  landed: change.landedMs ? toDay(change.landedMs) : LANDED_BEFORE_UNLEASHED,
});

/**
 * Picks this week's specials and moves the `weekly-special` tag onto them:
 * `config.weeklySpecialsPerCategory` products from each category, from stock
 * in the warehouse from a supplier not in `config.weeklySpecialsCurrentSuppliers`,
 * where nothing in the same bin has sold in `config.weeklySpecialsUnsoldMonths`
 * months (`config.weeklySpecialsLongUnsoldMonths` for stock from
 * `config.weeklySpecialsLongUnsoldSuppliers`), priced over `config.weeklySpecialsMinPrice`, oldest landed first.
 * Then orders the collection most expensive first.
 * The collection's own rule adds "in stock", so a piece that sells mid-week
 * drops off.
 *
 * `apply` is the write switch; `config.dryRun` wins over it.
 *
 * Before ordering, waits (checking every `settlePollMs`, at most `settleMaxMs`)
 * for the collection to hold exactly the picks, so late arrivals are ordered too.
 *
 * @param {{ unleashed: object, shopify: object, config: object, log: object, apply: boolean, force?: boolean, nowMs?: number, settlePollMs?: number, settleMaxMs?: number }} input
 */
export async function syncWeeklySpecials({
  unleashed,
  shopify,
  config,
  log,
  apply,
  force = false,
  nowMs = Date.now(),
  settlePollMs = SMART_COLLECTION_SETTLE_POLL_MS,
  settleMaxMs = SMART_COLLECTION_SETTLE_MAX_MS,
}) {
  const writes = apply && !config.dryRun;
  const cutoffMs = newArrivalCutoff(nowMs, config.weeklySpecialsUnsoldMonths);
  const longCutoffMs = newArrivalCutoff(nowMs, config.weeklySpecialsLongUnsoldMonths);

  // Unleashed one call at a time; it throttles bursts. Shopify alongside.
  const shopifyReads = Promise.all([shopify.listAllVariantSkus(), shopify.listProductIdsWithTag(WEEKLY_SPECIAL_TAG)]);
  const products = await unleashed.listProducts();
  const allWarehouses = await unleashed.listStockOnHand();
  const warehouse = await unleashed.listStockOnHand({ warehouseCode: config.weeklySpecialsWarehouse });
  const purchaseOrders = await unleashed.listPurchaseOrders();
  const [skus, tagged] = await shopifyReads;

  const plan = planWeeklySpecials({
    products,
    daysSinceSale: byCode(allWarehouses, (row) => row?.DaysSinceLastSale ?? null),
    warehouseQty: byCode(warehouse, (row) => Number(row?.QtyOnHand ?? 0)),
    landed: landedDates(purchaseOrders),
    skus,
    tagged,
    nowMs,
    cutoffMs,
    perCategory: config.weeklySpecialsPerCategory,
    minPrice: config.weeklySpecialsMinPrice,
    warehouseCode: config.weeklySpecialsWarehouse,
    currentSuppliers: supplierSet(config.weeklySpecialsCurrentSuppliers),
    longUnsoldSuppliers: supplierSet(config.weeklySpecialsLongUnsoldSuppliers),
    longCutoffMs,
    force,
  });
  if (plan.heldRemovals.length) {
    log.warn?.(
      `${LABEL}: nothing qualified, so last week's ${plan.heldRemovals.length} stay — check the Unleashed read`,
    );
  }

  const results = await applyTagChanges({
    plan,
    shopify,
    writes,
    log,
    tag: WEEKLY_SPECIAL_TAG,
    label: LABEL,
    describe: describeSpecial,
  });
  const tagsChanged = results.some((result) => result.outcome !== WEEKLY_SPECIAL_OUTCOME.DRY_RUN);

  let ordering;
  let settle = null;
  try {
    if (tagsChanged) {
      settle = await waitForCollection({
        shopify,
        handle: config.weeklySpecialsCollectionHandle,
        wanted: plan.wanted,
        pollMs: settlePollMs,
        maxMs: settleMaxMs,
      });
      if (!settle.settled) {
        log.warn?.(
          `${LABEL}: collection still updating after ${Math.round(settle.waitedMs / 1000)}s ` +
            `(${settle.missing.length} missing, ${settle.extra.length} extra); ordering what is there`,
        );
      }
    }
    ordering = await orderCollection({
      shopify,
      handle: config.weeklySpecialsCollectionHandle,
      wanted: plan.wanted,
      writes,
      log,
      label: LABEL,
      // Ascending rank: the orderer puts the largest value first.
      dateOf: (entry) => -entry.rank,
    });
  } catch (error) {
    ordering = { status: `failed — ${error.message}` };
  }
  if (settle && !settle.settled) {
    ordering = {
      ...ordering,
      status:
        `${ordering.status}; collection still updating after ${Math.round(settle.waitedMs / 60_000)} min ` +
        `(${settle.missing.length} not in yet, ${settle.extra.length} not out yet), so the order may be off`,
    };
  }

  const specials = [...plan.wanted.values()]
    .sort(
      (a, b) =>
        SPECIAL_CATEGORY_ORDER.indexOf(a.category) - SPECIAL_CATEGORY_ORDER.indexOf(b.category) || a.rank - b.rank,
    )
    .map((entry) => ({
      ...entry,
      landed: entry.landedMs ? toDay(entry.landedMs) : LANDED_BEFORE_UNLEASHED,
      lastSold:
        entry.designDaysSinceSale === null
          ? NO_SALE_ON_RECORD
          : toDay(nowMs - entry.designDaysSinceSale * MS_PER_DAY),
    }));

  return {
    unsoldSince: toDay(cutoffMs),
    perCategory: config.weeklySpecialsPerCategory,
    minPrice: config.weeklySpecialsMinPrice,
    warehouse: config.weeklySpecialsWarehouse,
    currentSuppliers: config.weeklySpecialsCurrentSuppliers,
    longUnsoldSuppliers: config.weeklySpecialsLongUnsoldSuppliers,
    longUnsoldSince: toDay(longCutoffMs),
    scanned: products.length,
    qualifying: plan.qualifying,
    specials,
    shortfalls: plan.shortfalls,
    ambiguous: plan.ambiguous,
    taggedBefore: tagged.size,
    heldRemovals: plan.heldRemovals,
    results,
    byOutcome: summarise(results),
    ordering,
    dryRun: !writes,
  };
}
