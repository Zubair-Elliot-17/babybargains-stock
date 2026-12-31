import { describe, expect, it } from "vitest";
import { stockFill, stockStatus } from "@/lib/stockLevel";

describe("stock status", () => {
  it("is out at zero, even when also below the reorder point", () => {
    expect(stockStatus({ onHand: 0, low: true })).toBe("out");
    expect(stockStatus({ onHand: 0, low: false })).toBe("out");
  });
  it("is low or ok otherwise", () => {
    expect(stockStatus({ onHand: 3, low: true })).toBe("low");
    expect(stockStatus({ onHand: 3, low: false })).toBe("ok");
  });
});

describe("stock level bar", () => {
  it("puts the reorder point halfway and stops at full", () => {
    expect(stockFill(10, 10)).toBe(0.5);
    expect(stockFill(50, 10)).toBe(1);
    expect(stockFill(0, 10)).toBe(0);
  });
  it("handles a product with no reorder point", () => {
    expect(stockFill(4, 0)).toBe(1);
    expect(stockFill(0, 0)).toBe(0);
  });
});
