import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import "@xterm/xterm/css/xterm.css";
import { api } from "../api";

interface Props {
  program: string; // "claude" | "codex" | "gh" | "" (shell)
  args?: string[];
  visible: boolean;
  onExit?: () => void;
}

export function Terminal({ program, args = [], visible, onExit }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);

  useEffect(() => {
    const term = new XTerm({
      fontFamily: "Cascadia Code, Consolas, monospace",
      fontSize: 13,
      cursorBlink: true,
      theme: { background: "#14161b", foreground: "#d6d9e0" },
    });
    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    term.open(host.current!);
    fit.fit();

    let id: string | null = null;
    let disposed = false;
    const unlisten: (() => void)[] = [];

    (async () => {
      try {
        id = await api.ptySpawn(program, args, term.cols, term.rows);
      } catch (e) {
        term.writeln(`\x1b[31mFalha ao iniciar ${program || "shell"}: ${e}\x1b[0m`);
        return;
      }
      if (disposed) { api.ptyKill(id); return; }
      unlisten.push(await listen<string>(`pty://output/${id}`, (e) => term.write(e.payload)));
      unlisten.push(await listen(`pty://exit/${id}`, () => {
        term.writeln("\r\n\x1b[90m[processo encerrado]\x1b[0m");
        onExit?.();
      }));
      term.onData((d) => id && api.ptyWrite(id, d));
      term.onResize(({ cols, rows }) => id && api.ptyResize(id, cols, rows));
    })();

    const ro = new ResizeObserver(() => fit.fit());
    ro.observe(host.current!);

    return () => {
      disposed = true;
      ro.disconnect();
      unlisten.forEach((u) => u());
      if (id) api.ptyKill(id);
      term.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program]);

  useEffect(() => { if (visible) fitRef.current?.fit(); }, [visible]);

  return <div className="terminal" ref={host} style={{ display: visible ? "block" : "none" }} />;
}
