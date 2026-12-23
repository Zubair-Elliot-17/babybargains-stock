type Searchable = { sku: string; name: string };

export function searchProducts<T extends Searchable>(products: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  return products.filter((p) => p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q));
}

// One hyphenated word starting like our SKUs ("TOY-…"): a scanned label, not typed search text.
export function looksLikeSku(products: Searchable[], query: string): boolean {
  const q = query.trim().toLowerCase();
  const prefix = q.slice(0, q.indexOf("-") + 1);
  return !!prefix && !/\s/.test(q) && products.some((p) => p.sku.toLowerCase().startsWith(prefix));
}

// Enter: an exact SKU wins; typed text may also pick its only match, a code never does.
export function enterPick<T extends Searchable>(products: T[], query: string): T | undefined {
  const q = query.trim().toLowerCase();
  const exact = products.find((p) => p.sku.toLowerCase() === q);
  if (exact || looksLikeSku(products, q)) return exact;
  const matches = searchProducts(products, q);
  return matches.length === 1 ? matches[0] : undefined;
}
