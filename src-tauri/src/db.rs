//! PostgreSQL connections and queries.
//!
//! Queries use the simple query protocol, so every value comes back as text:
//! that is what a grid shows anyway, and it works for every Postgres type
//! without per-type decoding.

use crate::profiles;
use crate::ssh;
use crate::settings::{self, SettingsState};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use tokio::sync::Mutex;
use tokio_postgres::{Client, NoTls, SimpleQueryMessage};

#[derive(Default)]
pub struct DbState {
    clients: Mutex<HashMap<String, Arc<Client>>>,
}

async fn client(state: &DbState, id: &str) -> Result<Arc<Client>, String> {
    state
        .clients
        .lock()
        .await
        .get(id)
        .cloned()
        .ok_or_else(|| "Conexão não está aberta".to_string())
}

impl DbState {
    pub async fn is_open(&self, id: &str) -> bool {
        self.clients.lock().await.contains_key(id)
    }
}

/// Returns the open client for `id`, opening it with the stored password if
/// needed (used by the MCP server, which can't prompt for one).
pub async fn ensure_client(app: &AppHandle, id: &str) -> Result<Arc<Client>, String> {
    let state = app.state::<DbState>();
    if let Ok(c) = client(&state, id).await {
        return Ok(c);
    }
    let profile = profiles::load(app)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or("Conexão não encontrada")?;
    if !profile.save_password {
        return Err(format!(
            "A conexão \"{}\" não salva a senha: abra-a no Kavry primeiro (clique nela na barra lateral).",
            profile.name
        ));
    }
    if profile.ssh.enabled && !profile.ssh.save_secret {
        return Err(format!(
            "A conexão \"{}\" não salva a senha do SSH: abra-a no Kavry primeiro.",
            profile.name
        ));
    }
    let (c, _, fp) = open(&profile, &profiles::password(id)?, &profiles::ssh_secret(id)?).await?;
    if let Some(fp) = fp {
        profiles::pin_host_key(app, id, &fp)?;
    }
    let c = Arc::new(c);
    state.clients.lock().await.insert(id.to_string(), c.clone());
    Ok(c)
}

#[tauri::command]
/// `password` / `ssh_secret` are only given for profiles that don't save them.
pub async fn connect(
    app: AppHandle,
    state: State<'_, DbState>,
    id: String,
    password: Option<String>,
    ssh_secret: Option<String>,
) -> Result<String, String> {
    let profile = profiles::load(&app)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or("Perfil não encontrado")?;
    let password = match password {
        Some(p) => p,
        None => profiles::password(&id)?,
    };
    let ssh_secret = match ssh_secret {
        Some(s) => s,
        None => profiles::ssh_secret(&id)?,
    };
    let (client, version, fingerprint) = open(&profile, &password, &ssh_secret).await?;
    if let Some(fp) = fingerprint {
        profiles::pin_host_key(&app, &id, &fp)?;
    }
    state.clients.lock().await.insert(id, Arc::new(client));
    Ok(version)
}

/// Opens a connection (through SSH when enabled) and reads the server
/// version. Also returns the SSH host key fingerprint, when a tunnel was used.
async fn open(
    profile: &profiles::Profile,
    password: &str,
    ssh_secret: &str,
) -> Result<(Client, String, Option<String>), String> {
    let mut cfg = tokio_postgres::Config::new();
    cfg.host(&profile.host)
        .port(profile.port)
        .dbname(&profile.database)
        .user(&profile.user)
        .application_name("kavry")
        .connect_timeout(Duration::from_secs(10));
    if !password.is_empty() {
        cfg.password(password);
    }

    let (client, fingerprint) = if profile.ssh.enabled {
        let t = ssh::open(&profile.ssh, ssh_secret, &profile.host, profile.port).await?;
        let (client, connection) = cfg.connect_raw(t.stream, NoTls).await.map_err(|e| friendly_error(&e))?;
        let session = t.session;
        tokio::spawn(async move {
            // The SSH session must outlive the Postgres connection it carries.
            let _session = session;
            if let Err(e) = connection.await {
                eprintln!("postgres connection error: {e}");
            }
        });
        (client, Some(t.fingerprint))
    } else {
        let (client, connection) = cfg.connect(NoTls).await.map_err(|e| friendly_error(&e))?;
        tokio::spawn(async move {
            if let Err(e) = connection.await {
                eprintln!("postgres connection error: {e}");
            }
        });
        (client, None)
    };

    let version = client
        .query_one("select version()", &[])
        .await
        .map(|r| r.get::<_, String>(0))
        .unwrap_or_default();
    Ok((client, version, fingerprint))
}

/// Postgres errors carry the useful part in the DB error; keep it short.
fn friendly_error(e: &tokio_postgres::Error) -> String {
    match e.as_db_error() {
        Some(db) => format!("{} ({})", db.message(), db.code().code()),
        None => e.to_string(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    version: String,
    elapsed_ms: u128,
    /// SSH host key seen, so the form can pin it on save.
    ssh_host_key: Option<String>,
}

/// Tries a connection without saving or keeping it. `password: None` uses
/// the one stored for this profile (editing without retyping it).
#[tauri::command]
pub async fn test_connection(
    profile: profiles::Profile,
    password: Option<String>,
    ssh_secret: Option<String>,
) -> Result<TestResult, String> {
    let password = match password {
        Some(p) => p,
        None if !profile.id.is_empty() => profiles::password(&profile.id)?,
        None => String::new(),
    };
    let ssh_secret = match ssh_secret {
        Some(s) => s,
        None if !profile.id.is_empty() => profiles::ssh_secret(&profile.id)?,
        None => String::new(),
    };
    let start = Instant::now();
    let (_client, version, ssh_host_key) = open(&profile, &password, &ssh_secret).await?;
    Ok(TestResult { version, elapsed_ms: start.elapsed().as_millis(), ssh_host_key })
}

#[tauri::command]
pub async fn disconnect(state: State<'_, DbState>, id: String) -> Result<(), String> {
    state.clients.lock().await.remove(&id);
    Ok(())
}

#[tauri::command]
pub async fn list_schemas(state: State<'_, DbState>, id: String) -> Result<Vec<String>, String> {
    schemas(&*client(&state, &id).await?).await
}

pub async fn schemas(c: &Client) -> Result<Vec<String>, String> {
    let rows = c
        .query(
            "select nspname from pg_namespace
             where nspname not like 'pg\\_%' and nspname <> 'information_schema'
             order by nspname",
            &[],
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(rows.iter().map(|r| r.get(0)).collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableInfo {
    pub name: String,
    pub kind: String,
}

#[tauri::command]
pub async fn list_tables(
    state: State<'_, DbState>,
    id: String,
    schema: String,
) -> Result<Vec<TableInfo>, String> {
    tables(&*client(&state, &id).await?, &schema).await
}

pub async fn tables(c: &Client, schema: &str) -> Result<Vec<TableInfo>, String> {
    let rows = c
        .query(
            "select c.relname,
                    case c.relkind when 'r' then 'table' when 'p' then 'table'
                         when 'v' then 'view' when 'm' then 'matview'
                         when 'f' then 'foreign' end
             from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = $1 and c.relkind in ('r','p','v','m','f')
             order by c.relname",
            &[&schema.to_string()],
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|r| TableInfo { name: r.get(0), kind: r.get(1) })
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnInfo {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
}

#[tauri::command]
pub async fn list_columns(
    state: State<'_, DbState>,
    id: String,
    schema: String,
    table: String,
) -> Result<Vec<ColumnInfo>, String> {
    columns(&*client(&state, &id).await?, &schema, &table).await
}

pub async fn columns(c: &Client, schema: &str, table: &str) -> Result<Vec<ColumnInfo>, String> {
    let rows = c
        .query(
            "select a.attname, format_type(a.atttypid, a.atttypmod), not a.attnotnull
             from pg_attribute a
             join pg_class c on c.oid = a.attrelid
             join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped
             order by a.attnum",
            &[&schema.to_string(), &table.to_string()],
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|r| ColumnInfo { name: r.get(0), data_type: r.get(1), nullable: r.get(2) })
        .collect())
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Option<String>>>,
    /// Rows affected / returned, from the server's command tag.
    pub row_count: u64,
    pub truncated: bool,
    pub elapsed_ms: u128,
}

#[tauri::command]
pub async fn run_query(
    app: AppHandle,
    state: State<'_, DbState>,
    settings: State<'_, SettingsState>,
    id: String,
    sql: String,
) -> Result<Vec<QueryResult>, String> {
    let c = client(&state, &id).await?;
    let max_rows = settings::current(&app, &settings).editor.max_rows;
    execute(&app, &c, &id, &sql, max_rows, false).await
}

/// Prefixed to read-only scripts. The script goes to the server as a single
/// simple-query message, which Postgres runs as one implicit transaction, so
/// this makes the *server* refuse any write (`SELECT ... INTO`, `nextval`,
/// functions that write, `FOR UPDATE`...). `is_read_only` already rejects
/// BEGIN/COMMIT/SET, so the script cannot leave this transaction. Being one
/// message, nothing else sent on the shared client can land inside it, and a
/// failure rolls it back by itself.
const READ_ONLY_PREFIX: &str = "SET TRANSACTION READ ONLY;\n";

/// Runs a script on `c`, enforcing the timeout and read-only mode.
/// Read-only applies to production connections and whenever `read_only` is set
/// (e.g. the MCP `run_query` tool).
pub async fn execute(
    app: &AppHandle,
    c: &Client,
    id: &str,
    sql: &str,
    max_rows: usize,
    read_only: bool,
) -> Result<Vec<QueryResult>, String> {
    let cfg = settings::current(app, &app.state::<SettingsState>()).editor;
    let production = profiles::load(app)?
        .iter()
        .any(|p| p.id == id && p.production);
    let read_only = read_only || production;
    if read_only && !is_read_only(sql) {
        return Err(if production {
            "Conexão marcada como produção: apenas consultas de leitura são permitidas.".into()
        } else {
            "Apenas consultas de leitura são permitidas aqui.".into()
        });
    }
    let script = if read_only { format!("{READ_ONLY_PREFIX}{sql}") } else { sql.to_string() };
    let script = script.as_str();

    let start = Instant::now();
    let messages = if cfg.query_timeout_secs == 0 {
        c.simple_query(script).await
    } else {
        let limit = Duration::from_secs(cfg.query_timeout_secs);
        match tokio::time::timeout(limit, c.simple_query(script)).await {
            Ok(r) => r,
            Err(_) => {
                // Stop the query on the server too, not just stop waiting.
                let _ = c.cancel_token().cancel_query(NoTls).await;
                return Err(format!(
                    "Tempo limite de {}s excedido; consulta cancelada.",
                    cfg.query_timeout_secs
                ));
            }
        }
    }
    .map_err(|e| read_only_error(friendly_error(&e), production))?;
    let elapsed_ms = start.elapsed().as_millis();
    // Drop the CommandComplete of our own `SET TRANSACTION`.
    let mut skip_complete = read_only;

    // One QueryResult per statement in the script.
    let mut results = Vec::new();
    let mut current = QueryResult::default();
    for msg in messages {
        match msg {
            SimpleQueryMessage::RowDescription(cols) => {
                current.columns = cols.iter().map(|c| c.name().to_string()).collect();
            }
            SimpleQueryMessage::Row(row) => {
                if current.columns.is_empty() {
                    current.columns = row.columns().iter().map(|c| c.name().to_string()).collect();
                }
                if current.rows.len() < max_rows {
                    current
                        .rows
                        .push((0..row.len()).map(|i| row.get(i).map(str::to_string)).collect());
                } else {
                    current.truncated = true;
                }
            }
            SimpleQueryMessage::CommandComplete(_) if skip_complete => {
                skip_complete = false;
            }
            SimpleQueryMessage::CommandComplete(n) => {
                current.row_count = n;
                current.elapsed_ms = elapsed_ms;
                results.push(std::mem::take(&mut current));
            }
            _ => {}
        }
    }
    Ok(results)
}

/// Friendlier message when the server refuses a write in read-only mode.
fn read_only_error(msg: String, production: bool) -> String {
    if msg.contains("read-only transaction") || msg.contains("transação somente leitura") {
        let why = if production { "conexão de produção" } else { "modo somente leitura" };
        format!("Bloqueado pelo servidor ({why}): o comando tenta alterar dados. {msg}")
    } else {
        msg
    }
}

/// First-line text check, before the server-side read-only transaction (the
/// real guarantee). Every statement must start with a read-only keyword; this
/// also keeps BEGIN/COMMIT/SET out so the script can't escape the transaction.
pub fn is_read_only(sql: &str) -> bool {
    const READ: [&str; 6] = ["select", "with", "show", "explain", "table", "values"];
    split_statements(sql).iter().all(|s| {
        let s = s.to_lowercase();
        let words: Vec<&str> = s
            .split(|c: char| !(c.is_alphanumeric() || c == '_'))
            .filter(|w| !w.is_empty())
            .collect();
        let first = words.first().copied().unwrap_or("");
        let has = |w: &str| words.contains(&w);
        // `with ... delete/insert/update/merge` and `explain analyze` can write.
        READ.contains(&first)
            && !(first == "with" && (has("delete") || has("insert") || has("update") || has("merge")))
            && !(first == "explain" && has("analyze"))
    })
}

/// Splits a script into statements with comments and string/identifier
/// contents removed (literals become empty `''`), so a `;` or keyword inside a
/// string or comment does not fool `is_read_only`. Understands `'...'`
/// (incl. E'..\''), `"..."`, `$tag$...$tag$`, `-- ...` and nested `/* */`.
pub fn split_statements(sql: &str) -> Vec<String> {
    let c: Vec<char> = sql.chars().collect();
    let (mut out, mut cur, mut i) = (Vec::new(), String::new(), 0);
    let flush = |cur: &mut String, out: &mut Vec<String>| {
        let t = cur.trim();
        if !t.is_empty() {
            out.push(t.to_string());
        }
        cur.clear();
    };
    while i < c.len() {
        match c[i] {
            ';' => {
                flush(&mut cur, &mut out);
                i += 1;
            }
            '-' if c.get(i + 1) == Some(&'-') => {
                while i < c.len() && c[i] != '\n' {
                    i += 1;
                }
                cur.push(' ');
            }
            '/' if c.get(i + 1) == Some(&'*') => {
                let mut depth = 0;
                while i < c.len() {
                    if c[i] == '/' && c.get(i + 1) == Some(&'*') {
                        depth += 1;
                        i += 2;
                    } else if c[i] == '*' && c.get(i + 1) == Some(&'/') {
                        depth -= 1;
                        i += 2;
                        if depth == 0 {
                            break;
                        }
                    } else {
                        i += 1;
                    }
                }
                cur.push(' ');
            }
            q @ ('\'' | '"') => {
                // E'..' strings allow backslash escapes.
                let backslash = q == '\'' && i > 0 && matches!(c[i - 1], 'e' | 'E');
                i += 1;
                while i < c.len() {
                    if backslash && c[i] == '\\' {
                        i += 2;
                    } else if c[i] == q {
                        if c.get(i + 1) == Some(&q) {
                            i += 2; // doubled quote
                        } else {
                            i += 1;
                            break;
                        }
                    } else {
                        i += 1;
                    }
                }
                cur.push(q);
                cur.push(q);
            }
            '$' => {
                // $tag$ ... $tag$ (tag may be empty); `$1` params are not quotes.
                let mut j = i + 1;
                while j < c.len() && (c[j].is_alphanumeric() || c[j] == '_') {
                    j += 1;
                }
                let starts_digit = c.get(i + 1).is_some_and(|ch| ch.is_ascii_digit());
                if j < c.len() && c[j] == '$' && !starts_digit {
                    let tag: String = c[i..=j].iter().collect();
                    let rest: String = c[j + 1..].iter().collect();
                    let body_len = rest.find(&tag).map(|p| rest[..p].chars().count());
                    i = match body_len {
                        Some(n) => j + 1 + n + tag.chars().count(),
                        None => c.len(),
                    };
                    cur.push_str("''");
                } else {
                    cur.push('$');
                    i += 1;
                }
            }
            ch => {
                cur.push(ch);
                i += 1;
            }
        }
    }
    flush(&mut cur, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aceita_leituras() {
        for sql in [
            "select 1",
            "SELECT * FROM t; select 2;",
            "-- comentário\nselect 1",
            "/* a /* aninhado */ b */ select 1",
            "with x as (select 1) select * from x",
            "explain select 1",
            "show search_path",
            "table clientes",
            "values (1), (2)",
            "select 'delete; drop table t'",
            "select $$ ; update t set a = 1 $$",
            "select $f$ ; insert $f$ as x",
            "select E'it\\'s; delete' ",
            "select * from t where a = $1",
            "select deleted_at, updated_by from t", // palavras parecidas
            "",
        ] {
            assert!(is_read_only(sql), "deveria aceitar: {sql}");
        }
    }

    #[test]
    fn recusa_escritas() {
        for sql in [
            "update t set a = 1",
            "select 1; delete from t",
            "select 1 /* ; */; drop table t",
            "select 'x'; insert into t values (1)",
            "with d as (delete from t returning *) select * from d",
            "explain analyze delete from t",
            "begin; select 1",
            "commit",
            "set default_transaction_read_only = off",
            "set session characteristics as transaction read write",
            "select 1;\n-- só comentário\ntruncate t",
            "select $$ ; $$; drop table t",
            "copy t to '/tmp/x'",
            "do $$ begin delete from t; end $$",
        ] {
            assert!(!is_read_only(sql), "deveria recusar: {sql}");
        }
    }

    #[test]
    fn separa_comandos() {
        assert_eq!(split_statements("select ';'; select 2 -- ; x\n"), vec!["select ''", "select 2"]);
        assert_eq!(split_statements(";;  ;"), Vec::<String>::new());
    }
}
