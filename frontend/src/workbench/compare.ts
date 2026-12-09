// Structure and data comparison between two schemas (same or different
// databases), producing the script that makes the target equal to the source.
// Pure (no React/Tauri) so it can be tested with plain node.

import { alterSql } from "./designerSql";
import type { Design } from "./designerSql";
import { saveSql } from "./tableSql";
import type { Col, Edits, Value } from "./tableSql";

export interface SideObject {
  kind: "view" | "matview" | "function" | "procedure" | "sequence" | "type" | "trigger";
  name: string;
  ddl: string;
}

export interface Side {
  schema: string;
  tables: Map<string, { design: Design; ddl: string }>;
  objects: SideObject[];
}

export type Status = "add" | "drop" | "change" | "same";

export interface DiffItem {
  kind: string;
  name: string;
  status: Status;
  /** Statements to run on the target. */
  sql: string[];
}

const qi = (s: string) => `"${s.replace(/"/g, '""')}"`;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Rewrites schema-qualified names from one schema to another (quoted and bare). */
export function moveSchema(sql: string, from: string, to: string) {
  if (from === to) return sql;
  const bare = /^[a-z_][a-z0-9_$]*$/.test(from) ? new RegExp(`(?<![\\w"$])${esc(from)}\\.`, "g") : null;
  let out = sql.split(`${qi(from)}.`).join(`${qi(to)}.`);
  if (bare) out = out.replace(bare, `${qi(to)}.`);
  return out;
}

/** Same text ignoring the schema name and whitespace differences. */
const norm = (sql: string, schema: string) => moveSchema(sql, schema, "§").replace(/\s+/g, " ").trim();

const DROP: Record<SideObject["kind"], string> = {
  view: "view", matview: "materialized view", function: "function", procedure: "procedure", sequence: "sequence", type: "type", trigger: "trigger",
};

function dropObject(o: SideObject, schema: string) {
  if (o.kind === "trigger") {
    const i = o.name.indexOf(".");
    return `drop trigger ${qi(o.name.slice(i + 1))} on ${qi(schema)}.${qi(o.name.slice(0, i))};`;
  }
  const target = o.kind === "function" || o.kind === "procedure" ? `${qi(schema)}.${o.name}` : `${qi(schema)}.${qi(o.name)}`;
  return `drop ${DROP[o.kind]} if exists ${target}${o.kind === "type" ? "" : ""};`;
}

const withSemicolon = (s: string) => (s.trim().endsWith(";") ? s.trim() : `${s.trim()};`);

/** Order of execution on the target: types → sequences → functions → tables → views → triggers; drops reversed. */
const ORDER = ["type", "sequence", "function", "procedure", "table", "view", "matview", "trigger"];

export function structureDiff(source: Side, target: Side): DiffItem[] {
  const items: DiffItem[] = [];
  const tSchema = target.schema;

  for (const [name, s] of source.tables) {
    const t = target.tables.get(name);
    if (!t) {
      items.push({ kind: "table", name, status: "add", sql: [moveSchema(s.ddl, source.schema, tSchema).trim()] });
      continue;
    }
    // Columns, indexes and FKs matched by name: the target is "before", the source "after".
    const after: Design = {
      ...s.design,
      columns: s.design.columns.map((c) => ({ ...c, orig: t.design.columns.some((x) => x.name === c.name) ? c.name : undefined })),
      indexes: s.design.indexes.map((i) => ({ ...i, orig: t.design.indexes.some((x) => x.name === i.name) ? i.name : undefined })),
      foreignKeys: s.design.foreignKeys.map((f) => ({
        ...f,
        refSchema: f.refSchema === source.schema ? tSchema : f.refSchema,
        orig: t.design.foreignKeys.some((x) => x.name === f.name) ? f.name : undefined,
      })),
      primaryKeyName: t.design.primaryKeyName,
    };
    const before: Design = {
      ...t.design,
      columns: t.design.columns.map((c) => ({ ...c, default: moveSchema(c.default, tSchema, tSchema) })),
    };
    after.columns = after.columns.map((c) => ({ ...c, default: moveSchema(c.default, source.schema, tSchema) }));
    const sql = alterSql(tSchema, before, after);
    items.push({ kind: "table", name, status: sql.length ? "change" : "same", sql });
  }
  for (const [name] of target.tables) {
    if (!source.tables.has(name)) items.push({ kind: "table", name, status: "drop", sql: [`drop table ${qi(tSchema)}.${qi(name)};`] });
  }

  for (const s of source.objects) {
    const t = target.objects.find((o) => o.kind === s.kind && o.name === s.name);
    const create = withSemicolon(moveSchema(s.ddl, source.schema, tSchema));
    if (!t) items.push({ kind: s.kind, name: s.name, status: "add", sql: [create] });
    else if (norm(s.ddl, source.schema) !== norm(t.ddl, tSchema)) {
      // Functions and views can be replaced in place; the rest is dropped and created again.
      const replace = s.kind === "function" || s.kind === "procedure" || (s.kind === "view" && /^create or replace/i.test(create));
      items.push({ kind: s.kind, name: s.name, status: "change", sql: replace && s.kind !== "view" ? [create] : [dropObject(t, tSchema), create] });
    } else items.push({ kind: s.kind, name: s.name, status: "same", sql: [] });
  }
  for (const t of target.objects) {
    if (!source.objects.some((o) => o.kind === t.kind && o.name === t.name)) items.push({ kind: t.kind, name: t.name, status: "drop", sql: [dropObject(t, tSchema)] });
  }

  const rank = (i: DiffItem) => (i.status === "drop" ? -1 - (ORDER.length - ORDER.indexOf(i.kind)) : ORDER.indexOf(i.kind));
  return items.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The whole migration for the chosen items, in execution order. */
export function migrationScript(items: DiffItem[], chosen?: Set<string>) {
  return items
    .filter((i) => i.status !== "same" && (!chosen || chosen.has(`${i.kind}:${i.name}`)))
    .flatMap((i) => [`-- ${i.status === "add" ? "criar" : i.status === "drop" ? "excluir" : "alterar"} ${i.kind} ${i.name}`, ...i.sql])
    .join("\n");
}

// ---- data ------------------------------------------------------------------

export interface DataDiff {
  inserts: number;
  updates: number;
  deletes: number;
  edits: Edits;
}

/** Row differences by primary key; `cols` are the target's columns (same names on both sides). */
export function dataDiff(cols: Col[], source: Value[][], target: Value[][]): DataDiff {
  const pk = cols.map((c, i) => (c.primaryKey ? i : -1)).filter((i) => i >= 0);
  if (!pk.length) throw new Error("Sem chave primária: não dá para casar as linhas.");
  const key = (r: Value[]) => JSON.stringify(pk.map((i) => r[i]));
  const tmap = new Map(target.map((r) => [key(r), r]));
  const smap = new Map(source.map((r) => [key(r), r]));
  const edits: Edits = { inserts: [], updates: [], deletes: [] };
  for (const [k, s] of smap) {
    const t = tmap.get(k);
    if (!t) {
      edits.inserts.push(new Map(s.map((v, i) => [i, v] as [number, Value])));
      continue;
    }
    const changes = new Map<number, Value>();
    s.forEach((v, i) => { if (v !== t[i]) changes.set(i, v); });
    if (changes.size) edits.updates.push({ row: t, changes });
  }
  for (const [k, t] of tmap) if (!smap.has(k)) edits.deletes.push(t);
  return { inserts: edits.inserts.length, updates: edits.updates.length, deletes: edits.deletes.length, edits };
}

export function dataSyncSql(schema: string, table: string, cols: Col[], d: DataDiff) {
  return saveSql(schema, table, cols, d.edits);
}
