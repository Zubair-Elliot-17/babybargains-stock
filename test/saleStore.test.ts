import { describe, expect, it } from "vitest";
import { createSaleStore, DROPPED_WARNING, EMPTY_SALE, saleStore, type Sale } from "@/components/count/saleStore";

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

  it("drops an unlocked basket for another sign-in or branch without a word", () => {
    const s = storage();
    createSaleStore("BR-A:1", s).set({ ...sale, locked: false });
    expect(createSaleStore("BR-B:2", s).get()).toEqual(EMPTY_SALE);
    expect(s.m.size).toBe(0);
  });

  it("warns when the dropped basket was unconfirmed, until the warning is cleared", () => {
    const s = storage();
    createSaleStore("BR-A:1", s).set(sale);
    const warned = { ...EMPTY_SALE, warning: DROPPED_WARNING };
    expect(createSaleStore("BR-A:2", s).get()).toEqual(warned);
    expect(createSaleStore("BR-A:2", s).get()).toEqual(warned); // survives a reload
    createSaleStore("BR-A:2", s).set(EMPTY_SALE);
    expect(s.m.size).toBe(0);
  });

  it("never restores a request as in flight", () => {
    const s = storage();
    createSaleStore("o", s).set({ ...sale, busy: true });
    expect(createSaleStore("o", s).get().busy).toBeUndefined();
  });

  it("ignores a late write from the previous sign-in's store", () => {
    const s = storage();
    Object.assign(globalThis, { sessionStorage: s });
    const old = saleStore("BR-A:1");
    old.set(sale);
    const next = saleStore("BR-A:2");
    next.set({ ...sale, id: "cmd-2" });
    old.set(EMPTY_SALE);
    old.set(sale);
    expect(next.get().id).toBe("cmd-2");
    expect(JSON.parse(s.m.get("bb-sale")!)).toMatchObject({ owner: "BR-A:2", sale: { id: "cmd-2" } });
    Reflect.deleteProperty(globalThis, "sessionStorage");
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
