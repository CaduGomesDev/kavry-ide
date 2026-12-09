import { invoke } from "@tauri-apps/api/core";

export interface Profile {
  id: string;
  name: string;
  host: string;
  port: number;
  database: string;
  user: string;
  production: boolean;
  allowProductionWrites?: boolean;
  local?: boolean;
  savePassword: boolean;
  remarks: string;
  ssh: SshConfig;
  /** disable | prefer | require | verify-full */
  sslMode: string;
}

export function isProductionReadOnly(profile: Profile | undefined): boolean {
  return profile?.production === true && profile.allowProductionWrites !== true;
}

export interface SshConfig {
  enabled: boolean;
  host: string;
  port: number;
  user: string;
  auth: "password" | "key";
  keyPath: string;
  saveSecret: boolean;
  /** Pinned server key fingerprint; empty until first connect. */
  hostKey: string;
}

export const defaultSsh: SshConfig = {
  enabled: false, host: "", port: 22, user: "", auth: "password", keyPath: "", saveSecret: true, hostKey: "",
};

export interface TestResult {
  version: string;
  elapsedMs: number;
  sshHostKey: string | null;
}

export interface TableInfo {
  name: string;
  kind: "table" | "view" | "matview" | "foreign";
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  nullable: boolean;
  default: string | null;
  primaryKey: boolean;
}

export interface DbObject {
  name: string;
  kind: "function" | "procedure" | "aggregate" | "sequence" | "type" | "trigger";
  detail: string;
}

export interface QueryResult {
  columns: string[];
  rows: (string | null)[][];
  rowCount: number;
  truncated: boolean;
  elapsedMs: number;
}

export interface Settings {
  appearance: {
    theme: string; // see theme.ts
    zoom: number;
    motion: "on" | "system" | "off";
    /** Translucent window (desktop shows through). */
    glass: boolean;
    /** Percent of the surface that stays opaque, 20–100. */
    glassOpacity: number;
    /** Acrylic blur behind the window (Windows). */
    glassBlur: boolean;
    editorFontSize: number;
    terminalFontSize: number;
    fontFamily: string;
  };
  editor: {
    maxRows: number;
    queryTimeoutSecs: number;
    confirmUnsafeWrites: boolean;
  };
  agents: {
    claudeCommand: string;
    codexCommand: string;
    shell: string;
    workingDir: string;
  };
  security: {
    newConnectionsProduction: boolean;
  };
}

export interface Account {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
  email: string | null;
  createdAt: string | null;
  publicRepos: number;
}

export interface GoogleAccount {
  name: string | null;
  email: string;
  picture: string | null;
}

export interface McpInfo {
  url: string;
  configPath: string;
  addCommand: string;
  error: string | null;
}

export interface McpUiRequest {
  reqId: string;
  action: "openQuery" | "getEditor" | "confirm" | "setActive" | "activeDiagram";
  args: Record<string, unknown>;
}

export type DiagramShape = "rect" | "round" | "ellipse" | "diamond" | "cylinder" | "note" | "text";
export type DiagramColor = "default" | "accent" | "blue" | "green" | "yellow" | "red" | "purple" | "gray";

export interface DiagramNode {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  shape: DiagramShape;
  color: DiagramColor;
}

export interface DiagramEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  style: "solid" | "dashed";
  arrow: "end" | "both" | "none";
}

export interface Diagram {
  id: string;
  title: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  updatedAt: number;
}

export interface DiagramSummary {
  id: string;
  title: string;
  nodes: number;
  edges: number;
  updatedAt: number;
}

export const api = {
  diagramList: () => invoke<DiagramSummary[]>("diagram_list"),
  diagramGet: (id: string) => invoke<Diagram>("diagram_get", { id }),
  diagramSave: (diagram: Diagram) => invoke<Diagram>("diagram_save", { diagram }),
  diagramCreate: (title: string) => invoke<Diagram>("diagram_create", { title }),
  diagramDelete: (id: string) => invoke<void>("diagram_delete", { id }),

  mcpInfo: () => invoke<McpInfo>("mcp_info"),
  mcpReply: (reqId: string, result?: unknown, error?: string) =>
    invoke<void>("mcp_ui_reply", { reqId, result: result ?? null, error: error ?? null }),
  mcpSetActive: (id: string | null) => invoke<void>("mcp_set_active", { id }),

  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  setWindowGlass: (enabled: boolean, blur: boolean) => invoke<void>("set_window_glass", { enabled, blur }),
  githubAccount: () => invoke<Account | null>("github_account"),
  githubLogout: () => invoke<void>("github_logout"),
  githubLogin: () => invoke<string>("github_login"),
  googleConfigured: () => invoke<boolean>("google_configured"),
  googleAccount: () => invoke<GoogleAccount | null>("google_account"),
  googleLogin: () => invoke<GoogleAccount>("google_login"),
  googleLogout: () => invoke<void>("google_logout"),
  machineName: () => invoke<string>("machine_name"),

  listProfiles: () => invoke<Profile[]>("list_profiles"),
  saveProfile: (profile: Profile, password?: string, sshSecret?: string) =>
    invoke<Profile>("save_profile", { profile, password: password ?? null, sshSecret: sshSecret ?? null }),
  deleteProfile: (id: string) => invoke<void>("delete_profile", { id }),

  connect: (id: string, password?: string, sshSecret?: string) =>
    invoke<string>("connect", { id, password: password ?? null, sshSecret: sshSecret ?? null }),
  testConnection: (profile: Profile, password?: string, sshSecret?: string) =>
    invoke<TestResult>("test_connection", { profile, password: password ?? null, sshSecret: sshSecret ?? null }),
  disconnect: (id: string) => invoke<void>("disconnect", { id }),
  listSchemas: (id: string) => invoke<string[]>("list_schemas", { id }),
  listTables: (id: string, schema: string) =>
    invoke<TableInfo[]>("list_tables", { id, schema }),
  listColumns: (id: string, schema: string, table: string) =>
    invoke<ColumnInfo[]>("list_columns", { id, schema, table }),
  schemaCatalog: (id: string) =>
    invoke<import("./workbench/completion").CatalogTable[]>("schema_catalog", { id }),
  writeTextFile: (path: string, content: string) => invoke<void>("write_text_file", { path, content }),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  listObjects: (id: string, schema: string) => invoke<DbObject[]>("list_objects", { id, schema }),
  objectDdl: (id: string, schema: string, name: string, kind: string) =>
    invoke<string>("object_ddl", { id, schema, name, kind }),
  tableDesign: (id: string, schema: string, table: string) =>
    invoke<{
      name: string; comment: string | null; primaryKeyName: string | null; primaryKey: string[];
      columns: { name: string; dataType: string; nullable: boolean; default: string | null; comment: string | null; special: string | null }[];
      indexes: { name: string; columns: string[]; unique: boolean }[];
      otherIndexes: string[];
      foreignKeys: { name: string; columns: string[]; refSchema: string; refTable: string; refColumns: string[]; onDelete: string; onUpdate: string }[];
    }>("table_design", { id, schema, table }),
  cancelQuery: (id: string) => invoke<void>("cancel_query", { id }),
  erModel: (id: string, schema: string) =>
    invoke<{ tables: import("./workbench/erLayout").ErTable[]; relations: import("./workbench/erLayout").ErRelation[] }>("er_model", { id, schema }),
  backupDatabase: (id: string, schemas: string[], path: string, withData: boolean) =>
    invoke<{ tables: number; rows: number; bytes: number }>("backup_database", { id, schemas, path, withData }),
  restoreDatabase: (id: string, path: string) => invoke<number>("restore_database", { id, path }),
  runQuery: (id: string, sql: string, maxRows?: number) =>
    invoke<QueryResult[]>("run_query", { id, sql, maxRows: maxRows ?? null }),

  ptySpawn: (program: string, args: string[], cols: number, rows: number, cwd?: string) =>
    invoke<string>("pty_spawn", { program, args, cwd: cwd ?? null, cols, rows }),
  ptyWrite: (id: string, data: string) => invoke<void>("pty_write", { id, data }),
  ptyResize: (id: string, cols: number, rows: number) =>
    invoke<void>("pty_resize", { id, cols, rows }),
  ptyKill: (id: string) => invoke<void>("pty_kill", { id }),
};

export const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;
