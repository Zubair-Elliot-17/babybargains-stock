import type { Db } from "mongodb";
import { cols } from "@/domain/collections";
import type { PurchaseOrder, PurchaseOrderStatus } from "@/domain/schemas";

const DAY = 86_400_000;

// [branch, supplier, status, days ago it was sent, days it took to arrive].
// Nothing open at Leeds: it would hide the low stock the Stock page offers to order there.
// No SUP-WOND: the preview catalogue has no toys.
const ORDERS: [string, string, PurchaseOrderStatus, number, number?][] = [
  ["LEE", "SUP-OAK", "RECEIVED", 80, 4],
  ["MAN", "SUP-ROAM", "RECEIVED", 55, 6],
  ["MAN", "SUP-SAFE", "CANCELLED", 40],
  ["BRS", "SUP-SNUG", "RECEIVED", 33, 3],
  ["LEE", "SUP-SAFE", "RECEIVED", 19, 5],
  ["MAN", "SUP-SNUG", "SENT", 13], // late
  ["BRS", "SUP-ROAM", "SENT", 10], // late
  ["MAN", "SUP-OAK", "SENT", 4],
  ["BRS", "SUP-SAFE", "SENT", 2],
];

// Replaces the seeded purchase orders, dated from `now`. Lines copy a delivery already in the ledger,
// so a received order adds no stock. An order with no such delivery is left out.
export async function seedOrders(db: Db, now: Date): Promise<void> {
  const c = cols(db);
  const today = Math.floor(now.getTime() / DAY) * DAY;
  const orders: PurchaseOrder[] = [];
  for (const [i, [code, supplierId, status, daysAgo, leadDays]] of ORDERS.entries()) {
    const branchId = `BR-${code}`;
    const before = today - (daysAgo - (leadDays ?? 0)) * DAY + DAY;
    const skus = await c.products.distinct("_id", { supplierId });
    const delivered = await c.movements
      .find({ sku: { $in: skus }, branchId, type: "RECEIVED", origin: "seed", at: { $gte: new Date(before - 60 * DAY), $lt: new Date(before) } })
      .sort({ at: -1, sku: 1 })
      .toArray();
    if (!delivered.length) continue;
    const day = Math.floor(delivered[0].at.getTime() / DAY);
    const lines = delivered
      .filter((m) => Math.floor(m.at.getTime() / DAY) === day)
      .slice(0, status === "CANCELLED" ? 1 : 200) // one cancelled line keeps the fill rate believable
      .map((m) => ({ sku: m.sku, ordered: m.qty, received: status === "RECEIVED" ? m.qty : 0 }));
    const receivedAt = status === "RECEIVED" ? delivered[0].at : undefined;
    const sentAt = new Date(receivedAt ? receivedAt.getTime() - leadDays! * DAY : today - daysAgo * DAY + 10 * 3_600_000);
    orders.push({
      // "s" is not hex, so this can't collide with a visitor order's hash suffix.
      _id: `PO-${code}-${sentAt.toISOString().slice(0, 10).replaceAll("-", "")}-s${String(i).padStart(11, "0")}`,
      supplierId,
      branchId,
      status,
      lines,
      sentAt,
      ...(receivedAt ? { receivedAt } : {}),
      ...(status === "CANCELLED" ? { cancelledAt: new Date(sentAt.getTime() + DAY) } : {}),
      origin: "seed",
    });
  }
  await c.purchaseOrders.deleteMany({ origin: "seed" });
  if (orders.length) await c.purchaseOrders.insertMany(orders);
}
