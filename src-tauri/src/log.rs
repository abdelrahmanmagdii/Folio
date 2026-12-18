//! A small local log (~/Library/Logs/app.folio.reader/folio.log on macOS) of files opened and
//! errors, to diagnose problems. It records paths and errors only, never file contents.

use std::io::Write;
use tauri::{AppHandle, Manager};

const MAX: u64 = 512 * 1024;

pub fn log(app: &AppHandle, msg: impl AsRef<str>) {
    let Ok(dir) = app.path().app_log_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let p = dir.join("folio.log");
    if std::fs::metadata(&p).map(|m| m.len() > MAX).unwrap_or(false) {
        let _ = std::fs::rename(&p, dir.join("folio.old.log"));
    }
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&p) {
        let _ = writeln!(f, "{secs} {}", msg.as_ref());
    }
}
