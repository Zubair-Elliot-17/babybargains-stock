import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BarList } from "@/components/charts/BarList";
import { Change } from "@/components/charts/Change";
import { MetricChart, type Metric } from "@/components/charts/MetricChart";
import { niceCeil } from "@/components/charts/scale";

// Each chart: a role="img" with a one-sentence label, then a sibling sr-only table (not inside the img).
function parts(el: ReactElement) {
  const html = renderToStaticMarkup(el);
  const [visual, table = ""] = html.split('<div class="sr-only"><table>');
  return { visual, table, label: visual.match(/role="img" aria-label="([^"]*)"/)?.[1], rows: table.match(/<th scope="row">/g)?.length ?? 0 };
}

describe("chart primitives", () => {
  const metric: Metric = {
    id: "sales", label: "Sales", total: "£21", change: 0.5, values: [5, null, 7], texts: ["£5", "no sales", "£7"],
    previous: [1, 2, 3], previousTexts: ["£1", "£2", "£3"], axis: ["£10", "£5", "£0"],
  };
  const chart = (m: Metric) => parts(createElement(MetricChart, { metrics: [m, { ...metric, id: "units", label: "Items sold" }], names: ["1 Jun", "2 Jun", "3 Jun"], unit: "day", phrase: "7 days" }));

  it("metric chart names the plot, lists every day with the previous period, and reads out by slider", () => {
    const p = chart(metric);
    expect(p.label).toBe("Sales by day, last 7 days: £21 overall.");
    expect(p.rows).toBe(3);
    expect(p.visual).not.toContain("<table");
    expect(p.visual).toContain('aria-valuetext="3 Jun: £7, previous £3"');
    expect(p.visual.match(/role="tab"/g)).toHaveLength(2);
    expect(p.visual.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(p.visual).toMatch(/d="M0\.0 50\.00h0M1000\.0 30\.00h0"/); // a gap, not a line through the missing day
    expect(p.table).toContain('<th scope="col">Previous period</th>');
  });

  it("metric chart drops the previous line and column when there is nothing to compare", () => {
    const p = chart({ ...metric, previous: null, previousTexts: [] });
    expect(p.table).not.toContain("Previous period");
    expect(p.visual).not.toContain("previous");
  });

  it("bar list lists every bar in its table", () => {
    const p = parts(createElement(BarList, { label: "By category.", caption: "Sales", head: ["Category", "Sales"], bars: [{ name: "Cots", value: 9, text: "£9" }, { name: "Toys", value: 0, text: "£0" }] }));
    expect(p.label).toBe("By category.");
    expect(p.rows).toBe(2);
    expect(p.table).toContain('<th scope="row">Cots</th><td>£9</td>');
  });

  it("rounds axis maxima to 1, 2 or 5 times a power of ten", () => {
    expect([niceCeil(1), niceCeil(7), niceCeil(12), niceCeil(26_000), niceCeil(5_000_001)]).toEqual([1, 10, 20, 50_000, 10_000_000]);
  });
});

describe("change chip", () => {
  it("never shows Infinity when there is nothing to compare with", () => {
    const html = (value: number | null, period?: string) => renderToStaticMarkup(createElement(Change, { value, period }));
    expect(html(null)).toContain("–");
    expect(html(Infinity, "previous 7 days")).toContain("Nothing to compare");
    expect(html(0.042)).toMatch(/▲<\/span> \+4\.2%</);
    expect(html(-0.5, "previous 7 days")).toMatch(/▼<\/span> −50\.0% vs previous 7 days/);
  });
});
