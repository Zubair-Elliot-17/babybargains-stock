// 1, 2 or 5 times a power of ten, at or above n: clean axis maxima.
export function niceCeil(n: number): number {
  const p = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 5, 10].find((m) => m * p >= n) ?? 10) * p;
}
