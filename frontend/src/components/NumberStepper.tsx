import { useEffect, useState } from "react";

interface Props {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  label: string;
}

/** Number field with − / + buttons instead of the native spinner arrows. */
export function NumberStepper({ value, onChange, min, max, step = 1, label }: Props) {
  // Local text so the user can clear the field while typing.
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);

  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const commit = (raw: string) => {
    const n = Number(raw.replace(/\D/g, ""));
    const v = clamp(Number.isFinite(n) && raw.trim() !== "" ? n : value);
    setText(String(v));
    if (v !== value) onChange(v);
  };
  const bump = (dir: 1 | -1) => onChange(clamp(value + dir * step));

  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`Diminuir ${label}`} disabled={value <= min} onClick={() => bump(-1)}>−</button>
      <input
        inputMode="numeric"
        aria-label={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
          if (e.key === "ArrowUp") { e.preventDefault(); bump(1); }
          if (e.key === "ArrowDown") { e.preventDefault(); bump(-1); }
        }}
      />
      <button type="button" aria-label={`Aumentar ${label}`} disabled={value >= max} onClick={() => bump(1)}>+</button>
    </div>
  );
}
