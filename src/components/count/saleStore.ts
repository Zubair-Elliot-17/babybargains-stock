// The till basket outlives the Sale screen (tab switches, reloads): kept in sessionStorage with its request
// id and locked state, so after an unknown outcome only the identical request can be sent again.

export type Line = { sku: string; name: string; price: number; qty: number; short?: boolean };
export type Sale = { id: string; basket: Line[]; locked: boolean; error?: string; notice?: string };

export const EMPTY_SALE: Sale = { id: "", basket: [], locked: false };
const KEY = "bb-sale";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createSaleStore(owner: string, storage: Store | null) {
  let state = EMPTY_SALE;
  const listeners = new Set<() => void>();
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? "null");
    if (saved?.owner === owner && Array.isArray(saved.sale?.basket)) state = saved.sale;
    else storage?.removeItem(KEY); // another sign-in or branch: never carry its basket over
  } catch {
    // unreadable or blocked storage: start empty
  }
  return {
    owner,
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set(next: Sale) {
      state = next;
      try {
        if (next.basket.length) storage?.setItem(KEY, JSON.stringify({ owner, sale: next }));
        else storage?.removeItem(KEY);
      } catch {
        // storage full or blocked: the basket still survives tab switches in memory
      }
      listeners.forEach((l) => l());
    },
  };
}

let current: ReturnType<typeof createSaleStore> | undefined;

// One store per sign-in, kept across client navigations.
export function saleStore(owner: string) {
  if (current?.owner !== owner) {
    let storage: Store | null = null;
    try {
      storage = globalThis.sessionStorage ?? null;
    } catch {
      // blocked storage
    }
    current = createSaleStore(owner, storage);
  }
  return current;
}
