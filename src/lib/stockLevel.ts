export type StockStatus = "out" | "low" | "ok";

export const stockStatus = (r: { onHand: number; low: boolean }): StockStatus => (r.onHand <= 0 ? "out" : r.low ? "low" : "ok");

// Share of the bar to fill: the reorder point sits halfway.
export const stockFill = (onHand: number, reorderPoint: number) =>
  onHand <= 0 ? 0 : reorderPoint > 0 ? Math.min(1, onHand / (2 * reorderPoint)) : 1;
