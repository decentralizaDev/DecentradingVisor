// src/signals/bullish.js
// Motor puro de la señal alcista. No toca la gráfica: recibe velas + ajustes y devuelve, vela por vela,
// qué filtros se cumplen. Reutiliza los indicadores ya existentes.
import { computeSqueeze } from "../indicators/squeeze.js";
import { computeADX } from "../indicators/adx.js";

export const SIGNAL_DEFAULTS = {
  on: false,
  showStats: true,
  color: "#00e676",
  // F1: squeeze. "brake" = la caída pierde fuerza (entrada temprana); "dark" = primera barra oscura
  sqzMode: "brake",
  brakePct: 70, // frenado: la barra baja como máximo este % de lo que bajó la anterior
  sqzBars: 1, // modo "dark": barras consecutivas de momentum negativo que sube
  // F2: ADX
  adxMax: 23,
  adxMode: "falling",
  // F3: zonas de demanda (velas de decisión)
  showZones: false,
  pivotBars: 10, // la vela tiene el mínimo más bajo de N velas antes y N después
  impulseAtr: 3, // después el precio debe subir al menos N veces el ATR
  nearAtr: 0.25, // qué tan cerca de la zona cuenta como "toque", en ATR
  touchBars: 3, // el toque de una vela roja puede haber ocurrido en las últimas N velas
};

export const HORIZONS = [8, 12]; // velas hacia adelante que se miden en el backtest
export const FILTER_NAMES = ["Squeeze", "ADX", "Zona demanda"];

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

// Zonas de demanda: { i, lo, hi, from, end }.
// i = vela de decisión, from = primera vela en la que ya se conocía la zona (sin mirar el futuro),
// end = vela cuyo cierre la rompió (Infinity si sigue activa).
export function demandZones(c, signal) {
  const o = { ...SIGNAL_DEFAULTS, ...signal };
  const L = o.pivotBars;
  const atr = atr14(c);
  const zones = [];
  for (let i = L; i + L < c.length; i++) {
    const lo = c[i].low;
    let pivot = true;
    for (let k = i - L; k <= i + L && pivot; k++) {
      if (k < i && c[k].low <= lo) pivot = false;
      if (k > i && c[k].low < lo) pivot = false;
    }
    if (!pivot) continue;
    // confirmación: impulso alcista sin haber cerrado por debajo
    let from = null;
    for (let k = i + 1; k < c.length && k <= i + L * 5; k++) {
      if (c[k].close < lo) break;
      if (c[k].high - lo >= o.impulseAtr * atr[i]) { from = Math.max(k, i + L); break; }
    }
    if (from == null) continue;
    let end = Infinity;
    for (let k = i + 1; k < c.length; k++) if (c[k].close < lo) { end = k; break; }
    if (end <= from) continue;
    zones.push({ i, lo, hi: Math.max(c[i].open, c[i].close), from, end });
  }
  return zones;
}

// ¿Una vela roja reciente llegó a una zona vigente, y el precio todavía no la ha perdido?
function touchesZone(c, i, zones, atr, o) {
  return zones.some((z) => {
    if (i >= z.end) return false;
    for (let k = Math.max(z.from + 1, i - o.touchBars + 1); k <= i; k++) {
      const red = c[k].close < c[k].open;
      if (red && c[k].low <= z.hi + o.nearAtr * atr[k] && c[k].close >= z.lo) return true;
    }
    return false;
  });
}

// Devuelve un array alineado con las velas: null (sin datos) o { f: [f1, f2, f3], pass }.
// onlyLast: evalúa solo la última vela (para cada tick en vivo).
export function computeSignals(c, settings, onlyLast = false) {
  const o = { ...SIGNAL_DEFAULTS, ...settings.signal };
  const n = c.length;
  const res = new Array(n).fill(null);
  if (!n) return res;

  const mom = computeSqueeze(c, settings.sqz).mom;
  const adx = computeADX(c, settings.adx).adx;
  const atr = atr14(c);
  const zones = demandZones(c, o);

  // Racha de barras con momentum negativo que sube (rojo oscuro)
  const run = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    if (mom[i] != null && mom[i - 1] != null && mom[i] < 0 && mom[i] > mom[i - 1]) run[i] = run[i - 1] + 1;
  }
  // Momentum negativo que todavía baja, pero mucho menos que la barra anterior
  const braking = (i) => {
    if (i < 2 || mom[i - 2] == null || !(mom[i] < 0)) return false;
    const now = mom[i - 1] - mom[i];
    const before = mom[i - 2] - mom[i - 1];
    return before > 0 && now >= 0 && now <= (before * o.brakePct) / 100;
  };

  for (let i = onlyLast ? n - 1 : 0; i < n; i++) {
    if (mom[i] == null || adx[i] == null) continue;
    // en modo temprano, si no hubo frenado, todavía vale la primera barra oscura
    const f1 = o.sqzMode === "dark" ? run[i] >= o.sqzBars : braking(i) || run[i] === 1;
    let f2;
    if (o.adxMode === "below") f2 = adx[i] < o.adxMax;
    else if (o.adxMode === "turn")
      f2 = i >= 2 && adx[i - 1] != null && adx[i - 2] != null && adx[i - 1] > adx[i - 2] && adx[i] < adx[i - 1];
    else f2 = i >= 1 && adx[i - 1] != null && adx[i] < adx[i - 1];
    const f3 = touchesZone(c, i, zones, atr, o);
    res[i] = { f: [f1, f2, f3], pass: f1 && f2 && f3 };
  }
  return res;
}

// Una flecha solo en la primera vela de cada racha de señal
export function signalMarkers(c, res, color) {
  const out = [];
  for (let i = 0; i < c.length; i++) {
    if (res[i]?.pass && !res[i - 1]?.pass) {
      out.push({ time: c[i].time, position: "belowBar", color, shape: "arrowUp", text: "▲" });
    }
  }
  return out;
}

function agg(c, idx) {
  if (!idx.length) return { n: 0 };
  const [h1, h2] = HORIZONS;
  let w1 = 0, w2 = 0, r1 = 0, r2 = 0, mfe = 0, mae = 0;
  for (const i of idx) {
    const e = c[i].close;
    const a = c[i + h1].close / e - 1;
    const b = c[i + h2].close / e - 1;
    if (a > 0) w1++;
    if (b > 0) w2++;
    r1 += a; r2 += b;
    let hi = -Infinity, lo = Infinity;
    for (let k = i + 1; k <= i + h2; k++) {
      if (c[k].high > hi) hi = c[k].high;
      if (c[k].low < lo) lo = c[k].low;
    }
    mfe += hi / e - 1; // máxima ganancia posible en la ventana
    mae += lo / e - 1; // máxima pérdida en la ventana
  }
  const m = idx.length;
  return { n: m, win1: w1 / m, win2: w2 / m, ret1: r1 / m, ret2: r2 / m, mfe: mfe / m, mae: mae / m };
}

// Compara las señales contra TODAS las velas (línea base). Solo cuenta velas con futuro suficiente.
export function backtest(c, res) {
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