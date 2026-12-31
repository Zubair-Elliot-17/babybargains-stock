import type { Db } from "mongodb";
import { cols } from "../collections";
import { ProductCategory, type Product } from "../schemas";
import { DAY } from "./fold";
import { salesWindowEnd } from "./insights";

// Read model for the manager Trends screen: units sold, indexed like Google Trends (the busiest point = 100).

export const CATEGORY_LABELS: Record<Product["category"], string> = { cot: "Cots", pram: "Prams", monitor: "Monitors", clothing: "Clothing", toy: "Toys" };
export const MAX_TERMS = 5;
export const RANGES = {
  "30d": { label: "Past 30 days", buckets: 30, size: 1 },
  "90d": { label: "Past 90 days", buckets: 13, size: 7 },
  "12m": { label: "Past 12 months", buckets: 52, size: 7 },
} as const;
export type Range = keyof typeof RANGES;
const RISING_MIN = 5; // units in the later half before a product can be "rising": keeps one-off sales out

export type Term = { kind: "cat"; id: Product["category"] } | { kind: "sku"; id: string };
export const termKey = (t: Term) => `${t.kind}:${t.id}`;

export interface Trends {
  terms: { key: string; name: string; values: number[]; units: number; avg: number }[]; // values: 0-100 per bucket
  buckets: string[]; // ISO date each bucket starts, oldest first; the last ends today (earlier if the data trails)
  branches: { branchId: string; name: string; code: string; units: number[]; index: number[] }[]; // per term; index 0-100 by share of the branch's sales
  top: { sku: string; name: string; units: number; index: number }[];
  rising: { sku: string; name: string; units: number; growth: number | null }[]; // null = no sales in the earlier half (breakout)
}

// Parses `t` params ("cat:pram", "sku:COT-1") against the catalogue: unknown, duplicate or extra terms are dropped.
export function parseTerms(raw: string[], products: { _id: string }[]): Term[] {
  const skus = new Set(products.map((p) => p._id));
  const out = new Map<string, Term>();
  for (const r of raw) {
    const [kind, id] = [r.slice(0, r.indexOf(":")), r.slice(r.indexOf(":") + 1)];
    const t: Term | null = kind === "cat" && ProductCategory.safeParse(id).success ? { kind, id: id as Product["category"] } : kind === "sku" && skus.has(id) ? { kind, id } : null;
    if (t && out.size < MAX_TERMS) out.set(termKey(t), t);
  }
  return [...out.values()];
}

export async function trends(db: Db, opts: { terms: Term[]; range: Range; branchId?: string; now?: Date }): Promise<Trends> {
  const c = cols(db);
  const now = opts.now ?? new Date();
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const end = await salesWindowEnd(c, now);
  const today = end < midnight ? end - DAY : midnight; // the last day charted: today, unless the data trails
  const { buckets, size } = RANGES[opts.range];
  const days = buckets * size;
  const [products, branches] = await Promise.all([
    c.products.find({}, { projection: { name: 1, category: 1 } }).toArray(),
    c.branches.find({}, { projection: { name: 1, code: 1 } }).sort({ name: 1 }).toArray(),
  ]);
  const product = new Map(products.map((p) => [p._id, p]));
  const skusOf = (t: Term) => (t.kind === "sku" ? [t.id] : products.filter((p) => p.category === t.id).map((p) => p._id));
  // Related products come from the categories the terms belong to.
  const scopeCats = new Set(opts.terms.map((t) => (t.kind === "cat" ? t.id : product.get(t.id)!.category)));
  const scope = products.filter((p) => scopeCats.has(p.category)).map((p) => p._id);

  // Group in the database down to (sku, bucket, half) and (branch, sku): far fewer rows than one per sku per day.
  const start = new Date(today - (days - 1) * DAY);
  const half = Math.floor(days / 2);
  const inRange = [{ $match: { day: { $gte: start, $lt: new Date(today + DAY) } } }, { $unwind: "$lines" }];
  const units = { $sum: "$lines.qty" };
  const [bySku, byBranch] = await Promise.all([
    c.salesDays.aggregate<{ _id: { sku: string; bucket: number; late: boolean }; units: number }>([
      ...(opts.branchId ? [{ $match: { branchId: opts.branchId } }] : []),
      ...inRange,
      { $match: { "lines.sku": { $in: scope } } },
      { $group: { _id: { sku: "$lines.sku", bucket: { $floor: { $divide: [{ $subtract: ["$day", start] }, size * DAY] } }, late: { $gte: ["$day", new Date(start.getTime() + half * DAY)] } }, units } },
    ]).toArray(),
    c.salesDays.aggregate<{ _id: { branchId: string; sku: string }; units: number }>([...inRange, { $group: { _id: { branchId: "$branchId", sku: "$lines.sku" }, units } }]).toArray(),
  ]);

  const perSku = new Map<string, { series: number[]; early: number; late: number }>();
  for (const { _id, units } of bySku) {
    let s = perSku.get(_id.sku);
    if (!s) perSku.set(_id.sku, (s = { series: Array(buckets).fill(0), early: 0, late: 0 }));
    s.series[_id.bucket] += units;
    s[_id.late ? "late" : "early"] += units;
  }
  const raw = opts.terms.map((t) => {
    const series: number[] = Array(buckets).fill(0);
    for (const sku of skusOf(t)) perSku.get(sku)?.series.forEach((u, i) => (series[i] += u));
    return series;
  });
  const peak = Math.max(0, ...raw.flat());
  const index = (v: number, top: number) => (top > 0 ? Math.round((v / top) * 100) : 0);
  const terms = opts.terms.map((t, i) => {
    const values = raw[i].map((v) => index(v, peak));
    return {
      key: termKey(t),
      name: t.kind === "cat" ? CATEGORY_LABELS[t.id] : product.get(t.id)!.name,
      values,
      units: raw[i].reduce((a, b) => a + b, 0),
      avg: Math.round(values.reduce((a, b) => a + b, 0) / buckets),
    };
  });

  // By branch: each term's share of all units the branch sold, indexed so the highest share = 100 (Google's regional interest).
  const branchUnits = new Map<string, number>();
  const total = new Map<string, number>();
  for (const { _id, units } of byBranch) {
    branchUnits.set(`${_id.branchId}|${_id.sku}`, units);
    total.set(_id.branchId, (total.get(_id.branchId) ?? 0) + units);
  }
  const rows = branches.map((b) => {
    const units = opts.terms.map((t) => skusOf(t).reduce((n, sku) => n + (branchUnits.get(`${b._id}|${sku}`) ?? 0), 0));
    return { branchId: b._id, name: b.name, code: b.code, units, share: units.map((u) => (total.get(b._id) ? u / total.get(b._id)! : 0)) };
  });
  const topShare = opts.terms.map((_, i) => Math.max(0, ...rows.map((r) => r.share[i])));
  const branchRows = rows.map(({ share, ...r }) => ({ ...r, index: share.map((s, i) => index(s, topShare[i])) }));

  // Top: most units in the range. Rising: daily rate in the later half against the earlier half.
  const related = scope.map((sku) => {
    const { early, late } = perSku.get(sku) ?? { early: 0, late: 0 };
    return { sku, name: product.get(sku)!.name, units: early + late, late, growth: early > 0 ? (late / (days - half)) / (early / half) - 1 : null };
  });
  const topUnits = Math.max(0, ...related.map((r) => r.units));
  return {
    terms,
    buckets: Array.from({ length: buckets }, (_, b) => new Date(today - (days - 1 - b * size) * DAY).toISOString().slice(0, 10)),
    branches: branchRows,
    top: related
      .filter((r) => r.units > 0)
      .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name))
      .slice(0, 10)
      .map((r) => ({ sku: r.sku, name: r.name, units: r.units, index: index(r.units, topUnits) })),
    rising: related
      .filter((r) => r.late >= RISING_MIN && (r.growth === null || r.growth > 0))
      .sort((a, b) => (b.growth ?? Infinity) - (a.growth ?? Infinity) || b.late - a.late || a.name.localeCompare(b.name))
      .slice(0, 10)
      .map((r) => ({ sku: r.sku, name: r.name, units: r.late, growth: r.growth })),
  };
}
