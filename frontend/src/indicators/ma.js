// Medias móviles portadas de Pine v5 (misma semántica que ta.*).
// Cada función recibe arrays de números y devuelve un array del mismo largo con null donde no hay valor.

export const MA_TYPES = ["SMA", "EMA", "WMA", "LSMA", "ALMA", "HMA", "KAMA", "RMA", "DEMA", "TEMA", "VWMA", "SWMA", "Wild"];

const isNum = (x) => typeof x === "number" && !Number.isNaN(x);
const blank = (n) => new Array(n).fill(null);

export function sma(src, n) {
  const out = blank(src.length);
  let sum = 0, run = 0;
  for (let i = 0; i < src.length; i++) {
    if (!isNum(src[i])) { sum = 0; run = 0; continue; }
    sum += src[i]; run++;
    if (run > n) sum -= src[i - n];
    if (run >= n) out[i] = sum / n;
  }
  return out;
}

// ta.ema / ta.rma: arrancan con la SMA y luego recursión
function recursive(src, n, alpha) {
  const out = blank(src.length);
  const seed = sma(src, n);
  let prev = null;
  for (let i = 0; i < src.length; i++) {
    if (prev === null) {
      if (isNum(seed[i])) { prev = seed[i]; out[i] = prev; }
    } else if (isNum(src[i])) {
      prev = alpha * src[i] + (1 - alpha) * prev;
      out[i] = prev;
    }
  }
  return out;
}
export const ema = (s, n) => recursive(s, n, 2 / (n + 1));
export const rma = (s, n) => recursive(s, n, 1 / n);

export function wma(src, n) {
  const out = blank(src.length);
  const norm = (n * (n + 1)) / 2;
  for (let i = n - 1; i < src.length; i++) {
    if (!isNum(src[i - n + 1]) || !isNum(src[i])) continue;
    let s = 0;
    for (let j = 0; j < n; j++) s += src[i - n + 1 + j] * (j + 1);
    out[i] = s / norm;
  }
  return out;
}

// ta.linreg(src, n, 0): valor final de la recta de regresión
function linreg(src, n) {
  if (n < 2) return src.slice();
  const out = blank(src.length);
  const sx = (n * (n - 1)) / 2;
  const sxx = ((n - 1) * n * (2 * n - 1)) / 6;
  const den = n * sxx - sx * sx;
  for (let i = n - 1; i < src.length; i++) {
    if (!isNum(src[i - n + 1]) || !isNum(src[i])) continue;
    let sy = 0, sxy = 0;
    for (let j = 0; j < n; j++) { const y = src[i - n + 1 + j]; sy += y; sxy += j * y; }
    const slope = (n * sxy - sx * sy) / den;
    out[i] = (sy - slope * sx) / n + slope * (n - 1);
  }
  return out;
}

function alma(src, n, offset = 0.85, sigma = 6) {
  const out = blank(src.length);
  const m = Math.floor(offset * (n - 1));
  const s = n / sigma;
  const w = [];
  let norm = 0;
  for (let i = 0; i < n; i++) { const wi = Math.exp(-((i - m) ** 2) / (2 * s * s)); w.push(wi); norm += wi; }
  for (let i = n - 1; i < src.length; i++) {
    if (!isNum(src[i - n + 1]) || !isNum(src[i])) continue;
    let sum = 0;
    for (let j = 0; j < n; j++) sum += src[i - n + 1 + j] * w[j];
    out[i] = sum / norm;
  }
  return out;
}

function hma(src, n) {
  const half = Math.max(1, Math.floor(n / 2));
  const a = wma(src, half), b = wma(src, n);
  const diff = a.map((x, i) => (isNum(x) && isNum(b[i]) ? 2 * x - b[i] : null));
  return wma(diff, Math.max(1, Math.round(Math.sqrt(n))));
}

function swma(src) {
  const out = blank(src.length);
  for (let i = 3; i < src.length; i++) out[i] = (src[i - 3] + 2 * src[i - 2] + 2 * src[i - 1] + src[i]) / 6;
  return out;
}

// KAMA del script (fast/slow fijos). Pine arranca en 0 (nz(na)) y tarda ~15 velas en converger;
// aquí arrancamos desde el precio para no deformar la escala: el resultado converge al mismo valor.
const FAST_K = 0.666, SLOW_K = 0.645;
function kama(src, t) {
  const out = blank(src.length);
  let prev = src[t] ?? 0;
  for (let i = t; i < src.length; i++) {
    const signal = Math.abs(src[i] - src[i - t]);
    let noise = 0;
    for (let j = i - t + 1; j <= i; j++) noise += Math.abs(src[j] - src[j - 1]);
    const effr = noise !== 0 ? signal / noise : 1;
    const sc = (effr * (FAST_K - SLOW_K) + SLOW_K) ** 2;
    prev = prev + sc * (src[i] - prev);
    out[i] = prev;
  }
  return out;
}

// "Wild" del script (= suavizado de Wilder). Se siembra con el primer precio en vez de 0,
// para que no dibuje una rampa desde cero; converge al mismo valor que en TradingView.
function wild(src, n) {
  const out = blank(src.length);
  let prev = src[0] ?? 0;
  for (let i = 0; i < src.length; i++) { prev = prev + (src[i] - prev) / n; out[i] = prev; }
  return out;
}

export function ma(type, candles, period) {
  const p = Math.max(1, Math.floor(period));
  const close = candles.map((c) => c.close);
  switch (type) {
    case "SMA": return sma(close, p);
    case "WMA": return wma(close, p);
    case "LSMA": return linreg(close, p);
    case "ALMA": return alma(close, p);
    case "HMA": return hma(close, p);
    case "KAMA": return kama(close, p);
    case "RMA": return rma(close, p);
    case "SWMA": return swma(close);
    case "Wild": return wild(close, p);
    case "DEMA": {
      const e = ema(close, p), e2 = ema(e, p);
      return e.map((x, i) => (isNum(x) && isNum(e2[i]) ? 2 * x - e2[i] : null));
    }
    case "TEMA": {
      const e = ema(close, p), e2 = ema(e, p), e3 = ema(e2, p);
      return e.map((x, i) => (isNum(x) && isNum(e2[i]) && isNum(e3[i]) ? 3 * (x - e2[i]) + e3[i] : null));
    }
    case "VWMA": {
      const a = sma(candles.map((c) => c.close * c.volume), p);
      const b = sma(candles.map((c) => c.volume), p);
      return a.map((x, i) => (isNum(x) && isNum(b[i]) && b[i] !== 0 ? x / b[i] : null));
    }
    default: return ema(close, p); // EMA
  }
}
