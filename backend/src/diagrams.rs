//! Free-form diagrams (boxes and arrows) that both the user and an agent
//! connected through MCP can see and draw. Each diagram is a JSON file in
//! `<app data>/diagrams/`. Agent changes are announced to the UI with the
//! `diagram://changed` event so open panels redraw live.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

pub const SHAPES: &[&str] = &["rect", "round", "ellipse", "diamond", "cylinder", "note", "text"];
pub const COLORS: &[&str] = &["default", "accent", "blue", "green", "yellow", "red", "purple", "gray"];

const NODE_W: f64 = 160.0;
const NODE_H: f64 = 64.0;
const GAP_RANK: f64 = 90.0;
const GAP_ITEM: f64 = 40.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default = "node_w")]
    pub w: f64,
    #[serde(default = "node_h")]
    pub h: f64,
    #[serde(default = "rect")]
    pub shape: String,
    #[serde(default = "default_color")]
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edge {
    pub id: String,
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub label: String,
    /// solid | dashed
    #[serde(default = "solid")]
    pub style: String,
    /// end | both | none
    #[serde(default = "end")]
    pub arrow: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagram {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub nodes: Vec<Node>,
    #[serde(default)]
    pub edges: Vec<Edge>,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramSummary {
    pub id: String,
    pub title: String,
    pub nodes: usize,
    pub edges: usize,
    pub updated_at: u64,
}

fn node_w() -> f64 { NODE_W }
fn node_h() -> f64 { NODE_H }
fn rect() -> String { "rect".into() }
fn default_color() -> String { "default".into() }
fn solid() -> String { "solid".into() }
fn end() -> String { "end".into() }

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

// ---------------------------------------------------------------- storage

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("diagrams");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn file(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("Id de diagrama inválido: {id}"));
    }
    Ok(dir(app)?.join(format!("{id}.json")))
}

pub fn list(app: &AppHandle) -> Result<Vec<DiagramSummary>, String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir(app)?).map_err(|e| e.to_string())?.flatten() {
        let Ok(text) = fs::read_to_string(entry.path()) else { continue };
        let Ok(d) = serde_json::from_str::<Diagram>(&text) else { continue };
        out.push(DiagramSummary {
            id: d.id, title: d.title, nodes: d.nodes.len(), edges: d.edges.len(), updated_at: d.updated_at,
        });
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

pub fn load(app: &AppHandle, id: &str) -> Result<Diagram, String> {
    let text = fs::read_to_string(file(app, id)?).map_err(|_| format!("Diagrama \"{id}\" não encontrado."))?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

pub fn store(app: &AppHandle, d: &mut Diagram) -> Result<(), String> {
    sanitize(d);
    d.updated_at = now();
    let text = serde_json::to_string_pretty(d).map_err(|e| e.to_string())?;
    fs::write(file(app, &d.id)?, text).map_err(|e| e.to_string())
}

/// Finds a diagram by id or (case-insensitive) title.
pub fn find(app: &AppHandle, want: &str) -> Result<Diagram, String> {
    if valid_id(want) {
        if let Ok(d) = load(app, want) {
            return Ok(d);
        }
    }
    let hit = list(app)?.into_iter().find(|s| s.title.eq_ignore_ascii_case(want.trim()));
    match hit {
        Some(s) => load(app, &s.id),
        None => Err(format!("Diagrama \"{want}\" não encontrado. Use list_diagrams.")),
    }
}

pub fn new_id() -> String {
    format!("d{}", &uuid::Uuid::new_v4().simple().to_string()[..10])
}

/// Tells open panels that a diagram changed outside of them.
pub fn announce(app: &AppHandle, id: &str, open: bool) {
    let _ = app.emit("diagram://changed", json!({ "id": id, "open": open }));
}

/// Drops edges to missing nodes and normalizes unknown shapes/colors.
fn sanitize(d: &mut Diagram) {
    let mut seen = HashSet::new();
    d.nodes.retain(|n| seen.insert(n.id.clone()));
    for n in &mut d.nodes {
        if !SHAPES.contains(&n.shape.as_str()) { n.shape = rect(); }
        if !COLORS.contains(&n.color.as_str()) { n.color = default_color(); }
        n.w = n.w.clamp(40.0, 1200.0);
        n.h = n.h.clamp(24.0, 800.0);
    }
    let ids: HashSet<&str> = d.nodes.iter().map(|n| n.id.as_str()).collect();
    d.edges.retain(|e| ids.contains(e.from.as_str()) && ids.contains(e.to.as_str()));
    let mut seen = HashSet::new();
    d.edges.retain(|e| seen.insert(e.id.clone()));
    for e in &mut d.edges {
        if e.style != "dashed" { e.style = solid(); }
        if !["end", "both", "none"].contains(&e.arrow.as_str()) { e.arrow = end(); }
    }
}

// ---------------------------------------------------------------- layout

/// Places the nodes in `todo` in layers following the edges (sources first).
/// `direction` is "LR" (left to right) or "TB" (top to bottom). Nodes already
/// placed stay where they are; new ones go after them.
pub fn layout(d: &mut Diagram, todo: &HashSet<String>, direction: &str) {
    if todo.is_empty() {
        return;
    }
    let lr = direction.eq_ignore_ascii_case("LR");
    let ids: Vec<String> = d.nodes.iter().filter(|n| todo.contains(&n.id)).map(|n| n.id.clone()).collect();

    // Longest-path ranks over the edges between the nodes to place (cycles ignored).
    let mut indeg: HashMap<&str, usize> = ids.iter().map(|i| (i.as_str(), 0)).collect();
    let mut out: HashMap<&str, Vec<&str>> = HashMap::new();
    for e in &d.edges {
        if e.from != e.to && indeg.contains_key(e.from.as_str()) && indeg.contains_key(e.to.as_str()) {
            out.entry(e.from.as_str()).or_default().push(e.to.as_str());
            *indeg.get_mut(e.to.as_str()).unwrap() += 1;
        }
    }
    let mut rank: HashMap<&str, usize> = HashMap::new();
    let mut queue: VecDeque<&str> = ids.iter().map(String::as_str).filter(|i| indeg[*i] == 0).collect();
    let mut left = indeg.clone();
    while let Some(n) = queue.pop_front() {
        let r = *rank.entry(n).or_insert(0);
        for &m in out.get(n).map(Vec::as_slice).unwrap_or(&[]) {
            let e = rank.entry(m).or_insert(0);
            *e = (*e).max(r + 1);
            let l = left.get_mut(m).unwrap();
            *l -= 1;
            if *l == 0 { queue.push_back(m); }
        }
    }
    // Nodes only reachable through a cycle never get queued: first layer.
    for id in &ids {
        rank.entry(id.as_str()).or_insert(0);
    }

    let mut layers: Vec<Vec<String>> = Vec::new();
    for id in &ids {
        let r = rank[id.as_str()];
        if layers.len() <= r { layers.resize(r + 1, Vec::new()); }
        layers[r].push(id.clone());
    }

    // Start below (TB) or to the right of (LR) what is already on the board.
    let placed: Vec<&Node> = d.nodes.iter().filter(|n| !todo.contains(&n.id)).collect();
    let (ox, oy) = if placed.is_empty() {
        (0.0, 0.0)
    } else if lr {
        (0.0, placed.iter().map(|n| n.y + n.h).fold(f64::MIN, f64::max) + GAP_RANK)
    } else {
        (placed.iter().map(|n| n.x + n.w).fold(f64::MIN, f64::max) + GAP_RANK, 0.0)
    };

    let size: HashMap<String, (f64, f64)> = d.nodes.iter().map(|n| (n.id.clone(), (n.w, n.h))).collect();
    let mut pos: HashMap<String, (f64, f64)> = HashMap::new();
    let breadth = |l: &Vec<String>| -> f64 {
        l.iter().map(|i| if lr { size[i].1 } else { size[i].0 }).sum::<f64>() + GAP_ITEM * (l.len().saturating_sub(1)) as f64
    };
    let widest = layers.iter().map(breadth).fold(0.0, f64::max);
    let mut along = 0.0;
    for layer in &layers {
        let depth = layer.iter().map(|i| if lr { size[i].0 } else { size[i].1 }).fold(0.0, f64::max);
        let mut across = (widest - breadth(layer)) / 2.0;
        for id in layer {
            let (w, h) = size[id];
            let p = if lr {
                (ox + along + (depth - w) / 2.0, oy + across)
            } else {
                (ox + across, oy + along + (depth - h) / 2.0)
            };
            pos.insert(id.clone(), p);
            across += if lr { h } else { w } + GAP_ITEM;
        }
        along += depth + GAP_RANK;
    }
    for n in &mut d.nodes {
        if let Some(&(x, y)) = pos.get(&n.id) {
            n.x = x.round();
            n.y = y.round();
        }
    }
}

// ---------------------------------------------------------------- agent edits

fn str_of<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str)
}

/// Builds a node from agent input. Returns whether it came with a position.
fn node_from(v: &Value) -> Result<(Node, bool), String> {
    let id = str_of(v, "id").filter(|s| !s.trim().is_empty()).ok_or("Todo nó precisa de `id`.")?;
    let label = str_of(v, "label").unwrap_or(id);
    let has_pos = v.get("x").and_then(Value::as_f64).is_some() && v.get("y").and_then(Value::as_f64).is_some();
    let lines = label.lines().count().max(1) as f64;
    let longest = label.lines().map(|l| l.chars().count()).max().unwrap_or(0) as f64;
    let node = Node {
        id: id.trim().to_string(),
        label: label.to_string(),
        x: v.get("x").and_then(Value::as_f64).unwrap_or(0.0),
        y: v.get("y").and_then(Value::as_f64).unwrap_or(0.0),
        w: v.get("w").and_then(Value::as_f64).unwrap_or((longest * 7.5 + 32.0).max(NODE_W)),
        h: v.get("h").and_then(Value::as_f64).unwrap_or((lines * 18.0 + 28.0).max(NODE_H)),
        shape: str_of(v, "shape").unwrap_or("rect").to_string(),
        color: str_of(v, "color").unwrap_or("default").to_string(),
    };
    Ok((node, has_pos))
}

fn edge_from(v: &Value, d: &Diagram) -> Result<Edge, String> {
    let from = str_of(v, "from").ok_or("Toda aresta precisa de `from`.")?;
    let to = str_of(v, "to").ok_or("Toda aresta precisa de `to`.")?;
    for n in [from, to] {
        if !d.nodes.iter().any(|x| x.id == n) {
            return Err(format!("A aresta {from} → {to} cita o nó \"{n}\", que não existe."));
        }
    }
    let id = match str_of(v, "id").filter(|s| !s.trim().is_empty()) {
        Some(id) => id.to_string(),
        None => {
            let mut i = d.edges.len() + 1;
            while d.edges.iter().any(|e| e.id == format!("e{i}")) { i += 1; }
            format!("e{i}")
        }
    };
    Ok(Edge {
        id,
        from: from.into(),
        to: to.into(),
        label: str_of(v, "label").unwrap_or("").into(),
        style: str_of(v, "style").unwrap_or("solid").into(),
        arrow: str_of(v, "arrow").unwrap_or("end").into(),
    })
}

fn items<'a>(args: &'a Value, key: &str) -> &'a [Value] {
    args.get(key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// Applies an agent's changes to `d`: adds/updates/removes nodes and edges,
/// then lays out the new nodes that came without a position.
pub fn apply(d: &mut Diagram, args: &Value) -> Result<(), String> {
    if let Some(t) = str_of(args, "title").filter(|t| !t.trim().is_empty()) {
        d.title = t.trim().to_string();
    }
    for id in items(args, "remove_nodes").iter().filter_map(Value::as_str) {
        d.nodes.retain(|n| n.id != id);
        d.edges.retain(|e| e.from != id && e.to != id);
    }
    for id in items(args, "remove_edges").iter().filter_map(Value::as_str) {
        d.edges.retain(|e| e.id != id);
    }
    let mut todo = HashSet::new();
    for v in items(args, "nodes") {
        let (node, has_pos) = node_from(v)?;
        if let Some(existing) = d.nodes.iter_mut().find(|n| n.id == node.id) {
            // Update: only the fields that were given.
            if v.get("label").is_some() { existing.label = node.label; }
            if v.get("shape").is_some() { existing.shape = node.shape; }
            if v.get("color").is_some() { existing.color = node.color; }
            if v.get("w").is_some() { existing.w = node.w; }
            if v.get("h").is_some() { existing.h = node.h; }
            if has_pos { existing.x = node.x; existing.y = node.y; }
        } else {
            if !has_pos { todo.insert(node.id.clone()); }
            d.nodes.push(node);
        }
    }
    for v in items(args, "edges") {
        let e = edge_from(v, d)?;
        if let Some(existing) = d.edges.iter_mut().find(|x| x.id == e.id) {
            *existing = e;
        } else {
            d.edges.push(e);
        }
    }
    let direction = str_of(args, "direction").unwrap_or("TB");
    if args.get("relayout").and_then(Value::as_bool) == Some(true) {
        todo = d.nodes.iter().map(|n| n.id.clone()).collect();
    }
    layout(d, &todo, direction);
    Ok(())
}

/// A compact text view of a diagram for the agent.
pub fn describe(d: &Diagram) -> String {
    let mut out = format!("# {} (id={})\n\n## Nós ({})\n", d.title, d.id, d.nodes.len());
    for n in &d.nodes {
        out += &format!(
            "- {} | \"{}\" | {} {} | x={} y={} w={} h={}\n",
            n.id, n.label.replace('\n', "\\n"), n.shape, n.color, n.x, n.y, n.w, n.h
        );
    }
    out += &format!("\n## Arestas ({})\n", d.edges.len());
    for e in &d.edges {
        out += &format!(
            "- {} | {} → {}{}{}{}\n",
            e.id, e.from, e.to,
            if e.label.is_empty() { String::new() } else { format!(" | \"{}\"", e.label) },
            if e.style == "dashed" { " | tracejada" } else { "" },
            match e.arrow.as_str() { "both" => " | seta dupla", "none" => " | sem seta", _ => "" },
        );
    }
    out
}

// ---------------------------------------------------------------- commands

#[tauri::command]
pub fn diagram_list(app: AppHandle) -> Result<Vec<DiagramSummary>, String> {
    list(&app)
}

#[tauri::command]
pub fn diagram_get(app: AppHandle, id: String) -> Result<Diagram, String> {
    load(&app, &id)
}

#[tauri::command]
pub fn diagram_save(app: AppHandle, mut diagram: Diagram) -> Result<Diagram, String> {
    store(&app, &mut diagram)?;
    Ok(diagram)
}

#[tauri::command]
pub fn diagram_create(app: AppHandle, title: String) -> Result<Diagram, String> {
    let mut d = Diagram { id: new_id(), title, nodes: vec![], edges: vec![], updated_at: 0 };
    store(&app, &mut d)?;
    Ok(d)
}

#[tauri::command]
pub fn diagram_delete(app: AppHandle, id: String) -> Result<(), String> {
    fs::remove_file(file(&app, &id)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty() -> Diagram {
        Diagram { id: "t".into(), title: "T".into(), nodes: vec![], edges: vec![], updated_at: 0 }
    }

    #[test]
    fn lays_out_in_layers_and_patches() {
        let mut d = empty();
        apply(&mut d, &json!({
            "nodes": [{ "id": "a" }, { "id": "b", "shape": "cylinder" }, { "id": "c", "label": "C\nline 2" }],
            "edges": [{ "from": "a", "to": "b" }, { "from": "a", "to": "c", "label": "x" }]
        })).unwrap();
        let y = |id: &str| d.nodes.iter().find(|n| n.id == id).unwrap().y;
        assert!(y("b") > y("a") && y("c") > y("a"));
        assert_eq!(d.edges.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["e1", "e2"]);

        // Update keeps the position; removing a node drops its edges.
        let ax = d.nodes[0].x;
        apply(&mut d, &json!({ "nodes": [{ "id": "a", "color": "red" }], "remove_nodes": ["c"] })).unwrap();
        assert_eq!(d.nodes[0].color, "red");
        assert_eq!(d.nodes[0].x, ax);
        assert_eq!(d.edges.len(), 1);

        // Edges must reference existing nodes.
        assert!(apply(&mut d, &json!({ "edges": [{ "from": "a", "to": "zz" }] })).is_err());
    }

    #[test]
    fn cycles_do_not_hang() {
        let mut d = empty();
        apply(&mut d, &json!({
            "nodes": [{ "id": "a" }, { "id": "b" }],
            "edges": [{ "from": "a", "to": "b" }, { "from": "b", "to": "a" }],
            "direction": "LR"
        })).unwrap();
        assert_eq!(d.nodes.len(), 2);
    }
}
