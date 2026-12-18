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

/// A folder open in a window: a project, or the folder of a file opened on its own
/// (shown with its sibling files). A window's tabs can only read and write inside its folders.
pub struct Root {
    pub id: u32,
    pub path: PathBuf,
    pub single: bool,
    /// A file opened on its own (may be a non-Markdown file you chose explicitly).
    pub initial: Option<String>,
    pub files: Vec<String>,
    /// For a file opened on its own: the subfolders the sidebar shows, and the ones opened there
    /// (those are listed and watched too). A project's folders come from its files.
    pub folders: Vec<String>,
    pub open: Vec<String>,
    watcher: Option<notify::RecommendedWatcher>,
}

impl Root {
    /// Read the folder again. Returns whether what the sidebar lists has changed.
    pub fn relist(&mut self) -> bool {
        let (files, folders) = if self.single {
            // Opened subfolders that were deleted or renamed since drop out.
            let (keep, dropped): (Vec<String>, Vec<String>) =
                std::mem::take(&mut self.open).into_iter().partition(|d| files::open_dir(&self.path, d).is_some());
            self.open = keep;
            for d in dropped {
                watch::also(self.watcher.as_mut(), &self.path.join(d), false);
            }
            files::list_open(&self.path, &self.open, self.initial.as_deref())
        } else {
            (files::list_markdown(&self.path, false, self.initial.as_deref()), Vec::new())
        };
        let changed = files != self.files || folders != self.folders;
        self.files = files;
        self.folders = folders;
        changed
    }

    /// Open these subfolders (and close the others) under a file opened on its own.
    /// Ones that aren't real folders inside this folder are left out.
    fn set_open(&mut self, dirs: &[String]) {
        if !self.single {
            return;
        }
        let mut next: Vec<String> = dirs.iter().filter_map(|d| files::open_dir(&self.path, d)).collect();
        next.sort();
        next.dedup();
        next.truncate(files::MAX_OPEN_DIRS);
        for d in self.open.iter().filter(|d| !next.contains(d)) {
            watch::also(self.watcher.as_mut(), &self.path.join(d), false);
        }
        for d in next.iter().filter(|d| !self.open.contains(d)) {
            watch::also(self.watcher.as_mut(), &self.path.join(d), true);
        }
        self.open = next;
        self.relist();
    }

    fn tree(&self) -> Tree {
        Tree { files: self.files.clone(), folders: self.folders.clone(), open: self.open.clone() }
    }
}

/// What the sidebar lists for a folder.
#[derive(serde::Serialize, Default)]
struct Tree {
    files: Vec<String>,
    folders: Vec<String>,
    open: Vec<String>,
}

/// Something the page should open in a tab: a file of one of its folders, or (path None) a
/// folder's first file. `here` replaces the current tab instead of adding one.
#[derive(serde::Serialize, Clone)]
pub struct Pending {
    root: u32,
    path: Option<String>,
    here: bool,
}

#[derive(Default)]
pub struct Win {
    pub roots: Vec<Root>,
    pending: Vec<Pending>,
    /// The folder of the tab in front.
    active: Option<u32>,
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
    /// The projects and recent files list, read from disk the first time it's needed.
    pub fn recents(&self, app: &AppHandle) -> std::sync::MutexGuard<'_, recents::Recents> {
        let mut r = self.recents.lock().unwrap();
        if !r.loaded {
            *r = recents::Recents::load(app);
        }
        r
    }
}

type Res<T> = Result<T, String>;

/// (folder, single, initial) of one of this window's folders.
fn root_of(state: &AppState, label: &str, id: u32) -> Res<(PathBuf, bool, Option<String>)> {
    let wins = state.windows.lock().unwrap();
    let r = wins.get(label).and_then(|w| w.roots.iter().find(|r| r.id == id)).ok_or("That folder isn’t open in this window.")?;
    Ok((r.path.clone(), r.single, r.initial.clone()))
}

/* ------------------------------------------------------------ commands */

#[derive(serde::Serialize)]
struct RootInfo {
    id: u32,
    name: String,
    root: String,
    initial: Option<String>,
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
                .map(|r| RootInfo {
                    id: r.id,
                    name: r.path.file_name().and_then(|s| s.to_str()).unwrap_or("Folio").to_owned(),
                    root: r.path.display().to_string(),
                    initial: r.initial.clone(),
                    single: r.single,
                })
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

/// The subfolders open in the sidebar under a file opened on its own (the page sends the whole
/// set each time). They are listed and watched like the file's own folder. They're inside the
/// folder the window can already read, and nothing in a subfolder is read before it's opened.
#[tauri::command]
fn set_open_dirs(win: WebviewWindow, state: State<AppState>, root: u32, dirs: Vec<String>) -> Res<Tree> {
    let mut wins = state.windows.lock().unwrap();
    let r = wins
        .get_mut(win.label())
        .and_then(|w| w.roots.iter_mut().find(|r| r.id == root))
        .ok_or("That folder isn’t open in this window.")?;
    let before = r.files.clone();
    r.set_open(&dirs);
    let added: Vec<String> = r.files.iter().filter(|f| !before.contains(f)).cloned().collect();
    if let (false, Some(base)) = (added.is_empty(), history::base(win.app_handle())) {
        history::take_all(base, r.path.clone(), added);
    }
    Ok(r.tree())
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
    let (dir, _, initial) = root_of(&state, win.label(), root)?;
    let (data, mtime) = files::read(&dir, &path, initial.as_deref()).inspect_err(|e| {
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

/* ------------------------------------------------------------ projects and recent files */

#[derive(serde::Serialize)]
struct RecentProject {
    path: String,
    name: String,
    place: String,
    pinned: bool,
    current: bool,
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
    projects: Vec<RecentProject>,
    files: Vec<RecentDoc>,
}

fn name_of(p: &Path) -> String {
    p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_owned()
}

#[tauri::command]
fn recents(app: AppHandle, win: WebviewWindow, state: State<AppState>) -> RecentList {
    let current = {
        let wins = state.windows.lock().unwrap();
        wins.get(win.label())
            .and_then(|w| w.roots.iter().find(|r| Some(r.id) == w.active))
            .filter(|r| !r.single)
            .map(|r| r.path.clone())
    };
    let mut r = state.recents(&app);
    // Files and folders that were deleted since leave the list for good.
    if r.prune() {
        r.save(&app);
    }
    let mut projects: Vec<&recents::Project> = r.projects.iter().filter(|p| p.path.is_dir()).collect();
    projects.sort_by_key(|p| !p.pinned); // pinned first; otherwise folders keep their places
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
    RecentList {
        projects: projects
            .iter()
            .map(|p| RecentProject {
                path: p.path.display().to_string(),
                name: name_of(&p.path),
                place: recents::display(&app, p.path.parent().unwrap_or(&p.path)),
                pinned: p.pinned,
                current: current.as_deref() == Some(p.path.as_path()),
            })
            .collect(),
        files,
    }
}

/// Reopen a listed folder or file: in this tab (`here`), a new tab, or a new window.
#[tauri::command]
fn recent_open(app: AppHandle, win: WebviewWindow, state: State<AppState>, path: String, file: Option<String>, new_window: bool, here: bool) -> Res<()> {
    let p = PathBuf::from(&path);
    if !state.recents(&app).is_listed(&p) {
        return Err("That isn’t in your recent projects or files.".into());
    }
    if !p.exists() {
        return Err("It was moved or deleted.".into());
    }
    open_target_with(&app, p, Some(win.label()), file, here, new_window);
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

/// The page opened a file: add it to the recent documents, and remember it as its project's current file.
#[tauri::command]
fn note_open(app: AppHandle, win: WebviewWindow, state: State<AppState>, root: u32, path: String) {
    let Ok((root, single, _)) = root_of(&state, win.label(), root) else { return };
    let Some(full) = files::safe_resolve(&root, &path) else { return };
    // Only remember files that really are inside the folder (recents keep the path as opened).
    if files::resolved_inside(&root, &full).is_none() {
        return;
    }
    {
        let mut r = state.recents(&app);
        r.note_file(&full);
        if !single {
            r.note_project(&root, Some(&path));
        }
    }
    recents::changed(&app);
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

/// The folder of a window that a file or folder opens in: its own folder and nothing above it.
/// A file is never placed in a larger folder that happens to hold it, so the sidebar shows the
/// file's folder for context, not a whole tree. (Clicking a file in the sidebar's tree stays in
/// the folder that tree shows; that never comes through here.)
fn home_for(roots: &[Root], dir: &Path, name: Option<&str>) -> Option<(u32, Option<String>)> {
    match name {
        None => roots.iter().find(|r| !r.single && r.path == dir).map(|r| (r.id, None)),
        // A folder you opened as a folder comes before one that came with another file.
        Some(name) => roots.iter().filter(|r| r.path == dir).min_by_key(|r| r.single).map(|r| (r.id, Some(name.to_owned()))),
    }
}

/// Open a file or folder as a tab: in the window that already has its folder, else in the
/// window in front (or `from`), else in a new window.
pub fn open_target(app: &AppHandle, path: PathBuf, from: Option<&str>) {
    open_target_with(app, path, from, None, false, false)
}

/// `start`: file to show in a folder. `here`: replace the current tab. `new_window`: always a new window.
pub fn open_target_with(app: &AppHandle, path: PathBuf, from: Option<&str>, start: Option<String>, here: bool, new_window: bool) {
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
    let is_dir = meta.is_dir();
    let (dir, initial) = if is_dir {
        match dunce::canonicalize(&path) {
            Ok(r) => (r, None),
            Err(e) => return fail(format!("The folder can’t be read ({e}).")),
        }
    } else {
        let (Some(parent), Some(name)) = (path.parent(), path.file_name().and_then(|s| s.to_str())) else {
            return fail("Its name isn’t valid text.".into());
        };
        let parent = if parent.as_os_str().is_empty() { Path::new(".") } else { parent };
        match dunce::canonicalize(parent) {
            Ok(r) => (r, Some(name.to_owned())),
            Err(e) => return fail(format!("Its folder can’t be read ({e}).")),
        }
    };
    let state = app.state::<AppState>();
    {
        let mut r = state.recents(app);
        match &initial {
            Some(name) => r.note_file(&dir.join(name)),
            None => r.note_project(&dir, None),
        }
    }

    let matching = |w: &Win| home_for(&w.roots, &dir, initial.as_deref());

    let mut wins = state.windows.lock().unwrap();
    let front = from.map(str::to_owned).or_else(|| focused_window(app).map(|w| w.label().to_owned()));
    // Prefer the window in front; else a window that already has this folder; else the front one.
    let target = if new_window {
        None
    } else {
        front
            .clone()
            .filter(|l| wins.get(l).is_some_and(|w| matching(w).is_some()))
            .or_else(|| wins.iter().find(|(_, w)| matching(w).is_some()).map(|(l, _)| l.clone()))
            .or_else(|| front.filter(|l| app.get_webview_window(l).is_some()))
            .or_else(|| app.webview_windows().keys().next().cloned())
    };
    let created = target.is_none();
    let label = target.unwrap_or_else(|| new_label(app));
    let w = wins.entry(label.clone()).or_default();
    let (root, rel) = match matching(w) {
        Some((id, rel)) => {
            let r = w.roots.iter_mut().find(|r| r.id == id).unwrap();
            if let Some(rel) = &rel {
                if !r.files.contains(rel) {
                    r.files.push(rel.clone());
                    r.files.sort();
                    let _ = app.emit_to(label.as_str(), "folio:tree", serde_json::json!({ "root": id }));
                }
            }
            (id, rel)
        }
        None => {
            let id = state.next_root.fetch_add(1, Ordering::Relaxed) + 1;
            let single = !is_dir;
            let watcher = watch::start(app.clone(), label.clone(), id, dir.clone(), single);
            let mut r = Root { id, path: dir.clone(), single, initial: initial.clone(), files: Vec::new(), folders: Vec::new(), open: Vec::new(), watcher };
            r.relist();
            if let Some(base) = history::base(app) {
                history::take_all(base, dir.clone(), r.files.clone());
            }
            w.roots.push(r);
            log::log(app, format!("  new folder {id} in window {label}"));
            (id, initial.clone())
        }
    };
    // A folder opens on the file you had open there last time.
    let rel = rel.or(start).or_else(|| {
        let last = state.recents(app).last_in(&dir)?;
        w.roots.iter().find(|r| r.id == root).filter(|r| r.files.contains(&last)).map(|_| last)
    });
    w.pending.push(Pending { root, path: rel.clone(), here });
    drop(wins);
    log::log(app, format!("  tab in window {label}: {rel:?} (folder {root})"));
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

/// On a Mac, one panel takes Markdown files or folders, whichever button or menu item opened it.
/// Elsewhere, `folder` picks the folder or the file dialog.
pub fn show_open_dialog(app: &AppHandle, folder: bool, from: Option<String>) {
    #[cfg(target_os = "macos")]
    {
        let _ = folder;
        let parent = from.as_deref().and_then(|l| app.get_webview_window(l)).and_then(|w| w.ns_window().ok()).map(|p| p as usize);
        let app2 = app.clone();
        let _ = app.run_on_main_thread(move || {
            open_panel::show(parent.map(|p| p as *mut std::ffi::c_void), files::MD_EXT, move |paths| {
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
            roots, take_pending, close_root, list_tree, set_open_dirs, read_file, write_file, create_file, pick, open_paths,
            open_local, open_url, print_page, ask, save_copy, doc_state, close_window,
            recents, recent_open, recent_forget, recent_pin, note_open,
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
        let mut r = Root { id: 1, path: path.to_owned(), single, initial: None, files: Vec::new(), folders: Vec::new(), open: Vec::new(), watcher: None };
        r.relist();
        r
    }

    #[test]
    fn a_file_opens_in_its_own_folder_never_one_above_it() {
        let dir = tmp("home");
        fs::create_dir_all(dir.join("sub")).unwrap();
        let at = |id, path: &Path, single| Root { id, ..root(path, single) };
        // The whole folder is open, and so is another file's folder beside it.
        let roots = [at(1, &dir, false), at(2, &dir.join("other"), true)];
        assert_eq!(home_for(&roots, &dir.join("sub"), Some("a.md")), None, "inside the open folder, but not in it");
        assert_eq!(home_for(&roots, &dir, Some("a.md")), Some((1, Some("a.md".into()))));
        assert_eq!(home_for(&roots, &dir.join("other"), Some("b.md")), Some((2, Some("b.md".into()))));
        assert_eq!(home_for(&roots, &dir, None), Some((1, None)));
        assert_eq!(home_for(&roots, &dir.join("other"), None), None, "opening a folder doesn't reuse a lone file's");
        // A folder opened as a folder wins over the same folder that came with a file.
        let both = [at(3, &dir, true), at(4, &dir, false)];
        assert_eq!(home_for(&both, &dir, Some("a.md")).map(|m| m.0), Some(4));
    }

    #[test]
    fn a_lone_files_folder_lists_subfolders_only_once_opened() {
        let dir = tmp("lone");
        fs::create_dir_all(dir.join("sub/deep")).unwrap();
        fs::create_dir_all(dir.join(".git")).unwrap();
        for f in ["a.md", "sub/b.md", "sub/deep/c.md", ".git/d.md"] {
            fs::write(dir.join(f), "x").unwrap();
        }
        let mut r = root(&dir, true);
        assert_eq!((r.files.clone(), r.folders.clone()), (vec!["a.md".to_owned()], vec!["sub".to_owned()]));

        r.set_open(&["sub".into(), "sub".into(), "../..".into(), ".git".into(), "nope".into()]);
        assert_eq!(r.open, ["sub"]);
        assert_eq!(r.files, ["a.md", "sub/b.md"]);
        assert_eq!(r.folders, ["sub", "sub/deep"]);

        r.set_open(&["sub".into(), "sub/deep".into()]);
        assert_eq!(r.files, ["a.md", "sub/b.md", "sub/deep/c.md"]);

        // A folder deleted behind our back closes; the rest stays.
        fs::remove_dir_all(dir.join("sub/deep")).unwrap();
        assert!(r.relist());
        assert_eq!(r.open, ["sub"]);
        assert_eq!(r.files, ["a.md", "sub/b.md"]);
        assert!(!r.relist(), "nothing changed since");

        r.set_open(&[]);
        assert_eq!((r.files.clone(), r.folders.clone()), (vec!["a.md".to_owned()], vec!["sub".to_owned()]));

        // A project lists everything itself, and has no folders to open one by one.
        let mut p = root(&dir, false);
        p.set_open(&["sub".into()]);
        assert!(p.open.is_empty() && p.folders.is_empty());
        assert_eq!(p.files, ["a.md", "sub/b.md"]);
    }
}
