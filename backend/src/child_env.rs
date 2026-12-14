//! Environment for the programs Kavry starts (agents, shells, `gh`).
//!
//! Two things differ from a terminal on Linux (and macOS):
//! - opened from the app menu, Kavry does not get the PATH built by the user's
//!   shell files (nvm, ~/.local/bin, …), so `claude` or `codex` are not found;
//! - inside an AppImage, variables such as LD_LIBRARY_PATH point to the
//!   bundled libraries and would break the programs of the system.

/// Variables to set (`Some`) or remove (`None`) in a child process.
pub type Changes = Vec<(String, Option<String>)>;

#[cfg(not(unix))]
pub fn warm_up() {}

#[cfg(not(unix))]
pub fn changes() -> Changes {
    vec![]
}

#[cfg(unix)]
pub use unix::{changes, warm_up};

#[cfg(unix)]
mod unix {
    use super::Changes;
    use std::io::{IsTerminal, Read};
    use std::process::{Command, Stdio};
    use std::sync::{mpsc, LazyLock};
    use std::time::Duration;

    const MARK: &str = "__KAVRY_PATH__";
    /// Set by the AppImage launcher for the app itself, not for other programs.
    const APPIMAGE_ONLY: [&str; 7] =
        ["APPDIR", "APPIMAGE", "ARGV0", "OWD", "GDK_BACKEND", "GTK_THEME", "PYTHONDONTWRITEBYTECODE"];

    static CHANGES: LazyLock<Changes> = LazyLock::new(|| {
        let vars: Vec<(String, String)> = std::env::vars_os()
            .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
            .collect();
        let appdir = std::env::var("APPDIR").ok().filter(|d| d.len() > 1);
        let mut out = appdir.map(|d| without_appimage(&vars, &d)).unwrap_or_default();

        // Started from a terminal: the PATH is already the user's.
        if !std::io::stdin().is_terminal() {
            if let Some(shell) = shell_path(&out) {
                let current = match out.iter().find(|(k, _)| k == "PATH") {
                    Some((_, v)) => v.clone().unwrap_or_default(),
                    None => std::env::var("PATH").unwrap_or_default(),
                };
                out.retain(|(k, _)| k != "PATH");
                out.push(("PATH".into(), Some(merge_paths(&shell, &current))));
            }
        }
        out
    });

    /// Asks the shell for its PATH in the background, so the first terminal
    /// does not wait for it.
    pub fn warm_up() {
        std::thread::spawn(|| LazyLock::force(&CHANGES));
    }

    pub fn changes() -> Changes {
        CHANGES.clone()
    }

    /// Takes what is inside `appdir` out of every variable.
    fn without_appimage(vars: &[(String, String)], appdir: &str) -> Changes {
        let inside = |p: &str| p.strip_prefix(appdir).is_some_and(|r| r.is_empty() || r.starts_with('/'));
        vars.iter()
            .filter_map(|(k, v)| {
                if APPIMAGE_ONLY.contains(&k.as_str()) {
                    return Some((k.clone(), None));
                }
                if !v.split(':').any(inside) {
                    return None;
                }
                let kept: Vec<&str> = v.split(':').filter(|p| !p.is_empty() && !inside(p)).collect();
                Some((k.clone(), (!kept.is_empty()).then(|| kept.join(":"))))
            })
            .collect()
    }

    /// PATH as an interactive login shell sees it. `None` if the shell fails
    /// or takes too long (a startup file waiting for input, for example).
    fn shell_path(env: &Changes) -> Option<String> {
        let shell = std::env::var("SHELL").ok().filter(|s| !s.is_empty())?;
        let mut cmd = Command::new(shell);
        cmd.args(["-ilc", &format!("printf '{MARK}%s{MARK}' \"$PATH\"")])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        for (key, value) in env {
            match value {
                Some(v) => cmd.env(key, v),
                None => cmd.env_remove(key),
            };
        }
        let mut child = cmd.spawn().ok()?;
        let mut stdout = child.stdout.take()?;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut text = Vec::new();
            let _ = stdout.read_to_end(&mut text);
            let _ = tx.send(String::from_utf8_lossy(&text).into_owned());
        });
        let text = rx.recv_timeout(Duration::from_secs(5)).ok();
        let _ = child.kill();
        let _ = child.wait();
        // Startup files may print too: read only what is between the marks.
        text?.split(MARK).nth(1).filter(|p| !p.is_empty()).map(Into::into)
    }

    /// `first`, then the entries of `second` that it lacks.
    fn merge_paths(first: &str, second: &str) -> String {
        let mut all: Vec<&str> = vec![];
        for p in first.split(':').chain(second.split(':')) {
            if !p.is_empty() && !all.contains(&p) {
                all.push(p);
            }
        }
        all.join(":")
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn appimage_paths_do_not_reach_children() {
            let vars = [
                ("LD_LIBRARY_PATH", "/tmp/.mount_k/usr/lib"),
                ("XDG_DATA_DIRS", "/tmp/.mount_k/usr/share:/usr/share"),
                ("GDK_BACKEND", "x11"),
                ("HOME", "/home/ana"),
                ("OTHER", "/tmp/.mount_k2/x"),
            ]
            .map(|(k, v)| (k.to_string(), v.to_string()));
            assert_eq!(
                without_appimage(&vars, "/tmp/.mount_k"),
                vec![
                    ("LD_LIBRARY_PATH".into(), None),
                    ("XDG_DATA_DIRS".into(), Some("/usr/share".into())),
                    ("GDK_BACKEND".into(), None),
                ]
            );
        }

        #[test]
        fn shell_path_comes_first_without_repeats() {
            assert_eq!(merge_paths("/home/ana/.local/bin:/usr/bin", "/usr/bin:/snap/bin:"), "/home/ana/.local/bin:/usr/bin:/snap/bin");
        }
    }
}
