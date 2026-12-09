import { appDialog } from "../components/AppDialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { IDockviewPanelProps } from "dockview-react";
import { api, isProductionReadOnly, ColumnInfo, TableInfo } from "../api";
import { AnimatedIcon } from "../components/AnimatedIcon";
import { IconButton } from "../components/IconButton";
import { useWorkbench } from "./context";
import { ComboInput, Select } from "../components/Select";
import { alterSql, createSql, DCol, Design, DForeignKey, DIndex, fromServer, POSTGRES_COLUMN_TYPES, validate } from "./designerSql";

export interface DesignerParams {
  conn: string;
  schema: string;
  /** Absent: designing a new table. */
  table?: string;
}

const ACTIONS: [string, string][] = [["a", "nada (no action)"], ["r", "impedir (restrict)"], ["c", "em cascata"], ["n", "definir NULL"], ["d", "definir padrão"]];
const actionOptions = ACTIONS.map(([value, label]) => ({ value, label }));

type Tab = "columns" | "indexes" | "fks" | "options" | "sql";

const emptyDesign = (): Design => ({
  name: "",
  comment: "",
  columns: [{ name: "id", dataType: "bigserial", nullable: false, default: "", comment: "" }],
  primaryKey: ["id"],
  indexes: [],
  foreignKeys: [],
});

/** Visual table designer (create or alter), like Navicat's Design Table. */
export function DesignerPanel({ api: panel, params }: IDockviewPanelProps<DesignerParams>) {
  const wb = useWorkbench();
  const { conn, schema } = params;
  const productionReadOnly = isProductionReadOnly(wb.profiles.find((p) => p.id === conn));
  const [table, setTable] = useState(params.table);
  const [before, setBefore] = useState<Design | null>(null);
  const [d, setD] = useState<Design>(emptyDesign);
  const [otherIndexes, setOtherIndexes] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>("columns");
  const columnsGrid = useRef<HTMLTableElement>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [refCols, setRefCols] = useState<Record<string, ColumnInfo[]>>({});

  useEffect(() => panel.setTitle(table ? `Estrutura ${table}` : "Nova tabela"), [panel, table]);

  async function load(name = table) {
    setError("");
    if (!(await wb.ensureConnected())) return;
    api.listTables(conn, schema).then((t) => setTables(t.filter((x) => x.kind === "table"))).catch(() => {});
    if (!name) return;
    try {
      const s = await api.tableDesign(conn, schema, name);
      const loaded = fromServer(s);
      setBefore(loaded);
      setD(structuredClone(loaded));
      setOtherIndexes(s.otherIndexes);
    } catch (e) {
      setError(String(e));
    }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [conn, schema]);

  const sql = useMemo(() => {
    try {
      return before ? alterSql(schema, before, d) : createSql(schema, d);
    } catch (e) {
      return [`-- ${e}`];
    }
  }, [before, d, schema]);
  const problems = validate(d);
  const dirty = sql.length > 0 && (before !== null || d.name.trim() !== "");

  const colNames = d.columns.map((c) => c.name).filter(Boolean);
  const update = (fn: (x: Design) => void) => setD((cur) => { const n = structuredClone(cur); fn(n); return n; });
  const setCol = (i: number, patch: Partial<DCol>) => update((x) => {
    const old = x.columns[i].name;
    Object.assign(x.columns[i], patch);
    // Keep PK, indexes and FKs pointing at a renamed column.
    if (patch.name !== undefined && patch.name !== old) {
      const ren = (cols: string[]) => cols.map((c) => (c === old ? patch.name! : c));
      x.primaryKey = ren(x.primaryKey);
      x.indexes.forEach((ix) => (ix.columns = ren(ix.columns)));
      x.foreignKeys.forEach((fk) => (fk.columns = ren(fk.columns)));
    }
  });
  const removeCol = (i: number) => update((x) => {
    const name = x.columns[i].name;
    x.columns.splice(i, 1);
    x.primaryKey = x.primaryKey.filter((c) => c !== name);
    x.indexes.forEach((ix) => (ix.columns = ix.columns.filter((c) => c !== name)));
    x.foreignKeys.forEach((fk) => {
      const k = fk.columns.indexOf(name);
      if (k >= 0) { fk.columns.splice(k, 1); fk.refColumns.splice(k, 1); }
    });
  });
  const moveCol = (i: number, dir: -1 | 1) => update((x) => {
    const j = i + dir;
    if (j < 0 || j >= x.columns.length) return;
    [x.columns[i], x.columns[j]] = [x.columns[j], x.columns[i]];
  });

  async function refColumns(table: string) {
    if (!table || refCols[table]) return;
    const cols = await api.listColumns(conn, schema, table).catch(() => []);
    setRefCols((r) => ({ ...r, [table]: cols }));
  }

  async function save() {
    setError(""); setNotice("");
    if (problems.length) return setError(problems.join("\n"));
    if (!sql.length) return;
    setBusy(true);
    try {
      await api.runQuery(conn, sql.join("\n"));
      const name = d.name;
      setNotice(before ? "Estrutura alterada." : `Tabela ${name} criada.`);
      setTable(name);
      panel.updateParameters({ ...params, table: name });
      await load(name);
    } catch (e) {
      setError(`Nada foi alterado (tudo ou nada): ${e}`);
    } finally {
      setBusy(false);
    }
  }

  const tabs: [Tab, string][] = [
    ["columns", `Colunas (${d.columns.length})`],
    ["indexes", `Índices (${d.indexes.length})`],
    ["fks", `Chaves estrangeiras (${d.foreignKeys.length})`],
    ["options", "Comentário"],
    ["sql", `SQL${sql.length ? ` (${sql.length})` : ""}`],
  ];

  return (
    <div className="dz">
      <div className="dz-head">
        <label>Tabela <input value={d.name} placeholder="nome_da_tabela" onChange={(e) => update((x) => (x.name = e.target.value))} /></label>
        <span className="muted">schema {schema}</span>
        <span className="spacer" />
        {before && <IconButton label="Recarregar" icon="refresh" onClick={async () => (!dirty || await appDialog.confirm("Descartar as alterações?")) && load()} />}
        {dirty && before && <button onClick={() => setD(structuredClone(before))}>Descartar</button>}
        <button className="primary" disabled={busy || !dirty || productionReadOnly} onClick={save}
          data-tooltip={productionReadOnly ? "Conexão de produção: somente leitura" : undefined}>
          {busy ? "Salvando…" : before ? "Salvar alterações" : "Criar tabela"}
        </button>
      </div>

      <nav className="cd-tabs dz-tabs">
        {tabs.map(([id, label]) => (
          <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>{label}</button>
        ))}
        {tab === "columns" && (
          <button type="button" className="ai-hover dz-add" disabled={busy || productionReadOnly}
            onClick={() => {
              update((x) => x.columns.push({ name: "", dataType: "text", nullable: true, default: "", comment: "" }));
              requestAnimationFrame(() => columnsGrid.current?.querySelector<HTMLInputElement>("tbody tr:last-child input")?.focus());
            }}>
            <AnimatedIcon name="plus" size={14} /> Adicionar coluna
          </button>
        )}
      </nav>

      {productionReadOnly && <div className="te-banner">Conexão de produção: a estrutura só pode ser vista.</div>}
      {error && <div className="te-banner te-error">{error}</div>}
      {notice && !error && <div className="te-banner te-ok">{notice}</div>}
      {problems.length > 0 && dirty && !error && <div className="te-banner">{problems[0]}</div>}

      <div className="dz-body">
        {tab === "columns" && (
          <table className="te-grid dz-grid dz-columns" ref={columnsGrid}>
            <colgroup>
              <col /><col className="dz-type-col" /><col className="dz-check-col" />
              <col className="dz-check-col" /><col /><col /><col className="dz-action-col" />
            </colgroup>
            <thead>
              <tr><th>Nome</th><th>Tipo</th><th className="te-sel" data-tooltip="Aceita NULL">Nulo</th><th data-tooltip="Chave primária">Chave</th><th>Padrão</th><th>Comentário</th><th /></tr>
            </thead>
            <tbody>
              {d.columns.map((c, i) => {
                const pk = d.primaryKey.includes(c.name);
                return (
                  <tr key={i} className={c.orig ? "" : "te-new"}>
                    <td><input value={c.name} onChange={(e) => setCol(i, { name: e.target.value })} /></td>
                    <td>
                      {c.special ? <span className="muted">{c.dataType} · {c.special}</span> : (
                        <ComboInput value={c.dataType} aria-label="Tipo" suggestions={POSTGRES_COLUMN_TYPES} onChange={(v) => setCol(i, { dataType: v })} />
                      )}
                    </td>
                    <td className="te-sel"><input type="checkbox" aria-label="Aceita NULL" checked={c.nullable && !pk} disabled={pk}
                      onChange={(e) => setCol(i, { nullable: e.target.checked })} /></td>
                    <td className="te-sel"><input type="checkbox" aria-label="Chave primária" checked={pk}
                      onChange={(e) => update((x) => (x.primaryKey = e.target.checked ? [...x.primaryKey, c.name] : x.primaryKey.filter((k) => k !== c.name)))} /></td>
                    <td>{c.special ? <span className="muted">—</span> : (
                      <input value={c.default} placeholder="ex.: 0, now(), 'texto'" onChange={(e) => setCol(i, { default: e.target.value })} />
                    )}</td>
                    <td><input value={c.comment} onChange={(e) => setCol(i, { comment: e.target.value })} /></td>
                    <td className="dz-actions">
                      {!before && <>
                        <IconButton label="Subir" icon="chevron" size={12} className="dz-up" onClick={() => moveCol(i, -1)} />
                        <IconButton label="Descer" icon="chevron" size={12} className="dz-down" onClick={() => moveCol(i, 1)} />
                      </>}
                      <IconButton label="Remover coluna" icon="trash" size={13} onClick={() => removeCol(i)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {tab === "indexes" && (
          <>
            <table className="te-grid dz-grid">
              <thead><tr><th>Nome</th><th>Colunas (na ordem)</th><th>Único</th><th /></tr></thead>
              <tbody>
                {d.indexes.map((ix, i) => (
                  <tr key={i} className={ix.orig ? "" : "te-new"}>
                    <td><input value={ix.name} onChange={(e) => update((x) => (x.indexes[i].name = e.target.value))} /></td>
                    <td><ColumnPicker all={colNames} value={ix.columns} onChange={(v) => update((x) => (x.indexes[i].columns = v))} /></td>
                    <td className="te-sel"><input type="checkbox" aria-label="Único" checked={ix.unique} onChange={(e) => update((x) => (x.indexes[i].unique = e.target.checked))} /></td>
                    <td className="dz-actions"><IconButton label="Remover índice" icon="trash" size={13} onClick={() => update((x) => x.indexes.splice(i, 1))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="ai-hover dz-add" onClick={() => update((x) => x.indexes.push({ name: `${x.name || "tabela"}_idx${x.indexes.length + 1}`, columns: [], unique: false } as DIndex))}>
              <AnimatedIcon name="plus" size={14} />Índice
            </button>
            {otherIndexes.length > 0 && (
              <div className="dz-other">
                <p className="muted">Outros índices (expressões, parciais ou de constraints), mantidos como estão:</p>
                {otherIndexes.map((s) => <code key={s}>{s}</code>)}
              </div>
            )}
          </>
        )}

        {tab === "fks" && (
          <>
            <table className="te-grid dz-grid">
              <thead><tr><th>Nome</th><th>Colunas</th><th>Tabela de referência</th><th>Colunas de referência</th><th>Ao excluir</th><th>Ao atualizar</th><th /></tr></thead>
              <tbody>
                {d.foreignKeys.map((fk, i) => {
                  const refs = (refCols[fk.refTable] ?? []).map((c) => c.name);
                  return (
                    <tr key={i} className={fk.orig ? "" : "te-new"}>
                      <td><input value={fk.name} onChange={(e) => update((x) => (x.foreignKeys[i].name = e.target.value))} /></td>
                      <td><ColumnPicker all={colNames} value={fk.columns} onChange={(v) => update((x) => (x.foreignKeys[i].columns = v))} /></td>
                      <td>
                        <Select value={fk.refTable} aria-label="Tabela referenciada" onOpen={() => refColumns(fk.refTable)}
                          onChange={(t) => { refColumns(t); update((x) => { x.foreignKeys[i].refTable = t; x.foreignKeys[i].refSchema = schema; x.foreignKeys[i].refColumns = []; }); }}
                          options={[
                            { value: "", label: "—" },
                            ...(fk.refTable && !tables.some((t) => t.name === fk.refTable) ? [{ value: fk.refTable, label: `${fk.refSchema}.${fk.refTable}` }] : []),
                            ...tables.map((t) => ({ value: t.name, label: t.name })),
                          ]} />
                      </td>
                      <td onMouseEnter={() => refColumns(fk.refTable)}>
                        <ColumnPicker all={refs.length ? refs : fk.refColumns} value={fk.refColumns} onChange={(v) => update((x) => (x.foreignKeys[i].refColumns = v))} />
                      </td>
                      <td><Select value={fk.onDelete} aria-label="Ao excluir" options={actionOptions} onChange={(v) => update((x) => (x.foreignKeys[i].onDelete = v))} /></td>
                      <td><Select value={fk.onUpdate} aria-label="Ao atualizar" options={actionOptions} onChange={(v) => update((x) => (x.foreignKeys[i].onUpdate = v))} /></td>
                      <td className="dz-actions"><IconButton label="Remover chave" icon="trash" size={13} onClick={() => update((x) => x.foreignKeys.splice(i, 1))} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button className="ai-hover dz-add" onClick={() => update((x) => x.foreignKeys.push({ name: `${x.name || "tabela"}_fk${x.foreignKeys.length + 1}`, columns: [], refSchema: schema, refTable: "", refColumns: [], onDelete: "a", onUpdate: "a" } as DForeignKey))}>
              <AnimatedIcon name="plus" size={14} />Chave estrangeira
            </button>
          </>
        )}

        {tab === "options" && (
          <label className="dz-comment">Comentário da tabela
            <textarea rows={5} value={d.comment} onChange={(e) => update((x) => (x.comment = e.target.value))} />
          </label>
        )}

        {tab === "sql" && (
          <pre className="dz-sql">{sql.length ? sql.join("\n\n") : "-- Nenhuma alteração."}</pre>
        )}
      </div>
    </div>
  );
}

/** Ordered multi-column choice: chips + a select to add. */
function ColumnPicker({ all, value, onChange }: { all: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const rest = all.filter((c) => !value.includes(c));
  return (
    <div className="dz-picker">
      {value.map((c) => (
        <span key={c} className="te-chip">{c}<button aria-label={`Tirar ${c}`} onClick={() => onChange(value.filter((x) => x !== c))}>×</button></span>
      ))}
      {rest.length > 0 && (
        <Select value="" placeholder="＋" aria-label="Adicionar coluna" onChange={(c) => onChange([...value, c])}
          options={rest.map((c) => ({ value: c, label: c }))} />
      )}
    </div>
  );
}

