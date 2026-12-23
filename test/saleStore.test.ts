import { describe, expect, it } from "vitest";
import { createSaleStore, EMPTY_SALE, type Sale } from "@/components/count/saleStore";

const storage = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const sale: Sale = { id: "cmd-1", locked: true, basket: [{ sku: "S", name: "Rattle", price: 100, qty: 2 }] };

describe("sale basket store", () => {
  it("restores a locked basket with the same request id", () => {
    const s = storage();
    createSaleStore("BR-A:1", s).set(sale);
    expect(createSaleStore("BR-A:1", s).get()).toEqual(sale);
  });

  it("drops the basket for another sign-in or branch", () => {
    const s = storage();
    createSaleStore("BR-A:1", s).set(sale);
    expect(createSaleStore("BR-B:2", s).get()).toEqual(EMPTY_SALE);
    expect(s.m.size).toBe(0);
  });

  it("forgets a recorded sale", () => {
    const s = storage();
    const store = createSaleStore("o", s);
    store.set(sale);
    store.set({ ...EMPTY_SALE, notice: "Sale recorded" });
    expect(s.m.size).toBe(0);
  });

  it("starts empty from unreadable, blocked or missing storage and still keeps the basket in memory", () => {
    const s = storage();
    s.setItem("bb-sale", "{not json");
    expect(createSaleStore("o", s).get()).toEqual(EMPTY_SALE);
    const blocked = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => {} };
    for (const st of [blocked, null]) {
      const store = createSaleStore("o", st);
      store.set(sale);
      expect(store.get()).toEqual(sale);
    }
  });
});
