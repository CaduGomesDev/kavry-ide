import { appDialog } from "../components/AppDialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { IDockviewPanelProps } from "dockview-react";
import { save } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import { AnimatedIcon } from "../components/AnimatedIcon";
import { IconButton } from "../components/IconButton";
import { useWorkbench } from "./context";
import { Box, ErRelation, ErTable, HEADER, layout, relationPath, ROW } from "./erLayout";

export interface ErParams {
  conn: string;
  schema: string;
}

/** Asks the app to open a table in the table editor. */
export const OPEN_TABLE_EVENT = "kavry:open-table";

const posKey = (conn: string, schema: string) => `kavry.er.${conn}.${schema}`;

/** ER diagram of a schema: drag tables, pan, zoom, highlight relations, export SVG. */
export function ErPanel({ api: panel, params }: IDockviewPanelProps<ErParams>) {
  const wb = useWorkbench();
  const { conn, schema } = params;
  const [tables, setTables] = useState<ErTable[]>([]);
  const [relations, setRelations] = useState<ErRelation[]>([]);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ kind: "pan" | "box"; name?: string; sx: number; sy: number; ox: number; oy: number } | null>(null);

  useEffect(() => panel.setTitle(`Diagrama ${schema}`), [panel, schema]);

  async function load(resetPositions = false) {
    setLoading(true); setError("");
    try {
      if (!(await wb.ensureConnected())) throw new Error("Sem conexão.");
      const m = await api.erModel(conn, schema);
      setTables(m.tables);
      setRelations(m.relations);
      const auto = layout(m.tables, m.relations);
      let saved: Record<string, { x: number; y: number }> = {};
      if (!resetPositions) try { saved = JSON.parse(localStorage.getItem(posKey(conn, schema)) ?? "{}"); } catch { /* ignore */ }
      else localStorage.removeItem(posKey(conn, schema));
      const placed = auto.map((b) => (saved[b.name] ? { ...b, ...saved[b.name] } : b));
      setBoxes(placed);
      requestAnimationFrame(() => fit(placed));
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [conn, schema]);

  function fit(list = boxes) {
    const el = svgRef.current;
    if (!el || list.length === 0) return;
    const minX = Math.min(...list.map((b) => b.x)), minY = Math.min(...list.map((b) => b.y));
    const maxX = Math.max(...list.map((b) => b.x + b.w)), maxY = Math.max(...list.map((b) => b.y + b.h));
    const k = Math.min(1.2, Math.max(0.15, Math.min(el.clientWidth / (maxX - minX + 80), el.clientHeight / (maxY - minY + 80))));
    setView({ k, x: -minX * k + 40, y: -minY * k + 40 });
  }

  function savePositions(list: Box[]) {
    localStorage.setItem(posKey(conn, schema), JSON.stringify(Object.fromEntries(list.map((b) => [b.name, { x: b.x, y: b.y }]))));
  }

  function onWheel(e: React.WheelEvent) {
    const rect = svgRef.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const k = Math.min(3, Math.max(0.1, view.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    setView({ k, x: mx - ((mx - view.x) * k) / view.k, y: my - ((my - view.y) * k) / view.k });
  }

  function onMove(e: React.MouseEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (d.kind === "pan") setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else setBoxes((bs) => bs.map((b) => (b.name === d.name ? { ...b, x: d.ox + dx / view.k, y: d.oy + dy / view.k } : b)));
  }

  function onUp() {
    if (drag.current?.kind === "box") savePositions(boxes);
    drag.current = null;
  }

  const related = useMemo(() => {
    if (!selected) return null;
    const s = new Set([selected]);
    relations.forEach((r) => { if (r.fromTable === selected) s.add(r.toTable); if (r.toTable === selected) s.add(r.fromTable); });
    return s;
  }, [selected, relations]);
  const match = (name: string) => query && name.toLowerCase().includes(query.toLowerCase());

  async function exportSvg() {
    const svg = svgRef.current;
    if (!svg) return;
    const path = await save({ defaultPath: `diagrama-${schema}.svg`, filters: [{ name: "SVG", extensions: ["svg"] }] });
    if (!path) return;
    const minX = Math.min(...boxes.map((b) => b.x)) - 20, minY = Math.min(...boxes.map((b) => b.y)) - 20;
    const w = Math.max(...boxes.map((b) => b.x + b.w)) - minX + 20, h = Math.max(...boxes.map((b) => b.y + b.h)) - minY + 20;
    const clone = svg.querySelector("g.er-world")!.cloneNode(true) as SVGGElement;
    clone.removeAttribute("transform");
    const css = getComputedStyle(document.documentElement);
    const v = (n: string) => css.getPropertyValue(n).trim();
    const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${minX} ${minY} ${w} ${h}" font-family="Consolas, monospace" font-size="12">
<style>.er-box{fill:${v("--bg2")};stroke:${v("--border")}}.er-head{fill:${v("--bg3")}}text{fill:${v("--fg")}}.er-type{fill:${v("--muted")}}.er-pk{fill:#4ADE80}.er-fk{fill:${v("--accent")}}.er-rel{fill:none;stroke:${v("--muted")};stroke-width:1.4}</style>
<rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="${v("--bg")}"/>${clone.innerHTML}</svg>`;
    try { await api.writeTextFile(path, doc); } catch (e) { setError(String(e)); }
  }

  const tableOf = (name: string) => tables.find((t) => t.name === name);

  return (
    <div className="er">
      <div className="te-toolbar">
        <label className="search-box te-filter ai-hover">
          <AnimatedIcon name="search" size={14} />
          <input placeholder="Destacar tabela…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <span className="muted">{tables.length} tabela(s) · {relations.length} relação(ões)</span>
        <span className="spacer" />
        <button onClick={() => fit()}>Ajustar à tela</button>
        <button onClick={async () => await appDialog.confirm("Reorganizar todas as tabelas automaticamente?") && load(true)}>Reorganizar</button>
        <button className="ai-hover" onClick={exportSvg}><AnimatedIcon name="download" size={14} />SVG</button>
        <IconButton label="Recarregar" icon="refresh" onClick={() => load()} />
      </div>
      {error && <div className="te-banner te-error">{error}</div>}
      {!loading && !error && tables.length === 0 && <div className="grid-msg">Nenhuma tabela neste schema.</div>}
      <svg ref={svgRef} className="er-canvas" onWheel={onWheel} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}
        onMouseDown={(e) => { if (e.target === svgRef.current) { setSelected(null); drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y }; } }}>
        <defs>
          <marker id="er-one" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </marker>
        </defs>
        <g className="er-world" transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {relations.map((r) => {
            const p = relationPath(r, boxes, tables);
            if (!p) return null;
            const on = !related || (related.has(r.fromTable) && related.has(r.toTable) && (r.fromTable === selected || r.toTable === selected));
            return (
              <path key={`${r.fromTable}.${r.name}`} d={p.d} className={`er-rel ${on ? "" : "dim"} ${related && on ? "hl" : ""}`} markerEnd="url(#er-one)" data-tooltip={`${r.fromTable}(${r.fromColumns.join(", ")}) → ${r.toTable}(${r.toColumns.join(", ")})`} />
            );
          })}
          {boxes.map((b) => {
            const t = tableOf(b.name);
            const dim = related && !related.has(b.name);
            return (
              <g key={b.name} transform={`translate(${b.x} ${b.y})`} className={`er-table ${dim ? "dim" : ""} ${match(b.name) ? "match" : ""} ${selected === b.name ? "sel" : ""}`}
                onMouseDown={(e) => { e.stopPropagation(); setSelected(b.name); drag.current = { kind: "box", name: b.name, sx: e.clientX, sy: e.clientY, ox: b.x, oy: b.y }; }}
                onDoubleClick={() => !b.external && window.dispatchEvent(new CustomEvent(OPEN_TABLE_EVENT, { detail: { conn, schema, table: b.name } }))}>
                <rect className="er-box" width={b.w} height={b.h} rx="6" />
                <path className="er-head" d={`M 0 6 a 6 6 0 0 1 6 -6 h ${b.w - 12} a 6 6 0 0 1 6 6 v ${HEADER - 6} h ${-b.w} z`} />
                <text x="10" y="20" className="er-name">{b.external ? "↗ " : t?.kind === "view" ? "◫ " : ""}{b.name}</text>
                {t?.columns.map((c, i) => (
                  <g key={c.name} transform={`translate(0 ${HEADER + i * ROW})`}>
                    <text x="10" y="14" className={c.primaryKey ? "er-pk" : c.foreignKey ? "er-fk" : ""}>
                      {c.primaryKey ? "⚿ " : c.foreignKey ? "↗ " : "  "}{c.name}{c.nullable ? "" : " *"}
                    </text>
                    <text x={b.w - 10} y="14" textAnchor="end" className="er-type">{c.dataType.length > 22 ? c.dataType.slice(0, 21) + "…" : c.dataType}</text>
                  </g>
                ))}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="te-status">
        <span>Arraste as tabelas · roda do mouse = zoom · arraste o fundo para mover · duplo clique abre os dados</span>
        <span className="spacer" />
        <span>{Math.round(view.k * 100)}%</span>
      </div>
    </div>
  );
}
