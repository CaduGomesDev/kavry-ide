//! PostgreSQL connections and queries.
//!
//! Queries use the simple query protocol, so every value comes back as text:
//! that is what a grid shows anyway, and it works for every Postgres type
//! without per-type decoding.

use crate::profiles;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, State};
use tokio::sync::Mutex;
use tokio_postgres::{Client, NoTls, SimpleQueryMessage};

/// Hard cap on rows sent to the UI per statement.
const MAX_ROWS: usize = 10_000;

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

#[tauri::command]
pub async fn connect(app: AppHandle, state: State<'_, DbState>, id: String) -> Result<String, String> {
    let profile = profiles::load(&app)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or("Perfil não encontrado")?;
    let password = profiles::password(&id)?;

    let mut cfg = tokio_postgres::Config::new();
    cfg.host(&profile.host)
        .port(profile.port)
        .dbname(&profile.database)
        .user(&profile.user)
        .application_name("kavry")
        .connect_timeout(std::time::Duration::from_secs(10));
    if !password.is_empty() {
        cfg.password(password);
    }

    let (client, connection) = cfg.connect(NoTls).await.map_err(|e| e.to_string())?;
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
    state.clients.lock().await.insert(id, Arc::new(client));
    Ok(version)
}

#[tauri::command]
pub async fn disconnect(state: State<'_, DbState>, id: String) -> Result<(), String> {
    state.clients.lock().await.remove(&id);
    Ok(())
}

#[tauri::command]
pub async fn list_schemas(state: State<'_, DbState>, id: String) -> Result<Vec<String>, String> {
    let c = client(&state, &id).await?;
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
    name: String,
    kind: String,
}

#[tauri::command]
pub async fn list_tables(
    state: State<'_, DbState>,
    id: String,
    schema: String,
) -> Result<Vec<TableInfo>, String> {
    let c = client(&state, &id).await?;
    let rows = c
        .query(
            "select c.relname,
                    case c.relkind when 'r' then 'table' when 'p' then 'table'
                         when 'v' then 'view' when 'm' then 'matview'
                         when 'f' then 'foreign' end
             from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = $1 and c.relkind in ('r','p','v','m','f')
             order by c.relname",
            &[&schema],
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
    name: String,
    data_type: String,
    nullable: bool,
}

#[tauri::command]
pub async fn list_columns(
    state: State<'_, DbState>,
    id: String,
    schema: String,
    table: String,
) -> Result<Vec<ColumnInfo>, String> {
    let c = client(&state, &id).await?;
    let rows = c
        .query(
            "select a.attname, format_type(a.atttypid, a.atttypmod), not a.attnotnull
             from pg_attribute a
             join pg_class c on c.oid = a.attrelid
             join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped
             order by a.attnum",
            &[&schema, &table],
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
    columns: Vec<String>,
    rows: Vec<Vec<Option<String>>>,
    /// Rows affected / returned, from the server's command tag.
    row_count: u64,
    truncated: bool,
    elapsed_ms: u128,
}

#[tauri::command]
pub async fn run_query(
    app: AppHandle,
    state: State<'_, DbState>,
    id: String,
    sql: String,
) -> Result<Vec<QueryResult>, String> {
    let production = profiles::load(&app)?
        .iter()
        .any(|p| p.id == id && p.production);
    if production && !is_read_only(&sql) {
        return Err("Conexão marcada como produção: apenas consultas de leitura são permitidas.".into());
    }

    let c = client(&state, &id).await?;
    let start = Instant::now();
    let messages = c.simple_query(&sql).await.map_err(|e| e.to_string())?;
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
                if current.rows.len() < MAX_ROWS {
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
fn is_read_only(sql: &str) -> bool {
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
