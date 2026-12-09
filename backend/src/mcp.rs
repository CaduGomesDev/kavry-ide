//! Kavry's MCP server: lets Claude Code (and any MCP client) see and drive
//! the IDE — connections, schema, read-only queries, query tabs and the
//! editor. Streamable HTTP transport, JSON responses only, bound to
//! 127.0.0.1 and protected by a bearer token stored in the app data dir.
//!
//! Anything that changes data goes through a confirmation dialog in the UI.

use crate::db::{self, QueryResult};
use crate::diagrams;
use crate::profiles::{self, Profile};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

const PORTS: std::ops::RangeInclusive<u16> = 47821..=47830;
const DEFAULT_ROWS: usize = 200;
const PROTOCOL: &str = "2025-06-18";

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpInfo {
    url: String,
    /// JSON file for `claude --mcp-config`.
    config_path: String,
    /// `claude mcp add ...` line to register the server permanently.
    add_command: String,
    error: Option<String>,
}

#[derive(Default)]
pub struct McpState {
    info: Mutex<McpInfo>,
    active: Mutex<Option<String>>,
    pending: Mutex<HashMap<String, mpsc::Sender<Result<Value, String>>>>,
}

// ---------------------------------------------------------------- startup

pub fn start(app: AppHandle) {
    let info = match serve(app.clone()) {
        Ok(info) => info,
        Err(e) => McpInfo { error: Some(e), ..Default::default() },
    };
    *app.state::<McpState>().info.lock().unwrap() = info;
}

fn serve(app: AppHandle) -> Result<McpInfo, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let token_path = dir.join("mcp-token");
    let token = match fs::read_to_string(&token_path) {
        Ok(t) if t.trim().len() >= 32 => t.trim().to_string(),
        _ => {
            let t = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
            fs::write(&token_path, &t).map_err(|e| e.to_string())?;
            t
        }
    };

    let (server, port) = PORTS
        .clone()
        .find_map(|p| tiny_http::Server::http(("127.0.0.1", p)).ok().map(|s| (s, p)))
        .ok_or("Nenhuma porta livre entre 47821 e 47830 para o MCP")?;
    let url = format!("http://127.0.0.1:{port}/mcp");

    let config = json!({
        "mcpServers": { "kavry": {
            "type": "http",
            "url": url,
            "headers": { "Authorization": format!("Bearer {token}") }
        }}
    });
    let config_path = dir.join("mcp.json");
    fs::write(&config_path, serde_json::to_string_pretty(&config).unwrap()).map_err(|e| e.to_string())?;

    let server_token = token.clone();
    std::thread::spawn(move || {
        for req in server.incoming_requests() {
            let (app, token) = (app.clone(), server_token.clone());
            std::thread::spawn(move || handle(&app, &token, req));
        }
    });

    Ok(McpInfo {
        add_command: format!(
            "claude mcp add --transport http kavry {url} --header \"Authorization: Bearer {token}\""
        ),
        url,
        config_path: config_path.to_string_lossy().into_owned(),
        error: None,
    })
}

// ---------------------------------------------------------------- HTTP

fn handle(app: &AppHandle, token: &str, mut req: tiny_http::Request) {
    use tiny_http::{Header, Method, Response};
    let json_header = Header::from_bytes("Content-Type", "application/json").unwrap();

    if req.url().split('?').next() != Some("/mcp") {
        let _ = req.respond(Response::empty(404));
        return;
    }
    let authorized = req.headers().iter().any(|h| {
        h.field.equiv("Authorization") && h.value.as_str() == format!("Bearer {token}")
    });
    if !authorized {
        let _ = req.respond(Response::empty(401));
        return;
    }
    if *req.method() != Method::Post {
        // No server-initiated stream: we only answer requests.
        let _ = req.respond(Response::empty(405));
        return;
    }

    let mut body = String::new();
    if req.as_reader().read_to_string(&mut body).is_err() {
        let _ = req.respond(Response::empty(400));
        return;
    }
    let reply = match serde_json::from_str::<Value>(&body) {
        Ok(Value::Array(batch)) => {
            let out: Vec<Value> = batch.into_iter().filter_map(|m| dispatch(app, m)).collect();
            (!out.is_empty()).then(|| Value::Array(out))
        }
        Ok(msg) => dispatch(app, msg),
        Err(e) => Some(rpc_error(Value::Null, -32700, &format!("JSON inválido: {e}"))),
    };
    let _ = match reply {
        Some(v) => req.respond(Response::from_string(v.to_string()).with_header(json_header)),
        None => req.respond(Response::empty(202)), // notifications / responses
    };
}

fn rpc_error(id: Value, code: i32, msg: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": msg } })
}

/// Returns None for notifications (no id).
fn dispatch(app: &AppHandle, msg: Value) -> Option<Value> {
    let id = msg.get("id").cloned()?;
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or(json!({}));

    let result = match method {
        "initialize" => json!({
            "protocolVersion": params.get("protocolVersion").and_then(Value::as_str).unwrap_or(PROTOCOL),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "kavry", "version": app.package_info().version.to_string() },
            "instructions": INSTRUCTIONS,
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools() }),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("").to_string();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            let out = tauri::async_runtime::block_on(call_tool(app, &name, &args));
            match out {
                Ok(text) => json!({ "content": [{ "type": "text", "text": text }] }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
            }
        }
        _ => return Some(rpc_error(id, -32601, &format!("Método não suportado: {method}"))),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

const INSTRUCTIONS: &str = "Você está conectado ao Kavry, a IDE de PostgreSQL onde o usuário está trabalhando. \
Use estas ferramentas para ver as conexões e o schema, rodar consultas de leitura, abrir abas de consulta na IDE \
e ler o SQL que o usuário tem no editor. Sem o argumento `connection`, as ferramentas usam a conexão ativa na IDE. \
Para mostrar SQL ao usuário, prefira abrir uma aba com open_query_tab. Comandos que alteram dados (execute_sql) \
pedem confirmação ao usuário na IDE. \
Para explicar visualmente (arquitetura, fluxos, modelos, planos), desenhe um diagrama com create_diagram: ele abre na IDE \
e o usuário vê na hora. O usuário também pode desenhar e mover caixas; leia com get_diagram antes de alterar com update_diagram.";

// ---------------------------------------------------------------- tools

fn tools() -> Value {
    let conn = json!({ "type": "string", "description": "Nome ou id da conexão. Padrão: a conexão ativa na IDE." });
    let diagram = json!({ "type": "string", "description": "Id ou título do diagrama (veja list_diagrams)." });
    let direction = json!({ "type": "string", "enum": ["TB", "LR"],
        "description": "Sentido do layout automático dos nós sem posição: TB (de cima para baixo, padrão) ou LR (da esquerda para a direita)." });
    let node = json!({ "type": "object", "required": ["id"], "properties": {
        "id": { "type": "string", "description": "Id estável e curto, ex.: \"api\", \"users\"." },
        "label": { "type": "string", "description": "Texto da caixa; use \\n para quebrar linha. Padrão: o id." },
        "shape": { "type": "string", "enum": diagrams::SHAPES,
            "description": "rect (padrão), round (cantos arredondados), ellipse, diamond (decisão), cylinder (banco de dados), note (anotação), text (só texto)." },
        "color": { "type": "string", "enum": diagrams::COLORS },
        "x": { "type": "number" }, "y": { "type": "number" },
        "w": { "type": "number", "description": "Largura (padrão: cabe o texto, mínimo 160)." },
        "h": { "type": "number" } } });
    let edge = json!({ "type": "object", "required": ["from", "to"], "properties": {
        "id": { "type": "string" },
        "from": { "type": "string", "description": "Id do nó de origem." },
        "to": { "type": "string", "description": "Id do nó de destino." },
        "label": { "type": "string" },
        "style": { "type": "string", "enum": ["solid", "dashed"] },
        "arrow": { "type": "string", "enum": ["end", "both", "none"] } } });
    json!([
        {
            "name": "list_connections",
            "description": "Lista as conexões PostgreSQL salvas no Kavry, quais estão abertas, qual está ativa e quais são de produção.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "list_schemas",
            "description": "Lista os schemas de uma conexão.",
            "inputSchema": { "type": "object", "properties": { "connection": conn } }
        },
        {
            "name": "list_tables",
            "description": "Lista tabelas, views e materialized views de um schema.",
            "inputSchema": { "type": "object", "properties": {
                "schema": { "type": "string", "description": "Padrão: public" }, "connection": conn } }
        },
        {
            "name": "describe_table",
            "description": "Colunas de uma tabela: nome, tipo e se aceita NULL.",
            "inputSchema": { "type": "object", "required": ["table"], "properties": {
                "table": { "type": "string" },
                "schema": { "type": "string", "description": "Padrão: public" },
                "connection": conn } }
        },
        {
            "name": "run_query",
            "description": "Executa SQL somente leitura (SELECT, WITH, SHOW, EXPLAIN, VALUES, TABLE) e devolve as linhas. Para alterar dados use execute_sql.",
            "inputSchema": { "type": "object", "required": ["sql"], "properties": {
                "sql": { "type": "string" },
                "max_rows": { "type": "integer", "description": "Padrão 200." },
                "connection": conn } }
        },
        {
            "name": "execute_sql",
            "description": "Executa SQL que altera dados ou estrutura (INSERT, UPDATE, DELETE, DDL). O usuário precisa aprovar na IDE; conexões de produção sempre recusam.",
            "inputSchema": { "type": "object", "required": ["sql"], "properties": {
                "sql": { "type": "string" },
                "reason": { "type": "string", "description": "Por que este comando é necessário (mostrado ao usuário)." },
                "connection": conn } }
        },
        {
            "name": "open_query_tab",
            "description": "Abre uma nova aba de consulta na IDE com este SQL, opcionalmente já executando.",
            "inputSchema": { "type": "object", "required": ["sql"], "properties": {
                "sql": { "type": "string" },
                "title": { "type": "string" },
                "run": { "type": "boolean", "description": "Executar ao abrir (padrão false)." },
                "connection": conn } }
        },
        {
            "name": "get_editor",
            "description": "Devolve o SQL da aba de consulta ativa na IDE e a conexão ativa.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "set_active_connection",
            "description": "Troca a conexão ativa na IDE.",
            "inputSchema": { "type": "object", "required": ["connection"], "properties": { "connection": conn } }
        },
        {
            "name": "list_diagrams",
            "description": "Lista os diagramas (quadros de caixas e setas) salvos no Kavry.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "get_diagram",
            "description": "Lê um diagrama: nós (id, texto, forma, cor, posição, tamanho) e arestas. Inclui o que o usuário desenhou ou moveu na IDE. Sem `diagram`, lê o diagrama ativo na IDE.",
            "inputSchema": { "type": "object", "properties": { "diagram": diagram } }
        },
        {
            "name": "create_diagram",
            "description": "Cria um diagrama novo e o abre na IDE para o usuário ver. Nós sem x/y são posicionados automaticamente em camadas seguindo as setas.",
            "inputSchema": { "type": "object", "required": ["title"], "properties": {
                "title": { "type": "string" },
                "nodes": { "type": "array", "items": node },
                "edges": { "type": "array", "items": edge },
                "direction": direction } }
        },
        {
            "name": "update_diagram",
            "description": "Altera um diagrama existente; a IDE redesenha ao vivo. Em `nodes`, id existente atualiza só os campos informados e id novo adiciona. Em `edges`, id existente substitui e sem id adiciona. Remoções acontecem antes das inclusões. Leia com get_diagram antes, para não desfazer o que o usuário mudou.",
            "inputSchema": { "type": "object", "required": ["diagram"], "properties": {
                "diagram": diagram,
                "title": { "type": "string", "description": "Novo título." },
                "nodes": { "type": "array", "items": node },
                "edges": { "type": "array", "items": edge },
                "remove_nodes": { "type": "array", "items": { "type": "string" }, "description": "Ids de nós a remover (as arestas ligadas saem junto)." },
                "remove_edges": { "type": "array", "items": { "type": "string" } },
                "direction": direction,
                "relayout": { "type": "boolean", "description": "Reorganiza todos os nós automaticamente (descarta as posições atuais)." } } }
        },
        {
            "name": "open_diagram",
            "description": "Abre (ou traz para frente) um diagrama na IDE.",
            "inputSchema": { "type": "object", "required": ["diagram"], "properties": { "diagram": diagram } }
        }
    ])
}

fn arg<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str).filter(|s| !s.trim().is_empty())
}

async fn call_tool(app: &AppHandle, name: &str, args: &Value) -> Result<String, String> {
    match name {
        "list_connections" => {
            let active = app.state::<McpState>().active.lock().unwrap().clone();
            let state = app.state::<db::DbState>();
            let mut out = String::new();
            for p in profiles::load(app)? {
                let open = state.is_open(&p.id).await;
                out += &format!(
                    "- {} | id={} | {}@{}:{}/{}{}{}{}\n",
                    p.name, p.id, p.user, p.host, p.port, p.database,
                    if open { " | aberta" } else { "" },
                    if Some(&p.id) == active.as_ref() { " | ATIVA" } else { "" },
                    if p.production { " | PRODUÇÃO (somente leitura)" } else { "" },
                );
            }
            Ok(if out.is_empty() { "Nenhuma conexão cadastrada no Kavry.".into() } else { out })
        }
        "list_schemas" => {
            let p = resolve(app, args)?;
            let c = db::ensure_client(app, &p.id).await?;
            Ok(db::schemas(&c).await?.join("\n"))
        }
        "list_tables" => {
            let p = resolve(app, args)?;
            let schema = arg(args, "schema").unwrap_or("public");
            let c = db::ensure_client(app, &p.id).await?;
            let list = db::tables(&c, schema).await?;
            Ok(list.iter().map(|t| format!("{} ({})", t.name, t.kind)).collect::<Vec<_>>().join("\n"))
        }
        "describe_table" => {
            let p = resolve(app, args)?;
            let table = arg(args, "table").ok_or("Informe `table`.")?;
            let schema = arg(args, "schema").unwrap_or("public");
            let c = db::ensure_client(app, &p.id).await?;
            let cols = db::columns(&c, schema, table).await?;
            if cols.is_empty() {
                return Err(format!("Tabela {schema}.{table} não encontrada."));
            }
            Ok(cols
                .iter()
                .map(|c| format!("{} {}{}", c.name, c.data_type, if c.nullable { "" } else { " NOT NULL" }))
                .collect::<Vec<_>>()
                .join("\n"))
        }
        "run_query" => {
            let p = resolve(app, args)?;
            let sql = arg(args, "sql").ok_or("Informe `sql`.")?;
            if !db::is_read_only(sql) {
                return Err("run_query só aceita SQL de leitura. Para alterar dados use execute_sql.".into());
            }
            let max = args.get("max_rows").and_then(Value::as_u64).map(|n| n as usize).unwrap_or(DEFAULT_ROWS);
            let c = db::ensure_client(app, &p.id).await?;
            Ok(format_results(&db::execute(app, &c, &p.id, sql, max.clamp(1, 5000), true).await?))
        }
        "execute_sql" => {
            let p = resolve(app, args)?;
            let sql = arg(args, "sql").ok_or("Informe `sql`.")?;
            if p.production {
                return Err(format!("\"{}\" é uma conexão de produção: comandos de escrita são bloqueados.", p.name));
            }
            let reason = arg(args, "reason").unwrap_or("");
            let approved = ui(app, "confirm", json!({
                "title": "O agente quer alterar o banco",
                "connection": p.name, "sql": sql, "reason": reason,
            }), Duration::from_secs(300))?;
            if approved.get("approved").and_then(Value::as_bool) != Some(true) {
                return Err("O usuário recusou a execução.".into());
            }
            let c = db::ensure_client(app, &p.id).await?;
            Ok(format_results(&db::execute(app, &c, &p.id, sql, DEFAULT_ROWS, false).await?))
        }
        "open_query_tab" => {
            let sql = arg(args, "sql").ok_or("Informe `sql`.")?;
            let connection = if args.get("connection").is_some() { Some(resolve(app, args)?.id) } else { None };
            ui(app, "openQuery", json!({
                "sql": sql,
                "title": arg(args, "title"),
                "run": args.get("run").and_then(Value::as_bool).unwrap_or(false),
                "connectionId": connection,
            }), Duration::from_secs(10))?;
            Ok("Aba aberta na IDE.".into())
        }
        "get_editor" => {
            let v = ui(app, "getEditor", json!({}), Duration::from_secs(10))?;
            Ok(serde_json::to_string_pretty(&v).unwrap_or_default())
        }
        "set_active_connection" => {
            let p = resolve(app, args)?;
            ui(app, "setActive", json!({ "connectionId": p.id }), Duration::from_secs(10))?;
            Ok(format!("Conexão ativa: {}", p.name))
        }
        "list_diagrams" => {
            let list = diagrams::list(app)?;
            if list.is_empty() {
                return Ok("Nenhum diagrama ainda. Crie um com create_diagram.".into());
            }
            Ok(list
                .iter()
                .map(|d| format!("- {} | id={} | {} nó(s), {} aresta(s)", d.title, d.id, d.nodes, d.edges))
                .collect::<Vec<_>>()
                .join("\n"))
        }
        "get_diagram" => {
            let d = match arg(args, "diagram") {
                Some(want) => diagrams::find(app, want)?,
                None => {
                    let active = ui(app, "activeDiagram", json!({}), Duration::from_secs(5))
                        .ok()
                        .and_then(|v| v.get("id").and_then(Value::as_str).map(String::from));
                    match active {
                        Some(id) => diagrams::load(app, &id)?,
                        None => {
                            let first = diagrams::list(app)?.into_iter().next()
                                .ok_or("Nenhum diagrama aberto nem salvo. Crie um com create_diagram.")?;
                            diagrams::load(app, &first.id)?
                        }
                    }
                }
            };
            Ok(diagrams::describe(&d))
        }
        "create_diagram" => {
            let title = arg(args, "title").ok_or("Informe `title`.")?;
            let mut d = diagrams::Diagram {
                id: diagrams::new_id(), title: title.trim().into(), nodes: vec![], edges: vec![], updated_at: 0,
            };
            diagrams::apply(&mut d, args)?;
            diagrams::store(app, &mut d)?;
            diagrams::announce(app, &d.id, true);
            Ok(format!("Diagrama criado e aberto na IDE.\n\n{}", diagrams::describe(&d)))
        }
        "update_diagram" => {
            let want = arg(args, "diagram").ok_or("Informe `diagram`.")?;
            let mut d = diagrams::find(app, want)?;
            diagrams::apply(&mut d, args)?;
            diagrams::store(app, &mut d)?;
            diagrams::announce(app, &d.id, true);
            Ok(format!("Diagrama atualizado na IDE.\n\n{}", diagrams::describe(&d)))
        }
        "open_diagram" => {
            let want = arg(args, "diagram").ok_or("Informe `diagram`.")?;
            let d = diagrams::find(app, want)?;
            diagrams::announce(app, &d.id, true);
            Ok(format!("\"{}\" aberto na IDE.", d.title))
        }
        _ => Err(format!("Ferramenta desconhecida: {name}")),
    }
}

/// Picks the connection named in `connection`, else the active one, else the only one.
fn resolve(app: &AppHandle, args: &Value) -> Result<Profile, String> {
    let all = profiles::load(app)?;
    if let Some(want) = arg(args, "connection") {
        return all
            .into_iter()
            .find(|p| p.id == want || p.name.eq_ignore_ascii_case(want))
            .ok_or_else(|| format!("Conexão \"{want}\" não encontrada. Use list_connections."));
    }
    if let Some(active) = app.state::<McpState>().active.lock().unwrap().clone() {
        if let Some(p) = all.iter().find(|p| p.id == active) {
            return Ok(p.clone());
        }
    }
    match all.len() {
        1 => Ok(all.into_iter().next().unwrap()),
        0 => Err("Nenhuma conexão cadastrada no Kavry.".into()),
        _ => Err("Nenhuma conexão ativa na IDE: informe `connection` (veja list_connections).".into()),
    }
}

fn format_results(results: &[QueryResult]) -> String {
    let mut out = String::new();
    for (i, r) in results.iter().enumerate() {
        if results.len() > 1 {
            out += &format!("## Resultado {}\n", i + 1);
        }
        if r.columns.is_empty() {
            out += &format!("OK, {} linha(s) afetada(s) em {} ms.\n", r.row_count, r.elapsed_ms);
            continue;
        }
        out += &r.columns.join("\t");
        out += "\n";
        for row in &r.rows {
            let cells: Vec<String> = row
                .iter()
                .map(|v| v.as_deref().unwrap_or("NULL").replace(['\t', '\n'], " "))
                .collect();
            out += &cells.join("\t");
            out += "\n";
        }
        out += &format!(
            "({} linha(s){}, {} ms)\n",
            r.rows.len(),
            if r.truncated { ", resultado cortado" } else { "" },
            r.elapsed_ms
        );
    }
    out
}

// ---------------------------------------------------------------- UI bridge

/// Asks the UI to do something and waits for its answer.
fn ui(app: &AppHandle, action: &str, args: Value, timeout: Duration) -> Result<Value, String> {
    let req_id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = mpsc::channel();
    let state = app.state::<McpState>();
    state.pending.lock().unwrap().insert(req_id.clone(), tx);
    app.emit("mcp://ui-request", json!({ "reqId": req_id, "action": action, "args": args }))
        .map_err(|e| e.to_string())?;
    let out = rx.recv_timeout(timeout);
    state.pending.lock().unwrap().remove(&req_id);
    out.map_err(|_| "A IDE não respondeu a tempo.".to_string())?
}

#[tauri::command]
pub fn mcp_ui_reply(state: State<'_, McpState>, req_id: String, result: Option<Value>, error: Option<String>) {
    if let Some(tx) = state.pending.lock().unwrap().remove(&req_id) {
        let _ = tx.send(match error {
            Some(e) => Err(e),
            None => Ok(result.unwrap_or(Value::Null)),
        });
    }
}

#[tauri::command]
pub fn mcp_info(state: State<'_, McpState>) -> McpInfo {
    state.info.lock().unwrap().clone()
}

#[tauri::command]
pub fn mcp_set_active(state: State<'_, McpState>, id: Option<String>) {
    *state.active.lock().unwrap() = id;
}
