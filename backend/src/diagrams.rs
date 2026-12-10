//! Diagrams (Excalidraw boards) that both the user and an agent connected
//! through MCP can see and draw. Each diagram is a JSON file in
//! `<app data>/diagrams/` holding the Excalidraw elements. Agents think in
//! boxes and arrows (`Diagram`: nodes + edges); the elements are converted
//! to/from that graph here. Agent changes are announced to the UI with the
//! `diagram://changed` event so open panels redraw live.
//!
//! What an agent writes is stored in Excalidraw's "skeleton" format
//! (`skeleton: true`); the panel turns it into full elements and saves again.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

pub const SHAPES: &[&str] = &["rect", "round", "ellipse", "diamond", "cylinder", "note", "text"];
pub const COLORS: &[&str] = &["default", "accent", "blue", "green", "yellow", "red", "purple", "gray"];

/// (name, stroke, background): the Excalidraw palette, which also reads well on the dark theme.
const PALETTE: &[(&str, &str, &str)] = &[
    ("default", "#1e1e1e", "transparent"),
    ("accent", "#c2255c", "#fcc2d7"),
    ("blue", "#1971c2", "#a5d8ff"),
    ("green", "#2f9e44", "#b2f2bb"),
    ("yellow", "#e67700", "#ffec99"),
    ("red", "#e03131", "#ffc9c9"),
    ("purple", "#9c36b5", "#eebefa"),
    ("gray", "#868e96", "#dee2e6"),
];

const NODE_W: f64 = 160.0;
const NODE_H: f64 = 64.0;
const GAP_RANK: f64 = 90.0;
const GAP_ITEM: f64 = 40.0;
/// Label metrics (font size 16): width per character and height per line.
const CHAR_W: f64 = 10.5;
const LINE_H: f64 = 24.0;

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

/// The box-and-arrow view of a board, as agents see it.
#[derive(Debug, Clone)]
pub struct Diagram {
    pub id: String,
    pub title: String,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

/// What is stored on disk and exchanged with the panel.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    pub id: String,
    pub title: String,
    /// Excalidraw elements (full, or skeleton when `skeleton` is set).
    #[serde(default)]
    pub elements: Vec<Value>,
    /// `elements` still need `convertToExcalidrawElements` (written by an agent).
    #[serde(default)]
    pub skeleton: bool,
    #[serde(default)]
    pub updated_at: u64,
    /// Legacy format (before Excalidraw): migrated into `elements` on load.
    #[serde(default, skip_serializing)]
    nodes: Vec<Node>,
    #[serde(default, skip_serializing)]
    edges: Vec<Edge>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramSummary {
    pub id: String,
    pub title: String,
    pub elements: usize,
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

fn is_live(e: &Value) -> bool {
    e.get("isDeleted").and_then(Value::as_bool) != Some(true)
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

pub fn parse(text: &str) -> Result<Scene, String> {
    let mut s: Scene = serde_json::from_str(text).map_err(|e| e.to_string())?;
    if s.elements.is_empty() && !s.nodes.is_empty() {
        // Diagram drawn before Excalidraw: becomes skeleton elements the panel converts.
        let mut g = Diagram {
            id: s.id.clone(),
            title: s.title.clone(),
            nodes: std::mem::take(&mut s.nodes),
            edges: std::mem::take(&mut s.edges),
        };
        sanitize(&mut g);
        s.elements = skeleton(&g);
        s.skeleton = true;
    }
    s.nodes.clear();
    s.edges.clear();
    Ok(s)
}

pub fn list(app: &AppHandle) -> Result<Vec<DiagramSummary>, String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir(app)?).map_err(|e| e.to_string())?.flatten() {
        let Ok(text) = fs::read_to_string(entry.path()) else { continue };
        let Ok(d) = parse(&text) else { continue };
        out.push(DiagramSummary {
            id: d.id,
            title: d.title,
            elements: d.elements.iter().filter(|e| is_live(e)).count(),
            updated_at: d.updated_at,
        });
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

pub fn load(app: &AppHandle, id: &str) -> Result<Scene, String> {
    let text = fs::read_to_string(file(app, id)?).map_err(|_| format!("Diagrama \"{id}\" não encontrado."))?;
    parse(&text)
}

pub fn store(app: &AppHandle, d: &mut Scene) -> Result<(), String> {
    d.elements.retain(is_live);
    d.updated_at = now();
    let text = serde_json::to_string(d).map_err(|e| e.to_string())?;
    // Write then rename: a crash mid-write must not leave a half file.
    let path = file(app, &d.id)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// Finds a diagram by id or (case-insensitive) title.
pub fn find(app: &AppHandle, want: &str) -> Result<Scene, String> {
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

pub fn new_scene(title: &str) -> Scene {
    Scene {
        id: new_id(), title: title.trim().into(), elements: vec![], skeleton: false, updated_at: 0,
        nodes: vec![], edges: vec![],
    }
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
    d.edges.retain(|e| e.from != e.to && ids.contains(e.from.as_str()) && ids.contains(e.to.as_str()));
    let mut seen = HashSet::new();
    d.edges.retain(|e| seen.insert(e.id.clone()));
    for e in &mut d.edges {
        if e.style != "dashed" { e.style = solid(); }
        if !["end", "both", "none"].contains(&e.arrow.as_str()) { e.arrow = end(); }
    }
}

// ---------------------------------------------------------------- graph <-> Excalidraw

/// Box size that fits the label (the text area inside an ellipse or diamond is smaller than its box).
fn fit_size(shape: &str, label: &str) -> (f64, f64) {
    let lines = label.lines().count().max(1) as f64;
    let longest = label.lines().map(|l| l.chars().count()).max().unwrap_or(0) as f64;
    let room = match shape { "ellipse" => 1.45, "diamond" => 2.0, _ => 1.0 };
    (((longest * CHAR_W + 40.0) * room).max(NODE_W), ((lines * LINE_H + 32.0) * room).max(NODE_H))
}

/// Point where the line from the center of a box (w × h at x, y) in direction (dx, dy) leaves its border.
fn border(shape: &str, x: f64, y: f64, w: f64, h: f64, dx: f64, dy: f64) -> (f64, f64) {
    let (a, b) = (w / 2.0, h / 2.0);
    let (cx, cy) = (x + a, y + b);
    if dx == 0.0 && dy == 0.0 {
        return (cx, cy);
    }
    let t = match shape {
        "ellipse" => 1.0 / ((dx / a).powi(2) + (dy / b).powi(2)).sqrt(),
        "diamond" => 1.0 / (dx.abs() / a + dy.abs() / b),
        _ => f64::min(if dx != 0.0 { a / dx.abs() } else { f64::INFINITY }, if dy != 0.0 { b / dy.abs() } else { f64::INFINITY }),
    };
    (cx + dx * t, cy + dy * t)
}

fn colors_of(name: &str) -> (&'static str, &'static str) {
    let c = PALETTE.iter().find(|c| c.0 == name).unwrap_or(&PALETTE[0]);
    (c.1, c.2)
}

/// Excalidraw "skeleton" elements for a graph (the panel converts them to full elements).
fn skeleton(g: &Diagram) -> Vec<Value> {
    let mut out = Vec::new();
    let by_id: HashMap<&str, &Node> = g.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    // Final size of each box: never smaller than its label needs.
    let size: HashMap<&str, (f64, f64)> = g.nodes.iter().map(|n| {
        let fit = if n.shape == "text" { (0.0, 0.0) } else { fit_size(&n.shape, &n.label) };
        (n.id.as_str(), (n.w.max(fit.0), n.h.max(fit.1)))
    }).collect();
    for n in &g.nodes {
        let (stroke, fill) = colors_of(&n.color);
        let meta = json!({ "kavry": { "shape": n.shape, "color": n.color } });
        if n.shape == "text" {
            out.push(json!({
                "id": n.id, "type": "text", "x": n.x, "y": n.y, "text": n.label, "fontSize": 16,
                "strokeColor": stroke, "customData": meta,
            }));
            continue;
        }
        let kind = match n.shape.as_str() { "ellipse" => "ellipse", "diamond" => "diamond", _ => "rectangle" };
        let (w, h) = size[n.id.as_str()];
        let mut el = json!({
            "id": n.id, "type": kind, "x": n.x, "y": n.y,
            "width": w, "height": h,
            "strokeColor": stroke, "backgroundColor": fill, "fillStyle": "solid",
            "roundness": if matches!(n.shape.as_str(), "round" | "cylinder") { json!({ "type": 3 }) } else { Value::Null },
            "strokeStyle": if n.shape == "note" { "dashed" } else { "solid" },
            "customData": meta,
        });
        if !n.label.trim().is_empty() {
            el["label"] = json!({ "text": n.label, "fontSize": 16 });
        }
        out.push(el);
    }
    for e in &g.edges {
        let (Some(a), Some(b)) = (by_id.get(e.from.as_str()), by_id.get(e.to.as_str())) else { continue };
        let ((aw, ah), (bw, bh)) = (size[a.id.as_str()], size[b.id.as_str()]);
        let (dx, dy) = ((b.x + bw / 2.0) - (a.x + aw / 2.0), (b.y + bh / 2.0) - (a.y + ah / 2.0));
        // From border to border, leaving a small gap.
        let gap = 4.0;
        let len = (dx * dx + dy * dy).sqrt().max(1.0);
        let (ux, uy) = (dx / len, dy / len);
        let p = border(&a.shape, a.x, a.y, aw, ah, dx, dy);
        let q = border(&b.shape, b.x, b.y, bw, bh, -dx, -dy);
        let (ax, ay) = (p.0 + ux * gap, p.1 + uy * gap);
        let (bx, by) = (q.0 - ux * gap, q.1 - uy * gap);
        let mut el = json!({
            "id": e.id, "type": "arrow", "x": ax, "y": ay, "width": bx - ax, "height": by - ay,
            "start": { "id": e.from }, "end": { "id": e.to },
            "strokeStyle": e.style,
            "startArrowhead": if e.arrow == "both" { json!("arrow") } else { Value::Null },
            "endArrowhead": if e.arrow == "none" { Value::Null } else { json!("arrow") },
        });
        if !e.label.trim().is_empty() {
            el["label"] = json!({ "text": e.label, "fontSize": 14 });
        }
        out.push(el);
    }
    out
}

fn num(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_f64)
}

/// Id of what an arrow end is attached to, in skeleton (`start`/`end`) or full (`startBinding`/`endBinding`) form.
fn attached(arrow: &Value, skel: &str, bind: &str) -> Option<String> {
    arrow.get(skel).and_then(|s| str_of(s, "id"))
        .or_else(|| arrow.get(bind).and_then(|b| str_of(b, "elementId")))
        .map(String::from)
}

/// Reads a board back as a graph (boxes: rectangles, ellipses, diamonds and loose texts; edges: arrows
/// attached at both ends) plus everything else on it (drawings, lines, images…), which agents leave alone.
pub fn split(scene: &Scene) -> (Diagram, Vec<Value>) {
    let live: Vec<&Value> = scene.elements.iter().filter(|e| is_live(e)).collect();
    let bound_text: HashMap<&str, &str> = live.iter()
        .filter(|e| str_of(e, "type") == Some("text"))
        .filter_map(|e| Some((str_of(e, "containerId")?, str_of(e, "text")?)))
        .collect();
    let label_of = |e: &Value, id: &str| -> String {
        e.get("label").and_then(|l| str_of(l, "text")).or_else(|| bound_text.get(id).copied()).unwrap_or("").to_string()
    };

    let mut g = Diagram { id: scene.id.clone(), title: scene.title.clone(), nodes: vec![], edges: vec![] };
    let mut used: HashSet<&str> = HashSet::new(); // element ids that became nodes/edges
    for e in &live {
        let (Some(id), Some(kind)) = (str_of(e, "id"), str_of(e, "type")) else { continue };
        let loose_text = kind == "text" && e.get("containerId").map_or(true, Value::is_null);
        if !matches!(kind, "rectangle" | "ellipse" | "diamond") && !loose_text {
            continue;
        }
        let meta = e.get("customData").and_then(|c| c.get("kavry"));
        let stroke = str_of(e, "strokeColor").unwrap_or("").to_lowercase();
        let color = meta.and_then(|m| str_of(m, "color")).map(String::from)
            .or_else(|| PALETTE.iter().find(|c| c.1 == stroke).map(|c| c.0.to_string()))
            .unwrap_or_else(default_color);
        let rounded = e.get("roundness").map_or(false, |r| !r.is_null());
        let shape = meta.and_then(|m| str_of(m, "shape")).map(String::from).unwrap_or_else(|| match kind {
            "ellipse" => "ellipse".into(),
            "diamond" => "diamond".into(),
            "text" => "text".into(),
            _ if rounded => "round".into(),
            _ => rect(),
        });
        let label = if loose_text { str_of(e, "text").unwrap_or("").to_string() } else { label_of(e, id) };
        g.nodes.push(Node {
            id: id.into(), label, x: num(e, "x").unwrap_or(0.0).round(), y: num(e, "y").unwrap_or(0.0).round(),
            w: num(e, "width").unwrap_or(NODE_W).round(), h: num(e, "height").unwrap_or(NODE_H).round(),
            shape, color,
        });
        used.insert(id);
    }
    let node_ids: HashSet<String> = g.nodes.iter().map(|n| n.id.clone()).collect();
    for e in &live {
        let (Some(id), Some("arrow")) = (str_of(e, "id"), str_of(e, "type")) else { continue };
        let (Some(a), Some(b)) = (attached(e, "start", "startBinding"), attached(e, "end", "endBinding")) else { continue };
        if a == b || !node_ids.contains(&a) || !node_ids.contains(&b) {
            continue;
        }
        let head = |k: &str| e.get(k).map_or(false, |h| !h.is_null());
        let (start, finish) = (head("startArrowhead"), head("endArrowhead"));
        // An arrow with a head only at its start points to `a`: same as `b → a`.
        let (from, to, arrow) = match (start, finish) {
            (true, true) => (a, b, "both"),
            (true, false) => (b, a, "end"),
            (false, true) => (a, b, "end"),
            (false, false) => (a, b, "none"),
        };
        g.edges.push(Edge {
            id: id.into(), from, to, label: label_of(e, id),
            style: if str_of(e, "strokeStyle") == Some("dashed") { "dashed".into() } else { solid() },
            arrow: arrow.into(),
        });
        used.insert(id);
    }
    let others = live.into_iter()
        .filter(|e| {
            let own = str_of(e, "id").map_or(false, |i| used.contains(i));
            let label = str_of(e, "containerId").map_or(false, |c| used.contains(c));
            !own && !label
        })
        .cloned()
        .collect();
    (g, others)
}

/// Applies an agent's changes to a board: graph edits, keeping the rest of the drawing.
pub fn apply_scene(scene: &mut Scene, args: &Value) -> Result<(), String> {
    let (mut g, others) = split(scene);
    apply(&mut g, args)?;
    sanitize(&mut g);
    scene.title = g.title.clone();
    scene.elements = others.into_iter().chain(skeleton(&g)).collect();
    scene.skeleton = true;
    Ok(())
}

/// A compact text view of a board for the agent.
pub fn describe_scene(scene: &Scene) -> String {
    let (g, others) = split(scene);
    let mut out = describe(&g);
    if !others.is_empty() {
        out += &format!("\n(+ {} elemento(s) desenhados à mão, linhas ou imagens que não são caixas/setas; update_diagram não mexe neles.)\n", others.len());
    }
    out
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
    let shape = str_of(v, "shape").unwrap_or("rect");
    let (fit_w, fit_h) = if shape == "text" { (NODE_W, NODE_H) } else { fit_size(shape, label) };
    let node = Node {
        id: id.trim().to_string(),
        label: label.to_string(),
        x: v.get("x").and_then(Value::as_f64).unwrap_or(0.0),
        y: v.get("y").and_then(Value::as_f64).unwrap_or(0.0),
        w: v.get("w").and_then(Value::as_f64).unwrap_or(fit_w),
        h: v.get("h").and_then(Value::as_f64).unwrap_or(fit_h),
        shape: shape.to_string(),
        color: str_of(v, "color").unwrap_or("default").to_string(),
    };
    Ok((node, has_pos))
}

fn edge_from(v: &Value, d: &Diagram) -> Result<Edge, String> {
    let from = str_of(v, "from").ok_or("Toda aresta precisa de `from`.")?;
    let to = str_of(v, "to").ok_or("Toda aresta precisa de `to`.")?;
    if from == to {
        return Err(format!("A aresta {from} → {to} liga o nó a ele mesmo, o que não é suportado."));
    }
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
pub fn diagram_get(app: AppHandle, id: String) -> Result<Scene, String> {
    load(&app, &id)
}

#[tauri::command]
pub fn diagram_save(app: AppHandle, mut diagram: Scene) -> Result<Scene, String> {
    store(&app, &mut diagram)?;
    Ok(diagram)
}

#[tauri::command]
pub fn diagram_create(app: AppHandle, title: String) -> Result<Scene, String> {
    let mut d = new_scene(&title);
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
        Diagram { id: "t".into(), title: "T".into(), nodes: vec![], edges: vec![] }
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

        // Edges must reference existing nodes, and not loop onto themselves.
        assert!(apply(&mut d, &json!({ "edges": [{ "from": "a", "to": "zz" }] })).is_err());
        assert!(apply(&mut d, &json!({ "edges": [{ "from": "a", "to": "a" }] })).is_err());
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

    #[test]
    fn scene_round_trips_through_skeleton() {
        let mut s = new_scene("Fluxo");
        apply_scene(&mut s, &json!({
            "nodes": [
                { "id": "api", "label": "API", "color": "green" },
                { "id": "db", "label": "Banco", "shape": "cylinder", "color": "blue" },
                { "id": "dec", "shape": "diamond" }
            ],
            "edges": [{ "from": "api", "to": "db", "label": "SQL", "style": "dashed", "arrow": "both" }, { "from": "dec", "to": "api" }]
        })).unwrap();
        assert!(s.skeleton);
        let (g, others) = split(&s);
        assert!(others.is_empty());
        assert_eq!(g.nodes.len(), 3);
        let db = g.nodes.iter().find(|n| n.id == "db").unwrap();
        assert_eq!((db.shape.as_str(), db.color.as_str(), db.label.as_str()), ("cylinder", "blue", "Banco"));
        let e = g.edges.iter().find(|e| e.from == "api").unwrap();
        assert_eq!((e.label.as_str(), e.style.as_str(), e.arrow.as_str()), ("SQL", "dashed", "both"));
        assert!(describe_scene(&s).contains("API"));

        // Updating again keeps the positions the user (or the layout) gave.
        let before = g.nodes.iter().find(|n| n.id == "api").unwrap().clone();
        apply_scene(&mut s, &json!({ "nodes": [{ "id": "api", "label": "API v2" }] })).unwrap();
        let (g, _) = split(&s);
        let api = g.nodes.iter().find(|n| n.id == "api").unwrap();
        assert_eq!((api.x, api.y, api.label.as_str()), (before.x, before.y, "API v2"));
    }

    #[test]
    fn reads_full_excalidraw_elements() {
        // What the panel saves after converting: bound texts and arrow bindings.
        let s: Scene = serde_json::from_value(json!({
            "id": "x", "title": "Y", "skeleton": false,
            "elements": [
                { "id": "r1", "type": "rectangle", "x": 10, "y": 20, "width": 100, "height": 50, "strokeColor": "#2f9e44", "roundness": { "type": 3 } },
                { "id": "t1", "type": "text", "containerId": "r1", "text": "Serviço", "x": 12, "y": 22 },
                { "id": "r2", "type": "ellipse", "x": 10, "y": 200, "width": 100, "height": 50, "strokeColor": "#1e1e1e" },
                { "id": "a1", "type": "arrow", "x": 60, "y": 70, "startBinding": { "elementId": "r1" }, "endBinding": { "elementId": "r2" },
                  "startArrowhead": null, "endArrowhead": "arrow", "strokeStyle": "dashed" },
                { "id": "t2", "type": "text", "containerId": "a1", "text": "chama" },
                { "id": "f1", "type": "freedraw", "x": 0, "y": 0 },
                { "id": "gone", "type": "rectangle", "isDeleted": true }
            ]
        })).unwrap();
        let (g, others) = split(&s);
        assert_eq!(g.nodes.len(), 2);
        assert_eq!((g.nodes[0].label.as_str(), g.nodes[0].shape.as_str(), g.nodes[0].color.as_str()), ("Serviço", "round", "green"));
        assert_eq!(g.edges.len(), 1);
        assert_eq!((g.edges[0].label.as_str(), g.edges[0].style.as_str()), ("chama", "dashed"));
        // Only the freehand drawing is left outside the graph.
        assert_eq!(others.len(), 1);
    }

    #[test]
    fn migrates_the_old_format() {
        let s = parse(r#"{ "id": "old", "title": "Velho", "updatedAt": 5,
            "nodes": [{ "id": "a", "label": "A", "x": 0, "y": 0 }, { "id": "b", "label": "B", "x": 0, "y": 150 }],
            "edges": [{ "id": "e1", "from": "a", "to": "b" }] }"#).unwrap();
        assert!(s.skeleton);
        let (g, _) = split(&s);
        assert_eq!((g.nodes.len(), g.edges.len()), (2, 1));
    }
}
