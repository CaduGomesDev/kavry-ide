import { useCallback, useEffect, useMemo, useState } from "react";
import { IDockviewPanelProps } from "dockview-react";
import { api, ColumnInfo, TableInfo } from "../api";
import { AnimatedIcon } from "../components/AnimatedIcon";
import { IconButton } from "../components/IconButton";
import { useWorkbench } from "./context";
import { ExportButton, ImportDialog, pickCsv } from "../components/DataTransfer";
import { countSql, pageSql, saveSql, Sort, Value } from "./tableSql";

export interface TableParams {
  conn: string;
  schema: string;
  table: string;
}

const PAGE = 100;

type Cell = { row: number; col: number; isNew: boolean };

/** Supabase/Navicat-like table editor: browse, filter, sort, page and edit rows. */
export function TablePanel({ api: panel, params }: IDockviewPanelProps<TableParams>) {
  const wb = useWorkbench();
  const conn = params.conn;
  const production = wb.profiles.find((p) => p.id === conn)?.production ?? false;

  const [schema, setSchema] = useState(params.schema);
  const [table, setTable] = useState(params.table);
  const [schemas, setSchemas] = useState<string[]>([]);
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [tableQuery, setTableQuery] = useState("");
  const [listOpen, setListOpen] = useState(true);

  const [cols, setCols] = useState<ColumnInfo[]>([]);
  const [rows, setRows] = useState<Value[][]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [filterText, setFilterText] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<Sort | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Pending edits.
  const [changes, setChanges] = useState<Map<number, Map<number, Value>>>(new Map());
  const [inserts, setInserts] = useState<Map<number, Value>[]>([]);
  const [deletes, setDeletes] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<(Cell & { value: string }) | null>(null);
  const [focus, setFocus] = useState<Cell | null>(null);
  const [importFile, setImportFile] = useState<{ path: string; text: string } | null>(null);

  const hasPk = cols.some((c) => c.primaryKey);
  const isView = tables.find((t) => t.name === table)?.kind !== "table" && tables.length > 0;
  const editable = hasPk && !production && !isView;
  const dirty = changes.size + inserts.length + deletes.size;

  useEffect(() => panel.setTitle(table), [panel, table]);

  const resetEdits = () => {
    setChanges(new Map()); setInserts([]); setDeletes(new Set()); setSelected(new Set()); setEditing(null);
  };

  // Schemas and tables for the side list.
  useEffect(() => {
    (async () => {
      if (!(await wb.ensureConnected())) return;
      api.listSchemas(conn).then(setSchemas).catch(() => {});
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn]);
  useEffect(() => {
    api.listTables(conn, schema).then(setTables).catch(() => setTables([]));
  }, [conn, schema]);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      if (!(await wb.ensureConnected())) throw new Error("Sem conexão.");
      const c = await api.listColumns(conn, schema, table);
      const [data] = await api.runQuery(conn, pageSql(schema, table, filter, sort, PAGE, page * PAGE));
      setCols(c);
      setRows(data?.rows ?? []);
      api.runQuery(conn, countSql(schema, table, filter))
        .then(([r]) => setTotal(Number(r?.rows[0]?.[0] ?? 0)))
        .catch(() => setTotal(null));
    } catch (e) {
      setError(String(e)); setRows([]);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn, schema, table, filter, sort, page]);

  useEffect(() => { resetEdits(); load(); }, [load]);

  function confirmDiscard() {
    return dirty === 0 || confirm(`Descartar ${dirty} alteração(ões) não salvas?`);
  }

  function openTable(name: string) {
    if (name === table || !confirmDiscard()) return;
    setTable(name); setPage(0); setSort(null); setFilter(""); setFilterText(""); setTotal(null);
  }

  // ---- edits ------------------------------------------------------------
  const valueAt = (r: number, c: number, isNew: boolean): Value => {
    if (isNew) return inserts[r]?.get(c) ?? null;
    const ch = changes.get(r);
    return ch?.has(c) ? ch.get(c)! : rows[r][c];
  };

  function commitEdit(value: Value) {
    if (!editing) return;
    const { row, col, isNew } = editing;
    setEditing(null);
    if (isNew) {
      setInserts((all) => all.map((m, i) => (i === row ? new Map(m).set(col, value) : m)));
      return;
    }
    setChanges((all) => {
      const next = new Map(all);
      const m = new Map(next.get(row) ?? []);
      if (value === rows[row][col]) m.delete(col); else m.set(col, value);
      if (m.size) next.set(row, m); else next.delete(row);
      return next;
    });
  }

  async function save() {
    setError(""); setNotice("");
    let sql: string;
    try {
      sql = saveSql(schema, table, cols, {
        updates: [...changes].filter(([r]) => !deletes.has(r)).map(([r, m]) => ({ row: rows[r], changes: m })),
        inserts,
        deletes: [...deletes].map((r) => rows[r]),
      });
    } catch (e) {
      return setError(String(e));
    }
    if (!sql) return;
    setLoading(true);
    try {
      await api.runQuery(conn, sql);
      setNotice(`${dirty} alteração(ões) salvas.`);
      resetEdits();
      await load();
    } catch (e) {
      setError(`Nada foi salvo (tudo ou nada): ${e}`);
    } finally {
      setLoading(false);
    }
  }

  function toggleSort(name: string) {
    if (!confirmDiscard()) return;
    setPage(0);
    setSort((s) => (s?.column !== name ? { column: name, desc: false } : s.desc ? null : { column: name, desc: true }));
  }

  const shownTables = useMemo(
    () => tables.filter((t) => t.name.toLowerCase().includes(tableQuery.toLowerCase())),
    [tables, tableQuery],
  );
  const pages = total === null ? null : Math.max(1, Math.ceil(total / PAGE));
  const focused = focus ? valueAt(focus.row, focus.col, focus.isNew) : undefined;
  const focusedCol = focus ? cols[focus.col] : undefined;

  const cellView = (v: Value) =>
    v === null ? <span className="te-null">NULL</span> : v.length > 200 ? v.slice(0, 200) + "…" : v;

  function renderCell(r: number, c: number, isNew: boolean) {
    const v = valueAt(r, c, isNew);
    const changed = isNew ? inserts[r]?.has(c) : changes.get(r)?.has(c);
    const isEditing = editing && editing.row === r && editing.col === c && editing.isNew === isNew;
    const isFocus = focus && focus.row === r && focus.col === c && focus.isNew === isNew;
    return (
      <td key={c}
        className={`${changed ? "te-changed" : ""} ${isFocus ? "te-focus" : ""}`}
        onClick={() => setFocus({ row: r, col: c, isNew })}
        onDoubleClick={() => editable || isNew ? setEditing({ row: r, col: c, isNew, value: v ?? "" }) : undefined}
        title={v ?? "NULL"}
      >
        {isEditing ? (
          <input autoFocus className="te-input" value={editing.value}
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            onBlur={() => commitEdit(editing.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitEdit(editing.value);
              if (e.key === "Escape") setEditing(null);
              if (e.key === "Delete" && e.shiftKey) { e.preventDefault(); commitEdit(null); }
            }} />
        ) : !isNew || inserts[r]?.has(c) ? cellView(v) : <span className="te-null">{cols[c].default ? "padrão" : "NULL"}</span>}
      </td>
    );
  }

  return (
    <div className="te">
      {listOpen && (
        <aside className="te-side">
          <select value={schema} onChange={(e) => { if (confirmDiscard()) { setSchema(e.target.value); setTableQuery(""); } }}>
            {(schemas.length ? schemas : [schema]).map((s) => <option key={s} value={s}>schema {s}</option>)}
          </select>
          <label className="search-box ai-hover">
            <AnimatedIcon name="search" size={14} />
            <input placeholder="Buscar tabelas…" value={tableQuery} onChange={(e) => setTableQuery(e.target.value)} />
          </label>
          <ul>
            {shownTables.map((t) => (
              <li key={t.name} className={t.name === table ? "active" : ""} onClick={() => openTable(t.name)}>
                <span className="te-kind">{t.kind === "table" ? "▦" : "◉"}</span>{t.name}
              </li>
            ))}
            {shownTables.length === 0 && <li className="muted">Nenhuma tabela.</li>}
          </ul>
        </aside>
      )}

      <section className="te-main">
        <div className="te-toolbar">
          <IconButton label={listOpen ? "Esconder lista de tabelas" : "Mostrar lista de tabelas"} icon="chevron"
            className={listOpen ? "te-flip" : ""} onClick={() => setListOpen(!listOpen)} />
          <label className="search-box te-filter ai-hover">
            <AnimatedIcon name="search" size={14} />
            <input placeholder={`Filtro (WHERE): ${cols.slice(0, 2).map((c) => `${c.name} = …`).join(" and ") || "id > 10"}`}
              value={filterText} onChange={(e) => setFilterText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && confirmDiscard()) { setPage(0); setFilter(filterText); } }} />
          </label>
          {sort && <span className="te-chip">ordem: {sort.column} {sort.desc ? "↓" : "↑"}</span>}
          <span className="spacer" />
          {editable && <button className="ai-hover" onClick={() => setInserts((a) => [...a, new Map()])}><AnimatedIcon name="plus" size={14} />Linha</button>}
          {editable && selected.size > 0 && (
            <button className="ai-hover" onClick={() => { setDeletes(new Set([...deletes, ...selected])); setSelected(new Set()); }}>
              <AnimatedIcon name="trash" size={14} />Excluir {selected.size}
            </button>
          )}
          {dirty > 0 && <>
            <button onClick={resetEdits}>Descartar</button>
            <button className="primary" onClick={save} disabled={loading}>Salvar {dirty}</button>
          </>}
          {editable && (
            <button className="ai-hover" title="Importar CSV" onClick={async () => {
              try { const f = await pickCsv(); if (f) setImportFile(f); } catch (e) { setError(String(e)); }
            }}><AnimatedIcon name="upload" size={14} />Importar</button>
          )}
          <ExportButton fileName={table} target={{ schema, table }}
            onDone={(m) => (m.startsWith("Falha") ? setError(m) : setNotice(m))}
            getData={async () => {
              const [r] = await api.runQuery(conn, pageSql(schema, table, filter, sort, wb.settings.editor.maxRows, 0));
              return { columns: r?.columns ?? [], rows: r?.rows ?? [] };
            }} />
          <IconButton label="Recarregar" icon="refresh" onClick={() => confirmDiscard() && load()} />
        </div>

        {!editable && cols.length > 0 && (
          <div className="te-banner">
            {production ? "Conexão de produção: somente leitura." : isView ? "View: somente leitura." : "Sem chave primária: somente leitura (não dá para identificar as linhas)."}
          </div>
        )}
        {error && <div className="te-banner te-error">{error}</div>}
        {notice && !error && <div className="te-banner te-ok">{notice}</div>}

        <div className="te-grid-wrap">
          <table className="te-grid">
            <thead>
              <tr>
                <th className="te-sel">
                  <input type="checkbox" aria-label="Selecionar todas" disabled={!editable}
                    checked={rows.length > 0 && selected.size === rows.length}
                    onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((_, i) => i)) : new Set())} />
                </th>
                {cols.map((c) => (
                  <th key={c.name} onClick={() => toggleSort(c.name)} title={`${c.dataType}${c.nullable ? "" : " not null"}${c.default ? ` default ${c.default}` : ""}\nClique para ordenar`}>
                    {c.primaryKey && <span className="te-pk">⚿</span>}
                    <b>{c.name}</b> <span className="te-type">{c.dataType}</span>
                    {sort?.column === c.name && <span className="te-sort">{sort.desc ? "↓" : "↑"}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((_, r) => (
                <tr key={r} className={deletes.has(r) ? "te-deleted" : ""}>
                  <td className="te-sel">
                    <input type="checkbox" aria-label={`Selecionar linha ${r + 1}`} disabled={!editable}
                      checked={selected.has(r)}
                      onChange={(e) => { const s = new Set(selected); if (e.target.checked) s.add(r); else s.delete(r); setSelected(s); }} />
                  </td>
                  {cols.map((_, c) => renderCell(r, c, false))}
                </tr>
              ))}
              {inserts.map((_, r) => (
                <tr key={`n${r}`} className="te-new">
                  <td className="te-sel">
                    <IconButton label="Remover linha nova" icon="x" size={12}
                      onClick={() => setInserts((a) => a.filter((_, i) => i !== r))} />
                  </td>
                  {cols.map((_, c) => renderCell(r, c, true))}
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && rows.length === 0 && inserts.length === 0 && !error && <div className="grid-msg">Nenhuma linha.</div>}
        </div>

        {focus && focusedCol && (
          <div className="te-value">
            <div className="te-value-head">
              <b>{focusedCol.name}</b> <span className="te-type">{focusedCol.dataType}</span>
              <span className="spacer" />
              <IconButton label="Copiar valor" icon="copy" size={13} onClick={() => navigator.clipboard.writeText(focused ?? "")} />
              <IconButton label="Fechar" icon="x" size={13} onClick={() => setFocus(null)} />
            </div>
            <pre>{focused === null ? "NULL" : pretty(focused ?? "", focusedCol.dataType)}</pre>
          </div>
        )}

        {importFile && (
          <ImportDialog conn={conn} schema={schema} table={table} cols={cols} file={importFile}
            onClose={() => setImportFile(null)}
            onImported={(n) => { setImportFile(null); setNotice(`${n} linha(s) importadas.`); load(); }} />
        )}

        <div className="te-status">
          <span>{loading ? "Carregando…" : `${total ?? "?"} linha(s)`}</span>
          {editable && <span className="muted">Duplo clique edita · Enter confirma · Shift+Del = NULL</span>}
          <span className="spacer" />
          <button disabled={page === 0} onClick={() => confirmDiscard() && setPage(page - 1)}>‹</button>
          <span>página {page + 1}{pages ? ` de ${pages}` : ""}</span>
          <button disabled={pages !== null && page + 1 >= pages} onClick={() => confirmDiscard() && setPage(page + 1)}>›</button>
        </div>
      </section>
    </div>
  );
}

function pretty(v: string, type: string) {
  if (/json/.test(type)) {
    try { return JSON.stringify(JSON.parse(v), null, 2); } catch { /* not JSON */ }
  }
  return v;
}
