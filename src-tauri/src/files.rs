//! Reading and writing files the user picked in a dialog (export/import).

const MAX_READ: u64 = 200 * 1024 * 1024;

#[tauri::command]
pub async fn write_text_file(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|e| format!("Não foi possível salvar {path}: {e}"))
}

#[tauri::command]
pub async fn read_text_file(path: String) -> Result<String, String> {
    let size = std::fs::metadata(&path).map_err(|e| format!("{path}: {e}"))?.len();
    if size > MAX_READ {
        return Err(format!("Arquivo grande demais ({} MB; limite 200 MB).", size / 1024 / 1024));
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
    // UTF-8 (with or without BOM); otherwise Windows-1252/Latin-1, common in Excel CSVs.
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    Ok(match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn le_utf8_bom_e_latin1() {
        let dir = std::env::temp_dir();
        let p = |n: &str| dir.join(n).to_string_lossy().to_string();
        write_text_file(p("kavry-utf8.csv"), "nome\nJosé".into()).await.unwrap();
        assert_eq!(read_text_file(p("kavry-utf8.csv")).await.unwrap(), "nome\nJosé");
        std::fs::write(p("kavry-bom.csv"), b"\xEF\xBB\xBFa;b").unwrap();
        assert_eq!(read_text_file(p("kavry-bom.csv")).await.unwrap(), "a;b");
        std::fs::write(p("kavry-latin1.csv"), b"Jos\xE9;S\xE3o").unwrap();
        assert_eq!(read_text_file(p("kavry-latin1.csv")).await.unwrap(), "José;São");
        assert!(read_text_file(p("nao-existe.csv")).await.is_err());
        for n in ["kavry-utf8.csv", "kavry-bom.csv", "kavry-latin1.csv"] {
            let _ = std::fs::remove_file(p(n));
        }
    }
}
