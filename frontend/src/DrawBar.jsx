import { COLORS } from "./drawings.js";

const Icon = ({ children }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

const TOOLS = [
  { id: "cursor", label: "Cursor", icon: <path d="M5 3l14 7-6 2-2 6z" /> },
  { id: "line", label: "Línea de tendencia", icon: <><path d="M5 19L19 5" /><circle cx="5" cy="19" r="1.6" /><circle cx="19" cy="5" r="1.6" /></> },
  { id: "arrow", label: "Flecha", icon: <path d="M5 19L19 5M19 5h-7M19 5v7" /> },
  { id: "rect", label: "Rectángulo", icon: <rect x="4" y="6" width="16" height="12" rx="1" /> },
  { id: "pencil", label: "Lápiz", icon: <path d="M4 20l1-4L16 5l3 3L8 19z" /> },
  { id: "long", label: "Long (compra)", cls: "pos", icon: <path d="M12 19V5M6 11l6-6 6 6" /> },
  { id: "short", label: "Short (venta)", cls: "neg", icon: <path d="M12 5v14M6 13l6 6 6-6" /> },
];

export default function DrawBar({ tool, onTool, color, onColor, layerRef }) {
  return (
    <div className="drawbar" role="toolbar" aria-label="Herramientas de dibujo">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          className={`tool ${t.cls || ""} ${tool === t.id ? "on" : ""}`}
          title={t.label}
          aria-label={t.label}
          aria-pressed={tool === t.id}
          onClick={() => onTool(t.id)}
        >
          <Icon>{t.icon}</Icon>
        </button>
      ))}
      <div className="sep" />
      <div className="swatches">
        {COLORS.map((c) => (
          <button
            key={c}
            className={"swatch" + (c === color ? " on" : "")}
            style={{ background: c }}
            title="Color"
            aria-label={`Color ${c}`}
            onClick={() => onColor(c)}
          />
        ))}
      </div>
      <div className="sep" />
      <button className="tool" title="Deshacer (Ctrl+Z)" aria-label="Deshacer" onClick={() => layerRef.current?.undo()}>
        <Icon><path d="M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3" /></Icon>
      </button>
      <button className="tool" title="Borrar seleccionado (Supr)" aria-label="Borrar seleccionado" onClick={() => layerRef.current?.deleteSelected()}>
        <Icon><path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></Icon>
      </button>
      <button className="tool" title="Borrar todos los dibujos" aria-label="Borrar todos" onClick={() => layerRef.current?.clearAll()}>
        <Icon><path d="M4 7h16M7 7l1 13h8l1-13M9 4h6" /><path d="M10 11l4 6M14 11l-4 6" /></Icon>
      </button>
    </div>
  );
}