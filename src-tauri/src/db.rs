//! PostgreSQL connections and queries.
//!
//! Queries use the simple query protocol, so every value comes back as text:
//! that is what a grid shows anyway, and it works for every Postgres type
//! without per-type decoding.

use crate::profiles;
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
    let (c, _) = open(&profile, &profiles::password(id)?).await?;
    let c = Arc::new(c);
    state.clients.lock().await.insert(id.to_string(), c.clone());
    Ok(c)
}

#[tauri::command]
/// `password` is only given for profiles that don't save it.
pub async fn connect(
    app: AppHandle,
    state: State<'_, DbState>,
    id: String,
    password: Option<String>,
) -> Result<String, String> {
    let profile = profiles::load(&app)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or("Perfil não encontrado")?;
    let password = match password {
        Some(p) => p,
        None => profiles::password(&id)?,
    };
    let (client, version) = open(&profile, &password).await?;
    state.clients.lock().await.insert(id, Arc::new(client));
    Ok(version)
}

/// Opens a connection and reads the server version.
async fn open(profile: &profiles::Profile, password: &str) -> Result<(Client, String), String> {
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

    let (client, connection) = cfg.connect(NoTls).await.map_err(|e| friendly_error(&e))?;
    tokio::spawn(async move {
        if let Err(e) = connection.await {
            eprintln!("postgres connection error: {e}");
        }
    });

    let version = client
        .query_one("select version()", &[])
        .await
        .map(|r| r.get::<_, String>(0))
        .unwrap_or_default();
    Ok((client, version))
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
}

/// Tries a connection without saving or keeping it. `password: None` uses
/// the one stored for this profile (editing without retyping it).
#[tauri::command]
pub async fn test_connection(profile: profiles::Profile, password: Option<String>) -> Result<TestResult, String> {
    let password = match password {
        Some(p) => p,
        None if !profile.id.is_empty() => profiles::password(&profile.id)?,
        None => String::new(),
    };
    let start = Instant::now();
    let (_client, version) = open(&profile, &password).await?;
    Ok(TestResult { version, elapsed_ms: start.elapsed().as_millis() })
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
    execute(&app, &c, &id, &sql, max_rows).await
}

/// Runs a script on `c`, enforcing production read-only and the timeout.
pub async fn execute(
    app: &AppHandle,
    c: &Client,
    id: &str,
    sql: &str,
    max_rows: usize,
) -> Result<Vec<QueryResult>, String> {
    let cfg = settings::current(app, &app.state::<SettingsState>()).editor;
    let production = profiles::load(app)?
        .iter()
        .any(|p| p.id == id && p.production);
    if production && !is_read_only(sql) {
        return Err("Conexão marcada como produção: apenas consultas de leitura são permitidas.".into());
    }

    let start = Instant::now();
    let messages = if cfg.query_timeout_secs == 0 {
        c.simple_query(sql).await
    } else {
        let limit = Duration::from_secs(cfg.query_timeout_secs);
        match tokio::time::timeout(limit, c.simple_query(sql)).await {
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
    .map_err(|e| friendly_error(&e))?;
    let elapsed_ms = start.elapsed().as_millis();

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

/// Conservative check: every statement must start with a read-only keyword.
pub fn is_read_only(sql: &str) -> bool {
    const READ: [&str; 6] = ["select", "with", "show", "explain", "table", "values"];
    sql.split(';')
        .map(|s| strip_comments(s).trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .all(|s| {
            let first = s.split_whitespace().next().unwrap_or("");
            // `with ... delete/insert/update` and `explain analyze` can write.
            READ.contains(&first)
                && !(first == "with" && (s.contains("delete") || s.contains("insert") || s.contains("update")))
                && !(first == "explain" && s.contains("analyze"))
        })
}

fn strip_comments(s: &str) -> String {
    s.lines()
        .map(|l| l.split("--").next().unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\n")
}
