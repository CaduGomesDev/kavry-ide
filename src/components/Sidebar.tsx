import { useState } from "react";
import { api, ColumnInfo, DbObject, Profile, TableInfo } from "../api";
import { ContextMenu, MenuEntry } from "./ContextMenu";
import { BackupDialog } from "./BackupDialog";
import { dropSql, fqn, insertTemplate, renameSql, selectTemplate, truncateSql } from "../workbench/tableSql";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";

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
  /** Opens a query tab with `sql` (not run). */
  onOpenSql: (id: string, sql: string, title: string) => void;
  onError: (msg: string) => void;
  /** Opens the table designer (no table = new table). */
  onDesign: (id: string, schema: string, table?: string) => void;
  onDiagram: (id: string, schema: string) => void;
  onMonitor: (id: string) => void;
  onCompare: (id: string, schema: string) => void;
}

const OBJECT_GROUPS: { kind: string; label: string; icon: string }[] = [
  { kind: "function", label: "Funções", icon: "ƒ" },
  { kind: "procedure", label: "Procedimentos", icon: "ƒ" },
  { kind: "sequence", label: "Sequências", icon: "#" },
  { kind: "type", label: "Tipos", icon: "T" },
  { kind: "trigger", label: "Gatilhos", icon: "⚡" },
];

const kindIcon: Record<string, string> = { table: "▦", view: "◫", matview: "◩", foreign: "⇄" };

export function Sidebar(props: Props) {
  const { profiles, connected, activeId } = props;
  const [schemas, setSchemas] = useState<Record<string, string[]>>({});
  const [tables, setTables] = useState<Record<string, TableInfo[]>>({});
  const [columns, setColumns] = useState<Record<string, ColumnInfo[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [objects, setObjects] = useState<Record<string, DbObject[]>>({});
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  const [backup, setBackup] = useState<{ profile: Profile; mode: "backup" | "restore" } | null>(null);
  const production = (id: string) => profiles.find((p) => p.id === id)?.production ?? false;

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
    await reloadSchema(id, schema);
  }

  async function reloadSchema(id: string, schema: string) {
    const key = `${id}/${schema}`;
    const [list, objs] = await Promise.all([api.listTables(id, schema), api.listObjects(id, schema).catch(() => [])]);
    setTables((t) => ({ ...t, [key]: list }));
    setObjects((o) => ({ ...o, [key]: objs }));
  }

  async function showDdl(id: string, schema: string, name: string, kind: string) {
    try {
      props.onOpenSql(id, await api.objectDdl(id, schema, name, kind), `DDL ${name.replace(/\(.*/, "")}`);
    } catch (e) {
      props.onError(String(e));
    }
  }

  /** Runs a DDL statement after confirmation, then refreshes the schema. */
  async function runDdl(id: string, schema: string, sql: string, question: string) {
    if (!confirm(`${question}\n\n${sql}`)) return;
    try {
      await api.runQuery(id, sql);
      await reloadSchema(id, schema);
    } catch (e) {
      props.onError(String(e));
    }
  }

  function objectMenu(e: React.MouseEvent, id: string, schema: string, name: string, kind: string) {
    e.preventDefault();
    e.stopPropagation();
    const ro = production(id);
    const isRel = ["table", "view", "matview", "foreign"].includes(kind);
    const plain = name.replace(/\(.*/, "");
    const items: MenuEntry[] = [];
    if (isRel) {
      items.push({ label: "Abrir dados", run: () => props.onOpenTable(id, schema, name) });
      items.push({ label: "Gerar SELECT", run: async () => props.onOpenSql(id, selectTemplate(schema, name, await api.listColumns(id, schema, name)), name) });
      if (kind === "table") items.push({ label: "Editar estrutura…", run: () => props.onDesign(id, schema, name) });
      if (kind === "table") items.push({ label: "Gerar INSERT", run: async () => props.onOpenSql(id, insertTemplate(schema, name, await api.listColumns(id, schema, name)), name) });
    }
    if (kind !== "aggregate") items.push({ label: "Ver DDL (CREATE)", run: () => showDdl(id, schema, name, kind) });
    items.push({ label: "Copiar nome", run: () => navigator.clipboard.writeText(isRel ? fqn(schema, name) : `${schema}.${plain}`) });
    items.push("-");
    items.push({
      label: "Renomear…", disabled: ro || kind === "aggregate",
      run: () => {
        const current = kind === "trigger" ? name.split(".").slice(1).join(".") : plain;
        const to = prompt(`Novo nome para ${current}:`, current)?.trim();
        if (to && to !== current) runDdl(id, schema, renameSql(schema, name, kind, to), "Renomear?");
      },
    });
    if (kind === "table") items.push({ label: "Esvaziar (TRUNCATE)…", danger: true, disabled: ro, run: () => runDdl(id, schema, truncateSql(schema, name), `Apagar TODAS as linhas de ${name}? Não dá para desfazer.`) });
    items.push({ label: "Excluir (DROP)…", danger: true, disabled: ro, run: () => runDdl(id, schema, dropSql(schema, name, kind), `Excluir ${plain}? Não dá para desfazer.`) });
    setMenu({ x: e.clientX, y: e.clientY, items });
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
        <IconButton label="Nova conexão" icon="plus" size={14} onClick={props.onNew} />
      </div>
      <div className="tree-wrap">
      <ul className="tree">
        {profiles.map((p) => (
          <li key={p.id}>
            <div
              className={`node conn ai-hover ${activeId === p.id ? "active" : ""}`}
              onClick={() => props.onSelect(p.id)}
              onDoubleClick={() => expandConn(p.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, items: [
                  { label: connected[p.id] ? "Atualizar" : "Conectar", run: async () => { if (!connected[p.id] && !(await props.onConnect(p.id))) return; setOpen((o) => ({ ...o, [p.id]: true })); setSchemas((s) => ({ ...s, [p.id]: [] })); api.listSchemas(p.id).then((l) => setSchemas((s) => ({ ...s, [p.id]: l }))); } },
                  { label: "Monitor do servidor", run: async () => { if (connected[p.id] || (await props.onConnect(p.id))) props.onMonitor(p.id); } },
                  "-",
                  { label: "Backup…", run: async () => { if (connected[p.id] || (await props.onConnect(p.id))) setBackup({ profile: p, mode: "backup" }); } },
                  { label: "Restaurar…", disabled: p.production, run: async () => { if (connected[p.id] || (await props.onConnect(p.id))) setBackup({ profile: p, mode: "restore" }); } },
                  "-",
                  { label: "Editar conexão…", run: () => props.onEdit(p) },
                  { label: "Excluir conexão…", danger: true, run: () => props.onDelete(p) },
                ] });
              }}
            >
              <span className="caret" onClick={(e) => { e.stopPropagation(); expandConn(p.id); }}>
                <AnimatedIcon name="chevron" size={12} className={open[p.id] ? "is-open" : ""} />
              </span>
              <span className={`dot ${connected[p.id] ? "on" : ""}`} />
              <span className="label">{p.name}</span>
              {p.production && <span className="badge">PROD</span>}
              <span className="node-actions">
                {connected[p.id] && <IconButton label="Desconectar" icon="logout" size={13} onClick={(e) => { e.stopPropagation(); props.onDisconnect(p.id); setOpen((o) => ({ ...o, [p.id]: false })); }} />}
                <IconButton label="Editar" icon="edit" size={13} onClick={(e) => { e.stopPropagation(); props.onEdit(p); }} />
                <IconButton label="Excluir" icon="trash" size={13} onClick={(e) => { e.stopPropagation(); props.onDelete(p); }} />
              </span>
            </div>
            {open[p.id] && connected[p.id] && (
              <ul>
                {(schemas[p.id] ?? []).map((s) => {
                  const sk = `${p.id}/${s}`;
                  return (
                    <li key={s}>
                      <div className="node ai-hover" onClick={() => expandSchema(p.id, s)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setMenu({ x: e.clientX, y: e.clientY, items: [
                            { label: "Nova tabela…", disabled: production(p.id), run: () => props.onDesign(p.id, s) },
                            { label: "Diagrama (ER)", run: () => props.onDiagram(p.id, s) },
                            { label: "Comparar com…", run: () => props.onCompare(p.id, s) },
                            { label: "Atualizar", run: () => reloadSchema(p.id, s) },
                            { label: "Copiar nome", run: () => navigator.clipboard.writeText(s) },
                          ] });
                        }}>
                        <span className="caret"><AnimatedIcon name="chevron" size={12} className={open[sk] ? "is-open" : ""} /></span>
                        <span className="label">◇ {s}</span>
                      </div>
                      {open[sk] && (
                        <ul>
                          {(tables[sk] ?? []).map((t) => {
                            const tk = `${sk}/${t.name}`;
                            return (
                              <li key={t.name}>
                                <div
                                  className="node ai-hover"
                                  onClick={() => expandTable(p.id, s, t.name)}
                                  onDoubleClick={() => props.onOpenTable(p.id, s, t.name)}
                                  onContextMenu={(e) => objectMenu(e, p.id, s, t.name, t.kind)}
                                  title="Duplo clique: abrir dados · botão direito: mais ações"
                                >
                                  <span className="caret"><AnimatedIcon name="chevron" size={12} className={open[tk] ? "is-open" : ""} /></span>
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
                          {OBJECT_GROUPS.map((g) => {
                            const list = (objects[sk] ?? []).filter((o) => o.kind === g.kind);
                            if (list.length === 0) return null;
                            const gk = `${sk}#${g.kind}`;
                            return (
                              <li key={g.kind}>
                                <div className="node ai-hover" onClick={() => toggle(gk)}>
                                  <span className="caret"><AnimatedIcon name="chevron" size={12} className={open[gk] ? "is-open" : ""} /></span>
                                  <span className="label">{g.label}</span>
                                  <span className="type">{list.length}</span>
                                </div>
                                {open[gk] && (
                                  <ul>
                                    {list.map((o) => (
                                      <li key={o.name}>
                                        <div className="node ai-hover obj" title={`${o.detail}\nDuplo clique: ver DDL`}
                                          onDoubleClick={() => showDdl(p.id, s, o.name, o.kind)}
                                          onContextMenu={(e) => objectMenu(e, p.id, s, o.name, o.kind)}>
                                          <span className="caret" />
                                          <span className="label">{g.icon} {o.name}</span>
                                          {o.kind !== "trigger" && <span className="type">{o.detail}</span>}
                                        </div>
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
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {backup && (
        <BackupDialog profile={backup.profile} mode={backup.mode} onClose={() => setBackup(null)}
          onRestored={() => api.listSchemas(backup.profile.id).then((l) => setSchemas((s) => ({ ...s, [backup.profile.id]: l })))} />
      )}
    </aside>
  );
}
