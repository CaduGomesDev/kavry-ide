import { ReactNode, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ThemeChoice } from "../theme";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";

interface Props {
  /** Left side: launch buttons etc. */
  children?: ReactNode;
  busy: boolean;
  busyLabel: string;
  theme: ThemeChoice;
  light: boolean;
  onTheme: (t: ThemeChoice) => void;
  onSearch: () => void;
  onShortcuts: () => void;
  /** Settings + account buttons. */
  account: ReactNode;
}

const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: "system", label: "Sistema" },
  { id: "ocre", label: "Ocre" },
  { id: "siena", label: "Siena" },
  { id: "umbra", label: "Umbra" },
];

/** Custom title bar (the native frame is off): drag area, actions, window buttons. */
export function TitleBar({ children, busy, busyLabel, theme, light, onTheme, onSearch, onShortcuts, account }: Props) {
  const win = getCurrentWindow();
  const [maximized, setMaximized] = useState(false);
  const [themeMenu, setThemeMenu] = useState(false);
  const themeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    win.isMaximized().then(setMaximized).catch(() => {});
    const un = win.onResized(() => win.isMaximized().then(setMaximized).catch(() => {}));
    return () => { un.then((f) => f()); };
  }, [win]);

  useEffect(() => {
    if (!themeMenu) return;
    const close = (e: MouseEvent) => !themeRef.current?.contains(e.target as Node) && setThemeMenu(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [themeMenu]);

  return (
    <header className="titlebar" data-tauri-drag-region onDoubleClick={(e) => {
      if (e.target === e.currentTarget) win.toggleMaximize();
    }}>
      <div className="tb-brand" data-tauri-drag-region>
        <img src="/kavry.svg" alt="" />
        <span data-tauri-drag-region>Kavry</span>
      </div>

      <div className="tb-left">{children}</div>
      <span className="tb-drag" data-tauri-drag-region />

      <button className="tb-search ai-hover" onClick={onSearch} title="Buscar ações e conexões (Ctrl+K)">
        <AnimatedIcon name="search" size={17} />
        <span>Buscar</span>
      </button>
      <span className="tb-sep" />

      <IconButton
        label={busy ? busyLabel : "Nenhuma atividade"}
        icon="activity"
        size={18}
        className={busy ? "is-busy" : ""}
        onClick={() => {}}
      />

      <div className="tb-theme" ref={themeRef}>
        <IconButton label="Tema" className={`tb-theme-btn ${themeMenu ? "is-open" : ""}`} onClick={() => setThemeMenu(!themeMenu)}>
          <AnimatedIcon name={light ? "sun" : "moon"} size={18} />
          <AnimatedIcon name="chevron-down" size={12} />
        </IconButton>
        {themeMenu && (
          <div className="tb-menu" role="menu">
            {THEMES.map((t) => (
              <button key={t.id} role="menuitemradio" aria-checked={theme === t.id}
                className={theme === t.id ? "active" : ""} onClick={() => { onTheme(t.id); setThemeMenu(false); }}>
                <span className={`tb-swatch sw-${t.id}`} aria-hidden />
                {t.label}
                {theme === t.id && <AnimatedIcon name="check" size={14} />}
              </button>
            ))}
          </div>
        )}
      </div>

      <IconButton label="Atalhos de teclado" icon="keyboard" size={18} onClick={onShortcuts} />
      {account}

      <div className="tb-window">
        <button aria-label="Minimizar" onClick={() => win.minimize()}><AnimatedIcon name="minimize" size={16} /></button>
        <button aria-label={maximized ? "Restaurar" : "Maximizar"} onClick={() => win.toggleMaximize()}>
          <AnimatedIcon name={maximized ? "restore" : "maximize"} size={14} />
        </button>
        <button aria-label="Fechar" className="tb-close" onClick={() => win.close()}><AnimatedIcon name="x" size={16} /></button>
      </div>
    </header>
  );
}
