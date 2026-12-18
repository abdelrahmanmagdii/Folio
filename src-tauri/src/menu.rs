//! The menu bar. Items that act on a document are sent to the window in front as
//! `folio:menu` events; the page runs the same code as its keyboard shortcuts.

use std::path::PathBuf;
use tauri::menu::{AboutMetadata, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Runtime};

const FILE: &str = "file";
const RECENT: &str = "open_recent";
/// How many files File ▸ Open Recent lists, not counting pinned ones.
const RECENT_ROWS: usize = 10;

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let item = |id: &str, text: &str, accel: Option<&str>| MenuItem::with_id(app, id, text, true, accel);
    let sep = || PredefinedMenuItem::separator(app);

    let close_tab = item("close_tab", "Close Tab", Some("CmdOrCtrl+W"))?;
    let close = item("close_window", "Close Window", Some("CmdOrCtrl+Shift+W"))?;
    let new_tab = item("new_tab", "New Tab", Some("CmdOrCtrl+T"))?;
    let (s1, s2, s3, s4, s5) = (sep()?, sep()?, sep()?, sep()?, sep()?);
    let history = item("version_history", "Version History…", None)?;
    let deleted = item("deleted_files", "Deleted Files…", None)?;
    let file_items = [
        item("new_file_anywhere", "New File…", Some("CmdOrCtrl+N"))?,
        item("new_file", "New File in This Folder", Some("CmdOrCtrl+Alt+N"))?,
        item("new_window", "New Window", Some("CmdOrCtrl+Shift+N"))?,
        item("open", "Open…", Some("CmdOrCtrl+O"))?,
        item("open_folder", "Add Workspace…", Some("CmdOrCtrl+Shift+O"))?,
        item("find_file", "Go to File…", Some("CmdOrCtrl+P"))?,
        item("save", "Save", Some("CmdOrCtrl+S"))?,
        item("print", "Print…", None)?,
    ];
    let [nfa, nf, nw, op, of, gf, sv, pr] = &file_items;
    // Filled by `refresh_recent` once the app is running.
    let recent = Submenu::with_id_and_items(app, RECENT, "Open Recent", true, &[])?;
    let mut list: Vec<&dyn IsMenuItem<R>> = vec![&new_tab, nfa, nf, nw, &s1, op, of, &recent, gf, &s5, &history, &deleted, &s2, &close_tab, &close, sv, &s3, pr];
    // Windows and Linux have no app menu, so Settings and Quit live in File.
    let (settings_item, quit_item) = (item("settings", "Settings…", Some("CmdOrCtrl+,"))?, item("quit", "Quit", Some("CmdOrCtrl+Q"))?);
    if !cfg!(target_os = "macos") {
        list.extend([&s4 as &dyn IsMenuItem<R>, &settings_item, &quit_item]);
    }
    let file = Submenu::with_id_and_items(app, FILE, "File", true, &list)?;

    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &sep()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &sep()?,
            &item("copy_markdown", "Copy Markdown", Some("CmdOrCtrl+Shift+C"))?,
            &item("find", "Find…", Some("CmdOrCtrl+F"))?,
        ],
    )?;

    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            // ⌘1 to ⌘9 switch workspaces (handled by the page), so the views take ⌥⌘1 to ⌥⌘3.
            &item("read", "Read", Some("CmdOrCtrl+Alt+1"))?,
            &item("split", "Edit with Preview", Some("CmdOrCtrl+Alt+2"))?,
            &item("write", "Edit", Some("CmdOrCtrl+Alt+3"))?,
            &item("toggle_edit", "Switch Reading and Editing", Some("CmdOrCtrl+Shift+E"))?,
            &item("follow", "Follow Changes", Some("CmdOrCtrl+Shift+L"))?,
            &sep()?,
            &item("sidebar", "Show or Hide Sidebar", Some("CmdOrCtrl+Backslash"))?,
            &sep()?,
            &item("bigger", "Bigger Text", Some("CmdOrCtrl+Equal"))?,
            &item("smaller", "Smaller Text", Some("CmdOrCtrl+Minus"))?,
            &item("actual_size", "Default Text Size", Some("CmdOrCtrl+0"))?,
            &sep()?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;

    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, Some("Zoom"))?,
            &sep()?,
            &item("next_tab", "Show Next Tab", Some("Ctrl+Tab"))?,
            &item("prev_tab", "Show Previous Tab", Some("Ctrl+Shift+Tab"))?,
        ],
    )?;

    #[cfg(target_os = "macos")]
    {
        let about = AboutMetadata {
            comments: Some("Read and edit Markdown on your Mac. Nothing leaves your computer.".into()),
            ..Default::default()
        };
        let app_menu = Submenu::with_items(
            app,
            "Folio",
            true,
            &[
                &PredefinedMenuItem::about(app, Some("About Folio"), Some(about))?,
                &sep()?,
                &settings_item,
                &sep()?,
                &PredefinedMenuItem::services(app, None)?,
                &sep()?,
                &PredefinedMenuItem::hide(app, None)?,
                &PredefinedMenuItem::hide_others(app, None)?,
                &PredefinedMenuItem::show_all(app, None)?,
                &sep()?,
                &item("quit", "Quit Folio", Some("CmdOrCtrl+Q"))?,
            ],
        )?;
        window.set_as_windows_menu_for_nsapp()?;
        Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = AboutMetadata::default;
        let _ = (&quit_item,);
        Menu::with_items(app, &[&file, &edit, &view, &window])
    }
}

/// What File ▸ Open Recent lists: pinned files in the order you pinned them, then the files you
/// opened last, latest first. A name that appears twice gets its folder beside it.
pub fn recent_rows(files: &[crate::recents::RecentFile]) -> (Vec<(PathBuf, String)>, Vec<(PathBuf, String)>) {
    let shown: Vec<&crate::recents::RecentFile> = files
        .iter()
        .filter(|f| f.pinned)
        .chain(files.iter().filter(|f| !f.pinned).take(RECENT_ROWS))
        .collect();
    let name = |p: &PathBuf| p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let row = |f: &&crate::recents::RecentFile| {
        let n = name(&f.path);
        let twin = shown.iter().any(|o| o.path != f.path && name(&o.path) == n);
        let folder = f.path.parent().and_then(|d| d.file_name()).map(|d| d.to_string_lossy().into_owned());
        let label = match folder {
            Some(d) if twin => format!("{n} — {d}"),
            _ => n,
        };
        (f.path.clone(), label)
    };
    (shown.iter().filter(|f| f.pinned).map(row).collect(), shown.iter().filter(|f| !f.pinned).map(row).collect())
}

/// Rebuild File ▸ Open Recent from the list. A menu is put away before you choose from it again,
/// so it can follow what you opened last; nothing that stays on screen is ordered this way.
pub fn refresh_recent(app: &AppHandle) {
    let app = app.clone();
    let handle = app.clone();
    // Menus belong to the main thread. This runs there later, so the caller never waits on it.
    let _ = handle.run_on_main_thread(move || {
        let (pinned, recent) = {
            let state = app.state::<crate::AppState>();
            let r = state.recents(&app);
            let there: Vec<crate::recents::RecentFile> = r.files.iter().filter(|f| f.path.is_file()).cloned().collect();
            recent_rows(&there)
        };
        let Some(menu) = app.menu() else { return };
        let Some(file) = menu.get(FILE) else { return };
        let Some(sub) = file.as_submenu().and_then(|f| f.get(RECENT)) else { return };
        let Some(sub) = sub.as_submenu() else { return };
        while let Ok(Some(_)) = sub.remove_at(0) {}
        let add = |rows: &[(PathBuf, String)]| {
            for (path, label) in rows {
                if let Ok(it) = MenuItem::with_id(&app, format!("recent:{}", path.display()), label, true, None::<&str>) {
                    let _ = sub.append(&it);
                }
            }
        };
        let sep = || {
            if let Ok(s) = PredefinedMenuItem::separator(&app) {
                let _ = sub.append(&s);
            }
        };
        add(&pinned);
        if !pinned.is_empty() && !recent.is_empty() {
            sep();
        }
        add(&recent);
        if !pinned.is_empty() || !recent.is_empty() {
            sep();
        }
        // Clearing leaves pinned files, so there is only something to clear when others are listed.
        if let Ok(it) = MenuItem::with_id(&app, "clear_recent", "Clear Menu", !recent.is_empty(), None::<&str>) {
            let _ = sub.append(&it);
        }
    });
}

pub fn handle(app: &AppHandle, id: &str) {
    match id {
        "quit" => crate::close_all(app),
        "clear_recent" => {
            app.state::<crate::AppState>().recents(app).clear_files();
            crate::recents::changed(app);
        }
        id if id.starts_with("recent:") => {
            let from = crate::focused_window(app).map(|w| w.label().to_owned());
            crate::open_target(app, PathBuf::from(&id[7..]), from.as_deref());
        }
        "new_window" => crate::new_empty_window(app),
        // Goes through the normal close, which asks the page about unsaved edits.
        "close_window" => {
            if let Some(w) = crate::focused_window(app) {
                let _ = w.close();
            }
        }
        "new_file_anywhere" => crate::new_file_dialog(app, crate::focused_window(app).map(|w| w.label().to_owned())),
        id if id.starts_with("ctx:") => {
            if let Some(w) = crate::focused_window(app) {
                let _ = app.emit_to(w.label(), "folio:ctx", &id[4..]);
            }
        }
        "open" | "open_folder" => {
            let from = crate::focused_window(app).map(|w| w.label().to_owned());
            crate::show_open_dialog(app, id == "open_folder", from);
        }
        _ => {
            if let Some(w) = crate::focused_window(app) {
                let _ = app.emit_to(w.label(), "folio:menu", id);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::recents::RecentFile;

    #[test]
    fn open_recent_lists_pinned_then_the_latest_ten() {
        let file = |p: &str, pinned| RecentFile { path: PathBuf::from(p), pinned, opened: 0.0 };
        let mut files = vec![file("/a/notes.md", false), file("/b/keep.md", true), file("/b/notes.md", false)];
        files.extend((0..12).map(|i| file(&format!("/c/f{i}.md"), false)));
        files.push(file("/z/old-but-pinned.md", true));
        let (pinned, recent) = recent_rows(&files);
        assert_eq!(pinned.iter().map(|r| r.1.as_str()).collect::<Vec<_>>(), ["keep.md", "old-but-pinned.md"]);
        assert_eq!(recent.len(), 10);
        // Latest first, and two files with one name say which folder each is in.
        assert_eq!((recent[0].1.as_str(), recent[1].1.as_str(), recent[2].1.as_str()), ("notes.md — a", "notes.md — b", "f0.md"));
        assert_eq!(recent[0].0, PathBuf::from("/a/notes.md"));
    }
}
