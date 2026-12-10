import { appDialog } from "./AppDialog";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";
import { PlanNode, searchHistory, HistoryEntry } from "../workbench/sqlTools";
import { clearHistory, getHistory, removeEntry, setFavorite, subscribeHistory } from "../workbench/historyStore";

/** EXPLAIN tree: each node with its own share of the work as a bar. */
export function PlanView({ root, planning, execution }: { root: PlanNode; planning?: number; execution?: number }) {
  return (
    <div className="plan">
      <div className="plan-head muted">
        {execution !== undefined
          ? `Execução ${execution.toFixed(2)} ms · planejamento ${planning?.toFixed(2)} ms · barras = tempo próprio de cada etapa`
          : "Estimativa do planejador (sem executar) · barras = custo próprio de cada etapa"}
      </div>
      <ul className="plan-tree"><PlanItem n={root} /></ul>
    </div>
  );
}

function PlanItem({ n }: { n: PlanNode }) {
  const [open, setOpen] = useState(true);
  const pct = Math.round(n.self * 100);
  const hot = n.self >= 0.3 ? "hot" : n.self >= 0.1 ? "warm" : "";
  const misestimate = n.actualRows !== undefined && n.rows > 0 && (n.actualRows / n.rows > 10 || n.rows / Math.max(1, n.actualRows) > 10);
  return (
    <li>
      <div className={`plan-node ${hot}`} data-tooltip={n.detail || undefined} onClick={() => setOpen(!open)}>
        {n.children.length > 0 ? <AnimatedIcon name="chevron" size={11} className={open ? "is-open" : ""} /> : <span className="plan-leaf" />}
        <b>{n.type}</b>
        {n.target && <span className="plan-target">{n.target}</span>}
        <span className="spacer" />
        <span className="plan-num">{n.time !== undefined ? `${n.time.toFixed(2)} ms` : `custo ${n.cost.toFixed(0)}`}</span>
        <span className={`plan-num ${misestimate ? "plan-warn" : ""}`} data-tooltip={misestimate ? "Estimativa de linhas muito diferente do real: rode ANALYZE na tabela" : undefined}>
          {n.actualRows !== undefined ? `${n.actualRows} de ~${n.rows} linhas${n.loops && n.loops > 1 ? ` × ${n.loops}` : ""}` : `~${n.rows} linhas`}
        </span>
        <span className="plan-bar"><i style={{ width: `${Math.max(pct, 1)}%` }} /></span>
        <span className="plan-pct">{pct}%</span>
      </div>
      {n.detail && open && <pre className="plan-detail">{n.detail}</pre>}
      {open && n.children.length > 0 && <ul>{n.children.map((c, i) => <PlanItem key={i} n={c} />)}</ul>}
    </li>
  );
}

interface HistoryProps {
  conn: string | null;
  /** Connection id → name, to label entries of other connections. */
  names: Record<string, string>;
  onPick: (sql: string) => void;
  onRun: (sql: string) => void;
  onClose: () => void;
}

type Status = "all" | "ok" | "failed";

function ago(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `há ${Math.floor(s / 86400)} d`;
  return new Date(t).toLocaleDateString("pt-BR");
}

const fmtMs = (ms: number) => `${ms.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ms`;

/** "Biblioteca de queries": history and saved queries, in a popup. */
export function HistoryModal({ conn, names, onPick, onRun, onClose }: HistoryProps) {
  const [, bump] = useState(0);
  const [q, setQ] = useState("");
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState<Status>("all");
  const [allConns, setAllConns] = useState(false);
  useEffect(() => subscribeHistory(() => bump((n) => n + 1)), []);
  useEffect(() => {
    // Esc inside a nested dialog (e.g. the "save query" name prompt) must not close the library too.
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open]") && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const all = getHistory();
  const scoped = useMemo(() => all.filter((e) => allConns || e.conn === conn), [all, allConns, conn]);
  const inTab = useMemo(() => searchHistory(scoped, q, saved), [scoped, q, saved]);
  const list = inTab.filter((e) => status === "all" || (status === "ok" ? e.ok : !e.ok));
  const counts = {
    history: scoped.length,
    saved: scoped.filter((e) => e.favorite).length,
    ok: inTab.filter((e) => e.ok).length,
    failed: inTab.filter((e) => !e.ok).length,
  };
  const scopeConn = allConns ? undefined : conn;

  async function star(e: HistoryEntry) {
    if (e.favorite) return setFavorite(e, false);
    const name = await appDialog.text("Nome da query salva (opcional):", e.name ?? "") ?? undefined;
    setFavorite(e, true, name?.trim() || undefined);
  }

  const chip = (s: Status, label: string, n: number) => (
    <button className={`ql-chip ${status === s ? "on" : ""}`} onClick={() => setStatus(s)}>{label}<b>{n}</b></button>
  );

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal ql-modal" role="dialog" aria-label="Biblioteca de queries" onClick={(e) => e.stopPropagation()}>
        <header className="am-head">
          <span className="am-head-icon"><AnimatedIcon name="history" size={18} /></span>
          <div>
            <h2>Biblioteca de queries</h2>
            <small>{allConns ? "Todas as conexões" : (conn && names[conn]) || "Sem conexão"} · {counts.history} execuç{counts.history === 1 ? "ão" : "ões"}</small>
          </div>
          <IconButton className="am-close" label="Fechar" icon="x" onClick={onClose} />
        </header>

        <div className="ql-tools">
          <div className="ql-seg">
            <button className={!saved ? "on" : ""} onClick={() => setSaved(false)}>
              <AnimatedIcon name="history" size={13} />Histórico<b>{counts.history}</b>
            </button>
            <button className={saved ? "on" : ""} onClick={() => setSaved(true)}>
              <AnimatedIcon name="star" size={13} />Salvas<b>{counts.saved}</b>
            </button>
          </div>
          <label className="ql-search">
            <AnimatedIcon name="search" size={14} />
            <input autoFocus placeholder="Buscar no SQL executado…" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <button className="ql-clear ai-hover" disabled={saved || counts.history === counts.saved}
            data-tooltip="Remove do histórico as queries não salvas"
            onClick={async () => await appDialog.confirm(`Limpar o histórico${allConns ? " de todas as conexões" : ""}? As queries salvas ficam.`) && clearHistory(scopeConn)}>
            <AnimatedIcon name="trash" size={13} />Limpar
          </button>
        </div>

        <div className="ql-chips">
          {chip("all", "Todas", inTab.length)}
          {chip("ok", "Sucesso", counts.ok)}
          {chip("failed", "Falhas", counts.failed)}
          <span className="spacer" />
          <button className={`ql-chip ${allConns ? "on" : ""}`} onClick={() => setAllConns(!allConns)}
            data-tooltip="Mostrar também as queries das outras conexões">Todas as conexões</button>
        </div>

        <ul className="ql-list">
          {list.map((e, i) => (
            <li key={`${e.at}-${i}`} className={`${e.ok ? "" : "failed"} ${e.favorite ? "fav" : ""}`} tabIndex={0}
              data-tooltip={e.sql.length > 2000 ? e.sql.slice(0, 2000) + "…" : e.sql}
              onClick={() => { onPick(e.sql); onClose(); }} onDoubleClick={() => { onRun(e.sql); onClose(); }}
              onKeyDown={(ev) => { if (ev.target === ev.currentTarget && ev.key === "Enter") { onPick(e.sql); onClose(); } }}>
              <div className="ql-body">
              <div className="ql-meta">
                <span>{ago(e.at)}</span>
                {e.ms !== undefined && <b>{fmtMs(e.ms)}</b>}
                {!e.ok && <span className="ql-tag err">erro</span>}
                {allConns && <span className="ql-tag">{names[e.conn] ?? "conexão removida"}</span>}
                {e.name && <span className="ql-tag name">{e.name}</span>}
              </div>
              <code>{e.sql.replace(/\s+/g, " ")}</code>
              </div>
              <div className="ql-side" onClick={(ev) => ev.stopPropagation()} onDoubleClick={(ev) => ev.stopPropagation()}>
                <IconButton label={e.favorite ? "Tirar das salvas" : "Salvar query"} icon="star" size={15}
                  className={`ql-star ${e.favorite ? "is-fav" : ""}`} onClick={() => star(e)} />
                <IconButton label="Remover do histórico" icon="trash" size={14} className="ql-del" onClick={() => removeEntry(e)} />
              </div>
            </li>
          ))}
          {list.length === 0 && (
            <li className="ql-empty muted">
              {q ? "Nada encontrado." : saved ? "Nenhuma query salva. Clique na estrela ao lado de uma query do histórico ou na estrela da barra do editor." : "Nenhuma query executada ainda."}
            </li>
          )}
        </ul>

        <footer className="am-foot">
          <span className="muted">Clique numa query para carregá-la no editor · duplo clique executa.</span>
          <span className="spacer" />
          <button onClick={onClose}>Fechar</button>
        </footer>
      </div>
    </div>
  , document.body);
}
