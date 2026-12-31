import styles from "./charts.module.css";

// A thin bar inside a table cell; the cell's number says the same thing, so it is decorative.
export function Meter({ value, max, tone }: { value: number; max: number; tone?: "warn" }) {
  return (
    <span className={styles.meter} aria-hidden>
      <span data-tone={tone} style={{ width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%` }} />
    </span>
  );
}
