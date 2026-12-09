// SQL for the table editor: page queries and the script that saves edits.
// Pure functions (no React, no Tauri) so they can be tested with plain node.

export interface Col {
  name: string;
  dataType: string;
  primaryKey: boolean;
}

export type Value = string | null;

export interface Sort {
  column: string;
  desc: boolean;
}

export const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
export const literal = (v: Value) => (v === null ? "NULL" : `'${v.replace(/'/g, "''")}'`);
/** Literal cast to the column type, so '42' becomes an int, '{}' a jsonb... */
export const typed = (v: Value, type: string) => (v === null ? "NULL" : `${literal(v)}::${type}`);

export function fqn(schema: string, table: string) {
  return `${ident(schema)}.${ident(table)}`;
}

function where(filter: string) {
  const f = filter.trim();
  return f ? ` where ${f}` : "";
}

export function pageSql(schema: string, table: string, filter: string, sort: Sort | null, limit: number, offset: number) {
  const order = sort ? ` order by ${ident(sort.column)} ${sort.desc ? "desc" : "asc"} nulls last` : "";
  return `select * from ${fqn(schema, table)}${where(filter)}${order} limit ${limit} offset ${offset}`;
}

export function countSql(schema: string, table: string, filter: string) {
  return `select count(*) from ${fqn(schema, table)}${where(filter)}`;
}

export interface Edits {
  /** Existing rows: original values + changed cells (column index -> new value). */
  updates: { row: Value[]; changes: Map<number, Value> }[];
  /** New rows: only the cells the user filled (others take the column default). */
  inserts: Map<number, Value>[];
  /** Existing rows to delete (original values). */
  deletes: Value[][];
}

function pkWhere(cols: Col[], row: Value[]) {
  const keys = cols.map((c, i) => [c, i] as const).filter(([c]) => c.primaryKey);
  if (keys.length === 0) throw new Error("A tabela não tem chave primária: não dá para identificar as linhas.");
  return keys
    .map(([c, i]) => (row[i] === null ? `${ident(c.name)} is null` : `${ident(c.name)} = ${typed(row[i], c.dataType)}`))
    .join(" and ");
}

/** One script, run as a single implicit transaction: all or nothing. */
export function saveSql(schema: string, table: string, cols: Col[], e: Edits): string {
  const t = fqn(schema, table);
  const out: string[] = [];
  for (const row of e.deletes) out.push(`delete from ${t} where ${pkWhere(cols, row)};`);
  for (const u of e.updates) {
    if (u.changes.size === 0) continue;
    const set = [...u.changes].map(([i, v]) => `${ident(cols[i].name)} = ${typed(v, cols[i].dataType)}`).join(", ");
    out.push(`update ${t} set ${set} where ${pkWhere(cols, u.row)};`);
  }
  for (const ins of e.inserts) {
    if (ins.size === 0) {
      out.push(`insert into ${t} default values;`);
      continue;
    }
    const idx = [...ins.keys()];
    out.push(
      `insert into ${t} (${idx.map((i) => ident(cols[i].name)).join(", ")}) values (${idx.map((i) => typed(ins.get(i)!, cols[i].dataType)).join(", ")});`,
    );
  }
  return out.join("\n");
}

// ---- object actions (sidebar context menu) --------------------------------

export function selectTemplate(schema: string, table: string, cols: { name: string }[]) {
  const list = cols.length ? cols.map((c) => ident(c.name)).join(",\n       ") : "*";
  return `select ${list}\nfrom ${fqn(schema, table)}\nlimit 100;`;
}

export function insertTemplate(schema: string, table: string, cols: { name: string; dataType: string; default?: string | null }[]) {
  const use = cols.filter((c) => !c.default?.startsWith("nextval("));
  return `insert into ${fqn(schema, table)} (${use.map((c) => ident(c.name)).join(", ")})\nvalues (${use.map((c) => `/* ${c.dataType} */ NULL`).join(", ")});`;
}

const DROP_KIND: Record<string, string> = {
  table: "table", foreign: "foreign table", view: "view", matview: "materialized view",
  function: "function", procedure: "procedure", aggregate: "aggregate", sequence: "sequence", type: "type",
};

/** `name` of functions is their signature (`soma(a integer, b integer)`, quoted by the server); of triggers `table.trigger`. */
export function dropSql(schema: string, name: string, kind: string) {
  if (kind === "trigger") {
    const [table, trigger] = splitTrigger(name);
    return `drop trigger ${ident(trigger)} on ${fqn(schema, table)};`;
  }
  const target = ["function", "procedure", "aggregate"].includes(kind) ? `${ident(schema)}.${name}` : fqn(schema, name);
  return `drop ${DROP_KIND[kind] ?? kind} ${target};`;
}

export function truncateSql(schema: string, table: string) {
  return `truncate table ${fqn(schema, table)};`;
}

export function renameSql(schema: string, name: string, kind: string, to: string) {
  if (kind === "trigger") {
    const [table, trigger] = splitTrigger(name);
    return `alter trigger ${ident(trigger)} on ${fqn(schema, table)} rename to ${ident(to)};`;
  }
  const target = ["function", "procedure", "aggregate"].includes(kind) ? `${ident(schema)}.${name}` : fqn(schema, name);
  return `alter ${DROP_KIND[kind] ?? kind} ${target} rename to ${ident(to)};`;
}

function splitTrigger(name: string): [string, string] {
  const i = name.indexOf(".");
  return [name.slice(0, i), name.slice(i + 1)];
}

