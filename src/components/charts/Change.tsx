import styles from "./charts.module.css";

// Signed change: arrow, sign and colour together, so colour is never the only signal.
export function Change({ value, period }: { value: number | null; period?: string }) {
  const vs = period ? ` vs ${period}` : "";
  if (value === null || !Number.isFinite(value)) return <span className={styles.change}>{period ? "Nothing to compare" : "–"}</span>;
  const pct = Math.round(value * 1000) / 10;
  const dir = pct > 0 ? "up" : pct < 0 ? "down" : "flat";
  return (
    <span className={styles.change} data-dir={dir}>
      <span aria-hidden>{dir === "up" ? "▲" : dir === "down" ? "▼" : "■"}</span> {pct > 0 ? "+" : pct < 0 ? "−" : "±"}
      {Math.abs(pct).toFixed(1)}%{vs}
    </span>
  );
}
