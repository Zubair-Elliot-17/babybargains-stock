import type { ClientSession, Db } from "mongodb";
import { cols, type Cols } from "../collections";
import { BATCH_CODE, normaliseBatchCode } from "../batchCode";
import { NotFound } from "../errors";
import type { Batch, Branch, Product, Stocktake } from "../schemas";
import { allocateFifo, type Lot } from "./allocate";
import { DAY, type CompactMovement } from "./fold";
import { activeStocktakes, countKey, foldCounts, LATE_MS, planLine, UNBATCHED, unbatchedBatchId, type EffectiveCount, type PlannedLine } from "./stocktake";
import { salesWindowEnd } from "./insights";
import { assessBranch, IN_TRANSIT, VELOCITY_DAYS, suggestTransfers, type BranchStock, type SkuStock, type TransferSuggestion } from "./transfers";

export interface RecallView {
  batchCode: string;
  batches: Pick<Batch, "_id" | "sku" | "parentSku" | "supplierId" | "receivedAt" | "status" | "recalledAt">[];
  products: Pick<Product, "_id" | "name" | "parentSku" | "category" | "batchTracked">[];
  supplierName: string;
  branches: Pick<Branch, "_id" | "name" | "code">[];
  movements: CompactMovement[];
  lastCountedAt: Record<string, string>; // branchId → ISO date of the last approved batch-level count
}

// Latest approved batch-level count per branch for these batches (a match posts no adjustment,
// so this comes from the count lines, not the ledger).
async function lastBatchCounts(c: Cols, batchIds: string[]): Promise<Record<string, string>> {
  const lines = await c.stocktakeLines
    .find({ batchId: { $in: batchIds } }, { projection: { stocktakeId: 1, countedAt: 1 } })
    .toArray();
  if (!lines.length) return {};
  const approved = await c.stocktakes
    .find({ _id: { $in: [...new Set(lines.map((l) => l.stocktakeId))] }, status: "APPROVED" }, { projection: { branchId: 1 } })
    .toArray();
  const branchOf = new Map(approved.map((st) => [st._id, st.branchId]));
  const out: Record<string, string> = {};
  for (const l of lines) {
    const branchId = branchOf.get(l.stocktakeId);
    if (!branchId) continue;
    const iso = l.countedAt.toISOString();
    if (!out[branchId] || out[branchId] < iso) out[branchId] = iso;
  }
  return out;
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export { BATCH_CODE, normaliseBatchCode };

export async function findRecall(db: Db, rawCode: string): Promise<RecallView | null> {
  const c = cols(db);
  const batchCode = normaliseBatchCode(rawCode);
  const batches = await c.batches.find({ batchCode }).toArray();
  if (!batches.length) return null;
  const batchIds = batches.map((b) => b._id);
  const [products, branches, supplier, movements, counts] = await Promise.all([
    c.products
      .find({ _id: { $in: [...new Set(batches.map((b) => b.sku))] } })
      .project<RecallView["products"][number]>({ name: 1, parentSku: 1, category: 1, batchTracked: 1 })
      .toArray(),
    c.branches.find({}, { projection: { name: 1, code: 1 } }).sort({ name: 1 }).toArray(),
    c.suppliers.findOne({ _id: batches[0].supplierId }),
    c.movements
      .find({ batchId: { $in: batchIds } })
      .sort({ at: 1, _id: 1 })
      .project<{ type: CompactMovement["type"]; at: Date; branchId: string; sku: string; qty: number }>({
        _id: 0, type: 1, at: 1, branchId: 1, sku: 1, qty: 1,
      })
      .toArray(),
    lastBatchCounts(c, batchIds),
  ]);
  return {
    batchCode,
    batches: batches.map(({ _id, sku, parentSku, supplierId, receivedAt, status, recalledAt }) => ({
      _id, sku, parentSku, supplierId, receivedAt, status, recalledAt,
    })),
    products,
    supplierName: supplier?.name ?? batches[0].supplierId,
    branches: movements.some((m) => m.branchId === IN_TRANSIT._id) ? [...branches, IN_TRANSIT] : branches, // goods on the road show as a location
    movements: movements.map((m) => ({ ...m, at: m.at.getTime() })),
    lastCountedAt: counts,
  };
}

// "Did you mean" candidates: same prefix, then shared leading characters.
export async function suggestBatchCodes(db: Db, rawCode: string, limit = 5): Promise<string[]> {
  const code = normaliseBatchCode(rawCode);
  if (code.length > 40) return []; // no label is this long, and each character would cost a query
  for (let n = code.length; n >= 2; n--) {
    const found = await cols(db).batches.distinct("batchCode", { batchCode: { $regex: `^${escapeRegex(code.slice(0, n))}` } });
    if (found.length) return found.sort().slice(0, limit);
  }
  return [];
}

export async function recentRecalls(db: Db, limit = 5): Promise<{ batchCode: string; recalledAt: Date }[]> {
  return cols(db)
    .batches.aggregate<{ batchCode: string; recalledAt: Date }>([
      { $match: { status: "RECALLED" } },
      { $group: { _id: "$batchCode", recalledAt: { $max: "$recalledAt" } } },
      { $sort: { recalledAt: -1 } },
      { $limit: limit },
      { $project: { _id: 0, batchCode: "$_id", recalledAt: 1 } },
    ])
    .toArray();
}

export interface InvariantReport {
  ok: boolean;
  violations: string[];
  checked: number;
}

// Ledger invariants, checked after the seed, the nightly reset and in tests.
export async function checkLedgerInvariants(db: Db, maxViolations = 20): Promise<InvariantReport> {
  const c = cols(db);
  const violations: string[] = [];
  const push = (v: string) => violations.length < maxViolations && violations.push(v);

  // 1. Running balance per branch/sku/batch never negative.
  const running = new Map<string, number>();
  let checked = 0;
  const cursor = c.movements
    .find({}, { projection: { branchId: 1, sku: 1, batchId: 1, qty: 1, at: 1 } })
    .sort({ sku: 1, batchId: 1, at: 1 }); // served by the {sku, batchId, at} index, no in-memory sort
  for await (const m of cursor) {
    checked++;
    const key = `${m.branchId}|${m.sku}|${m.batchId}`;
    const next = (running.get(key) ?? 0) + m.qty;
    running.set(key, next);
    if (next < 0) push(`negative balance ${next} for ${key} at ${m.at.toISOString()}`);
  }

  // 2. Transfer pairs net to zero.
  const unbalanced = await c.movements
    .aggregate<{ _id: string; net: number }>([
      { $match: { refType: "transfer" } },
      { $group: { _id: "$refId", net: { $sum: "$qty" } } },
      { $match: { net: { $ne: 0 } } },
      { $limit: maxViolations },
    ])
    .toArray();
  unbalanced.forEach((t) => push(`transfer ${t._id} nets ${t.net}`));

  // 3. After its recall a batch only takes stocktake quarantine pairs (ADJUSTMENT +n, RECALLED -n).
  const recalled = await c.batches.find({ status: "RECALLED" }, { projection: { recalledAt: 1 } }).toArray();
  for (const b of recalled) {
    const after = await c.movements
      .find({ batchId: b._id, at: { $gt: b.recalledAt! } }, { projection: { type: 1, qty: 1, refType: 1, refId: 1, branchId: 1, origin: 1, at: 1 } })
      .toArray();
    const paired = (m: (typeof after)[number]) => m.refType === "stocktake" && ((m.type === "ADJUSTMENT" && m.qty > 0) || (m.type === "RECALLED" && m.qty < 0));
    // Seeded sales are dated up to 18:00 on the anchor day, so earlier that day they are still in the future and sort after a recall made now.
    const now = Date.now();
    const late = after.filter((m) => !paired(m) && !(m.origin === "seed" && m.at.getTime() > now)).length;
    if (late) push(`${late} movement(s) after recall on ${b._id}`);
    const net = new Map<string, { refId: string; branchId: string; qty: number }>();
    for (const m of after.filter(paired)) {
      const k = `${m.refId}|${m.branchId}`;
      net.set(k, { refId: m.refId, branchId: m.branchId, qty: (net.get(k)?.qty ?? 0) + m.qty });
    }
    for (const g of net.values()) if (g.qty !== 0) push(`stocktake ${g.refId} nets ${g.qty} on recalled ${b._id} at ${g.branchId}`);
    const left = await c.inventory.countDocuments({ batchId: b._id, onHand: { $gt: 0 } });
    if (left) push(`recalled batch ${b._id} still has stock in ${left} row(s)`);
  }

  // 4. Sale-line allocations match SOLD movements per branch/sku.
  const [allocated, sold] = await Promise.all([
    c.salesDays
      .aggregate<{ _id: string; qty: number }>([
        { $unwind: "$lines" },
        { $unwind: "$lines.allocations" },
        { $group: { _id: { $concat: ["$branchId", "|", "$lines.sku"] }, qty: { $sum: "$lines.allocations.qty" } } },
      ])
      .toArray(),
    c.movements
      .aggregate<{ _id: string; qty: number }>([
        { $match: { type: "SOLD" } },
        { $group: { _id: { $concat: ["$branchId", "|", "$sku"] }, qty: { $sum: { $multiply: ["$qty", -1] } } } },
      ])
      .toArray(),
  ]);
  const soldBy = new Map(sold.map((s) => [s._id, s.qty]));
  for (const a of allocated) {
    if (soldBy.get(a._id) !== a.qty) push(`sale allocations ${a.qty} ≠ SOLD ${soldBy.get(a._id) ?? 0} for ${a._id}`);
    soldBy.delete(a._id);
  }
  for (const [k, q] of soldBy) push(`SOLD ${q} without sale lines for ${k}`);

  // 5. Stock at IN-TRANSIT is exactly the open transfers' lines (recalled batches: pulled, so zero).
  const [onRoad, openLines] = await Promise.all([
    c.inventory.find({ branchId: IN_TRANSIT._id, onHand: { $ne: 0 } }, { projection: { batchId: 1, onHand: 1 } }).toArray(),
    c.transfers.aggregate<{ _id: string; qty: number }>([{ $match: { status: "IN_TRANSIT" } }, { $unwind: "$lines" }, { $group: { _id: "$lines.batchId", qty: { $sum: "$lines.qty" } } }]).toArray(),
  ]);
  const recalledIds = new Set(recalled.map((b) => b._id));
  const expected = new Map(openLines.filter((l) => !recalledIds.has(l._id)).map((l) => [l._id, l.qty]));
  for (const r of onRoad) {
    if (expected.get(r.batchId) !== r.onHand) push(`IN-TRANSIT holds ${r.onHand} of ${r.batchId}, open transfers ${expected.get(r.batchId) ?? 0}`);
    expected.delete(r.batchId);
  }
  for (const [batchId, qty] of expected) push(`open transfers carry ${qty} of ${batchId}, IN-TRANSIT holds none`);

  return { ok: violations.length === 0, violations, checked };
}

const projectionPipeline = [
  { $group: { _id: { branchId: "$branchId", sku: "$sku", batchId: "$batchId" }, onHand: { $sum: "$qty" }, updatedAt: { $max: "$at" } } },
  { $project: { _id: 0, branchId: "$_id.branchId", sku: "$_id.sku", batchId: "$_id.batchId", onHand: 1, updatedAt: 1 } },
];

// Differences between the live inventory projection and a fresh fold of the ledger.
export async function projectionDiff(db: Db, limit = 20): Promise<string[]> {
  const c = cols(db);
  const expected = new Map<string, number>();
  for await (const r of c.movements.aggregate<{ branchId: string; sku: string; batchId: string; onHand: number }>(projectionPipeline)) {
    expected.set(`${r.branchId}|${r.sku}|${r.batchId}`, r.onHand);
  }
  const diffs: string[] = [];
  for await (const r of c.inventory.find({})) {
    const key = `${r.branchId}|${r.sku}|${r.batchId}`;
    const want = expected.get(key) ?? 0;
    if (want !== r.onHand && diffs.length < limit) diffs.push(`${key}: inventory ${r.onHand}, ledger ${want}`);
    expected.delete(key);
  }
  for (const [key, want] of expected) if (want !== 0 && diffs.length < limit) diffs.push(`${key}: missing row, ledger ${want}`);
  return diffs;
}

// Recomputes the projection server-side ($out keeps the collection's indexes).
export async function rebuildProjection(db: Db): Promise<void> {
  await cols(db).movements.aggregate([...projectionPipeline, { $out: "inventory" }]).toArray();
}

// ── Stocktakes ───────────────────────────────────────────────────────────────

export interface StocktakePlan {
  stocktake: Stocktake;
  lines: (PlannedLine & { countedAt: Date; lateMs: number; superseded: boolean; productName: string; batchCode?: string; supplierId: string })[];
  counts: Map<string, EffectiveCount>;
}

// Expected stock is evaluated at each line's countedAt: current onHand minus movements since. Another
// stocktake's adjustment is a correction, not trading; an approved count newer than ours supersedes our line.
export async function computeStocktakePlan(c: Cols, stocktakeId: string, session?: ClientSession): Promise<StocktakePlan> {
  const stocktake = await c.stocktakes.findOne({ _id: stocktakeId }, { session });
  if (!stocktake) throw new NotFound(`Stocktake ${stocktakeId} not found`);
  const entries = await c.stocktakeLines.find({ stocktakeId }, { session }).sort({ countedAt: 1, _id: 1 }).toArray();
  const counts = foldCounts(entries);
  const skus = [...new Set([...counts.values()].map((x) => x.sku))];
  if (!skus.length) return { stocktake, lines: [], counts };
  const lateMs = new Map<string, number>(); // longest arrival delay per item: back-dating stays visible on review
  for (const e of entries) {
    const k = countKey(e.sku, e.batchId);
    if (e.receivedAt) lateMs.set(k, Math.max(lateMs.get(k) ?? 0, e.receivedAt.getTime() - e.countedAt.getTime()));
  }

  const branchId = stocktake.branchId;
  const minCountedAt = new Date(Math.min(...[...counts.values()].map((x) => x.countedAt.getTime())));
  const [products, rows, later, activeBatches] = await Promise.all([
    c.products.find({ _id: { $in: skus } }, { session, projection: { name: 1, price: 1, supplierId: 1 } }).toArray(),
    c.inventory.find({ branchId, sku: { $in: skus } }, { session }).toArray(),
    c.movements
      .find({ branchId, sku: { $in: skus }, at: { $gt: minCountedAt } }, { session, projection: { sku: 1, batchId: 1, qty: 1, at: 1, refType: 1, refId: 1 } })
      .toArray(),
    c.batches
      .find({ sku: { $in: skus }, status: "ACTIVE", batchCode: { $ne: UNBATCHED } }, { session, projection: { sku: 1, receivedAt: 1 } })
      .toArray(),
  ]);
  const batchIds = [...new Set([...rows.map((r) => r.batchId), ...[...counts.values()].flatMap((x) => (x.batchId ? [x.batchId] : []))])];
  const batches = await c.batches.find({ _id: { $in: batchIds } }, { session }).toArray();
  const batchById = new Map(batches.map((b) => [b._id, b]));
  const productById = new Map(products.map((p) => [p._id, p]));
  const newest = new Map<string, { id: string; at: number }>();
  for (const b of activeBatches) {
    const cur = newest.get(b.sku);
    if (!cur || b.receivedAt.getTime() > cur.at) newest.set(b.sku, { id: b._id, at: b.receivedAt.getTime() });
  }

  const approvedAt = stocktake.status === "APPROVED" ? stocktake.approvedAt!.getTime() : Infinity;
  // Approved before us (or at all, while ours is pending). Read from their counts: a count that matched posts nothing.
  const others = await c.stocktakes
    .find({ branchId, status: "APPROVED", _id: { $ne: stocktakeId }, approvedAt: { $lte: new Date(Number.isFinite(approvedAt) ? approvedAt : 8.64e15) } }, { session, projection: { _id: 1 } })
    .toArray();
  const newerCounts = await c.stocktakeLines
    .find({ stocktakeId: { $in: others.map((o) => o._id) }, sku: { $in: skus }, countedAt: { $gt: minCountedAt } }, { session, projection: { sku: 1, batchId: 1, countedAt: 1 } })
    .toArray();
  const lines = [...counts.values()].map((x) => {
    const product = productById.get(x.sku);
    if (!product) throw new NotFound(`Product ${x.sku} not found`);
    const relevant = rows.filter((r) => r.sku === x.sku && (!x.batchId || r.batchId === x.batchId));
    let since = 0;
    const superseded = newerCounts.some((l) => l.sku === x.sku && (!x.batchId || l.batchId === x.batchId) && l.countedAt > x.countedAt);
    for (const m of later) {
      if (m.sku !== x.sku || (x.batchId && m.batchId !== x.batchId) || m.at <= x.countedAt) continue;
      // Posted after our own approval, it is just a later change, so an approved review keeps what it showed.
      if (m.refType !== "stocktake" || m.refId === stocktakeId || m.at.getTime() > approvedAt) since += m.qty;
    }
    const expected = superseded ? x.counted : relevant.reduce((n, r) => n + r.onHand, 0) - since;
    const lots: Lot[] = relevant
      .filter((r) => r.onHand > 0 && batchById.has(r.batchId))
      .map((r) => {
        const b = batchById.get(r.batchId)!;
        return { batchId: r.batchId, onHand: r.onHand, receivedAt: b.receivedAt, status: b.status, unbatched: b.batchCode === UNBATCHED };
      });
    const planned = planLine(
      { key: x.key, sku: x.sku, batchId: x.batchId, counted: x.counted, expected, pricePence: product.price, lots, newestActiveBatchId: newest.get(x.sku)?.id ?? null, batchRecalled: !!x.batchId && batchById.get(x.batchId)?.status === "RECALLED" },
      unbatchedBatchId(product.supplierId, x.sku),
    );
    const late = lateMs.get(x.key) ?? 0;
    // A late line is flagged even when it matches: a back-dated count could hide a variance.
    return { ...planned, superseded, flagged: planned.flagged || late > LATE_MS, countedAt: x.countedAt, lateMs: late, productName: product.name, batchCode: x.batchId ? batchById.get(x.batchId)?.batchCode : undefined, supplierId: product.supplierId };
  });
  return { stocktake, lines, counts };
}

export interface StocktakeSummary {
  _id: string;
  branchId: string;
  branchName: string;
  status: Stocktake["status"];
  clerkLabel: string;
  openedAt: Date;
  submittedAt?: Date;
  approvedAt?: Date;
  productsCounted: number;
}

export async function listStocktakes(db: Db, limit = 50): Promise<StocktakeSummary[]> {
  const c = cols(db);
  const [stocktakes, branches] = await Promise.all([
    c.stocktakes.find({}).sort({ openedAt: -1 }).limit(limit).toArray(),
    c.branches.find({}, { projection: { name: 1 } }).toArray(),
  ]);
  const names = new Map(branches.map((b) => [b._id, b.name]));
  const counted = await c.stocktakeLines
    .aggregate<{ _id: string; skus: string[] }>([
      { $match: { stocktakeId: { $in: stocktakes.map((s) => s._id) } } },
      { $group: { _id: "$stocktakeId", skus: { $addToSet: "$sku" } } },
    ])
    .toArray();
  const countedBy = new Map(counted.map((x) => [x._id, x.skus.length]));
  return stocktakes.map((s) => ({
    _id: s._id, branchId: s.branchId, branchName: names.get(s.branchId) ?? s.branchId, status: s.status,
    clerkLabel: s.participants?.length ? `${s.clerkLabel} + ${s.participants.length}` : s.clerkLabel, // team: lead + teammates
    openedAt: s.openedAt, submittedAt: s.submittedAt, approvedAt: s.approvedAt, productsCounted: countedBy.get(s._id) ?? 0,
  }));
}

export async function awaitingReviewCount(db: Db): Promise<number> {
  return cols(db).stocktakes.countDocuments({ status: "SUBMITTED" });
}

export interface ClerkProduct {
  sku: string;
  name: string;
  category: Product["category"];
  batchTracked: boolean;
}

export interface CountView {
  stocktake: Stocktake;
  branchName: string;
  products: ClerkProduct[];
  entries: { _id: string; sku: string; batchId?: string; batchCode?: string; counted: number; mode: "add" | "replace"; countedAt: string }[];
  countedSkus: string[]; // by anyone on the team
}

// Clerk count screen data. Never includes system quantities (blind count). Entries are the viewing session's
// seat only: the lead seat's lines have no device id, a teammate's carry their phone's, and phone ids never
// reach a browser.
export async function countView(db: Db, stocktakeId: string, sid: string): Promise<CountView | null> {
  const c = cols(db);
  const stocktake = await c.stocktakes.findOne({ _id: stocktakeId });
  if (!stocktake) return null;
  const seat = stocktake.openedBy === sid ? undefined : stocktake.participants?.find((p) => p.sid === sid)?.device;
  const [branch, products, entries, countedSkus] = await Promise.all([
    c.branches.findOne({ _id: stocktake.branchId }),
    c.products.find({}, { projection: { name: 1, category: 1, batchTracked: 1 } }).sort({ category: 1, name: 1 }).toArray(),
    c.stocktakeLines.find({ stocktakeId, deviceId: seat ?? { $exists: false } }).sort({ countedAt: 1, _id: 1 }).toArray(),
    c.stocktakeLines.distinct("sku", { stocktakeId }),
  ]);
  const batchIds = [...new Set(entries.flatMap((e) => (e.batchId ? [e.batchId] : [])))];
  const codes = new Map((await c.batches.find({ _id: { $in: batchIds } }, { projection: { batchCode: 1 } }).toArray()).map((b) => [b._id, b.batchCode]));
  return {
    stocktake,
    branchName: branch?.name ?? stocktake.branchId,
    products: products.map((p) => ({ sku: p._id, name: p.name, category: p.category, batchTracked: p.batchTracked })),
    entries: entries.map((e) => ({
      _id: e._id, sku: e.sku, batchId: e.batchId, batchCode: e.batchId ? codes.get(e.batchId) : undefined,
      counted: e.counted, mode: e.mode, countedAt: e.countedAt.toISOString(),
    })),
    countedSkus,
  };
}

// Batch codes a clerk can pick at their branch, per batch-tracked SKU (codes only, no quantities), newest first.
// Loaded with the count page so batch-tracked products can be counted offline; fixed until the page reloads.
export async function branchBatchChoices(db: Db, branchId: string): Promise<Record<string, { batchId: string; batchCode: string }[]>> {
  const c = cols(db);
  const tracked = await c.products.distinct("_id", { batchTracked: true });
  const rows = await c.inventory.find({ branchId, sku: { $in: tracked } }, { projection: { batchId: 1 } }).toArray();
  const batches = await c.batches
    .find({ _id: { $in: rows.map((r) => r.batchId) }, status: "ACTIVE" }, { projection: { sku: 1, batchCode: 1, receivedAt: 1 } })
    .sort({ receivedAt: -1 })
    .toArray();
  const out: Record<string, { batchId: string; batchCode: string }[]> = {};
  for (const b of batches) (out[b.sku] ??= []).push({ batchId: b._id, batchCode: b.batchCode });
  return out;
}

export async function latestStocktakeForBranch(db: Db, branchId: string): Promise<Stocktake | null> {
  return cols(db).stocktakes.find({ branchId }).sort({ openedAt: -1 }).limit(1).next();
}

// ── Transfers ────────────────────────────────────────────────────────────────

// Current stock, VELOCITY_WEEKS of sales, policy and stocktake state per SKU and branch. On-hand is ACTIVE stock only.
export async function loadTransferInputs(
  c: Cols,
  now: Date,
  opts: { skus?: string[]; session?: ClientSession; openBranchIds?: string[]; recalled?: string[] } = {}, // openBranchIds, recalled: already read by the caller
): Promise<SkuStock[]> {
  const { session } = opts;
  const bySku = opts.skus ? { sku: { $in: opts.skus } } : {};
  // VELOCITY_DAYS whole UTC days before today (or before the data stops, if it trails). Visitor sales don't move
  // the window, so the page and a later Accept the same day see the same sales.
  const until = new Date(await salesWindowEnd(c, now, session));
  const since = new Date(until.getTime() - VELOCITY_DAYS * DAY);
  const recalled = opts.recalled ?? (await c.batches.distinct("_id", { ...bySku, status: "RECALLED" }, { session }));
  const [policies, products, stock, sold, open, onTheWay] = await Promise.all([
    c.stockPolicies.find(bySku, { session }).toArray(),
    c.products.find(opts.skus ? { _id: { $in: opts.skus } } : {}, { session, projection: { price: 1 } }).toArray(),
    c.inventory
      .aggregate<{ _id: { branchId: string; sku: string }; onHand: number }>(
        [{ $match: { ...bySku, onHand: { $gt: 0 }, batchId: { $nin: recalled } } }, { $group: { _id: { branchId: "$branchId", sku: "$sku" }, onHand: { $sum: "$onHand" } } }],
        { session },
      )
      .toArray(),
    c.movements
      .aggregate<{ _id: { branchId: string; sku: string }; units: number }>(
        [
          { $match: { type: "SOLD", at: { $gte: since, $lt: until }, ...bySku } },
          { $group: { _id: { branchId: "$branchId", sku: "$sku" }, units: { $sum: { $multiply: ["$qty", -1] } } } },
        ],
        { session },
      )
      .toArray(),
    opts.openBranchIds ?? c.stocktakes.distinct("branchId", activeStocktakes(now), { session }),
    incomingUnits(c, bySku, recalled, session),
  ]);
  const key = (x: { branchId: string; sku: string }) => `${x.branchId}|${x.sku}`;
  const onHand = new Map(stock.filter((r) => r._id.branchId !== IN_TRANSIT._id).map((r) => [key(r._id), r.onHand]));
  const incoming = new Map(onTheWay.map((r) => [key(r._id), r.units]));
  const soldInWindow = new Map(sold.map((r) => [key(r._id), r.units]));
  const openBranches = new Set(open);
  const out = new Map(products.map((p) => [p._id, { sku: p._id, pricePence: p.price, branches: [] as BranchStock[] }]));
  for (const p of policies) {
    out.get(p.sku)?.branches.push({
      branchId: p.branchId,
      onHand: onHand.get(key(p)) ?? 0,
      incoming: incoming.get(key(p)) ?? 0,
      soldInWindow: soldInWindow.get(key(p)) ?? 0,
      policy: { reorderPoint: p.reorderPoint, overstockWeeks: p.overstockWeeks },
      stocktakeOpen: openBranches.has(p.branchId),
    });
  }
  const result = [...out.values()].filter((s) => s.branches.length);
  await addDaysInStock(c, result, since, until, recalled, session);
  return result;
}

// Sets daysInStock: window days a branch opened with ACTIVE stock or sold some, rebuilt backwards from on-hand.
// Only SKUs with a donor and a recipient on raw sales are read: fewer days only raises velocity, which shrinks
// donors and grows needs but never creates either, so other SKUs can't produce a suggestion.
async function addDaysInStock(c: Cols, skus: SkuStock[], since: Date, until: Date, recalled: string[], session?: ClientSession) {
  const live = skus.filter((s) => {
    const roles = new Set(s.branches.map((b) => assessBranch(b)?.role));
    return roles.has("donor") && roles.has("recipient");
  });
  if (!live.length) return;
  const days = await c.movements
    .aggregate<{ _id: { branchId: string; sku: string; day: Date }; net: number; sales: number }>(
      [
        { $match: { sku: { $in: live.map((s) => s.sku) }, at: { $gte: since }, batchId: { $nin: recalled }, branchId: { $ne: IN_TRANSIT._id } } },
        {
          $group: {
            _id: { branchId: "$branchId", sku: "$sku", day: { $dateTrunc: { date: "$at", unit: "day" } } },
            net: { $sum: "$qty" },
            sales: { $sum: { $cond: [{ $eq: ["$type", "SOLD"] }, 1, 0] } },
          },
        },
      ],
      { session },
    )
    .toArray();
  const byPair = Map.groupBy(days, (r) => `${r._id.branchId}|${r._id.sku}`);
  for (const s of live) {
    for (const b of s.branches) {
      const rows = byPair.get(`${b.branchId}|${s.sku}`) ?? [];
      const byDay = new Map(rows.map((r) => [r._id.day.getTime(), r]));
      let after = rows.reduce((n, r) => n + (r._id.day >= until ? r.net : 0), 0); // today's movements so far
      let inStock = 0;
      for (let t = until.getTime() - DAY; t >= since.getTime(); t -= DAY) {
        const r = byDay.get(t);
        after += r?.net ?? 0;
        if (b.onHand - after > 0 || r?.sales) inStock++;
      }
      b.daysInStock = inStock;
    }
  }
}

// Units dispatched to each branch and not yet received, per SKU; recalled batches won't arrive.
export function incomingUnits(c: Cols, match: Record<string, unknown>, recalled: string[], session?: ClientSession) {
  return c.transfers
    .aggregate<{ _id: { branchId: string; sku: string }; units: number }>(
      [
        { $match: { status: "IN_TRANSIT", ...match } },
        { $unwind: "$lines" },
        { $match: { "lines.batchId": { $nin: recalled } } },
        { $group: { _id: { branchId: "$toBranchId", sku: "$sku" }, units: { $sum: "$lines.qty" } } },
      ],
      { session },
    )
    .toArray();
}

export interface TransferRow extends TransferSuggestion {
  productName: string;
  fromName: string;
  toName: string;
  preview: { batchCode: string; qty: number }[]; // FIFO batches that would move
}

export const MAX_SUGGESTIONS = 50; // the best-ranked ones; the page says how many more there are

export interface TransfersView {
  suggestions: TransferRow[];
  total: number; // suggestions before the MAX_SUGGESTIONS cap
  branches: Pick<Branch, "_id" | "name">[];
  blocked: Pick<Branch, "_id" | "name">[]; // branches left out because a stocktake is open
}

// SKUs below their reorder point at one branch, counting ACTIVE stock as loadTransferInputs does.
async function shortSkus(c: Cols, branchId: string, recalled: string[]): Promise<string[]> {
  const [policies, stock] = await Promise.all([
    c.stockPolicies.find({ branchId }, { projection: { sku: 1, reorderPoint: 1 } }).toArray(),
    c.inventory
      .aggregate<{ _id: string; onHand: number }>([
        { $match: { branchId, onHand: { $gt: 0 }, batchId: { $nin: recalled } } },
        { $group: { _id: "$sku", onHand: { $sum: "$onHand" } } },
      ])
      .toArray(),
  ]);
  const onHand = new Map(stock.map((r) => [r._id, r.onHand]));
  return policies.filter((p) => (onHand.get(p.sku) ?? 0) < p.reorderPoint).map((p) => p.sku);
}

export async function listTransferSuggestions(db: Db, opts: { now?: Date; to?: string } = {}): Promise<TransfersView> {
  const c = cols(db);
  const now = opts.now ?? new Date();
  const recalled = await c.batches.distinct("_id", { status: "RECALLED" });
  const [open, branches, short] = await Promise.all([
    c.stocktakes.distinct("branchId", activeStocktakes(now)),
    c.branches.find({}, { projection: { name: 1 } }).sort({ name: 1 }).toArray(),
    // A receiving-branch view only needs the SKUs that branch is short of (whole SKUs, so matching is unchanged).
    opts.to ? shortSkus(c, opts.to, recalled) : undefined,
  ]);
  const inputs = await loadTransferInputs(c, now, { skus: short, openBranchIds: open, recalled });
  const all = suggestTransfers(inputs).filter((s) => !opts.to || s.toBranchId === opts.to);
  const ranked = all.slice(0, MAX_SUGGESTIONS);
  const skus = [...new Set(ranked.map((s) => s.sku))];
  const [products, rows] = await Promise.all([
    c.products.find({ _id: { $in: skus } }, { projection: { name: 1 } }).toArray(),
    c.inventory.find({ sku: { $in: skus }, branchId: { $in: [...new Set(ranked.map((s) => s.fromBranchId))] }, onHand: { $gt: 0 } }).toArray(),
  ]);
  const batches = await c.batches.find({ _id: { $in: [...new Set(rows.map((r) => r.batchId))] } }, { projection: { batchCode: 1, receivedAt: 1, status: 1 } }).toArray();
  const batchById = new Map(batches.map((b) => [b._id, b]));
  const names = new Map(branches.map((b) => [b._id, b.name]));
  const productName = new Map(products.map((p) => [p._id, p.name]));
  const rowsByLot = Map.groupBy(rows, (r) => `${r.branchId}|${r.sku}`);
  const suggestions = ranked.map((s) => {
    const lots: Lot[] = (rowsByLot.get(`${s.fromBranchId}|${s.sku}`) ?? [])
      .filter((r) => batchById.has(r.batchId))
      .map((r) => {
        const b = batchById.get(r.batchId)!;
        return { batchId: r.batchId, onHand: r.onHand, receivedAt: b.receivedAt, status: b.status, unbatched: b.batchCode === UNBATCHED };
      });
    const preview = allocateFifo(lots, s.qty).allocations.map((a) => ({ batchCode: batchById.get(a.batchId)!.batchCode, qty: a.qty }));
    return {
      ...s,
      productName: productName.get(s.sku) ?? s.sku,
      fromName: names.get(s.fromBranchId) ?? s.fromBranchId,
      toName: names.get(s.toBranchId) ?? s.toBranchId,
      preview,
    };
  });
  return { suggestions, total: all.length, branches, blocked: branches.filter((b) => open.includes(b._id)) };
}

export interface InTransitRow {
  _id: string;
  sku: string;
  productName: string;
  units: number; // still to arrive: recalled batches excluded
  recalledUnits: number;
  fromName: string;
  toName: string;
  dispatchedAt: Date;
}

// Dispatched transfers not yet received, newest first; one branch's incoming when toBranchId is given.
export async function transfersInTransit(db: Db, toBranchId?: string): Promise<InTransitRow[]> {
  const c = cols(db);
  const rows = await c.transfers.find({ status: "IN_TRANSIT", ...(toBranchId ? { toBranchId } : {}) }).sort({ dispatchedAt: -1 }).limit(50).toArray();
  if (!rows.length) return [];
  const [branches, products, recalledIds] = await Promise.all([
    c.branches.find({}, { projection: { name: 1 } }).toArray(),
    c.products.find({ _id: { $in: [...new Set(rows.map((r) => r.sku))] } }, { projection: { name: 1 } }).toArray(),
    c.batches.distinct("_id", { _id: { $in: rows.flatMap((r) => r.lines.map((l) => l.batchId)) }, status: "RECALLED" }),
  ]);
  const recalled = new Set(recalledIds);
  const branch = new Map(branches.map((b) => [b._id, b.name]));
  const product = new Map(products.map((p) => [p._id, p.name]));
  return rows.map((r) => ({
    _id: r._id,
    sku: r.sku,
    productName: product.get(r.sku) ?? r.sku,
    units: r.lines.reduce((n, l) => n + (recalled.has(l.batchId) ? 0 : l.qty), 0),
    recalledUnits: r.lines.reduce((n, l) => n + (recalled.has(l.batchId) ? l.qty : 0), 0),
    fromName: branch.get(r.fromBranchId) ?? r.fromBranchId,
    toName: branch.get(r.toBranchId) ?? r.toBranchId,
    dispatchedAt: r.dispatchedAt,
  }));
}
