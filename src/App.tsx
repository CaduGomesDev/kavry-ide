import { useCallback, useEffect, useRef, useState } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import { api, Profile, QueryResult, quoteIdent } from "./api";
import { Sidebar } from "./components/Sidebar";
import { ConnectionDialog } from "./components/ConnectionDialog";
import { ResultGrid } from "./components/ResultGrid";
import { AgentPanel } from "./components/AgentPanel";
import "./App.css";

export default function App() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [connected, setConnected] = useState<Record<string, boolean>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ profile?: Profile } | null>(null);
  const [sql, setSql] = useState("select now();");
  const [results, setResults] = useState<QueryResult[]>([]);
  const [resultTab, setResultTab] = useState(0);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [running, setRunning] = useState(false);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);

  const reload = () => api.listProfiles().then(setProfiles).catch((e) => setError(String(e)));
  useEffect(() => { reload(); }, []);

  const active = profiles.find((p) => p.id === activeId);

  async function connect(id: string): Promise<boolean> {
    setActiveId(id);
    setStatus("Conectando…");
    try {
      const version = await api.connect(id);
      setConnected((c) => ({ ...c, [id]: true }));
      setStatus(version.split(",")[0]);
      setError("");
      return true;
    } catch (e) {
      setError(`Falha ao conectar: ${e}`);
      setStatus("");
      return false;
    }
  }

  async function disconnect(id: string) {
    await api.disconnect(id);
    setConnected((c) => ({ ...c, [id]: false }));
  }

  const run = useCallback(async (text?: string) => {
    if (!activeId) return setError("Selecione uma conexão.");
    if (!connected[activeId] && !(await connect(activeId))) return;
    // Run the selection if there is one, otherwise the whole editor.
    const ed = editorRef.current;
    const sel = ed?.getSelection();
    const selected = sel && !sel.isEmpty() ? ed!.getModel()!.getValueInRange(sel) : "";
    const query = text ?? (selected || ed?.getValue() || sql);
    setRunning(true);
    setError("");
    try {
      const res = await api.runQuery(activeId, query);
      setResults(res);
      setResultTab(Math.max(0, res.length - 1));
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, connected, sql]);

  const runRef = useRef(run);
  runRef.current = run;

  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current());
    editor.addCommand(monaco.KeyCode.F5, () => runRef.current());
  };

  function openTable(id: string, schema: string, table: string) {
    setActiveId(id);
    const q = `select * from ${quoteIdent(schema)}.${quoteIdent(table)} limit 500;`;
    setSql(q);
    editorRef.current?.setValue(q);
    setTimeout(() => runRef.current(q));
  }

  async function remove(p: Profile) {
    if (!confirm(`Excluir a conexão "${p.name}"?`)) return;
    await disconnect(p.id);
    await api.deleteProfile(p.id);
    if (activeId === p.id) setActiveId(null);
    reload();
  }

  return (
    <div className="app">
      <Sidebar
        profiles={profiles}
        connected={connected}
        activeId={activeId}
        onSelect={setActiveId}
        onConnect={connect}
        onDisconnect={disconnect}
        onNew={() => setDialog({})}
        onEdit={(p) => setDialog({ profile: p })}
        onDelete={remove}
        onOpenTable={openTable}
      />

      <main className="main">
        <div className="toolbar">
          <button className="primary" onClick={() => run()} disabled={running || !activeId}>
            {running ? "Executando…" : "▶ Executar"}
          </button>
          <span className="muted">Ctrl+Enter / F5 · executa a seleção ou tudo</span>
          <span className="spacer" />
          {active && (
            <span className={`conn-pill ${active.production ? "prod" : ""}`}>
              {active.name}{active.production ? " · PRODUÇÃO" : ""}
            </span>
          )}
        </div>

        <div className="editor">
          <Editor
            defaultLanguage="sql"
            value={sql}
            onChange={(v) => setSql(v ?? "")}
            onMount={onMount}
            theme="vs-dark"
            options={{ minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false }}
          />
        </div>

        <div className="results">
          {error && <div className="error">{error}</div>}
          {results.length > 1 && (
            <div className="tabs small">
              {results.map((_, i) => (
                <div key={i} className={`tab ${i === resultTab ? "active" : ""}`} onClick={() => setResultTab(i)}>
                  Resultado {i + 1}
                </div>
              ))}
            </div>
          )}
          {results[resultTab] && <ResultGrid result={results[resultTab]} />}
        </div>

        <AgentPanel />

        <footer className="statusbar">{status || "Kavry"}</footer>
      </main>

      {dialog && (
        <ConnectionDialog
          initial={dialog.profile}
          onClose={() => setDialog(null)}
          onSaved={(p) => { setDialog(null); reload(); setActiveId(p.id); }}
        />
      )}
    </div>
  );
}
