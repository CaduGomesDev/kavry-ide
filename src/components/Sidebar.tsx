import { useState } from "react";
import { api, ColumnInfo, Profile, TableInfo } from "../api";

interface Props {
  profiles: Profile[];
  connected: Record<string, boolean>;
  activeId: string | null;
  onSelect: (id: string) => void;
  /** Resolves true when the connection is open. */
  onConnect: (id: string) => Promise<boolean>;
  onDisconnect: (id: string) => void;
  onNew: () => void;
  onEdit: (p: Profile) => void;
  onDelete: (p: Profile) => void;
  onOpenTable: (id: string, schema: string, table: string) => void;
}

const kindIcon: Record<string, string> = { table: "▦", view: "◫", matview: "◩", foreign: "⇄" };

export function Sidebar(props: Props) {
  const { profiles, connected, activeId } = props;
  const [schemas, setSchemas] = useState<Record<string, string[]>>({});
  const [tables, setTables] = useState<Record<string, TableInfo[]>>({});
  const [columns, setColumns] = useState<Record<string, ColumnInfo[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));

  async function expandConn(id: string) {
    if (open[id]) return toggle(id);
    if (!connected[id] && !(await props.onConnect(id))) return;
    setOpen((o) => ({ ...o, [id]: true }));
    const list = await api.listSchemas(id);
    setSchemas((s) => ({ ...s, [id]: list }));
  }

  async function expandSchema(id: string, schema: string) {
    const key = `${id}/${schema}`;
    toggle(key);
    if (!tables[key]) setTables((t) => ({ ...t, [key]: [] }));
    const list = await api.listTables(id, schema);
    setTables((t) => ({ ...t, [key]: list }));
  }

  async function expandTable(id: string, schema: string, table: string) {
    const key = `${id}/${schema}/${table}`;
    toggle(key);
    if (columns[key]) return;
    const list = await api.listColumns(id, schema, table);
    setColumns((c) => ({ ...c, [key]: list }));
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <span>Conexões</span>
        <button onClick={props.onNew} title="Nova conexão">＋</button>
      </div>
      <ul className="tree">
        {profiles.map((p) => (
          <li key={p.id}>
            <div
              className={`node conn ${activeId === p.id ? "active" : ""}`}
              onClick={() => props.onSelect(p.id)}
              onDoubleClick={() => expandConn(p.id)}
            >
              <span className="caret" onClick={(e) => { e.stopPropagation(); expandConn(p.id); }}>
                {open[p.id] ? "▾" : "▸"}
              </span>
              <span className={`dot ${connected[p.id] ? "on" : ""}`} />
              <span className="label">{p.name}</span>
              {p.production && <span className="badge">PROD</span>}
              <span className="node-actions">
                {connected[p.id] && <button onClick={(e) => { e.stopPropagation(); props.onDisconnect(p.id); setOpen((o) => ({ ...o, [p.id]: false })); }} title="Desconectar">⏏</button>}
                <button onClick={(e) => { e.stopPropagation(); props.onEdit(p); }} title="Editar">✎</button>
                <button onClick={(e) => { e.stopPropagation(); props.onDelete(p); }} title="Excluir">🗑</button>
              </span>
            </div>
            {open[p.id] && connected[p.id] && (
              <ul>
                {(schemas[p.id] ?? []).map((s) => {
                  const sk = `${p.id}/${s}`;
                  return (
                    <li key={s}>
                      <div className="node" onClick={() => expandSchema(p.id, s)}>
                        <span className="caret">{open[sk] ? "▾" : "▸"}</span>
                        <span className="label">◇ {s}</span>
                      </div>
                      {open[sk] && (
                        <ul>
                          {(tables[sk] ?? []).map((t) => {
                            const tk = `${sk}/${t.name}`;
                            return (
                              <li key={t.name}>
                                <div
                                  className="node"
                                  onClick={() => expandTable(p.id, s, t.name)}
                                  onDoubleClick={() => props.onOpenTable(p.id, s, t.name)}
                                  title="Duplo clique: abrir dados"
                                >
                                  <span className="caret">{open[tk] ? "▾" : "▸"}</span>
                                  <span className="label">{kindIcon[t.kind] ?? "▦"} {t.name}</span>
                                </div>
                                {open[tk] && (
                                  <ul>
                                    {(columns[tk] ?? []).map((c) => (
                                      <li key={c.name} className="node col">
                                        <span className="label">{c.name}</span>
                                        <span className="type">{c.dataType}{c.nullable ? "" : " not null"}</span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
        {profiles.length === 0 && <li className="hint">Nenhuma conexão. Clique em ＋.</li>}
      </ul>
    </aside>
  );
}
