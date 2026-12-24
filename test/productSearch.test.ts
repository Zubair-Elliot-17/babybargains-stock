import { describe, expect, it } from "vitest";
import { enterPick, searchProducts } from "@/lib/productSearch";

const products = [
  { sku: "TOY-1", name: "Rattle" },
  { sku: "TOY-10", name: "Rattle Deluxe" },
  { sku: "COT-A", name: "Dreamtime Cot" },
];

describe("product search", () => {
  it("needs two characters, and matches SKU or name", () => {
    expect(searchProducts(products, "r")).toEqual([]);
    expect(searchProducts(products, " rattle ").map((p) => p.sku)).toEqual(["TOY-1", "TOY-10"]);
  });

  it("Enter takes an exact SKU even when it prefixes another, in any case", () => {
    expect(enterPick(products, " toy-1\t")?.sku).toBe("TOY-1");
  });

  it("a scanned code never falls back to a lookalike; typed text still picks its only match", () => {
    const only10 = [{ sku: "TOY-10", name: "Rattle Deluxe" }, { sku: "COT-A", name: "Drop-side Cot" }];
    expect(enterPick(only10, "TOY-1")).toBeUndefined();
    expect(enterPick(only10, "drop-side")?.sku).toBe("COT-A");
    expect(enterPick(only10, "deluxe")?.sku).toBe("TOY-10");
  });

  it("Enter takes a single match, and nothing when empty, ambiguous or unmatched", () => {
    expect(enterPick(products, "dreamtime")?.sku).toBe("COT-A");
    for (const q of ["", "  ", "c", "rattle", "zzz"]) expect(enterPick(products, q)).toBeUndefined();
  });
});
