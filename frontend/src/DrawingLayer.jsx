import { useEffect, useRef } from "react";
import {
  makeView, createDrawing, drawShape, drawHandles, handlesOf,
  hitShape, applyHandle, moveShape, isTooSmall, hasColor,
} from "./drawings.js";
import { computeProfile, drawProfile } from "./indicators/volumeProfile.js";
import { PriceScaleMode } from "lightweight-charts";

const storageKey = (symbol) => `tv:drawings:${symbol}`;



export default function DrawingLayer({ api, symbol, tool, onToolChange, color, onSelect, layerRef, vp, locked }) {
  const canvasRef = useRef(null);
  const S = useRef({ drawings: [], selectedId: null, drag: null, version: 0, history: [] });
  const vpRef = useRef(vp);
  vpRef.current = vp;
  const lockedRef = useRef(locked);
  lockedRef.current = locked; // candado: si está activo, la herramienta no vuelve al cursor
  const toolRef = useRef(tool);
  const colorRef = useRef(color);
  const cbRef = useRef({ onToolChange, onSelect });
  toolRef.current = tool;
  colorRef.current = color;
  cbRef.current = { onToolChange, onSelect };

  useEffect(() => {
    const { chart, series, host, getCandles } = api;
    const st = S.current;
    const v = makeView(api);
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");

    // ---- carga de dibujos guardados para este símbolo
    try { st.drawings = JSON.parse(localStorage.getItem(storageKey(symbol)) || "[]"); }
    catch { st.drawings = []; }
    st.selectedId = null; st.drag = null; st.history = []; st.version++;
    cbRef.current.onSelect?.(null);

    const save = () => {
      try { localStorage.setItem(storageKey(symbol), JSON.stringify(st.drawings)); } catch {}
    };
    const snapshot = () => {
      st.history.push(JSON.stringify(st.drawings));
      if (st.history.length > 50) st.history.shift();
    };
    const bump = () => { st.version++; };
    const selected = () => st.drawings.find((d) => d.id === st.selectedId);
    const select = (id) => {
      st.selectedId = id; bump();
      cbRef.current.onSelect?.(selected() || null);
    };

    // ---- helpers de puntero
    const local = (e) => {
      const r = host.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
    };
    const inPlot = (m) =>
      m.x >= 0 && m.y >= 0 &&
      m.x < m.w - v.priceScaleWidth() && m.y < m.h - v.timeScaleHeight();
    const pointAt = (x, y, pane) => {
      const vv = pane === "osc" ? v.osc : v.main;
      const time = vv.time(x), price = vv.price(y);
      return time == null || price == null ? null : { time, price };
    };
    const atr = () => {
      const c = getCandles().slice(-30);
      return c.length ? c.reduce((s, k) => s + (k.high - k.low), 0) / c.length : 0;
    };
    // riesgo de long/short dentro de la zona de osciladores: ~20 px en esa escala
    const oscAtr = (y) => Math.abs((v.osc.price(y) ?? 0) - (v.osc.price(y - 20) ?? 0)) / 1.5;
    // fat = true con el dedo: puntos de control más grandes y tolerancia extra alrededor del toque
    const hitTest = (x, y, fat = false) => {
      const sel = selected();
      if (sel) {
        const hs = handlesOf(sel, v);
        const hr = fat ? 22 : 8;
        for (let i = 0; i < hs.length; i++)
          if (Math.hypot(hs[i].x - x, hs[i].y - y) <= hr) return { d: sel, handle: i };
      }
      for (let i = st.drawings.length - 1; i >= 0; i--)
        if (hitShape(st.drawings[i], x, y, v)) return { d: st.drawings[i], handle: null };
      if (fat) {
        for (let a = 0; a < 8; a++) {
          const px = x + 14 * Math.cos((a * Math.PI) / 4), py = y + 14 * Math.sin((a * Math.PI) / 4);
          for (let i = st.drawings.length - 1; i >= 0; i--)
            if (hitShape(st.drawings[i], px, py, v)) return { d: st.drawings[i], handle: null };
        }
      }
      return null;
    };

    // ---- eventos
    const onDown = (e) => {
      st.claim = false;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!e.isPrimary) return; // segundo dedo (pinch): lo maneja el gráfico
      const touch = e.pointerType !== "mouse";
      const m = local(e);
      if (!inPlot(m)) return;
      const pane = v.paneAt(m.y, m.h);
      const pt = pointAt(m.x, m.y, pane);
      if (!pt) return;
      const t = toolRef.current;

      if (t !== "cursor") {
        e.stopPropagation(); e.preventDefault();
        st.claim = true; st.pid = e.pointerId;
        snapshot();
        // ancho inicial de ~240 px para que las etiquetas quepan, sea cual sea el zoom
        const ppb = Math.abs(v.x(pt.time + v.barSec()) - v.x(pt.time)) || 5;
        const bars = Math.max(25, Math.ceil(240 / ppb));
        const d = createDrawing(t, pt, colorRef.current, { barSec: v.barSec(), atr: pane === "osc" ? oscAtr(m.y) : atr(), bars });
        if (pane === "osc") d.pane = "osc"; // el dibujo queda atado a la escala de osciladores
        st.drawings.push(d);
        select(d.id);
        if (t === "long" || t === "short") {
          save();
          if (!(lockedRef.current || t === "pencil")) cbRef.current.onToolChange("cursor");
          return;
        }
        st.drag = { mode: "create", d };
        return;
      }

      const hit = hitTest(m.x, m.y, touch);
      if (!hit) { if (st.selectedId) select(null); return; } // deja pasar el pan del gráfico
      e.stopPropagation(); e.preventDefault();
      st.claim = true; st.pid = e.pointerId;
      snapshot();
      select(hit.d.id);
      const hp = pointAt(m.x, m.y, hit.d.pane) || pt;
      st.drag = {
        mode: hit.handle != null ? "handle" : "move",
        d: hit.d, handle: hit.handle, start: hp, orig: structuredClone(hit.d),
      };
    };

    const onMove = (e) => {
      const dr = st.drag;
      if (dr && e.pointerId !== st.pid) return;
      const m = local(e);
      if (!dr) {
        if (e.pointerType !== "mouse" || !host.contains(e.target)) return; // el hover solo existe con mouse
        const over = toolRef.current === "cursor" && inPlot(m) && !!hitTest(m.x, m.y);
        host.classList.toggle("over-drawing", over);
        return;
      }
      const d = dr.d;
      const pt = pointAt(m.x, m.y, d.pane);
      if (!pt) return;
      if (dr.mode === "create") {
        if (d.type === "pencil") {
          const last = d.points[d.points.length - 1];
          const lx = v.x(last.time), ly = v.of(d).y(last.price);
          if (Math.hypot(m.x - lx, m.y - ly) >= 3) d.points.push(pt);
        } else d.points[1] = pt;
      } else if (dr.mode === "handle") {
        applyHandle(d, dr.handle, pt);
      } else {
        const logMode = d.pane !== "osc" && dr.start.price > 0 &&
          chart.priceScale("right").options().mode === PriceScaleMode.Logarithmic;
        moveShape(
          d, dr.orig, pt.time - dr.start.time, pt.price - dr.start.price,
          logMode ? pt.price / dr.start.price : null
        );
      }
      bump();
    };

    const onUp = (e) => {
      if (e.pointerType === "mouse") st.claim = false; // con dedo se libera en touchend
      const dr = st.drag;
      if (!dr || e.pointerId !== st.pid) return;
      st.drag = null;
      if (dr.mode === "create") {
        if (isTooSmall(dr.d, v)) {
          st.drawings = st.drawings.filter((x) => x !== dr.d);
          st.history.pop();
          select(null);
        }
        // las herramientas "pegajosas" (lápiz) siguen activas hasta que el usuario cambie de herramienta o pulse Esc
        // el lápiz siempre se queda activo; las demás herramientas dependen del candado
        if (!(lockedRef.current || dr.d.type === "pencil")) cbRef.current.onToolChange("cursor");
      }
      save(); bump();
    };

    // ---- comandos (barra de herramientas y teclado)
    const deleteSelected = () => {
      if (!st.selectedId) return;
      snapshot();
      st.drawings = st.drawings.filter((d) => d.id !== st.selectedId);
      select(null); save();
    };
    const clearAll = () => {
      if (!st.drawings.length) return;
      snapshot(); st.drawings = []; select(null); save();
    };
    const undo = () => {
      const prev = st.history.pop();
      if (prev == null) return;
      st.drawings = JSON.parse(prev);
      select(null); save();
    };

    const onKey = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if ((e.key === "Delete" || e.key === "Backspace") && st.selectedId) {
        e.preventDefault(); deleteSelected();
      } else if (e.key === "Escape") {
        if (st.drag?.mode === "create") {
          st.drawings = st.drawings.filter((x) => x !== st.drag.d);
          st.history.pop(); st.drag = null;
        }
        cbRef.current.onToolChange("cursor");
        select(null);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault(); undo();
      }
    };

    // captura en el contenedor: si el click es nuestro, el gráfico no hace pan
    // Pointer Events: un solo código para mouse, dedo y lápiz táctil
    host.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    // El gráfico escucha eventos de mouse y de touch por su cuenta: mientras el gesto es nuestro
    // (dibujar o mover un dibujo) se los cortamos para que no haga pan al mismo tiempo.
    const block = (e) => {
      if (!st.claim) return;
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
      if (e.type === "touchend" || e.type === "touchcancel") st.claim = false;
    };
    const BLOCK = ["mousedown", "touchstart", "touchmove", "touchend", "touchcancel"];
    BLOCK.forEach((t) => host.addEventListener(t, block, { capture: true, passive: false }));
    if (layerRef) layerRef.current = { deleteSelected, clearAll, undo };

    // ---- bucle de render (solo repinta si algo cambió)
    let raf, lastSig = "";
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const w = host.clientWidth, h = host.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      const range = chart.timeScale().getVisibleLogicalRange();
      const cs = getCandles();
      const lc = cs[cs.length - 1];
      const sig = [
        w, h, dpr, range?.from, range?.to,
        series.priceToCoordinate(1), series.priceToCoordinate(100000),
        v.osc.y(0), v.osc.y(100),
        st.version, cs.length, lc?.close, lc?.volume,
      ].join("|");
      if (sig === lastSig) return;
      lastSig = sig;

      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w - v.priceScaleWidth(), h - v.timeScaleHeight());
      ctx.clip();
      // perfil de volumen (debajo de los dibujos)
      const vpo = vpRef.current;
      if (vpo?.on && cs.length) {
        const vis = vpo.mode === "visible";
        const key = [vpo.mode, vpo.lookback, vpo.rows, vpo.va, cs.length, lc.time, lc.high, lc.low, lc.volume,
          vis ? range?.from : "", vis ? range?.to : ""].join("|");
        if (st.vpKey !== key) { st.vpKey = key; st.vpProf = computeProfile(cs, vpo, range); }
        if (st.vpProf) drawProfile(ctx, v, cs, st.vpProf, vpo, w - v.priceScaleWidth());
      }
      for (const d of st.drawings) drawShape(ctx, d, v);
      const sel = selected();
      if (sel) drawHandles(ctx, sel, v);
      ctx.restore();
    };
    frame();

    return () => {
      cancelAnimationFrame(raf);
      host.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
      BLOCK.forEach((t) => host.removeEventListener(t, block, true));
      host.classList.remove("over-drawing");
      if (layerRef) layerRef.current = null;
    };
  }, [api, symbol]);

  // repintar al cambiar los ajustes del perfil
  useEffect(() => { S.current.version++; }, [vp]);

  // cambiar el color aplica al dibujo seleccionado
  useEffect(() => {
    const st = S.current;
    const d = st.drawings.find((x) => x.id === st.selectedId);
    if (d && hasColor(d) && d.color !== color) {
      d.color = color; st.version++;
      try { localStorage.setItem(storageKey(symbol), JSON.stringify(st.drawings)); } catch {}
    }
  }, [color]);

  return <canvas ref={canvasRef} className="overlay" />;
}