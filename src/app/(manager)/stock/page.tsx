import Link from "next/link";
import { requireManagerPage } from "@/auth/session";
import { cols } from "@/domain/collections";
import { stockView } from "@/domain/ledger/insights";
import { getDb } from "@/lib/db";
import { stockFill, stockStatus } from "@/lib/stockLevel";
import { Stats } from "@/components/Stats";
import styles from "@/components/manage/manage.module.css";

export const metadata = { title: "Stock · BabyBargains Stock" };
export const unstable_dynamicStaleTime = 0; // stock levels must never come from the client cache

const SHOWN = 200;

export default async function StockPage({ searchParams }: { searchParams: Promise<{ branch?: string; q?: string; low?: string }> }) {
  await requireManagerPage();
  const params = await searchParams;
  const db = await getDb();
  const branches = await cols(db).branches.find({}, { projection: { name: 1 } }).sort({ name: 1 }).toArray();
  const branchId = branches.some((b) => b._id === params.branch) ? params.branch : undefined;
  const rows = await stockView(db, { branchId, q: params.q, lowOnly: params.low === "1" });
  const low = rows.filter((r) => r.low).length; // same set as the "Low stock only" filter
  const out = rows.filter((r) => stockStatus(r) === "out").length;
  const units = rows.reduce((n, r) => n + r.onHand, 0);
  const branchName = branches.find((b) => b._id === branchId)?.name;
  // Opens a supplier order for this branch with the low lines already suggested.
  const orderHref = (supplierId: string) => `/orders?branch=${encodeURIComponent(branchId ?? "")}&supplier=${encodeURIComponent(supplierId)}`;
  return (
    <>
      <header className="page-head">
        <h1>Stock · {branchName ?? "All branches"}</h1>
        <p>
          On hand excludes recalled batches.
          {rows.length > SHOWN ? ` Showing the first ${SHOWN}; search to narrow.` : ""}
          {!branchId && low > 0 ? " Choose a branch to order what it's low on." : ""}
        </p>
        <form className={`${styles.filters} toolbar`} method="get">
          <label>
            Branch
            <select className="input" name="branch" defaultValue={branchId ?? ""}>
              <option value="">All branches</option>
              {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
            </select>
          </label>
          <label>
            Product or SKU
            <input className="input" name="q" defaultValue={params.q ?? ""} type="search" />
          </label>
          <label className={styles.check}>
            <input type="checkbox" name="low" value="1" defaultChecked={params.low === "1"} /> Low stock only
          </label>
          <button className="btn" type="submit">Show</button>
        </form>
      </header>
      <Stats
        items={[
          { label: "Products", value: rows.length, icon: "box", hint: "in this view" },
          { label: "Low stock", value: low, icon: "low", tone: "warning", hint: "below reorder point" },
          { label: "Out of stock", value: out, icon: "out", tone: "coral", hint: "none to sell" },
          { label: "Units on hand", value: units, icon: "layers", tone: "slate", hint: branchName ?? "across all branches" },
        ]}
      />
      <div className={`panel ${styles.scroll}`}>
        <table className="cards">
          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col">Category</th>
              <th scope="col">On hand</th>
              <th scope="col" className="num">Reorder point</th>
              <th scope="col">Status</th>
              {branchId && <th scope="col"><span className="sr-only">Order</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={branchId ? 6 : 5}>No products match{params.q?.trim() ? ` “${params.q.trim()}”` : " these filters"}.</td>
              </tr>
            )}
            {rows.slice(0, SHOWN).map((r) => {
              const status = stockStatus(r);
              return (
                <tr key={r.sku}>
                  <th scope="row">
                    <span className="item">
                      <span className="icon" data-icon={r.category} aria-hidden />
                      <span>
                        {r.name}
                        <small className="mono">{r.sku}</small>
                      </span>
                    </span>
                  </th>
                  <td className={styles.category} data-label="Category">{r.category}</td>
                  <td data-label="On hand">
                    <span className={styles.level}>
                      <span className={styles.qty}>{r.onHand}</span>
                      <span className={styles.bar} data-status={branchId || status === "out" ? status : "ok"} aria-hidden>
                        <span style={{ width: `${stockFill(r.onHand, r.reorderPoint) * 100}%` }} />
                      </span>
                    </span>
                  </td>
                  <td className="num" data-label="Reorder point">{r.reorderPoint || "–"}</td>
                  <td data-label="Status">
                    <span className={styles.lowAt}>
                      {status === "out" && <span className="pill pill-out">Out of stock</span>}
                      {status === "ok" && <span className="pill pill-active">In stock</span>}
                      {branchId ? status === "low" && <span className="pill pill-warning">Low</span> : r.low && (
                        <>
                          <span className="pill pill-warning">Low at</span>
                          {branches.filter((b) => r.lowAt.includes(b._id)).map((b) => (
                            <Link key={b._id} className={styles.rowAction} href={`/stock?branch=${encodeURIComponent(b._id)}&low=1`}>{b.name}</Link>
                          ))}
                        </>
                      )}
                    </span>
                  </td>
                  {branchId && <td>{r.low && r.supplierId && <Link className="btn" href={orderHref(r.supplierId)} aria-label={`Order ${r.name} for ${branchName}`}>Order</Link>}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
