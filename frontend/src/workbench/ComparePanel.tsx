import { appDialog } from "../components/AppDialog";
import { useEffect, useMemo, useState } from "react";
import { IDockviewPanelProps } from "dockview-react";
import { api } from "../api";
import { useWorkbench } from "./context";
import { Select } from "../components/Select";
import { DataDiff, dataDiff, dataSyncSql, DiffItem, migrationScript, Side, SideObject, structureDiff } from "./compare";
import { fromServer } from "./designerSql";
import type { Col } from "./tableSql";

export interface CompareParams { conn: string; schema: string }

interface End { conn: string; schema: string }

const ROW_LIMIT = 50_000;
const STATUS: Record<string, string> = { add: "criar", drop: "excluir", change: "alterar", same: "igual" };
const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;

async function loadSide(e: End): Promise<Side> {
  const list = await api.listTables(e.conn, e.schema);
  const tables = new Map<string, Side["tables"] extends Map<string, infer V> ? V : never>();
  const objects: SideObject[] = [];
  for (const t of list) {
    if (t.kind === "table") {
      const [d, ddl] = await Promise.all([api.tableDesign(e.conn, e.schema, t.name), api.objectDdl(e.conn, e.schema, t.name, "table")]);
      tables.set(t.name, { design: fromServer(d), ddl });
    } else if (t.kind === "view" || t.kind === "matview") {
      objects.push({ kind: t.kind, name: t.name, ddl: await api.objectDdl(e.conn, e.schema, t.name, t.kind) });
    }
  }
  for (const o of await api.listObjects(e.conn, e.schema)) {
    if (o.kind === "aggregate") continue;
    objects.push({ kind: o.kind, name: o.name, ddl: await api.objectDdl(e.conn, e.schema, o.name, o.kind) });
  }
  return { schema: e.schema, tables, objects };
}

/** Compares structure and data of two schemas and syncs the target. */
export function ComparePanel({ api: panel, params }: IDockviewPanelProps<CompareParams>) {
  const wb = useWorkbench();
  const [source, setSource] = useState<End>({ conn: params.conn, schema: params.schema });
  const [target, setTarget] = useState<End>({ conn: params.conn, schema: params.schema });
  const [schemas, setSchemas] = useState<Record<string, string[]>>({});
  const [mode, setMode] = useState<"structure" | "data">("structure");
  const [items, setItems] = useState<DiffItem[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<DiffItem | null>(null);
  const [data, setData] = useState<{ table: string; cols: Col[]; diff?: DataDiff; error?: string }[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showSame, setShowSame] = useState(false);

  useEffect(() => panel.setTitle("Comparar"), [panel]);
  const targetProfile = wb.profiles.find((p) => p.id === target.conn);

  async function schemasOf(conn: string) {
    if (schemas[conn]) return;
    try {
      const l = await api.listSchemas(conn);
      setSchemas((s) => ({ ...s, [conn]: l }));
    } catch (e) { setError(`${wb.profiles.find((p) => p.id === conn)?.name}: ${e}`); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { schemasOf(source.conn); schemasOf(target.conn); }, [source.conn, target.conn]);

  const same = source.conn === target.conn && source.schema === target.schema;

  async function compare() {
    setError(""); setNotice(""); setItems(null); setData(null); setFocus(null);
    if (same) return setError("Origem e destino são o mesmo schema.");
    try {
      if (mode === "structure") {
        setBusy("Lendo as estruturas…");
        const [s, t] = await Promise.all([loadSide(source), loadSide(target)]);
        const diff = structureDiff(s, t);
        setItems(diff);
        setChosen(new Set(diff.filter((i) => i.status !== "same" && i.status !== "drop").map((i) => `${i.kind}:${i.name}`)));
      } else {
        setBusy("Comparando os dados…");
        const [st, tt] = await Promise.all([api.listTables(source.conn, source.schema), api.listTables(target.conn, target.schema)]);
        const common = st.filter((t) => t.kind === "table" && tt.some((x) => x.name === t.name && x.kind === "table")).map((t) => t.name);
        const out: NonNullable<typeof data> = [];
        for (const table of common) {
          setBusy(`Comparando ${table}…`);
          const tc = await api.listColumns(target.conn, target.schema, table);
          const sc = await api.listColumns(source.conn, source.schema, table);
          const cols: Col[] = tc.filter((c) => sc.some((x) => x.name === c.name)).map((c) => ({ name: c.name, dataType: c.dataType, primaryKey: c.primaryKey }));
          if (!cols.some((c) => c.primaryKey)) { out.push({ table, cols, error: "sem chave primária" }); continue; }
          const sel = (schema: string) => `select ${cols.map((c) => `${quote(c.name)}::text`).join(", ")} from ${quote(schema)}.${quote(table)} order by ${cols.filter((c) => c.primaryKey).map((c) => quote(c.name)).join(", ")} limit ${ROW_LIMIT + 1}`;
          const [[a], [b]] = await Promise.all([api.runQuery(source.conn, sel(source.schema)), api.runQuery(target.conn, sel(target.schema))]);
          if (a.rows.length > ROW_LIMIT || b.rows.length > ROW_LIMIT) { out.push({ table, cols, error: `mais de ${ROW_LIMIT.toLocaleString("pt-BR")} linhas` }); continue; }
          out.push({ table, cols, diff: dataDiff(cols, a.rows, b.rows) });
        }
        setData(out);
        setChosen(new Set(out.filter((d) => d.diff && d.diff.inserts + d.diff.updates + d.diff.deletes > 0).map((d) => d.table)));
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  const script = useMemo(() => {
    if (mode === "structure" && items) return migrationScript(items, chosen);
    if (mode === "data" && data) {
      return data.filter((d) => d.diff && chosen.has(d.table))
        .map((d) => `-- dados de ${d.table}\n${dataSyncSql(target.schema, d.table, d.cols, d.diff!)}`).join("\n\n");
    }
    return "";
  }, [mode, items, data, chosen, target.schema]);

  async function apply() {
    if (!script.trim()) return;
    if (!(await appDialog.confirm(`Executar o script em ${targetProfile?.name} · ${target.schema}? Tudo numa transação: se algo falhar, nada muda.`))) return;
    setBusy("Aplicando…"); setError("");
    try {
      await api.runQuery(target.conn, script);
      setNotice("Destino sincronizado. Comparando de novo…");
      await compare();
    } catch (e) {
      setError(`Nada foi alterado: ${e}`);
    } finally {
      setBusy("");
    }
  }

  function openScript() {
    window.dispatchEvent(new CustomEvent("kavry:open-sql", { detail: { conn: target.conn, sql: script, title: "Sincronizar" } }));
  }

  const toggle = (k: string, on: boolean) => { const n = new Set(chosen); if (on) n.add(k); else n.delete(k); setChosen(n); };
  const EndPicker = ({ label, value, onChange }: { label: string; value: End; onChange: (e: End) => void }) => (
    <fieldset className="cmp-end">
      <legend>{label}</legend>
      <Select value={value.conn} aria-label={`Conexão (${label})`} onChange={(conn) => { schemasOf(conn); onChange({ conn, schema: "public" }); }}
        options={wb.profiles.map((p) => ({ value: p.id, label: `${p.name}${p.production ? " (produção)" : ""}` }))} />
      <Select value={value.schema} aria-label={`Schema (${label})`} onChange={(schema) => onChange({ ...value, schema })}
        options={(schemas[value.conn] ?? [value.schema]).map((s) => ({ value: s, label: s }))} />
    </fieldset>
  );

  const visible = items?.filter((i) => showSame || i.status !== "same") ?? [];
  const counts = items ? ["add", "change", "drop", "same"].map((s) => `${items.filter((i) => i.status === s).length} ${STATUS[s]}`).join(" · ") : "";

  return (
    <div className="te cmp">
      <section className="te-main">
        <div className="cmp-head">
          <EndPicker label="Origem (modelo)" value={source} onChange={(e) => { setSource(e); setItems(null); setData(null); }} />
          <span className="cmp-arrow">→</span>
          <EndPicker label="Destino (vai mudar)" value={target} onChange={(e) => { setTarget(e); setItems(null); setData(null); }} />
          <div className="seg">
            <button className={mode === "structure" ? "active" : ""} onClick={() => { setMode("structure"); setItems(null); setData(null); }}>Estrutura</button>
            <button className={mode === "data" ? "active" : ""} onClick={() => { setMode("data"); setItems(null); setData(null); }}>Dados</button>
          </div>
          <button className="primary" disabled={!!busy || same} onClick={compare}>{busy ? busy : "Comparar"}</button>
        </div>
        {error && <div className="te-banner te-error">{error}</div>}
        {notice && !error && <div className="te-banner te-ok">{notice}</div>}
        {targetProfile?.production && <div className="te-banner">O destino é uma conexão de produção: dá para comparar e gerar o script, mas não executar aqui.</div>}

        <div className="cmp-body">
          <div className="cmp-list">
            {mode === "structure" && items && (
              <>
                <div className="cmp-summary">
                  <span>{counts}</span><span className="spacer" />
                  <label className="cd-check"><input type="checkbox" checked={showSame} onChange={(e) => setShowSame(e.target.checked)} />Mostrar iguais</label>
                </div>
                <table className="te-grid">
                  <tbody>
                    {visible.map((i) => {
                      const k = `${i.kind}:${i.name}`;
                      return (
                        <tr key={k} className={`cmp-${i.status} ${focus === i ? "cmp-focus" : ""}`} onClick={() => setFocus(i)}>
                          <td className="te-sel">{i.status !== "same" && <input type="checkbox" checked={chosen.has(k)} onChange={(e) => toggle(k, e.target.checked)} onClick={(e) => e.stopPropagation()} />}</td>
                          <td><span className="cmp-badge">{STATUS[i.status]}</span></td>
                          <td className="muted">{i.kind}</td>
                          <td>{i.name}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {visible.length === 0 && <div className="grid-msg">Estruturas iguais. ✔</div>}
              </>
            )}
            {mode === "data" && data && (
              <table className="te-grid">
                <thead><tr><th /><th>Tabela</th><th>Inserir</th><th>Atualizar</th><th>Excluir</th></tr></thead>
                <tbody>
                  {data.map((d) => (
                    <tr key={d.table}>
                      <td className="te-sel">{d.diff && d.diff.inserts + d.diff.updates + d.diff.deletes > 0 && <input type="checkbox" checked={chosen.has(d.table)} onChange={(e) => toggle(d.table, e.target.checked)} />}</td>
                      <td>{d.table}</td>
                      {d.error ? <td colSpan={3} className="muted">{d.error}</td> : <>
                        <td>{d.diff!.inserts}</td><td>{d.diff!.updates}</td><td>{d.diff!.deletes}</td>
                      </>}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!items && !data && !busy && <div className="grid-msg">Escolha a origem e o destino e clique em Comparar. O destino é o que muda para ficar igual à origem.</div>}
          </div>
          <div className="cmp-sql">
            <div className="cmp-sql-head">
              <b>{focus ? `${STATUS[focus.status]} ${focus.kind} ${focus.name}` : "Script da sincronização"}</b>
              <span className="spacer" />
              {focus && <button onClick={() => setFocus(null)}>Ver script todo</button>}
              <button disabled={!script.trim()} onClick={openScript}>Abrir no editor</button>
              <button className="primary" disabled={!script.trim() || !!busy || targetProfile?.production} onClick={apply}>Executar no destino</button>
            </div>
            <pre>{focus ? focus.sql.join("\n") || "-- igual" : script || "-- nada selecionado"}</pre>
          </div>
        </div>
      </section>
    </div>
  );
}
