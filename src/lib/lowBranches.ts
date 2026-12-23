import type { Db } from "mongodb";
import { cols } from "@/domain/collections";

// Which branches are behind each all-branches "Low" flag: sellable on hand (no recalled batches) under that
// branch's reorder point, the same rule stockView applies.
export async function lowBranches(db: Db): Promise<Map<string, Set<string>>> {
  const c = cols(db);
  const recalled = await c.batches.distinct("_id", { status: "RECALLED" });
  const [rows, policies] = await Promise.all([
    c.inventory.aggregate<{ _id: { branchId: string; sku: string }; onHand: number }>([
      { $match: { batchId: { $nin: recalled } } },
      { $group: { _id: { branchId: "$branchId", sku: "$sku" }, onHand: { $sum: "$onHand" } } },
    ]).toArray(),
    c.stockPolicies.find().toArray(),
  ]);
  const have = new Map(rows.map((r) => [`${r._id.branchId}|${r._id.sku}`, r.onHand]));
  const low = new Map<string, Set<string>>();
  for (const p of policies) {
    if ((have.get(`${p.branchId}|${p.sku}`) ?? 0) < p.reorderPoint) low.set(p.sku, (low.get(p.sku) ?? new Set()).add(p.branchId));
  }
  return low;
}
