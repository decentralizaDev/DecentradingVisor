// src/signals/bearish.js
// Espejo de bullish.js: mismos criterios al revés, con sus propios ajustes (settings.bear).
import { computeSqueeze } from "../indicators/squeeze.js";
import { SIGNAL_DEFAULTS, HORIZONS } from "./bullish.js";

export const BEAR_COLOR = "#ff5252";
export const BEAR_DEFAULTS = { ...SIGNAL_DEFAULTS, color: BEAR_COLOR };

// ATR simple de 14 velas
function atr14(c) {
  const tr = c.map((k, i) =>
    i ? Math.max(k.high - k.low, Math.abs(k.high - c[i - 1].close), Math.abs(k.low - c[i - 1].close)) : k.high - k.low
  );
  let sum = 0;
  return tr.map((v, i) => {
    sum += v;
    if (i >= 14) sum -= tr[i - 14];
    return sum / Math.min(i + 1, 14);
  });
}

// Zonas de oferta: { i, lo, hi, from, end }. Mismo formato que las de demanda.
// end = vela cuyo cierre la rompió hacia arriba (Infinity si sigue activa).
export function supplyZones(c, signal) {
  const o = { ...BEAR_DEFAULTS, ...signal };
  const L = o.pivotBars;
  const atr = atr14(c);
  const zones = [];
  for (let i = L; i + L < c.length; i++) {
    const hi = c[i].high;
    let pivot = true;
    for (let k = i - L; k <= i + L && pivot; k++) {
      if (k < i && c[k].high >= hi) pivot = false;
      if (k > i && c[k].high > hi) pivot = false;
    }
    if (!pivot) continue;
    // confirmación: impulso bajista sin haber cerrado por encima
    let from = null;
    for (let k = i + 1; k < c.length && k <= i + L * 5; k++) {
      if (c[k].close > hi) break;
      if (hi - c[k].low >= o.impulseAtr * atr[i]) { from = Math.max(k, i + L); break; }
    }
    if (from == null) continue;
    let end = Infinity;
    for (let k = i + 1; k < c.length; k++) if (c[k].close > hi) { end = k; break; }
    if (end <= from) continue;
    zones.push({ i, lo: Math.min(c[i].open, c[i].close), hi, from, end });
  }
  return zones;
}

// ¿Una vela verde reciente llegó a una zona vigente, y el precio todavía no la ha superado?
function touchesZone(c, i, zones, atr, o) {
  return zones.some((z) => {
    if (i >= z.end) return false;
    for (let k = Math.max(z.from + 1, i - o.touchBars + 1); k <= i; k++) {
      const green = c[k].close > c[k].open;
      if (green && c[k].high >= z.lo - o.nearAtr * atr[k] && c[k].close <= z.hi) return true;
    }
    return false;
  });
}

// null (sin datos) o { f: [squeeze, zona], pass }, alineado con las velas.
export function computeBearSignals(c, settings, onlyLast = false) {
  const o = { ...BEAR_DEFAULTS, ...settings.bear };
  const n = c.length;
  const res = new Array(n).fill(null);
  if (!n) return res;

  const mom = computeSqueeze(c, settings.sqz).mom;
  const atr = atr14(c);
  const zones = supplyZones(c, o);

  // Racha de barras con momentum positivo que baja (verde oscuro)
  const run = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    if (mom[i] != null && mom[i - 1] != null && mom[i] > 0 && mom[i] < mom[i - 1]) run[i] = run[i - 1] + 1;
  }
  // Momentum positivo que todavía sube, pero mucho menos que la barra anterior
  const braking = (i) => {
    if (i < 2 || mom[i - 2] == null || !(mom[i] > 0)) return false;
    const now = mom[i] - mom[i - 1];
    const before = mom[i - 1] - mom[i - 2];
    return before > 0 && now >= 0 && now <= (before * o.brakePct) / 100;
  };

  for (let i = onlyLast ? n - 1 : 0; i < n; i++) {
    if (mom[i] == null) continue;
    const f1 = o.sqzMode === "dark" ? run[i] >= o.sqzBars : braking(i) || run[i] === 1;
    const f2 = touchesZone(c, i, zones, atr, o);
    res[i] = { f: [f1, f2], pass: f1 && f2 };
  }
  return res;
}

// Una flecha solo en la primera vela de cada racha de señal
export function bearMarkers(c, res, color = BEAR_COLOR) {
  const out = [];
  for (let i = 0; i < c.length; i++) {
    if (res[i]?.pass && !res[i - 1]?.pass) {
      out.push({ time: c[i].time, position: "aboveBar", color, shape: "arrowDown", text: "▼" });
    }
  }
  return out;
}

// Resultados vistos como venta en corto: positivo = el precio bajó
function agg(c, idx) {
  if (!idx.length) return { n: 0 };
  const [h1, h2] = HORIZONS;
  let w1 = 0, w2 = 0, r1 = 0, r2 = 0, mfe = 0, mae = 0;
  for (const i of idx) {
    const e = c[i].close;
    const a = 1 - c[i + h1].close / e;
    const b = 1 - c[i + h2].close / e;
    if (a > 0) w1++;
    if (b > 0) w2++;
    r1 += a; r2 += b;
    let hi = -Infinity, lo = Infinity;
    for (let k = i + 1; k <= i + h2; k++) {
      if (c[k].high > hi) hi = c[k].high;
      if (c[k].low < lo) lo = c[k].low;
    }
    mfe += 1 - lo / e; // máxima ganancia posible en la ventana
    mae += 1 - hi / e; // máxima pérdida en la ventana
  }
  const m = idx.length;
  return { n: m, win1: w1 / m, win2: w2 / m, ret1: r1 / m, ret2: r2 / m, mfe: mfe / m, mae: mae / m };
}

export function bearBacktest(c, res) {
  const maxH = Math.max(...HORIZONS);
  const sig = [], base = [];
  let total = 0;
  for (let i = 0; i < c.length; i++) {
    const isSig = res[i]?.pass && !res[i - 1]?.pass;
    if (isSig) total++;
    if (!res[i] || i + maxH >= c.length) continue;
    base.push(i);
    if (isSig) sig.push(i);
  }
  return { total, sig: agg(c, sig), base: agg(c, base) };
}