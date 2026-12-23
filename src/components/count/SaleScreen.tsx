"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { money } from "@/lib/format";
import { postCommand } from "@/lib/postCommand";
import { enterPick, searchProducts } from "@/lib/productSearch";
import { EMPTY_SALE, saleStore, type Line } from "./saleStore";
import { SearchResults } from "./SearchResults";
import styles from "./count.module.css";

type SaleProduct = { sku: string; name: string; price: number };

// Till-style basket (design D23): search, quantity, add; one sale posts every line FIFO or none.
export function SaleScreen({ products, owner }: { products: SaleProduct[]; owner: string }) {
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const store = saleStore(owner);
  const sale = useSyncExternalStore(store.subscribe, store.get, () => EMPTY_SALE);
  const { basket, locked, notice, warning, busy } = sale; // locked: outcome unknown, only an identical resend is allowed
  // A reload mid-request restores locked with no answer to show.
  const error = sale.error ?? (locked && !busy ? "No answer yet. It may have been saved: send again to check." : undefined);
  const total = basket.reduce((n, l) => n + l.qty * l.price, 0);

  const matches = useMemo(() => searchProducts(products, query), [query, products]);

  // The box is disabled while locked, so focus can only go back once the unlock has rendered.
  const wasLocked = useRef(locked);
  useEffect(() => {
    if (wasLocked.current && !locked) searchRef.current?.focus();
    wasLocked.current = locked;
  }, [locked]);

  const edit = (next: (b: Line[]) => Line[]) => {
    const now = store.get();
    if (!now.locked) store.set({ id: now.id || crypto.randomUUID(), basket: next(now.basket), locked: false, warning: now.warning });
  };

  function add(p: SaleProduct) {
    if (locked) return;
    edit((b) => (b.some((l) => l.sku === p.sku) ? b.map((l) => (l.sku === p.sku ? { ...l, qty: Math.min(999, l.qty + 1), short: false } : l)) : [...b, { ...p, qty: 1 }]));
    setQuery("");
    searchRef.current?.focus();
  }

  const setQty = (sku: string, qty: number) =>
    edit((b) => (qty <= 0 ? b.filter((l) => l.sku !== sku) : b.map((l) => (l.sku === sku ? { ...l, qty: Math.min(999, qty), short: false } : l))));

  // Everything about the request lives in the store, so a reopened screen sees it in flight and can't send a second.
  async function record() {
    const sent = store.get();
    if (sent.busy) return;
    store.set({ ...sent, locked: true, busy: true, error: undefined }); // saved as unknown before sending, in case we never hear back
    const id = { current: sent.id };
    const r = await postCommand<{ total: number }>("/api/sales", { lines: sent.basket.map((l) => ({ sku: l.sku, qty: l.qty })) }, id);
    if (!("error" in r)) return store.set({ ...EMPTY_SALE, notice: `Sale recorded · ${money(r.result.total)}` });
    // A resend refused for the session, its id or the rate limit says nothing about the first send: stay locked on the same id.
    if (sent.locked && ["FORBIDDEN", "COMMAND_ID_REUSED", "RATE_LIMITED"].includes(r.code ?? "")) return store.set({ ...sent, busy: false, error: `${r.error}. The sale may already be recorded: check before ringing it again.` });
    // Short stock refuses the whole sale; mark every short line (no quantities: the count stays blind).
    const short = new Set(r.code === "INSUFFICIENT_STOCK" && Array.isArray(r.details) ? (r.details as { sku: string }[]).map((d) => d.sku) : null);
    const lines = short.size ? sent.basket.map((l) => ({ ...l, short: short.has(l.sku) })) : sent.basket;
    store.set({ id: id.current, basket: lines, locked: !!r.unknown, error: r.error, warning: sent.warning });
  }

  return (
    <div className={styles.screen}>
      <h1 className="sr-only">Record sale</h1>
      <div className={styles.searchBar}>
        <label htmlFor="sale-search" className="sr-only">Scan or search product</label>
        <input id="sale-search" ref={searchRef} className="input" placeholder="Scan or search product" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          const p = enterPick(products, e.currentTarget.value);
          if (p) add(p);
          else e.currentTarget.select(); // the next scan replaces it
        }} autoComplete="off" disabled={locked} />
      </div>
      <SearchResults query={query} matches={matches} detail={(p) => money(p.price)} onPick={add} />
      {warning && <p className="banner banner-error" role="alert">{warning}</p>}
      {notice && <p className={styles.notice} role="status">{notice}</p>}

      {basket.length === 0 ? (
        <p className={styles.hint}>Scan a label or type at least two letters to add products to the sale.</p>
      ) : (
        <section aria-label="Sale">
          <h2 className={styles.subhead}>Sale · {basket.length} {basket.length === 1 ? "line" : "lines"}</h2>
          <ul className={styles.recent}>
            {basket.map((l) => (
              <li key={l.sku} className={styles.saleLine}>
                <span>
                  {l.name}
                  {l.short && <span className={styles.saleShort}> · Not enough on record</span>}
                </span>
                <span className={styles.stepper}>
                  <button className={styles.step} disabled={locked} onClick={() => setQty(l.sku, l.qty - 1)} aria-label={`One fewer ${l.name}`}>−</button>
                  <span aria-label={`Quantity of ${l.name}`}>{l.qty}</span>
                  <button className={styles.step} disabled={locked} onClick={() => setQty(l.sku, l.qty + 1)} aria-label={`One more ${l.name}`}>+</button>
                </span>
                <span className="num">{money(l.qty * l.price)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {error && <p className="banner banner-error" role="alert">{error}</p>}

      <footer className={styles.footer}>
        <span>{money(total)}</span>
        <button className="btn btn-primary" disabled={busy || basket.length === 0} onClick={record}>
          {busy ? "Recording…" : locked ? `Send again ${money(total)}` : `Record sale ${money(total)}`}
        </button>
      </footer>
    </div>
  );
}
