// Utilidades compartidas por los indicadores. Todas devuelven arrays alineados
// con la entrada (null donde todavía no hay valor), igual que ma.js.

export function trueRange(c) {
  return c.map((k, i) =>
    i === 0
      ? k.high - k.low
      : Math.max(k.high - k.low, Math.abs(k.high - c[i - 1].close), Math.abs(k.low - c[i - 1].close))
  )
}

function windowOk(a, i, len) {
  if (i < len - 1) return false
  for (let j = i - len + 1; j <= i; j++) if (a[j] === null || a[j] === undefined) return false
  return true
}

export function sma(a, len) {
  const out = new Array(a.length).fill(null)
  for (let i = 0; i < a.length; i++) {
    if (!windowOk(a, i, len)) continue
    let s = 0
    for (let j = i - len + 1; j <= i; j++) s += a[j]
    out[i] = s / len
  }
  return out
}

// Desviación estándar poblacional (igual que stdev de Pine)
export function stdev(a, len) {
  const out = new Array(a.length).fill(null)
  for (let i = 0; i < a.length; i++) {
    if (!windowOk(a, i, len)) continue
    let s = 0
    for (let j = i - len + 1; j <= i; j++) s += a[j]
    const m = s / len
    let v = 0
    for (let j = i - len + 1; j <= i; j++) v += (a[j] - m) ** 2
    out[i] = Math.sqrt(v / len)
  }
  return out
}

export function highest(a, len) {
  const out = new Array(a.length).fill(null)
  for (let i = len - 1; i < a.length; i++) {
    let m = -Infinity
    for (let j = i - len + 1; j <= i; j++) m = Math.max(m, a[j])
    out[i] = m
  }
  return out
}

export function lowest(a, len) {
  const out = new Array(a.length).fill(null)
  for (let i = len - 1; i < a.length; i++) {
    let m = Infinity
    for (let j = i - len + 1; j <= i; j++) m = Math.min(m, a[j])
    out[i] = m
  }
  return out
}

// linreg(src, len, 0): valor de la recta de regresión en la última vela de la ventana
export function linreg(a, len) {
  const out = new Array(a.length).fill(null)
  const sx = (len * (len - 1)) / 2
  const sxx = ((len - 1) * len * (2 * len - 1)) / 6
  const den = len * sxx - sx * sx
  for (let i = 0; i < a.length; i++) {
    if (!windowOk(a, i, len)) continue
    if (len === 1) { out[i] = a[i]; continue }
    let sy = 0, sxy = 0
    for (let k = 0; k < len; k++) {
      const y = a[i - len + 1 + k]
      sy += y
      sxy += k * y
    }
    const slope = (len * sxy - sx * sy) / den
    const intercept = (sy - slope * sx) / len
    out[i] = intercept + slope * (len - 1)
  }
  return out
}

// rma de Pine (media de Wilder): se siembra con la SMA de los primeros `len` valores.
export function rma(a, len) {
  const out = new Array(a.length).fill(null)
  let prev = null, run = 0, sum = 0
  for (let i = 0; i < a.length; i++) {
    const v = a[i]
    if (prev === null) {
      if (v === null || v === undefined) { run = 0; sum = 0; continue }
      run++
      sum += v
      if (run === len) { prev = sum / len; out[i] = prev }
    } else {
      if (v !== null && v !== undefined) prev = (prev * (len - 1) + v) / len
      out[i] = prev
    }
  }
  return out
}
