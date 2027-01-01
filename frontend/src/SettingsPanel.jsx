import { useEffect, useState } from "react";
import { MA_TYPES } from "./indicators/ma.js";
import { DEFAULTS } from "./settings.js";
import { SIGNAL_DEFAULTS } from "./signals/bullish.js";

// Input numérico que deja borrar y reescribir sin saltar de valor
function Num({ value, onChange, min = 1, max = 5000, label }) {
  const [t, setT] = useState(String(value));
  useEffect(() => setT(String(value)), [value]);
  return (
    <input
      className="num-in" type="text" inputMode="numeric" aria-label={label} value={t}
      onChange={(e) => {
        setT(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== "" && Number.isFinite(n) && n >= min && n <= max) onChange(n);
      }}
      onBlur={() => setT(String(value))}
    />
  );
}

const Color = ({ value, onChange, label }) => (
  <input className="color-in" type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
);

// Ajustes de F1 y F2: los mismos campos para las dos señales, cada una con sus valores
function FilterFields({ values: v, set, fall, name }) {
  const num = (key, text, min, max) => (
    <label>{text}<Num value={v[key]} min={min} max={max} label={`${text} (${name})`} onChange={(n) => set({ [key]: n })} /></label>
  );
  return (
    <div className="form">
      <label>F1 entrada del squeeze
        <select value={v.sqzMode} onChange={(e) => set({ sqzMode: e.target.value })}>
          <option value="brake">{fall} pierde fuerza</option>
          <option value="dark">primera barra oscura</option>
        </select>
      </label>
      {num("brakePct", "F1 frenado % (menor = más exigente)", 1, 100)}
      {num("sqzBars", 'F1 barras oscuras (modo "oscura")', 1, 50)}
      {num("pivotBars", "F2 velas a cada lado", 2, 100)}
      {num("impulseAtr", "F2 impulso mínimo (ATR)", 0.5, 20)}
      {num("nearAtr", "F2 cercanía (ATR)", 0, 5)}
      {num("touchBars", "F2 toque en las últimas N velas", 1, 50)}
    </div>
  );
}

export default function SettingsPanel({ settings, onChange, onClose }) {
  const setMA = (i, patch) =>
    onChange({ ...settings, ma: settings.ma.map((m, k) => (k === i ? { ...m, ...patch } : m)) });
  const setVP = (patch) => onChange({ ...settings, vp: { ...settings.vp, ...patch } });
  const vp = settings.vp;
  const setSQZ = (patch) => onChange({ ...settings, sqz: { ...settings.sqz, ...patch } });
  const setADX = (patch) => onChange({ ...settings, adx: { ...settings.adx, ...patch } });
  const sqz = settings.sqz;
  const adx = settings.adx;
  const setSIG = (patch) => onChange({ ...settings, signal: { ...settings.signal, ...patch } });
  const sig = { ...SIGNAL_DEFAULTS, ...settings.signal };

  const setBEAR = (patch) => onChange({ ...settings, bear: { ...settings.bear, ...patch } });
  const bear = settings.bear;

  return (
    <div className="panel" role="dialog" aria-label="Indicadores">
      <div className="panel-head">
        <strong>Indicadores</strong>
        <button className="x" onClick={onClose} aria-label="Cerrar">×</button>
      </div>

      <section>
       <h3>Volumen</h3>
       <label className="check">
        <input type="checkbox" checked={settings.volume} onChange={(e) => onChange({ ...settings, volume: e.target.checked })} />
          Mostrar barras de volumen
        </label>
      </section>


      <section>
        <h3>Medias móviles</h3>
        <div className="ma-grid ma-head">
          <span /><span /><span>Tipo</span><span>Período</span><span>Color</span><span>Grosor</span>
        </div>
        {settings.ma.map((m, i) => (
          <div className="ma-grid" key={i}>
            <input type="checkbox" checked={m.on} aria-label={`Mostrar MA${i + 1}`} onChange={(e) => setMA(i, { on: e.target.checked })} />
            <span className="tag">MA{i + 1}</span>
            <select value={m.type} aria-label={`Tipo MA${i + 1}`} onChange={(e) => setMA(i, { type: e.target.value })}>
              {MA_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
            <Num value={m.period} min={1} max={1000} label={`Período MA${i + 1}`} onChange={(n) => setMA(i, { period: n })} />
            <Color value={m.color} label={`Color MA${i + 1}`} onChange={(c) => setMA(i, { color: c })} />
            <Num value={m.width} min={1} max={4} label={`Grosor MA${i + 1}`} onChange={(n) => setMA(i, { width: n })} />
          </div>
        ))}
        <label className="check">
          <input type="checkbox" checked={settings.trend} onChange={(e) => onChange({ ...settings, trend: e.target.checked })} />
          Colorear MA3 y MA4 por tendencia (verde si MA3 ≥ MA4)
        </label>
      </section>

      <section>
        <h3>Perfil de volumen</h3>
        <label className="check">
          <input type="checkbox" checked={vp.on} onChange={(e) => setVP({ on: e.target.checked })} />
          Mostrar perfil de volumen
        </label>
        <div className="form">
          <label>Rango
            <select value={vp.mode} onChange={(e) => setVP({ mode: e.target.value })}>
              <option value="fixed">Fijo (últimas N velas)</option>
              <option value="visible">Visible en pantalla</option>
            </select>
          </label>
          <label>Velas (rango fijo)<Num value={vp.lookback} min={10} max={1000} label="Velas" onChange={(n) => setVP({ lookback: n })} /></label>
          <label>Filas<Num value={vp.rows} min={10} max={170} label="Filas" onChange={(n) => setVP({ rows: n })} /></label>
          <label>Value Area %<Num value={vp.va} min={1} max={100} label="Value Area" onChange={(n) => setVP({ va: n })} /></label>
          <label>Ancho (% del gráfico)<Num value={vp.width} min={5} max={60} label="Ancho" onChange={(n) => setVP({ width: n })} /></label>
        </div>
        <div className="lines">
          <label className="check"><input type="checkbox" checked={vp.poc} onChange={(e) => setVP({ poc: e.target.checked })} />POC
            <Color value={vp.pocColor} label="Color POC" onChange={(c) => setVP({ pocColor: c })} /></label>
          <label className="check"><input type="checkbox" checked={vp.vah} onChange={(e) => setVP({ vah: e.target.checked })} />VAH
            <Color value={vp.vahColor} label="Color VAH" onChange={(c) => setVP({ vahColor: c })} /></label>
          <label className="check"><input type="checkbox" checked={vp.val} onChange={(e) => setVP({ val: e.target.checked })} />VAL
            <Color value={vp.valColor} label="Color VAL" onChange={(c) => setVP({ valColor: c })} /></label>
        </div>
        <div className="lines">
          <label className="check">HVN<Color value={vp.hvn} label="Color HVN" onChange={(c) => setVP({ hvn: c })} /></label>
          <label className="check">AVN<Color value={vp.avn} label="Color AVN" onChange={(c) => setVP({ avn: c })} /></label>
          <label className="check">LVN<Color value={vp.lvn} label="Color LVN" onChange={(c) => setVP({ lvn: c })} /></label>
        </div>
        <div className="lines">
          <label className="check"><input type="checkbox" checked={vp.sd} onChange={(e) => setVP({ sd: e.target.checked })} />
            Zonas supply/demand (nodos bajo
            <Num value={vp.sdThreshold} min={0} max={50} label="Umbral" onChange={(n) => setVP({ sdThreshold: n })} />%)
            <Color value={vp.sdColor} label="Color zonas" onChange={(c) => setVP({ sdColor: c })} /></label>
        </div>
      </section>

      <section>
        <h3>Squeeze Momentum</h3>
        <label className="check">
          <input type="checkbox" checked={sqz.on} onChange={(e) => setSQZ({ on: e.target.checked })} />
          Mostrar Squeeze Momentum (panel inferior)
        </label>
        <div className="form">
          <label>Longitud momentum<Num value={sqz.momLen} min={2} max={500} label="Longitud momentum" onChange={(n) => setSQZ({ momLen: n })} /></label>
          <label>BB longitud<Num value={sqz.bbLen} min={2} max={500} label="BB longitud" onChange={(n) => setSQZ({ bbLen: n })} /></label>
          <label>BB multiplicador<Num value={sqz.bbMult} min={0.1} max={10} label="BB multiplicador" onChange={(n) => setSQZ({ bbMult: n })} /></label>
          <label>KC longitud<Num value={sqz.kcLen} min={2} max={500} label="KC longitud" onChange={(n) => setSQZ({ kcLen: n })} /></label>
          <label>KC multiplicador<Num value={sqz.kcMult} min={0.1} max={10} label="KC multiplicador" onChange={(n) => setSQZ({ kcMult: n })} /></label>
        </div>
        <div className="lines">
          <label className="check">Sube ↑<Color value={sqz.colors[0]} label="Color sube fuerte" onChange={(c) => setSQZ({ colors: sqz.colors.map((x, k) => (k === 0 ? c : x)) })} /></label>
          <label className="check">Sube ↓<Color value={sqz.colors[1]} label="Color sube débil" onChange={(c) => setSQZ({ colors: sqz.colors.map((x, k) => (k === 1 ? c : x)) })} /></label>
          <label className="check">Baja ↓<Color value={sqz.colors[2]} label="Color baja fuerte" onChange={(c) => setSQZ({ colors: sqz.colors.map((x, k) => (k === 2 ? c : x)) })} /></label>
          <label className="check">Baja ↑<Color value={sqz.colors[3]} label="Color baja débil" onChange={(c) => setSQZ({ colors: sqz.colors.map((x, k) => (k === 3 ? c : x)) })} /></label>
        </div>
        <div className="lines">
          <label className="check">Sin squeeze<Color value={sqz.zeroColors.none} label="Color sin squeeze" onChange={(c) => setSQZ({ zeroColors: { ...sqz.zeroColors, none: c } })} /></label>
          <label className="check">Squeeze activo<Color value={sqz.zeroColors.on} label="Color squeeze activo" onChange={(c) => setSQZ({ zeroColors: { ...sqz.zeroColors, on: c } })} /></label>
          <label className="check">Liberado<Color value={sqz.zeroColors.off} label="Color squeeze liberado" onChange={(c) => setSQZ({ zeroColors: { ...sqz.zeroColors, off: c } })} /></label>
        </div>
      </section>

      <section>
        <h3>ADX</h3>
        <label className="check">
          <input type="checkbox" checked={adx.on} onChange={(e) => setADX({ on: e.target.checked })} />
          Mostrar ADX (sobre el panel del squeeze)
        </label>
        <div className="form">
          <label>Longitud DI<Num value={adx.diLen} min={1} max={200} label="Longitud DI" onChange={(n) => setADX({ diLen: n })} /></label>
          <label>Suavizado ADX<Num value={adx.adxLen} min={1} max={200} label="Suavizado ADX" onChange={(n) => setADX({ adxLen: n })} /></label>
          <label>Nivel clave<Num value={adx.keyLevel} min={0} max={100} label="Nivel clave" onChange={(n) => setADX({ keyLevel: n })} /></label>
          <label>Escala general<Num value={adx.scale} min={1} max={1000} label="Escala general" onChange={(n) => setADX({ scale: n })} /></label>
          <label>Escala ADX<Num value={adx.adxScale} min={0.1} max={50} label="Escala ADX" onChange={(n) => setADX({ adxScale: n })} /></label>
        </div>
        <div className="lines">
          <label className="check">Pendiente +<Color value={adx.colorUp} label="Color ADX sube" onChange={(c) => setADX({ colorUp: c })} /></label>
          <label className="check">Pendiente −<Color value={adx.colorDown} label="Color ADX baja" onChange={(c) => setADX({ colorDown: c })} /></label>
        </div>
        <div className="lines">
          <label className="check"><input type="checkbox" checked={adx.showDI} onChange={(e) => setADX({ showDI: e.target.checked })} />+DI / −DI
            <Color value={adx.colorPlus} label="Color +DI" onChange={(c) => setADX({ colorPlus: c })} />
            <Color value={adx.colorMinus} label="Color -DI" onChange={(c) => setADX({ colorMinus: c })} /></label>
        </div>
      </section>
      
      <section>
        <h3>Señal alcista</h3>
        <label className="check">
          <input type="checkbox" checked={sig.on} onChange={(e) => setSIG({ on: e.target.checked })} />
          Marcar señal (flecha bajo la vela)
          <Color value={sig.color} label="Color señal" onChange={(c) => setSIG({ color: c })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={sig.showStats} onChange={(e) => setSIG({ showStats: e.target.checked })} />
          Mostrar filtros y backtest en la gráfica
        </label>
        <label className="check">
          <input type="checkbox" checked={sig.showZones} onChange={(e) => setSIG({ showZones: e.target.checked })} />
          Dibujar zonas de demanda activas
        </label>
        <FilterFields values={sig} set={setSIG} fall="la caída" name="alcista" />
      </section>

      <section>
        <h3>Señal bajista</h3>
        <label className="check">
          <input type="checkbox" checked={bear.on} onChange={(e) => setBEAR({ on: e.target.checked })} />
          Marcar señal (flecha sobre la vela)
          <Color value={bear.color} label="Color señal bajista" onChange={(c) => setBEAR({ color: c })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={bear.showStats} onChange={(e) => setBEAR({ showStats: e.target.checked })} />
          Mostrar filtros y backtest en la gráfica
        </label>
        <label className="check">
          <input type="checkbox" checked={bear.showZones} onChange={(e) => setBEAR({ showZones: e.target.checked })} />
          Dibujar zonas de oferta activas
        </label>
        <FilterFields values={bear} set={setBEAR} fall="la subida" name="bajista" />
      </section>

      <button className="reset" onClick={() => onChange(DEFAULTS)}>Restaurar valores</button>
    </div>
  );
}