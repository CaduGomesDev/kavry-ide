import { useEffect, useRef, useState } from "react";
import Editor, { BeforeMount, OnMount } from "@monaco-editor/react";
import { IDockviewPanelProps } from "dockview-react";
import { api, QueryResult } from "../api";
import { ResultGrid } from "../components/ResultGrid";
import { useWorkbench } from "./context";
import { AnimatedIcon } from "../components/AnimatedIcon";

export interface QueryParams {
  sql: string;
  /** Run once as soon as the panel opens (e.g. "open table"). */
  autorun?: boolean;
}

export function QueryPanel({ api: panel, params }: IDockviewPanelProps<QueryParams>) {
  const wb = useWorkbench();
  const { settings } = wb;
  const [results, setResults] = useState<QueryResult[]>([]);
  const [tab, setTab] = useState(0);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [split, setSplit] = useState(0.5); // editor share of the height
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Keep the latest workbench in a ref for Monaco keybindings.
  const wbRef = useRef(wb);
  wbRef.current = wb;

  async function run() {
    const { activeId, ensureConnected, settings } = wbRef.current;
    if (!activeId) return setError("Selecione uma conexão na barra lateral.");
    const ed = editorRef.current;
    const sel = ed?.getSelection();
    const selected = sel && !sel.isEmpty() ? ed!.getModel()!.getValueInRange(sel) : "";
    const query = selected || ed?.getValue() || "";
    if (!query.trim()) return;
    if (settings.editor.confirmUnsafeWrites) {
      const risky = unsafeWrites(query);
      const msg = `Comando sem WHERE vai afetar TODAS as linhas:\n\n${risky.join("\n")}\n\nExecutar mesmo assim?`;
      if (risky.length && !confirm(msg)) return;
    }
    if (!(await ensureConnected())) return;
    setRunning(true);
    setError("");
    try {
      const res = await api.runQuery(activeId, query);
      setResults(res);
      setTab(Math.max(0, res.length - 1));
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
    }
  }
  const runRef = useRef(run);
  runRef.current = run;

  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current());
    editor.addCommand(monaco.KeyCode.F5, () => runRef.current());
    if (params.autorun) {
      panel.updateParameters({ ...params, autorun: false });
      runRef.current();
    }
  };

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

  return (
    <div className="query-panel">
      <div className="toolbar">
        <button className="primary ai-hover" onClick={() => run()} disabled={running}>
          {running ? "Executando…" : <><AnimatedIcon name="play" size={12} />Executar</>}
        </button>
        <span className="muted">Ctrl+Enter / F5 · executa a seleção ou tudo</span>
        <span className="spacer" />
        {active ? (
          <span className={`conn-pill ${active.production ? "prod" : ""}`}>
            {active.name}{active.production ? " · PRODUÇÃO" : ""}
          </span>
        ) : <span className="muted">sem conexão</span>}
      </div>
      <div className="query-body" ref={bodyRef}>
        <div className="editor" style={{ flexBasis: `${split * 100}%` }}>
          <Editor
            defaultLanguage="sql"
            defaultValue={params.sql}
            onChange={(v) => panel.updateParameters({ ...params, sql: v ?? "", autorun: false })}
            beforeMount={defineThemes}
            onMount={onMount}
            theme={wb.light ? "kavry-light" : "kavry"}
            options={{
              minimap: { enabled: false },
              fontSize: settings.appearance.editorFontSize,
              fontFamily: settings.appearance.fontFamily,
              scrollBeyondLastLine: false,
              automaticLayout: true,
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
          {results[tab] && <ResultGrid result={results[tab]} />}
        </div>
      </div>
    </div>
  );
}

const defineThemes: BeforeMount = (monaco) => {
  monaco.editor.defineTheme("kavry", {
    base: "vs-dark",
    inherit: true,
    rules: [{ token: "keyword", foreground: "F26B1D", fontStyle: "bold" }],
    colors: {
      "editor.background": "#17110C",
      "editor.foreground": "#FFF7F0",
      "editor.lineHighlightBackground": "#231A13",
      "editorCursor.foreground": "#F26B1D",
      "editor.selectionBackground": "#F26B1D44",
      "editorLineNumber.foreground": "#5E4E42",
    },
  });
  monaco.editor.defineTheme("kavry-light", {
    base: "vs",
    inherit: true,
    rules: [{ token: "keyword", foreground: "D2560F", fontStyle: "bold" }],
    colors: {
      "editor.background": "#FFF7F0",
      "editor.foreground": "#17110C",
      "editor.lineHighlightBackground": "#F8EADD",
      "editorCursor.foreground": "#F26B1D",
      "editor.selectionBackground": "#F26B1D33",
      "editorLineNumber.foreground": "#B8A595",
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
