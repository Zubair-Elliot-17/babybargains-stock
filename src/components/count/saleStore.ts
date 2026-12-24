// The till basket outlives the Sale screen (tab switches, reloads): kept in sessionStorage with its request
// id and locked state, so after an unknown outcome only the identical request can be sent again.

export type Line = { sku: string; name: string; price: number; qty: number; short?: boolean };
// busy: a request is in flight (memory only). warning: an unconfirmed sale was dropped.
export type Sale = { id: string; basket: Line[]; locked: boolean; busy?: boolean; error?: string; notice?: string; warning?: string };

export const EMPTY_SALE: Sale = { id: "", basket: [], locked: false };
const KEY = "bb-sale";
export const DROPPED_WARNING = "An unconfirmed sale was cleared at sign-in. Check it was recorded before ringing it again";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createSaleStore(owner: string, storage: Store | null) {
  let state = EMPTY_SALE;
  let retired = false;
  const persist = () => {
    try {
      if (state.basket.length || state.warning) storage?.setItem(KEY, JSON.stringify({ owner, sale: { ...state, busy: undefined } }));
      else storage?.removeItem(KEY);
    } catch {
      // storage full or blocked: the basket still survives tab switches in memory
    }
  };
  const listeners = new Set<() => void>();
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? "null");
    if (saved?.owner === owner && Array.isArray(saved.sale?.basket)) state = saved.sale;
    else if (saved) {
      // another sign-in or branch: never carry its basket over, but say if it may or may not have sold
      if (saved.sale?.locked || saved.sale?.warning) state = { ...EMPTY_SALE, warning: DROPPED_WARNING };
      persist();
    }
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
      if (retired) return; // a late answer for an old sign-in must not touch the new one's storage
      state = next;
      persist();
      listeners.forEach((l) => l());
    },
    retire() {
      retired = true;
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
    current?.retire();
    current = createSaleStore(owner, storage);
  }
  return current;
}
