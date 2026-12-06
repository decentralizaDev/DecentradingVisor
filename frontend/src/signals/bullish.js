// src/signals/bullish.js
// Motor puro de la señal alcista. No toca la gráfica: recibe velas + ajustes y devuelve, vela por vela,
// qué filtros se cumplen. Reutiliza los indicadores ya existentes.
import { ma } from "../indicators/ma.js";
import { computeSqueeze } from "../indicators/squeeze.js";
import { computeADX } from "../indicators/adx.js";

export const SIGNAL_DEFAULTS = {
  on: false,
  showStats: true,
  color: "#00e676",
  // F1: barras consecutivas de momentum negativo que va subiendo (rojo claro)
  sqzBars: 1,
  // F2: ADX actual por debajo de este valor
  adxMax: 23,
  adxMode: "falling",
  // F3 y F5: precio sobre esta media (F5 puede exigir además pendiente positiva)
  maType: "EMA",
  maPeriod: 100,
  slope: false,
  slopeBars: 5,
  // F4: nodos de volumen locales del perfil
  nodeLookback: 200,
  nodeRows: 100,
  nodeMinPct: 40, // un nodo debe tener al menos este % del volumen del POC
  nodeMaxDist: 0, // % máximo de distancia al nodo (0 = sin límite)
};

export const HORIZONS = [8, 12]; // velas hacia adelante que se miden en el backtest
export const FILTER_NAMES = ["Squeeze", "ADX", "Sobre MA", "Sobre nodo", "Tendencia"];

// Precios (centro de fila) de los nodos de volumen locales, sin incluir el POC.
// Usa solo velas hasta `end` (sin mirar el futuro).
function volumeNodes(c, end, o) {
  const start = Math.max(0, end - o.nodeLookback + 1);
  let lo = Infinity, hi = -Infinity;
  for (let k = start; k <= end; k++) {
    if (c[k].low < lo) lo = c[k].low;
    if (c[k].high > hi) hi = c[k].high;
  }
  const rows = o.nodeRows;
  const step = (hi - lo) / rows;
  if (!(step > 0)) return [];
  const vols = new Array(rows).fill(0);
  for (let k = start; k <= end; k++) {
    const { high, low, volume } = c[k];
    const a = Math.min(rows - 1, Math.floor((low - lo) / step));
    const b = Math.min(rows - 1, Math.floor((high - lo) / step));
    const range = high - low;
    if (range <= 0 || a === b) { vols[a] += volume; continue; }
    for (let r = a; r <= b; r++) {
      const rLo = lo + r * step;
      const ov = Math.min(high, rLo + step) - Math.max(low, rLo);
      if (ov > 0) vols[r] += (volume * ov) / range; // reparto proporcional al solape
    }
  }
  let poc = 0;
  for (let r = 1; r < rows; r++) if (vols[r] > vols[poc]) poc = r;
  const minVol = (vols[poc] * o.nodeMinPct) / 100;
  const w = Math.max(2, Math.round(rows * 0.03));
  const nodes = [];
  for (let r = 0; r < rows; r++) {
    if (r === poc || vols[r] < minVol) continue;
    let peak = true;
    for (let j = Math.max(0, r - w); j <= Math.min(rows - 1, r + w); j++) {
      if (j === r) continue;
      if (j < r ? vols[j] >= vols[r] : vols[j] > vols[r]) { peak = false; break; }
    }
    if (peak) nodes.push(lo + (r + 0.5) * step);
  }
  return nodes;
}

// Devuelve un array alineado con las velas: null (sin datos) o { f: [f1..f5], pass }.
// onlyLast: evalúa solo la última vela (para cada tick en vivo).
// Para ahorrar cálculo, el perfil (F4) solo se calcula si F1, F2, F3 y F5 pasan, salvo en la última vela.
export function computeSignals(c, settings, onlyLast = false) {
  const o = settings.signal;
  const n = c.length;
  const res = new Array(n).fill(null);
  if (!n) return res;

  const mom = computeSqueeze(c, settings.sqz).mom;
  const adx = computeADX(c, settings.adx).adx;
  const avg = ma(o.maType, c, o.maPeriod);

  // Racha de barras con momentum negativo que sube (rojo claro)
  const run = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    if (mom[i] != null && mom[i - 1] != null && mom[i] < 0 && mom[i] > mom[i - 1]) run[i] = run[i - 1] + 1;
  }

  for (let i = onlyLast ? n - 1 : 0; i < n; i++) {
    if (mom[i] == null || adx[i] == null || avg[i] == null) continue;
    const price = c[i].close;
    const f1 = run[i] >= o.sqzBars;
        let f2;
    if (o.adxMode === "below") f2 = adx[i] < o.adxMax;
    else if (o.adxMode === "turn")
      f2 = i >= 2 && adx[i - 1] != null && adx[i - 2] != null && adx[i - 1] > adx[i - 2] && adx[i] < adx[i - 1];
    else f2 = i >= 1 && adx[i - 1] != null && adx[i] < adx[i - 1];
    const f3 = price > avg[i];
    let f5 = f3;
    if (f5 && o.slope) {
      const j = i - o.slopeBars;
      f5 = j >= 0 && avg[j] != null && avg[i] > avg[j];
    }
    let f4 = false;
    if (i === n - 1 || (f1 && f2 && f3 && f5)) {
      let near = -Infinity;
      for (const p of volumeNodes(c, i, o)) if (p < price && p > near) near = p;
      f4 = near > -Infinity && (o.nodeMaxDist <= 0 || ((price - near) / price) * 100 <= o.nodeMaxDist);
    }
    res[i] = { f: [f1, f2, f3, f4, f5], pass: f1 && f2 && f3 && f4 && f5 };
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
