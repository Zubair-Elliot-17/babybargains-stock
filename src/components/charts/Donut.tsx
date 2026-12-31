import styles from "./charts.module.css";
import { SrTable } from "./SrTable";

// Same colour per category as its icon in globals.css.
export const CATEGORY_COLORS = { cot: "var(--color-chart-1)", pram: "var(--color-coral)", monitor: "var(--color-chart-4)", clothing: "var(--color-chart-5)", toy: "var(--color-chart-3)" };

export interface Slice {
  name: string;
  value: number;
  text: string; // the value as shown in the legend
  color: string;
}

// Part-to-whole ring with its legend: names and values are printed, so colour is never the only signal.
export function Donut({ label, caption, head, total, slices }: { label: string; caption: string; head: string[]; total: string; slices: Slice[] }) {
  const sum = slices.reduce((n, s) => n + s.value, 0) || 1;
  const share = (v: number) => (v / sum) * 100;
  const gap = slices.length > 1 ? 0.6 : 0;
  const percent = (v: number) => `${Math.round(share(v))}%`;
  return (
    <div className={styles.chart}>
      <div className={styles.donut} role="img" aria-label={label}>
        <div className={styles.ring}>
          <svg viewBox="0 0 100 100" focusable="false">
            {slices.map((s, i) => (
              <circle
                key={s.name}
                cx="50"
                cy="50"
                r="42"
                pathLength="100"
                style={{ stroke: s.color }}
                strokeDasharray={`${Math.max(0.3, share(s.value) - gap)} 100`}
                strokeDashoffset={-share(slices.slice(0, i).reduce((n, x) => n + x.value, 0))}
              >
                <title>{`${s.name}: ${s.text} (${percent(s.value)})`}</title>
              </circle>
            ))}
          </svg>
          <span><strong>{total}</strong>total</span>
        </div>
        <ul className={styles.slices}>
          {slices.map((s) => (
            <li key={s.name}>
              <span className={styles.swatch} style={{ background: s.color }} />
              <span>{s.name}</span>
              <strong>{s.text}</strong>
              <span>{percent(s.value)}</span>
            </li>
          ))}
        </ul>
      </div>
      <SrTable caption={caption} head={[...head, "Share"]} rows={slices.map((s) => [s.name, s.text, percent(s.value)])} />
    </div>
  );
}
