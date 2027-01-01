import { useEffect, useRef, useState } from "react";
import Chart from "./Chart.jsx";
import DrawBar from "./DrawBar.jsx";
import SettingsPanel from "./SettingsPanel.jsx";
import { useSettings } from "./settings.js";
import { COLORS, hasColor } from "./drawings.js";
import { priceDigits } from "./format.js";

const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d", "1w", "1M"];

// Mínimo 2 decimales; en monedas baratas (PEPE, SHIB) llega hasta 8
const fmt = (n) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: priceDigits(n) });

const TABS = [["cripto", "Cripto"], ["acciones", "Acciones"], ["materias", "Materias"]];

// Normaliza para buscar: "btc usdt", "BTC/USDT" y "btcusdt" dan lo mismo
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export default function App() {
  const [symbols, setSymbols] = useState([]);
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setInterval] = useState("1h");
  const [settings, setSettings] = useSettings();
  const [showPanel, setShowPanel] = useState(false);
  const [showList, setShowList] = useState(() => {
    try { return localStorage.getItem("showWatchlist") !== "0"; } catch { return true; }
  });
  const [lockTool, setLockTool] = useState(() => {
    try { return localStorage.getItem("lockTool") === "1"; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem("lockTool", lockTool ? "1" : "0"); } catch {}
  }, [lockTool]);
  const [logScale, setLogScale] = useState(() => {
    try { return localStorage.getItem("logScale") === "1"; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem("logScale", logScale ? "1" : "0"); } catch {}
  }, [logScale]);
  useEffect(() => {
    try { localStorage.setItem("showWatchlist", showList ? "1" : "0"); } catch {}
  }, [showList]);
  const [last, setLast] = useState(null);
  const [tool, setTool] = useState("cursor");
  const [color, setColor] = useState(COLORS[0]);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("cripto");
  const layerRef = useRef(null);

  useEffect(() => {
    fetch("/api/symbols").then((r) => r.json()).then(setSymbols).catch(() => {});
  }, []);

  const up = last ? last.close >= last.open : true;
  const q = norm(query);
  // Al buscar se revisan todas las categorías; sin búsqueda, solo la pestaña elegida
  const filtered = symbols.filter((s) => (q ? norm(s.symbol).includes(q) : s.type === tab));

  return (
    <div className={"app" + (showList ? "" : " list-hidden")}>
      <aside className="watchlist">
        <h2>Mercados</h2>
        <div className="search-wrap">
          <input
            className="search" type="search" placeholder="Buscar par…" aria-label="Buscar par"
            value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
          />
          {query && (
            <button className="search-clear" onClick={() => setQuery("")} aria-label="Borrar búsqueda" title="Borrar">×</button>
          )}
        </div>
        <div role="group" aria-label="Categoría" style={{ display: "flex", flexShrink: 0, gap: 4, padding: "0 8px 8px" }}>
          {TABS.map(([id, label]) => (
            <button key={id} className={!q && id === tab ? "chip on" : "chip"} style={{ flex: 1 }}
              onClick={() => { setTab(id); setQuery(""); }}>{label}</button>
          ))}
        </div>
        <ul>
          {filtered.map((s) => (
            <li key={s.symbol}>
              <button className={s.symbol === symbol ? "row active" : "row"} onClick={() => setSymbol(s.symbol)}>
                <span>{s.symbol.replace(/USDT$/, "")}{s.symbol.endsWith("USDT") && <small>/USDT</small>}</span>
                <span className="num">{fmt(s.price)}</span>
                <span className={s.change >= 0 ? "num pos" : "num neg"}>{s.change.toFixed(2)}%</span>
              </button>
            </li>
          ))}
          {!filtered.length && (
            <li className="empty">{!symbols.length ? "Cargando…" : q ? "Sin resultados" : "No disponible en este momento"}</li>
          )}
        </ul>
      </aside>

      <main>
        <header className="toolbar">
          <button
            className={showList ? "chip on" : "chip"}
            onClick={() => setShowList((v) => !v)}
            title={showList ? "Ocultar mercados" : "Mostrar mercados"}
            aria-label="Mostrar u ocultar mercados"
          >
            ☰
          </button>
          <div className="title">
            <strong>{symbol}</strong>
            {last && <span className={up ? "price pos" : "price neg"}>{fmt(last.close)}</span>}
          </div>
          <div className="group" role="group" aria-label="Intervalo">
            {INTERVALS.map((i) => (
              <button key={i} className={i === interval ? "chip on" : "chip"} onClick={() => setInterval(i)}>{i}</button>
            ))}
          </div>
          <button
            className={lockTool ? "chip on" : "chip"}
            onClick={() => setLockTool((v) => !v)}
            title={lockTool ? "Herramienta bloqueada: se queda activa" : "Herramienta libre: vuelve al cursor"}
            aria-label="Bloquear herramienta de dibujo"
          >
            {lockTool ? "🔒" : "🔓"}
          </button>
          <button className={logScale ? "chip on" : "chip"} onClick={() => setLogScale((v) => !v)} title="Escala logarítmica">log</button>
          <button className={showPanel ? "chip on" : "chip"} onClick={() => setShowPanel((s) => !s)}>Indicadores</button>
        </header>
        <div className="stage">
          <DrawBar tool={tool} onTool={setTool} color={color} onColor={setColor} layerRef={layerRef} />
          <Chart
            symbol={symbol} interval={interval} settings={settings} onLastPrice={setLast} logScale={logScale} lockTool={lockTool}
            tool={tool} onToolChange={setTool} color={color} layerRef={layerRef}
            onSelect={(d) => d && hasColor(d) && setColor(d.color)}
          />
        </div>
        {showPanel && <SettingsPanel settings={settings} onChange={setSettings} onClose={() => setShowPanel(false)} />}
      </main>
    </div>
  );
}