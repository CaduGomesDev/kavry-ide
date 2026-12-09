// Registers the SQL autocomplete in Monaco (once), fed by the catalog of the
// active connection. The catalog is cached and refreshed after a minute.

import type { BeforeMount } from "@monaco-editor/react";
import { api } from "../api";
import { CatalogTable, suggest } from "./completion";

type Monaco = Parameters<BeforeMount>[0];
interface Position { lineNumber: number; column: number }
interface Model {
  getValue(): string;
  getOffsetAt(p: Position): number;
  getWordUntilPosition(p: Position): { startColumn: number; endColumn: number };
}

let activeConn: string | null = null;
const cache = new Map<string, { at: number; tables: Promise<CatalogTable[]> }>();
const TTL = 60_000;

export function setCompletionConnection(id: string | null) {
  activeConn = id;
}

/** Forget the cached catalog (e.g. after DDL), so the next suggestion reloads it. */
export function invalidateCatalog(id?: string) {
  if (id) cache.delete(id);
  else cache.clear();
}

function catalog(id: string) {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL) return hit.tables;
  const tables = api.schemaCatalog(id).catch(() => {
    cache.delete(id);
    return [] as CatalogTable[];
  });
  cache.set(id, { at: Date.now(), tables });
  return tables;
}

let registered = false;

export function registerSqlCompletion(monaco: Monaco) {
  if (registered) return;
  registered = true;
  const K = monaco.languages.CompletionItemKind;
  const kinds = { keyword: K.Keyword, schema: K.Module, table: K.Struct, column: K.Field, function: K.Function };
  const order = { column: "0", table: "1", schema: "2", function: "3", keyword: "4" };

  monaco.languages.registerCompletionItemProvider("sql", {
    triggerCharacters: [".", " ", '"'],
    async provideCompletionItems(model: Model, position: Position) {
      const tables = activeConn ? await catalog(activeConn) : [];
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const items = suggest(model.getValue(), model.getOffsetAt(position), tables);
      return {
        suggestions: items.map((s, i) => ({
          label: s.label,
          detail: s.detail,
          filterText: s.label,
          kind: kinds[s.kind],
          insertText: s.insert,
          range,
          sortText: `${order[s.kind]}${String(i).padStart(5, "0")}`,
        })),
      };
    },
  });
}
