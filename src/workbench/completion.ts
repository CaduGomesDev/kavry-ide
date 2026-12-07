// SQL autocomplete suggestions from the database catalog.
// Pure functions (no Monaco) so they can be tested with plain node.

export interface CatalogTable {
  schema: string;
  name: string;
  kind: string;
  columns: { name: string; dataType: string }[];
}

export interface Suggestion {
  label: string;
  kind: "keyword" | "schema" | "table" | "column" | "function";
  detail: string;
  insert: string;
}

const KEYWORDS = [
  "select", "from", "where", "and", "or", "not", "in", "is", "null", "like", "ilike", "between", "exists",
  "join", "left join", "right join", "inner join", "full join", "cross join", "on", "using",
  "group by", "order by", "having", "limit", "offset", "distinct", "as", "asc", "desc", "nulls last",
  "insert into", "values", "update", "set", "delete from", "returning", "with", "union", "union all",
  "case", "when", "then", "else", "end", "create table", "alter table", "drop table", "create index",
  "explain", "explain analyze", "begin", "commit", "rollback", "true", "false",
];

const FUNCTIONS = [
  "count", "sum", "avg", "min", "max", "coalesce", "nullif", "now", "current_date", "date_trunc",
  "extract", "to_char", "lower", "upper", "length", "substring", "trim", "concat", "string_agg",
  "array_agg", "json_agg", "jsonb_build_object", "row_number", "rank", "cast", "generate_series",
];

/** Quotes an identifier only when Postgres needs it. */
export function quote(name: string) {
  return /^[a-z_][a-z0-9_$]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

const unquote = (s: string) => (s.startsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s.toLowerCase());

const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][\w$]*)`;
const NOT_ALIAS = new Set(["where", "join", "left", "right", "inner", "full", "cross", "on", "using", "group", "order", "limit", "set", "values", "natural", "lateral", "union", "returning", "having", "window", "offset", "for"]);

/** Tables referenced in a statement, by alias and by name. */
export function tableRefs(sql: string, catalog: CatalogTable[]) {
  const refs = new Map<string, CatalogTable>();
  const re = new RegExp(String.raw`\b(?:from|join|update|into)\s+(${IDENT})(?:\s*\.\s*(${IDENT}))?(?:\s+(?:as\s+)?(${IDENT}))?`, "gi");
  for (const m of sql.matchAll(re)) {
    const [schema, name] = m[2] ? [unquote(m[1]), unquote(m[2])] : [null, unquote(m[1])];
    const t = find(catalog, schema, name);
    if (!t) continue;
    refs.set(t.name.toLowerCase(), t);
    const alias = m[3] && unquote(m[3]);
    if (alias && !NOT_ALIAS.has(alias)) refs.set(alias.toLowerCase(), t);
  }
  return refs;
}

function find(catalog: CatalogTable[], schema: string | null, name: string) {
  const same = catalog.filter((t) => t.name === name || t.name.toLowerCase() === name.toLowerCase());
  if (schema) return same.find((t) => t.schema === schema || t.schema.toLowerCase() === schema.toLowerCase());
  return same.find((t) => t.schema === "public") ?? same[0];
}

/** The statement around the cursor (scripts can hold many, split by `;`). */
function statementAt(full: string, offset: number) {
  const start = full.lastIndexOf(";", offset - 1) + 1;
  const end = full.indexOf(";", offset);
  return full.slice(start, end === -1 ? undefined : end);
}

const tableItem = (t: CatalogTable, qualify: boolean): Suggestion => ({
  label: t.name,
  kind: "table",
  detail: `${t.kind === "table" ? "tabela" : t.kind} · ${t.schema}`,
  insert: qualify && t.schema !== "public" ? `${quote(t.schema)}.${quote(t.name)}` : quote(t.name),
});

const columnItems = (t: CatalogTable): Suggestion[] =>
  t.columns.map((c) => ({ label: c.name, kind: "column", detail: `${c.dataType} · ${t.name}`, insert: quote(c.name) }));

/** Suggestions for the cursor at `offset` in `full`. */
export function suggest(full: string, offset: number, catalog: CatalogTable[]): Suggestion[] {
  const before = full.slice(0, offset);

  // `qualifier.` → tables of a schema, or columns of a table/alias.
  const dot = before.match(new RegExp(String.raw`(${IDENT})\s*\.\s*[\w$]*$`));
  if (dot) {
    const q = unquote(dot[1]);
    const ofSchema = catalog.filter((t) => t.schema.toLowerCase() === q.toLowerCase());
    if (ofSchema.length) return ofSchema.map((t) => tableItem(t, false));
    const t = tableRefs(statementAt(full, offset), catalog).get(q.toLowerCase()) ?? find(catalog, null, q);
    return t ? columnItems(t) : [];
  }

  // Right after FROM/JOIN/UPDATE/INTO/TABLE (or a comma in a FROM list): tables.
  const tail = before.match(/\b(from|join|update|into|table)\b([^;]*)$/i);
  const wantsTable = !!tail && /^\s+(?:[\w".]+(?:\s+(?:as\s+)?[\w"]+)?\s*,\s*)*[\w".]*$/i.test(tail[2]);

  const schemas = [...new Set(catalog.map((t) => t.schema))].map<Suggestion>((s) => ({ label: s, kind: "schema", detail: "schema", insert: quote(s) }));
  const tables = catalog.map((t) => tableItem(t, true));
  if (wantsTable) return [...tables, ...schemas];

  const inStatement = [...new Set(tableRefs(statementAt(full, offset), catalog).values())];
  const keywords = KEYWORDS.map<Suggestion>((k) => ({ label: k, kind: "keyword", detail: "palavra-chave", insert: k }));
  const functions = FUNCTIONS.map<Suggestion>((f) => ({ label: f, kind: "function", detail: "função", insert: `${f}(` }));
  return [...inStatement.flatMap(columnItems), ...keywords, ...functions, ...tables, ...schemas];
}
