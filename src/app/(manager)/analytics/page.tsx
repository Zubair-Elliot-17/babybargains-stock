import Link from "next/link";
import { requireManagerPage } from "@/auth/session";
import { cols } from "@/domain/collections";
import { analytics, change, DEAD_DAYS, OVERDUE_DAYS, PERIODS, summary, type Period } from "@/domain/ledger/insights";
import type { Product } from "@/domain/schemas";
import { CATEGORY_LABELS as CATEGORIES } from "@/domain/ledger/trends";
import { getDb } from "@/lib/db";
import { money, moneyShort, moneyWhole, when } from "@/lib/format";
import { count } from "@/lib/plural";
import { Change } from "@/components/charts/Change";
import { CATEGORY_COLORS, Donut } from "@/components/charts/Donut";
import { IconChip } from "@/components/charts/Icon";
import { Meter } from "@/components/charts/Meter";
import { MetricChart, type Metric } from "@/components/charts/MetricChart";
import { niceCeil } from "@/components/charts/scale";
import charts from "@/components/charts/charts.module.css";
import styles from "@/components/manage/manage.module.css";

export const metadata = { title: "Analytics · BabyBargains Stock" };

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const units = (n: number) => n.toLocaleString("en-GB");

type Params = { branch?: string; category?: string; range?: string };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireManagerPage();
  const params = await searchParams;
  const db = await getDb();
  const branches = await cols(db).branches.find({}, { projection: { name: 1 } }).sort({ name: 1 }).toArray();
  const branchId = branches.some((b) => b._id === params.branch) ? params.branch : undefined;
  const category = params.category && Object.hasOwn(CATEGORIES, params.category) ? (params.category as Product["category"]) : undefined;
  const period: Period = params.range && Object.hasOwn(PERIODS, params.range) ? (params.range as Period) : "28d";
  const a = await analytics(db, { branchId, category, period });
  const { phrase, bucket } = PERIODS[period];
  const scope = [branchId ? branches.find((b) => b._id === branchId)?.name : "All branches", category ? CATEGORIES[category] : null].filter(Boolean).join(" · ");
  const rangeHref = (range: string) => `/analytics?${new URLSearchParams({ range, ...(branchId && { branch: branchId }), ...(category && { category }) })}`;

  // The three chart metrics, all preformatted here.
  const metric = (id: Metric["id"], label: string, pick: (s: { pence: number; units: number }) => number | null, text: (v: number) => string, axis: (v: number) => string): Metric => {
    const values = a.points.map(pick);
    const previous = a.previous ? a.points.map((p) => pick(p.previous!)) : null;
    const max = niceCeil(Math.max(1, ...[...values, ...(previous ?? [])].map((v) => v ?? 0)));
    const show = (v: number | null) => (v === null ? "no sales" : text(v));
    const total = pick(a.totals);
    const before = a.previous && pick(a.previous);
    return {
      id,
      label,
      total: total === null ? "–" : text(total),
      change: total === null || before === null ? null : change(total, before),
      values,
      texts: values.map(show),
      previous,
      previousTexts: previous ? previous.map((v, i) => `${show(v)} (${day(a.points[i].previous!.date)})`) : [],
      axis: [axis(max), axis(max / 2), axis(0)],
    };
  };
  const metrics = [
    metric("sales", "Sales", (s) => s.pence, moneyWhole, moneyShort),
    metric("units", "Items sold", (s) => s.units, units, units),
    metric("price", "Average price per item", (s) => (s.units ? Math.round(s.pence / s.units) : null), money, moneyShort),
  ];

  const selling = a.totals.units > 0;
  const branchPeak = Math.max(0, ...a.branches.map((b) => b.pence));
  const productPeak = a.topProducts[0]?.pence ?? 0;
  const nothingSold = <p className={styles.meta}>No sales in the last {phrase}.</p>;

  const topProducts = (
    <section className="panel" aria-labelledby="top">
      <h2 id="top">Top products</h2>
      {a.topProducts.length === 0 ? nothingSold : (
        <table>
          <thead><tr><th scope="col">Product</th><th scope="col" className="num">Items</th><th scope="col" className="num">Sales</th></tr></thead>
          <tbody>
            {a.topProducts.map((p) => (
              <tr key={p.sku}>
                <th scope="row">{p.name}</th>
                <td className="num">{units(p.units)}</td>
                <td className="num">{moneyWhole(p.pence)}<Meter value={p.pence} max={productPeak} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );

  return (
    <>
      <header className="page-head">
        <h1>Analytics · {scope}</h1>
        <p>The last {phrase}, up to {day(a.end)} (UTC).</p>
        <nav className={charts.ranges} aria-label="Date range">
          {Object.entries(PERIODS).map(([id, p]) => (
            <Link key={id} className="btn" href={rangeHref(id)} aria-current={id === period ? "true" : undefined}>Last {p.phrase}</Link>
          ))}
        </nav>
        <form className={`${styles.filters} toolbar`} method="get">
          <input type="hidden" name="range" value={period} />
          <label>
            Branch
            <select className="input" name="branch" defaultValue={branchId ?? ""}>
              <option value="">All branches</option>
              {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
            </select>
          </label>
          <label>
            Category
            <select className="input" name="category" defaultValue={category ?? ""}>
              <option value="">All categories</option>
              {Object.entries(CATEGORIES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <button className="btn" type="submit">Show</button>
        </form>
      </header>

      <div className={charts.summary}>
        <IconChip name="note" />
        <p>{summary(a)}</p>
      </div>

      <div className={`${charts.lead} ${styles.section}`}>
        <section aria-labelledby="overview">
          <h2 id="overview" className="sr-only">Sales over time</h2>
          {selling || a.previous?.units ? (
            // Keyed so a new range or filter starts with no day picked.
            <MetricChart key={rangeHref(period)} metrics={metrics} names={a.points.map((p) => day(p.date))} unit={bucket === 7 ? "week" : "day"} phrase={phrase} />
          ) : <p className="panel">No sales in the last {phrase}. Try a longer date range.</p>}
        </section>
        {category ? topProducts : (
          <section className="panel" aria-labelledby="categories">
            <h2 id="categories">Sales by category</h2>
            {a.categories.length === 0 ? nothingSold : (
              <Donut
                label={`Sales by category, last ${phrase}: ${CATEGORIES[a.categories[0].category]} sold the most.`}
                caption={`Sales by category, last ${phrase}`}
                head={["Category", "Sales"]}
                total={moneyShort(a.totals.pence)}
                // Colour follows the category, not its rank.
                slices={a.categories.map((c) => ({ name: CATEGORIES[c.category], value: c.pence, text: moneyShort(c.pence), color: CATEGORY_COLORS[c.category] }))}
              />
            )}
          </section>
        )}
      </div>

      {!category && <div className={styles.section}>{topProducts}</div>}

      <div className={styles.section}>
        <section className="panel" aria-labelledby="branches">
          <h2 id="branches">Sales by branch</h2>
          <table>
            <thead><tr><th scope="col">Branch</th><th scope="col" className="num">Sales</th><th scope="col" className="num">Change</th></tr></thead>
            <tbody>
              {a.branches.map((b) => (
                <tr key={b.branchId} data-current={b.branchId === branchId ? "" : undefined}>
                  <th scope="row">{b.name}{b.branchId === branchId && <span className={styles.meta}> · selected</span>}</th>
                  <td className="num">{moneyWhole(b.pence)}<Meter value={b.pence} max={branchPeak} /></td>
                  <td className="num"><Change value={b.change} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <h2>Needs attention</h2>
      <div className={charts.triple}>
        <section className="panel" aria-labelledby="low">
          <div className={charts.head}><IconChip name="low" tone="amber" /><h3 id="low">Running low · {a.lowStockTotal}</h3></div>
          {a.lowStock.length === 0 ? <p className={styles.meta}>Nothing needs restocking.</p> : (
            <table>
              <thead><tr><th scope="col">Product and branch</th><th scope="col" className="num">Left</th><th scope="col"><span className="sr-only">Order</span></th></tr></thead>
              <tbody>
                {a.lowStock.map((r) => (
                  <tr key={`${r.branchId}|${r.sku}`}>
                    <th scope="row">{r.name}<div className={styles.meta}>{r.branchName}</div></th>
                    <td className="num"><span className={styles.low}>{r.onHand}</span> of {r.reorderPoint}<Meter value={r.onHand} max={r.reorderPoint} tone="warn" /></td>
                    <td>{r.supplierId && <Link className={styles.rowAction} href={`/orders?branch=${encodeURIComponent(r.branchId)}&supplier=${encodeURIComponent(r.supplierId)}`} aria-label={`Order ${r.name} for ${r.branchName}`}>Order</Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {a.lowStockTotal > a.lowStock.length && <p className={styles.meta}>Showing the {a.lowStock.length} most urgent.</p>}
          <p><Link className={styles.rowAction} href={`/transfers${branchId ? `?to=${encodeURIComponent(branchId)}` : ""}`}>Move stock from another branch</Link></p>
        </section>

        <section className="panel" aria-labelledby="unsold">
          <div className={charts.head}><IconChip name="idle" tone="coral" /><h3 id="unsold">Not selling · {a.deadStockTotal}</h3></div>
          {a.deadStock.length === 0 ? <p className={styles.meta}>Everything in stock has sold in the last {DEAD_DAYS} days.</p> : (
            <>
              <p className={styles.meta}>No sales in {DEAD_DAYS} days. {moneyWhole(a.deadStockValuePence)} of stock at shop prices.</p>
              <table>
                <thead><tr><th scope="col">Product and branch</th><th scope="col" className="num">In stock</th><th scope="col"><span className="sr-only">View</span></th></tr></thead>
                <tbody>
                  {a.deadStock.map((r) => (
                    <tr key={`${r.branchId}|${r.sku}`}>
                      <th scope="row">{r.name}<div className={styles.meta}>{r.branchName}</div></th>
                      <td className="num">{r.onHand}</td>
                      <td><Link className={styles.rowAction} href={`/stock?${new URLSearchParams({ branch: r.branchId, q: r.sku })}`} aria-label={`View ${r.name} at ${r.branchName}`}>View</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {a.deadStockTotal > a.deadStock.length && <p className={styles.meta}>Showing the {a.deadStock.length} worth the most.</p>}
            </>
          )}
        </section>

        <section className="panel" aria-labelledby="late">
          <div className={charts.head}><IconChip name="late" tone="coral" /><h3 id="late">Late orders · {a.overdueOrders.length}</h3></div>
          {a.overdueOrders.length === 0 ? <p className={styles.meta}>No order has been waiting more than {OVERDUE_DAYS} days.</p> : (
            <table>
              <thead><tr><th scope="col">Order</th><th scope="col">Sent</th><th scope="col" className="num">Items due</th></tr></thead>
              <tbody>
                {a.overdueOrders.slice(0, 5).map((o) => (
                  <tr key={o._id}>
                    <th scope="row">
                      <Link className={`mono ${styles.rowAction}`} href={`/orders?branch=${encodeURIComponent(o.branchId)}`}>{o._id}</Link>
                      <div className={styles.meta}>{o.supplierName}</div>
                    </th>
                    <td>{when(o.sentAt)} UTC</td>
                    <td className="num">{o.outstanding}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {a.overdueOrders.length > 5 && <p className={styles.meta}>Showing the 5 oldest of {count(a.overdueOrders.length, "late order")}.</p>}
          {a.orders.avgLeadDays !== null && <p className={styles.meta}>Deliveries take {a.orders.avgLeadDays.toFixed(1)} days on average.</p>}
          {a.orders.fillRate !== null && <p className={styles.meta}>Suppliers have delivered {Math.round(a.orders.fillRate * 100)}% of what was ordered.</p>}
        </section>
      </div>
    </>
  );
}
