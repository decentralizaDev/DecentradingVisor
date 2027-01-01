import { useEffect, useState } from "react";
import { SQZ_DEFAULTS } from "./indicators/squeeze.js";
import { ADX_DEFAULTS } from "./indicators/adx.js";
import { SIGNAL_DEFAULTS } from "./signals/bullish.js";
import { BEAR_DEFAULTS } from "./signals/bearish.js";

export const DEFAULTS = {
  ma: [
    { on: true, type: "EMA", period: 10, color: "#3b78eb", width: 1 },
    { on: true, type: "EMA", period: 55, color: "#b45f04", width: 2 },
    { on: true, type: "EMA", period: 100, color: "#b83d27", width: 1 },
    { on: true, type: "EMA", period: 200, color: "#b83d27", width: 3 },
  ],
  trend: false, // colorea MA3/MA4 según MA3 >= MA4
  volume: true,
  vp: {
    on: true, mode: "fixed", lookback: 200, rows: 100, va: 68, width: 22,
    poc: true, pocColor: "#ff0000",
    vah: false, vahColor: "#ffeb3b",
    val: false, valColor: "#ffeb3b",
    hvn: "#f57c00", avn: "#787b86", lvn: "#787b86",
    sd: false, sdThreshold: 15, sdColor: "#512da8",
  },
  // Squeeze Momentum. En fondo oscuro el negro original del "squeeze activo" no se ve, por eso es blanco.
  sqz: {
    ...SQZ_DEFAULTS,
    colors: [...SQZ_DEFAULTS.colors],
    zeroColors: { ...SQZ_DEFAULTS.zeroColors, on: "#ffffff" },
  },
  adx: { ...ADX_DEFAULTS },
  signal: { ...SIGNAL_DEFAULTS },
  bear: { ...BEAR_DEFAULTS },
};

const KEY = "tv:settings";

// Ajustes guardados antes de separar las señales: la bajista hereda los filtros que ya tenía la alcista
const FILTER_KEYS = ["sqzMode", "brakePct", "sqzBars", "pivotBars", "impulseAtr", "nearAtr", "touchBars"];
const filterParams = (o = {}) => Object.fromEntries(FILTER_KEYS.filter((k) => k in o).map((k) => [k, o[k]]));

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "{}");
    return {
      ...DEFAULTS,
      trend: s.trend ?? DEFAULTS.trend,
      volume: s.volume ?? DEFAULTS.volume,
      ma: DEFAULTS.ma.map((d, i) => ({ ...d, ...(s.ma?.[i] || {}) })),
      vp: { ...DEFAULTS.vp, ...(s.vp || {}) },
      sqz: {
        ...DEFAULTS.sqz,
        ...(s.sqz || {}),
        colors: DEFAULTS.sqz.colors.map((d, i) => s.sqz?.colors?.[i] ?? d),
        zeroColors: { ...DEFAULTS.sqz.zeroColors, ...(s.sqz?.zeroColors || {}) },
      },
      adx: { ...DEFAULTS.adx, ...(s.adx || {}) },
      signal: { ...DEFAULTS.signal, ...(s.signal || {}) },
      bear: { ...DEFAULTS.bear, ...filterParams(s.signal), ...(s.bear || {}) },

    };
  } catch {
    return DEFAULTS;
  }
}

export function useSettings() {
  const [settings, setSettings] = useState(load);
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch {}
  }, [settings]);
  return [settings, setSettings];
}