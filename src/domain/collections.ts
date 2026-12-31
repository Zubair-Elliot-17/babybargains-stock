import type { Db, Collection, ObjectId } from "mongodb";
import type {
  Batch,
  Branch,
  InventoryRow,
  PurchaseOrder,
  CatalogueImport,
  Transfer,
  Movement,
  Product,
  SalesDay,
  StockPolicy,
  Stocktake,
  StocktakeLine,
  Supplier,
} from "./schemas";

export interface CommandLogEntry {
  _id: string; // client-generated commandId
  type: string;
  fingerprint?: string; // hash of command type + body + session; a reused commandId must match it
  result: unknown;
  at: Date;
  origin: "seed" | "visitor";
}

export interface RateLimitEntry {
  _id: string; // `${sessionId}:${actionClass}:${hourBucket}`
  count: number;
  expiresAt: Date;
}

export interface OpsDoc {
  _id: "status";
  seededAt: Date;
  anchorAt: Date; // dates in the dataset are relative to this instant
  lastResetAt?: Date;
  lastResetOk?: boolean;
  invariantsOk?: boolean;
  counts?: Record<string, number>;
}

export function cols(db: Db) {
  return {
    branches: db.collection<Branch>("branches"),
    suppliers: db.collection<Supplier>("suppliers"),
    products: db.collection<Product>("products"),
    batches: db.collection<Batch>("batches"),
    movements: db.collection<Movement & { _id?: ObjectId }>("stockMovements"),
    inventory: db.collection<InventoryRow>("inventory"),
    salesDays: db.collection<SalesDay>("salesDays"),
    stockPolicies: db.collection<StockPolicy>("stockPolicies"),
    stocktakes: db.collection<Stocktake>("stocktakes"),
    stocktakeLines: db.collection<StocktakeLine>("stocktakeLines"),
    purchaseOrders: db.collection<PurchaseOrder>("purchaseOrders"),
    catalogueImports: db.collection<CatalogueImport>("catalogueImports"),
    transfers: db.collection<Transfer>("transfers"),
    commandLog: db.collection<CommandLogEntry>("commandLog"),
    rateLimits: db.collection<RateLimitEntry>("rateLimits"),
    ops: db.collection<OpsDoc>("ops"),
    branchLocks: db.collection<{ _id: string; rev: number }>("branchLocks"), // unvalidated, so no migrate can break the lock
  };
}
export type Cols = ReturnType<typeof cols>;

export async function ensureIndexes(db: Db): Promise<void> {
  const c = cols(db);
  await Promise.all([
    c.branches.createIndex({ code: 1 }, { unique: true }),
    c.products.createIndex({ parentSku: 1 }),
    c.products.createIndex({ category: 1 }),
    c.batches.createIndex({ supplierId: 1, batchCode: 1, sku: 1 }, { unique: true }),
    c.batches.createIndex({ batchCode: 1, parentSku: 1 }),
    c.batches.createIndex({ sku: 1, status: 1, receivedAt: 1 }),
    c.movements.createIndex({ sku: 1, batchId: 1, at: 1 }),
    c.movements.createIndex({ branchId: 1, sku: 1, at: 1 }),
    c.movements.createIndex({ type: 1, at: 1, branchId: 1, sku: 1, qty: 1 }), // covers the transfers SOLD read
    c.movements.createIndex({ sku: 1, type: 1, at: 1 }), // transfer accept: one SKU's recent sales
    c.movements.createIndex({ refType: 1, refId: 1 }),
    c.movements.createIndex({ origin: 1 }),
    c.inventory.createIndex({ branchId: 1, sku: 1, batchId: 1 }, { unique: true }),
    c.inventory.createIndex({ batchId: 1 }),
    c.inventory.createIndex({ sku: 1, branchId: 1 }), // transfer accept and suggestion preview read one SKU across branches
    c.stockPolicies.createIndex({ sku: 1 }),
    c.salesDays.createIndex({ branchId: 1, day: 1 }, { unique: true }),
    c.salesDays.createIndex({ day: 1 }), // trends reads a date range across all branches
    c.rateLimits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.commandLog.createIndex({ origin: 1 }),
    // One OPEN stocktake per branch; a team counts into the same one.
    c.stocktakes.createIndex({ branchId: 1 }, { unique: true, partialFilterExpression: { status: "OPEN" }, name: "one_open_per_branch" }),
    c.stocktakes.createIndex({ branchId: 1, status: 1 }),
    c.stocktakes.createIndex({ status: 1, submittedAt: -1 }),
    c.stocktakeLines.createIndex({ stocktakeId: 1, sku: 1, batchId: 1, countedAt: 1 }),
    c.stocktakeLines.createIndex({ batchId: 1 }),
    c.purchaseOrders.createIndex({ status: 1, sentAt: -1 }),
    c.purchaseOrders.createIndex({ origin: 1 }),
    c.catalogueImports.createIndex({ origin: 1, appliedAt: -1 }),
    c.transfers.createIndex({ toBranchId: 1, status: 1 }),
    c.transfers.createIndex({ status: 1, sku: 1 }),
    c.transfers.createIndex({ origin: 1 }),
  ]);
  // Superseded by the covering index above; absent on fresh DBs.
  await c.movements.dropIndex("type_1_at_1").catch((e) => {
    if (e?.codeName !== "IndexNotFound") throw e;
  });
}

export type AnyCollection = Collection<Record<string, unknown>>;
