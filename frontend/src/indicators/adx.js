// ADX / DMI, portado de Pine a JS. Escalado como en el script original para
// dibujarse sobre el mismo panel que el Squeeze Momentum.
import { rma, trueRange } from './util.js'

export const ADX_DEFAULTS = {
  on: true,
  diLen: 14,       // DI Length
  adxLen: 14,      // ADX Smoothing
  keyLevel: 23,    // Nivel clave: coincide con la línea cero del panel
  scale: 75,       // General scale
  adxScale: 2,     // ADX scale
  showDI: false,   // Mostrar +DI / -DI
  colorUp: '#ffffff',
  colorDown: '#a09a9a',
  colorPlus: '#26a69a',
  colorMinus: '#ef5350',
}

export function computeADX(candles, { diLen = 14, adxLen = 14 } = {}) {
  const n = candles.length
  const tr = trueRange(candles)
  // En la primera vela change() es na y las comparaciones dan 0, igual que en Pine
  const plusDM = new Array(n).fill(0)
  const minusDM = new Array(n).fill(0)
  for (let i = 1; i < n; i++) {
    const up = candles[i].high - candles[i - 1].high
    const down = -(candles[i].low - candles[i - 1].low)
    plusDM[i] = up > down && up > 0 ? up : 0
    minusDM[i] = down > up && down > 0 ? down : 0
  }
  const trR = rma(tr, diLen)
  const pR = rma(plusDM, diLen)
  const mR = rma(minusDM, diLen)
  const plus = pR.map((v, i) => (v === null || trR[i] === null ? null : (100 * v) / trR[i]))
  const minus = mR.map((v, i) => (v === null || trR[i] === null ? null : (100 * v) / trR[i]))
  const dx = plus.map((p, i) => {
    if (p === null) return null
    const sum = p + minus[i]
    return Math.abs(p - minus[i]) / (sum === 0 ? 1 : sum)
  })
  const adx = rma(dx, adxLen).map(v => (v === null ? null : 100 * v))
  return { adx, plus, minus }
}

// ni = runningMax(mom) del Squeeze. Devuelve datos escalados para LineSeries.
export function adxSeriesData(candles, res, ni, o = {}) {
  const p = { ...ADX_DEFAULTS, ...o }
  const adx = [], plus = [], minus = []
  for (let i = 0; i < candles.length; i++) {
    const k = ni[i]
    if (k === null || k <= 0) continue
    const f = (k / p.scale) * p.adxScale
    const t = candles[i].time
    if (res.adx[i] !== null) {
      const rising = i > 0 && res.adx[i - 1] !== null ? res.adx[i] > res.adx[i - 1] : false
      adx.push({ time: t, value: (res.adx[i] - p.keyLevel) * f, color: rising ? p.colorUp : p.colorDown })
    }
    if (p.showDI && res.plus[i] !== null) {
      plus.push({ time: t, value: (res.plus[i] - p.keyLevel) * f })
      minus.push({ time: t, value: (res.minus[i] - p.keyLevel) * f })
    }
  }
  return { adx, plus, minus }
}
