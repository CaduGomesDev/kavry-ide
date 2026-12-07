// Terminal sessions live outside React: a dock panel can be moved between
// groups (which remounts its component) without killing the process.
// A session only ends when its panel is closed (disposeTerminal).

import { Terminal as XTerm, ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { api } from "../api";

export const DARK: ITheme = { background: "#00000000", foreground: "#FFF7F0", cursor: "#F26B1D", selectionBackground: "#F26B1D55" };
export const LIGHT: ITheme = { background: "#00000000", foreground: "#17110C", cursor: "#F26B1D", selectionBackground: "#F26B1D44" };

export interface TermOptions {
  program: string;
  args: string[];
  cwd?: string;
  fontFamily: string;
  fontSize: number;
  light: boolean;
}

interface Session {
  term: XTerm;
  fit: FitAddon;
  ptyId: string | null;
  unlisten: UnlistenFn[];
  opened: boolean;
  disposed: boolean;
}

const sessions = new Map<string, Session>();

function create(key: string, o: TermOptions): Session {
  const term = new XTerm({ fontFamily: o.fontFamily, fontSize: o.fontSize, cursorBlink: true, allowTransparency: true,
    // Keep history, and tell xterm the output comes from Windows ConPTY so
    // its repaints do not wipe what scrolled off the screen.
    scrollback: 10000,
    windowsPty: navigator.userAgent.includes("Windows") ? { backend: "conpty", buildNumber: 19045 } : undefined,
    theme: o.light ? LIGHT : DARK });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const s: Session = { term, fit, ptyId: null, unlisten: [], opened: false, disposed: false };
  sessions.set(key, s);

  term.onData((d) => s.ptyId && api.ptyWrite(s.ptyId, d));

  // Full-screen apps (Claude Code, Codex) draw on the alternate screen and do
  // their own scrolling. On Windows, ConPTY does not deliver mouse wheel
  // events to them, so the wheel did nothing: send Page Up / Page Down.
  let wheel = 0;
  term.attachCustomWheelEventHandler((e) => {
    const fullScreen = term.buffer.active.type === "alternate" || term.modes.mouseTrackingMode !== "none";
    if (!fullScreen || !s.ptyId) return true;
    wheel += e.deltaY;
    while (Math.abs(wheel) >= 100) {
      api.ptyWrite(s.ptyId, wheel < 0 ? "[5~" : "[6~");
      wheel -= Math.sign(wheel) * 100;
    }
    e.preventDefault();
    return false;
  });
  term.onResize(({ cols, rows }) => s.ptyId && api.ptyResize(s.ptyId, cols, rows));

  (async () => {
    try {
      s.ptyId = await api.ptySpawn(o.program, o.args, term.cols, term.rows, o.cwd);
    } catch (e) {
      term.writeln(`\x1b[31mFalha ao iniciar ${o.program || "shell"}: ${e}\x1b[0m`);
      return;
    }
    if (s.disposed) return void api.ptyKill(s.ptyId);
    s.unlisten.push(await listen<string>(`pty://output/${s.ptyId}`, (e) => term.write(e.payload)));
    s.unlisten.push(await listen(`pty://exit/${s.ptyId}`, () => term.writeln("\r\n\x1b[90m[processo encerrado]\x1b[0m")));
    // The terminal may have been sized before the pty existed.
    api.ptyResize(s.ptyId, term.cols, term.rows);
  })();
  return s;
}

/** Shows the terminal for `key` inside `host`, creating it on first use. */
export function attachTerminal(key: string, host: HTMLElement, o: TermOptions) {
  const s = sessions.get(key) ?? create(key, o);
  if (!s.opened) {
    s.term.open(host);
    s.opened = true;
  } else if (s.term.element && s.term.element.parentElement !== host) {
    host.appendChild(s.term.element);
  }
  fitTerminal(key);
  return s.term;
}

const pending = new Set<string>();

/** Fits the terminal to its panel (coalesced to one call per frame). */
export function fitTerminal(key: string) {
  if (pending.has(key)) return;
  pending.add(key);
  requestAnimationFrame(() => {
    pending.delete(key);
    const s = sessions.get(key);
    const host = s?.term.element?.parentElement;
    if (!s || !host?.isConnected || host.clientWidth === 0 || host.clientHeight === 0) return;
    try { s.fit.fit(); } catch { /* not visible */ }
  });
}

function fitAll() { sessions.forEach((_, k) => fitTerminal(k)); }
// Fonts loading late, window resize and interface zoom change cell metrics.
window.addEventListener("resize", fitAll);
document.fonts?.ready.then(fitAll);
document.fonts?.addEventListener?.("loadingdone", fitAll);

export function updateTerminal(key: string, o: Pick<TermOptions, "fontFamily" | "fontSize" | "light">) {
  const s = sessions.get(key);
  if (!s) return;
  s.term.options.fontFamily = o.fontFamily;
  s.term.options.fontSize = o.fontSize;
  s.term.options.theme = o.light ? LIGHT : DARK;
  fitTerminal(key);
}

export function disposeTerminal(key: string) {
  const s = sessions.get(key);
  if (!s) return;
  s.disposed = true;
  sessions.delete(key);
  s.unlisten.forEach((u) => u());
  if (s.ptyId) api.ptyKill(s.ptyId);
  s.term.dispose();
}
