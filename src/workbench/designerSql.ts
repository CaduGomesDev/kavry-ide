// Table designer: turns the edited structure into CREATE TABLE or the ALTERs
// that take the current table to it. Pure (no React/Tauri) for node tests.

import { fqn, ident } from "./tableSql";

export interface DCol {
  /** Name in the database; absent for new columns. */
  orig?: string;
  name: string;
  dataType: string;
  nullable: boolean;
  /** SQL expression, e.g. `0`, `now()`, `'x'::text`. Empty = no default. */
  default: string;
  comment: string;
  /** Identity/generated: kept as is (only name, nullability and comment editable). */
  special?: string | null;
}

export interface DIndex {
  orig?: string;
  name: string;
  columns: string[];
  unique: boolean;
}

export interface DForeignKey {
  orig?: string;
  name: string;
  columns: string[];
  refSchema: string;
  refTable: string;
  refColumns: string[];
  onDelete: string; // a r c n d
  onUpdate: string;
}

export interface Design {
  name: string;
  comment: string;
  columns: DCol[];
  primaryKeyName?: string | null;
  primaryKey: string[];
  indexes: DIndex[];
  foreignKeys: DForeignKey[];
}

const ACTION: Record<string, string> = { a: "no action", r: "restrict", c: "cascade", n: "set null", d: "set default" };

const list = (cols: string[]) => cols.map(ident).join(", ");
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function fkSql(fk: DForeignKey) {
  let s = `constraint ${ident(fk.name)} foreign key (${list(fk.columns)}) references ${fqn(fk.refSchema, fk.refTable)} (${list(fk.refColumns)})`;
  if (fk.onDelete !== "a") s += ` on delete ${ACTION[fk.onDelete]}`;
  if (fk.onUpdate !== "a") s += ` on update ${ACTION[fk.onUpdate]}`;
  return s;
}

function colSql(c: DCol) {
  let s = `${ident(c.name)} ${c.dataType}`;
  if (c.default.trim()) s += ` default ${c.default.trim()}`;
  if (!c.nullable) s += " not null";
  return s;
}

/** Primary key columns are always NOT NULL in Postgres. */
export function normalize(d: Design): Design {
  return { ...d, columns: d.columns.map((c) => (d.primaryKey.includes(c.name) ? { ...c, nullable: false } : c)) };
}

/** Problems that would make the SQL fail, in plain words. */
export function validate(d: Design): string[] {
  const errors: string[] = [];
  if (!d.name.trim()) errors.push("Dê um nome à tabela.");
  if (d.columns.length === 0) errors.push("A tabela precisa de pelo menos uma coluna.");
  const names = new Set<string>();
  for (const c of d.columns) {
    if (!c.name.trim()) errors.push("Há uma coluna sem nome.");
    else if (names.has(c.name)) errors.push(`Coluna repetida: ${c.name}.`);
    names.add(c.name);
    if (!c.special && !c.dataType.trim()) errors.push(`Escolha o tipo da coluna ${c.name || "(sem nome)"}.`);
    if (c.orig && /serial/i.test(c.dataType)) errors.push(`${c.name}: serial só vale para colunas novas. Para uma coluna existente use integer/bigint com padrão nextval(...) ou identity.`);
  }
  for (const k of d.primaryKey) if (!names.has(k)) errors.push(`A chave primária usa a coluna inexistente ${k}.`);
  for (const i of d.indexes) {
    if (!i.name.trim() || i.columns.length === 0) errors.push("Todo índice precisa de nome e colunas.");
    for (const c of i.columns) if (!names.has(c)) errors.push(`O índice ${i.name} usa a coluna inexistente ${c}.`);
  }
  for (const f of d.foreignKeys) {
    if (!f.name.trim() || !f.refTable || f.columns.length === 0) errors.push("Toda chave estrangeira precisa de nome, colunas e tabela de referência.");
    else if (f.columns.length !== f.refColumns.length) errors.push(`A chave estrangeira ${f.name} liga ${f.columns.length} coluna(s) a ${f.refColumns.length}.`);
  }
  return errors;
}

export function createSql(schema: string, design: Design): string[] {
  const d = normalize(design);
  const t = fqn(schema, d.name);
  const parts = d.columns.map((c) => `  ${colSql(c)}`);
  if (d.primaryKey.length) parts.push(`  ${d.primaryKeyName ? `constraint ${ident(d.primaryKeyName)} ` : ""}primary key (${list(d.primaryKey)})`);
  for (const fk of d.foreignKeys) parts.push(`  ${fkSql(fk)}`);
  const out = [`create table ${t} (\n${parts.join(",\n")}\n);`];
  for (const i of d.indexes) out.push(`create ${i.unique ? "unique " : ""}index ${ident(i.name)} on ${t} (${list(i.columns)});`);
  if (d.comment.trim()) out.push(`comment on table ${t} is ${lit(d.comment)};`);
  for (const c of d.columns) if (c.comment.trim()) out.push(`comment on column ${t}.${ident(c.name)} is ${lit(c.comment)};`);
  return out;
}

/** ALTERs from `before` (as loaded) to `after` (as edited). Empty = nothing changed. */
export function alterSql(schema: string, before: Design, edited: Design): string[] {
  const after = normalize(edited);
  const out: string[] = [];
  let t = fqn(schema, before.name);
  const alter = (s: string) => out.push(`alter table ${t} ${s};`);
  const kept = after.columns.filter((c) => c.orig);
  const renamedTo = (orig: string) => after.columns.find((c) => c.orig === orig)?.name ?? orig;
  const oldCol = (c: DCol) => before.columns.find((b) => b.name === c.orig)!;

  // 1. Drop what goes away or changes (FKs, indexes, PK) before touching columns.
  for (const fk of before.foreignKeys) {
    const now = after.foreignKeys.find((f) => f.orig === fk.name);
    if (!now || fkSql({ ...now, name: fk.name }) !== fkSql({ ...fk, columns: fk.columns.map(renamedTo) }) || now.name !== fk.name)
      alter(`drop constraint ${ident(fk.name)}`);
  }
  for (const ix of before.indexes) {
    const now = after.indexes.find((i) => i.orig === ix.name);
    if (!now || now.unique !== ix.unique || !same(now.columns, ix.columns.map(renamedTo)))
      out.push(`drop index ${ident(schema)}.${ident(ix.name)};`);
  }
  const pkChanged = !same(before.primaryKey.map(renamedTo), after.primaryKey);
  if (pkChanged && before.primaryKey.length) alter(`drop constraint ${ident(before.primaryKeyName ?? `${before.name}_pkey`)}`);

  // 2. Columns: drop, rename, change, add.
  for (const b of before.columns) if (!after.columns.some((c) => c.orig === b.name)) alter(`drop column ${ident(b.name)}`);
  for (const c of kept) if (c.name !== c.orig) alter(`rename column ${ident(c.orig!)} to ${ident(c.name)}`);
  for (const c of kept) {
    const b = oldCol(c);
    const col = ident(c.name);
    const typeChanged = !c.special && c.dataType.trim() !== b.dataType;
    // The old default may not convert to the new type: drop it first, set it again after.
    if (typeChanged && b.default.trim()) alter(`alter column ${col} drop default`);
    if (typeChanged) alter(`alter column ${col} type ${c.dataType} using ${col}::${c.dataType}`);
    const defaultNow = c.default.trim();
    const defaultBefore = typeChanged ? "" : b.default.trim();
    if (!c.special && defaultNow !== defaultBefore)
      alter(defaultNow ? `alter column ${col} set default ${defaultNow}` : `alter column ${col} drop default`);
    if (c.nullable !== b.nullable) alter(`alter column ${col} ${c.nullable ? "drop" : "set"} not null`);
  }
  for (const c of after.columns) if (!c.orig) alter(`add column ${colSql(c)}`);

  // 3. Recreate PK, indexes and FKs.
  if (pkChanged && after.primaryKey.length) alter(`add primary key (${list(after.primaryKey)})`);
  for (const ix of after.indexes) {
    const was = before.indexes.find((i) => i.name === ix.orig);
    const changed = !was || was.unique !== ix.unique || !same(ix.columns, was.columns.map(renamedTo));
    if (changed) out.push(`create ${ix.unique ? "unique " : ""}index ${ident(ix.name)} on ${t} (${list(ix.columns)});`);
    else if (ix.name !== was.name) out.push(`alter index ${ident(schema)}.${ident(was.name)} rename to ${ident(ix.name)};`);
  }
  for (const fk of after.foreignKeys) {
    const was = before.foreignKeys.find((f) => f.name === fk.orig);
    if (!was || fkSql({ ...fk, name: was.name }) !== fkSql({ ...was, columns: was.columns.map(renamedTo) }) || fk.name !== was.name)
      alter(`add ${fkSql(fk)}`);
  }

  // 4. Comments, then the table name last.
  for (const c of after.columns) {
    const old = c.orig ? oldCol(c).comment : "";
    if (c.comment.trim() !== old.trim()) out.push(`comment on column ${t}.${ident(c.name)} is ${c.comment.trim() ? lit(c.comment) : "null"};`);
  }
  if (after.comment.trim() !== before.comment.trim())
    out.push(`comment on table ${t} is ${after.comment.trim() ? lit(after.comment) : "null"};`);
  if (after.name !== before.name) {
    alter(`rename to ${ident(after.name)}`);
    t = fqn(schema, after.name);
  }
  return out;
}

/** Loaded structure (from the backend) → editable design with `orig` names. */
export function fromServer(d: {
  name: string; comment: string | null; primaryKeyName: string | null; primaryKey: string[];
  columns: { name: string; dataType: string; nullable: boolean; default: string | null; comment: string | null; special: string | null }[];
  indexes: DIndex[];
  foreignKeys: DForeignKey[];
}): Design {
  return {
    name: d.name,
    comment: d.comment ?? "",
    primaryKeyName: d.primaryKeyName,
    primaryKey: d.primaryKey,
    columns: d.columns.map((c) => ({ ...c, orig: c.name, default: c.default ?? "", comment: c.comment ?? "" })),
    indexes: d.indexes.map((i) => ({ ...i, orig: i.name })),
    foreignKeys: d.foreignKeys.map((f) => ({ ...f, orig: f.name })),
  };
}

export const POSTGRES_COLUMN_TYPES = [
  "integer", "bigint", "smallint", "serial", "bigserial", "numeric(12,2)", "real", "double precision",
  "text", "character varying(255)", "character(1)", "boolean", "date", "time without time zone",
  "timestamp without time zone", "timestamp with time zone", "interval", "uuid", "jsonb", "json",
  "bytea", "inet", "cidr", "text[]", "integer[]", "tsvector",
];
