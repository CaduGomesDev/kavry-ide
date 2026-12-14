import { ReactNode, useEffect, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { api, McpInfo, Profile, Settings } from "../api";
import { isWindows } from "../platform";
import { ThemeChoice, themeChoice } from "../theme";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";
import { NumberStepper } from "./NumberStepper";
import { VersionsPanel } from "./VersionsPanel";

type SectionId = "appearance" | "editor" | "ai" | "connections" | "versions";

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: "appearance", label: "Aparência" },
  { id: "editor", label: "Editor" },
  { id: "ai", label: "IA e terminais" },
  { id: "connections", label: "Conexões" },
  { id: "versions", label: "Versões" },
];

const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: "system", label: "Sistema" },
  { id: "ocre", label: "Ocre" },
  { id: "siena", label: "Siena" },
  { id: "umbra", label: "Umbra" },
];

const ZOOMS = [80, 90, 100, 110, 125, 150];

interface Props {
  settings: Settings;
  profiles: Profile[];
  onClose: () => void;
  /** Called on every change: settings apply immediately. */
  onChange: (s: Settings) => void;
  onProfilesChanged: () => void;
  mcp: McpInfo | null;
  /** Agents and terminals that can be opened from here. */
  launchers?: { label: string; title?: string; run: () => void }[];
}

interface Row {
  section: SectionId;
  title: string;
  desc?: string;
  keywords?: string;
  control: ReactNode;
  wide?: boolean; // control goes under the text instead of beside it
}

export function SettingsModal({ settings, profiles, onClose, onChange, onProfilesChanged, mcp, launchers = [] }: Props) {
  const [s, setS] = useState<Settings>(settings);
  const [section, setSection] = useState<SectionId>("appearance");
  const [query, setQuery] = useState("");
  const [msg, setMsg] = useState("");
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const fileRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<number | undefined>(undefined);

  // Apply at once, persist shortly after (typing in a field saves once).
  function set<G extends keyof Settings, K extends keyof Settings[G]>(g: G, k: K, v: Settings[G][K]) {
    const next = { ...s, [g]: { ...s[g], [k]: v } };
    setS(next);
    onChange(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      api.saveSettings(next).catch((e) => setMsg(`Não foi possível salvar: ${e}`));
    }, 300);
  }

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  function startMove(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    const start = { x: e.clientX - offset.x, y: e.clientY - offset.y };
    const move = (ev: MouseEvent) => setOffset({ x: ev.clientX - start.x, y: ev.clientY - start.y });
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  async function exportProfiles() {
    // Passwords live in the OS keychain and are never exported.
    const path = await save({ defaultPath: "kavry-conexoes.json", filters: [{ name: "JSON", extensions: ["json"] }] });
    if (!path) return;
    try {
      await api.writeTextFile(path, JSON.stringify(profiles, null, 2));
      setMsg(`${profiles.length} conexão(ões) exportada(s), sem senhas.`);
    } catch (e) {
      setMsg(`Não foi possível exportar: ${e}`);
    }
  }

  async function importProfiles(file: File) {
    try {
      const list = JSON.parse(await file.text()) as Profile[];
      if (!Array.isArray(list)) throw new Error("arquivo inválido");
      for (const p of list) {
        await api.saveProfile({ ...p, id: profiles.some((x) => x.id === p.id) ? p.id : "" });
      }
      onProfilesChanged();
      setMsg(`${list.length} conexão(ões) importada(s). Informe as senhas ao editar cada uma.`);
    } catch (e) {
      setMsg(`Falha ao importar: ${e}`);
    }
  }

  const theme = themeChoice(s.appearance.theme);

  const rows: Row[] = [
    {
      section: "appearance", title: "Tema", wide: true, keywords: "cor escuro claro sistema ocre siena umbra",
      desc: 'Muda o app inteiro — fundo, texto e realces. "Sistema" acompanha o claro/escuro do sistema operacional.',
      control: (
        <div className="theme-grid">
          {THEMES.map((t) => (
            <button key={t.id} className={`theme-card ${theme === t.id ? "selected" : ""}`} onClick={() => set("appearance", "theme", t.id)}>
              <span className={`theme-preview tp-${t.id}`}>
                {t.id === "system"
                  ? <><span className="tp-half tp-ocre"><i /></span><span className="tp-half tp-umbra"><i /></span></>
                  : <i />}
              </span>
              <span className="theme-label">
                {t.label}
                {theme === t.id && <AnimatedIcon name="check" size={14} />}
              </span>
            </button>
          ))}
        </div>
      ),
    },
    {
      section: "appearance", title: "Zoom da interface", keywords: "escala tamanho texto ui",
      desc: "Escala de toda a interface (texto e controles).",
      control: (
        <div className="segmented">
          {ZOOMS.map((z) => (
            <button key={z} className={s.appearance.zoom === z ? "active" : ""} onClick={() => set("appearance", "zoom", z)}>{z}%</button>
          ))}
        </div>
      ),
    },
    {
      section: "appearance", title: "Efeito de vidro", keywords: "transparência transparente vidro acrylic fundo desktop",
      desc: "A janela deixa o desktop aparecer atrás do app, como um vidro. Menus, diálogos e campos continuam opacos. Desligado, o app fica exatamente como sempre foi.",
      control: <Toggle on={s.appearance.glass ?? false} onChange={(v) => set("appearance", "glass", v)} />,
    },
    ...(s.appearance.glass ? [
      {
        section: "appearance" as SectionId, title: "Opacidade do vidro", keywords: "transparência opacidade vidro",
        desc: isWindows
          ? "Quanto o app cobre do desktop. Com o desfoque ligado, o que fica atrás vira borrão e dá para descer abaixo do padrão (85%); sem ele, o texto dos outros programas começa a competir com o do app."
          : "Quanto o app cobre do desktop. Abaixo do padrão (85%), o texto dos outros programas começa a competir com o do app.",
        control: (
          <div className="glass-range">
            <input type="range" min={20} max={100} value={s.appearance.glassOpacity ?? 85}
              onChange={(e) => set("appearance", "glassOpacity", Number(e.target.value))} />
            <span>{s.appearance.glassOpacity ?? 85}%</span>
          </div>
        ),
      },
      // Only Windows can blur what is behind the window.
      ...(isWindows ? [{
        section: "appearance" as SectionId, title: "Desfocar o fundo do vidro", keywords: "blur desfoque acrylic vidro",
        desc: "Desfoca o desktop e as janelas atrás do app (o Acrylic do Windows), em vez de deixá-los nítidos. Fora de foco, o Windows troca o desfoque por uma cor lisa. Se a janela travar ao arrastar ou redimensionar (Windows 10), desligue.",
        control: <Toggle on={s.appearance.glassBlur ?? true} onChange={(v) => set("appearance", "glassBlur", v)} />,
      }] : []),
    ] : []),
    {
      section: "appearance", title: "Animações", keywords: "movimento efeitos micro-interações reduzir acessibilidade",
      desc: "Efeitos de hover, ícones animados e transições. \"Seguir o sistema\" desliga quando o sistema está com animações desativadas.",
      control: (
        <div className="segmented">
          {([["on", "Ligadas"], ["system", "Seguir o sistema"], ["off", "Desligadas"]] as const).map(([v, l]) => (
            <button key={v} className={(s.appearance.motion ?? "on") === v ? "active" : ""} onClick={() => set("appearance", "motion", v)}>{l}</button>
          ))}
        </div>
      ),
    },
    {
      section: "appearance", title: "Fonte do editor e terminal", keywords: "monoespaçada font family",
      desc: "Lista de fontes em ordem de preferência.",
      control: <input className="w-wide" value={s.appearance.fontFamily} onChange={(e) => set("appearance", "fontFamily", e.target.value)} />,
    },
    {
      section: "editor", title: "Máximo de linhas por resultado", keywords: "limite grade resultados rows",
      desc: "Acima disso o resultado é cortado, para não travar a tela.",
      control: <NumberStepper label="Máximo de linhas" min={100} max={1_000_000} step={1000} value={s.editor.maxRows} onChange={(v) => set("editor", "maxRows", v)} />,
    },
    {
      section: "editor", title: "Tempo limite da consulta", keywords: "timeout segundos cancelar",
      desc: "Em segundos. A consulta é cancelada no servidor ao estourar. 0 = sem limite.",
      control: <NumberStepper label="Tempo limite em segundos" min={0} max={86_400} step={10} value={s.editor.queryTimeoutSecs} onChange={(v) => set("editor", "queryTimeoutSecs", v)} />,
    },
    {
      section: "editor", title: "Confirmar UPDATE/DELETE sem WHERE", keywords: "segurança perigo todas as linhas",
      desc: "Pergunta antes de rodar um comando que afetaria a tabela inteira.",
      control: <Toggle on={s.editor.confirmUnsafeWrites} onChange={(v) => set("editor", "confirmUnsafeWrites", v)} />,
    },
    {
      section: "ai", title: "Abrir agente ou terminal", wide: true, keywords: "claude code codex github gh shell abrir iniciar",
      desc: "Abre numa nova aba do painel. Também pelo Ctrl+K.",
      control: (
        <div className="launchers">
          {launchers.map((l) => (
            <button key={l.label} className="ai-hover" data-tooltip={l.title} onClick={() => { onClose(); l.run(); }}>
              <AnimatedIcon name="terminal" size={15} />{l.label}
            </button>
          ))}
        </div>
      ),
    },
    {
      section: "ai", title: "Servidor MCP do Kavry", wide: true, keywords: "mcp claude code ferramentas agente controle ide",
      desc: "O Claude Code aberto pelo Kavry já vem conectado: ele vê suas conexões e o schema, roda consultas de leitura, abre abas e lê o editor. Comandos que alteram dados pedem sua aprovação.",
      control: mcp?.error ? (
        <div className="cd-result fail">MCP indisponível: {mcp.error}</div>
      ) : (
        <div className="mcp-box">
          <div className="mcp-line"><i className="dot on" /><span>Ativo em</span><code>{mcp?.url ?? "…"}</code></div>
          <p className="muted">Para usar também no Claude Code fora do Kavry (enquanto o Kavry estiver aberto):</p>
          <div className="mcp-cmd">
            <code>{mcp?.addCommand ?? ""}</code>
            <IconButton label="Copiar comando" icon="copy" size={15} onClick={() => {
              navigator.clipboard.writeText(mcp?.addCommand ?? "").then(() => setMsg("Comando copiado."), () => setMsg("Não foi possível copiar."));
            }} />
          </div>
        </div>
      ),
    },
    {
      section: "ai", title: "Comando do Claude Code", keywords: "claude agente cli",
      desc: 'Vazio usa "claude".',
      control: <input className="w-wide" placeholder="claude" value={s.agents.claudeCommand} onChange={(e) => set("agents", "claudeCommand", e.target.value)} />,
    },
    {
      section: "ai", title: "Comando do Codex", keywords: "codex openai agente cli",
      desc: 'Vazio usa "codex".',
      control: <input className="w-wide" placeholder="codex" value={s.agents.codexCommand} onChange={(e) => set("agents", "codexCommand", e.target.value)} />,
    },
    {
      section: "ai", title: "Shell padrão", keywords: "powershell pwsh bash cmd terminal github gh",
      desc: "Usado nas abas Shell e GitHub. Vazio usa o padrão do sistema.",
      control: <input className="w-wide" placeholder={isWindows ? "powershell, pwsh, bash…" : "bash, zsh, fish…"} value={s.agents.shell} onChange={(e) => set("agents", "shell", e.target.value)} />,
    },
    {
      section: "ai", title: "Pasta de trabalho", keywords: "diretório cwd pasta agentes",
      desc: "Onde os terminais abrem. Vazio usa a pasta do usuário. Vale para terminais novos.",
      control: <input className="w-wide" placeholder="pasta do usuário" value={s.agents.workingDir} onChange={(e) => set("agents", "workingDir", e.target.value)} />,
    },
    {
      section: "connections", title: "Novas conexões começam como produção", keywords: "prod segurança somente leitura",
      desc: "Conexões de produção só aceitam consultas de leitura.",
      control: <Toggle on={s.security.newConnectionsProduction} onChange={(v) => set("security", "newConnectionsProduction", v)} />,
    },
    {
      section: "connections", title: "Exportar e importar conexões", keywords: "backup json migrar senha",
      desc: "As senhas ficam no cofre do sistema e nunca são exportadas.",
      control: (
        <div className="row-actions">
          <button className="ai-hover" onClick={exportProfiles} disabled={profiles.length === 0}><AnimatedIcon name="download" size={14} />Exportar</button>
          <button className="ai-hover" onClick={() => fileRef.current?.click()}><AnimatedIcon name="upload" size={14} />Importar</button>
          <input ref={fileRef} type="file" accept="application/json" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importProfiles(f); e.target.value = ""; }} />
        </div>
      ),
    },
    {
      section: "versions", title: "Atualizações", wide: true, keywords: "versão update atualizar novidades changelog",
      desc: "Ao abrir esta seção, o Kavry procura uma versão nova. A atualização é baixada, instalada e o app reinicia sozinho.",
      control: <VersionsPanel />,
    },
  ];

  const q = query.trim().toLowerCase();
  const matches = (r: Row) => `${r.title} ${r.desc ?? ""} ${r.keywords ?? ""}`.toLowerCase().includes(q);
  const visibleSections = q ? SECTIONS.filter((x) => rows.some((r) => r.section === x.id && matches(r))) : SECTIONS.filter((x) => x.id === section);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal prefs"
        role="dialog"
        aria-label="Preferências"
        style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="prefs-head" onMouseDown={startMove}>
          <span className="am-head-icon"><AnimatedIcon name="settings" size={18} /></span>
          <div>
            <h2>Preferências</h2>
            <small>Aplicadas na hora · salvas neste computador</small>
          </div>
          <span className="spacer" />
          <span className="muted drag-hint">arraste para mover</span>
          <IconButton label="Fechar" icon="x" onClick={onClose} />
        </header>

        <div className="prefs-search">
          <label className="search-box ai-hover">
            <AnimatedIcon name="search" size={16} />
            <input autoFocus placeholder="Buscar em todas as preferências" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
        </div>

        <div className="prefs-main">
          <nav className="prefs-nav">
            <div className="prefs-logo"><img src="/kavry.svg" alt="" /><span>kavry</span></div>
            {SECTIONS.map((x) => (
              <button
                key={x.id}
                className={!q && section === x.id ? "active" : ""}
                onClick={() => { setQuery(""); setSection(x.id); }}
              >
                {x.label}
              </button>
            ))}
          </nav>

          <div className="prefs-body">
            {visibleSections.map((sec) => (
              <section key={sec.id}>
                <h1>{sec.label}</h1>
                {rows.filter((r) => r.section === sec.id && (!q || matches(r))).map((r) => (
                  <div key={r.title} className={`pref-row ${r.wide ? "wide" : ""}`}>
                    <div className="pref-text">
                      <strong>{r.title}</strong>
                      {r.desc && <p>{r.desc}</p>}
                    </div>
                    <div className="pref-control">{r.control}</div>
                  </div>
                ))}
              </section>
            ))}
            {q && visibleSections.length === 0 && (
              <div className="prefs-empty muted">Nenhuma preferência encontrada para “{query}”.</div>
            )}
            {msg && <div className="note">{msg}</div>}
          </div>
        </div>

        <footer className="prefs-foot">
          <span className="muted">Atalho: Ctrl+,</span>
          <span className="spacer" />
          <button onClick={onClose}>Fechar</button>
        </footer>
      </div>
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} className={`toggle ${on ? "on" : ""}`} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}
