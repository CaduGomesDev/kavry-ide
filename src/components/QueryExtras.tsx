import { useEffect, useMemo, useState } from "react";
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
      <div className={`plan-node ${hot}`} title={n.detail || undefined} onClick={() => setOpen(!open)}>
        {n.children.length > 0 ? <AnimatedIcon name="chevron" size={11} className={open ? "is-open" : ""} /> : <span className="plan-leaf" />}
        <b>{n.type}</b>
        {n.target && <span className="plan-target">{n.target}</span>}
        <span className="spacer" />
        <span className="plan-num">{n.time !== undefined ? `${n.time.toFixed(2)} ms` : `custo ${n.cost.toFixed(0)}`}</span>
        <span className={`plan-num ${misestimate ? "plan-warn" : ""}`} title={misestimate ? "Estimativa de linhas muito diferente do real: rode ANALYZE na tabela" : undefined}>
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
  onPick: (sql: string) => void;
  onRun: (sql: string) => void;
  onClose: () => void;
}

/** Drawer with the query history and favorites of the active connection. */
export function HistoryDrawer({ conn, onPick, onRun, onClose }: HistoryProps) {
  const [, bump] = useState(0);
  const [q, setQ] = useState("");
  const [favorites, setFavorites] = useState(false);
  const [allConns, setAllConns] = useState(false);
  useEffect(() => subscribeHistory(() => bump((n) => n + 1)), []);
  const list = useMemo(
    () => searchHistory(getHistory(), q, favorites).filter((e) => allConns || e.conn === conn),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, favorites, allConns, conn, getHistory()],
  );

  const when = (t: number) => new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  function star(e: HistoryEntry) {
    if (e.favorite) return setFavorite(e, false);
    const name = prompt("Nome do favorito (opcional):", e.name ?? "") ?? undefined;
    setFavorite(e, true, name?.trim() || undefined);
  }

  return (
    <aside className="history">
      <div className="history-head">
        <div className="seg">
          <button className={!favorites ? "active" : ""} onClick={() => setFavorites(false)}>Histórico</button>
          <button className={favorites ? "active" : ""} onClick={() => setFavorites(true)}>Favoritos</button>
        </div>
        <span className="spacer" />
        <IconButton label="Fechar" icon="x" size={13} onClick={onClose} />
      </div>
      <label className="search-box ai-hover">
        <AnimatedIcon name="search" size={14} />
        <input placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <label className="cd-check muted"><input type="checkbox" checked={allConns} onChange={(e) => setAllConns(e.target.checked)} />Todas as conexões</label>
      <ul>
        {list.map((e, i) => (
          <li key={`${e.at}-${i}`} className={e.ok ? "" : "failed"} title="Clique: colocar no editor · duplo clique: executar"
            onClick={() => onPick(e.sql)} onDoubleClick={() => onRun(e.sql)}>
            {e.name && <b>{e.name}</b>}
            <code>{e.sql.length > 300 ? e.sql.slice(0, 300) + "…" : e.sql}</code>
            <div className="history-meta">
              <span>{when(e.at)}{e.ms !== undefined ? ` · ${e.ms} ms` : ""}{e.ok ? "" : " · erro"}</span>
              <span className="spacer" />
              <IconButton label={e.favorite ? "Tirar dos favoritos" : "Favoritar"} icon="star" size={13}
                className={e.favorite ? "is-fav" : ""} onClick={(ev) => { ev.stopPropagation(); star(e); }} />
              <IconButton label="Remover" icon="trash" size={13} onClick={(ev) => { ev.stopPropagation(); removeEntry(e); }} />
            </div>
          </li>
        ))}
        {list.length === 0 && <li className="muted empty">{favorites ? "Nenhum favorito. Use a estrela num item do histórico." : "Nada ainda."}</li>}
      </ul>
      {!favorites && list.length > 0 && (
        <button className="history-clear" onClick={() => confirm("Limpar o histórico? Os favoritos ficam.") && clearHistory()}>Limpar histórico</button>
      )}
    </aside>
  );
}
