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

export function clearHistory() {
  save(getHistory().filter((e) => e.favorite));
}

export function subscribeHistory(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
