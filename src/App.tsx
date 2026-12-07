import { useEffect, useMemo, useRef, useState } from "react";
import {
  DockviewApi,
  DockviewReact,
  DockviewReadyEvent,
  DockviewTheme,
  IDockviewPanelProps,
  IWatermarkPanelProps,
} from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { listen } from "@tauri-apps/api/event";
import { api, McpInfo, McpUiRequest, Profile, quoteIdent, Settings } from "./api";
import { AgentConfirm, AgentConfirmRequest } from "./components/AgentConfirm";
import { Sidebar } from "./components/Sidebar";
import { ConnectionDialog } from "./components/ConnectionDialog";
import { AccountButton } from "./components/AccountButton";
import { SettingsModal } from "./components/SettingsModal";
import { AnimatedIcon } from "./components/AnimatedIcon";
import { IconButton } from "./components/IconButton";
import { useResolvedTheme } from "./theme";
import { onOpenTerminal } from "./terminalBus";
import { Workbench, WorkbenchContext } from "./workbench/context";
import { QueryPanel, QueryParams } from "./workbench/QueryPanel";
import { TerminalPanel, TerminalParams } from "./workbench/TerminalPanel";
import { disposeTerminal } from "./workbench/terminalStore";
import "./App.css";

const LAYOUT_KEY = "kavry.layout.v1";

const components: Record<string, React.FunctionComponent<IDockviewPanelProps<any>>> = {
  query: QueryPanel,
  terminal: TerminalPanel,
};

// Used only before settings load, so hooks run in a stable order.
const DEFAULT_LOOK = { appearance: { theme: "umbra" } } as Settings;

const kavryDark: DockviewTheme = { name: "kavry", className: "dockview-theme-kavry", colorScheme: "dark" };
const kavryLight: DockviewTheme = { name: "kavry-light", className: "dockview-theme-kavry light", colorScheme: "light" };

let seq = 1;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${seq++}`;

export default function App() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [connected, setConnected] = useState<Record<string, boolean>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ profile?: Profile } | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => Number(localStorage.getItem("kavry.sidebar")) || 280);
  const dock = useRef<DockviewApi | null>(null);
  const [mcp, setMcp] = useState<McpInfo | null>(null);
  const [agentConfirm, setAgentConfirm] = useState<{ reqId: string; request: AgentConfirmRequest } | null>(null);

  const reload = () => api.listProfiles().then(setProfiles).catch((e) => setError(String(e)));
  useEffect(() => {
    reload();
    api.getSettings().then(setSettings).catch((e) => setError(String(e)));
  }, []);

  const theme = useResolvedTheme(settings ?? DEFAULT_LOOK);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme.palette;
    root.dataset.light = String(theme.light);
  }, [theme.palette, theme.light]);

  const motion = settings?.appearance.motion ?? "on";
  useEffect(() => { document.documentElement.dataset.motion = motion; }, [motion]);

  // Interface zoom (WebView2 / WebKit support CSS zoom).
  const zoom = settings?.appearance.zoom ?? 100;
  useEffect(() => {
    (document.documentElement.style as CSSStyleDeclaration & { zoom: string }).zoom = `${zoom}%`;
  }, [zoom]);

  // Ctrl+, opens Preferences.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ",") { e.preventDefault(); setShowSettings((v) => !v); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function connect(id: string): Promise<boolean> {
    setActiveId(id);
    // Profiles that don't save the password ask for it on each connect.
    const profile = profiles.find((p) => p.id === id);
    let password: string | undefined;
    if (profile && profile.savePassword === false) {
      const typed = window.prompt(`Senha para ${profile.user}@${profile.host}:`);
      if (typed === null) return false;
      password = typed;
    }
    setStatus("Conectando…");
    try {
      const version = await api.connect(id, password);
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

  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const workbench: Workbench | null = useMemo(
    () =>
      settings && {
        profiles,
        activeId,
        connected,
        settings,
        light: theme.light,
        ensureConnected: async () => {
          const id = activeRef.current;
          if (!id) return false;
          return connectedRef.current[id] || connect(id);
        },
      },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profiles, activeId, connected, settings, theme.light],
  );

  // ---- panels ----------------------------------------------------------
  function openQuery(sql = "", autorun = false, title?: string) {
    const d = dock.current;
    if (!d) return;
    const n = d.panels.filter((p) => p.id.startsWith("query")).length + 1;
    d.addPanel<QueryParams>({
      id: newId("query"),
      component: "query",
      title: title ?? `Consulta ${n}`,
      params: { sql, autorun },
    });
  }

  function openTerminal(title: string, program: string, args: string[] = []) {
    const d = dock.current;
    if (!d) return;
    // New terminals go below the editors, like VS Code's panel area.
    const existing = d.panels.find((p) => p.id.startsWith("term"));
    const ref = d.activePanel;
    d.addPanel<TerminalParams>({
      id: newId("term"),
      component: "terminal",
      title,
      params: { program, args },
      renderer: "always",
      position: existing
        ? { referenceGroup: existing.group }
        : ref ? { referencePanel: ref, direction: "below" } : undefined,
    });
  }

  useEffect(() => onOpenTerminal((t) => openTerminal(t.title, t.program, t.args ?? [])), []);

  // ---- MCP: agents driving the IDE --------------------------------------
  useEffect(() => { api.mcpInfo().then(setMcp).catch(() => {}); }, []);
  useEffect(() => { api.mcpSetActive(activeId).catch(() => {}); }, [activeId]);

  const mcpHandler = useRef<(r: McpUiRequest) => void>(() => {});
  mcpHandler.current = (r: McpUiRequest) => {
    const a = r.args;
    try {
      switch (r.action) {
        case "openQuery": {
          if (typeof a.connectionId === "string") setActiveId(a.connectionId);
          openQuery(String(a.sql ?? ""), a.run === true, typeof a.title === "string" ? a.title : undefined);
          return void api.mcpReply(r.reqId, { ok: true });
        }
        case "setActive":
          setActiveId(String(a.connectionId));
          return void api.mcpReply(r.reqId, { ok: true });
        case "getEditor": {
          const d = dock.current;
          const panel = d?.activePanel?.id.startsWith("query")
            ? d.activePanel
            : [...(d?.panels ?? [])].reverse().find((p) => p.id.startsWith("query"));
          const params = (panel?.params ?? {}) as { sql?: string };
          const active = profiles.find((p) => p.id === activeId);
          return void api.mcpReply(r.reqId, {
            tab: panel?.title ?? null,
            sql: params.sql ?? "",
            connection: active ? { id: active.id, name: active.name, production: active.production } : null,
          });
        }
        case "confirm":
          setAgentConfirm({ reqId: r.reqId, request: a as unknown as AgentConfirmRequest });
          return;
      }
      api.mcpReply(r.reqId, undefined, `Ação desconhecida: ${r.action}`);
    } catch (e) {
      api.mcpReply(r.reqId, undefined, String(e));
    }
  };
  useEffect(() => {
    const un = listen<McpUiRequest>("mcp://ui-request", (e) => mcpHandler.current(e.payload));
    return () => { un.then((f) => f()); };
  }, []);

  function onReady(e: DockviewReadyEvent) {
    dock.current = e.api;
    const saved = localStorage.getItem(LAYOUT_KEY);
    if (saved) {
      try {
        e.api.fromJSON(JSON.parse(saved));
        // Terminal processes don't survive a restart: drop their panels.
        e.api.panels.filter((p) => p.id.startsWith("term")).forEach((p) => p.api.close());
      } catch {
        e.api.clear();
      }
    }
    if (e.api.totalPanels === 0) openQuery("select now();");

    e.api.onDidLayoutChange(() => localStorage.setItem(LAYOUT_KEY, JSON.stringify(e.api.toJSON())));
    e.api.onDidRemovePanel((p) => disposeTerminal(p.id));
  }

  function openTable(id: string, schema: string, table: string) {
    setActiveId(id);
    openQuery(`select * from ${quoteIdent(schema)}.${quoteIdent(table)} limit 500;`, true, table);
  }

  async function remove(p: Profile) {
    if (!confirm(`Excluir a conexão "${p.name}"?`)) return;
    await disconnect(p.id);
    await api.deleteProfile(p.id);
    if (activeId === p.id) setActiveId(null);
    reload();
  }

  function resizeSidebar(e: React.MouseEvent) {
    e.preventDefault();
    const move = (ev: MouseEvent) => setSidebarWidth(Math.min(600, Math.max(180, ev.clientX)));
    const up = (ev: MouseEvent) => {
      localStorage.setItem("kavry.sidebar", String(Math.min(600, Math.max(180, ev.clientX))));
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  if (!settings || !workbench) return <AppSkeleton />;
  const { agents } = settings;

  return (
    <WorkbenchContext.Provider value={workbench}>
      <div className="app" style={{ gridTemplateColumns: `${sidebarWidth}px 4px 1fr` }}>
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
        <div className="vsplit" onMouseDown={resizeSidebar} />

        <main className="main">
          <div className="topbar">
            <button className="ai-hover" onClick={() => openQuery()}><AnimatedIcon name="plus" size={14} />Consulta</button>
            <span className="sep" />
            <button
              onClick={() => openTerminal("Claude Code", agents.claudeCommand || "claude", mcp?.configPath ? ["--mcp-config", mcp.configPath] : [])}
              title={mcp?.configPath ? "Abre já conectado ao MCP do Kavry" : undefined}
            >Claude Code</button>
            <button onClick={() => openTerminal("Codex", agents.codexCommand || "codex")}>Codex</button>
            <button onClick={() => openTerminal("GitHub", agents.shell)} title="shell para usar gh ...">GitHub</button>
            <button onClick={() => openTerminal("Shell", agents.shell)}>Shell</button>
            <span className="spacer" />
            <span className="muted">Arraste as abas para dividir a tela</span>
            <span className="sep" />
            <AccountButton connectionCount={profiles.length} onSettings={() => setShowSettings(true)} />
          </div>
          {error && <div className="error">{error}<IconButton className="close" label="Fechar erro" icon="x" size={14} onClick={() => setError("")} /></div>}

          <div className="dock">
            <DockviewReact
              components={components}
              onReady={onReady}
              theme={theme.light ? kavryLight : kavryDark}
              watermarkComponent={Watermark}
            />
          </div>

          <footer className="statusbar">
            <span>{status || "Kavry"}</span>
            <span className="spacer" />
            <span title={mcp?.error ?? mcp?.url}>{mcp ? (mcp.error ? "MCP: erro" : "MCP ativo") : ""}</span>
          </footer>
        </main>

        {dialog && (
          <ConnectionDialog
            initial={dialog.profile}
            defaultProduction={settings.security.newConnectionsProduction}
            onClose={() => setDialog(null)}
            onSaved={(p) => { setDialog(null); reload(); setActiveId(p.id); }}
          />
        )}
        {agentConfirm && (
          <AgentConfirm
            request={agentConfirm.request}
            onAnswer={(approved) => { api.mcpReply(agentConfirm.reqId, { approved }); setAgentConfirm(null); }}
          />
        )}
        {showSettings && (
          <SettingsModal
            settings={settings}
            profiles={profiles}
            onClose={() => setShowSettings(false)}
            onChange={setSettings}
            onProfilesChanged={reload}
            mcp={mcp}
          />
        )}
      </div>
    </WorkbenchContext.Provider>
  );
}

/** Skeleton in the shape of the workbench while settings load. */
function AppSkeleton() {
  return (
    <div className="fx-skel-app" aria-busy="true" aria-label="Carregando">
      <div className="fx-skel-side">
        <i className="sk-brand" /><i /><i className="sk-short" /><i /><i className="sk-short" />
      </div>
      <div className="fx-skel-main"><i className="sk-bar" /><i className="sk-block" /></div>
    </div>
  );
}

function Watermark(_: IWatermarkPanelProps) {
  return (
    <div className="watermark">
      <img src="/kavry.svg" alt="" />
      <p>Abra uma consulta ou um agente na barra acima.</p>
    </div>
  );
}
