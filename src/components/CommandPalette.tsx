import { useEffect, useMemo, useState } from "react";
import { AnimatedIcon } from "./AnimatedIcon";

export interface Command {
  id: string;
  label: string;
  group: string;
  hint?: string;
  run: () => void;
}

interface Props {
  commands: Command[];
  onClose: () => void;
}

/** Ctrl+K: search actions and connections by name. */
export function CommandPalette({ commands, onClose }: Props) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);

  const items = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return commands.filter((c) => words.every((w) => `${c.label} ${c.group} ${c.hint ?? ""}`.toLowerCase().includes(w)));
  }, [q, commands]);

  useEffect(() => setSel(0), [q]);

  function run(c: Command | undefined) {
    if (!c) return;
    onClose();
    c.run();
  }

  return (
    <div className="modal-backdrop palette-backdrop" onClick={onClose}>
      <div className="palette" role="dialog" aria-label="Buscar" onClick={(e) => e.stopPropagation()}>
        <label className="palette-input ai-hover">
          <AnimatedIcon name="search" size={17} />
          <input
            autoFocus
            placeholder="Buscar ações e conexões…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              if (e.key === "Enter") run(items[sel]);
            }}
          />
          <kbd>Esc</kbd>
        </label>
        <ul className="palette-list" role="listbox">
          {items.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === sel}
              className={i === sel ? "active" : ""} onMouseEnter={() => setSel(i)} onClick={() => run(c)}>
              <span className="palette-group">{c.group}</span>
              <span className="palette-label">{c.label}</span>
              {c.hint && <kbd>{c.hint}</kbd>}
            </li>
          ))}
          {items.length === 0 && <li className="palette-empty muted">Nada encontrado para “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ["Ctrl+K", "Buscar ações e conexões"],
  ["Ctrl+,", "Abrir / fechar Preferências"],
  ["Ctrl+Enter ou F5", "Executar a consulta (ou a seleção)"],
  ["Esc", "Fechar janelas e menus"],
  ["Arrastar uma aba", "Dividir a tela ou mover entre grupos"],
  ["Duplo clique numa tabela", "Abrir os dados numa nova aba"],
];

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal shortcuts" role="dialog" aria-label="Atalhos de teclado" onClick={(e) => e.stopPropagation()}>
        <h2>Atalhos de teclado</h2>
        <dl>
          {SHORTCUTS.map(([k, d]) => (
            <div key={k}><dt><kbd>{k}</kbd></dt><dd>{d}</dd></div>
          ))}
        </dl>
        <div className="actions"><button onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}
