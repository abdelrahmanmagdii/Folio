//! Live reload: watch an opened folder and tell its window when Markdown files change.
//! Uses the system's file events (FSEvents on macOS, ReadDirectoryChangesW on Windows,
//! inotify on Linux) through the `notify` crate.

use crate::{files, history, AppState};
use notify::event::{EventKind, ModifyKind};
use notify::{RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, serde::Serialize)]
struct Change {
    root: u32,
    path: String,
}

/// Starts watching. Dropping the returned watcher stops it, and its thread ends.
pub fn start(app: AppHandle, label: String, id: u32, root: PathBuf, single: bool) -> Option<notify::RecommendedWatcher> {
    let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
    let mut watcher = notify::recommended_watcher(tx).ok()?;
    let mode = if single { RecursiveMode::NonRecursive } else { RecursiveMode::Recursive };
    watcher.watch(&root, mode).ok()?;

    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            // Collect a short burst of events (editors often write a file in several steps).
            let mut batch = vec![first];
            let until = Instant::now() + Duration::from_millis(90);
            loop {
                let left = until.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    break;
                }
                match rx.recv_timeout(left) {
                    Ok(e) => batch.push(e),
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            handle(&app, &label, id, &root, batch);
        }
    });
    Some(watcher)
}

/// Also watch (or stop watching) one more folder with the same watcher: a subfolder opened in
/// the sidebar under a file opened on its own. Only that folder itself, nothing below it.
pub fn also(watcher: Option<&mut notify::RecommendedWatcher>, dir: &Path, on: bool) {
    let Some(w) = watcher else { return };
    let _ = if on { w.watch(dir, RecursiveMode::NonRecursive) } else { w.unwatch(dir) };
}

fn handle(app: &AppHandle, label: &str, id: u32, root: &PathBuf, batch: Vec<notify::Result<notify::Event>>) {
    let mut changed = BTreeSet::new();
    let mut tree_may_change = false;
    for ev in batch.into_iter().flatten() {
        let structural = matches!(
            ev.kind,
            EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_)) | EventKind::Any
        );
        for path in ev.paths {
            let Some(rel) = files::rel_of(root, &path) else { continue };
            if rel.is_empty() || files::skipped(&rel) || files::is_temp(&rel) {
                continue;
            }
            if structural && (files::is_md(&rel) || path.is_dir() || !path.exists()) {
                tree_may_change = true;
            }
            if files::is_md(&rel) {
                changed.insert(rel);
            }
        }
    }

    let state = app.state::<AppState>();
    let mut dropped = Vec::new(); // files no longer listed: a folder holding them may have gone
    if tree_may_change {
        let mut wins = state.windows.lock().unwrap();
        if let Some(r) = wins.get_mut(label).and_then(|w| w.roots.iter_mut().find(|r| r.id == id)) {
            let before = r.files.clone();
            if r.relist() {
                dropped = before.into_iter().filter(|f| !r.files.contains(f)).collect();
                let _ = app.emit_to(label, "folio:tree", serde_json::json!({ "root": id }));
            }
        }
    }
    // Version history: a copy of each new content, and a note of each file that's gone.
    if let Some(base) = history::base(app) {
        let store = history::Store::for_folder(&base, root);
        let mut any = false;
        for rel in changed.iter().chain(dropped.iter()) {
            any |= history::take(&store, root, rel, false);
        }
        if any {
            history::prune_soon(&store);
        }
    }
    for path in changed {
        let _ = app.emit_to(label, "folio:change", Change { root: id, path });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// Does a change to `file` reach the watcher soon?
    fn hears(rx: &mpsc::Receiver<notify::Result<notify::Event>>, file: &Path) -> bool {
        while rx.try_recv().is_ok() {}
        fs::write(file, format!("{:?}", Instant::now())).unwrap();
        let until = Instant::now() + Duration::from_millis(1500);
        while let Ok(ev) = rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
            if ev.is_ok_and(|e| e.paths.iter().any(|p| p.ends_with(file.file_name().unwrap()))) {
                return true;
            }
        }
        false
    }

    #[test]
    fn an_opened_subfolder_is_watched_and_a_closed_one_is_not() {
        let root = std::env::temp_dir().join(format!("folio-test-watch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("sub")).unwrap();
        let root = dunce::canonicalize(&root).unwrap();
        fs::write(root.join("a.md"), "x").unwrap();
        fs::write(root.join("sub/b.md"), "x").unwrap();

        let (tx, rx) = mpsc::channel();
        let mut w = notify::recommended_watcher(tx).unwrap();
        w.watch(&root, RecursiveMode::NonRecursive).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        assert!(hears(&rx, &root.join("a.md")));
        assert!(!hears(&rx, &root.join("sub/b.md")), "a subfolder isn't watched until it's opened");

        also(Some(&mut w), &root.join("sub"), true);
        std::thread::sleep(Duration::from_millis(300));
        assert!(hears(&rx, &root.join("sub/b.md")));
        assert!(hears(&rx, &root.join("a.md")), "the folder itself is still watched");

        also(Some(&mut w), &root.join("sub"), false);
        std::thread::sleep(Duration::from_millis(300));
        assert!(!hears(&rx, &root.join("sub/b.md")));
        let _ = fs::remove_dir_all(&root);
    }
}
