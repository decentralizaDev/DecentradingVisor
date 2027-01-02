// Modelo + geometría + render de los dibujos. Todo se guarda en (tiempo, precio),
// nunca en píxeles, así sobreviven al zoom, al scroll y al cambio de temporalidad.
import { priceDigits } from "./format.js";


const uid = () => Math.random().toString(36).slice(2, 9);

export const COLORS = ["#6aa8ff", "#e6b84a", "#c58bff", "#e8604c", "#2fbf9b", "#d5dde7"];
const GREEN = "#2fbf9b";
const RED = "#e8604c";
const MUTED = "#8b97a6";
const TEXT = "#d5dde7";

const fmt = (p) =>
  p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: priceDigits(p) });
  
/* ---------- tiempo <-> índice lógico (funciona también en el futuro) ---------- */
function barSeconds(c) {
  return c.length > 1 ? (c[c.length - 1].time - c[0].time) / (c.length - 1) : c.barSec || 60;
}

function timeToLogical(c, t) {
  const n = c.length;
  const sec = barSeconds(c);
  if (t >= c[n - 1].time) return n - 1 + (t - c[n - 1].time) / sec;
  if (t <= c[0].time) return (t - c[0].time) / sec;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (c[mid].time <= t) lo = mid; else hi = mid;
  }
  return lo + (t - c[lo].time) / (c[hi].time - c[lo].time);
}

function logicalToTime(c, l) {
  const n = c.length;
  const sec = barSeconds(c);
  if (l >= n - 1) return c[n - 1].time + (l - (n - 1)) * sec;
  if (l <= 0) return c[0].time + l * sec;
  const i = Math.floor(l);
  return c[i].time + (l - i) * (c[i + 1].time - c[i].time);
}

// Zona de osciladores (squeeze/ADX): ocupa la parte baja del gráfico y tiene su propia escala de precio.
const OSC_TOP = 0.68; // fracción de la altura útil donde empieza la zona de osciladores

export function makeView({ chart, series, getCandles, osc }) {
  const ts = chart.timeScale();
  const base = {
    x(time) {
      const c = getCandles();
      if (!c.length) return null;
      // Lightweight Charts solo convierte índices enteros (con decimales devuelve 0, el borde
      // izquierdo), así que se interpola entre las dos velas vecinas.
      const l = timeToLogical(c, time);
      const i = Math.floor(l);
      const a = ts.logicalToCoordinate(i), b = ts.logicalToCoordinate(i + 1);
      return a == null || b == null ? null : a + (b - a) * (l - i);
    },
    time(x) {
      const c = getCandles();
      const l = ts.coordinateToLogical(x);
      return c.length && l != null ? logicalToTime(c, l) : null;
    },
    barSec: () => barSeconds(getCandles()),
    priceScaleWidth: () => chart.priceScale("right").width?.() ?? 60,
    timeScaleHeight: () => ts.height?.() ?? 28,
  };
  // vista de una zona: y/price usan la serie (y por tanto la escala) de esa zona
  const zone = (getSeries) => ({
    ...base,
    y: (price) => getSeries()?.priceToCoordinate(price) ?? null,
    price: (y) => getSeries()?.coordinateToPrice(y) ?? null,
    of: (d) => (d && d.pane === "osc" ? oscView : mainView),
  });
  const mainView = zone(() => series);
  const oscView = zone(() => osc?.());
  return {
    ...mainView,
    main: mainView,
    osc: oscView,
    // en qué zona está una coordenada y (h = alto total del contenedor)
    paneAt(y, h) {
      if (!osc?.()) return "main";
      return y > (h - base.timeScaleHeight()) * OSC_TOP ? "osc" : "main";
    },
  };
}

/* ---------- creación ---------- */
export function createDrawing(type, pt, color, { barSec, atr, bars = 25 }) {
  const base = { id: uid(), type, color };
  if (type === "pencil") return { ...base, points: [{ ...pt }] };
  if (type === "line" || type === "arrow" || type === "rect")
    return { ...base, points: [{ ...pt }, { ...pt }] };
  // long / short: riesgo = 1.5 ATR, objetivo = 2R
  // tope de 30%: en mensual el ATR es enorme y podía dejar stop o target en precios negativos
  const risk = Math.min((atr || pt.price * 0.006) * 1.5, pt.price * 0.3);
  const dir = type === "long" ? 1 : -1;
  return {
    ...base,
    t1: pt.time,
    t2: pt.time + barSec * bars,
    entry: pt.price,
    stop: pt.price - dir * risk,
    target: pt.price + dir * risk * 2,
  };
}

const isPosition = (d) => d.type === "long" || d.type === "short";
export const hasColor = (d) => !isPosition(d);

/* ---------- puntos de control ---------- */
export function handlesOf(d, v) {
  v = v.of(d);
  const P = (t, p) => ({ x: v.x(t), y: v.y(p) });
  let hs = [];
  if (d.type === "line" || d.type === "arrow") {
    hs = d.points.map((p) => P(p.time, p.price));
  } else if (d.type === "rect") {
    const [a, b] = d.points;
    hs = [P(a.time, a.price), P(b.time, a.price), P(b.time, b.price), P(a.time, b.price)];
  } else if (isPosition(d)) {
    const xm = (v.x(d.t1) + v.x(d.t2)) / 2;
    hs = [
      { x: v.x(d.t2), y: v.y(d.entry) },
      { x: xm, y: v.y(d.stop) },
      { x: xm, y: v.y(d.target) },
    ];
  }
  return hs.filter((h) => h.x != null && h.y != null && !Number.isNaN(h.x));
}

export function applyHandle(d, k, pt) {
  if (d.type === "line" || d.type === "arrow") {
    d.points[k] = { ...pt };
  } else if (d.type === "rect") {
    const [a, b] = d.points;
    if (k === 0) { a.time = pt.time; a.price = pt.price; }
    if (k === 1) { b.time = pt.time; a.price = pt.price; }
    if (k === 2) { b.time = pt.time; b.price = pt.price; }
    if (k === 3) { a.time = pt.time; b.price = pt.price; }
  } else if (isPosition(d)) {
    const long = d.type === "long";
    if (k === 0) d.t2 = pt.time;
    if (k === 1) d.stop = long ? Math.min(pt.price, d.entry) : Math.max(pt.price, d.entry);
    if (k === 2) d.target = long ? Math.max(pt.price, d.entry) : Math.min(pt.price, d.entry);
  }
}

export function moveShape(d, orig, dt, dp, ratio = null) {
  // ratio != null: escala log, se mueve multiplicando para conservar la forma en pantalla
  const mv = (p, o) => (ratio != null ? o * ratio : o + dp);
  if (isPosition(d)) {
    d.t1 = orig.t1 + dt; d.t2 = orig.t2 + dt;
    d.entry = mv(d.entry, orig.entry);
    d.stop = mv(d.stop, orig.stop);
    d.target = mv(d.target, orig.target);
  } else {
    d.points = orig.points.map((p) => ({ time: p.time + dt, price: mv(p.price, p.price) }));
  }
}

/* ---------- hit-test del cuerpo ---------- */
function distToSegment(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2)) : 0;
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

const toPx = (d, v) => d.points.map((p) => ({ x: v.x(p.time), y: v.y(p.price) }));
const valid = (pts) => pts.every((p) => p.x != null && p.y != null);

export function hitShape(d, x, y, v) {
  v = v.of(d);
  if (isPosition(d)) {
    const x1 = v.x(d.t1), x2 = v.x(d.t2);
    const ys = [v.y(d.entry), v.y(d.stop), v.y(d.target)];
    if (x1 == null || x2 == null || ys.some((n) => n == null)) return false;
    return x >= Math.min(x1, x2) && x <= Math.max(x1, x2) &&
           y >= Math.min(...ys) && y <= Math.max(...ys);
  }
  const pts = toPx(d, v);
  if (!valid(pts)) return false;
  if (d.type === "rect") {
    const [a, b] = pts;
    return x >= Math.min(a.x, b.x) - 4 && x <= Math.max(a.x, b.x) + 4 &&
           y >= Math.min(a.y, b.y) - 4 && y <= Math.max(a.y, b.y) + 4;
  }
  for (let i = 0; i < pts.length - 1; i++)
    if (distToSegment(x, y, pts[i], pts[i + 1]) <= 6) return true;
  return false;
}

export function isTooSmall(d, v) {
  v = v.of(d);
  if (d.type === "pencil") return d.points.length < 2;
  if (isPosition(d)) return false;
  const pts = toPx(d, v);
  if (!valid(pts)) return true;
  const [a, b] = pts;
  return d.type === "rect"
    ? Math.abs(a.x - b.x) < 4 || Math.abs(a.y - b.y) < 4
    : Math.hypot(a.x - b.x, a.y - b.y) < 4;
}

/* ---------- render ---------- */
function stroke(ctx, x1, y1, x2, y2, color, w) {
  ctx.strokeStyle = color; ctx.lineWidth = w;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

function drawPosition(ctx, d, v) {
  const x1 = v.x(d.t1), x2 = v.x(d.t2);
  const ye = v.y(d.entry), ys = v.y(d.stop), yt = v.y(d.target);
  if ([x1, x2, ye, ys, yt].some((n) => n == null)) return;
  const L = Math.min(x1, x2);
  const W = Math.max(Math.abs(x2 - x1), 1);
  const long = d.type === "long";

  ctx.fillStyle = GREEN + "30";
  ctx.fillRect(L, Math.min(ye, yt), W, Math.abs(yt - ye));
  ctx.fillStyle = RED + "30";
  ctx.fillRect(L, Math.min(ye, ys), W, Math.abs(ys - ye));
  stroke(ctx, L, ye, L + W, ye, MUTED, 1);
  stroke(ctx, L, yt, L + W, yt, GREEN, 1);
  stroke(ctx, L, ys, L + W, ys, RED, 1);

  const pct = (p) => {
    const x = ((p - d.entry) / d.entry) * 100;
    return `${x >= 0 ? "+" : ""}${x.toFixed(2)}%`;
  };
  const risk = Math.abs(d.entry - d.stop);
  const rr = risk > 0 ? (Math.abs(d.target - d.entry) / risk).toFixed(2) : "-";

  ctx.font = "12px 'IBM Plex Mono', monospace";
  ctx.fillStyle = TEXT;
  ctx.fillText(`Target ${fmt(d.target)} (${pct(d.target)})`, L + 8, yt < ye ? yt + 16 : yt - 6);
  ctx.fillText(`Stop ${fmt(d.stop)} (${pct(d.stop)})`, L + 8, ys < ye ? ys + 16 : ys - 6);
  ctx.fillText(`${long ? "Long" : "Short"}  Entry ${fmt(d.entry)}  R:R ${rr}`, L + 8, long ? ye - 6 : ye + 16);}

export function drawShape(ctx, d, v) {
  v = v.of(d);
  if (isPosition(d)) return drawPosition(ctx, d, v);
  const pts = toPx(d, v);
  if (!valid(pts)) return;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (d.type === "rect") {
    const [a, b] = pts;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    const w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
    ctx.fillStyle = d.color + "26";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = d.color; ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, w, h);
    return;
  }

  ctx.strokeStyle = d.color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();

  if (d.type === "arrow") {
    const [a, b] = pts;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const s = 13;
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - s * Math.cos(ang - 0.4), b.y - s * Math.sin(ang - 0.4));
    ctx.lineTo(b.x - s * Math.cos(ang + 0.4), b.y - s * Math.sin(ang + 0.4));
    ctx.closePath();
    ctx.fill();
  }
}

export function drawHandles(ctx, d, v) {
  ctx.lineWidth = 2;
  ctx.fillStyle = "#10151c";
  ctx.strokeStyle = isPosition(d) ? TEXT : d.color;
  for (const h of handlesOf(d, v)) {
    ctx.beginPath();
    ctx.arc(h.x, h.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}