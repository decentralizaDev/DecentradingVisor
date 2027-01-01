import { useEffect, useRef, useState } from "react";
import { createChart, CrosshairMode, PriceScaleMode } from "lightweight-charts";
import { ma } from "./indicators/ma.js";
import { computeSqueeze, runningMax, squeezeHistogramData, squeezeZeroData } from "./indicators/squeeze.js";
import { computeADX, adxSeriesData } from "./indicators/adx.js";
import DrawingLayer from "./DrawingLayer.jsx";
import { computeSignals, signalMarkers, backtest, demandZones, FILTER_NAMES } from "./signals/bullish.js";
import { computeBearSignals, bearMarkers, bearBacktest, supplyZones } from "./signals/bearish.js";
import { priceDigits } from "./format.js";

const UP = "#2fbf9b";
const DOWN = "#e8604c";
const TREND_UP = "#00e676";
const TREND_DOWN = "#f23645";

// Segundos por vela de cada intervalo, y cuántas velas vacías se proyectan al futuro
const STEP = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400, "1w": 604800, "1M": 2629800 }; // 1M: promedio, los meses no duran igual
const FUTURE_BARS = 120;

export default function Chart({
  symbol, interval, settings, onLastPrice, logScale, lockTool,
  tool, onToolChange, color, onSelect, layerRef,
}) {
  const wrapRef = useRef(null);
  const boxRef = useRef(null);
  const candlesRef = useRef([]);
  const seriesRef = useRef(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [api, setApi] = useState(null);
  const sigRef = useRef([]);
  const zonesRef = useRef([]);
  const zoneCanvasRef = useRef(null);
  const [sigInfo, setSigInfo] = useState(null);
  const bearRef = useRef([]);
  const [bearInfo, setBearInfo] = useState(null);

  // Calcula los puntos de las 4 medias (con color por punto si la tendencia está activa)
  const buildPoints = () => {
    const c = candlesRef.current;
    const { ma: cfg, trend } = settingsRef.current;
    const vals = cfg.map((m, i) => (m.on || (trend && i >= 2) ? ma(m.type, c, m.period) : null));
    return cfg.map((m, i) => {
      if (!m.on || !vals[i]) return [];
      const out = [];
      for (let k = 0; k < c.length; k++) {
        const value = vals[i][k];
        if (value == null) continue;
        const p = { time: c[k].time, value };
        if (trend && i >= 2 && vals[2]?.[k] != null && vals[3]?.[k] != null)
          p.color = vals[2][k] >= vals[3][k] ? TREND_UP : TREND_DOWN;
        out.push(p);
      }
      return out;
    });
  };

  // lastOnly: en cada tick solo se actualiza el último punto
  const applyMAs = (lastOnly = false) => {
    const s = seriesRef.current;
    if (!s) return;
    const pts = buildPoints();
    settingsRef.current.ma.forEach((m, i) => {
      const ser = s.ma[i];
      if (lastOnly) {
        const last = pts[i][pts[i].length - 1];
        if (last) ser.update(last);
      } else {
        ser.applyOptions({ color: m.color, lineWidth: m.width });
        ser.setData(pts[i]);
      }
    });
  };

  // Squeeze Momentum + ADX (panel inferior). El ADX se escala con el máximo acumulado del momentum,
  // por eso el momentum se calcula aunque solo esté activo el ADX.
  const applyOsc = (lastOnly = false) => {
    const s = seriesRef.current;
    if (!s) return;
    const { sqz, adx } = settingsRef.current;
    const c = candlesRef.current;
    const none = [];
    let sq = null, ni = null;
    if (c.length && (sqz.on || adx.on)) {
      sq = computeSqueeze(c, sqz);
      ni = runningMax(sq.mom);
    }
    const hist = sq && sqz.on ? squeezeHistogramData(c, sq) : none;
    const zero = sq && sqz.on ? squeezeZeroData(c, sq, sqz.zeroColors) : none;
    const a = sq && adx.on ? adxSeriesData(c, computeADX(c, adx), ni, adx) : { adx: none, plus: none, minus: none };

    const put = (ser, data) => {
      if (lastOnly) {
        const last = data[data.length - 1];
        if (last) ser.update(last);
      } else {
        ser.setData(data);
      }
    };
    if (!lastOnly) {
      s.dip.applyOptions({ color: adx.colorPlus });
      s.dim.applyOptions({ color: adx.colorMinus });
    }
    put(s.sqzHist, hist);
    put(s.sqzZero, zero);
    put(s.adx, a.adx);
    put(s.dip, a.plus);
    put(s.dim, a.minus);
  };

  // Reparte la altura: con el panel de osciladores activo, velas+volumen arriba y osciladores abajo
  const applyLayout = () => {
    const s = seriesRef.current;
    if (!s || !api) return;
    const { sqz, adx } = settingsRef.current;
    const osc = sqz.on || adx.on;
    s.candle.priceScale().applyOptions({ scaleMargins: osc ? { top: 0.05, bottom: 0.34 } : { top: 0.2, bottom: 0.1 } });
    api.chart.priceScale("vol").applyOptions({ scaleMargins: osc ? { top: 0.54, bottom: 0.34 } : { top: 0.8, bottom: 0 } });
    api.chart.priceScale("osc").applyOptions({ visible: false, scaleMargins: { top: 0.7, bottom: 0.02 } });
  };

  // Señales alcista y bajista: zonas, marcadores, estado de los filtros y backtest.
  // lastOnly: en cada tick solo se reevalúa la última vela.
  const applySignals = (lastOnly = false) => {
    const s = seriesRef.current;
    if (!s) return;
    const st = settingsRef.current;
    const c = candlesRef.current;
    const active = (z) => z.end === Infinity;
    zonesRef.current = [
      ...(st.signal.showZones ? demandZones(c, st.signal).filter(active) : []),
      ...(st.bear.showZones ? supplyZones(c, st.bear).filter(active).map((z) => ({ ...z, bear: true })) : []),
    ];

    const run = (on, ref, compute, markers, test, color, setInfo) => {
      if (!on || !c.length) {
        ref.current = [];
        setInfo(null);
        return [];
      }
      let res;
      if (lastOnly && ref.current.length) {
        res = ref.current;
        while (res.length < c.length) res.push(null);
        res[c.length - 1] = compute(c, st, true)[c.length - 1];
      } else {
        res = compute(c, st);
      }
      ref.current = res;
      const last = res[c.length - 1];
      const stats = lastOnly ? null : test(c, res);
      setInfo((prev) => {
        const key = last ? last.f.join() : "";
        if (lastOnly && prev && prev.key === key) return prev;
        return { key, last: last?.f ?? null, pass: !!last?.pass, stats: lastOnly ? prev?.stats ?? null : stats };
      });
      return markers(c, res, color);
    };

    const marks = [
      ...run(st.signal.on, sigRef, computeSignals, signalMarkers, backtest, st.signal.color, setSigInfo),
      ...run(st.bear.on, bearRef, computeBearSignals, bearMarkers, bearBacktest, st.bear.color, setBearInfo),
    ];
    s.candle.setMarkers(marks.sort((a, b) => a.time - b.time)); // la librería exige orden por fecha
  };

  // Puntos vacíos hacia el futuro (serie invisible) para que el eje muestre fechas
  const applyFuture = () => {
    const s = seriesRef.current;
    const c = candlesRef.current;
    if (!s) return;
    if (!c.length || !STEP[interval]) { s.future.setData([]); return; }
    const last = c[c.length - 1].time;
    const pts = [];
    const d = new Date(last * 1000);
    for (let i = 1; i <= FUTURE_BARS; i++) {
      // en mensual se avanza por calendario (día 1 de cada mes, UTC)
      const time = interval === "1M"
        ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1) / 1000
        : last + i * STEP[interval];
      pts.push({ time });
    }
    s.future.setData(pts);
  };

  // 1) El gráfico se crea una sola vez
  useEffect(() => {
    const chart = createChart(boxRef.current, {
      autoSize: true,
      layout: { background: { color: "#10151c" }, textColor: "#8b97a6", fontFamily: "IBM Plex Mono, monospace" },
      grid: { vertLines: { color: "#18202a" }, horzLines: { color: "#18202a" } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "#222c38" },
      timeScale: { borderColor: "#222c38", timeVisible: true, secondsVisible: false, rightOffset: 12 },
    });
    const candle = chart.addCandlestickSeries({
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
    });
    const volume = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol" });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    const maSeries = [0, 1, 2, 3].map(() =>
      chart.addLineSeries({ lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
    );

    // Panel de osciladores: escala propia "osc" (sin etiquetas, los valores están reescalados)
    const oscOpts = { priceScaleId: "osc", priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
    const sqzHist = chart.addHistogramSeries({ ...oscOpts, base: 0 });
    const sqzZero = chart.addLineSeries({ ...oscOpts, lineWidth: 2 });
    const adxLine = chart.addLineSeries({ ...oscOpts, lineWidth: 2 });
    const dip = chart.addLineSeries({ ...oscOpts, lineWidth: 1 });
    const dim = chart.addLineSeries({ ...oscOpts, lineWidth: 1 });
    chart.priceScale("osc").applyOptions({ visible: false, scaleMargins: { top: 0.7, bottom: 0.02 } });

    // Serie invisible que solo lleva fechas futuras (puntos sin valor) para el eje de tiempo
    const future = chart.addLineSeries({
      priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, color: "transparent",
    });

    seriesRef.current = { candle, volume, ma: maSeries, sqzHist, sqzZero, adx: adxLine, dip, dim, future };
    setApi({
      chart, series: candle, host: wrapRef.current, getCandles: () => candlesRef.current,
      // serie que vive en la escala de osciladores (null si el panel está apagado)
      osc: () => {
        const { sqz, adx } = settingsRef.current;
        const s = seriesRef.current;
        if (!s) return null;
        return sqz.on ? s.sqzZero : adx.on ? s.adx : null;
      },
    });
    return () => { chart.remove(); seriesRef.current = null; setApi(null); };
  }, []);

  // Zonas de demanda y oferta: canvas propio, debajo de la capa de dibujos
  useEffect(() => {
    if (!api) return;
    let raf;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const cv = zoneCanvasRef.current;
      if (!cv) return;
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      }
      const ctx = cv.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const { sqz, adx } = settingsRef.current;
      const ts = api.chart.timeScale();
      const right = w - api.chart.priceScale("right").width();
      const bottom = (h - ts.height()) * (sqz.on || adx.on ? 0.68 : 1);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, right, bottom); ctx.clip();
      for (const z of zonesRef.current) {
        const x = ts.logicalToCoordinate(z.i);
        const y1 = api.series.priceToCoordinate(z.hi);
        const y2 = api.series.priceToCoordinate(z.lo);
        if (x == null || y1 == null || y2 == null || x > right) continue;
        ctx.fillStyle = z.bear ? "#e8604c1f" : "#2fbf9b1f";
        ctx.fillRect(x, y1, right - x, Math.max(y2 - y1, 1));
        ctx.strokeStyle = z.bear ? "#e8604c80" : "#2fbf9b80";
        ctx.strokeRect(x, y1, right - x, Math.max(y2 - y1, 1));
      }
      ctx.restore();
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [api]);

  // 2) Datos históricos + stream en vivo al cambiar símbolo o intervalo
  useEffect(() => {
    if (!api) return;
    const { candle, volume } = seriesRef.current;
    const volColor = (c) => (c.close >= c.open ? UP + "66" : DOWN + "66");
    let cancelled = false;
    let ws;

    candlesRef.current = [];
    candle.setData([]); volume.setData([]);
    seriesRef.current.future.setData([]);
    applyMAs();
    applyOsc();
    applySignals();

    (async () => {
      try {
        const res = await fetch(`/api/klines?symbol=${symbol}&interval=${interval}&limit=1000`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled) return;
        if (!data.length) return;
        const d = priceDigits(data[data.length - 1].close);
        candle.applyOptions({ priceFormat: { type: "price", precision: d, minMove: 1 / 10 ** d } });
        data.barSec = STEP[interval]; // respaldo para los dibujos si solo hay una vela
        candlesRef.current = data;
        candle.setData(data);
        volume.setData(data.map((c) => ({ time: c.time, value: c.volume, color: volColor(c) })));
        applyMAs();
        applyOsc();
        applySignals();
        api.chart.timeScale().fitContent();
        applyFuture(); // después de fitContent para no aplastar el zoom inicial
        onLastPrice?.(data[data.length - 1]);

        const proto = location.protocol === "https:" ? "wss" : "ws";
        ws = new WebSocket(`${proto}://${location.host}/ws/${symbol}/${interval}`);
        ws.onmessage = (e) => {
          const k = JSON.parse(e.data);
          const arr = candlesRef.current;
          const last = arr[arr.length - 1];
          if (last && last.time === k.time) arr[arr.length - 1] = k;
          else { arr.push(k); applyFuture(); }
          candle.update(k);
          volume.update({ time: k.time, value: k.volume, color: volColor(k) });
          applyMAs(true);
          applyOsc(true);
          applySignals(true);
          onLastPrice?.(k);
        };
      } catch {}
    })();

    return () => { cancelled = true; ws?.close(); };
  }, [api, symbol, interval]);

  // 3) Cambios en los ajustes de las medias: solo se recalculan
  useEffect(() => { applyMAs(); }, [api, settings.ma, settings.trend]);

  // 4) Cambios en Squeeze / ADX: se recalculan y se reparte de nuevo la altura
  useEffect(() => {
    applyLayout();
    applyOsc();
  }, [api, settings.sqz, settings.adx]);

  // Escala de precio: lineal o logarítmica
  useEffect(() => {
    if (!api) return;
    api.chart.priceScale("right").applyOptions({
      mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
    });
  }, [api, logScale]);

  // 5) Volumen: mostrar u ocultar
  useEffect(() => {
    seriesRef.current?.volume.applyOptions({ visible: settings.volume });
  }, [api, settings.volume]);

  // 6) Señales: recalcular al cambiar sus ajustes o los de los indicadores que usa
  useEffect(() => { applySignals(); }, [api, settings.signal, settings.bear, settings.sqz, settings.adx]);

  return (
    <div ref={wrapRef} className={"chart-wrap" + (tool !== "cursor" ? " tool-active" : "")}>
      <div ref={boxRef} className="chart" />
      <canvas ref={zoneCanvasRef} style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 5 }} />
      <div style={{ position: "absolute", left: 12, top: 10, zIndex: 20, pointerEvents: "none", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
        {sigInfo && settings.signal.on && settings.signal.showStats && (
          <SignalBadge info={sigInfo} title="Señal alcista" verb="sube" color={settings.signal.color} />
        )}
        {bearInfo && settings.bear.on && settings.bear.showStats && (
          <SignalBadge info={bearInfo} title="Señal bajista" verb="baja" color={settings.bear.color} />
        )}
      </div>
      {api && (
        <DrawingLayer
          api={api} symbol={symbol} tool={tool} onToolChange={onToolChange}
          color={color} onSelect={onSelect} layerRef={layerRef} vp={settings.vp} locked={lockTool}
        />
      )}
    </div>
  );
}

const pct = (x) => (x == null ? "–" : (x * 100).toFixed(1) + "%");

function SignalBadge({ info, title, verb, color }) {
  const { last, pass, stats } = info;
  const box = {
    background: "#10151ccc", border: "1px solid #222c38", borderRadius: 6, padding: "8px 10px",
    font: "11px IBM Plex Mono, monospace", color: "#8b97a6", lineHeight: 1.5,
  };
  const row = (label, s) =>
    s && s.n ? (
      <div>{label} (n={s.n}): {verb} a +8: {pct(s.win1)} · a +12: {pct(s.win2)} · ret +12: {pct(s.ret2)} · máx: {pct(s.mfe)} · mín: {pct(s.mae)}</div>
    ) : (
      <div>{label}: sin datos</div>
    );
  return (
    <div style={box}>
      <div style={{ color: pass ? color : "#8b97a6", fontWeight: 600 }}>
        {title}: {pass ? "ACTIVA" : "no"}
      </div>
      {last && (
        <div>
          {FILTER_NAMES.map((name, i) => (
            <span key={name} style={{ color: last[i] ? "#2fbf9b" : "#e8604c", marginRight: 8 }}>
              {last[i] ? "✓" : "✗"} {name}
            </span>
          ))}
        </div>
      )}
      {stats && (
        <>
          <div style={{ marginTop: 4 }}>Backtest ({stats.total} señales en las velas cargadas)</div>
          {row("Señal", stats.sig)}
          {row("Todas las velas", stats.base)}
        </>
      )}
    </div>
  );
}