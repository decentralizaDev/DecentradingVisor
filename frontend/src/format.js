// Dígitos según el precio: BTC → 2, XRP → 3, DOGE → 4, PEPE/SHIB → 8
export function priceDigits(p) {
  if (!Number.isFinite(p) || p <= 0) return 2;
  return Math.min(8, Math.max(2, 3 - Math.floor(Math.log10(p))));
}

export const fmtPrice = (p) => (p == null ? "–" : Number(p).toFixed(priceDigits(p)));
