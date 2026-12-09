import { useEffect, useMemo, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import { IconButton } from "./IconButton";
import { AnimatedIcon } from "./AnimatedIcon";
import { Select } from "./Select";
import { autoMap, detectSeparator, exportData, ExportFormat, FORMATS, importSql, parseCsv } from "../workbench/dataFormats";
import type { Col, Value } from "../workbench/tableSql";

interface ExportProps {
  /** Called when a format is chosen; returns the data to export (may query the database). */
  getData: () => Promise<{ columns: string[]; rows: Value[][] }>;
  fileName: string;
  iconOnly?: boolean;
  target?: { schema: string; table: string };
  onDone?: (msg: string) => void;
}

/** "Exportar" button with a menu of formats; asks where to save. */
export function ExportButton({ getData, fileName, target, onDone, iconOnly = false }: ExportProps) {
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  async function run(format: ExportFormat) {
    setMenu(false);
    const f = FORMATS.find((x) => x.id === format)!;
    const path = await save({ defaultPath: `${fileName}.${f.ext}`, filters: [{ name: f.label, extensions: [f.ext] }] });
    if (!path) return;
    setBusy(true);
    try {
      const { columns, rows } = await getData();
      await api.writeTextFile(path, exportData(format, columns, rows, target));
      onDone?.(`${rows.length} linha(s) exportadas para ${path}`);
    } catch (e) {
      onDone?.(`Falha ao exportar: ${e}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dt-export" ref={ref}>
      {iconOnly ? (
        <IconButton label={busy ? "Exportando…" : "Exportar"} icon="download" size={16}
          disabled={busy} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} />
      ) : (
        <button className="ai-hover" disabled={busy} onClick={() => setMenu(!menu)} data-tooltip="Exportar">
          <AnimatedIcon name="download" size={14} />{busy ? "Exportando…" : "Exportar"}
        </button>
      )}
      {menu && (
        <div className="tb-menu dt-menu" role="menu">
          {FORMATS.map((f) => (
            <button key={f.id} role="menuitem" onClick={() => run(f.id)}>{f.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Picks a CSV file and returns its text (or null if cancelled). */
export async function pickCsv(): Promise<{ path: string; text: string } | null> {
  const path = await open({ multiple: false, filters: [{ name: "CSV", extensions: ["csv", "txt", "tsv"] }] });
  if (!path || Array.isArray(path)) return null;
  return { path, text: await api.readTextFile(path) };
}

interface ImportProps {
  conn: string;
  schema: string;
  table: string;
  cols: Col[];
  file: { path: string; text: string };
  onClose: () => void;
  onImported: (n: number) => void;
}

/** Maps CSV columns to table columns, previews and inserts (all or nothing). */
export function ImportDialog({ conn, schema, table, cols, file, onClose, onImported }: ImportProps) {
  const [sep, setSep] = useState(() => detectSeparator(file.text));
  const [hasHeader, setHasHeader] = useState(true);
  const parsed = useMemo(() => parseCsv(file.text, sep), [file.text, sep]);
  const width = Math.max(0, ...parsed.slice(0, 50).map((r) => r.length));
  const header = hasHeader ? parsed[0] ?? [] : Array.from({ length: width }, (_, i) => `coluna ${i + 1}`);
  const data = hasHeader ? parsed.slice(1) : parsed;
  const [mapping, setMapping] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const m = autoMap(header.map((h) => h ?? ""), cols);
    // Without a header, map by position.
    setMapping(hasHeader ? m : header.map((_, i) => (i < cols.length ? i : -1)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sep, hasHeader, cols]);

  async function run() {
    setError("");
    let sql: string;
    try { sql = importSql(schema, table, cols, data, mapping); } catch (e) { return setError(String(e)); }
    setBusy(true);
    try {
      await api.runQuery(conn, sql);
      onImported(data.length);
    } catch (e) {
      setError(`Nada foi importado (tudo ou nada): ${e}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal dt-import" role="dialog" aria-label="Importar CSV" onClick={(e) => e.stopPropagation()}>
        <h2>Importar para {schema}.{table}</h2>
        <small className="muted">{file.path} · {data.length} linha(s)</small>
        <div className="dt-opts">
          <div className="dt-sep">Separador:
            <Select value={sep} onChange={setSep} aria-label="Separador" options={[
              { value: ",", label: "vírgula (,)" },
              { value: ";", label: "ponto e vírgula (;)" },
              { value: "\t", label: "tab" },
              { value: "|", label: "barra (|)" },
            ]} />
          </div>
          <label className="cd-check"><input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} />Primeira linha é o cabeçalho</label>
        </div>
        <div className="dt-preview">
          <table className="te-grid">
            <thead>
              <tr>{header.map((h, i) => (
                <th key={i}>
                  <div className="muted">{h}</div>
                  <Select value={mapping[i] ?? -1} aria-label={`Coluna de destino de ${h}`}
                    onChange={(v) => setMapping(mapping.map((m, j) => (j === i ? v : m)))}
                    options={[{ value: -1, label: "— ignorar —" }, ...cols.map((c, j) => ({ value: j, label: `${c.name} (${c.dataType})` }))]} />
                </th>
              ))}</tr>
            </thead>
            <tbody>
              {data.slice(0, 8).map((r, i) => (
                <tr key={i}>{header.map((_, j) => <td key={j}>{r[j] ?? <span className="te-null">NULL</span>}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">Colunas não ligadas recebem o valor padrão. Campos vazios viram NULL.</p>
        {error && <div className="cd-result fail">{error}</div>}
        <div className="actions">
          <button onClick={onClose}>Cancelar</button>
          <button className="primary" disabled={busy || data.length === 0} onClick={run}>{busy ? "Importando…" : `Importar ${data.length} linha(s)`}</button>
        </div>
      </div>
    </div>
  );
}
