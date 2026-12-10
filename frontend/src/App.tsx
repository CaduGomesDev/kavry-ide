import { appDialog } from "./components/AppDialog";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DockviewApi,
  DockviewReact,
  DockviewReadyEvent,
  DockviewTheme,
  IDockviewPanelProps,
} from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { listen } from "@tauri-apps/api/event";
import { api, McpInfo, McpUiRequest, Profile, Settings } from "./api";
import { AgentConfirm, AgentConfirmRequest } from "./components/AgentConfirm";
import { Sidebar } from "./components/Sidebar";
import { ConnectionDialog } from "./components/ConnectionDialog";
import { AccountButton } from "./components/AccountButton";
import { SettingsModal } from "./components/SettingsModal";
import { IconButton } from "./components/IconButton";
import { themeChoice, ThemeChoice, useResolvedTheme } from "./theme";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { AppFooter } from "./components/AppFooter";
import { TitleBar } from "./components/TitleBar";
import { Command, CommandPalette, ShortcutsModal } from "./components/CommandPalette";
import { onOpenTerminal } from "./terminalBus";
import { Workbench, WorkbenchContext } from "./workbench/context";
import { QueryPanel, QueryParams } from "./workbench/QueryPanel";
import { ComparePanel, CompareParams } from "./workbench/ComparePanel";
import { MonitorPanel, MonitorParams } from "./workbench/MonitorPanel";
import { ErPanel, ErParams, OPEN_TABLE_EVENT } from "./workbench/ErPanel";
import { DesignerPanel, DesignerParams } from "./workbench/DesignerPanel";
import { TablePanel, TableParams } from "./workbench/TablePanel";
import { TerminalPanel, TerminalParams } from "./workbench/TerminalPanel";
import { DIAGRAM_CHANGED, DiagramPanel, DiagramParams } from "./workbench/DiagramLazy";
import { DiagramSummary } from "./api";
import { disposeTerminal } from "./workbench/terminalStore";
import "./App.css";

const LAYOUT_KEY = "kavry.layout.v1";

const components: Record<string, React.FunctionComponent<IDockviewPanelProps<any>>> = {
  query: QueryPanel,
  table: TablePanel,
  designer: DesignerPanel,
  er: ErPanel,
  monitor: MonitorPanel,
  compare: ComparePanel,
  terminal: TerminalPanel,
  diagram: DiagramPanel,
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
  const [palette, setPalette] = useState<false | "all" | "diagrams">(false);
  const [diagrams, setDiagrams] = useState<DiagramSummary[]>([]);
  const [shortcuts, setShortcuts] = useState(false);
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

  // Interface zoom: the WebView's own zoom (CSS zoom breaks the size
  // measurements of xterm and the dock layout).
  const zoom = settings?.appearance.zoom ?? 100;
  useEffect(() => {
    getCurrentWebview().setZoom(zoom / 100).catch(() => {});
  }, [zoom]);

  // Glass: translucent surface (CSS) plus the native Acrylic backdrop.
  const glass = settings?.appearance.glass ?? false;
  const glassOpacity = settings?.appearance.glassOpacity ?? 85;
  const glassBlur = settings?.appearance.glassBlur ?? true;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.glass = String(glass);
    root.style.setProperty("--glass", String(Math.min(100, Math.max(20, glassOpacity)) / 100));
  }, [glass, glassOpacity]);
  useEffect(() => {
    api.setWindowGlass(glass, glassBlur).catch(() => {});
  }, [glass, glassBlur]);

  // Ctrl+, opens Preferences.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ",") { e.preventDefault(); setShowSettings((v) => !v); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((v) => (v ? false : "all")); }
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
      const typed = await appDialog.password(`Senha para ${profile.user}@${profile.host}:`);
      if (typed === null) return false;
      password = typed;
    }
    let sshSecret: string | undefined;
    if (profile?.ssh?.enabled && !profile.ssh.saveSecret) {
      const what = profile.ssh.auth === "key" ? "Senha da chave SSH" : `Senha SSH de ${profile.ssh.user}@${profile.ssh.host}`;
      const typed = await appDialog.password(`${what}:`);
      if (typed === null) return false;
      sshSecret = typed;
    }
    setStatus(profile?.ssh?.enabled ? "Abrindo túnel SSH…" : "Conectando…");
    try {
      const version = await api.connect(id, password, sshSecret);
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
        openQueryForConnection: (conn) => {
          setActiveId(conn);
          openQuery();
        },
        openDesigner,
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
      title: title ?? `Query ${n}`,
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
        case "activeDiagram": {
          const d = dock.current;
          const panel = d?.activePanel?.id.startsWith("diagram-")
            ? d.activePanel
            : [...(d?.panels ?? [])].reverse().find((p) => p.id.startsWith("diagram-"));
          return void api.mcpReply(r.reqId, { id: (panel?.params as DiagramParams | undefined)?.id ?? null });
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

  // ---- diagrams: drawn by the user and by agents through MCP -------------
  function openDiagramBoard(id: string, title = "Diagrama") {
    const d = dock.current;
    if (!d) return;
    const existing = d.getPanel(`diagram-${id}`);
    if (existing) return existing.api.setActive();
    d.addPanel<DiagramParams>({ id: `diagram-${id}`, component: "diagram", title, params: { id } });
  }

  async function newDiagram() {
    const title = await appDialog.text("Nome do diagrama:", "Novo diagrama");
    if (title === null) return;
    try {
      const d = await api.diagramCreate(title.trim() || "Novo diagrama");
      openDiagramBoard(d.id, d.title);
    } catch (e) {
      setError(String(e));
    }
  }

  const refreshDiagrams = () => api.diagramList().then(setDiagrams).catch(() => {});
  useEffect(() => { if (palette) refreshDiagrams(); }, [palette]);
  useEffect(() => {
    const un = listen<{ id: string; open?: boolean }>(DIAGRAM_CHANGED, (e) => {
      if (e.payload.open) openDiagramBoard(e.payload.id);
    });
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
    const d = dock.current;
    if (!d) return;
    d.addPanel<TableParams>({ id: newId("table"), component: "table", title: table, params: { conn: id, schema, table } });
  }

  function openCompare(id: string, schema: string) {
    dock.current?.addPanel<CompareParams>({ id: newId("compare"), component: "compare", title: "Comparar", params: { conn: id, schema } });
  }

  useEffect(() => {
    const open = (e: Event) => {
      const { conn, sql, title } = (e as CustomEvent).detail;
      setActiveId(conn);
      openQuery(sql, false, title);
    };
    window.addEventListener("kavry:open-sql", open);
    return () => window.removeEventListener("kavry:open-sql", open);
  });

  function openMonitor(id: string) {
    setActiveId(id);
    dock.current?.addPanel<MonitorParams>({ id: newId("monitor"), component: "monitor", title: "Monitor", params: { conn: id } });
  }

  function openDiagram(id: string, schema: string) {
    setActiveId(id);
    dock.current?.addPanel<ErParams>({ id: newId("er"), component: "er", title: `Diagrama ${schema}`, params: { conn: id, schema } });
  }

  useEffect(() => {
    const open = (e: Event) => {
      const { conn, schema, table } = (e as CustomEvent).detail;
      openTable(conn, schema, table);
    };
    window.addEventListener(OPEN_TABLE_EVENT, open);
    return () => window.removeEventListener(OPEN_TABLE_EVENT, open);
  });

  function openDesigner(id: string, schema: string, table?: string) {
    setActiveId(id);
    dock.current?.addPanel<DesignerParams>({
      id: newId("design"), component: "designer", title: table ? `Estrutura ${table}` : "Nova tabela", params: { conn: id, schema, table },
    });
  }

  async function remove(p: Profile) {
    if (!(await appDialog.confirm(`Excluir a conexão "${p.name}"?`))) return;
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

  const launchClaude = () =>
    openTerminal("Claude Code", agents.claudeCommand || "claude", mcp?.configPath ? ["--mcp-config", mcp.configPath] : []);

  function setTheme(t: ThemeChoice) {
    const next = { ...settings!, appearance: { ...settings!.appearance, theme: t } };
    setSettings(next);
    api.saveSettings(next).catch((e) => setError(String(e)));
  }

  const diagramCommands: Command[] = [
    { id: "dg-new", group: "Diagrama", label: "Novo diagrama", run: newDiagram },
    ...diagrams.map((d) => ({
      id: `dg-${d.id}`, group: "Diagrama", label: d.title, hint: `${d.elements} elemento(s)`,
      run: () => openDiagramBoard(d.id, d.title),
    })),
  ];

  const commands: Command[] = [
    { id: "q", group: "Ação", label: "Nova Query", run: () => openQuery() },
    { id: "cc", group: "Agente", label: "Abrir Claude Code", run: launchClaude },
    { id: "cx", group: "Agente", label: "Abrir Codex", run: () => openTerminal("Codex", agents.codexCommand || "codex") },
    { id: "gh", group: "Agente", label: "Abrir terminal GitHub (gh)", run: () => openTerminal("GitHub", agents.shell) },
    { id: "sh", group: "Agente", label: "Abrir shell", run: () => openTerminal("Shell", agents.shell) },
    { id: "nc", group: "Ação", label: "Nova conexão", run: () => setDialog({}) },
    ...diagramCommands,
    { id: "pr", group: "Ação", label: "Preferências", hint: "Ctrl+,", run: () => setShowSettings(true) },
    { id: "kb", group: "Ajuda", label: "Atalhos de teclado", run: () => setShortcuts(true) },
    ...(["system", "ocre", "siena", "umbra"] as ThemeChoice[]).map((t) => ({
      id: `t-${t}`, group: "Tema", label: `Tema ${t[0].toUpperCase()}${t.slice(1)}`, run: () => setTheme(t),
    })),
    ...profiles.map((p) => ({
      id: `c-${p.id}`, group: "Conexão", label: p.name, hint: connected[p.id] ? "aberta" : "conectar",
      run: () => { connect(p.id); },
    })),
  ];

  return (
    <WorkbenchContext.Provider value={workbench}>
     <div className="shell">
      <TitleBar
        theme={themeChoice(settings.appearance.theme)}
        light={theme.light}
        onTheme={setTheme}
        onSearch={() => setPalette("all")}
        onShortcuts={() => setShortcuts(true)}
        account={<AccountButton connectionCount={profiles.length} onSettings={() => setShowSettings(true)} />}
      />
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
          onOpenSql={(id, sql, title) => { setActiveId(id); openQuery(sql, false, title); }}
          onError={setError}
          onDesign={openDesigner}
          onDiagram={openDiagram}
          onMonitor={openMonitor}
          onCompare={openCompare}
          onDiagrams={() => setPalette("diagrams")}
        />
        <div className="vsplit" onMouseDown={resizeSidebar} />

        <main className="main">
          {error && <div className="error">{error}<IconButton className="close" label="Fechar erro" icon="x" size={14} onClick={() => setError("")} /></div>}

          <div className="dock">
            <DockviewReact
              dndStrategy="pointer"
              components={components}
              onReady={onReady}
              theme={theme.light ? kavryLight : kavryDark}
              watermarkComponent={Watermark}
            />
          </div>
          <AppFooter>
            {status && <span className="app-footer-status" role="status" data-tooltip={status}>{status}</span>}
            {mcp && <span data-tooltip={mcp.error ?? mcp.url}>{mcp.error ? "MCP: erro" : "MCP ativo"}</span>}
          </AppFooter>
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
        {palette && <CommandPalette commands={palette === "diagrams" ? diagramCommands : commands} onClose={() => setPalette(false)} />}
        {shortcuts && <ShortcutsModal onClose={() => setShortcuts(false)} />}
        {showSettings && (
          <SettingsModal
            settings={settings}
            profiles={profiles}
            onClose={() => setShowSettings(false)}
            onChange={setSettings}
            onProfilesChanged={reload}
            mcp={mcp}
            launchers={[
              { label: "Claude Code", title: "Abre já conectado ao MCP do Kavry", run: launchClaude },
              { label: "Codex", run: () => openTerminal("Codex", agents.codexCommand || "codex") },
              { label: "GitHub", title: "Shell para usar gh", run: () => openTerminal("GitHub", agents.shell) },
              { label: "Shell", run: () => openTerminal("Shell", agents.shell) },
            ]}
          />
        )}
      </div>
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

function Watermark() {
  return (
    <div className="watermark">
      <img src="/kavry.svg" alt="" />
    </div>
  );
}
