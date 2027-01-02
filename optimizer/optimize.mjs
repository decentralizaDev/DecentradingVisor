// Optimizador de las señales (4h). Uso: node optimizer/optimize.mjs
// No modifica la app: lee sus señales y escribe optimizer/reporte.md
import fs from "node:fs";
import { computeSqueeze, SQZ_DEFAULTS } from "../frontend/src/indicators/squeeze.js";
import { computeSignals, demandZones, SIGNAL_DEFAULTS, HORIZONS } from "../frontend/src/signals/bullish.js";
import { computeBearSignals, supplyZones } from "../frontend/src/signals/bearish.js";

const SYMBOLS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "SOLUSDT", "XRPUSDT", "ADAUSDT", "LINKUSDT", "DOGEUSDT"];
const INTERVAL = "4h";
const START = Date.UTC(2019, 0, 1), END = Date.UTC(2027, 0, 1); // 2019 solo sirve de calentamiento
const FIRST = 2020, HOLDOUT = 2026, TESTS = [2022, 2023, 2024, 2025];
const FEE = 0.002;      // comisión + deslizamiento, operación completa
const MIN_N = 100;      // señales mínimas para considerar una combinación

// Rejilla. F1 = squeeze; las demás = zonas.
const F1 = [
  ...[40, 55, 70, 85, 100].map((v) => ({ sqzMode: "brake", brakePct: v })),
  ...[1, 2].map((v) => ({ sqzMode: "dark", sqzBars: v })),
];
const GRID = { pivotBars: [3, 4, 5, 6], impulseAtr: [1.5, 2, 2.5, 3], nearAtr: [0, 0.25, 0.5], touchBars: [1, 2, 3, 5] };
const CURRENT = { sqzMode: "brake", brakePct: 70, pivotBars: 4, impulseAtr: 2, nearAtr: 0.25, touchBars: 3 };

const dir = new URL("./data/", import.meta.url);

async function load(symbol) {
  const file = new URL(`${symbol}_${INTERVAL}.json`, dir);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file));
  const out = [];
  let from = START;
  while (from < END) {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${INTERVAL}&startTime=${from}&endTime=${END - 1}&limit=1000`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${symbol}: Binance respondió ${r.status}`);
    const rows = await r.json();
    if (!rows.length) break;
    for (const k of rows) if (k[6] < Date.now())
      out.push({ time: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] });
    from = rows.at(-1)[0] + 1;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out));
  return out;
}

function atr14(c) {
  let sum = 0;
  const tr = [];
  return c.map((k, i) => {
    tr[i] = i ? Math.max(k.high - k.low, Math.abs(k.high - c[i - 1].close), Math.abs(k.low - c[i - 1].close)) : k.high - k.low;
    sum += tr[i];
    if (i >= 14) sum -= tr[i - 14];
    return sum / Math.min(i + 1, 14);
  });
}

// F1 rápido. s = 1 alcista, -1 bajista (el espejo es cambiar el signo del momentum)
function squeezeFilter(mom, s, p) {
  const out = new Uint8Array(mom.length);
  const m = mom.map((v) => (v == null ? null : v * s));
  let run = 0;
  for (let i = 1; i < m.length; i++) {
    run = m[i] != null && m[i - 1] != null && m[i] < 0 && m[i] > m[i - 1] ? run + 1 : 0;
    if (m[i] == null) continue;
    if (p.sqzMode === "dark") { out[i] = run >= p.sqzBars; continue; }
    let braking = false;
    if (i >= 2 && m[i - 2] != null && m[i] < 0) {
      const now = m[i - 1] - m[i], before = m[i - 2] - m[i - 1];
      braking = before > 0 && now >= 0 && now <= (before * p.brakePct) / 100;
    }
    out[i] = braking || run === 1;
  }
  return out;
}

// F2 rápido: marca, por cada zona, las velas en las que hay un toque vigente
function zoneFilter(c, atr, zones, s, near, touch) {
  const out = new Uint8Array(c.length);
  for (const z of zones) {
    const end = Math.min(z.end, c.length);
    for (let k = z.from + 1; k < end; k++) {
      const v = c[k];
      const hit = s === 1
        ? v.close < v.open && v.low <= z.hi + near * atr[k] && v.close >= z.lo
        : v.close > v.open && v.high >= z.lo - near * atr[k] && v.close <= z.hi;
      if (hit) for (let i = k; i < Math.min(k + touch, end); i++) out[i] = 1;
    }
  }
  return out;
}

const SIDES = [
  { name: "ALCISTA", s: 1, zones: demandZones, signals: computeSignals, key: "signal" },
  { name: "BAJISTA", s: -1, zones: supplyZones, signals: computeBearSignals, key: "bear" },
];

// Comprueba que la versión rápida dé exactamente lo mismo que la app
function verify(c, atr, mom, side) {
  for (const p of [CURRENT, { ...CURRENT, brakePct: 40, nearAtr: 0.5, touchBars: 5 }, { ...CURRENT, sqzMode: "dark", sqzBars: 2, pivotBars: 6, impulseAtr: 3 }]) {
    const full = { ...SIGNAL_DEFAULTS, ...p };
    const app = side.signals(c, { [side.key]: full, sqz: SQZ_DEFAULTS });
    const a = squeezeFilter(mom, side.s, full);
    const b = zoneFilter(c, atr, side.zones(c, full), side.s, full.nearAtr, full.touchBars);
    app.forEach((r, i) => {
      if (r && (r.f[0] !== !!a[i] || r.f[1] !== !!b[i]))
        throw new Error(`La versión rápida no coincide con ${side.name} (vela ${i}). ¿Cambiaste la lógica de la señal?`);
    });
  }
}

// ---------- combinaciones ----------
const keys = Object.keys(GRID);
const combos = [];
for (const pivotBars of GRID.pivotBars) for (const impulseAtr of GRID.impulseAtr)
  for (const nearAtr of GRID.nearAtr) for (const touchBars of GRID.touchBars)
    F1.forEach((f, f1) => combos.push({ f1, ...f, pivotBars, impulseAtr, nearAtr, touchBars }));

const id = (p) => [p.f1, ...keys.map((k) => p[k])].join("|");
const index = new Map(combos.map((p, j) => [id(p), j]));
const neighbors = combos.map((p, j) => {
  const out = [j];
  const add = (q) => { const x = index.get(id(q)); if (x != null) out.push(x); };
  for (const d of [-1, 1]) {
    if (F1[p.f1 + d]?.sqzMode === p.sqzMode) add({ ...p, f1: p.f1 + d });
    for (const k of keys) add({ ...p, [k]: GRID[k][GRID[k].indexOf(p[k]) + d] });
  }
  return out;
});
const cur = combos.findIndex((p) => p.sqzMode === "brake" && keys.concat("brakePct").every((k) => p[k] === CURRENT[k]));

// Acumulados por combinación y mes: n, ventaja, retorno neto, aciertos
const MONTHS = (HOLDOUT - FIRST + 1) * 12;
const empty = () => [0, 1, 2, 3].map(() => new Float64Array(combos.length * MONTHS));
const monthsOf = (y0, y1) => [(y0 - FIRST) * 12, (y1 - FIRST + 1) * 12];

function accumulate(acc, c, atr, mom, side) {
  const n = c.length, [h1, h2] = HORIZONS, maxH = Math.max(h1, h2);
  const date = c.map((k) => new Date(k.time * 1000));
  const year = date.map((d) => d.getUTCFullYear());
  // una señal cuenta solo si su resultado termina dentro del mismo año
  const valid = c.map((_, i) => i + maxH < n && year[i] >= FIRST && year[i] <= HOLDOUT && year[i + maxH] === year[i] && mom[i] != null);
  const ret = (i, h) => side.s * (c[i + h].close / c[i].close - 1);
  const base = {};
  for (let i = 0; i < n; i++) if (valid[i]) {
    const b = (base[year[i]] ??= { n: 0, a: 0, b: 0 });
    b.n++; b.a += ret(i, h1); b.b += ret(i, h2);
  }
  const f1s = F1.map((f) => squeezeFilter(mom, side.s, f));
  const zoneCache = new Map(), f2Cache = new Map();
  combos.forEach((p, j) => {
    const zk = `${p.pivotBars}|${p.impulseAtr}`, fk = `${zk}|${p.nearAtr}|${p.touchBars}`;
    if (!zoneCache.has(zk)) zoneCache.set(zk, side.zones(c, p));
    if (!f2Cache.has(fk)) f2Cache.set(fk, zoneFilter(c, atr, zoneCache.get(zk), side.s, p.nearAtr, p.touchBars));
    const a = f1s[p.f1], b = f2Cache.get(fk);
    for (let i = 1; i < n; i++) {
      if (!(a[i] && b[i]) || (a[i - 1] && b[i - 1]) || !valid[i]) continue;
      const r1 = ret(i, h1), r2 = ret(i, h2), bs = base[year[i]];
      const x = j * MONTHS + (year[i] - FIRST) * 12 + date[i].getUTCMonth();
      const net = (r1 + r2) / 2 - FEE;
      acc[0][x] += 1;
      acc[1][x] += net - (bs.a + bs.b) / bs.n / 2;
      acc[2][x] += net;
      acc[3][x] += net > 0;
    }
  });
}

// ---------- evaluación ----------
function stats(acc, j, [m0, m1]) {
  const t = [0, 0, 0, 0];
  for (let m = m0; m < m1; m++) for (let q = 0; q < 4; q++) t[q] += acc[q][j * MONTHS + m];
  const [n, adv, net, win] = t;
  return { n, adv: adv / n || 0, net: net / n || 0, win: win / n || 0 };
}

// Mejor combinación: promedia cada una con sus vecinas para evitar picos de suerte
function pick(acc, range) {
  const all = combos.map((_, j) => stats(acc, j, range));
  let best = cur, score = -Infinity;
  combos.forEach((_, j) => {
    if (all[j].n < MIN_N) return;
    const v = neighbors[j].reduce((s, k) => s + all[k].adv, 0) / neighbors[j].length;
    if (v > score) { score = v; best = j; }
  });
  return best;
}

// Intervalo 90% remuestreando meses completos (las criptos se mueven juntas)
function interval(months) {
  const ok = months.filter((m) => m.n);
  if (!ok.length) return [0, 0];
  let seed = 1;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const means = Array.from({ length: 2000 }, () => {
    let n = 0, s = 0;
    for (let i = 0; i < ok.length; i++) { const m = ok[Math.floor(rnd() * ok.length)]; n += m.n; s += m.adv; }
    return s / n;
  }).sort((a, b) => a - b);
  return [means[100], means[1899]];
}
const monthly = (acc, j, [m0, m1]) =>
  Array.from({ length: m1 - m0 }, (_, i) => ({ n: acc[0][j * MONTHS + m0 + i], adv: acc[1][j * MONTHS + m0 + i] }));

const pct = (v) => `${(v * 100).toFixed(2)}%`;
const row = (label, months, s) => {
  const [lo, hi] = interval(months);
  return `| ${label} | ${s.n} | ${pct(s.adv)} | ${pct(lo)} a ${pct(hi)} | ${pct(s.net)} | ${(s.win * 100).toFixed(1)}% |`;
};
const HEAD = "| | Señales | Ventaja | Intervalo 90% | Retorno neto | Aciertos |\n|---|---|---|---|---|---|";
const show = (p) => `${p.sqzMode === "dark" ? `dark, sqzBars ${p.sqzBars}` : `brake, brakePct ${p.brakePct}`}, pivotBars ${p.pivotBars}, impulseAtr ${p.impulseAtr}, nearAtr ${p.nearAtr}, touchBars ${p.touchBars}`;

function report(side, acc) {
  const procMonths = [], curMonths = [], lines = [], total = { p: [0, 0, 0, 0], c: [0, 0, 0, 0] };
  const add = (t, s) => { t[0] += s.n; t[1] += s.adv * s.n; t[2] += s.net * s.n; t[3] += s.win * s.n; };
  const done = ([n, a, r, w]) => ({ n, adv: a / n || 0, net: r / n || 0, win: w / n || 0 });
  for (const y of TESTS) {
    const j = pick(acc, monthsOf(FIRST, y - 1)), test = monthsOf(y, y);
    const p = stats(acc, j, test), c = stats(acc, cur, test);
    add(total.p, p); add(total.c, c);
    procMonths.push(...monthly(acc, j, test)); curMonths.push(...monthly(acc, cur, test));
    lines.push(`- ${y}: optimizado ${pct(p.adv)} (n=${p.n}) vs actual ${pct(c.adv)} (n=${c.n}). Elegido: ${show(combos[j])}`);
  }
  const best = pick(acc, monthsOf(FIRST, HOLDOUT - 1)), last = monthsOf(HOLDOUT, HOLDOUT);
  const p = done(total.p), c = done(total.c), hb = stats(acc, best, last), hc = stats(acc, cur, last);
  const wins = p.adv > c.adv && interval(procMonths)[0] > 0 && hb.adv > hc.adv && hb.adv > 0;
  return [
    `## ${side.name}`,
    `**Validación ${TESTS[0]}-${TESTS.at(-1)}** (cada año con parámetros elegidos solo con años anteriores)`, "",
    HEAD, row("Optimizado", procMonths, p), row("Actual", curMonths, c), "", ...lines, "",
    `**Examen final ${HOLDOUT}** — candidato: ${show(combos[best])}`, "",
    HEAD, row("Candidato", monthly(acc, best, last), hb), row("Actual", monthly(acc, cur, last), hc), "",
    `**Veredicto:** ${wins ? "el candidato supera a los actuales; vale la pena probarlo." : "no hay evidencia suficiente para cambiar; quédate con los actuales."}`, "",
  ].join("\n");
}

// ---------- ejecución ----------
const accs = SIDES.map(empty);
for (const [i, symbol] of SYMBOLS.entries()) {
  console.log(`[${i + 1}/${SYMBOLS.length}] ${symbol}...`);
  const c = await load(symbol);
  const atr = atr14(c), mom = computeSqueeze(c, SQZ_DEFAULTS).mom;
  SIDES.forEach((side, s) => {
    if (i === 0) verify(c, atr, mom, side);
    accumulate(accs[s], c, atr, mom, side);
  });
}
const text = [
  `# Optimización ${INTERVAL} (${combos.length} combinaciones, ${SYMBOLS.length} símbolos)`,
  `Ventaja = retorno de la señal menos el promedio de todas las velas del mismo símbolo y año, menos ${pct(FEE)} de costos.\n`,
  ...SIDES.map((side, s) => report(side, accs[s])),
].join("\n");
fs.writeFileSync(new URL("./reporte.md", import.meta.url), text);
console.log("\n" + text);
