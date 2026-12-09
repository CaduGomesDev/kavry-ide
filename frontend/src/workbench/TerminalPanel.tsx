import { useEffect, useRef } from "react";
import { IDockviewPanelProps } from "dockview-react";
import "@xterm/xterm/css/xterm.css";
import { attachTerminal, fitTerminal, updateTerminal } from "./terminalStore";
import { useWorkbench } from "./context";

export interface TerminalParams {
  program: string;
  args?: string[];
}

export function TerminalPanel({ api, params }: IDockviewPanelProps<TerminalParams>) {
  const host = useRef<HTMLDivElement>(null);
  const { settings, light } = useWorkbench();
  const { appearance, agents } = settings;
  const key = api.id;

  useEffect(() => {
    const term = attachTerminal(key, host.current!, {
      program: params.program,
      args: params.args ?? [],
      cwd: agents.workingDir,
      fontFamily: appearance.fontFamily,
      fontSize: appearance.terminalFontSize,
      light,
    });
    const ro = new ResizeObserver(() => fitTerminal(key));
    ro.observe(host.current!);
    const vis = api.onDidVisibilityChange((e) => e.isVisible && fitTerminal(key));
    const act = api.onDidActiveChange((e) => e.isActive && term.focus());
    return () => { ro.disconnect(); vis.dispose(); act.dispose(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    updateTerminal(key, {
      fontFamily: appearance.fontFamily,
      fontSize: appearance.terminalFontSize,
      light,
    });
  }, [key, appearance.fontFamily, appearance.terminalFontSize, light]);

  return <div className="terminal" ref={host} />;
}
