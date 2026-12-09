import { CSSProperties, KeyboardEvent, ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatedIcon } from "./AnimatedIcon";

export interface SelectOption<T> {
  value: T;
  label: ReactNode;
  /** Text used by the search box and type-ahead, when the label is not a plain string. */
  text?: string;
}

interface Props<T extends string | number> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  /** Shown when the value matches no option. */
  placeholder?: ReactNode;
  id?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  title?: string;
  /** Called when the list opens (e.g. to load data lazily). */
  onOpen?: () => void;
  /** Search box at the top of the list; default: only for long lists. */
  searchable?: boolean;
}

const textOf = <T,>(o: SelectOption<T>) => o.text ?? (typeof o.label === "string" ? o.label : String(o.value));

/** Dropdown in the app's theme, used instead of the native <select>. */
export function Select<T extends string | number>({
  value, options, onChange, placeholder, id, disabled, className = "", title, onOpen, searchable, ...aria
}: Props<T>) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(0);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState<CSSProperties>({});
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });

  const current = options.find((o) => o.value === value);
  const search = searchable ?? options.length > 12;
  const shown = q ? options.filter((o) => textOf(o).toLowerCase().includes(q.toLowerCase())) : options;

  function show() {
    if (disabled) return;
    onOpen?.();
    setQ("");
    setHover(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  }

  function pick(o: SelectOption<T> | undefined) {
    setOpen(false);
    btnRef.current?.focus();
    if (o && o.value !== value) onChange(o.value);
  }

  // Place the list under (or over) the button; it lives in a portal so modals and tables do not clip it.
  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 8;
    const up = below < 220 && r.top > below;
    const max = Math.min(320, (up ? r.top : below) - 8);
    setPos({
      left: Math.min(r.left, window.innerWidth - Math.max(r.width, 160) - 8),
      minWidth: r.width,
      maxHeight: max,
      ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false);
    };
    const close = (e: Event) => { if (!listRef.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", away, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-i="${hover}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, hover]);

  function onKey(e: KeyboardEvent) {
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); show(); }
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); btnRef.current?.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setHover((h) => Math.min(shown.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHover((h) => Math.max(0, h - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setHover(0); }
    else if (e.key === "End") { e.preventDefault(); setHover(shown.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); pick(shown[hover]); }
    else if (e.key === "Tab") setOpen(false);
    else if (!search && e.key.length === 1) {
      // Type-ahead: jump to the first option starting with what was typed.
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + e.key.toLowerCase(), at: now };
      const i = shown.findIndex((o) => textOf(o).toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setHover(i);
    }
  }

  return (
    <>
      <button ref={btnRef} type="button" id={id} data-tooltip={title} disabled={disabled}
        className={`kselect ${open ? "open" : ""} ${className}`}
        aria-haspopup="listbox" aria-expanded={open} aria-label={aria["aria-label"]}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKey}>
        <span className={`kselect-value ${current ? "" : "muted"}`}>{current ? current.label : placeholder ?? "—"}</span>
        <AnimatedIcon name="chevron-down" size={12} className="kselect-caret" />
      </button>
      {open && createPortal(
        <div ref={listRef} className="kselect-list" role="listbox" style={pos} onKeyDown={onKey}>
          {search && (
            <input className="kselect-search" autoFocus placeholder="Filtrar…" value={q}
              onChange={(e) => { setQ(e.target.value); setHover(0); }} />
          )}
          <div className="kselect-items">
            {shown.map((o, i) => (
              <div key={String(o.value)} data-i={i} role="option" aria-selected={o.value === value}
                className={`kselect-item ${o.value === value ? "sel" : ""} ${i === hover ? "hover" : ""}`}
                onMouseEnter={() => setHover(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
                <span className="kselect-check">{o.value === value && <AnimatedIcon name="check" size={13} />}</span>
                <span className="kselect-label">{o.label}</span>
              </div>
            ))}
            {shown.length === 0 && <div className="kselect-empty muted">Nada encontrado</div>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/** Free-text input with suggestions in the app's theme (instead of <datalist>). */
export function ComboInput({ value, onChange, suggestions, ...rest }: {
  value: string;
  onChange: (value: string) => void;
  suggestions: readonly string[];
  placeholder?: string;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(-1);
  const [typed, setTyped] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const q = value.trim().toLowerCase();
  const shown = typed && q ? suggestions.filter((s) => s.toLowerCase().includes(q)) : suggestions;

  useLayoutEffect(() => {
    if (!open || !inputRef.current) return;
    const r = inputRef.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 8;
    const up = below < 200 && r.top > below;
    setPos({ left: r.left, minWidth: r.width, maxHeight: Math.min(280, (up ? r.top : below) - 8),
      ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!listRef.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [open]);

  useEffect(() => {
    if (open && hover >= 0) listRef.current?.querySelector(`[data-i="${hover}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, hover]);

  function pick(s: string) { onChange(s); setOpen(false); setTyped(false); }

  return (
    <>
      <input ref={inputRef} value={value} {...rest} autoComplete="off" spellCheck={false}
        onFocus={() => { setTyped(false); setHover(suggestions.indexOf(value)); setOpen(true); }}
        onBlur={() => setOpen(false)}
        onChange={(e) => { onChange(e.target.value); setTyped(true); setHover(-1); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHover((h) => Math.min(shown.length - 1, h + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHover((h) => Math.max(0, h - 1)); }
          else if (e.key === "Enter" && open && hover >= 0 && shown[hover]) { e.preventDefault(); pick(shown[hover]); }
          else if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }
        }} />
      {open && shown.length > 0 && createPortal(
        <div ref={listRef} className="kselect-list" role="listbox" style={pos}>
          <div className="kselect-items">
            {shown.map((s, i) => (
              <div key={s} data-i={i} role="option" aria-selected={s === value}
                className={`kselect-item ${s === value ? "sel" : ""} ${i === hover ? "hover" : ""}`}
                onMouseEnter={() => setHover(i)} onMouseDown={(e) => { e.preventDefault(); pick(s); }}>
                <span className="kselect-check">{s === value && <AnimatedIcon name="check" size={13} />}</span>
                <span className="kselect-label">{s}</span>
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
