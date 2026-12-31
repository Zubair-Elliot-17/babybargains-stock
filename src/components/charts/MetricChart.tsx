"use client";

import { useId, useRef, useState, type PointerEvent } from "react";
import { Change } from "./Change";
import { IconChip } from "./Icon";
import styles from "./charts.module.css";
import { niceCeil } from "./scale";
import { SrTable } from "./SrTable";

// Text arrives preformatted from the server, so server and browser can't disagree on locale output.
export interface Metric {
  id: "sales" | "units" | "price";
  label: string;
  total: string;
  change: number | null;
  values: (number | null)[]; // null = nothing to plot that day
  texts: string[];
  previous: (number | null)[] | null;
  previousTexts: string[]; // "value (date)"
  axis: [string, string, string]; // max, half, zero
}

// Metric cards as tabs over one chart. The native range input gives pointer, touch and keyboard reading of any point.
export function MetricChart({ metrics, names, unit, phrase }: { metrics: Metric[]; names: string[]; unit: "day" | "week"; phrase: string }) {
  const [selected, setSelected] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const m = metrics[selected];
  const n = names.length;
  const max = niceCeil(Math.max(1, ...m.values.map((v) => v ?? 0), ...(m.previous ?? []).map((v) => v ?? 0)));
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * 1000 : 500);
  const y = (v: number) => 100 - (v / max) * 100;
  // "h0" makes a lone point between gaps show as a dot (round line caps).
  const path = (vs: (number | null)[]) => vs.map((v, i) => (v === null ? "" : `${i && vs[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(2)}h0`)).join("");
  // The soft fill under this period's line: one closed shape per unbroken run of days.
  const area = m.values
    .flatMap((v, i) => (v === null ? [] : [`${i && m.values[i - 1] !== null ? "L" : `M${x(i).toFixed(1)} 100L`}${x(i).toFixed(1)} ${y(v).toFixed(2)}${i < n - 1 && m.values[i + 1] !== null ? "" : `L${x(i).toFixed(1)} 100Z`}`]))
    .join("");
  const read = (i: number) => `${unit === "week" ? "Week of " : ""}${names[i]}: ${m.texts[i]}${m.previous ? `, previous ${m.previousTexts[i]}` : ""}`;
  const title = `${m.label} by ${unit}, last ${phrase}`;
  const ticks = [...new Set([0, 1, 2, 3].map((i) => Math.round((i * (n - 1)) / 3)))];

  const select = (i: number) => {
    const next = (i + metrics.length) % metrics.length;
    setSelected(next);
    tabs.current[next]?.focus();
  };
  const point = (e: PointerEvent<HTMLInputElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - box.left) / box.width) * (n - 1)))));
  };

  return (
    <div className="panel">
      <div className={styles.tabs} role="tablist" aria-label="Choose what the chart shows">
        {metrics.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { tabs.current[i] = el; }}
            type="button"
            role="tab"
            id={`${id}-${t.id}`}
            aria-selected={i === selected}
            aria-controls={`${id}-panel`}
            tabIndex={i === selected ? 0 : -1}
            className={styles.tab}
            onClick={() => setSelected(i)}
            onKeyDown={(e) => {
              const to = { ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: metrics.length - 1 }[e.key];
              if (to === undefined) return;
              e.preventDefault();
              select(to);
            }}
          >
            <IconChip name={t.id} />
            <span className={styles.tabLabel}>{t.label}</span>
            <span className={styles.tabValue}>{t.total}</span>
            <Change value={t.change} />
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${m.id}`}>
        <p className={styles.readout}>{at === null ? `Point at the chart to see a ${unit}.` : read(at)}</p>
        <div className={styles.chart}>
          <div className={styles.line} role="img" aria-label={`${title}: ${m.total} overall.`}>
            <div className={styles.yAxis} aria-hidden>
              {m.axis.map((label, i) => <span key={i} style={{ top: `${i * 50}%` }}>{label}</span>)}
            </div>
            <div className={styles.plot}>
              {[0, 50].map((top) => <span key={top} className={styles.grid} style={{ top: `${top}%` }} />)}
              <svg viewBox="0 0 1000 100" preserveAspectRatio="none" focusable="false">
                <path className={styles.area} d={area} />
                {m.previous && <path className={styles.previous} d={path(m.previous)} vectorEffect="non-scaling-stroke" />}
                <path className={styles.stroke} d={path(m.values)} vectorEffect="non-scaling-stroke" />
              </svg>
              {at !== null && (
                <>
                  <span className={styles.cursor} style={{ left: `${x(at) / 10}%` }} />
                  {m.values[at] !== null && <span className={styles.dot} style={{ left: `${x(at) / 10}%`, top: `${y(m.values[at])}%` }} />}
                </>
              )}
              <div className={`${styles.xAxis} ${styles.edgeTicks}`}>
                {ticks.map((i) => <span key={i} style={{ left: `${x(i) / 10}%` }}>{names[i]}</span>)}
              </div>
            </div>
          </div>
          <input
            className={styles.scrub}
            type="range"
            min={0}
            max={n - 1}
            value={at ?? n - 1}
            aria-label={`Pick a ${unit} on the chart`}
            aria-valuetext={read(at ?? n - 1)}
            onChange={(e) => setAt(Number(e.target.value))}
            onFocus={() => setAt((i) => i ?? n - 1)}
            onPointerDown={point}
            onPointerMove={point}
            onPointerLeave={(e) => { if (e.pointerType === "mouse" && document.activeElement !== e.currentTarget) setAt(null); }}
          />
          <SrTable
            caption={title}
            head={[unit === "week" ? "Week starting" : "Day", m.label, ...(m.previous ? ["Previous period"] : [])]}
            rows={names.map((name, i) => [name, m.texts[i], ...(m.previous ? [m.previousTexts[i]] : [])])}
          />
        </div>
        {m.previous && (
          <ul className={styles.legend}>
            <li><span className={styles.key} />Last {phrase}</li>
            <li><span className={`${styles.key} ${styles.keyPrevious}`} />Previous {phrase}</li>
          </ul>
        )}
      </div>
    </div>
  );
}
