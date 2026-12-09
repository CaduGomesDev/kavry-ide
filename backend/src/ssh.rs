//! SSH tunnel for Postgres connections (like Navicat's SSH tab).
//!
//! Instead of a local port forward, Postgres talks straight through a
//! `direct-tcpip` channel: no local port is opened. The SSH session lives as
//! long as the Postgres connection that uses it.
//!
//! Host keys are pinned on first use (like OpenSSH's known_hosts): the
//! SHA-256 fingerprint is saved in the profile and a later mismatch is refused.

use russh::client::{self, Handle};
use russh::keys::{load_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::ChannelStream;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SshConfig {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub user: String,
    /// "password" | "key"
    pub auth: String,
    /// Private key file (OpenSSH or PEM format).
    pub key_path: String,
    /// Keep the SSH password / key passphrase in the OS keychain.
    pub save_secret: bool,
    /// Pinned server key fingerprint ("SHA256:..."); empty until first connect.
    pub host_key: String,
}

impl Default for SshConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            host: String::new(),
            port: 22,
            user: String::new(),
            auth: "password".into(),
            key_path: String::new(),
            save_secret: true,
            host_key: String::new(),
        }
    }
}

pub struct Verifier {
    expected: String,
    seen: Arc<Mutex<String>>,
}

impl client::Handler for Verifier {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let fp = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.fingerprint(HashAlg::Sha256).to_string(),
            PublicKeyOrCertificate::Certificate(cert) => cert.public_key().fingerprint(HashAlg::Sha256).to_string(),
        };
        *self.seen.lock().unwrap() = fp.clone();
        Ok(self.expected.is_empty() || self.expected == fp)
    }
}

/// An open tunnel: the stream to hand to Postgres, the session keeping it
/// alive, and the server's key fingerprint.
pub struct Tunnel {
    pub stream: ChannelStream<client::Msg>,
    pub session: Handle<Verifier>,
    pub fingerprint: String,
}

/// Connects to the SSH server, authenticates and opens a channel to
/// `db_host:db_port` as seen from the SSH server.
pub async fn open(cfg: &SshConfig, secret: &str, db_host: &str, db_port: u16) -> Result<Tunnel, String> {
    if cfg.host.trim().is_empty() || cfg.user.trim().is_empty() {
        return Err("SSH: informe o host e o usuário do servidor SSH.".into());
    }
    let seen = Arc::new(Mutex::new(String::new()));
    let verifier = Verifier { expected: cfg.host_key.clone(), seen: seen.clone() };
    let config = Arc::new(client::Config {
        keepalive_interval: Some(Duration::from_secs(30)),
        inactivity_timeout: None,
        ..Default::default()
    });

    let connecting = client::connect(config, (cfg.host.trim(), cfg.port), verifier);
    let mut session = match tokio::time::timeout(Duration::from_secs(15), connecting).await {
        Err(_) => return Err(format!("SSH: tempo esgotado ao conectar em {}:{}.", cfg.host, cfg.port)),
        Ok(Ok(s)) => s,
        Ok(Err(e)) => {
            let fp = seen.lock().unwrap().clone();
            if !cfg.host_key.is_empty() && !fp.is_empty() && fp != cfg.host_key {
                return Err(format!(
                    "SSH: a chave do servidor mudou!\nEsperada: {}\nRecebida: {}\nPode ser um ataque (man-in-the-middle) ou o servidor foi reinstalado. \
                     Se for esperado, limpe a chave fixada na aba SSH e teste de novo.",
                    cfg.host_key, fp
                ));
            }
            return Err(format!("SSH: falha ao conectar em {}:{}: {e}", cfg.host, cfg.port));
        }
    };

    let auth = if cfg.auth == "key" {
        if cfg.key_path.trim().is_empty() {
            return Err("SSH: informe o arquivo da chave privada.".into());
        }
        let pass = (!secret.is_empty()).then_some(secret);
        let key = load_secret_key(cfg.key_path.trim(), pass).map_err(|e| {
            format!("SSH: não foi possível ler a chave privada ({e}). Se ela tem senha, informe-a.")
        })?;
        let hash = session.best_supported_rsa_hash().await.map_err(|e| e.to_string())?.flatten();
        session
            .authenticate_publickey(cfg.user.trim(), PrivateKeyWithHashAlg::new(Arc::new(key), hash))
            .await
    } else {
        session.authenticate_password(cfg.user.trim(), secret).await
    }
    .map_err(|e| format!("SSH: erro na autenticação: {e}"))?;
    if !auth.success() {
        return Err(format!(
            "SSH: autenticação recusada para {}@{} ({}).",
            cfg.user,
            cfg.host,
            if cfg.auth == "key" { "chave" } else { "senha" }
        ));
    }

    let channel = session
        .channel_open_direct_tcpip(db_host, db_port as u32, "127.0.0.1", 0)
        .await
        .map_err(|e| {
            format!("SSH: o servidor SSH não conseguiu abrir {db_host}:{db_port} ({e}). Confira o host/porta do banco como vistos pelo servidor SSH.")
        })?;

    let fingerprint = seen.lock().unwrap().clone();
    Ok(Tunnel { stream: channel.into_stream(), session, fingerprint })
}
