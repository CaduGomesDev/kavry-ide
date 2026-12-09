//! Sign in with Google, using the OAuth 2.0 flow for desktop apps:
//! the browser opens Google's consent page, Google redirects to a one-shot
//! HTTP server on 127.0.0.1, and we exchange the code (with PKCE) for the
//! user's profile. Only the profile is kept (name, e-mail, picture), in
//! `google-account.json` in the app data folder; no tokens are stored.
//!
//! The OAuth client comes from the environment, at run time or at build time:
//! `KAVRY_GOOGLE_CLIENT_ID` and `KAVRY_GOOGLE_CLIENT_SECRET`
//! (Google Cloud Console → Credentials → OAuth client ID → "Desktop app").

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, time::Duration};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GoogleAccount {
    name: Option<String>,
    email: String,
    picture: Option<String>,
}

fn client() -> Option<(String, String)> {
    let get = |name: &str, built: Option<&'static str>| {
        std::env::var(name).ok().or(built.map(Into::into)).filter(|v| !v.trim().is_empty())
    };
    Some((
        get("KAVRY_GOOGLE_CLIENT_ID", option_env!("KAVRY_GOOGLE_CLIENT_ID"))?,
        get("KAVRY_GOOGLE_CLIENT_SECRET", option_env!("KAVRY_GOOGLE_CLIENT_SECRET"))?,
    ))
}

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("google-account.json"))
}

/// Whether a Google OAuth client is configured in this build.
#[tauri::command]
pub fn google_configured() -> bool {
    client().is_some()
}

/// The Google account last signed in, if any.
#[tauri::command]
pub fn google_account(app: AppHandle) -> Option<GoogleAccount> {
    let raw = fs::read_to_string(path(&app).ok()?).ok()?;
    serde_json::from_str(&raw).ok()
}

#[tauri::command]
pub fn google_logout(app: AppHandle) -> Result<(), String> {
    match fs::remove_file(path(&app)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

fn query_param(url: &str, key: &str) -> Option<String> {
    let q = url.split_once('?')?.1;
    q.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == key).then(|| percent_decode(v))
    })
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => {
                let hex = std::str::from_utf8(&b[i + 1..i + 3]).ok();
                match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    Some(v) => { out.push(v); i += 3; continue; }
                    None => out.push(b'%'),
                }
            }
            b'+' => out.push(b' '),
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn percent_encode(s: &str) -> String {
    s.bytes()
        .map(|c| match c {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (c as char).to_string(),
            _ => format!("%{c:02X}"),
        })
        .collect()
}

const DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Kavry</title>\
<body style=\"font-family:Segoe UI,sans-serif;background:#17110C;color:#FFF7F0;display:grid;place-items:center;height:100vh;margin:0\">\
<div style=text-align:center><h2>Pronto!</h2><p style=color:#A8978A>Você já pode fechar esta aba e voltar ao Kavry.</p></div>";

/// Runs the whole sign-in; resolves when the user finishes in the browser
/// (or after 5 minutes).
#[tauri::command]
pub async fn google_login(app: AppHandle) -> Result<GoogleAccount, String> {
    let (client_id, client_secret) =
        client().ok_or("Login com Google não configurado (KAVRY_GOOGLE_CLIENT_ID).")?;
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let server = tiny_http::Server::http("127.0.0.1:0").map_err(|e| e.to_string())?;
        let port = server.server_addr().to_ip().ok_or("porta local indisponível")?.port();
        let redirect = format!("http://127.0.0.1:{port}");

        let verifier = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        let challenge = URL_SAFE_NO_PAD.encode(ring::digest::digest(&ring::digest::SHA256, verifier.as_bytes()));
        let state = uuid::Uuid::new_v4().simple().to_string();

        let url = format!(
            "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code\
             &scope={}&code_challenge={challenge}&code_challenge_method=S256&state={state}&prompt=select_account",
            percent_encode(&client_id),
            percent_encode(&redirect),
            percent_encode("openid email profile"),
        );
        app2.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())?;

        let code = loop {
            let req = server
                .recv_timeout(Duration::from_secs(300))
                .map_err(|e| e.to_string())?
                .ok_or("Tempo esgotado esperando o login do Google.")?;
            let u = req.url().to_string();
            if query_param(&u, "state").as_deref() != Some(state.as_str()) {
                let _ = req.respond(tiny_http::Response::empty(404));
                continue; // favicon or stray request
            }
            let html = tiny_http::Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap();
            let _ = req.respond(tiny_http::Response::from_string(DONE_PAGE).with_header(html));
            if let Some(err) = query_param(&u, "error") {
                return Err(if err == "access_denied" { "Login com Google cancelado.".into() } else { err });
            }
            break query_param(&u, "code").ok_or("Resposta do Google sem código.")?;
        };

        let token: serde_json::Value = ureq::post("https://oauth2.googleapis.com/token")
            .send_form(&[
                ("client_id", client_id.as_str()),
                ("client_secret", client_secret.as_str()),
                ("code", code.as_str()),
                ("code_verifier", verifier.as_str()),
                ("grant_type", "authorization_code"),
                ("redirect_uri", redirect.as_str()),
            ])
            .map_err(|e| format!("Falha ao trocar o código do Google: {e}"))?
            .into_json()
            .map_err(|e| e.to_string())?;
        let access = token["access_token"].as_str().ok_or("Google não devolveu token.")?;

        let info: serde_json::Value = ureq::get("https://openidconnect.googleapis.com/v1/userinfo")
            .set("Authorization", &format!("Bearer {access}"))
            .call()
            .map_err(|e| format!("Falha ao ler o perfil do Google: {e}"))?
            .into_json()
            .map_err(|e| e.to_string())?;
        let account = GoogleAccount {
            name: info["name"].as_str().map(Into::into),
            email: info["email"].as_str().ok_or("Conta Google sem e-mail.")?.into(),
            picture: info["picture"].as_str().map(Into::into),
        };
        fs::write(path(&app2)?, serde_json::to_string(&account).unwrap()).map_err(|e| e.to_string())?;
        Ok(account)
    })
    .await
    .map_err(|e| e.to_string())?
}
