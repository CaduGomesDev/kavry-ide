import { useEffect, useRef, useState } from "react";
import Editor, { BeforeMount, OnMount } from "@monaco-editor/react";
import { IDockviewPanelProps } from "dockview-react";
import { api, QueryResult } from "../api";
import { ResultGrid } from "../components/ResultGrid";
import { useWorkbench } from "./context";
import { invalidateCatalog, registerSqlCompletion, setCompletionConnection } from "./monacoCompletion";
import { AnimatedIcon } from "../components/AnimatedIcon";
import { HistoryDrawer, PlanView } from "../components/QueryExtras";
import { formatSql, planTree } from "./sqlTools";
import { getHistory, recordRun, setFavorite, subscribeHistory } from "./historyStore";
import { IconButton } from "../components/IconButton";

export interface QueryParams {
  sql: string;
  /** Run once as soon as the panel opens (e.g. "open table"). */
  autorun?: boolean;
  /** Max rows for this tab (default: Preferences). */
  limit?: number;
}

export function QueryPanel({ api: panel, params }: IDockviewPanelProps<QueryParams>) {
  const wb = useWorkbench();
  const { settings } = wb;
  const [results, setResults] = useState<QueryResult[]>([]);
  const [tab, setTab] = useState(0);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [split, setSplit] = useState(0.5); // editor share of the height
  const [plan, setPlan] = useState<ReturnType<typeof planTree> | null>(null);
  const [explainMenu, setExplainMenu] = useState(false);
  const [history, setHistory] = useState(false);
  const [sqlText, setSqlText] = useState(params.sql);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Keep the latest workbench in a ref for Monaco keybindings.
  const wbRef = useRef(wb);
  wbRef.current = wb;

  /** The selection, or the whole editor. */
  function currentSql() {
    const ed = editorRef.current;
    const sel = ed?.getSelection();
    const selected = sel && !sel.isEmpty() ? ed!.getModel()!.getValueInRange(sel) : "";
    return selected || ed?.getValue() || "";
  }

  async function run(sqlOverride?: string) {
    const { activeId, ensureConnected, settings } = wbRef.current;
    if (!activeId) return setError("Selecione uma conexão na barra lateral.");
    const query = sqlOverride ?? currentSql();
    if (!query.trim()) return;
    if (settings.editor.confirmUnsafeWrites) {
      const risky = unsafeWrites(query);
      const msg = `Comando sem WHERE vai afetar TODAS as linhas:\n\n${risky.join("\n")}\n\nExecutar mesmo assim?`;
      if (risky.length && !confirm(msg)) return;
    }
    if (!(await ensureConnected())) return;
    setRunning(true);
    setError("");
    setPlan(null);
    const started = Date.now();
    try {
      const res = await api.runQuery(activeId, query, limitRef.current);
      recordRun({ sql: query, conn: activeId, at: started, ms: Date.now() - started, ok: true });
      if (/\b(create|alter|drop|rename)\b/i.test(query)) invalidateCatalog(activeId);
      setResults(res);
      setTab(Math.max(0, res.length - 1));
    } catch (e) {
      recordRun({ sql: query, conn: activeId, at: started, ms: Date.now() - started, ok: false });
      setError(String(e));
    } finally {
      setRunning(false);
    }
  }

  async function cancel() {
    const { activeId } = wbRef.current;
    if (activeId) api.cancelQuery(activeId).catch((e) => setError(String(e)));
  }

  function format() {
    const ed = editorRef.current;
    if (!ed) return;
    try {
      const sel = ed.getSelection();
      const range = sel && !sel.isEmpty() ? sel : ed.getModel()!.getFullModelRange();
      const text = ed.getModel()!.getValueInRange(range);
      ed.executeEdits("format", [{ range, text: formatSql(text) }]);
      ed.pushUndoStop();
    } catch (e) {
      setError(`Não foi possível formatar: ${e}`);
    }
  }

  async function explain(analyze: boolean) {
    setExplainMenu(false);
    const { activeId, ensureConnected } = wbRef.current;
    if (!activeId) return setError("Selecione uma conexão na barra lateral.");
    const query = currentSql().trim().replace(/;\s*$/, "");
    if (!query) return;
    if (query.includes(";")) return setError("Para o plano, selecione um único comando.");
    if (analyze && !/^\s*(select|with|values|table)\b/i.test(query)
      && !confirm("EXPLAIN ANALYZE executa o comando de verdade (e pode alterar dados). Continuar?")) return;
    if (!(await ensureConnected())) return;
    setRunning(true);
    setError("");
    try {
      const [res] = await api.runQuery(activeId, `explain (format json${analyze ? ", analyze, buffers" : ""}) ${query}`);
      setPlan(planTree(res.rows[0][0] ?? "[]"));
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
    }
  }

  const limitRef = useRef<number | undefined>(params.limit);
  limitRef.current = params.limit;
  const runRef = useRef(run);
  runRef.current = run;
  const formatRef = useRef(format);
  formatRef.current = format;

  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current());
    editor.addCommand(monaco.KeyCode.F5, () => runRef.current());
    editor.addCommand(monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF, () => formatRef.current());
    if (params.autorun) {
      panel.updateParameters({ ...params, autorun: false });
      runRef.current();
    }
  };

  useEffect(() => setCompletionConnection(wb.activeId), [wb.activeId]);

  useEffect(() => {
    const d = panel.onDidActiveChange((e) => e.isActive && editorRef.current?.focus());
    return () => d.dispose();
  }, [panel]);

  function startDrag(e: React.MouseEvent) {
    e.preventDefault();
    const rect = bodyRef.current!.getBoundingClientRect();
    const move = (ev: MouseEvent) =>
      setSplit(Math.min(0.9, Math.max(0.1, (ev.clientY - rect.top) / rect.height)));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  const active = wb.profiles.find((p) => p.id === wb.activeId);
  const limit = params.limit ?? settings.editor.maxRows;
  const limits = [...new Set([100, 500, 1000, 5000, 10000, 50000, settings.editor.maxRows])].sort((a, b) => a - b);

  // Is the editor's SQL already a favorite of this connection?
  const [, bumpHistory] = useState(0);
  useEffect(() => subscribeHistory(() => bumpHistory((n) => n + 1)), []);
  const favorite = getHistory().find((e) => e.favorite && e.conn === wb.activeId && e.sql === sqlText.trim());

  function toggleFavorite() {
    const sql = sqlText.trim();
    if (!sql || !wb.activeId) return;
    if (favorite) return setFavorite(favorite, false);
    const name = prompt("Nome do favorito (opcional):") ?? undefined;
    recordRun({ sql, conn: wb.activeId, at: Date.now(), ok: true });
    const entry = getHistory().find((e) => e.conn === wb.activeId && e.sql === sql);
    if (entry) setFavorite(entry, true, name?.trim() || undefined);
  }

  const last = results[tab];
  const state = running ? "executando…"
    : error ? "erro"
    : plan ? "plano"
    : last ? (last.columns.length ? `${last.rows.length.toLocaleString("pt-BR")} linha(s) · ${last.elapsedMs} ms` : `${last.rowCount} afetada(s) · ${last.elapsedMs} ms`)
    : sqlText.trim() ? "pronto" : "vazio";

  return (
    <div className="query-panel">
      <div className="qbar">
        <div className="qbar-crumbs" title={active ? `${active.user}@${active.host}:${active.port}/${active.database}` : undefined}>
          <AnimatedIcon name="database" size={14} className="qbar-db" />
          <b>{active?.name ?? "Sem conexão"}</b>
          {active && <><span className="qbar-sep">›</span><span className="qbar-chip">{active.database}</span></>}
          <span className="qbar-sep">›</span>
          <code className={`qbar-state ${error ? "err" : ""}`}>{state}</code>
        </div>
        <span className="spacer" />
        <IconButton label="Histórico e favoritos" icon="history" className={history ? "on" : ""} onClick={() => setHistory(!history)} />
        <IconButton label={favorite ? "Remover dos favoritos" : "Salvar nos favoritos"} icon="star"
          className={favorite ? "on" : ""} disabled={!sqlText.trim() || !wb.activeId} onClick={toggleFavorite} />
        <IconButton label="Formatar SQL (Shift+Alt+F)" icon="code" onClick={format} />
        <div className="dt-export">
          <IconButton label="Plano de execução" icon="sparkles" className={explainMenu ? "on" : ""} disabled={running} onClick={() => setExplainMenu(!explainMenu)} />
          {explainMenu && (
            <div className="tb-menu dt-menu" role="menu" onMouseLeave={() => setExplainMenu(false)}>
              <button role="menuitem" onClick={() => explain(false)}>Plano estimado (não executa)</button>
              <button role="menuitem" onClick={() => explain(true)}>Plano real (EXPLAIN ANALYZE)</button>
            </div>
          )}
        </div>
        <label className="qbar-limit" title="Máximo de linhas trazidas por consulta nesta aba">
          <span>Limite</span>
          <select value={limit} onChange={(e) => panel.updateParameters({ ...params, limit: Number(e.target.value) })}>
            {limits.map((n) => <option key={n} value={n}>{n.toLocaleString("pt-BR")}</option>)}
          </select>
        </label>
        {active?.production && <span className="qbar-prod" title="Conexão de produção">PROD</span>}
        {running ? (
          <button className="qbar-run cancel ai-hover" onClick={cancel} title="Cancela a consulta no servidor">
            <AnimatedIcon name="x" size={14} />Cancelar
          </button>
        ) : (
          <button className="qbar-run ai-hover" onClick={() => run()} title="Executa a seleção ou tudo (Ctrl+Enter / F5)">
            <AnimatedIcon name="bolt" size={14} />Executar<kbd>Ctrl+↵</kbd>
          </button>
        )}
      </div>
      <div className="query-main">
      <div className="query-body" ref={bodyRef}>
        <div className="editor" style={{ flexBasis: `${split * 100}%` }}>
          <Editor
            defaultLanguage="sql"
            defaultValue={params.sql}
            onChange={(v) => { setSqlText(v ?? ""); panel.updateParameters({ ...params, sql: v ?? "", autorun: false }); }}
            beforeMount={defineThemes}
            onMount={onMount}
            theme={wb.light ? "kavry-light" : "kavry"}
            options={{
              minimap: { enabled: false },
              fontSize: settings.appearance.editorFontSize,
              fontFamily: settings.appearance.fontFamily,
              scrollBeyondLastLine: false,
              automaticLayout: true,
              fixedOverflowWidgets: true,
              quickSuggestions: { other: true, comments: false, strings: false },
              suggestOnTriggerCharacters: true,
              tabCompletion: "on",
              acceptSuggestionOnEnter: "on",
              wordBasedSuggestions: "off",
              snippetSuggestions: "none",
              suggest: { showWords: false, showIcons: true, preview: true, filterGraceful: true },
            }}
          />
        </div>
        <div className="hsplit" onMouseDown={startDrag} />
        <div className="results">
          {error && <div className="error">{error}</div>}
          {results.length > 1 && (
            <div className="tabs small">
              {results.map((_, i) => (
                <div key={i} className={`tab ${i === tab ? "active" : ""}`} onClick={() => setTab(i)}>
                  Resultado {i + 1}
                </div>
              ))}
            </div>
          )}
          {plan ? <PlanView {...plan} /> : results[tab] && <ResultGrid result={results[tab]} />}
        </div>
      </div>
      {history && (
        <HistoryDrawer conn={wb.activeId} onClose={() => setHistory(false)}
          onPick={(sql) => { editorRef.current?.setValue(sql); editorRef.current?.focus(); }}
          onRun={(sql) => { editorRef.current?.setValue(sql); run(sql); }} />
      )}
      </div>
    </div>
  );
}

const defineThemes: BeforeMount = (monaco) => {
  registerSqlCompletion(monaco);
  monaco.editor.defineTheme("kavry", {
    base: "vs-dark",
    inherit: true,
    rules: [{ token: "keyword", foreground: "FB7185", fontStyle: "bold" }],
    colors: {
      "editor.background": "#00000000",
      "editor.foreground": "#F4F4F5",
      "editor.lineHighlightBackground": "#9F123912",
      "editorCursor.foreground": "#9F1239",
      "editor.selectionBackground": "#9F123944",
      "editorLineNumber.foreground": "#52525B",
    },
  });
  monaco.editor.defineTheme("kavry-light", {
    base: "vs",
    inherit: true,
    rules: [{ token: "keyword", foreground: "9F1239", fontStyle: "bold" }],
    colors: {
      "editor.background": "#00000000",
      "editor.foreground": "#18181B",
      "editor.lineHighlightBackground": "#9F123914",
      "editorCursor.foreground": "#9F1239",
      "editor.selectionBackground": "#9F123933",
      "editorLineNumber.foreground": "#A1A1AA",
    },
  });
};

/** UPDATE/DELETE statements with no WHERE clause. */
function unsafeWrites(sql: string): string[] {
  return sql
    .replace(/--.*$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => /^(update|delete)\b/i.test(s) && !/\bwhere\b/i.test(s))
    .map((s) => (s.length > 120 ? s.slice(0, 120) + "…" : s));
}
