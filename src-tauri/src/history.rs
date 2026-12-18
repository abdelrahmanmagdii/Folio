//! Version history: copies of the Markdown files in an opened folder, kept on this computer in
//! the app's data folder (never inside the folder itself), so a file that something else
//! overwrote or deleted can still be read, compared and put back.
//!
//! Layout, under `<app data>/history/`:
//!
//! ```text
//! <folder name>-<hash of its path>/
//!     folder.json                  { "path": "/the/opened/folder" }
//!     files/<hash of the file's relative path>/
//!         meta.json                { "path": "notes/plan.md", "deleted": null, "own": null }
//!         1765100000000.md         one version: its bytes, named by when it was taken (ms)
//! ```
//!
//! A copy is taken when a folder opens (each Markdown file in it), on every change the file
//! watcher reports, and before Folio itself saves, restores or trashes a file. A copy identical
//! to the newest one isn't kept twice.

use crate::files;
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// How much history is kept.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// Versions per file (the oldest go first).
    pub versions: usize,
    /// Versions older than this go, except a file's newest. A deleted file goes this long after it was deleted.
    pub age_ms: u64,
    /// All the versions of one folder together. Past this the oldest go first.
    pub bytes: u64,
    /// Files bigger than this aren't copied.
    pub file_bytes: u64,
    /// Folio's own saves this close together replace each other, so typing doesn't push out
    /// older versions. Changes made by anything else are always kept separately.
    pub merge_ms: u64,
}

const DAY_MS: u64 = 24 * 3600 * 1000;
pub const LIMITS: Limits = Limits {
    versions: 50,
    age_ms: 30 * DAY_MS,
    bytes: 200 * 1024 * 1024,
    file_bytes: 5 * 1024 * 1024,
    merge_ms: 10 * 60 * 1000,
};

/// One writer at a time, across every folder and window (two windows can watch one folder).
static LOCK: Mutex<()> = Mutex::new(());

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// FNV-1a: a short name that is the same on every run and every build (std's hasher isn't).
fn hash(s: &str) -> u64 {
    s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ b as u64).wrapping_mul(0x0000_0100_0000_01b3))
}

#[derive(serde::Serialize, serde::Deserialize, Default, Clone)]
struct Meta {
    path: String,
    /// When the file was found gone (ms), while it stays gone.
    #[serde(default)]
    deleted: Option<u64>,
    /// The newest version, when it came from one of Folio's own saves.
    #[serde(default)]
    own: Option<u64>,
}

#[derive(serde::Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Version {
    /// When it was taken (ms since 1970). Also its name.
    pub id: u64,
    pub size: u64,
}

/// A file's versions, newest first, and when it was deleted (if it's gone).
#[derive(serde::Serialize, Debug, Default)]
pub struct History {
    pub versions: Vec<Version>,
    pub deleted: Option<u64>,
}

/// A file that's gone, with its last version.
#[derive(serde::Serialize, Debug, PartialEq, Eq)]
pub struct Deleted {
    pub path: String,
    pub deleted: u64,
    pub last: Version,
}

/// The history of one opened folder.
pub struct Store {
    dir: PathBuf,
    folder: PathBuf,
}

impl Store {
    pub fn for_folder(base: &Path, folder: &Path) -> Store {
        let name: String = folder
            .file_name()
            .map(|n| n.to_string_lossy().chars().filter(|c| c.is_alphanumeric() || "-_ .".contains(*c)).take(40).collect())
            .unwrap_or_default();
        let dir = base.join(format!("{}-{:016x}", name.trim_start_matches('.'), hash(&folder.to_string_lossy())));
        Store { dir, folder: folder.to_path_buf() }
    }

    fn file_dir(&self, rel: &str) -> PathBuf {
        self.dir.join("files").join(format!("{:016x}", hash(rel)))
    }

    /// Record `data` as the newest version of `rel`, unless it's the same as the newest already.
    /// `own`: Folio saved it. Returns whether a version was added.
    pub fn record(&self, rel: &str, data: &[u8], now: u64, own: bool, lim: &Limits) -> io::Result<bool> {
        if data.len() as u64 > lim.file_bytes {
            return Ok(false);
        }
        let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let fd = self.file_dir(rel);
        let mut meta = read_meta(&fd).unwrap_or_else(|| Meta { path: rel.to_owned(), ..Meta::default() });
        let mut versions = list(&fd);
        if let Some(newest) = versions.first() {
            if newest.size == data.len() as u64 && fs::read(version_path(&fd, newest.id)).is_ok_and(|d| d == data) {
                if meta.deleted.take().is_some() {
                    write_meta(&fd, &meta)?; // it came back as it was
                }
                return Ok(false);
            }
            // Folio's own save soon after its last one: replace that one.
            if own && meta.own == Some(newest.id) && now.saturating_sub(newest.id) < lim.merge_ms {
                fs::remove_file(version_path(&fd, newest.id))?;
                versions.remove(0);
            }
        }
        fs::create_dir_all(&fd)?;
        let folder_json = self.dir.join("folder.json");
        if !folder_json.exists() {
            fs::write(&folder_json, serde_json::json!({ "path": self.folder.to_string_lossy() }).to_string())?;
        }
        // Names must stay in order even if the clock is behind the newest one.
        let id = versions.first().map_or(now, |v| now.max(v.id + 1));
        let tmp = fd.join(format!(".{id}.tmp"));
        fs::write(&tmp, data)?;
        fs::rename(&tmp, version_path(&fd, id))?;
        meta.path = rel.to_owned();
        meta.deleted = None;
        meta.own = own.then_some(id);
        write_meta(&fd, &meta)?;
        prune_file(&fd, now, lim);
        Ok(true)
    }

    /// Note that `rel` is gone. Returns false if there's nothing kept of it, or it was already noted.
    pub fn mark_deleted(&self, rel: &str, now: u64) -> io::Result<bool> {
        let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let fd = self.file_dir(rel);
        let Some(mut meta) = read_meta(&fd) else { return Ok(false) };
        if meta.deleted.is_some() || list(&fd).is_empty() {
            return Ok(false);
        }
        meta.deleted = Some(now);
        write_meta(&fd, &meta)?;
        Ok(true)
    }

    pub fn history(&self, rel: &str) -> History {
        let fd = self.file_dir(rel);
        match read_meta(&fd) {
            Some(m) if m.path == rel => History { versions: list(&fd), deleted: m.deleted },
            _ => History::default(),
        }
    }

    pub fn read(&self, rel: &str, id: u64) -> io::Result<Vec<u8>> {
        let fd = self.file_dir(rel);
        if read_meta(&fd).is_none_or(|m| m.path != rel) {
            return Err(io::ErrorKind::NotFound.into());
        }
        fs::read(version_path(&fd, id))
    }

    /// Files that are gone, most recently deleted first.
    pub fn deleted(&self) -> Vec<Deleted> {
        let mut out: Vec<Deleted> = file_dirs(&self.dir)
            .filter_map(|fd| {
                let m = read_meta(&fd)?;
                Some(Deleted { deleted: m.deleted?, last: *list(&fd).first()?, path: m.path })
            })
            .collect();
        out.sort_by(|a, b| b.deleted.cmp(&a.deleted).then_with(|| a.path.cmp(&b.path)));
        out
    }

    /// Apply every limit to the whole folder's history.
    pub fn prune(&self, now: u64, lim: &Limits) {
        let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        for fd in file_dirs(&self.dir).collect::<Vec<_>>() {
            prune_file(&fd, now, lim);
        }
        // Size: drop the oldest versions that aren't a file's newest, then the files deleted longest ago.
        // A file that's still there always keeps its newest version.
        let entries: Vec<(PathBuf, Meta, Vec<Version>)> =
            file_dirs(&self.dir).filter_map(|fd| Some((fd.clone(), read_meta(&fd)?, list(&fd)))).collect();
        let mut total: u64 = entries.iter().flat_map(|e| &e.2).map(|v| v.size).sum();
        if total <= lim.bytes {
            return;
        }
        let mut older: Vec<(&Path, Version)> = entries.iter().flat_map(|(fd, _, vs)| vs.iter().skip(1).map(move |v| (fd.as_path(), *v))).collect();
        older.sort_by_key(|(_, v)| v.id);
        for (fd, v) in older {
            if total <= lim.bytes {
                return;
            }
            if fs::remove_file(version_path(fd, v.id)).is_ok() {
                total -= v.size;
            }
        }
        let mut gone: Vec<&(PathBuf, Meta, Vec<Version>)> = entries.iter().filter(|e| e.1.deleted.is_some()).collect();
        gone.sort_by_key(|e| e.1.deleted);
        for (fd, _, vs) in gone {
            if total <= lim.bytes {
                return;
            }
            if let Some(newest) = vs.first() {
                if fs::remove_dir_all(fd).is_ok() {
                    total -= newest.size;
                }
            }
        }
    }
}

fn version_path(fd: &Path, id: u64) -> PathBuf {
    fd.join(format!("{id}.md"))
}

fn read_meta(fd: &Path) -> Option<Meta> {
    serde_json::from_slice(&fs::read(fd.join("meta.json")).ok()?).ok()
}

fn write_meta(fd: &Path, m: &Meta) -> io::Result<()> {
    let tmp = fd.join(".meta.tmp");
    fs::write(&tmp, serde_json::to_vec(m).map_err(io::Error::other)?)?;
    fs::rename(&tmp, fd.join("meta.json"))
}

fn file_dirs(dir: &Path) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(dir.join("files")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir())
}

/// A file's versions, newest first.
fn list(fd: &Path) -> Vec<Version> {
    let mut out: Vec<Version> = fs::read_dir(fd)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name();
            let id = name.to_str()?.strip_suffix(".md")?.parse().ok()?;
            Some(Version { id, size: e.metadata().ok()?.len() })
        })
        .collect();
    out.sort_by(|a, b| b.id.cmp(&a.id));
    out
}

/// Count and age limits for one file. The caller holds the lock.
fn prune_file(fd: &Path, now: u64, lim: &Limits) {
    let meta = read_meta(fd);
    let versions = list(fd);
    let expired = meta.as_ref().and_then(|m| m.deleted).is_some_and(|d| now.saturating_sub(d) > lim.age_ms);
    if expired || versions.is_empty() || meta.is_none() {
        let _ = fs::remove_dir_all(fd);
        return;
    }
    for (i, v) in versions.iter().enumerate() {
        let keep = i == 0 || (i < lim.versions && now.saturating_sub(v.id) <= lim.age_ms);
        if !keep {
            let _ = fs::remove_file(version_path(fd, v.id));
        }
    }
}

/* ------------------------------------------------------------ the app's use */

/// Where every folder's history lives.
pub fn base(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    app.path().app_data_dir().ok().map(|d| d.join("history"))
}

/// Copy `rel` as it is on disk now. A file that's gone is noted as deleted.
/// Returns whether anything was recorded.
pub fn take(store: &Store, root: &Path, rel: &str, own: bool) -> bool {
    if !files::is_md(rel) || files::skipped(rel) || files::is_temp(rel) {
        return false;
    }
    match files::read(root, rel, None) {
        Ok((data, _)) => store.record(rel, &data, now_ms(), own, &LIMITS).unwrap_or(false),
        Err(_) => {
            // Gone, not just unreadable or a link that leaves the folder.
            let gone = files::safe_resolve(root, rel).is_some_and(|p| fs::symlink_metadata(p).is_err());
            gone && store.mark_deleted(rel, now_ms()).unwrap_or(false)
        }
    }
}

/// Copy these files of a folder that has just opened (or of subfolders just opened in it), then
/// prune. Runs in the background.
pub fn take_all(base: PathBuf, root: PathBuf, rels: Vec<String>) {
    std::thread::spawn(move || {
        let store = Store::for_folder(&base, &root);
        for rel in &rels {
            take(&store, &root, rel, false);
        }
        store.prune(now_ms(), &LIMITS);
        note_pruned(&store.dir);
    });
}

/// When each folder's size limit was last applied.
static PRUNED: Mutex<Option<HashMap<PathBuf, Instant>>> = Mutex::new(None);

fn note_pruned(dir: &Path) {
    PRUNED.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).insert(dir.to_path_buf(), Instant::now());
}

/// Apply the folder-wide limits after new versions, at most every few minutes (it reads every
/// file's folder in the history).
pub fn prune_soon(store: &Store) {
    let due = PRUNED
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .and_then(|m| m.get(&store.dir))
        .is_none_or(|t| t.elapsed() > Duration::from_secs(300));
    if due {
        note_pruned(&store.dir);
        store.prune(now_ms(), &LIMITS);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("folio-test-history-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        dunce::canonicalize(&d).unwrap()
    }
    const L: Limits = Limits { versions: 50, age_ms: 30 * DAY_MS, bytes: 1 << 30, file_bytes: 1 << 20, merge_ms: 600_000 };
    const T: u64 = 1_765_000_000_000;

    fn ids(s: &Store, rel: &str) -> Vec<u64> {
        s.history(rel).versions.iter().map(|v| v.id).collect()
    }

    #[test]
    fn keeps_each_new_content_once_newest_first_outside_the_folder() {
        let base = tmp("keep");
        let s = Store::for_folder(&base, Path::new("/Users/x/notes"));
        assert!(s.record("a.md", b"one", T, false, &L).unwrap());
        assert!(!s.record("a.md", b"one", T + 5, false, &L).unwrap(), "unchanged content isn't kept twice");
        assert!(s.record("a.md", b"two", T + 10, false, &L).unwrap());
        assert!(s.record("a.md", b"one", T + 20, false, &L).unwrap(), "going back to older content is a new version");
        assert_eq!(ids(&s, "a.md"), [T + 20, T + 10, T]);
        assert_eq!(s.history("a.md").versions[1].size, 3);
        assert_eq!(s.read("a.md", T + 10).unwrap(), b"two");
        assert!(s.read("b.md", T).is_err());
        assert!(s.read("a.md", 12).is_err());
        assert!(s.dir.starts_with(&base) && s.dir.join("folder.json").exists());
        // Another folder has its own history.
        let other = Store::for_folder(&base, Path::new("/Users/x/other"));
        assert!(other.history("a.md").versions.is_empty());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn names_stay_in_order_when_the_clock_repeats_or_goes_back() {
        let base = tmp("order");
        let s = Store::for_folder(&base, Path::new("/f"));
        s.record("a.md", b"1", T, false, &L).unwrap();
        s.record("a.md", b"2", T, false, &L).unwrap();
        s.record("a.md", b"3", T - 1000, false, &L).unwrap();
        assert_eq!(ids(&s, "a.md"), [T + 2, T + 1, T]);
        assert_eq!(s.read("a.md", T + 2).unwrap(), b"3");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn too_big_files_are_skipped() {
        let base = tmp("big");
        let s = Store::for_folder(&base, Path::new("/f"));
        let lim = Limits { file_bytes: 4, ..L };
        assert!(!s.record("a.md", b"12345", T, false, &lim).unwrap());
        assert!(s.record("a.md", b"1234", T, false, &lim).unwrap());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn folios_own_saves_close_together_replace_each_other_but_other_changes_dont() {
        let base = tmp("own");
        let s = Store::for_folder(&base, Path::new("/f"));
        s.record("a.md", b"agent", T, false, &L).unwrap();
        s.record("a.md", b"typed 1", T + 1000, true, &L).unwrap();
        s.record("a.md", b"typed 2", T + 2000, true, &L).unwrap();
        assert_eq!(ids(&s, "a.md"), [T + 2000, T], "the agent's version stays, the first typed one is replaced");
        s.record("a.md", b"typed 3", T + 2000 + L.merge_ms, true, &L).unwrap();
        assert_eq!(ids(&s, "a.md").len(), 3, "a save long after the last one is kept separately");
        s.record("a.md", b"agent 2", T + 3000 + L.merge_ms, false, &L).unwrap();
        s.record("a.md", b"typed 4", T + 4000 + L.merge_ms, true, &L).unwrap();
        assert_eq!(ids(&s, "a.md").len(), 5, "a save after someone else's change never replaces it");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn a_deleted_file_is_listed_until_it_comes_back() {
        let base = tmp("deleted");
        let s = Store::for_folder(&base, Path::new("/f"));
        assert!(!s.mark_deleted("never.md", T).unwrap(), "nothing kept, nothing to list");
        s.record("notes/handoff.md", b"plan", T, false, &L).unwrap();
        s.record("b.md", b"b", T, false, &L).unwrap();
        assert!(s.mark_deleted("notes/handoff.md", T + 50).unwrap());
        assert!(!s.mark_deleted("notes/handoff.md", T + 60).unwrap(), "already noted");
        let d = s.deleted();
        assert_eq!(d, [Deleted { path: "notes/handoff.md".into(), deleted: T + 50, last: Version { id: T, size: 4 } }]);
        assert_eq!(s.history("notes/handoff.md").deleted, Some(T + 50));
        assert_eq!(s.read("notes/handoff.md", T).unwrap(), b"plan");
        // Recreated with the same text: no new version, no longer deleted.
        assert!(!s.record("notes/handoff.md", b"plan", T + 70, false, &L).unwrap());
        assert!(s.deleted().is_empty());
        s.mark_deleted("notes/handoff.md", T + 80).unwrap();
        s.record("notes/handoff.md", b"new", T + 90, false, &L).unwrap();
        assert!(s.deleted().is_empty() && s.history("notes/handoff.md").deleted.is_none());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn keeps_at_most_so_many_versions() {
        let base = tmp("count");
        let s = Store::for_folder(&base, Path::new("/f"));
        let lim = Limits { versions: 3, ..L };
        for i in 0..6u64 {
            s.record("a.md", format!("v{i}").as_bytes(), T + i, false, &lim).unwrap();
        }
        assert_eq!(ids(&s, "a.md"), [T + 5, T + 4, T + 3]);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn old_versions_go_but_a_files_newest_stays_and_deleted_files_expire() {
        let base = tmp("age");
        let s = Store::for_folder(&base, Path::new("/f"));
        s.record("a.md", b"1", T, false, &L).unwrap();
        s.record("a.md", b"2", T + DAY_MS, false, &L).unwrap();
        s.record("a.md", b"3", T + 20 * DAY_MS, false, &L).unwrap();
        s.record("old.md", b"x", T, false, &L).unwrap();
        s.record("gone.md", b"g", T, false, &L).unwrap();
        s.mark_deleted("gone.md", T + 10 * DAY_MS).unwrap();

        s.prune(T + 35 * DAY_MS, &L);
        assert_eq!(ids(&s, "a.md"), [T + 20 * DAY_MS], "older than 30 days: gone, the newest stays");
        assert_eq!(ids(&s, "old.md"), [T], "a file's only version stays however old");
        assert_eq!(ids(&s, "gone.md"), [T], "deleted 25 days ago: still kept");
        s.prune(T + 41 * DAY_MS, &L);
        assert!(s.history("gone.md").versions.is_empty() && s.deleted().is_empty(), "deleted over 30 days ago: removed");
        assert_eq!(ids(&s, "old.md"), [T]);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn over_the_size_limit_the_oldest_go_first() {
        let base = tmp("size");
        let s = Store::for_folder(&base, Path::new("/f"));
        let ten = |c: u8| [c; 10];
        s.record("a.md", &ten(b'1'), T, false, &L).unwrap();
        s.record("b.md", &ten(b'1'), T + 1, false, &L).unwrap();
        s.record("a.md", &ten(b'2'), T + 2, false, &L).unwrap();
        s.record("b.md", &ten(b'2'), T + 3, false, &L).unwrap();
        s.record("gone1.md", &ten(b'g'), T + 4, false, &L).unwrap();
        s.record("gone2.md", &ten(b'h'), T + 5, false, &L).unwrap();
        s.mark_deleted("gone1.md", T + 6).unwrap();
        s.mark_deleted("gone2.md", T + 7).unwrap();
        // 60 bytes in all.
        s.prune(T + 10, &Limits { bytes: 50, ..L });
        assert_eq!(ids(&s, "a.md"), [T + 2], "the oldest version that isn't a newest one goes first");
        assert_eq!(ids(&s, "b.md"), [T + 3, T + 1]);
        s.prune(T + 10, &Limits { bytes: 30, ..L });
        assert_eq!(ids(&s, "b.md"), [T + 3]);
        assert_eq!(s.deleted().iter().map(|d| d.path.as_str()).collect::<Vec<_>>(), ["gone2.md"], "then the file deleted longest ago");
        s.prune(T + 10, &Limits { bytes: 0, ..L });
        assert_eq!((ids(&s, "a.md").len(), ids(&s, "b.md").len()), (1, 1), "files still there keep their newest version");
        assert!(s.deleted().is_empty());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn take_copies_from_disk_and_notes_deletions() {
        let base = tmp("take-base");
        let root = tmp("take-root");
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("sub/handoff.md"), "keep me").unwrap();
        fs::write(root.join("x.txt"), "not markdown").unwrap();
        let s = Store::for_folder(&base, &root);
        assert!(take(&s, &root, "sub/handoff.md", false));
        assert!(!take(&s, &root, "sub/handoff.md", false));
        assert!(!take(&s, &root, "x.txt", false));
        assert!(!take(&s, &root, "../outside.md", false));
        fs::remove_file(root.join("sub/handoff.md")).unwrap();
        assert!(take(&s, &root, "sub/handoff.md", false));
        let d = s.deleted();
        assert_eq!(d.len(), 1);
        assert_eq!(s.read("sub/handoff.md", d[0].last.id).unwrap(), b"keep me");
        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&root);
    }
}
