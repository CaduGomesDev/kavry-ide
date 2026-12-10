// Query history and favorites, kept in localStorage and shared by all tabs.

import { addHistory, HistoryEntry } from "./sqlTools";

const KEY = "kavry.history.v1";
const listeners = new Set<() => void>();
let cache: HistoryEntry[] | null = null;

export function getHistory(): HistoryEntry[] {
  if (!cache) {
    try { cache = JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { cache = []; }
  }
  return cache!;
}

function save(next: HistoryEntry[]) {
  cache = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage full: keep in memory */ }
  listeners.forEach((l) => l());
}

export function recordRun(e: HistoryEntry) {
  save(addHistory(getHistory(), e));
}

export function setFavorite(entry: HistoryEntry, favorite: boolean, name?: string) {
  save(getHistory().map((e) => (e === entry ? { ...e, favorite, name: favorite ? name ?? e.name : undefined } : e)));
}

export function removeEntry(entry: HistoryEntry) {
  save(getHistory().filter((e) => e !== entry));
}

/** Saves SQL as a favorite (also when it was never run); the same SQL on the same connection is reused. */
export function saveQuery(sql: string, conn: string, name?: string) {
  const key = sql.trim();
  if (!key) return;
  const list = getHistory();
  const old = list.find((e) => e.sql.trim() === key && e.conn === conn);
  if (old) return setFavorite(old, true, name);
  save([{ sql: key, conn, at: Date.now(), ok: true, favorite: true, name }, ...list]);
}

/** Clears the non-favorites; with `conn`, only that connection's. */
export function clearHistory(conn?: string | null) {
  save(getHistory().filter((e) => e.favorite || (conn != null && e.conn !== conn)));
}

export function subscribeHistory(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
