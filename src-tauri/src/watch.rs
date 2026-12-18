//! Live reload: watch an opened folder and tell its window when Markdown files change.
//! Uses the system's file events (FSEvents on macOS, ReadDirectoryChangesW on Windows,
//! inotify on Linux) through the `notify` crate.

use crate::{files, history, AppState};
use notify::event::{EventKind, ModifyKind};
use notify::{RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::PathBuf;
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

fn handle(app: &AppHandle, label: &str, id: u32, root: &PathBuf, batch: Vec<notify::Result<notify::Event>>) {
    let state = app.state::<AppState>();
    // Files opened on purpose that the listing leaves out (inside node_modules, say, or not
    // Markdown) still reload.
    let mut extra: Option<Vec<String>> = None;
    let mut opened_on_purpose = |rel: &str| {
        extra
            .get_or_insert_with(|| {
                let wins = state.windows.lock().unwrap();
                wins.get(label).and_then(|w| w.roots.iter().find(|r| r.id == id)).map(|r| r.extra.clone()).unwrap_or_default()
            })
            .iter()
            .any(|e| e == rel)
    };
    let mut changed = BTreeSet::new();
    let mut tree_may_change = false;
    for ev in batch.into_iter().flatten() {
        let structural = matches!(
            ev.kind,
            EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_)) | EventKind::Any
        );
        for path in ev.paths {
            let Some(rel) = files::rel_of(root, &path) else { continue };
            if rel.is_empty() || files::is_temp(&rel) || (files::skipped(&rel) && !opened_on_purpose(&rel)) {
                continue;
            }
            if structural && (files::is_md(&rel) || path.is_dir() || !path.exists()) {
                tree_may_change = true;
            }
            if files::is_md(&rel) || opened_on_purpose(&rel) {
                changed.insert(rel);
            }
        }
    }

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
