import { appDialog } from "../components/AppDialog";
import { useCallback, useEffect, useState } from "react";
import { IDockviewPanelProps } from "dockview-react";
import { api } from "../api";
import { IconButton } from "../components/IconButton";
import { useWorkbench } from "./context";
import { cancelSql, LOCKS, OVERVIEW, SESSIONS, SIZES, terminateSql, UNUSED_INDEXES } from "./monitorSql";

export interface MonitorParams { conn: string }

type Tab = "overview" | "sessions" | "locks" | "sizes" | "indexes";
type Row = Record<string, string | null>;

const TABS: [Tab, string, string][] = [
  ["overview", "Visão geral", OVERVIEW],
  ["sessions", "Sessões", SESSIONS],
  ["locks", "Travas", LOCKS],
  ["sizes", "Tamanhos", SIZES],
  ["indexes", "Índices sem uso", UNUSED_INDEXES],
];

const LABELS: Record<string, string> = {
  database: "Banco", size: "Tamanho", version: "Versão", uptime: "No ar há", connections: "Conexões", max_connections: "Máximo de conexões",
  active: "Consultas ativas", cache_hit: "Acerto de cache (%)", commits: "Commits", rollbacks: "Rollbacks", deadlocks: "Deadlocks",
  pid: "PID", user: "Usuário", app: "Aplicativo", client: "Cliente", state: "Estado", duration: "Duração", waiting: "Esperando", kind: "Tipo", query: "Consulta",
  blocked_pid: "PID travado", blocked_user: "Usuário", blocked_query: "Consulta travada", waiting_for: "Esperando há",
  blocking_pid: "PID que trava", blocking_user: "Usuário", blocking_state: "Estado", blocking_query: "Consulta que trava",
  schema: "Schema", table: "Tabela", total: "Total", data: "Dados", indexes: "Índices", live_rows: "Linhas (estim.)", dead_rows: "Linhas mortas",
  last_vacuum: "Último vacuum", index: "Índice", scans: "Leituras",
};
const HIDDEN = new Set(["seconds", "bytes"]);

/** Server monitor: sessions (cancel/terminate), locks, sizes, unused indexes. */
export function MonitorPanel({ api: panel, params }: IDockviewPanelProps<MonitorParams>) {
  const wb = useWorkbench();
  const { conn } = params;
  const name = wb.profiles.find((p) => p.id === conn)?.name ?? "";
  const [tab, setTab] = useState<Tab>("overview");
  const [rows, setRows] = useState<Row[]>([]);
  const [auto, setAuto] = useState(true);
  const [hideIdle, setHideIdle] = useState(true);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState("");

  useEffect(() => panel.setTitle(`Monitor ${name}`), [panel, name]);

  const load = useCallback(async () => {
    try {
      const [r] = await api.runQuery(conn, TABS.find((t) => t[0] === tab)![2]);
      setRows((r?.rows ?? []).map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]]))));
      setError("");
      setUpdated(new Date().toLocaleTimeString("pt-BR"));
    } catch (e) {
      setError(String(e));
    }
  }, [conn, tab]);

  useEffect(() => {
    load();
    if (!auto || tab === "sizes" || tab === "indexes") return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [load, auto, tab]);

  async function act(kind: "cancel" | "terminate", pid: string) {
    const q = kind === "cancel" ? `Cancelar a consulta do PID ${pid}?` : `Encerrar a sessão do PID ${pid}? A conexão dela cai e a transação é desfeita.`;
    if (!(await appDialog.confirm(q))) return;
    try {
      await api.runQuery(conn, kind === "cancel" ? cancelSql(pid) : terminateSql(pid));
      load();
    } catch (e) {
      setError(String(e));
    }
  }

  const shown = tab === "sessions" && hideIdle ? rows.filter((r) => r.state && r.state !== "idle") : rows;
  const cols = shown[0] ? Object.keys(shown[0]).filter((c) => !HIDDEN.has(c)) : [];
  const pidCol = tab === "sessions" ? "pid" : tab === "locks" ? "blocking_pid" : null;

  return (
    <div className="te mon">
      <section className="te-main">
        <div className="te-toolbar">
          <nav className="cd-tabs">
            {TABS.map(([id, label]) => (
              <button key={id} className={tab === id ? "active" : ""} onClick={() => { setRows([]); setTab(id); }}>{label}</button>
            ))}
          </nav>
          <span className="spacer" />
          {tab === "sessions" && <label className="cd-check"><input type="checkbox" checked={hideIdle} onChange={(e) => setHideIdle(e.target.checked)} />Esconder ociosas</label>}
          <label className="cd-check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />Atualizar a cada 2 s</label>
          <IconButton label="Atualizar" icon="refresh" onClick={load} />
        </div>
        {error && <div className="te-banner te-error">{error}</div>}

        {tab === "overview" ? (
          <div className="mon-cards">
            {shown[0] && Object.entries(shown[0]).map(([k, v]) => (
              <div key={k} className="mon-card"><small className="muted">{LABELS[k] ?? k}</small><b>{v}</b></div>
            ))}
          </div>
        ) : (
          <div className="te-grid-wrap">
            <table className="te-grid">
              <thead><tr>{pidCol && <th />}{cols.map((c) => <th key={c}>{LABELS[c] ?? c}</th>)}</tr></thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={i} className={tab === "sessions" && Number(r.seconds) > 60 && r.state === "active" ? "mon-slow" : ""}>
                    {pidCol && (
                      <td className="mon-actions">
                        <button data-tooltip="Cancelar a consulta (pg_cancel_backend)" onClick={() => act("cancel", r[pidCol]!)}>Cancelar</button>
                        <button className="danger" data-tooltip="Encerrar a sessão (pg_terminate_backend)" onClick={() => act("terminate", r[pidCol]!)}>Encerrar</button>
                      </td>
                    )}
                    {cols.map((c) => <td key={c} data-tooltip={r[c] ?? ""}>{r[c] ?? <span className="te-null">—</span>}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && !error && (
              <div className="grid-msg">{tab === "locks" ? "Nenhuma sessão travada. 👍" : tab === "indexes" ? "Todos os índices foram usados." : "Nada para mostrar."}</div>
            )}
          </div>
        )}
        <div className="te-status">
          <span>{tab === "sessions" ? `${shown.length} sessão(ões)` : tab === "locks" ? `${shown.length} trava(s)` : ""}</span>
          <span className="spacer" />
          <span>atualizado às {updated}</span>
        </div>
      </section>
    </div>
  );
}
