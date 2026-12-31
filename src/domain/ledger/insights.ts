import type { ClientSession, Db } from "mongodb";
import { IN_TRANSIT } from "./transfers";
import { cols, type Cols } from "../collections";
import type { Product } from "../schemas";
import { DAY } from "./fold";
import { moneyWhole } from "../../lib/format";
import { count } from "../../lib/plural";

// Read models for the manager Stock and Analytics screens (Milestone 4). On-hand is sellable stock:
// recalled batches are excluded, as in transfers.

export const DEAD_DAYS = 90;
export const OVERDUE_DAYS = 7;
const MAX_LAG_DAYS = 3; // older than this and the empty days are real
// Analytics date ranges; windows are whole UTC days ending before today, so today's unfinished day can't drag a comparison down.
export const PERIODS = {
  "7d": { days: 7, bucket: 1, phrase: "7 days" },
  "28d": { days: 28, bucket: 1, phrase: "28 days" },
  "90d": { days: 90, bucket: 1, phrase: "90 days" },
  "12m": { days: 364, bucket: 7, phrase: "12 months" }, // 52 whole weeks, charted by week
} as const;
export type Period = keyof typeof PERIODS;

// The demo's sales can trail a day or two until the nightly reset, so sales windows end after the last day with
// non-visitor sales, if recent. Returns that exclusive end: today's midnight unless the data trails.
export async function salesWindowEnd(c: Cols, now: Date, session?: ClientSession): Promise<number> {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const latest = await c.salesDays.findOne(
    { day: { $lt: new Date(midnight + DAY) }, lines: { $elemMatch: { origin: { $ne: "visitor" } } } },
    { sort: { day: -1 }, projection: { day: 1 }, session },
  );
  return latest && latest.day.getTime() < midnight && midnight - latest.day.getTime() <= MAX_LAG_DAYS * DAY ? latest.day.getTime() + DAY : midnight;
}

interface Row {
  branchId: string;
  sku: string;
  onHand: number;
}

// Shelf stock: not goods on the road, not recalled batches.
async function shelf(db: Db, branchId?: string) {
  const recalled = await cols(db).batches.distinct("_id", { status: "RECALLED" });
  return { branchId: branchId ?? { $ne: IN_TRANSIT._id }, batchId: { $nin: recalled } };
}

async function sellable(db: Db, branchId?: string): Promise<Row[]> {
  return cols(db).inventory
    .aggregate<Row>([
      { $match: await shelf(db, branchId) },
      { $group: { _id: { branchId: "$branchId", sku: "$sku" }, onHand: { $sum: "$onHand" } } },
      { $project: { _id: 0, branchId: "$_id.branchId", sku: "$_id.sku", onHand: 1 } },
    ])
    .toArray();
}

export interface StockRow {
  sku: string;
  name: string;
  category: Product["category"];
  onHand: number;
  reorderPoint: number; // summed across branches when viewing all
  low: boolean;
  lowAt: string[]; // all-branches view only: the branches behind the flag
  supplierId: string; // for the quick "Order" link on a low row
}

// One row per product for a branch (or all branches summed), low stock first.
export async function stockView(db: Db, opts: { branchId?: string; q?: string; lowOnly?: boolean } = {}): Promise<StockRow[]> {
  const c = cols(db);
  const [products, rows, policies] = await Promise.all([
    c.products.find({}, { projection: { name: 1, category: 1, supplierId: 1 } }).toArray(),
    sellable(db, opts.branchId),
    c.stockPolicies.find(opts.branchId ? { branchId: opts.branchId } : {}).toArray(),
  ]);
  const onHand = new Map<string, number>();
  for (const r of rows) onHand.set(r.sku, (onHand.get(r.sku) ?? 0) + r.onHand);
  const rp = new Map<string, number>();
  for (const p of policies) rp.set(p.sku, (rp.get(p.sku) ?? 0) + p.reorderPoint);
  // With all branches, "low" means at least one branch is below its own reorder point.
  const lowAt = new Map<string, string[]>();
  if (!opts.branchId) {
    const at = new Map(rows.map((r) => [`${r.branchId}|${r.sku}`, r.onHand]));
    for (const p of policies) if ((at.get(`${p.branchId}|${p.sku}`) ?? 0) < p.reorderPoint) lowAt.set(p.sku, [...(lowAt.get(p.sku) ?? []), p.branchId]);
  }
  const q = opts.q?.trim().toLowerCase();
  return products
    .map((p) => {
      const have = onHand.get(p._id) ?? 0;
      const point = rp.get(p._id) ?? 0;
      return { sku: p._id, name: p.name, category: p.category, onHand: have, reorderPoint: point, low: opts.branchId ? have < point : lowAt.has(p._id), lowAt: lowAt.get(p._id) ?? [], supplierId: p.supplierId };
    })
    .filter((r) => (!q || r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q)) && (!opts.lowOnly || r.low))
    .sort((a, b) => Number(b.low) - Number(a.low) || a.onHand - a.reorderPoint - (b.onHand - b.reorderPoint) || a.name.localeCompare(b.name));
}

interface Sold {
  pence: number;
  units: number;
}

export interface Analytics {
  period: Period;
  end: string; // the last day in the window
  points: (Sold & { date: string; previous: (Sold & { date: string }) | null })[]; // one per day (12m: per week), oldest first
  totals: Sold;
  previous: Sold | null; // null when the records don't reach back far enough to compare
  topProducts: (Sold & { sku: string; name: string })[];
  categories: { category: Product["category"]; pence: number }[]; // largest first
  branches: { branchId: string; name: string; pence: number; change: number | null }[]; // every branch, whatever the branch filter
  lowStock: { branchId: string; branchName: string; sku: string; name: string; onHand: number; reorderPoint: number; supplierId: string }[];
  lowStockTotal: number;
  deadStock: { branchId: string; branchName: string; sku: string; name: string; onHand: number; valuePence: number }[];
  deadStockTotal: number;
  deadStockValuePence: number;
  overdueOrders: { _id: string; branchId: string; branchName: string; supplierName: string; sentAt: Date; outstanding: number }[];
  orders: { avgLeadDays: number | null; fillRate: number | null };
}

interface SalesFacets {
  days: (Sold & { _id: Date })[];
  branches: (Sold & { _id: { branchId: string; current: boolean } })[];
  skus: (Sold & { _id: string })[];
}

export const change = (now: number, before: number) => (before > 0 ? (now - before) / before : null);

export async function analytics(db: Db, opts: { branchId?: string; category?: Product["category"]; period?: Period; now?: Date } = {}): Promise<Analytics> {
  const c = cols(db);
  const now = opts.now ?? new Date();
  const period = opts.period ?? "28d";
  const { days, bucket } = PERIODS[period];
  const byBranch = opts.branchId ? { branchId: opts.branchId } : {};
  const today = await salesWindowEnd(c, now); // end of the window, exclusive
  const start = today - days * DAY;
  const prevStart = start - days * DAY;
  const categorySkus = opts.category ? await c.products.distinct("_id", { category: opts.category }) : null;
  const lines = categorySkus ? { $filter: { input: "$lines", cond: { $in: ["$$this.sku", categorySkus] } } } : "$lines";
  const mine = opts.branchId ? [{ $match: byBranch }] : [];
  const sums = { pence: { $sum: "$pence" }, units: { $sum: "$units" } };
  const [products, branches, suppliers, rows, policies, soldRecently, [sales], oldEnough, orders] = await Promise.all([
    c.products.find({}, { projection: { name: 1, category: 1, price: 1, supplierId: 1 } }).toArray(),
    c.branches.find({}, { projection: { name: 1 } }).toArray(),
    c.suppliers.find({}, { projection: { name: 1 } }).toArray(),
    sellable(db, opts.branchId),
    c.stockPolicies.find(byBranch).toArray(),
    c.movements.aggregate<{ _id: { branchId: string; sku: string } }>([
      { $match: { type: "SOLD", at: { $gte: new Date(now.getTime() - DEAD_DAYS * DAY) }, ...byBranch } },
      { $group: { _id: { branchId: "$branchId", sku: "$sku" } } },
    ]).toArray(),
    // Grouped in the database so only totals cross the network; a salesDays doc is one branch-day.
    c.salesDays.aggregate<SalesFacets>([
      { $match: { day: { $gte: new Date(prevStart), $lt: new Date(today) } } },
      { $set: { lines, current: { $gte: ["$day", new Date(start)] } } },
      { $set: { pence: { $sum: { $map: { input: "$lines", in: { $multiply: ["$$this.qty", "$$this.unitPrice"] } } } }, units: { $sum: "$lines.qty" } } },
      {
        $facet: {
          days: [...mine, { $group: { _id: "$day", ...sums } }],
          branches: [{ $group: { _id: { branchId: "$branchId", current: "$current" }, ...sums } }],
          skus: [
            { $match: { current: true, ...byBranch } },
            { $unwind: "$lines" },
            { $group: { _id: "$lines.sku", pence: { $sum: { $multiply: ["$lines.qty", "$lines.unitPrice"] } }, units: { $sum: "$lines.qty" } } },
          ],
        },
      },
    ]).toArray(),
    // Compare only if sales were recorded near the start of the previous period.
    c.salesDays.findOne({ day: { $lt: new Date(prevStart + Math.min(7, Math.ceil(days / 7)) * DAY) } }, { projection: { _id: 1 } }),
    c.purchaseOrders.find({ ...byBranch, sentAt: { $gte: new Date(now.getTime() - 365 * DAY) } }).toArray(), // a year of orders
  ]);
  const product = new Map(products.map((p) => [p._id, p]));
  const inCategory = (sku: string) => !opts.category || product.get(sku)?.category === opts.category;
  const branchName = new Map(branches.map((b) => [b._id, b.name]));
  const supplierName = new Map(suppliers.map((s) => [s._id, s.name]));
  const at = new Map(rows.map((r) => [`${r.branchId}|${r.sku}`, r.onHand]));

  const low = policies
    .filter((p) => p.reorderPoint > 0 && inCategory(p.sku) && (at.get(`${p.branchId}|${p.sku}`) ?? 0) < p.reorderPoint)
    .map((p) => ({ branchId: p.branchId, branchName: branchName.get(p.branchId) ?? p.branchId, sku: p.sku, name: product.get(p.sku)?.name ?? p.sku, onHand: at.get(`${p.branchId}|${p.sku}`) ?? 0, reorderPoint: p.reorderPoint, supplierId: product.get(p.sku)?.supplierId ?? "" }))
    .sort((a, b) => a.onHand - a.reorderPoint - (b.onHand - b.reorderPoint));

  const sold = new Set(soldRecently.map((r) => `${r._id.branchId}|${r._id.sku}`));
  const dead = rows
    .filter((r) => r.onHand > 0 && inCategory(r.sku) && !sold.has(`${r.branchId}|${r.sku}`))
    .map((r) => ({ branchId: r.branchId, branchName: branchName.get(r.branchId) ?? r.branchId, sku: r.sku, name: product.get(r.sku)?.name ?? r.sku, onHand: r.onHand, valuePence: r.onHand * (product.get(r.sku)?.price ?? 0) }))
    .sort((a, b) => b.valuePence - a.valuePence);

  const overdue = orders
    .filter((o) => (o.status === "SENT" || o.status === "PARTIAL") && now.getTime() - o.sentAt.getTime() > OVERDUE_DAYS * DAY)
    .map((o) => ({ _id: o._id, branchId: o.branchId, branchName: branchName.get(o.branchId) ?? o.branchId, supplierName: supplierName.get(o.supplierId) ?? o.supplierId, sentAt: o.sentAt, outstanding: o.lines.reduce((n, l) => n + l.ordered - l.received, 0) }))
    .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());

  const compared = oldEnough !== null;
  const byDay = new Map(sales.days.map((d) => [d._id.getTime(), d]));
  const span = (from: number) => {
    const out = { date: new Date(from).toISOString().slice(0, 10), pence: 0, units: 0 };
    for (let i = 0; i < bucket; i++) {
      const d = byDay.get(from + i * DAY);
      out.pence += d?.pence ?? 0;
      out.units += d?.units ?? 0;
    }
    return out;
  };
  const points = Array.from({ length: days / bucket }, (_, i) => ({ ...span(start + i * bucket * DAY), previous: compared ? span(prevStart + i * bucket * DAY) : null }));
  const total = (xs: Sold[]) => xs.reduce((n, x) => ({ pence: n.pence + x.pence, units: n.units + x.units }), { pence: 0, units: 0 });

  const byBranchPeriod = new Map(sales.branches.map((r) => [`${r._id.branchId}|${r._id.current}`, r.pence]));
  const byCategory = new Map<Product["category"], number>();
  for (const r of sales.skus) {
    const cat = product.get(r._id)?.category; // a SKU since dropped from the catalogue has no category to count under
    if (cat) byCategory.set(cat, (byCategory.get(cat) ?? 0) + r.pence);
  }

  const received = orders.filter((o) => o.status === "RECEIVED" && o.receivedAt);
  const closed = orders.filter((o) => o.status === "RECEIVED" || o.status === "CANCELLED"); // finished orders only
  const ordered = closed.reduce((n, o) => n + o.lines.reduce((m, l) => m + l.ordered, 0), 0);
  return {
    period,
    end: new Date(today - DAY).toISOString().slice(0, 10),
    points,
    totals: total(points),
    previous: compared ? total(points.map((p) => p.previous!)) : null,
    topProducts: sales.skus
      .map((r) => ({ sku: r._id, name: product.get(r._id)?.name ?? r._id, pence: r.pence, units: r.units }))
      .sort((a, b) => b.pence - a.pence || a.sku.localeCompare(b.sku))
      .slice(0, 5),
    categories: [...byCategory].map(([category, pence]) => ({ category, pence })).sort((a, b) => b.pence - a.pence || a.category.localeCompare(b.category)),
    branches: branches
      .map((b) => {
        const pence = byBranchPeriod.get(`${b._id}|true`) ?? 0;
        return { branchId: b._id, name: b.name, pence, change: compared ? change(pence, byBranchPeriod.get(`${b._id}|false`) ?? 0) : null };
      })
      .sort((a, b) => b.pence - a.pence || a.name.localeCompare(b.name)),
    lowStock: low.slice(0, 5),
    lowStockTotal: low.length,
    deadStock: dead.slice(0, 5),
    deadStockTotal: dead.length,
    deadStockValuePence: dead.reduce((n, d) => n + d.valuePence, 0),
    overdueOrders: overdue,
    orders: {
      avgLeadDays: received.length ? received.reduce((n, o) => n + (o.receivedAt!.getTime() - o.sentAt.getTime()), 0) / received.length / DAY : null,
      fillRate: ordered ? closed.reduce((n, o) => n + o.lines.reduce((m, l) => m + l.received, 0), 0) / ordered : null,
    },
  };
}

// The page's plain-English headline.
export function summary(a: Analytics): string {
  const { phrase } = PERIODS[a.period];
  const amount = `${moneyWhole(a.totals.pence)} from ${a.totals.units.toLocaleString("en-GB")} ${a.totals.units === 1 ? "item" : "items"}`;
  const out: string[] = [];
  if (a.previous === null) out.push(`Sales were ${amount} in the last ${phrase}. There isn't an earlier ${phrase} to compare with yet.`);
  else {
    const diff = change(a.totals.pence, a.previous.pence);
    const pct = diff === null ? 0 : Math.round(diff * 100);
    if (diff === null) out.push(a.totals.pence ? `Sales were ${amount}. There were none in the previous ${phrase}.` : `There were no sales in the last ${phrase}.`);
    else if (pct === 0) out.push(`Sales are about the same as the previous ${phrase}: ${amount}.`);
    else out.push(`Sales are ${pct > 0 ? "up" : "down"} ${Math.abs(pct)}% on the previous ${phrase}: ${amount}.`);
  }
  if (a.topProducts[0]) out.push(`${a.topProducts[0].name} brought in the most.`);
  if (a.lowStockTotal) out.push(`${count(a.lowStockTotal, "low-stock alert")} ${a.lowStockTotal === 1 ? "needs" : "need"} a look.`);
  return out.join(" ");
}
