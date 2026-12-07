import { invoke } from "@tauri-apps/api/core";

export interface Profile {
  id: string;
  name: string;
  host: string;
  port: number;
  database: string;
  user: string;
  production: boolean;
}

export interface TableInfo {
  name: string;
  kind: "table" | "view" | "matview" | "foreign";
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  nullable: boolean;
}

export interface QueryResult {
  columns: string[];
  rows: (string | null)[][];
  rowCount: number;
  truncated: boolean;
  elapsedMs: number;
}

export const api = {
  listProfiles: () => invoke<Profile[]>("list_profiles"),
  saveProfile: (profile: Profile, password?: string) =>
    invoke<Profile>("save_profile", { profile, password: password ?? null }),
  deleteProfile: (id: string) => invoke<void>("delete_profile", { id }),

  connect: (id: string) => invoke<string>("connect", { id }),
  disconnect: (id: string) => invoke<void>("disconnect", { id }),
  listSchemas: (id: string) => invoke<string[]>("list_schemas", { id }),
  listTables: (id: string, schema: string) =>
    invoke<TableInfo[]>("list_tables", { id, schema }),
  listColumns: (id: string, schema: string, table: string) =>
    invoke<ColumnInfo[]>("list_columns", { id, schema, table }),
  runQuery: (id: string, sql: string) =>
    invoke<QueryResult[]>("run_query", { id, sql }),

  ptySpawn: (program: string, args: string[], cols: number, rows: number, cwd?: string) =>
    invoke<string>("pty_spawn", { program, args, cwd: cwd ?? null, cols, rows }),
  ptyWrite: (id: string, data: string) => invoke<void>("pty_write", { id, data }),
  ptyResize: (id: string, cols: number, rows: number) =>
    invoke<void>("pty_resize", { id, cols, rows }),
  ptyKill: (id: string) => invoke<void>("pty_kill", { id }),
};

export const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;
