type Searchable = { sku: string; name: string };

export function searchProducts<T extends Searchable>(products: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  return products.filter((p) => p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q));
}

// A barcode scanner types the code then Enter: an exact SKU wins, otherwise only an unambiguous match.
export function enterPick<T extends Searchable>(products: T[], query: string): T | undefined {
  const q = query.trim().toLowerCase();
  const matches = searchProducts(products, q);
  return products.find((p) => p.sku.toLowerCase() === q) ?? (matches.length === 1 ? matches[0] : undefined);
}
