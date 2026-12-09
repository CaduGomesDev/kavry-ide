import { appDialog } from "../components/AppDialog";
import { useEffect, useRef, useState } from "react";
import { IDockviewPanelProps } from "dockview-react";
import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { api, Diagram, DiagramColor, DiagramEdge, DiagramNode, DiagramShape } from "../api";
import { AnimatedIcon } from "../components/AnimatedIcon";
import { IconButton } from "../components/IconButton";
import { Select } from "../components/Select";

export interface DiagramParams {
  id: string;
}

/** Fired by the backend when an agent (MCP) changes or opens a diagram. */
export const DIAGRAM_CHANGED = "diagram://changed";

const SHAPES: { id: DiagramShape; label: string }[] = [
  { id: "rect", label: "Retângulo" },
  { id: "round", label: "Arredondado" },
  { id: "ellipse", label: "Elipse" },
  { id: "diamond", label: "Losango" },
  { id: "cylinder", label: "Banco (cilindro)" },
  { id: "note", label: "Nota" },
  { id: "text", label: "Só texto" },
];

const COLORS: Record<DiagramColor, { label: string; fill: string; stroke: string }> = {
  default: { label: "Padrão", fill: "var(--bg2)", stroke: "var(--border)" },
  accent: { label: "Destaque", fill: "color-mix(in srgb, var(--accent) 18%, var(--bg2))", stroke: "var(--accent)" },
  blue: { label: "Azul", fill: "rgba(59,130,246,.16)", stroke: "#3B82F6" },
  green: { label: "Verde", fill: "rgba(34,197,94,.16)", stroke: "#22C55E" },
  yellow: { label: "Amarelo", fill: "rgba(234,179,8,.18)", stroke: "#CA8A04" },
  red: { label: "Vermelho", fill: "rgba(239,68,68,.16)", stroke: "#EF4444" },
  purple: { label: "Roxo", fill: "rgba(168,85,247,.16)", stroke: "#A855F7" },
  gray: { label: "Cinza", fill: "rgba(120,120,120,.14)", stroke: "#8A8A8A" },
};

const LINE = 16;

type Sel = { kind: "node" | "edge"; id: string } | null;
type Drag =
  | { kind: "pan"; sx: number; sy: number; ox: number; oy: number }
  | { kind: "node"; id: string; sx: number; sy: number; ox: number; oy: number; moved: boolean }
  | { kind: "link"; from: string };

/** Point on the border of `n` in the direction (dx, dy) from its center. */
function border(n: DiagramNode, dx: number, dy: number) {
  const a = n.w / 2, b = n.h / 2;
  const cx = n.x + a, cy = n.y + b;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  let t: number;
  if (n.shape === "ellipse") t = 1 / Math.sqrt((dx / a) ** 2 + (dy / b) ** 2);
  else if (n.shape === "diamond") t = 1 / (Math.abs(dx) / a + Math.abs(dy) / b);
  else t = Math.min(dx ? a / Math.abs(dx) : Infinity, dy ? b / Math.abs(dy) : Infinity);
  return { x: cx + dx * t, y: cy + dy * t };
}

function edgeGeometry(e: DiagramEdge, nodes: Map<string, DiagramNode>) {
  const a = nodes.get(e.from), b = nodes.get(e.to);
  if (!a || !b) return null;
  if (a === b) {
    // Self loop above the node.
    const x = a.x + a.w / 2, y = a.y;
    return { d: `M ${x - 14} ${y} C ${x - 40} ${y - 50}, ${x + 40} ${y - 50}, ${x + 14} ${y}`, mx: x, my: y - 40 };
  }
  const dx = b.x + b.w / 2 - (a.x + a.w / 2), dy = b.y + b.h / 2 - (a.y + a.h / 2);
  const p = border(a, dx, dy), q = border(b, -dx, -dy);
  return { d: `M ${p.x} ${p.y} L ${q.x} ${q.y}`, mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2 };
}

function ShapeOutline({ n }: { n: DiagramNode }) {
  const c = COLORS[n.color] ?? COLORS.default;
  const style = { fill: n.shape === "text" ? "transparent" : c.fill, stroke: n.shape === "text" ? "none" : c.stroke };
  const { w, h } = n;
  switch (n.shape) {
    case "round": return <rect className="dg-shape" width={w} height={h} rx={Math.min(h / 2, 18)} style={style} />;
    case "ellipse": return <ellipse className="dg-shape" cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} style={style} />;
    case "diamond": return <polygon className="dg-shape" points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`} style={style} />;
    case "cylinder": {
      const r = Math.min(10, h / 4);
      return (
        <g className="dg-shape" style={style}>
          <path d={`M 0 ${r} A ${w / 2} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${w / 2} ${r} 0 0 1 0 ${h - r} Z`} />
          <path d={`M 0 ${r} A ${w / 2} ${r} 0 0 0 ${w} ${r}`} fill="none" />
        </g>
      );
    }
    case "note": {
      const f = 14;
      return (
        <g className="dg-shape" style={style}>
          <path d={`M 0 0 H ${w - f} L ${w} ${f} V ${h} H 0 Z`} />
          <path d={`M ${w - f} 0 V ${f} H ${w}`} fill="none" />
        </g>
      );
    }
    case "text": return <rect className="dg-shape" width={w} height={h} style={style} />;
    default: return <rect className="dg-shape" width={w} height={h} rx={4} style={style} />;
  }
}

/** Size that fits a label (never shrinks below the current size). */
function fitLabel(n: DiagramNode, label: string): DiagramNode {
  const lines = label.split("\n");
  const longest = Math.max(...lines.map((l) => l.length));
  return { ...n, label, w: Math.max(n.w, longest * 7.5 + 32), h: Math.max(n.h, lines.length * LINE + 28) };
}

/** A free-form diagram (boxes and arrows) that the user and MCP agents both edit. */
export function DiagramPanel({ api: panel, params }: IDockviewPanelProps<DiagramParams>) {
  const { id } = params;
  const [diagram, setDiagram] = useState<Diagram | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState({ x: 40, y: 40, k: 1 });
  const [sel, setSel] = useState<Sel>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [linkTo, setLinkTo] = useState<{ x: number; y: number } | null>(null);
  const [flash, setFlash] = useState("");
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const latest = useRef<Diagram | null>(null);
  latest.current = diagram;

  async function load(fitAfter: boolean) {
    try {
      const d = await api.diagramGet(id);
      setDiagram(d);
      setError("");
      panel.setTitle(d.title);
      if (fitAfter) requestAnimationFrame(() => fit(d));
    } catch (e) {
      setError(String(e));
    }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(true); }, [id]);

  // Live: redraw when the agent changes this diagram.
  useEffect(() => {
    const un = listen<{ id: string }>(DIAGRAM_CHANGED, (e) => {
      if (e.payload.id !== id) return;
      window.clearTimeout(saveTimer.current);
      const first = !latest.current || latest.current.nodes.length === 0;
      load(first).then(() => {
        setFlash("Atualizado pelo agente");
        window.setTimeout(() => setFlash(""), 2500);
      });
    });
    return () => { un.then((f) => f()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => () => {
    // Flush a pending save when the panel closes.
    if (saveTimer.current !== undefined && latest.current) api.diagramSave(latest.current).catch(() => {});
    window.clearTimeout(saveTimer.current);
  }, []);

  /** Applies a user change and saves it shortly after. */
  function change(f: (d: Diagram) => Diagram) {
    setDiagram((d) => {
      if (!d) return d;
      const next = f(d);
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = undefined;
        if (latest.current) api.diagramSave(latest.current).catch((e) => setError(String(e)));
      }, 400);
      return next;
    });
  }

  function fit(d = diagram) {
    const el = svgRef.current;
    if (!el || !d || d.nodes.length === 0) return;
    const minX = Math.min(...d.nodes.map((n) => n.x)), minY = Math.min(...d.nodes.map((n) => n.y));
    const maxX = Math.max(...d.nodes.map((n) => n.x + n.w)), maxY = Math.max(...d.nodes.map((n) => n.y + n.h));
    const k = Math.min(1.4, Math.max(0.15, Math.min(el.clientWidth / (maxX - minX + 100), el.clientHeight / (maxY - minY + 100))));
    setView({ k, x: (el.clientWidth - (maxX - minX) * k) / 2 - minX * k, y: (el.clientHeight - (maxY - minY) * k) / 2 - minY * k });
  }

  const toWorld = (cx: number, cy: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
  };

  function addNode(at?: { x: number; y: number }) {
    if (!diagram) return;
    let i = diagram.nodes.length + 1;
    while (diagram.nodes.some((n) => n.id === `n${i}`)) i++;
    const el = svgRef.current!;
    const c = at ?? toWorld(el.getBoundingClientRect().left + el.clientWidth / 2, el.getBoundingClientRect().top + el.clientHeight / 2);
    const node: DiagramNode = { id: `n${i}`, label: "Nova caixa", x: Math.round(c.x - 80), y: Math.round(c.y - 32), w: 160, h: 64, shape: "rect", color: "default" };
    change((d) => ({ ...d, nodes: [...d.nodes, node] }));
    setSel({ kind: "node", id: node.id });
    setEditing(node.id);
  }

  function removeSelected() {
    if (!sel) return;
    if (sel.kind === "node") change((d) => ({ ...d, nodes: d.nodes.filter((n) => n.id !== sel.id), edges: d.edges.filter((e) => e.from !== sel.id && e.to !== sel.id) }));
    else change((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== sel.id) }));
    setSel(null);
  }

  const updateNode = (nid: string, patch: Partial<DiagramNode>) =>
    change((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === nid ? { ...n, ...patch } : n)) }));
  const updateEdge = (eid: string, patch: Partial<DiagramEdge>) =>
    change((d) => ({ ...d, edges: d.edges.map((e) => (e.id === eid ? { ...e, ...patch } : e)) }));

  function onWheel(e: React.WheelEvent) {
    const rect = svgRef.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const k = Math.min(3, Math.max(0.1, view.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    setView({ k, x: mx - ((mx - view.x) * k) / view.k, y: my - ((my - view.y) * k) / view.k });
  }

  function onMove(e: React.MouseEvent) {
    const d = drag.current;
    if (!d) return;
    if (d.kind === "pan") setView((v) => ({ ...v, x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy }));
    else if (d.kind === "link") setLinkTo(toWorld(e.clientX, e.clientY));
    else {
      const dx = (e.clientX - d.sx) / view.k, dy = (e.clientY - d.sy) / view.k;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
      d.moved = true;
      setDiagram((g) => g && { ...g, nodes: g.nodes.map((n) => (n.id === d.id ? { ...n, x: Math.round(d.ox + dx), y: Math.round(d.oy + dy) } : n)) });
    }
  }

  function onUp(e: React.MouseEvent) {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "node" && d.moved) change((g) => g); // persist the move
    if (d?.kind === "link") {
      setLinkTo(null);
      const p = toWorld(e.clientX, e.clientY);
      const target = diagram?.nodes.find((n) => p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h);
      if (target && diagram) {
        let i = diagram.edges.length + 1;
        while (diagram.edges.some((x) => x.id === `e${i}`)) i++;
        const edge: DiagramEdge = { id: `e${i}`, from: d.from, to: target.id, label: "", style: "solid", arrow: "end" };
        change((g) => ({ ...g, edges: [...g.edges, edge] }));
        setSel({ kind: "edge", id: edge.id });
      }
    }
  }

  function onKey(e: React.KeyboardEvent) {
    if (editing) return;
    if ((e.key === "Delete" || e.key === "Backspace") && sel) { e.preventDefault(); removeSelected(); }
    if (e.key === "Enter" && sel?.kind === "node") { e.preventDefault(); setEditing(sel.id); }
  }

  async function exportSvg() {
    const svg = svgRef.current;
    if (!svg || !diagram || diagram.nodes.length === 0) return;
    const path = await save({ defaultPath: `${diagram.title || "diagrama"}.svg`, filters: [{ name: "SVG", extensions: ["svg"] }] });
    if (!path) return;
    const ns = diagram.nodes;
    const minX = Math.min(...ns.map((n) => n.x)) - 60, minY = Math.min(...ns.map((n) => n.y)) - 60;
    const w = Math.max(...ns.map((n) => n.x + n.w)) - minX + 60, h = Math.max(...ns.map((n) => n.y + n.h)) - minY + 60;
    const world = svg.querySelector("g.dg-world")!.cloneNode(true) as SVGGElement;
    world.removeAttribute("transform");
    world.querySelectorAll(".dg-handle").forEach((x) => x.remove());
    const defs = svg.querySelector("defs")!.outerHTML;
    const css = getComputedStyle(svg);
    // Resolve theme variables so the file looks the same outside the app.
    const resolve = (s: string) => s.replace(/var\((--[\w-]+)\)/g, (_, v) => css.getPropertyValue(v).trim() || "#888");
    const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${minX} ${minY} ${w} ${h}" font-family="Segoe UI, sans-serif" font-size="13">
<style>.dg-shape{stroke-width:1.5}.dg-label{fill:${resolve("var(--fg)")}}.dg-edge{fill:none;stroke:${resolve("var(--muted)")};stroke-width:1.6;color:${resolve("var(--muted)")}}.dg-edge-hit{display:none}.dg-edge-label{fill:${resolve("var(--muted)")}}.dg-edge-bg{fill:${resolve("var(--bg)")}}</style>
<rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="${resolve("var(--bg)")}"/>${resolve(defs)}${resolve(world.innerHTML)}</svg>`;
    try { await api.writeTextFile(path, doc); } catch (e) { setError(String(e)); }
  }

  async function deleteDiagram() {
    if (!diagram || !(await appDialog.confirm(`Excluir o diagrama "${diagram.title}"?`))) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    await api.diagramDelete(id).catch((e) => setError(String(e)));
    panel.close();
  }

  if (!diagram) {
    return <div className="er">{error ? <div className="te-banner te-error">{error}</div> : <div className="grid-msg">Carregando…</div>}</div>;
  }

  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const selNode = sel?.kind === "node" ? byId.get(sel.id) : undefined;
  const selEdge = sel?.kind === "edge" ? diagram.edges.find((e) => e.id === sel.id) : undefined;
  const linkFrom = drag.current?.kind === "link" ? byId.get(drag.current.from) : undefined;

  return (
    <div className="er dg">
      <div className="te-toolbar">
        <input className="dg-title" value={diagram.title} aria-label="Título do diagrama"
          onChange={(e) => { const t = e.target.value; change((d) => ({ ...d, title: t })); panel.setTitle(t || "Diagrama"); }} />
        <button className="ai-hover" onClick={() => addNode()}><AnimatedIcon name="plus" size={14} />Caixa</button>
        {selNode && (
          <>
            <Select<DiagramShape> value={selNode.shape} aria-label="Forma" onChange={(shape) => updateNode(selNode.id, { shape })}
              options={SHAPES.map((s) => ({ value: s.id, label: s.label }))} />
            <Select<DiagramColor> value={selNode.color} aria-label="Cor" onChange={(color) => updateNode(selNode.id, { color })}
              options={(Object.entries(COLORS) as [DiagramColor, (typeof COLORS)[DiagramColor]][]).map(([k, c]) => ({
                value: k, text: c.label,
                label: <span className="dg-swatch-opt"><i style={{ background: c.fill, borderColor: c.stroke }} />{c.label}</span>,
              }))} />
          </>
        )}
        {selEdge && (
          <>
            <Select<DiagramEdge["style"]> value={selEdge.style} aria-label="Traço" onChange={(style) => updateEdge(selEdge.id, { style })}
              options={[{ value: "solid", label: "Contínua" }, { value: "dashed", label: "Tracejada" }]} />
            <Select<DiagramEdge["arrow"]> value={selEdge.arrow} aria-label="Seta" onChange={(arrow) => updateEdge(selEdge.id, { arrow })}
              options={[{ value: "end", label: "Seta no fim" }, { value: "both", label: "Seta dupla" }, { value: "none", label: "Sem seta" }]} />
            <button onClick={async () => { const l = await appDialog.text("Texto da seta:", selEdge.label); if (l !== null) updateEdge(selEdge.id, { label: l }); }}>Texto</button>
          </>
        )}
        {sel && <IconButton label="Excluir seleção (Delete)" icon="trash" onClick={removeSelected} />}
        <span className="spacer" />
        {flash && <span className="dg-flash">{flash}</span>}
        <button onClick={() => fit()}>Ajustar à tela</button>
        <button className="ai-hover" onClick={exportSvg}><AnimatedIcon name="download" size={14} />SVG</button>
        <IconButton label="Excluir diagrama" icon="x" onClick={deleteDiagram} />
      </div>
      {error && <div className="te-banner te-error">{error}</div>}
      <div className="dg-stage">
        {diagram.nodes.length === 0 && (
          <div className="dg-empty">
            Diagrama vazio. Dê um duplo clique para criar uma caixa, ou peça ao Claude Code:<br />
            <em>“desenhe no Kavry um diagrama do fluxo de pedidos”</em>
          </div>
        )}
        <svg ref={svgRef} className="er-canvas dg-canvas" tabIndex={0} onKeyDown={onKey}
          onWheel={onWheel} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}
          onMouseDown={(e) => {
            if (e.target !== svgRef.current) return;
            setSel(null); setEditing(null);
            drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y };
          }}
          onDoubleClick={(e) => { if (e.target === svgRef.current) addNode(toWorld(e.clientX, e.clientY)); }}>
          <defs>
            <marker id={`dg-arrow-${id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
            </marker>
          </defs>
          <g className="dg-world" transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {diagram.edges.map((e) => {
              const g = edgeGeometry(e, byId);
              if (!g) return null;
              const marker = `url(#dg-arrow-${id})`;
              const on = sel?.kind === "edge" && sel.id === e.id;
              return (
                <g key={e.id} onMouseDown={(ev) => { ev.stopPropagation(); setSel({ kind: "edge", id: e.id }); }}
                  onDoubleClick={async (ev) => { ev.stopPropagation(); const l = await appDialog.text("Texto da seta:", e.label); if (l !== null) updateEdge(e.id, { label: l }); }}>
                  <path d={g.d} className="dg-edge-hit" />
                  <path d={g.d} className={`dg-edge ${on ? "sel" : ""}`} strokeDasharray={e.style === "dashed" ? "6 5" : undefined}
                    markerEnd={e.arrow !== "none" ? marker : undefined} markerStart={e.arrow === "both" ? marker : undefined} />
                  {e.label && (
                    <g transform={`translate(${g.mx} ${g.my})`}>
                      <rect className="dg-edge-bg" x={-(e.label.length * 3.6 + 6)} y={-10} width={e.label.length * 7.2 + 12} height={20} rx={4} />
                      <text className="dg-edge-label" textAnchor="middle" dominantBaseline="central" fontSize="12">{e.label}</text>
                    </g>
                  )}
                </g>
              );
            })}
            {linkFrom && linkTo && (
              <path className="dg-edge sel" d={`M ${linkFrom.x + linkFrom.w / 2} ${linkFrom.y + linkFrom.h / 2} L ${linkTo.x} ${linkTo.y}`}
                markerEnd={`url(#dg-arrow-${id})`} strokeDasharray="4 4" />
            )}
            {diagram.nodes.map((n) => {
              const lines = n.label.split("\n");
              const on = sel?.kind === "node" && sel.id === n.id;
              return (
                <g key={n.id} transform={`translate(${n.x} ${n.y})`} className={`dg-node ${on ? "sel" : ""}`}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setSel({ kind: "node", id: n.id });
                    if (editing !== n.id) drag.current = { kind: "node", id: n.id, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, moved: false };
                  }}
                  onDoubleClick={(e) => { e.stopPropagation(); setEditing(n.id); }}>
                  <ShapeOutline n={n} />
                  {editing === n.id ? (
                    <foreignObject x={4} y={4} width={n.w - 8} height={n.h - 8}>
                      <textarea className="dg-edit" autoFocus defaultValue={n.label}
                        onFocus={(e) => e.currentTarget.select()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setEditing(null);
                          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); }
                        }}
                        onBlur={(e) => {
                          const label = e.currentTarget.value;
                          if (label !== n.label) change((d) => ({ ...d, nodes: d.nodes.map((x) => (x.id === n.id ? fitLabel(x, label) : x)) }));
                          setEditing(null);
                          svgRef.current?.focus();
                        }} />
                    </foreignObject>
                  ) : (
                    <text className="dg-label" x={n.w / 2} y={n.h / 2 - ((lines.length - 1) * LINE) / 2} textAnchor="middle" dominantBaseline="central">
                      {lines.map((l, i) => <tspan key={i} x={n.w / 2} dy={i === 0 ? 0 : LINE}>{l}</tspan>)}
                    </text>
                  )}
                  {on && editing !== n.id && (
                    <circle className="dg-handle" cx={n.w} cy={n.h / 2} r={7}
                      onMouseDown={(e) => { e.stopPropagation(); drag.current = { kind: "link", from: n.id }; setLinkTo(toWorld(e.clientX, e.clientY)); }} data-tooltip="Arraste até outra caixa para ligar" />
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <div className="te-status">
        <span>Duplo clique no fundo = nova caixa · duplo clique na caixa = editar texto · arraste a bolinha para ligar · Delete apaga</span>
        <span className="spacer" />
        <span>{diagram.nodes.length} caixa(s) · {diagram.edges.length} seta(s) · {Math.round(view.k * 100)}%</span>
      </div>
    </div>
  );
}
