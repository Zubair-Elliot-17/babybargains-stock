import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cols } from "@/domain/collections";
import { analytics, stockView, summary } from "@/domain/ledger/insights";
import { cancelPurchaseOrder, createPurchaseOrder, receivePurchaseOrder } from "@/domain/ledger/orders";
import { receiveStock, recordSale } from "@/domain/ledger/write";
import { clearDb, freshDb } from "./helpers";
import { COT, NEW, OLD, TOY, TOYB, buildWorld, runner } from "./world";

let t: Awaited<ReturnType<typeof freshDb>>;
let run: ReturnType<typeof runner>;
const DAY = 86_400_000;

beforeAll(async () => (t = await freshDb()));
afterAll(() => t.close());
beforeEach(async () => {
  await clearDb(t.db);
  await buildWorld(t.db);
  await cols(t.db).suppliers.insertOne({ _id: "SUP-OAK", name: "Little Oak Ltd", adapter: "x" });
  run = runner(t.client, t.db);
  const old = new Date(Date.now() - 200 * DAY);
  await run((c, s, k) => receiveStock(c, s, k, { branchId: "BR-A", sku: COT, batchId: OLD, qty: 2 }), { now: old });
  await run((c, s, k) => receiveStock(c, s, k, { branchId: "BR-A", sku: TOY, batchId: TOYB, qty: 10 }), { now: old });
  await run((c, s, k) => receiveStock(c, s, k, { branchId: "BR-B", sku: TOY, batchId: TOYB, qty: 1 }), { now: old });
  await run((c, s, k) => recordSale(c, s, k, { branchId: "BR-A", lines: [{ sku: TOY, qty: 3 }] })); // today
  await cols(t.db).stockPolicies.insertMany([
    { _id: `BR-A:${TOY}`, branchId: "BR-A", sku: TOY, reorderPoint: 2, overstockWeeks: 8 },
    { _id: `BR-B:${TOY}`, branchId: "BR-B", sku: TOY, reorderPoint: 3, overstockWeeks: 8 },
    { _id: `BR-A:${COT}`, branchId: "BR-A", sku: COT, reorderPoint: 1, overstockWeeks: 8 },
  ]);
});

describe("stock view", () => {
  it("shows a branch's sellable stock, low first, and excludes recalled batches", async () => {
    await run((c, s, k) => receiveStock(c, s, k, { branchId: "BR-A", sku: COT, batchId: NEW, qty: 5 }));
    await cols(t.db).batches.updateOne({ _id: NEW }, { $set: { status: "RECALLED" } });
    const rows = await stockView(t.db, { branchId: "BR-A" });
    expect(rows.map((r) => [r.sku, r.onHand, r.reorderPoint, r.low])).toEqual([[COT, 2, 1, false], [TOY, 7, 2, false]]);
  });

  it("across all branches sums stock and flags low when any branch is below its point", async () => {
    const rows = await stockView(t.db, {});
    expect(rows[0]).toMatchObject({ sku: TOY, onHand: 8, reorderPoint: 5, low: true }); // BR-B has 1 < 3
    expect(await stockView(t.db, { lowOnly: true })).toHaveLength(1);
    expect(await stockView(t.db, { q: "cot" })).toEqual([expect.objectContaining({ sku: COT })]);
  });
});

describe("low branches", () => {
  it("names the branches behind each all-branches Low flag, agreeing with each branch's own view", async () => {
    await run((c, s, k) => receiveStock(c, s, k, { branchId: "BR-B", sku: COT, batchId: NEW, qty: 5 }));
    await cols(t.db).stockPolicies.insertOne({ _id: `BR-B:${COT}`, branchId: "BR-B", sku: COT, reorderPoint: 2, overstockWeeks: 8 });
    await cols(t.db).batches.updateOne({ _id: NEW }, { $set: { status: "RECALLED" } }); // recalled stock doesn't count
    const low = (await stockView(t.db, {})).filter((r) => r.low);
    expect(low.map((r) => [r.sku, r.lowAt]).sort()).toEqual([[COT, ["BR-B"]], [TOY, ["BR-B"]]]);
    for (const branchId of ["BR-A", "BR-B"]) {
      const own = (await stockView(t.db, { branchId, lowOnly: true })).map((r) => r.sku).sort();
      expect(low.filter((r) => r.lowAt.includes(branchId)).map((r) => r.sku).sort()).toEqual(own);
    }
  });
});

describe("analytics: needs attention", () => {
  it("lists low stock and stock that isn't selling", async () => {
    const a = await analytics(t.db);
    expect(a.lowStock).toEqual([expect.objectContaining({ branchId: "BR-B", sku: TOY, onHand: 1, reorderPoint: 3 })]);
    // COT at A and TOY at B have stock but no sale in 90 days; TOY at A sold today.
    expect(a.deadStock.map((d) => [d.branchId, d.sku, d.valuePence])).toEqual([["BR-A", COT, 20000], ["BR-B", TOY, 500]]);
    expect(a.deadStockValuePence).toBe(20500);
    expect((await analytics(t.db, { branchId: "BR-B" })).deadStock.map((d) => d.sku)).toEqual([TOY]);
    expect((await analytics(t.db, { category: "cot" })).deadStock.map((d) => d.sku)).toEqual([COT]);
  });

  it("reports late orders, delivery time and fill rate from finished orders", async () => {
    const sent = new Date(Date.now() - 10 * DAY);
    const a = (await run((c, s, k) => createPurchaseOrder(c, s, k, { branchId: "BR-A", supplierId: "SUP-OAK", lines: [{ sku: COT, qty: 4 }] }), { now: sent })).result;
    const b = (await run((c, s, k) => createPurchaseOrder(c, s, k, { branchId: "BR-A", supplierId: "SUP-OAK", lines: [{ sku: COT, qty: 2 }] }), { now: sent })).result;
    const d = (await run((c, s, k) => createPurchaseOrder(c, s, k, { branchId: "BR-A", supplierId: "SUP-OAK", lines: [{ sku: COT, qty: 2 }] }))).result;
    await run((c, s, k) => receivePurchaseOrder(c, s, k, { orderId: a._id, lines: [{ sku: COT, qty: 4, batchCode: "B-1" }] }), { now: new Date(sent.getTime() + 2 * DAY) });
    await run((c, s, k) => cancelPurchaseOrder(c, s, k, { orderId: d._id }));
    const r = await analytics(t.db);
    expect(r.overdueOrders.map((o) => [o._id, o.branchId])).toEqual([[b._id, "BR-A"]]);
    expect(r.orders).toEqual({ avgLeadDays: 2, fillRate: 4 / 6 });
  });
});

// Fixed-clock sales figures. Windows are whole UTC days, ending yesterday unless the demo data trails.
describe("analytics: sales", () => {
  const NOW = new Date("2026-06-17T12:00:00Z");
  const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
  const sell = (branchId: string, sku: string, qty: number, daysAgo: number) =>
    run((c, s, k) => recordSale(c, s, k, { branchId, lines: [{ sku, qty }] }), { now: ago(daysAgo) });
  const at = (opts: Parameters<typeof analytics>[1] = {}) => analytics(t.db, { now: NOW, ...opts });

  beforeEach(async () => {
    await clearDb(t.db);
    await buildWorld(t.db);
    run = runner(t.client, t.db);
    for (const branchId of ["BR-A", "BR-B"]) {
      await run((c, s, k) => receiveStock(c, s, k, { branchId, sku: TOY, batchId: TOYB, qty: 500 }), { now: ago(800) });
      await run((c, s, k) => receiveStock(c, s, k, { branchId, sku: COT, batchId: OLD, qty: 5 }), { now: ago(800) });
    }
  });

  it("totals the days up to yesterday and the same number of days before", async () => {
    await sell("BR-A", TOY, 1, 100); // history reaches back past the previous period
    await sell("BR-A", TOY, 9, 0); // today: unfinished, left out
    await sell("BR-A", TOY, 2, 1);
    await sell("BR-B", TOY, 3, 7);
    await sell("BR-A", TOY, 4, 8); // previous period
    await sell("BR-A", TOY, 6, 14);
    await sell("BR-A", TOY, 8, 15); // before both
    const a = await at({ period: "7d" });
    expect(a.totals).toEqual({ pence: 2500, units: 5 });
    expect(a.previous).toEqual({ pence: 5000, units: 10 });
    expect(a.points).toHaveLength(7);
    expect(a.points[0]).toEqual({ date: "2026-06-10", pence: 1500, units: 3, previous: { date: "2026-06-03", pence: 3000, units: 6 } });
    expect(a.points[6]).toMatchObject({ date: "2026-06-16", units: 2, previous: { units: 4 } });
    expect(summary(a)).toBe("Sales are down 50% on the previous 7 days: £25 from 5 items. Test Toy brought in the most.");
    expect((await at()).points).toHaveLength(28); // the default
  });

  it("ends at the last recorded day when yesterday has no sales yet, but not after a long quiet spell", async () => {
    await sell("BR-A", TOY, 2, 2);
    await t.db.collection("salesDays").updateMany({}, { $set: { "lines.$[].origin": "seed" } });
    await sell("BR-A", TOY, 1, 1); // a visitor's sale doesn't count as a recorded day
    expect(await at({ period: "7d" })).toMatchObject({ end: "2026-06-15", totals: { units: 2 } });
    expect(await analytics(t.db, { period: "7d", now: new Date(NOW.getTime() + 5 * DAY) })).toMatchObject({ end: "2026-06-21" });
  });

  it("charts 12 months by week, and doesn't compare without an earlier year of records", async () => {
    await sell("BR-A", TOY, 1, 1);
    await sell("BR-A", TOY, 2, 7); // same week as yesterday
    await sell("BR-B", TOY, 3, 8);
    await sell("BR-A", TOY, 4, 364); // first day of the window
    await sell("BR-A", TOY, 5, 365); // the last day of the previous year only: not enough to compare
    const a = await at({ period: "12m" });
    expect(a.points).toHaveLength(52);
    expect(a.points[51]).toEqual({ date: "2026-06-10", pence: 1500, units: 3, previous: null });
    expect(a.points[50].units).toBe(3);
    expect(a.points[0].units).toBe(4);
    expect(a.previous).toBeNull();
    expect(a.branches.every((b) => b.change === null)).toBe(true);
    expect(summary(a)).toBe("Sales were £50 from 10 items in the last 12 months. There isn't an earlier 12 months to compare with yet. Test Toy brought in the most.");
  });

  it("ranks products, categories and branches; branch and category filters narrow them", async () => {
    await sell("BR-A", TOY, 1, 100);
    await sell("BR-A", TOY, 2, 3);
    await sell("BR-B", TOY, 3, 4);
    await sell("BR-A", COT, 1, 5);
    await sell("BR-B", TOY, 6, 40); // previous 28 days
    const a = await at();
    expect(a.topProducts.map((p) => [p.sku, p.pence, p.units])).toEqual([[COT, 10000, 1], [TOY, 2500, 5]]);
    expect(a.categories).toEqual([{ category: "cot", pence: 10000 }, { category: "toy", pence: 2500 }]);
    expect(a.branches.map((b) => [b.name, b.pence, b.change])).toEqual([["Alpha", 11000, null], ["Bravo", 1500, -0.5]]);
    const b = await at({ branchId: "BR-B" });
    expect([b.totals.pence, b.previous?.pence, b.topProducts.length]).toEqual([1500, 3000, 1]);
    expect(b.branches).toEqual(a.branches); // every branch, whatever the filter
    const cots = await at({ category: "cot" });
    expect(cots.totals).toEqual({ pence: 10000, units: 1 });
    expect(cots.categories).toEqual([{ category: "cot", pence: 10000 }]);
    expect(cots.branches.map((x) => x.pence)).toEqual([10000, 0]);
  });

  it("says so when there are no sales", async () => {
    await sell("BR-A", TOY, 1, 100);
    expect(summary(await at({ period: "7d" }))).toBe("There were no sales in the last 7 days.");
  });

  it("reads salesDays three times (latest day, totals, history) and stockMovements once", async () => {
    await sell("BR-A", TOY, 1, 1);
    // Counted at the driver: the server profiler can drop entries under load.
    const seen: string[] = [];
    const record = (e: { commandName: string; command: Record<string, unknown> }) => {
      if (["aggregate", "find", "count", "distinct", "findAndModify"].includes(e.commandName)) seen.push(String(e.command[e.commandName]));
    };
    t.client.on("commandStarted", record);
    try {
      await at({ branchId: "BR-A", category: "toy" });
    } finally {
      t.client.off("commandStarted", record);
    }
    const ops = (coll: string) => seen.filter((c) => c === coll).length;
    expect(ops("salesDays")).toBe(3);
    expect(ops("stockMovements")).toBe(1);
  });
});
