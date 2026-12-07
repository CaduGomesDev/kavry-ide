import { useState } from "react";
import { Terminal } from "./Terminal";

interface Tab {
  key: number;
  title: string;
  program: string;
}

const LAUNCHERS = [
  { title: "Claude Code", program: "claude" },
  { title: "Codex", program: "codex" },
  { title: "GitHub", program: "gh", hint: "abre um shell; use gh ..." },
  { title: "Shell", program: "" },
];

let nextKey = 1;

export function AgentPanel() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<number | null>(null);

  function open(title: string, program: string) {
    // `gh` is not interactive by itself: give it a shell to type gh commands in.
    const tab = { key: nextKey++, title, program: program === "gh" ? "" : program };
    setTabs((t) => [...t, tab]);
    setActive(tab.key);
  }

  function close(key: number) {
    setTabs((t) => {
      const rest = t.filter((x) => x.key !== key);
      if (active === key) setActive(rest[rest.length - 1]?.key ?? null);
      return rest;
    });
  }

  return (
    <section className="agent-panel">
      <div className="tabs">
        {tabs.map((t) => (
          <div key={t.key} className={`tab ${active === t.key ? "active" : ""}`} onClick={() => setActive(t.key)}>
            {t.title}
            <button onClick={(e) => { e.stopPropagation(); close(t.key); }}>×</button>
          </div>
        ))}
        <div className="launchers">
          {LAUNCHERS.map((l) => (
            <button key={l.title} onClick={() => open(l.title, l.program)} title={l.hint}>+ {l.title}</button>
          ))}
        </div>
      </div>
      <div className="terminals">
        {tabs.map((t) => (
          <Terminal key={t.key} program={t.program} visible={active === t.key} />
        ))}
        {tabs.length === 0 && (
          <div className="hint center">Abra um agente: Claude Code, Codex, GitHub CLI ou um shell.</div>
        )}
      </div>
    </section>
  );
}
