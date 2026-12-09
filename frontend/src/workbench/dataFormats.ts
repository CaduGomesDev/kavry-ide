// Export (CSV, JSON, SQL INSERT) and import (CSV parsing + INSERT batches).
// Pure functions (no React, no Tauri) so they can be tested with plain node.

import { fqn, ident, typed } from "./tableSql";
import type { Col, Value } from "./tableSql";

export type ExportFormat = "csv" | "csv-excel" | "json" | "sql";

export const FORMATS: { id: ExportFormat; label: string; ext: string }[] = [
  { id: "csv", label: "CSV (vírgula, UTF-8)", ext: "csv" },
  { id: "csv-excel", label: "CSV para Excel (ponto e vírgula)", ext: "csv" },
  { id: "json", label: "JSON", ext: "json" },
  { id: "sql", label: "SQL (INSERTs)", ext: "sql" },
];

function csvCell(v: Value, sep: string) {
  if (v === null) return "";
  return /["\r\n]/.test(v) || v.includes(sep) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(columns: string[], rows: Value[][], sep = ",") {
  const lines = [columns, ...rows].map((r) => r.map((v) => csvCell(v, sep)).join(sep));
  return lines.join("\r\n") + "\r\n";
}

export function toJson(columns: string[], rows: Value[][]) {
  return JSON.stringify(rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]]))), null, 2);
}

/** INSERTs for `table` (schema-qualified); values cast when the types are known. */
export function toInserts(schema: string, table: string, columns: string[], rows: Value[][], types?: string[], batch = 500) {
  const head = `insert into ${fqn(schema, table)} (${columns.map(ident).join(", ")}) values\n`;
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += batch) {
    const values = rows
      .slice(i, i + batch)
      .map((r) => `  (${r.map((v, j) => (types?.[j] ? typed(v, types[j]) : v === null ? "NULL" : `'${v.replace(/'/g, "''")}'`)).join(", ")})`)
      .join(",\n");
    out.push(`${head}${values};`);
  }
  return out.join("\n\n") + (out.length ? "\n" : "");
}

export function exportData(format: ExportFormat, columns: string[], rows: Value[][], target = { schema: "public", table: "resultado" }) {
  switch (format) {
    case "csv": return toCsv(columns, rows, ",");
    // Excel in pt-BR expects `;` and a BOM to read UTF-8 accents.
    case "csv-excel": return "﻿" + toCsv(columns, rows, ";");
    case "json": return toJson(columns, rows);
    case "sql": return toInserts(target.schema, target.table, columns, rows);
  }
}

/** Guesses the separator from the first line: `;`, tab or `,`. */
export function detectSeparator(text: string) {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const count = (c: string) => first.split(c).length - 1;
  return [";", "\t", ","].reduce((best, c) => (count(c) > count(best) ? c : best), ",");
}

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. Empty unquoted → null. */
export function parseCsv(text: string, sep = detectSeparator(text)): Value[][] {
  const rows: Value[][] = [];
  let row: Value[] = [];
  let i = 0;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  while (i <= text.length) {
    let value: Value;
    if (text[i] === '"') {
      let s = "";
      i++;
      while (i < text.length) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') { s += '"'; i += 2; continue; }
          i++;
          break;
        }
        s += text[i++];
      }
      value = s;
      while (i < text.length && text[i] !== sep && text[i] !== "\n" && text[i] !== "\r") i++;
    } else {
      let j = i;
      while (j < text.length && text[j] !== sep && text[j] !== "\n" && text[j] !== "\r") j++;
      const s = text.slice(i, j);
      value = s === "" ? null : s;
      i = j;
    }
    row.push(value);
    if (text[i] === sep) { i++; continue; }
    // End of line or file.
    if (text[i] === "\r") i++;
    if (text[i] === "\n") i++;
    if (!(row.length === 1 && row[0] === null)) rows.push(row); // skip blank lines
    row = [];
    if (i >= text.length) break;
  }
  return rows;
}

/** Import plan: which CSV column goes to which table column (-1 = skip). */
export function autoMap(header: string[], cols: Col[]) {
  const norm = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return header.map((h) => cols.findIndex((c) => norm(c.name) === norm(h)));
}

/** INSERT script for the CSV rows, using the mapping from `autoMap`. */
export function importSql(schema: string, table: string, cols: Col[], rows: Value[][], mapping: number[], batch = 500) {
  const used = mapping.map((target, src) => [src, target] as const).filter(([, t]) => t >= 0);
  if (used.length === 0) throw new Error("Nenhuma coluna do arquivo foi ligada a uma coluna da tabela.");
  const names = used.map(([, t]) => cols[t].name);
  const types = used.map(([, t]) => cols[t].dataType);
  const data = rows.map((r) => used.map(([s]) => r[s] ?? null));
  return toInserts(schema, table, names, data, types, batch);
}
