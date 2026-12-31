import Link from "next/link";
import { requireManagerPage } from "@/auth/session";
import { cols } from "@/domain/collections";
import { listTransferSuggestions, transfersInTransit, type InTransitRow, type TransfersView } from "@/domain/ledger/read";
import { VELOCITY_WEEKS } from "@/domain/ledger/transfers";
import { getDb } from "@/lib/db";
import { money, when } from "@/lib/format";
import { count } from "@/lib/plural";
import { Stats } from "@/components/Stats";
import { TransfersScreen } from "@/components/transfers/TransfersScreen";
import styles from "@/components/transfers/transfers.module.css";

export const metadata = { title: "Transfers · BabyBargains Stock" };
export const unstable_dynamicStaleTime = 0; // suggestions must never come from the client cache

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  await requireManagerPage();
  const requested = (await searchParams).to;
  let view: TransfersView;
  let inTransit: InTransitRow[];
  let categories: Record<string, string>;
  try {
    const db = await getDb();
    [view, inTransit] = await Promise.all([listTransferSuggestions(db, { to: requested || undefined }), transfersInTransit(db, requested || undefined)]);
    const found = await cols(db).products.find({ _id: { $in: view.suggestions.map((r) => r.sku) } }, { projection: { category: 1 } }).toArray();
    categories = Object.fromEntries(found.map((p) => [p._id, p.category]));
  } catch (err) {
    console.error("transfers page: failed to load suggestions", err);
    return (
      <>
        <h1>Transfers</h1>
        <p className="banner banner-error" role="alert">
          Couldn&apos;t load suggestions. <Link href={requested ? `/transfers?to=${encodeURIComponent(requested)}` : "/transfers"}>Retry</Link>
        </p>
      </>
    );
  }
  const to = view.branches.find((b) => b._id === requested);
  if (requested && !to) {
    return (
      <>
        <h1>Transfers</h1>
        <p className="banner banner-error" role="alert">
          &ldquo;{requested}&rdquo; isn&apos;t a branch. <Link href="/transfers">Show all branches</Link>
        </p>
      </>
    );
  }
  const n = view.total;
  const moving = view.suggestions.reduce((sum, r) => sum + r.qty, 0);
  const worth = view.suggestions.reduce((sum, r) => sum + r.valuePence, 0);
  const onTheWay = inTransit.reduce((sum, r) => sum + r.units, 0);
  const shown = view.total > view.suggestions.length ? `in the top ${view.suggestions.length}` : "if all are accepted";
  return (
    <>
      <header className="page-head">
        <h1>Transfers · {n ? `${count(n, "suggestion")}${to ? ` into ${to.name}` : ""}` : "nothing to move"}</h1>
        <p>Move spare stock to branches that are running low.</p>
        <details>
          <summary>How this works</summary>
          <p>
            A branch can send stock when it holds more weeks of stock than its limit, and receive it when it drops below its minimum.
            Weeks of stock are estimated from the last {VELOCITY_WEEKS} full weeks of sales, counting only the days the branch had stock.
            Accepting dispatches the stock, oldest batches first. It reaches the receiving branch when a clerk there confirms it.
          </p>
        </details>
        <form className={`${styles.filter} toolbar`} action="/transfers" method="get">
          <div>
            <label htmlFor="to">Receiving branch</label>
            <select id="to" name="to" className="input" defaultValue={to?._id ?? ""}>
              <option value="">All branches</option>
              {view.branches.map((b) => (
                <option key={b._id} value={b._id}>{b.name}</option>
              ))}
            </select>
          </div>
          <button className="btn" type="submit">Show</button>
        </form>
      </header>
      <Stats
        items={[
          { label: "Suggested moves", value: n, icon: "swap", hint: to ? `into ${to.name}` : "across all branches" },
          { label: "Units to move", value: moving, icon: "layers", tone: "slate", hint: shown },
          { label: "Retail value", value: money(worth), icon: "money", tone: "coral", hint: shown },
          { label: "On the way", value: onTheWay, icon: "truck", tone: "warning", hint: inTransit.length === 50 ? "in the latest 50 transfers" : "units awaiting a clerk" },
        ]}
      />
      {view.blocked.length > 0 && (
        <p className="banner" role="note">
          Left out while a stocktake is in progress: {view.blocked.map((b) => b.name).join(", ")}.
        </p>
      )}
      {view.total > view.suggestions.length && (
        <p className={styles.meta} role="note">
          Showing the top {view.suggestions.length} of {view.total}. Pick a receiving branch to narrow the list.
        </p>
      )}
      <TransfersScreen
        rows={view.suggestions}
        categories={categories}
        emptyText={to ? `No transfers into ${to.name} right now.` : "No branch has spare stock for one that is running low."}
      />
      {inTransit.length > 0 && (
        <section className={`panel ${styles.inTransit}`} aria-labelledby="in-transit">
          <h2 id="in-transit">In transit · {count(onTheWay, "unit")}{inTransit.length === 50 ? " (latest 50 transfers)" : ""}</h2>
          <table className="cards">
            <thead>
              <tr><th scope="col">Product</th><th scope="col">From</th><th scope="col">To</th><th scope="col" className="num">Units</th><th scope="col">Dispatched</th></tr>
            </thead>
            <tbody>
              {inTransit.map((r) => (
                <tr key={r._id}>
                  <th scope="row">{r.productName}</th>
                  <td data-label="From">{r.fromName}</td>
                  <td data-label="To">{r.toName}</td>
                  <td className="num" data-label="Units">{r.units}{r.recalledUnits ? ` (+${r.recalledUnits} recalled)` : ""}</td>
                  <td data-label="Dispatched">{when(r.dispatchedAt)} UTC</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
