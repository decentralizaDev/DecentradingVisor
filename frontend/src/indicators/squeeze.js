// Squeeze Momentum (LazyBear), portado de Pine a JS.
import { sma, stdev, highest, lowest, linreg, trueRange } from './util.js'

export const SQZ_DEFAULTS = {
  on: true,
  momLen: 20,      // MOM Length
  bbLen: 20,       // BB Length
  bbMult: 1.5,     // En el Pine original el BB usa en realidad multKC (1.5), no "BB MultFactor"
  kcLen: 20,       // KC Length
  kcMult: 1.5,     // KC MultFactor
  // Colores del histograma: [sube y acelera, sube y frena, baja y acelera, baja y frena]
  colors: ['#00FF00', '#008000', '#FF0000', '#800000'],
  // Colores de la línea cero: sin squeeze, squeeze activo, squeeze liberado
  zeroColors: { none: '#2962FF', on: '#000000', off: '#808080' },
}

export function computeSqueeze(candles, o = {}) {
  const p = { ...SQZ_DEFAULTS, ...o }
  const n = candles.length
  const close = candles.map(k => k.close)
  const high = candles.map(k => k.high)
  const low = candles.map(k => k.low)

  // Momentum: linreg(close - avg(avg(highest, lowest), sma(close)), len)
  const hh = highest(high, p.momLen)
  const ll = lowest(low, p.momLen)
  const sm = sma(close, p.momLen)
  const delta = close.map((c, i) =>
    hh[i] === null || sm[i] === null ? null : c - ((hh[i] + ll[i]) / 2 + sm[i]) / 2
  )
  const mom = linreg(delta, p.momLen)

  // Colores del histograma
  const momColor = mom.map((v, i) => {
    if (v === null) return null
    const prev = i > 0 ? mom[i - 1] : null
    const rising = prev === null ? true : v >= prev
    if (v >= 0) return rising ? p.colors[0] : p.colors[1]
    return rising ? p.colors[3] : p.colors[2]
  })

  // Squeeze: Bollinger dentro de Keltner
  const basis = sma(close, p.bbLen)
  const dev = stdev(close, p.bbLen)
  const kcMa = sma(close, p.kcLen)
  const kcRange = sma(trueRange(candles), p.kcLen)
  const sqz = new Array(n).fill(null)
  for (let i = 0; i < n; i++) {
    if (basis[i] === null || kcMa[i] === null || kcRange[i] === null) continue
    const upBB = basis[i] + p.bbMult * dev[i]
    const loBB = basis[i] - p.bbMult * dev[i]
    const upKC = kcMa[i] + kcRange[i] * p.kcMult
    const loKC = kcMa[i] - kcRange[i] * p.kcMult
    if (loBB > loKC && upBB < upKC) sqz[i] = 'on'
    else if (loBB < loKC && upBB > upKC) sqz[i] = 'off'
    else sqz[i] = 'none'
  }
  return { mom, momColor, sqz }
}

// Máximo acumulado del momentum (la función "biggest" del Pine). El ADX lo usa para escalarse.
export function runningMax(mom) {
  let m = null
  return mom.map(v => {
    if (v !== null && (m === null || v > m)) m = v
    return m
  })
}

// Datos listos para HistogramSeries de Lightweight Charts
export function squeezeHistogramData(candles, res) {
  const out = []
  for (let i = 0; i < candles.length; i++) {
    if (res.mom[i] === null) continue
    out.push({ time: candles[i].time, value: res.mom[i], color: res.momColor[i] })
  }
  return out
}

// Línea cero coloreada según el estado del squeeze (LineSeries con color por punto)
export function squeezeZeroData(candles, res, zeroColors = SQZ_DEFAULTS.zeroColors) {
  const out = []
  for (let i = 0; i < candles.length; i++) {
    if (res.sqz[i] === null) continue
    out.push({ time: candles[i].time, value: 0, color: zeroColors[res.sqz[i]] })
  }
  return out
}
