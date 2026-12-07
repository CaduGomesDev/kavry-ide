// Editor helpers: SQL formatting, EXPLAIN plan tree and query history.
// Pure (no React/Tauri) so they can be tested with plain node.

import { format } from "sql-formatter";

export function formatSql(sql: string) {
  return format(sql, { language: "postgresql", keywordCase: "lower", tabWidth: 2, linesBetweenQueries: 2 });
}

// ---- EXPLAIN ---------------------------------------------------------------

export interface PlanNode {
  type: string;
  /** Table / index / CTE the node works on. */
  target: string;
  detail: string;
  cost: number;
  rows: number;
  /** ms, only with ANALYZE. */
  time?: number;
  actualRows?: number;
  loops?: number;
  /** Share of the total (time with ANALYZE, else cost), 0..1, excluding children. */
  self: number;
  children: PlanNode[];
}

type Raw = Record<string, unknown> & { Plans?: Raw[] };

/** EXPLAIN (FORMAT JSON) output → tree with each node's own share of the work. */
export function planTree(json: string): { root: PlanNode; planning?: number; execution?: number } {
  const doc = JSON.parse(json)[0] as { Plan: Raw; "Planning Time"?: number; "Execution Time"?: number };
  const analyzed = doc.Plan["Actual Total Time"] !== undefined;
  const total = (n: Raw) => (analyzed ? (n["Actual Total Time"] as number) * (n["Actual Loops"] as number) : (n["Total Cost"] as number));
  const grand = total(doc.Plan) || 1;
  const build = (n: Raw): PlanNode => {
    const children = (n.Plans ?? []).map(build);
    const own = Math.max(0, total(n) - (n.Plans ?? []).reduce((s, c) => s + total(c), 0));
    const target = [n["Relation Name"] && `${n["Schema"] ? `${n["Schema"]}.` : ""}${n["Relation Name"]}${n["Alias"] && n["Alias"] !== n["Relation Name"] ? ` ${n["Alias"]}` : ""}`, n["Index Name"] && `índice ${n["Index Name"]}`, n["CTE Name"] && `CTE ${n["CTE Name"]}`]
      .filter(Boolean).join(" · ");
    const detail = ["Index Cond", "Filter", "Hash Cond", "Join Filter", "Merge Cond", "Recheck Cond", "Sort Key", "Group Key"]
      .filter((k) => n[k]).map((k) => `${k}: ${Array.isArray(n[k]) ? (n[k] as string[]).join(", ") : n[k]}`).join("\n");
    return {
      type: [n["Join Type"] && n["Node Type"] !== "Hash" ? `${n["Join Type"]} ` : "", n["Node Type"] as string].join(""),
      target, detail,
      cost: n["Total Cost"] as number,
      rows: n["Plan Rows"] as number,
      time: analyzed ? (n["Actual Total Time"] as number) : undefined,
      actualRows: n["Actual Rows"] as number | undefined,
      loops: n["Actual Loops"] as number | undefined,
      self: own / grand,
      children,
    };
  };
  return { root: build(doc.Plan), planning: doc["Planning Time"], execution: doc["Execution Time"] };
}

// ---- history & favorites ---------------------------------------------------

export interface HistoryEntry {
  sql: string;
  conn: string;
  at: number;
  ms?: number;
  ok: boolean;
  favorite?: boolean;
  /** Favorites can be named. */
  name?: string;
}

export const HISTORY_MAX = 300;

/** Adds a run; the same SQL on the same connection moves to the top (keeping its favorite flag). */
export function addHistory(list: HistoryEntry[], e: HistoryEntry): HistoryEntry[] {
  const key = e.sql.trim();
  const old = list.find((x) => x.sql.trim() === key && x.conn === e.conn);
  const rest = list.filter((x) => x !== old);
  const next = [{ ...e, sql: key, favorite: old?.favorite, name: old?.name }, ...rest];
  // Drop the oldest non-favorites beyond the cap.
  let extra = next.length - HISTORY_MAX;
  for (let i = next.length - 1; extra > 0 && i >= 0; i--) {
    if (!next[i].favorite) { next.splice(i, 1); extra--; }
  }
  return next;
}

export function searchHistory(list: HistoryEntry[], q: string, onlyFavorites = false) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((e) => (!onlyFavorites || e.favorite) && words.every((w) => `${e.name ?? ""} ${e.sql}`.toLowerCase().includes(w)));
}
