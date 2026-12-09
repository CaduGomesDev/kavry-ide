import { useRef, useState } from "react";
import { QueryResult } from "../api";
import { ExportButton } from "./DataTransfer";

const ROW_H = 26;

/** Virtualized grid: only the visible rows are rendered. */
export function ResultGrid({ result }: { result: QueryResult }) {
  const [msg, setMsg] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const height = ref.current?.clientHeight ?? 400;

  if (result.columns.length === 0) {
    return <div className="grid-msg">Comando executado. {result.rowCount} linha(s) afetada(s) em {result.elapsedMs} ms.</div>;
  }

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - 10);
  const last = Math.min(result.rows.length, first + Math.ceil(height / ROW_H) + 20);
  const cols = `48px repeat(${result.columns.length}, minmax(120px, max-content))`;

  return (
    <div className="grid-wrap">
      <div className="grid" ref={ref} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        <div className="grid-row grid-head" style={{ gridTemplateColumns: cols }}>
          <div className="cell rownum">#</div>
          {result.columns.map((c, i) => <div key={i} className="cell">{c}</div>)}
        </div>
        <div style={{ height: result.rows.length * ROW_H, position: "relative" }}>
          {result.rows.slice(first, last).map((row, i) => (
            <div
              key={first + i}
              className="grid-row"
              style={{ gridTemplateColumns: cols, position: "absolute", top: (first + i) * ROW_H, height: ROW_H }}
            >
              <div className="cell rownum">{first + i + 1}</div>
              {row.map((v, j) => (
                <div key={j} className={`cell ${v === null ? "null" : ""}`} data-tooltip={v ?? "NULL"}>
                  {v ?? "NULL"}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="grid-status">
        {result.rows.length} linha(s){result.truncated ? " (limite configurado atingido)" : ""} · {result.elapsedMs} ms
        {msg && <span className="grid-msg-inline"> · {msg}</span>}
        <span className="spacer" />
        <ExportButton fileName="resultado" onDone={setMsg} getData={async () => ({ columns: result.columns, rows: result.rows })} />
      </div>
    </div>
  );
}
