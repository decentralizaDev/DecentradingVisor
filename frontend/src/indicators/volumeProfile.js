// Perfil de volumen (portado del script): POC, Value Area, nodos HVN/AVN/LVN y zonas supply/demand.

const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

// range = visible logical range del gráfico (solo se usa en modo "visible")
export function computeProfile(c, o, range) {
  const n = c.length;
  if (n < 2) return null;
  let start, end = n - 1;
  if (o.mode === "visible" && range) {
    start = Math.max(0, Math.ceil(range.from));
    end = Math.min(n - 1, Math.floor(range.to));
  } else {
    start = Math.max(0, n - o.lookback);
  }
  if (end - start < 1) return null;

  let hi = -Infinity, lo = Infinity;
  for (let i = start; i <= end; i++) { hi = Math.max(hi, c[i].high); lo = Math.min(lo, c[i].low); }
  const rows = o.rows;
  const step = (hi - lo) / rows;
  if (!(step > 0)) return null;

  // Reparte el volumen de cada vela entre los niveles que toca, proporcional al solape
  const vol = new Array(rows).fill(0);
  for (let i = start; i <= end; i++) {
    const { high, low, volume } = c[i];
    const r = high - low;
    const l0 = Math.min(rows - 1, Math.max(0, Math.floor((low - lo) / step)));
    if (r === 0) { vol[l0] += volume; continue; }
    const l1 = Math.min(rows - 1, Math.max(0, Math.floor((high - lo) / step)));
    for (let l = l0; l <= l1; l++) {
      const a = lo + l * step;
      const overlap = Math.min(high, a + step) - Math.max(low, a);
      if (overlap > 0) vol[l] += (volume * overlap) / r;
    }
  }

  let max = 0, poc = 0, total = 0;
  for (let l = 0; l < rows; l++) { total += vol[l]; if (vol[l] > max) { max = vol[l]; poc = l; } }
  if (max === 0) return null;

  // Value Area: desde el POC hacia el lado con más volumen hasta cubrir va%
  const target = total * (o.va / 100);
  let acc = vol[poc], above = poc, below = poc;
  while (acc < target) {
    if (below === 0 && above === rows - 1) break;
    const up = above < rows - 1 ? vol[above + 1] : -1;
    const dn = below > 0 ? vol[below - 1] : -1;
    if (up >= dn) { acc += up; above++; } else { acc += dn; below--; }
  }
  return { start, end, lo, hi, step, vol, max, poc, above, below };
}

export function drawProfile(ctx, v, c, p, o, plotW) {
  const x0 = v.x(c[p.start].time);
  const left = x0 == null ? 0 : Math.max(0, x0);
  const maxW = plotW * (o.width / 100);

  // zonas supply/demand: niveles de muy bajo volumen
  if (o.sd) {
    ctx.fillStyle = rgba(o.sdColor, 0.2);
    for (let l = 0; l < p.vol.length; l++) {
      if (p.vol[l] / p.max >= o.sdThreshold / 100) continue;
      const yT = v.y(p.lo + (l + 1) * p.step), yB = v.y(p.lo + l * p.step);
      if (yT == null || yB == null) continue;
      ctx.fillRect(left, yT, plotW - left, Math.abs(yB - yT));
    }
  }

  // barras horizontales ancladas al borde derecho
  for (let l = 0; l < p.vol.length; l++) {
    const yT = v.y(p.lo + (l + 1) * p.step), yB = v.y(p.lo + l * p.step);
    if (yT == null || yB == null) continue;
    const ratio = p.vol[l] / p.max;
    ctx.fillStyle = ratio > 0.8 ? rgba(o.hvn, 0.6) : ratio < 0.2 ? rgba(o.lvn, 0.25) : rgba(o.avn, 0.5);
    const w = ratio * maxW;
    ctx.fillRect(plotW - w, yT, w, Math.max(1, Math.abs(yB - yT) - 1));
  }

  const line = (price, color) => {
    const y = v.y(price);
    if (y == null) return;
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(plotW, y); ctx.stroke();
  };
  if (o.vah) line(p.lo + (p.above + 1) * p.step, o.vahColor);
  if (o.poc) line(p.lo + (p.poc + 0.5) * p.step, o.pocColor);
  if (o.val) line(p.lo + p.below * p.step, o.valColor);
}
