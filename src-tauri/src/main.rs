// Folio desktop app. The interface is the same HTML/CSS/JS as the browser version (../app);
// this file gives it a native window, menus, file dialogs, and safe access to the files you open.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod history;
mod log;
mod menu;
#[cfg(target_os = "macos")]
mod open_panel;
mod recents;
mod watch;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
use std::sync::Mutex;
use tauri::http::{header, Response as HttpResponse, StatusCode};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

/// A folder open in a window. Either a workspace (`single` false: all its Markdown files are
/// listed, and it's watched to any depth), or the folder of a loose file, one outside every
/// workspace (`single`: only that folder's own files are listed and watched). A window's tabs
/// can only read and write inside its folders.
pub struct Root {
    pub id: u32,
    pub path: PathBuf,
    pub single: bool,
    /// Files opened on purpose that the listing leaves out (see files::list_markdown).
    pub extra: Vec<String>,
    pub files: Vec<String>,
    /// Watches the folder while the window has it (dropping it stops watching).
    _watcher: Option<notify::RecommendedWatcher>,
}

impl Root {
    /// Read the folder again. Returns whether what the sidebar lists has changed.
    pub fn relist(&mut self) -> bool {
        let files = files::list_markdown(&self.path, self.single, &self.extra);
        let changed = files != self.files;
        self.files = files;
        changed
    }

    /// A file opened on purpose: list it even if the listing leaves it out. Returns whether it's new.
    fn add_extra(&mut self, rel: &str) -> bool {
        if self.files.iter().any(|f| f == rel) {
            return false;
        }
        self.extra.push(rel.to_owned());
        self.files.push(rel.to_owned());
        self.files.sort();
        true
    }

    fn tree(&self) -> Tree {
        Tree { files: self.files.clone() }
    }
}

/// What the sidebar lists for a folder.
#[derive(serde::Serialize, Default)]
struct Tree {
    files: Vec<String>,
}

/// Something the page should open: a file of one of its folders, or (path None) a workspace to
/// show. `here` replaces the tab in front, when that's in the same workspace, instead of adding
/// one. `fresh`: the workspace was just added.
#[derive(serde::Serialize, Clone)]
pub struct Pending {
    root: u32,
    path: Option<String>,
    here: bool,
    fresh: bool,
}

/// A file as the page names it: one of its window's folders, and a path inside it.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
struct Spot {
    root: u32,
    path: String,
}

#[derive(Default)]
pub struct Win {
    pub roots: Vec<Root>,
    pending: Vec<Pending>,
    /// The folder of the tab in front.
    active: Option<u32>,
    /// The spaces whose remembered tabs this window has taken (a workspace, or None for the loose files).
    taken: HashSet<Option<PathBuf>>,
}

#[derive(Default)]
pub struct AppState {
    pub windows: Mutex<HashMap<String, Win>>,
    /// Windows with unsaved edits (closing them asks the page first).
    dirty: Mutex<HashSet<String>>,
    /// Windows the page has agreed to close.
    closing: Mutex<HashSet<String>>,
    next_window: AtomicUsize,
    next_root: AtomicU32,
    pub recents: Mutex<recents::Recents>,
}

impl AppState {
    /// The workspaces and recent files, read from disk the first time they're needed.
    pub fn recents(&self, app: &AppHandle) -> std::sync::MutexGuard<'_, recents::Recents> {
        let mut r = self.recents.lock().unwrap();
        if !r.loaded {
            *r = recents::Recents::load(app);
        }
        r
    }
}

type Res<T> = Result<T, String>;

/// (folder, single, files opened on purpose) of one of this window's folders.
fn root_of(state: &AppState, label: &str, id: u32) -> Res<(PathBuf, bool, Vec<String>)> {
    let wins = state.windows.lock().unwrap();
    let r = wins.get(label).and_then(|w| w.roots.iter().find(|r| r.id == id)).ok_or("That folder isn’t open in this window.")?;
    Ok((r.path.clone(), r.single, r.extra.clone()))
}

/// This window's folder for `dir` (a workspace, or a loose file's folder), opened if it isn't yet.
fn ensure_root(app: &AppHandle, w: &mut Win, label: &str, dir: &Path, single: bool) -> u32 {
    if let Some(r) = w.roots.iter().find(|r| r.path == dir && r.single == single) {
        return r.id;
    }
    let id = app.state::<AppState>().next_root.fetch_add(1, Ordering::Relaxed) + 1;
    let watcher = watch::start(app.clone(), label.to_owned(), id, dir.to_owned(), single);
    let mut r = Root { id, path: dir.to_owned(), single, extra: Vec::new(), files: Vec::new(), _watcher: watcher };
    r.relist();
    if let Some(base) = history::base(app) {
        history::take_all(base, dir.to_owned(), r.files.clone());
    }
    w.roots.push(r);
    log::log(app, format!("  new folder {id} in window {label}: {}", dir.display()));
    id
}

/* ------------------------------------------------------------ commands */

#[derive(serde::Serialize)]
struct RootInfo {
    id: u32,
    name: String,
    root: String,
    single: bool,
}

/// The folders open in this window.
#[tauri::command]
fn roots(win: WebviewWindow, state: State<AppState>) -> Vec<RootInfo> {
    let wins = state.windows.lock().unwrap();
    wins.get(win.label())
        .map(|w| {
            w.roots
                .iter()
                .map(|r| RootInfo { id: r.id, name: name_of(&r.path), root: r.path.display().to_string(), single: r.single })
                .collect()
        })
        .unwrap_or_default()
}

/// Files waiting to be opened in this window (from Finder, the Open dialog, drops…).
#[tauri::command]
fn take_pending(win: WebviewWindow, state: State<AppState>) -> Vec<Pending> {
    state.windows.lock().unwrap().get_mut(win.label()).map(|w| std::mem::take(&mut w.pending)).unwrap_or_default()
}

/// The page no longer has tabs from this folder: stop watching it.
#[tauri::command]
fn close_root(win: WebviewWindow, state: State<AppState>, root: u32) {
    if let Some(w) = state.windows.lock().unwrap().get_mut(win.label()) {
        w.roots.retain(|r| r.id != root);
        if w.active == Some(root) {
            w.active = None;
        }
    }
}

#[tauri::command]
fn list_tree(win: WebviewWindow, state: State<AppState>, root: u32) -> Res<Tree> {
    let wins = state.windows.lock().unwrap();
    Ok(wins.get(win.label()).and_then(|w| w.roots.iter().find(|r| r.id == root)).map(Root::tree).unwrap_or_default())
}

/// Lines of the folder's listed Markdown files that contain `query` (see files::search).
#[tauri::command]
async fn search_files(win: WebviewWindow, state: State<'_, AppState>, root: u32, query: String) -> Res<Vec<files::Hit>> {
    let (dir, list) = {
        let wins = state.windows.lock().unwrap();
        let r = wins.get(win.label()).and_then(|w| w.roots.iter().find(|r| r.id == root)).ok_or("That folder isn’t open in this window.")?;
        (r.path.clone(), r.files.clone())
    };
    tauri::async_runtime::spawn_blocking(move || files::search(&dir, &list, &query)).await.map_err(|e| e.to_string())
}

/// The file's bytes, preceded by its modification time (8 bytes, f64 little-endian, ms).
#[tauri::command]
async fn read_file(win: WebviewWindow, state: State<'_, AppState>, root: u32, path: String) -> Res<Response> {
    let (dir, _, extra) = root_of(&state, win.label(), root)?;
    let (data, mtime) = files::read(&dir, &path, &extra).inspect_err(|e| {
        log::log(win.app_handle(), format!("read {} in {}: {e}", path, dir.display()));
    })?;
    let mut out = Vec::with_capacity(data.len() + 8);
    out.extend_from_slice(&mtime.to_le_bytes());
    out.extend_from_slice(&data);
    Ok(Response::new(out))
}

#[tauri::command]
async fn write_file(
    win: WebviewWindow,
    state: State<'_, AppState>,
    root: u32,
    path: String,
    text: String,
    base_mtime: Option<f64>,
    force: bool,
) -> Res<serde_json::Value> {
    let (dir, _, _) = root_of(&state, win.label(), root)?;
    // Keep what's on disk before it's replaced (usually kept already, then this does nothing).
    let store = history::base(win.app_handle()).map(|b| history::Store::for_folder(&b, &dir));
    if let Some(s) = &store {
        history::take(s, &dir, &path, false);
    }
    match files::write(&dir, &path, text.as_bytes(), base_mtime, force)? {
        files::Saved::Conflict(kind) => Ok(serde_json::json!({ "conflict": kind })),
        files::Saved::Done { mtime, created } => {
            if let Some(s) = &store {
                let _ = s.record(&path, text.as_bytes(), history::now_ms(), true, &history::LIMITS);
            }
            if created {
                refresh_tree(&win, &state, root);
            }
            Ok(serde_json::json!({ "mtime": mtime }))
        }
    }
}

#[tauri::command]
async fn create_file(win: WebviewWindow, state: State<'_, AppState>, root: u32, path: String, text: String) -> Res<String> {
    let (dir, single, _) = root_of(&state, win.label(), root)?;
    let rel = files::create(&dir, single, &path, text.as_bytes())?;
    refresh_tree(&win, &state, root);
    if let Some(r) = state.windows.lock().unwrap().get_mut(win.label()).and_then(|w| w.roots.iter_mut().find(|r| r.id == root)) {
        if !r.files.contains(&rel) {
            r.files.push(rel.clone());
            r.files.sort();
        }
    }
    Ok(rel)
}

fn refresh_tree(win: &WebviewWindow, state: &AppState, root: u32) {
    if let Some(r) = state.windows.lock().unwrap().get_mut(win.label()).and_then(|w| w.roots.iter_mut().find(|r| r.id == root)) {
        r.relist();
    }
    let _ = win.emit_to(win.label(), "folio:tree", serde_json::json!({ "root": root }));
}

/// Show the Open dialog (from the page's buttons).
#[tauri::command]
fn pick(app: AppHandle, win: WebviewWindow, folder: bool) {
    show_open_dialog(&app, folder, Some(win.label().to_owned()));
}

/// Files or folders dropped onto a window.
#[tauri::command]
fn open_paths(app: AppHandle, win: WebviewWindow, paths: Vec<String>) {
    for p in paths {
        open_target(&app, PathBuf::from(p), Some(win.label()));
    }
}

/// A link in a document to a file that isn't Markdown: open it in its own app when that's
/// harmless (images, PDFs, text), otherwise show it in Finder.
#[tauri::command]
async fn open_local(app: AppHandle, win: WebviewWindow, state: State<'_, AppState>, root: u32, path: String) -> Res<()> {
    let (dir, _, _) = root_of(&state, win.label(), root)?;
    let p = files::safe_resolve(&dir, &path).ok_or("That file isn’t in the opened folder.")?;
    if !p.exists() {
        return Err("That file doesn’t exist.".into());
    }
    // A link can't smuggle in a file from outside the folder, whatever its name says.
    let p = files::resolved_inside(&dir, &p).ok_or("That file isn’t in the opened folder.")?;
    // Open in its own app only when both the link's name and the real file's name are safe types.
    let real_ok = p.file_name().and_then(|s| s.to_str()).is_some_and(files::safe_to_open);
    if p.is_file() && files::safe_to_open(&path) && real_ok {
        app.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
    } else {
        app.opener().reveal_item_in_dir(&p).map_err(|e| e.to_string())
    }
}

/// Web and email links open in the default browser or mail app.
#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Res<()> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:")) {
        return Err("Folio only opens web and email links.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn print_page(win: WebviewWindow) -> Res<()> {
    win.print().map_err(|e| e.to_string())
}

/// A yes/no question as a native sheet on the window.
#[tauri::command]
async fn ask(win: WebviewWindow, message: String, ok: String, cancel: String) -> bool {
    win.dialog()
        .message(message)
        .parent(&win)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(ok, cancel))
        .blocking_show()
}

/// Save a copy of text somewhere the user picks (for files Folio can't overwrite).
#[tauri::command]
async fn save_copy(win: WebviewWindow, name: String, text: String) -> Res<Option<String>> {
    let Some(dest) = win.dialog().file().set_parent(&win).set_file_name(name).blocking_save_file() else {
        return Ok(None);
    };
    let dest = dest.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&dest, text).map_err(|e| format!("Could not save the copy: {e}"))?;
    Ok(Some(dest.display().to_string()))
}

/// The page reports its title, whether any tab has unsaved edits, and the folder in front.
#[tauri::command]
fn doc_state(win: WebviewWindow, state: State<AppState>, title: String, dirty: bool, root: Option<u32>) {
    let _ = win.set_title(&title);
    {
        let mut d = state.dirty.lock().unwrap();
        if dirty {
            d.insert(win.label().to_owned());
        } else {
            d.remove(win.label());
        }
    }
    if let Some(w) = state.windows.lock().unwrap().get_mut(win.label()) {
        w.active = root;
    }
}

/* ------------------------------------------------------------ workspaces and recent files */

#[derive(serde::Serialize)]
struct WorkspaceRow {
    path: String,
    name: String,
    place: String,
    /// Not there now: deleted, or on a drive that isn't connected. It stays listed until you remove it.
    missing: bool,
}
#[derive(serde::Serialize)]
struct RecentDoc {
    path: String,
    name: String,
    place: String,
    /// Its folder's name, shown beside the file's.
    folder: String,
    pinned: bool,
    opened: f64,
}
#[derive(serde::Serialize)]
struct RecentList {
    workspaces: Vec<WorkspaceRow>,
    files: Vec<RecentDoc>,
}

fn name_of(p: &Path) -> String {
    p.file_name().and_then(|s| s.to_str()).map(str::to_owned).unwrap_or_else(|| p.display().to_string())
}

#[tauri::command]
fn recents(app: AppHandle, state: State<AppState>) -> RecentList {
    let mut r = state.recents(&app);
    // Files that were deleted since leave the list for good.
    if r.prune() {
        r.save(&app);
    }
    let workspaces = r
        .workspaces
        .iter()
        .map(|w| WorkspaceRow {
            path: w.path.display().to_string(),
            name: name_of(&w.path),
            place: recents::display(&app, w.path.parent().unwrap_or(&w.path)),
            missing: !w.path.is_dir(),
        })
        .collect();
    let doc = |f: &recents::RecentFile| {
        let parent = f.path.parent().unwrap_or(&f.path);
        RecentDoc {
            path: f.path.display().to_string(),
            name: name_of(&f.path),
            place: recents::display(&app, parent),
            folder: name_of(parent),
            pinned: f.pinned,
            opened: f.opened,
        }
    };
    let files = r.files.iter().filter(|f| f.path.is_file()).map(doc).collect();
    RecentList { workspaces, files }
}

/// Reopen a listed file: in this tab (`here`), a new tab, or a new window. It opens in its workspace.
#[tauri::command]
fn recent_open(app: AppHandle, win: WebviewWindow, state: State<AppState>, path: String, new_window: bool, here: bool) -> Res<()> {
    let p = PathBuf::from(&path);
    if !state.recents(&app).is_listed(&p) {
        return Err("That isn’t in your recent files.".into());
    }
    if !p.exists() {
        return Err("It was moved or deleted.".into());
    }
    open_target_with(&app, p, Open { from: Some(win.label().to_owned()), here, new_window });
    Ok(())
}

#[tauri::command]
fn recent_forget(app: AppHandle, state: State<AppState>, path: String) {
    state.recents(&app).forget(Path::new(&path));
    recents::changed(&app);
}

#[tauri::command]
fn recent_pin(app: AppHandle, state: State<AppState>, path: String, pinned: bool) {
    state.recents(&app).pin(Path::new(&path), pinned);
    recents::changed(&app);
}

/// The page opened a file: add it to the recent documents.
#[tauri::command]
fn note_open(app: AppHandle, win: WebviewWindow, state: State<AppState>, root: u32, path: String) {
    let Ok((root, _, _)) = root_of(&state, win.label(), root) else { return };
    let Some(full) = files::safe_resolve(&root, &path) else { return };
    // Only remember files that really are inside the folder (recents keep the path as opened).
    if files::resolved_inside(&root, &full).is_none() {
        return;
    }
    state.recents(&app).note_file(&full);
    recents::changed(&app);
}

/// A workspace the page names: one on the list, and there now.
fn listed_workspace(app: &AppHandle, state: &AppState, path: &str) -> Res<PathBuf> {
    let p = PathBuf::from(path);
    if !state.recents(app).is_workspace(&p) {
        return Err("That folder isn’t one of your workspaces.".into());
    }
    if !p.is_dir() {
        return Err(format!("Folio can’t find “{}”. If it’s on a drive, connect the drive and try again.", name_of(&p)));
    }
    Ok(p)
}

/// Take a workspace off the list. Nothing on disk changes.
#[tauri::command]
fn workspace_remove(app: AppHandle, state: State<AppState>, path: String) {
    if state.recents(&app).remove_workspace(Path::new(&path)) {
        recents::changed(&app);
    }
}

/// Move a workspace up (negative) or down the list.
#[tauri::command]
fn workspace_move(app: AppHandle, state: State<AppState>, path: String, by: i32) {
    if state.recents(&app).move_workspace(Path::new(&path), by as isize) {
        recents::changed(&app);
    }
}

#[tauri::command]
fn workspace_window(app: AppHandle, state: State<AppState>, path: String) -> Res<()> {
    let p = listed_workspace(&app, &state, &path)?;
    open_target_with(&app, p, Open { new_window: true, ..Default::default() });
    Ok(())
}

#[tauri::command]
fn workspace_reveal(app: AppHandle, state: State<AppState>, path: String) -> Res<()> {
    let p = listed_workspace(&app, &state, &path)?;
    app.opener().reveal_item_in_dir(&p).map_err(|e| e.to_string())
}

/// "Add Folder as Workspace" on a loose file: the folder it's in becomes a workspace (at the end of
/// the list). Returns the workspace's path. Every window then moves its tabs of that folder there.
#[tauri::command]
fn promote(app: AppHandle, win: WebviewWindow, state: State<AppState>, root: u32) -> Res<String> {
    let (dir, _, _) = root_of(&state, win.label(), root)?;
    if state.recents(&app).add_workspace(&dir) {
        recents::changed(&app);
    }
    Ok(dir.display().to_string())
}

/// Where these files of this window's folders belong now, opening those folders: for a link to
/// another file, for the tabs of a workspace you removed, and for loose files whose folder became
/// a workspace. Each goes where `home_for` says. A path is checked like a file the page reads,
/// so nothing outside the window's folders comes in. None for one that can't be placed.
#[tauri::command]
fn place(app: AppHandle, win: WebviewWindow, state: State<AppState>, items: Vec<Spot>) -> Vec<Option<Spot>> {
    items.iter().map(|it| place_one(&app, &state, win.label(), it)).collect()
}

fn place_one(app: &AppHandle, state: &AppState, label: &str, it: &Spot) -> Option<Spot> {
    let (dir, _, extra) = root_of(state, label, it.root).ok()?;
    // Markdown, or a file that was opened on purpose (it stays readable where it goes).
    if !files::is_md(&it.path) && !extra.contains(&it.path) {
        return None;
    }
    let p = files::safe_resolve(&dir, &it.path)?;
    let name = p.file_name()?.to_str()?.to_owned();
    // Its folder's real place, which must still be inside (a link can't lead out of it).
    let file = files::resolved_inside(&dir, p.parent()?)?.join(&name);
    let (home, rel, single) = home_for(&state.recents(app), &file)?;
    let mut wins = state.windows.lock().unwrap();
    let w = wins.get_mut(label)?;
    let id = ensure_root(app, w, label, &home, single);
    let r = w.roots.iter_mut().find(|r| r.id == id)?;
    if file.exists() && r.add_extra(&rel) {
        let _ = app.emit_to(label, "folio:tree", serde_json::json!({ "root": id }));
    }
    Some(Spot { root: id, path: rel })
}

/* ------------------------------------------------------------ tabs kept between runs */

/// Where to pick up from: the space you were in last time (a workspace's path, or None), and
/// whether you had loose files open. Only for a window that opens while no other window shows
/// anything (Folio starting, or the Dock icon after the last window closed); a second window
/// starts empty.
#[derive(serde::Serialize)]
struct Resume {
    current: Option<String>,
    loose: bool,
}

#[tauri::command]
fn resume(app: AppHandle, win: WebviewWindow, state: State<AppState>) -> Resume {
    let alone = state.windows.lock().unwrap().iter().all(|(l, w)| l == win.label() || w.taken.is_empty());
    if !alone {
        return Resume { current: None, loose: false };
    }
    let r = state.recents(&app);
    let current = r.current.as_ref().filter(|p| r.is_workspace(p) && p.is_dir()).map(|p| p.display().to_string());
    Resume { current, loose: !r.loose.tabs.is_empty() }
}

/// What the page needs to show a space: its workspace's folder (None for the loose files), and
/// the tabs you had open there last time. Those are handed out once, to a window that shows the
/// space while no other window has it, and only the files that are still there.
#[derive(serde::Serialize)]
struct SpaceOpen {
    root: Option<u32>,
    tabs: Vec<Spot>,
    active: Option<usize>,
    /// This window got the remembered tabs, so its tabs there are the ones to remember.
    owner: bool,
}

#[tauri::command]
fn space_open(app: AppHandle, win: WebviewWindow, state: State<AppState>, space: Option<String>) -> Res<SpaceOpen> {
    let label = win.label();
    let key = match &space {
        Some(p) => Some(listed_workspace(&app, &state, p)?),
        None => None,
    };
    let (remembered, front) = {
        let r = state.recents(&app);
        match &key {
            Some(p) => r.workspace(p).map(|w| (reopenable(p, &w.tabs), w.active.clone())).unwrap_or_default(),
            None => {
                // Loose files whose folder has become a workspace since open there instead.
                let tabs = r.loose.tabs.iter().filter(|f| r.home_of(f).is_none() && f.is_file()).cloned();
                (tabs.map(|f| f.display().to_string()).collect(), r.loose.active.as_ref().map(|f| f.display().to_string()))
            }
        }
    };
    let mut wins = state.windows.lock().unwrap();
    let elsewhere = wins.iter().any(|(l, w)| l != label && w.taken.contains(&key));
    let w = wins.entry(label.to_owned()).or_default();
    let first = w.taken.insert(key.clone()) && !elsewhere;
    let root = key.as_ref().map(|p| ensure_root(&app, w, label, p, false));
    let mut out = SpaceOpen { root, tabs: Vec::new(), active: None, owner: first };
    if !first {
        return Ok(out);
    }
    for t in remembered {
        let spot = match (&key, root) {
            (Some(_), Some(id)) => {
                let r = w.roots.iter_mut().find(|r| r.id == id).unwrap();
                if r.add_extra(&t) {
                    // Markdown in a folder the listing leaves out
                    let _ = app.emit_to(label, "folio:tree", serde_json::json!({ "root": id }));
                }
                Spot { root: id, path: t.clone() }
            }
            _ => {
                let Ok(file) = canonical_file(Path::new(&t)) else { continue };
                let (Some(dir), Some(name)) = (file.parent(), file.file_name().and_then(|n| n.to_str())) else { continue };
                if !files::is_md(name) {
                    continue;
                }
                Spot { root: ensure_root(&app, w, label, dir, true), path: name.to_owned() }
            }
        };
        if front.as_deref() == Some(t.as_str()) {
            out.active = Some(out.tabs.len());
        }
        if !out.tabs.contains(&spot) {
            out.tabs.push(spot);
        }
    }
    Ok(out)
}

/// A workspace's remembered tabs that can be opened again: Markdown files that are still there,
/// inside it (not through a link that leads out of it).
fn reopenable(ws: &Path, tabs: &[String]) -> Vec<String> {
    tabs.iter()
        .filter(|t| files::is_md(t))
        .filter_map(|t| {
            let p = files::safe_resolve(ws, t)?;
            let real = files::resolved_inside(ws, &p)?;
            real.is_file().then(|| files::rel_of(ws, &p)).flatten()
        })
        .collect()
}

/// A tab as the page names it, as a full path: a Markdown file inside one of the window's
/// folders, reached without leaving it through a link, and there now.
fn tab_file(roots: &[(u32, PathBuf)], s: &Spot) -> Option<PathBuf> {
    let (_, dir) = roots.iter().find(|(id, _)| *id == s.root)?;
    if !files::is_md(&s.path) {
        return None;
    }
    let p = files::safe_resolve(dir, &s.path)?;
    files::resolved_inside(dir, &p)?.is_file().then_some(p)
}

#[derive(serde::Deserialize)]
struct SpaceTabs {
    space: Option<String>,
    tabs: Vec<Spot>,
    active: Option<usize>,
}

/// The page's tabs, to open again next time: for each space this window holds (a workspace's
/// path, or None for the loose files) its tabs in order and the one in front; and `front`, the
/// space in front (":loose" for the loose files; None leaves it as it was). Every tab is checked
/// with `tab_file`, and a workspace's must be inside it.
#[tauri::command]
fn remember_tabs(app: AppHandle, win: WebviewWindow, state: State<AppState>, front: Option<String>, spaces: Vec<SpaceTabs>) {
    let roots: Vec<(u32, PathBuf)> = {
        let wins = state.windows.lock().unwrap();
        wins.get(win.label()).map(|w| w.roots.iter().map(|r| (r.id, r.path.clone())).collect()).unwrap_or_default()
    };
    let mut r = state.recents(&app);
    for sp in spaces {
        let tabs: Vec<PathBuf> = sp.tabs.iter().filter_map(|t| tab_file(&roots, t)).collect();
        let active = sp.active.and_then(|i| sp.tabs.get(i)).and_then(|t| tab_file(&roots, t));
        match sp.space.map(PathBuf::from) {
            Some(ws) if r.is_workspace(&ws) => {
                let rel = |p: &PathBuf| files::rel_of(&ws, p);
                r.set_tabs(&ws, tabs.iter().filter_map(rel).collect(), active.as_ref().and_then(rel));
            }
            Some(_) => {}
            None => r.set_loose(tabs, active),
        }
    }
    match front.as_deref() {
        None => {}
        Some(":loose") => r.current = None,
        Some(p) => {
            if r.is_workspace(Path::new(p)) {
                r.current = Some(p.into());
            }
        }
    }
    r.save(&app);
}

/* ------------------------------------------------------------ file actions */

/// Move a Markdown file in this window's folder to the Trash (recoverable from the Trash).
#[tauri::command]
async fn trash_file(win: WebviewWindow, state: State<'_, AppState>, root: u32, path: String) -> Res<()> {
    let id = root;
    let (root, _, _) = root_of(&state, win.label(), id)?;
    let p = files::writable_target(&root, &path)?;
    let store = history::base(win.app_handle()).map(|b| history::Store::for_folder(&b, &root));
    if let Some(s) = &store {
        history::take(s, &root, &path, false);
    }
    let mut ctx = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        ctx.set_delete_method(DeleteMethod::NsFileManager); // no need to control Finder
    }
    ctx.delete(&p).map_err(|e| format!("Couldn’t move it to the Trash: {e}"))?;
    if let Some(s) = &store {
        let _ = s.mark_deleted(&path, history::now_ms());
    }
    log::log(win.app_handle(), format!("trashed {} in {}", path, root.display()));
    refresh_tree(&win, &state, id);
    Ok(())
}

/* ------------------------------------------------------------ version history */

fn history_store(win: &WebviewWindow, state: &AppState, root: u32) -> Res<(history::Store, PathBuf)> {
    let (dir, _, _) = root_of(state, win.label(), root)?;
    let base = history::base(win.app_handle()).ok_or("Folio has no folder to keep history in.")?;
    Ok((history::Store::for_folder(&base, &dir), dir))
}

/// A file's kept versions, newest first.
#[tauri::command]
async fn history_list(win: WebviewWindow, state: State<'_, AppState>, root: u32, path: String) -> Res<history::History> {
    Ok(history_store(&win, &state, root)?.0.history(&path))
}

/// The text of one kept version.
#[tauri::command]
async fn history_read(win: WebviewWindow, state: State<'_, AppState>, root: u32, path: String, id: u64) -> Res<String> {
    let data = history_store(&win, &state, root)?.0.read(&path, id).map_err(|_| "That version is no longer kept.")?;
    Ok(String::from_utf8_lossy(&data).into_owned())
}

/// Files of this folder that are gone but still kept.
#[tauri::command]
async fn history_deleted(win: WebviewWindow, state: State<'_, AppState>, root: u32) -> Res<Vec<history::Deleted>> {
    Ok(history_store(&win, &state, root)?.0.deleted())
}

/// Put a kept version back (recreating the file if it's gone). What's on disk now is kept first,
/// so the restore itself can be undone. Returns the file's new modification time.
#[tauri::command]
async fn history_restore(win: WebviewWindow, state: State<'_, AppState>, root: u32, path: String, id: u64) -> Res<f64> {
    let (store, dir) = history_store(&win, &state, root)?;
    let data = store.read(&path, id).map_err(|_| "That version is no longer kept.")?;
    history::take(&store, &dir, &path, false);
    match files::write(&dir, &path, &data, None, true)? {
        files::Saved::Done { mtime, created } => {
            let _ = store.record(&path, &data, history::now_ms(), false, &history::LIMITS);
            log::log(win.app_handle(), format!("restored {} in {} from version {id}", path, dir.display()));
            if created {
                refresh_tree(&win, &state, root);
            }
            Ok(mtime)
        }
        files::Saved::Conflict(_) => Err("Couldn’t restore it.".into()),
    }
}

/// Show a file of this window's folder in Finder.
#[tauri::command]
fn reveal(app: AppHandle, win: WebviewWindow, state: State<AppState>, root: u32, path: String) -> Res<()> {
    let (root, _, _) = root_of(&state, win.label(), root)?;
    let p = files::safe_resolve(&root, &path)
        .and_then(|p| files::resolved_inside(&root, &p))
        .ok_or("That file isn’t in the opened folder.")?;
    app.opener().reveal_item_in_dir(&p).map_err(|e| e.to_string())
}

/// A native right-click menu. Items are (id, label) pairs, "-" for a divider; the chosen id
/// comes back to the page as a `folio:ctx` event.
#[tauri::command]
fn context_menu(app: AppHandle, win: WebviewWindow, items: Vec<(String, String)>) -> Res<()> {
    use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
    let mut built: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = Vec::new();
    for (id, label) in items {
        if label == "-" {
            built.push(Box::new(PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?));
        } else {
            built.push(Box::new(MenuItem::with_id(&app, format!("ctx:{id}"), label, true, None::<&str>).map_err(|e| e.to_string())?));
        }
    }
    let refs: Vec<&dyn IsMenuItem<tauri::Wry>> = built.iter().map(|b| b.as_ref()).collect();
    let menu = Menu::with_items(&app, &refs).map_err(|e| e.to_string())?;
    win.popup_menu(&menu).map_err(|e| e.to_string())
}

/// File ▸ New File…: pick a name and any folder, create the file, and open it.
pub fn new_file_dialog(app: &AppHandle, from: Option<String>) {
    let state = app.state::<AppState>();
    let dir = from
        .as_deref()
        .and_then(|l| {
            let wins = state.windows.lock().unwrap();
            let w = wins.get(l)?;
            w.roots.iter().find(|r| Some(r.id) == w.active).or(w.roots.first()).map(|r| r.path.clone())
        })
        .or_else(|| app.path().document_dir().ok());
    let mut d = app.dialog().file().set_title("New Markdown File").set_file_name("Untitled.md").add_filter("Markdown", &["md"]);
    if let Some(dir) = dir {
        d = d.set_directory(dir);
    }
    if let Some(w) = from.as_deref().and_then(|l| app.get_webview_window(l)) {
        d = d.set_parent(&w);
    }
    let app2 = app.clone();
    d.save_file(move |picked| {
        let Some(Ok(mut p)) = picked.map(|p| p.into_path()) else { return };
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("Untitled").to_owned();
        if !files::is_md(&name) {
            p.set_file_name(format!("{name}.md"));
        }
        // Never overwrite: if it already exists, just open it.
        if !p.exists() {
            let title = p.file_stem().and_then(|n| n.to_str()).unwrap_or("Untitled").to_owned();
            if let Err(e) = std::fs::OpenOptions::new().write(true).create_new(true).open(&p)
                .and_then(|mut f| std::io::Write::write_all(&mut f, format!("# {title}\n\n").as_bytes()))
            {
                app2.dialog().message(format!("Folio couldn’t create the file.\n\n{e}")).kind(MessageDialogKind::Error).show(|_| {});
                return;
            }
        }
        open_target(&app2, p, from.as_deref());
    });
}

#[tauri::command]
fn new_file(app: AppHandle, win: WebviewWindow) {
    new_file_dialog(&app, Some(win.label().to_owned()));
}

/// The page has saved or discarded its edits and agrees to close.
#[tauri::command]
fn close_window(win: WebviewWindow, state: State<AppState>) {
    state.closing.lock().unwrap().insert(win.label().to_owned());
    let _ = win.close();
}

/* ------------------------------------------------------------ windows */

fn new_label(app: &AppHandle) -> String {
    let n = app.state::<AppState>().next_window.fetch_add(1, Ordering::Relaxed);
    if n == 0 { "main".into() } else { format!("w{n}") }
}

pub fn create_window(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    let handle = app.clone();
    let mut b = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("Folio")
        .inner_size(1120.0, 780.0)
        .min_inner_size(420.0, 360.0)
        // Never navigate away from Folio's own page; web links open in the browser instead.
        .on_navigation(move |url| {
            let own = url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost");
            if !own && matches!(url.scheme(), "http" | "https" | "mailto") {
                let _ = handle.opener().open_url(url.as_str(), None::<&str>);
            }
            own
        });
    #[cfg(target_os = "macos")]
    {
        b = b
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(18.0, 24.0));
    }
    // Cascade from the window in front.
    if let Some(front) = focused_window(app) {
        if let (Ok(pos), Ok(scale)) = (front.outer_position(), front.scale_factor()) {
            let p = pos.to_logical::<f64>(scale);
            b = b.position(p.x + 28.0, p.y + 28.0);
        }
    }
    b.build()
}

pub fn focused_window(app: &AppHandle) -> Option<WebviewWindow> {
    let wins = app.webview_windows();
    wins.values()
        .find(|w| w.is_focused().unwrap_or(false))
        .or_else(|| wins.values().next())
        .cloned()
}

/// Where a file opens. The rule: in the workspace that holds it, the deepest one when workspaces
/// are nested, so a file always comes up in its own workspace's sidebar with the folders above it
/// opened, never on its own beside it. A file outside every workspace is a loose file: it opens
/// with its own folder only (`single`), which the sidebar doesn't list. `file` is canonical, as
/// the workspaces are, and they're matched by whole path components (`/a/b` doesn't hold
/// `/a/bc/x.md`). Returns (folder, path inside it, single).
fn home_for(recents: &recents::Recents, file: &Path) -> Option<(PathBuf, String, bool)> {
    if let Some(ws) = recents.home_of(file) {
        return Some((ws.to_owned(), files::rel_of(ws, file)?, false));
    }
    let (dir, name) = (file.parent()?, file.file_name()?.to_str()?);
    Some((dir.to_owned(), name.to_owned(), true))
}

/// A file's canonical path: its folder's real path, and its own name (a link to a file keeps its name).
fn canonical_file(path: &Path) -> Res<PathBuf> {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else { return Err("Its name isn’t valid text.".into()) };
    let parent = if parent.as_os_str().is_empty() { Path::new(".") } else { parent };
    let dir = dunce::canonicalize(parent).map_err(|e| format!("Its folder can’t be read ({e})."))?;
    Ok(dir.join(name))
}

/// How to open something: from which window (`from`), in the tab in front (`here`), or in a new window.
#[derive(Default)]
pub struct Open {
    pub from: Option<String>,
    pub here: bool,
    pub new_window: bool,
}

/// Open a file as a tab, in its workspace (see `home_for`), or a folder as a workspace (added to
/// the list if it's new). It goes to the window in front if that has its folder, else a window
/// that has it, else the window in front, else a new window.
pub fn open_target(app: &AppHandle, path: PathBuf, from: Option<&str>) {
    open_target_with(app, path, Open { from: from.map(str::to_owned), ..Default::default() })
}

pub fn open_target_with(app: &AppHandle, path: PathBuf, how: Open) {
    let Open { from, here, new_window } = how;
    log::log(app, format!("open {} (from {from:?}, here {here}, new window {new_window})", path.display()));
    let fail = |why: String| {
        log::log(app, format!("  could not open: {why}"));
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.display().to_string());
        app.dialog().message(format!("Folio couldn’t open “{name}”.\n\n{why}")).kind(MessageDialogKind::Error).show(|_| {});
    };
    let meta = match std::fs::metadata(&path) {
        Ok(m) => m,
        Err(e) => return fail(format!("It can’t be read ({e}).")),
    };
    let state = app.state::<AppState>();
    // Canonical paths: a workspace holds a file however it was reached (a link, `..`).
    let (home, rel, single, fresh) = if meta.is_dir() {
        let dir = match dunce::canonicalize(&path) {
            Ok(d) => d,
            Err(e) => return fail(format!("The folder can’t be read ({e}).")),
        };
        let fresh = state.recents(app).add_workspace(&dir);
        (dir, None, false, fresh)
    } else {
        let file = match canonical_file(&path) {
            Ok(f) => f,
            Err(e) => return fail(e),
        };
        let mut r = state.recents(app);
        let Some((home, rel, single)) = home_for(&r, &file) else { return fail("Its name isn’t valid text.".into()) };
        r.note_file(&file);
        (home, Some(rel), single, false)
    };
    let matching = |w: &Win| w.roots.iter().any(|r| r.path == home && r.single == single);

    let mut wins = state.windows.lock().unwrap();
    let front = from.or_else(|| focused_window(app).map(|w| w.label().to_owned()));
    // Prefer the window in front; else a window that already has this folder; else the front one.
    let target = if new_window {
        None
    } else {
        front
            .clone()
            .filter(|l| wins.get(l).is_some_and(matching))
            .or_else(|| wins.iter().find(|(_, w)| matching(w)).map(|(l, _)| l.clone()))
            .or_else(|| front.filter(|l| app.get_webview_window(l).is_some()))
            .or_else(|| app.webview_windows().keys().next().cloned())
    };
    let created = target.is_none();
    let label = target.unwrap_or_else(|| new_label(app));
    let w = wins.entry(label.clone()).or_default();
    let root = ensure_root(app, w, &label, &home, single);
    if let Some(rel) = &rel {
        // Opened on purpose, so it's listed and readable even where the listing leaves it out.
        if w.roots.iter_mut().find(|r| r.id == root).is_some_and(|r| r.add_extra(rel)) {
            let _ = app.emit_to(label.as_str(), "folio:tree", serde_json::json!({ "root": root }));
        }
    }
    w.pending.push(Pending { root, path: rel.clone(), here, fresh });
    drop(wins);
    log::log(app, format!("  in window {label}: {rel:?} (folder {root}, single {single})"));
    recents::changed(app);

    if created {
        if create_window(app, &label).is_err() {
            app.state::<AppState>().windows.lock().unwrap().remove(&label);
        }
    } else {
        let _ = app.emit_to(label.as_str(), "folio:pending", ());
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
    }
}

/// The Open dialog. `folder`: for adding workspaces, so it takes folders only. On a Mac, Open…
/// takes Markdown files or folders in one panel.
pub fn show_open_dialog(app: &AppHandle, folder: bool, from: Option<String>) {
    #[cfg(target_os = "macos")]
    {
        let parent = from.as_deref().and_then(|l| app.get_webview_window(l)).and_then(|w| w.ns_window().ok()).map(|p| p as usize);
        let app2 = app.clone();
        let _ = app.run_on_main_thread(move || {
            open_panel::show(parent.map(|p| p as *mut std::ffi::c_void), !folder, files::MD_EXT, move |paths| {
                // Open them off the dialog's callback, as the dialog plugin does.
                std::thread::spawn(move || {
                    for p in paths {
                        open_target(&app2, p, from.as_deref());
                    }
                });
            });
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut d = app.dialog().file();
        if let Some(w) = from.as_deref().and_then(|l| app.get_webview_window(l)) {
            d = d.set_parent(&w);
        }
        let app2 = app.clone();
        if folder {
            d.pick_folder(move |p| {
                if let Some(Ok(p)) = p.map(|p| p.into_path()) {
                    open_target(&app2, p, from.as_deref());
                }
            });
        } else {
            d.add_filter("Markdown", files::MD_EXT).pick_files(move |ps| {
                for p in ps.unwrap_or_default() {
                    if let Ok(p) = p.into_path() {
                        open_target(&app2, p, from.as_deref());
                    }
                }
            });
        }
    }
}

pub fn new_empty_window(app: &AppHandle) {
    let label = new_label(app);
    let _ = create_window(app, &label);
}

/// Close windows one by one; ones with unsaved edits ask first. The app quits after the last.
pub fn close_all(app: &AppHandle) {
    let dirty = app.state::<AppState>().dirty.lock().unwrap().clone();
    for (label, w) in app.webview_windows() {
        if dirty.contains(&label) {
            let _ = app.emit_to(label.as_str(), "folio:close-requested", ());
        } else {
            app.state::<AppState>().closing.lock().unwrap().insert(label.clone());
            let _ = w.close();
        }
    }
}

/* ------------------------------------------------------------ files shown in the page */

/// `folio://localhost/<folder id>/<path>` serves images, audio and video from the window's folders,
/// so documents can show relative images. Nothing else is served.
fn serve_asset(app: &AppHandle, label: &str, uri_path: &str) -> HttpResponse<Vec<u8>> {
    let fail = |code: StatusCode| HttpResponse::builder().status(code).body(Vec::new()).unwrap();
    let rel = match percent_encoding::percent_decode_str(uri_path.trim_start_matches('/')).decode_utf8() {
        Ok(r) => r.into_owned(),
        Err(_) => return fail(StatusCode::BAD_REQUEST),
    };
    let Some((id, rel)) = rel.split_once('/').and_then(|(id, rest)| Some((id.parse::<u32>().ok()?, rest.to_owned()))) else {
        return fail(StatusCode::NOT_FOUND);
    };
    let Some(mime) = files::media_type(&rel) else { return fail(StatusCode::FORBIDDEN) };
    let Ok((root, _, _)) = root_of(&app.state::<AppState>(), label, id) else { return fail(StatusCode::NOT_FOUND) };
    // Only real files inside the folder: links that leave it (or point at folders) don't resolve.
    let Some(p) = files::safe_resolve(&root, &rel).and_then(|p| files::resolved_inside(&root, &p)) else {
        return fail(StatusCode::NOT_FOUND);
    };
    let Ok(meta) = std::fs::metadata(&p) else { return fail(StatusCode::NOT_FOUND) };
    if !meta.is_file() {
        return fail(StatusCode::NOT_FOUND);
    }
    match std::fs::read(&p) {
        Ok(data) => HttpResponse::builder()
            .header(header::CONTENT_TYPE, mime)
            .header(header::CACHE_CONTROL, "no-cache")
            .header("X-Content-Type-Options", "nosniff")
            .header(header::CONTENT_SECURITY_POLICY, "sandbox; default-src 'none'; style-src 'unsafe-inline'")
            .body(data)
            .unwrap(),
        Err(_) => fail(StatusCode::NOT_FOUND),
    }
}

/* ------------------------------------------------------------ app */

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .register_asynchronous_uri_scheme_protocol("folio", |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            let label = ctx.webview_label().to_owned();
            let path = req.uri().path().to_owned();
            tauri::async_runtime::spawn_blocking(move || responder.respond(serve_asset(&app, &label, &path)));
        })
        .invoke_handler(tauri::generate_handler![
            roots, take_pending, close_root, list_tree, read_file, write_file, create_file, pick, open_paths,
            open_local, open_url, print_page, ask, save_copy, doc_state, close_window,
            recents, recent_open, recent_forget, recent_pin, note_open,
            workspace_remove, workspace_move, workspace_window, workspace_reveal, promote, place, resume, space_open, remember_tabs,
            trash_file, reveal, context_menu, new_file, history_list, history_read, history_deleted, history_restore,
            search_files
        ])
        .menu(menu::build)
        .on_menu_event(|app, ev| menu::handle(app, ev.id().as_ref()))
        .on_window_event(|win, ev| {
            let state = win.state::<AppState>();
            let label = win.label().to_owned();
            match ev {
                WindowEvent::CloseRequested { api, .. } => {
                    let agreed = state.closing.lock().unwrap().contains(&label);
                    let dirty = state.dirty.lock().unwrap().contains(&label);
                    if !agreed && dirty {
                        api.prevent_close();
                        let _ = win.emit_to(label.as_str(), "folio:close-requested", ());
                    }
                }
                WindowEvent::Destroyed => {
                    state.windows.lock().unwrap().remove(&label); // also stops its file watchers
                    state.dirty.lock().unwrap().remove(&label);
                    state.closing.lock().unwrap().remove(&label);
                }
                _ => {}
            }
        })
        .setup(|app| {
            let handle = app.handle();
            // A file opened from Finder may already have made a window before this runs.
            if app.webview_windows().is_empty() {
                new_empty_window(handle);
            }
            menu::refresh_recent(handle);
            // Paths given on the command line (Windows and Linux pass opened files this way).
            for arg in std::env::args_os().skip(1) {
                let p = PathBuf::from(&arg);
                if !arg.to_string_lossy().starts_with('-') && p.exists() {
                    open_target(handle, p, Some("main"));
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Folio could not start");

    app.run(|app, ev| match ev {
        // Files opened from Finder: double-click, "Open With", or dropped on the Dock icon.
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            for url in urls {
                match url.to_file_path() {
                    Ok(p) => open_target(app, p, None),
                    Err(_) => log::log(app, format!("ignored opened URL {url}")),
                }
            }
        }
        // Clicking the Dock icon with no windows open.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows: false, .. } => new_empty_window(app),
        // Quitting (⌘Q, the Dock, logging out) with unsaved edits: let each window save or ask first.
        RunEvent::ExitRequested { api, code: None, .. } => {
            if !app.state::<AppState>().dirty.lock().unwrap().is_empty() {
                api.prevent_exit();
                close_all(app);
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("folio-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        dunce::canonicalize(&d).unwrap()
    }

    fn root(path: &Path, single: bool) -> Root {
        let mut r = Root { id: 1, path: path.to_owned(), single, extra: Vec::new(), files: Vec::new(), _watcher: None };
        r.relist();
        r
    }

    fn workspaces(list: &[&Path]) -> recents::Recents {
        let mut r = recents::Recents::default();
        for p in list {
            r.add_workspace(p);
        }
        r
    }

    /// The rule used to be the opposite: a file opened in its own folder, never a larger one above
    /// it. Now a file opens in the workspace that holds it, the deepest one if they're nested, and
    /// only a file outside every workspace opens on its own (a loose file).
    #[test]
    fn a_file_opens_in_the_deepest_workspace_that_holds_it() {
        let dir = tmp("home");
        let (ws, inner) = (dir.join("ws"), dir.join("ws/sub/inner"));
        fs::create_dir_all(&inner).unwrap();
        fs::create_dir_all(dir.join("ws/subway")).unwrap();
        fs::create_dir_all(dir.join("elsewhere")).unwrap();
        let r = workspaces(&[&ws, &inner]);
        let home = |f: &Path| home_for(&r, f).map(|(d, rel, single)| (d.strip_prefix(&dir).unwrap().display().to_string(), rel, single));
        assert_eq!(home(&ws.join("sub/a.md")), Some(("ws".into(), "sub/a.md".into(), false)), "inside the workspace, not its own folder");
        assert_eq!(home(&ws.join("a.md")), Some(("ws".into(), "a.md".into(), false)));
        assert_eq!(home(&inner.join("deep/b.md")), Some(("ws/sub/inner".into(), "deep/b.md".into(), false)), "the deepest one");
        assert_eq!(home(&dir.join("ws/subway/c.md")), Some(("ws".into(), "subway/c.md".into(), false)));
        assert_eq!(home(&dir.join("elsewhere/d.md")), Some(("elsewhere".into(), "d.md".into(), true)), "outside every workspace: loose");
        // Matched on canonical paths: through a link to the workspace, the file is still in it.
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&ws, dir.join("alias")).unwrap();
            fs::write(ws.join("e.md"), "x").unwrap();
            let file = canonical_file(&dir.join("alias/e.md")).unwrap();
            assert_eq!(home(&file), Some(("ws".into(), "e.md".into(), false)));
            assert_eq!(home(&dir.join("alias/e.md")), Some(("alias".into(), "e.md".into(), true)), "why paths are made canonical first");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn files_the_listing_leaves_out_still_open_and_read() {
        let dir = tmp("extra");
        let deep = (0..12).map(|i| format!("d{i}")).collect::<Vec<_>>().join("/");
        for d in [".github", "node_modules/pkg", deep.as_str()] {
            fs::create_dir_all(dir.join(d)).unwrap();
        }
        let wanted = [".github/notes.md".to_owned(), "node_modules/pkg/README.md".into(), format!("{deep}/x.md"), "notes.txt".into()];
        for f in &wanted {
            fs::write(dir.join(f), "x").unwrap();
        }
        let mut r = root(&dir, false);
        for f in &wanted {
            assert!(!r.files.contains(f), "{f} isn't listed");
            assert!(r.add_extra(f), "{f}");
            assert!(files::read(&r.path, f, &r.extra).is_ok(), "{f} can be read once opened");
        }
        assert!(!r.add_extra(".github/notes.md"), "once is enough");
        assert!(!r.relist(), "and they stay listed");
        assert!(wanted.iter().all(|f| r.files.contains(f)));
        assert!(files::read(&r.path, "notes.txt", &[]).is_err(), "not Markdown: only when opened on purpose");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn remembered_tabs_are_checked_like_files_the_page_reads() {
        let dir = tmp("tabs");
        let (ws, out) = (dir.join("ws"), dir.join("outside"));
        fs::create_dir_all(ws.join("sub")).unwrap();
        fs::create_dir_all(&out).unwrap();
        for f in ["ws/a.md", "ws/sub/b.md", "ws/c.txt", "outside/secret.md"] {
            fs::write(dir.join(f), "x").unwrap();
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(out.join("secret.md"), ws.join("leak.md")).unwrap();
            std::os::unix::fs::symlink(&out, ws.join("door")).unwrap();
        }
        let tabs: Vec<String> = ["a.md", "sub/b.md", "gone.md", "c.txt", "../outside/secret.md", "leak.md", "door/secret.md", "sub/../a.md"].map(String::from).to_vec();
        let back = reopenable(&ws, &tabs);
        assert_eq!(back, ["a.md", "sub/b.md", "a.md"], "gone, not Markdown, outside or through a link out: left out");
        let roots = [(7, ws.clone())];
        let spot = |path: &str| Spot { root: 7, path: path.into() };
        assert_eq!(tab_file(&roots, &spot("sub/b.md")), Some(ws.join("sub/b.md")));
        for bad in ["gone.md", "c.txt", "../outside/secret.md", "leak.md", "door/secret.md"] {
            assert_eq!(tab_file(&roots, &spot(bad)), None, "{bad}");
        }
        assert_eq!(tab_file(&roots, &Spot { root: 8, path: "a.md".into() }), None, "a folder this window doesn't have");
        let _ = fs::remove_dir_all(&dir);
    }
}
