import styles from "./Stats.module.css";

export interface Stat {
  label: string;
  value: string | number;
  hint?: string;
  icon: "box" | "low" | "out" | "layers" | "swap" | "money" | "truck" | "check";
  tone?: "warning" | "recall" | "coral" | "slate";
}

// Summary cards above a table; the icon chip is decorative (see .icon in globals.css).
export function Stats({ items }: { items: Stat[] }) {
  return (
    <dl className={styles.stats}>
      {items.map((s) => (
        <div key={s.label} className={`panel ${styles.stat}`}>
          <span className="icon" data-icon={s.icon} data-tone={s.tone} aria-hidden />
          <dt>{s.label}</dt>
          <dd className={styles.value}>{typeof s.value === "number" ? s.value.toLocaleString("en-GB") : s.value}</dd>
          {s.hint && <dd className={styles.hint}>{s.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}
