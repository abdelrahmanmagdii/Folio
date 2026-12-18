//! What Folio remembers between runs: the workspaces you chose (folders, kept in the order you
//! put them), the tabs you had open in each, and the files you opened (File ▸ Open Recent).
//! Kept by the app in its own settings folder. The page can only ask to reopen an entry from
//! these lists, never an arbitrary path.

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const MAX_FILES: usize = 100;
/// The most tabs remembered for one workspace (or for the loose files).
pub const MAX_TABS: usize = 50;
/// What `version` the file is written as. 4: workspaces replace the recent folders ("projects").
const VERSION: u32 = 4;

/// A folder you chose to work in. Its place in the list only changes when you move it.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Workspace {
    pub path: PathBuf,
    /// The files you had open in it last time, relative to it, and the one in front.
    pub tabs: Vec<String>,
    pub active: Option<String>,
}

/// Files you had open that are outside every workspace.
#[derive(Serialize, Clone, Default, Debug, PartialEq)]
pub struct Loose {
    pub tabs: Vec<PathBuf>,
    pub active: Option<PathBuf>,
}

/// A folder from version 3 and before, when the folders you opened were kept as recent "projects".
#[derive(Serialize, Clone, Debug)]
pub struct Project {
    pub path: PathBuf,
    pub pinned: bool,
    pub last: Option<String>,
    pub opened: f64,
}

#[derive(Serialize, Clone, Debug)]
pub struct RecentFile {
    pub path: PathBuf,
    pub pinned: bool,
    pub opened: f64,
}

#[derive(Serialize, Default, Debug)]
pub struct Recents {
    /// Read from disk yet? (Files opened from Finder can arrive before the app finishes starting.)
    #[serde(skip)]
    pub loaded: bool,
    /// 2: files inside projects are listed too, not only files opened on their own.
    /// 3: files are kept most recently opened first.
    /// 4: workspaces, with their tabs.
    pub version: u32,
    pub workspaces: Vec<Workspace>,
    pub loose: Loose,
    /// The workspace in front when you last used Folio. None: the loose files, or nothing.
    pub current: Option<PathBuf>,
    pub files: Vec<RecentFile>,
    /// Version 3's folders, left as they were so an older Folio still finds them. Not used.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub projects: Vec<Project>,
}

fn now() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

fn store(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("recents.json"))
}

/* Reading is forgiving, one entry at a time: an entry with a missing or odd field is skipped or
   gets a default, and never costs the rest of the list. */
fn text(v: &Value) -> Option<String> {
    v.as_str().filter(|s| !s.is_empty()).map(str::to_owned)
}
fn texts(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(text).collect()).unwrap_or_default()
}
fn items<T>(v: &Value, f: impl Fn(&Value) -> Option<T>) -> Vec<T> {
    v.as_array().map(|a| a.iter().filter_map(f).collect()).unwrap_or_default()
}

impl Recents {
    /// The list as stored, or None if it isn't JSON at all.
    pub fn parse(data: &[u8]) -> Option<Self> {
        let v: Value = serde_json::from_slice(data).ok()?;
        if !v.is_object() {
            return None;
        }
        let mut r = Recents {
            version: v["version"].as_u64().map_or(0, |n| n.min(u32::MAX as u64) as u32),
            workspaces: items(&v["workspaces"], |w| {
                Some(Workspace { path: text(&w["path"])?.into(), tabs: texts(&w["tabs"]), active: text(&w["active"]) })
            }),
            loose: Loose {
                tabs: texts(&v["loose"]["tabs"]).into_iter().map(PathBuf::from).collect(),
                active: text(&v["loose"]["active"]).map(PathBuf::from),
            },
            current: text(&v["current"]).map(PathBuf::from),
            files: items(&v["files"], |f| {
                Some(RecentFile {
                    path: text(&f["path"])?.into(),
                    pinned: f["pinned"].as_bool().unwrap_or(false),
                    opened: f["opened"].as_f64().unwrap_or(0.0),
                })
            }),
            projects: items(&v["projects"], |p| {
                Some(Project {
                    path: text(&p["path"])?.into(),
                    pinned: p["pinned"].as_bool().unwrap_or(false),
                    last: text(&p["last"]),
                    opened: p["opened"].as_f64().unwrap_or(0.0),
                })
            }),
            ..Default::default()
        };
        // Two entries for one folder: the first stays.
        let mut seen = std::collections::HashSet::new();
        r.workspaces.retain(|w| seen.insert(w.path.clone()));
        Some(r)
    }

    pub fn load(app: &AppHandle) -> Self {
        let path = store(app);
        let data = path.as_ref().and_then(|p| std::fs::read(p).ok());
        let mut r = match data.as_deref().map(Self::parse) {
            Some(Some(r)) => r,
            // Unreadable: keep a copy before it's written over, so nothing is lost for good.
            Some(None) => {
                if let Some(p) = &path {
                    let _ = std::fs::copy(p, p.with_extension("json.unreadable"));
                }
                Self::default()
            }
            None => Self::default(),
        };
        r.loaded = true;
        r.upgrade();
        r
    }

    /// Bring a list written by an older Folio up to date.
    fn upgrade(&mut self) {
        if self.version >= VERSION {
            return;
        }
        // Version 1 only remembered each project's last file: start the document list from those.
        if self.version < 2 {
            for p in &self.projects {
                let Some(last) = &p.last else { continue };
                let path = p.path.join(last);
                if !self.files.iter().any(|f| f.path == path) {
                    self.files.push(RecentFile { path, pinned: false, opened: p.opened });
                }
            }
        }
        // Version 2 kept files in the order they were first opened.
        if self.version < 3 {
            self.files.sort_by(|a, b| b.opened.total_cmp(&a.opened));
        }
        // The folders you opened become workspaces, in the order the list showed them: pinned
        // ones first. None is dropped: not one on a drive that isn't connected, nor one inside
        // another. The file you last had open in each becomes its tab. Paths are made canonical
        // where they can be (files are matched to workspaces by their canonical paths).
        let pinned = self.projects.iter().filter(|p| p.pinned);
        let ordered: Vec<_> = pinned.chain(self.projects.iter().filter(|p| !p.pinned)).cloned().collect();
        for p in ordered {
            let path = dunce::canonicalize(&p.path).unwrap_or(p.path);
            if !self.is_workspace(&path) {
                self.workspaces.push(Workspace { path, tabs: p.last.iter().cloned().collect(), active: p.last });
            }
        }
        self.version = VERSION;
    }

    pub fn save(&self, app: &AppHandle) {
        let Some(p) = store(app) else { return };
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let tmp = p.with_extension("json.tmp");
        if let Ok(data) = serde_json::to_vec_pretty(self) {
            if std::fs::write(&tmp, data).is_ok() {
                let _ = std::fs::rename(&tmp, &p);
            }
        }
    }

    /* ------------------------------------------------------------ workspaces */

    pub fn workspace(&self, path: &Path) -> Option<&Workspace> {
        self.workspaces.iter().find(|w| w.path == path)
    }

    pub fn is_workspace(&self, path: &Path) -> bool {
        self.workspace(path).is_some()
    }

    /// A new workspace goes at the end, so the ones you have keep their places (and their ⌘
    /// numbers). Returns whether it was new.
    pub fn add_workspace(&mut self, path: &Path) -> bool {
        if self.is_workspace(path) {
            return false;
        }
        self.workspaces.push(Workspace { path: path.to_owned(), tabs: Vec::new(), active: None });
        true
    }

    /// Take a folder off the list. Nothing on disk changes, and the files you opened there stay
    /// in Open Recent.
    pub fn remove_workspace(&mut self, path: &Path) -> bool {
        let before = self.workspaces.len();
        self.workspaces.retain(|w| w.path != path);
        if self.current.as_deref() == Some(path) {
            self.current = None;
        }
        before != self.workspaces.len()
    }

    /// Move a workspace up (negative) or down the list. Returns whether it moved.
    pub fn move_workspace(&mut self, path: &Path, by: isize) -> bool {
        let Some(at) = self.workspaces.iter().position(|w| w.path == path) else { return false };
        let to = (at as isize + by).clamp(0, self.workspaces.len() as isize - 1) as usize;
        if to == at {
            return false;
        }
        let w = self.workspaces.remove(at);
        self.workspaces.insert(to, w);
        true
    }

    /// The workspace a file belongs to: the deepest one that holds it. Paths are compared by
    /// whole components, so `/a/b` holds `/a/b/c.md` but not `/a/bc/d.md`. Both are canonical.
    pub fn home_of(&self, file: &Path) -> Option<&Path> {
        self.workspaces
            .iter()
            .map(|w| w.path.as_path())
            .filter(|w| file != *w && file.starts_with(w))
            .max_by_key(|w| w.components().count())
    }

    /// Remember a workspace's tabs (relative paths, already checked by the caller).
    pub fn set_tabs(&mut self, path: &Path, mut tabs: Vec<String>, active: Option<String>) {
        let Some(w) = self.workspaces.iter_mut().find(|w| w.path == path) else { return };
        let mut seen = std::collections::HashSet::new();
        tabs.retain(|t| seen.insert(t.clone()));
        tabs.truncate(MAX_TABS);
        w.active = active.filter(|a| tabs.contains(a));
        w.tabs = tabs;
    }

    /// Remember the loose files' tabs (full paths, already checked by the caller).
    pub fn set_loose(&mut self, mut tabs: Vec<PathBuf>, active: Option<PathBuf>) {
        let mut seen = std::collections::HashSet::new();
        tabs.retain(|t| seen.insert(t.clone()));
        tabs.truncate(MAX_TABS);
        self.loose.active = active.filter(|a| tabs.contains(a));
        self.loose.tabs = tabs;
    }

    /* ------------------------------------------------------------ recent files */

    /// The file you just opened goes on top: the list is most recently opened first. It is only
    /// shown where that order is safe (a menu, the file finder, the sidebar's Recent list, which
    /// holds still under the pointer), never as a list that reorders while you use it.
    pub fn note_file(&mut self, path: &Path) {
        let pinned = match self.files.iter().position(|f| f.path == path) {
            Some(0) => {
                self.files[0].opened = now();
                return;
            }
            Some(i) => self.files.remove(i).pinned,
            None => false,
        };
        self.files.insert(0, RecentFile { path: path.to_owned(), pinned, opened: now() });
        while self.files.iter().filter(|f| !f.pinned).count() > MAX_FILES {
            let oldest = self.files.iter().enumerate().rev().filter(|(_, f)| !f.pinned).min_by(|a, b| a.1.opened.total_cmp(&b.1.opened)).map(|(i, _)| i);
            let Some(i) = oldest else { break };
            self.files.remove(i);
        }
    }

    pub fn is_listed(&self, path: &Path) -> bool {
        self.files.iter().any(|f| f.path == path)
    }

    pub fn forget(&mut self, path: &Path) {
        self.files.retain(|f| f.path != path);
    }

    /// Empty the recent files. Pinned ones stay.
    pub fn clear_files(&mut self) {
        self.files.retain(|f| f.pinned);
    }

    /// Drop recent files that were deleted or moved away. Pinned ones stay, and so does anything
    /// on a drive that just isn't plugged in. Workspaces are never dropped: you chose them, so
    /// only you take them off. Returns whether the list changed.
    pub fn prune(&mut self) -> bool {
        let before = self.files.len();
        self.files.retain(|f| f.pinned || !gone(&f.path));
        before != self.files.len()
    }

    pub fn pin(&mut self, path: &Path, pinned: bool) {
        if let Some(f) = self.files.iter_mut().find(|f| f.path == path) {
            f.pinned = pinned;
        }
    }
}

/// Is it gone for good? Something on a drive that isn't connected is only away: then the
/// nearest folder that still exists is the place drives are mounted (or nothing at all).
fn gone(path: &Path) -> bool {
    if path.is_file() {
        return false;
    }
    let Some(near) = path.ancestors().skip(1).find(|a| a.exists()) else { return false };
    const MOUNTS: &[&str] = &["/Volumes", "/media", "/mnt", "/run/media"];
    let mounts = |p: &Path| MOUNTS.iter().any(|m| p == Path::new(m));
    !(mounts(near) || near.parent().is_some_and(mounts))
}

/// Save the list, tell every window, and rebuild File ▸ Open Recent.
pub fn changed(app: &AppHandle) {
    app.state::<crate::AppState>().recents(app).save(app);
    let _ = app.emit("folio:recents", ());
    crate::menu::refresh_recent(app);
}

/// `~/Documents/notes` instead of the full home path.
pub fn display(app: &AppHandle, p: &Path) -> String {
    if let Ok(home) = app.path().home_dir() {
        if let Ok(rest) = p.strip_prefix(&home) {
            let sep = std::path::MAIN_SEPARATOR;
            return if rest.as_os_str().is_empty() { "~".into() } else { format!("~{sep}{}", rest.display()) };
        }
    }
    p.display().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(ws: &[Workspace]) -> Vec<String> {
        ws.iter().map(|w| w.path.display().to_string()).collect()
    }

    #[test]
    fn list_rules() {
        let mut r = Recents::default();
        for i in 0..120 {
            r.note_file(Path::new(&format!("/f{i}.md")));
        }
        r.note_file(Path::new("/f3.md")); // already dropped, so it comes back as new
        assert_eq!(r.files.len(), 100);
        assert_eq!(r.files[0].path, Path::new("/f3.md"));
        assert!(!r.is_listed(Path::new("/etc")), "only listed paths can be reopened");
        r.forget(Path::new("/f3.md"));
        assert!(!r.is_listed(Path::new("/f3.md")));
    }

    #[test]
    fn reopening_moves_a_file_to_the_top() {
        let mut r = Recents::default();
        for name in ["/a.md", "/b.md", "/c.md"] {
            r.note_file(Path::new(name));
        }
        r.pin(Path::new("/a.md"), true);
        r.note_file(Path::new("/a.md"));
        let order: Vec<_> = r.files.iter().map(|f| f.path.display().to_string()).collect();
        assert_eq!(order, ["/a.md", "/c.md", "/b.md"]);
        assert!(r.files[0].pinned, "moving to the top keeps the pin");
        assert!(r.files.windows(2).all(|w| w[0].opened >= w[1].opened));
    }

    #[test]
    fn pinned_documents_stay() {
        let mut r = Recents::default();
        r.note_file(Path::new("/keep.md"));
        r.pin(Path::new("/keep.md"), true);
        for i in 0..150 {
            r.note_file(Path::new(&format!("/f{i}.md")));
        }
        assert!(r.is_listed(Path::new("/keep.md")), "pinned documents are never dropped");
        r.note_file(Path::new("/keep.md"));
        assert!(r.files.iter().any(|f| f.path == Path::new("/keep.md") && f.pinned), "reopening keeps the pin");
    }

    #[test]
    fn clearing_keeps_pinned_documents() {
        let mut r = Recents::default();
        for name in ["/a.md", "/b.md", "/c.md"] {
            r.note_file(Path::new(name));
        }
        r.pin(Path::new("/b.md"), true);
        r.clear_files();
        assert_eq!(r.files.len(), 1);
        assert!(r.is_listed(Path::new("/b.md")));
    }

    #[test]
    fn pruning_drops_deleted_files_but_never_a_workspace() {
        let dir = std::env::temp_dir().join(format!("folio-test-prune-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("proj")).unwrap();
        std::fs::write(dir.join("here.md"), "x").unwrap();
        let mut r = Recents::default();
        r.add_workspace(&dir.join("proj"));
        r.add_workspace(&dir.join("deleted-proj"));
        r.note_file(&dir.join("here.md"));
        r.note_file(&dir.join("deleted.md"));
        r.note_file(&dir.join("deleted-folder/a.md"));
        r.note_file(&dir.join("pinned-but-deleted.md"));
        r.pin(&dir.join("pinned-but-deleted.md"), true);
        assert!(r.prune());
        let left: Vec<_> = r.files.iter().map(|f| f.path.clone()).collect();
        assert_eq!(left, [dir.join("pinned-but-deleted.md"), dir.join("here.md")]);
        // On a drive that isn't connected it's only away, so it stays.
        #[cfg(target_os = "macos")]
        {
            let away = Path::new("/Volumes/folio-test-no-such-drive/notes/a.md");
            r.note_file(away);
            assert!(!r.prune() && r.is_listed(away));
            r.forget(away);
        }
        assert!(r.is_workspace(&dir.join("proj")) && r.is_workspace(&dir.join("deleted-proj")), "workspaces are only removed by you");
        assert!(!r.prune(), "nothing more to drop");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn workspaces_keep_their_order_until_you_move_them() {
        let mut r = Recents::default();
        for p in ["/one", "/two", "/three"] {
            assert!(r.add_workspace(Path::new(p)));
        }
        assert!(!r.add_workspace(Path::new("/one")), "adding one again changes nothing");
        r.note_file(Path::new("/two/a.md")); // using one doesn't move it
        assert_eq!(paths(&r.workspaces), ["/one", "/two", "/three"]);
        assert!(r.move_workspace(Path::new("/three"), -1));
        assert_eq!(paths(&r.workspaces), ["/one", "/three", "/two"]);
        assert!(!r.move_workspace(Path::new("/one"), -1), "the first can't go higher");
        assert!(!r.move_workspace(Path::new("/two"), 1), "the last can't go lower");
        assert!(r.move_workspace(Path::new("/one"), 1));
        assert_eq!(paths(&r.workspaces), ["/three", "/one", "/two"]);
        r.current = Some("/one".into());
        r.note_file(Path::new("/one/x.md"));
        assert!(r.remove_workspace(Path::new("/one")));
        assert_eq!(paths(&r.workspaces), ["/three", "/two"]);
        assert_eq!(r.current, None, "a removed workspace isn't the current one");
        assert!(r.is_listed(Path::new("/one/x.md")), "its files stay in Open Recent");
        assert!(!r.remove_workspace(Path::new("/one")));
    }

    #[test]
    fn a_file_belongs_to_the_deepest_workspace_holding_it() {
        let mut r = Recents::default();
        for p in ["/a", "/a/b/c", "/a/b", "/z"] {
            r.add_workspace(Path::new(p));
        }
        let home = |f: &str| r.home_of(Path::new(f)).map(|p| p.display().to_string());
        assert_eq!(home("/a/x.md").as_deref(), Some("/a"));
        assert_eq!(home("/a/b/x.md").as_deref(), Some("/a/b"));
        assert_eq!(home("/a/b/c/d/e/x.md").as_deref(), Some("/a/b/c"), "the deepest wins, whatever the list order");
        assert_eq!(home("/a/bc/x.md").as_deref(), Some("/a"), "/a/b doesn't hold /a/bc: whole components only");
        assert_eq!(home("/ab/x.md"), None);
        assert_eq!(home("/a"), None, "a workspace isn't inside itself");
        assert_eq!(home("/elsewhere/x.md"), None);
    }

    #[test]
    fn tabs_are_remembered_per_workspace_and_survive_a_save() {
        let mut r = Recents::default();
        r.add_workspace(Path::new("/w"));
        r.set_tabs(Path::new("/w"), vec!["a.md".into(), "sub/b.md".into()], Some("sub/b.md".into()));
        r.set_tabs(Path::new("/not-a-workspace"), vec!["x.md".into()], None);
        r.set_loose(vec!["/l/one.md".into(), "/m/two.md".into()], Some("/elsewhere.md".into()));
        r.current = Some("/w".into());
        r.note_file(Path::new("/w/a.md"));
        let back = Recents::parse(&serde_json::to_vec(&r).unwrap()).unwrap();
        assert_eq!(back.version, 0, "a list made in memory has no version until it's loaded");
        assert_eq!(back.workspaces, r.workspaces);
        assert_eq!(back.workspaces[0].active.as_deref(), Some("sub/b.md"));
        assert_eq!(back.loose.tabs, [PathBuf::from("/l/one.md"), PathBuf::from("/m/two.md")]);
        assert_eq!(back.loose.active, None, "the front tab must be one of the tabs");
        assert_eq!(back.current.as_deref(), Some(Path::new("/w")));
        assert_eq!(back.files.len(), 1);
        let many: Vec<String> = (0..80).map(|i| format!("f{i}.md")).collect();
        r.set_tabs(Path::new("/w"), many, Some("f79.md".into()));
        assert_eq!(r.workspaces[0].tabs.len(), MAX_TABS);
        assert_eq!(r.workspaces[0].active, None, "a tab past the limit isn't remembered");
    }

    /// A list as Folio 0.1 (version 3) wrote it: projects and files.
    const VERSION_3: &str = r#"{
      "version": 3,
      "projects": [
        { "path": "/Users/me/notes", "pinned": false, "last": "inbox.md", "opened": 1765000000000 },
        { "path": "/Users/me/code/app", "pinned": true, "last": "docs/plan.md", "opened": 1764000000000 },
        { "path": "/Users/me/code/app/docs", "pinned": false, "last": null, "opened": 1763000000000 },
        { "path": "/Volumes/Archive/old-notes", "pinned": false, "opened": 1762000000000 },
        { "path": "/Users/me/pinned-too", "pinned": true, "last": "a.md", "opened": 1761000000000 },
        { "path": "/Users/me/notes", "pinned": false, "opened": 1 },
        { "pinned": true, "opened": 5 },
        { "path": 42 }
      ],
      "files": [
        { "path": "/Users/me/notes/inbox.md", "pinned": false, "opened": 1765000000000 },
        { "path": "/Users/me/code/app/docs/plan.md", "pinned": true, "opened": 1764000000000 },
        { "path": "/tmp/loose.md", "opened": "yesterday" },
        { "opened": 3 }
      ],
      "someday": { "a field": "from a newer Folio" }
    }"#;

    #[test]
    fn a_version_3_list_becomes_workspaces_and_loses_nothing() {
        let mut r = Recents::parse(VERSION_3.as_bytes()).unwrap();
        r.upgrade();
        assert_eq!(r.version, VERSION);
        // Pinned first, then the rest in the order the old list showed them; nested and unplugged
        // ones included; entries without a path skipped.
        assert_eq!(
            paths(&r.workspaces),
            ["/Users/me/code/app", "/Users/me/pinned-too", "/Users/me/notes", "/Users/me/code/app/docs", "/Volumes/Archive/old-notes"]
        );
        let app = &r.workspaces[0];
        assert_eq!((app.tabs.clone(), app.active.as_deref()), (vec!["docs/plan.md".to_owned()], Some("docs/plan.md")));
        assert!(r.workspaces[3].tabs.is_empty() && r.workspaces[3].active.is_none());
        // Files follow the deepest workspace.
        assert_eq!(r.home_of(Path::new("/Users/me/code/app/docs/plan.md")), Some(Path::new("/Users/me/code/app/docs")));
        assert_eq!(r.home_of(Path::new("/Users/me/code/app/src/x.md")), Some(Path::new("/Users/me/code/app")));
        // The recent files are all kept, pins and order included; an odd field gets a default.
        let files: Vec<_> = r.files.iter().map(|f| (f.path.display().to_string(), f.pinned)).collect();
        assert_eq!(files, [("/Users/me/notes/inbox.md".into(), false), ("/Users/me/code/app/docs/plan.md".into(), true), ("/tmp/loose.md".into(), false)]);
        // Upgrading again changes nothing, and the old folders are still written for an older Folio.
        r.upgrade();
        assert_eq!(r.workspaces.len(), 5);
        let saved: Value = serde_json::to_value(&r).unwrap();
        assert_eq!(saved["version"], 4);
        assert_eq!(saved["projects"].as_array().map(Vec::len), Some(6));
        let again = Recents::parse(&serde_json::to_vec(&r).unwrap()).unwrap();
        assert_eq!(again.workspaces, r.workspaces, "a version 4 list reads back as it was");
    }

    #[test]
    fn upgrade_lists_each_projects_last_file_once() {
        let mut r = Recents::parse(br#"{ "projects": [{ "path": "/p", "last": "docs/a.md", "opened": 2 }], "files": [{ "path": "/p/docs/a.md", "opened": 1 }] }"#).unwrap();
        r.upgrade();
        assert_eq!(r.files.len(), 1);
        assert_eq!(r.files[0].path, Path::new("/p/docs/a.md"));
        assert_eq!(paths(&r.workspaces), ["/p"]);
        let mut r = Recents::parse(br#"{ "version": 1, "projects": [{ "path": "/q", "last": "b.md", "opened": 2 }] }"#).unwrap();
        r.upgrade();
        assert_eq!(r.files[0].path, Path::new("/q/b.md"));
    }

    #[test]
    fn upgrade_puts_the_most_recent_file_first() {
        let file = |p: &str, opened: f64| RecentFile { path: p.into(), pinned: false, opened };
        let mut r = Recents { version: 2, files: vec![file("/old.md", 1.0), file("/new.md", 3.0), file("/mid.md", 2.0)], ..Default::default() };
        r.upgrade();
        let order: Vec<_> = r.files.iter().map(|f| f.path.display().to_string()).collect();
        assert_eq!(order, ["/new.md", "/mid.md", "/old.md"]);
        assert_eq!(r.version, VERSION);
    }

    #[test]
    fn odd_or_broken_lists_dont_take_the_rest_with_them() {
        assert!(Recents::parse(b"not json").is_none());
        assert!(Recents::parse(b"[1, 2]").is_none());
        let r = Recents::parse(br#"{ "version": "four", "workspaces": [{ "path": "/w", "tabs": ["a.md", 7, ""], "active": false }, { "tabs": [] }, { "path": "/w" }], "loose": "nope", "current": 9 }"#).unwrap();
        assert_eq!(r.version, 0);
        assert_eq!(r.workspaces, [Workspace { path: "/w".into(), tabs: vec!["a.md".into()], active: None }]);
        assert_eq!(r.loose, Loose::default());
        assert_eq!(r.current, None);
    }
}
