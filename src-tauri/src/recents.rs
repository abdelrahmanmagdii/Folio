//! Folders and files you've opened: the sidebar's recent locations, and File ▸ Open Recent.
//! Kept by the app in its own settings folder. The page can only ask to reopen an entry
//! from this list, never an arbitrary path.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const MAX_PROJECTS: usize = 30;
const MAX_FILES: usize = 100;

#[derive(Serialize, Deserialize, Clone)]
pub struct Project {
    pub path: PathBuf,
    #[serde(default)]
    pub pinned: bool,
    /// The file you last had open there, reopened when you come back.
    #[serde(default)]
    pub last: Option<String>,
    pub opened: f64,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct RecentFile {
    pub path: PathBuf,
    #[serde(default)]
    pub pinned: bool,
    pub opened: f64,
}

#[derive(Serialize, Deserialize, Default)]
pub struct Recents {
    /// Read from disk yet? (Files opened from Finder can arrive before the app finishes starting.)
    #[serde(skip)]
    pub loaded: bool,
    /// 2: files inside projects are listed too, not only files opened on their own.
    /// 3: files are kept most recently opened first.
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub projects: Vec<Project>,
    #[serde(default)]
    pub files: Vec<RecentFile>,
}

fn now() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

fn store(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("recents.json"))
}

impl Recents {
    pub fn load(app: &AppHandle) -> Self {
        let mut r: Self = store(app)
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        r.loaded = true;
        r.upgrade();
        r
    }

    /// Older lists only remembered each project's last file (start the document list from those),
    /// and then kept files in the order they were first opened.
    fn upgrade(&mut self) {
        if self.version >= 3 {
            return;
        }
        if self.version < 2 {
            for p in &self.projects {
                let Some(last) = &p.last else { continue };
                let path = p.path.join(last);
                if !self.files.iter().any(|f| f.path == path) {
                    self.files.push(RecentFile { path, pinned: false, opened: p.opened });
                }
            }
        }
        self.version = 3;
        self.files.sort_by(|a, b| b.opened.total_cmp(&a.opened));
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

    /// New folders go on top. Reopening one leaves it where it is: the folder list is a stable
    /// place to find things, unlike the recent files.
    pub fn note_project(&mut self, root: &Path, last: Option<&str>) {
        let at = self.projects.iter().position(|p| p.path == root).unwrap_or_else(|| {
            self.projects.insert(0, Project { path: root.to_owned(), pinned: false, last: None, opened: 0.0 });
            0
        });
        let p = &mut self.projects[at];
        p.opened = now();
        if let Some(l) = last {
            p.last = Some(l.to_owned());
        }
        while self.projects.iter().filter(|p| !p.pinned).count() > MAX_PROJECTS {
            let oldest = self.projects.iter().enumerate().rev().filter(|(_, p)| !p.pinned).min_by(|a, b| a.1.opened.total_cmp(&b.1.opened)).map(|(i, _)| i);
            let Some(i) = oldest else { break };
            self.projects.remove(i);
        }
    }

    /// The file you just opened goes on top: the list is most recently opened first. It is only
    /// shown where that order is safe (a menu, the file finder), never as a list that stays on screen.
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

    pub fn last_in(&self, root: &Path) -> Option<String> {
        self.projects.iter().find(|p| p.path == root).and_then(|p| p.last.clone())
    }

    pub fn is_project(&self, path: &Path) -> bool {
        self.projects.iter().any(|p| p.path == path)
    }

    pub fn is_listed(&self, path: &Path) -> bool {
        self.is_project(path) || self.files.iter().any(|f| f.path == path)
    }

    /// Remove a file, or a project along with the documents listed from it.
    pub fn forget(&mut self, path: &Path) {
        let project = self.is_project(path);
        self.projects.retain(|p| p.path != path);
        self.files.retain(|f| f.path != path && !(project && f.path.starts_with(path)));
    }

    /// Empty the recent files. Pinned ones stay.
    pub fn clear_files(&mut self) {
        self.files.retain(|f| f.pinned);
    }

    /// Drop files and folders that were deleted or moved away. Pinned ones stay, and so does
    /// anything on a drive that just isn't plugged in. Returns whether the list changed.
    pub fn prune(&mut self) -> bool {
        let before = (self.files.len(), self.projects.len());
        self.files.retain(|f| f.pinned || !gone(&f.path, false));
        self.projects.retain(|p| p.pinned || !gone(&p.path, true));
        before != (self.files.len(), self.projects.len())
    }

    pub fn pin(&mut self, path: &Path, pinned: bool) {
        if let Some(p) = self.projects.iter_mut().find(|p| p.path == path) {
            p.pinned = pinned;
        }
        if let Some(f) = self.files.iter_mut().find(|f| f.path == path) {
            f.pinned = pinned;
        }
    }
}

/// Is it gone for good? Something on a drive that isn't connected is only away: then the
/// nearest folder that still exists is the place drives are mounted (or nothing at all).
fn gone(path: &Path, dir: bool) -> bool {
    if if dir { path.is_dir() } else { path.is_file() } {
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

    #[test]
    fn list_rules() {
        let mut r = Recents::default();
        for i in 0..40 {
            r.note_project(Path::new(&format!("/p{i}")), None);
        }
        r.pin(Path::new("/p10"), true); // the oldest one still listed
        r.note_project(Path::new("/new"), Some("a.md"));
        assert_eq!(r.projects.len(), 31, "30 recent plus the pinned one");
        assert!(r.is_project(Path::new("/p10")), "pinned projects are never dropped");
        assert_eq!(r.projects[0].path, Path::new("/new"));
        assert_eq!(r.last_in(Path::new("/new")).as_deref(), Some("a.md"));
        r.note_project(Path::new("/new"), None);
        assert_eq!(r.last_in(Path::new("/new")).as_deref(), Some("a.md"), "reopening keeps the last file");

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
    fn reopening_moves_a_file_to_the_top_but_never_a_folder() {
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
        r.note_project(Path::new("/one"), None);
        r.note_project(Path::new("/two"), None);
        r.note_project(Path::new("/one"), Some("x.md"));
        assert_eq!(r.projects[0].path, Path::new("/two"));
        assert_eq!(r.last_in(Path::new("/one")).as_deref(), Some("x.md"));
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
    fn pruning_drops_what_was_deleted() {
        let dir = std::env::temp_dir().join(format!("folio-test-prune-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("proj")).unwrap();
        std::fs::write(dir.join("here.md"), "x").unwrap();
        let mut r = Recents::default();
        r.note_project(&dir.join("proj"), None);
        r.note_project(&dir.join("deleted-proj"), None);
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
        assert!(r.is_project(&dir.join("proj")) && !r.is_project(&dir.join("deleted-proj")));
        assert!(!r.prune(), "nothing more to drop");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn removing_a_project_removes_its_documents() {
        let mut r = Recents::default();
        r.note_project(Path::new("/p"), None);
        r.note_file(Path::new("/p/a.md"));
        r.note_file(Path::new("/other/b.md"));
        r.forget(Path::new("/p"));
        assert!(!r.is_listed(Path::new("/p/a.md")));
        assert!(r.is_listed(Path::new("/other/b.md")));
    }

    #[test]
    fn upgrade_lists_each_projects_last_file_once() {
        let mut r = Recents::default();
        r.note_project(Path::new("/p"), Some("docs/a.md"));
        r.upgrade();
        assert_eq!(r.files.len(), 1);
        assert_eq!(r.files[0].path, Path::new("/p/docs/a.md"));
        r.forget(Path::new("/p/docs/a.md"));
        r.upgrade();
        assert!(r.files.is_empty(), "a removed document doesn't come back");
    }

    #[test]
    fn upgrade_puts_the_most_recent_file_first() {
        let file = |p: &str, opened: f64| RecentFile { path: p.into(), pinned: false, opened };
        let mut r = Recents { version: 2, files: vec![file("/old.md", 1.0), file("/new.md", 3.0), file("/mid.md", 2.0)], ..Default::default() };
        r.upgrade();
        let order: Vec<_> = r.files.iter().map(|f| f.path.display().to_string()).collect();
        assert_eq!(order, ["/new.md", "/mid.md", "/old.md"]);
        assert_eq!(r.version, 3);
    }
}
