import styles from "./charts.module.css";

const PATHS = {
  sales: "M3 17l5-5 4 3 6-7M14 8h5v5",
  units: "M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8",
  price: "M3 12V4h8l10 10-8 8zM7.5 8h.01",
  note: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z",
  low: "M12 4l9 16H3zM12 10v4M12 17h.01",
  idle: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2",
  late: "M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19h.01M17 19h.01",
};

// A decorative icon in a tinted square; the text beside it carries the meaning.
export function IconChip({ name, tone }: { name: keyof typeof PATHS; tone?: "coral" | "amber" }) {
  return (
    <span className={styles.chip} data-tone={tone} aria-hidden>
      <svg viewBox="0 0 24 24" focusable="false"><path d={PATHS[name]} /></svg>
    </span>
  );
}
