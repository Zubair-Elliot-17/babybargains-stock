import styles from "./charts.module.css";
import { SrTable } from "./SrTable";

export interface Bar {
  name: string;
  value: number;
  text: string; // the value as shown at the bar's tip
}

// Horizontal bars from one baseline.
export function BarList({ label, caption, head, bars }: { label: string; caption: string; head: string[]; bars: Bar[] }) {
  const top = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div className={styles.chart}>
      <div className={styles.bars} role="img" aria-label={label}>
        {bars.map((b) => (
          <div key={b.name} className={styles.barRow} title={`${b.name}: ${b.text}`}>
            <span className={styles.barName}>{b.name}</span>
            <span className={styles.track}>
              <span className={styles.bar} style={{ width: `${(b.value / top) * 100}%` }} />
            </span>
            <span className={styles.barValue}>{b.text}</span>
          </div>
        ))}
      </div>
      <SrTable caption={caption} head={head} rows={bars.map((b) => [b.name, b.text])} />
    </div>
  );
}

// A thin bar inside a table cell; the cell's number says the same thing, so it is decorative.
export function Meter({ value, max, tone }: { value: number; max: number; tone?: "warn" }) {
  return (
    <span className={styles.meter} aria-hidden>
      <span data-tone={tone} style={{ width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%` }} />
    </span>
  );
}
