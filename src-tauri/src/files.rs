//! Listing, reading and saving files inside an opened folder.
//! The same rules as the browser version's local server (bin/folio.js):
//! only Markdown files can be written, only inside the opened folder, never through a link
//! that points outside it, and every save is atomic.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MD_EXT: &[&str] = &["md", "markdown", "mdown", "mkd", "mkdn", "mdx"];
const SKIP_DIRS: &[&str] = &[
    "node_modules", ".git", ".hg", ".svn", "__pycache__", ".venv", "venv", ".next", ".cache", "Library",
];
const MAX_FILES: usize = 5000;
const MAX_SAVE: usize = 20 * 1024 * 1024;

/// Lowercase extension of the last path segment ("" if none).
pub fn ext_of(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default()
}
pub fn is_md(name: &str) -> bool {
    MD_EXT.contains(&ext_of(name).as_str())
}
pub fn skipped(rel: &str) -> bool {
    rel.split('/').any(|s| SKIP_DIRS.contains(&s) || s.starts_with(".git"))
}
/// Our own temporary files from atomic saves: `.name.md.folio-1a2b3c4d.tmp`
pub fn is_temp(rel: &str) -> bool {
    let last = rel.rsplit('/').next().unwrap_or(rel);
    last.starts_with('.') && last.ends_with(".tmp") && last.contains(".folio-")
}

/// One folder's own Markdown files and subfolders, by name. Nothing deeper is read.
/// Hidden and skipped folders are left out, and so are links to folders.
fn scan(dir: &Path, root: &Path) -> (Vec<String>, Vec<String>) {
    let (mut files, mut dirs) = (Vec::new(), Vec::new());
    let Ok(rd) = fs::read_dir(dir) else { return (files, dirs) };
    for e in rd.flatten() {
        let Some(name) = e.file_name().to_str().map(str::to_owned) else { continue };
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            if !name.starts_with('.') && !SKIP_DIRS.contains(&name.as_str()) {
                dirs.push(name);
            }
        } else if ft.is_file() && is_md(&name) {
            files.push(name);
        } else if ft.is_symlink() && is_md(&name) {
            // A Markdown-named link counts only when it resolves to a file inside the folder.
            if resolved_inside(root, &e.path()).is_some_and(|p| p.is_file()) {
                files.push(name);
            }
        }
    }
    (files, dirs)
}

fn join(rel: &str, name: &str) -> String {
    if rel.is_empty() { name.to_owned() } else { format!("{rel}/{name}") }
}

/// Markdown files under `root`, as sorted `/`-separated relative paths.
/// For a single opened file only its sibling files are listed (no crawling the whole folder).
pub fn list_markdown(root: &Path, single: bool, initial: Option<&str>) -> Vec<String> {
    fn walk(dir: &Path, root: &Path, rel: &str, depth: u32, max: u32, out: &mut Vec<String>) {
        if out.len() >= MAX_FILES {
            return;
        }
        let (files, dirs) = scan(dir, root);
        out.extend(files.iter().map(|f| join(rel, f)));
        if depth < max {
            for d in dirs {
                walk(&dir.join(&d), root, &join(rel, &d), depth + 1, max, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, root, "", 0, if single { 0 } else { 10 }, &mut out);
    out.truncate(MAX_FILES);
    if let Some(i) = initial {
        if !out.iter().any(|f| f == i) {
            out.push(i.to_owned()); // e.g. README.txt opened on purpose
        }
    }
    out.sort();
    out
}

/// The most subfolders of a lone file's folder the sidebar can have open at once.
pub const MAX_OPEN_DIRS: usize = 200;

/// A subfolder the sidebar may open: a real folder inside `root` (not hidden, not skipped,
/// not reached through a link). Returns its normalized relative path.
pub fn open_dir(root: &Path, rel: &str) -> Option<String> {
    let p = safe_resolve(root, rel).filter(|p| p != root)?;
    let rel = rel_of(root, &p)?;
    if rel.split('/').count() > 10 || rel.split('/').any(|s| s.starts_with('.') || SKIP_DIRS.contains(&s)) {
        return None;
    }
    (resolved_inside(root, &p)? == p && p.is_dir()).then_some(rel)
}

/// For a file opened on its own: the Markdown files and subfolders of its folder and of the
/// subfolders opened in the sidebar (`open`, already checked by `open_dir`). A folder isn't
/// read until it's opened. Returns (files, folders) as sorted relative paths.
pub fn list_open(root: &Path, open: &[String], initial: Option<&str>) -> (Vec<String>, Vec<String>) {
    let (mut files, mut folders) = (Vec::new(), Vec::new());
    for rel in std::iter::once("").chain(open.iter().map(String::as_str)) {
        if files.len() >= MAX_FILES {
            break;
        }
        let (f, d) = scan(&root.join(rel), root);
        files.extend(f.iter().map(|n| join(rel, n)));
        folders.extend(d.iter().map(|n| join(rel, n)));
    }
    files.truncate(MAX_FILES);
    folders.truncate(MAX_FILES);
    if let Some(i) = initial {
        if !files.iter().any(|f| f == i) {
            files.push(i.to_owned());
        }
    }
    files.sort();
    folders.sort();
    (files, folders)
}

/// Turn a `/`-separated relative path from the page into a path inside `root`, or refuse.
pub fn safe_resolve(root: &Path, rel: &str) -> Option<PathBuf> {
    if rel.contains('\0') {
        return None;
    }
    let mut p = root.to_path_buf();
    let mut depth = 0usize;
    for part in rel.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                if depth == 0 {
                    return None;
                }
                p.pop();
                depth -= 1;
            }
            s => {
                if s.contains('\\') || (cfg!(windows) && s.contains(':')) {
                    return None;
                }
                p.push(s);
                depth += 1;
            }
        }
    }
    Some(p)
}

/// `/`-separated path of `p` relative to `root`.
pub fn rel_of(root: &Path, p: &Path) -> Option<String> {
    let r = p.strip_prefix(root).ok()?;
    let parts: Option<Vec<&str>> = r.components().map(|c| c.as_os_str().to_str()).collect();
    Some(parts?.join("/"))
}

/// Symlinks can point outside the folder. Resolve the real location of the target, or of its
/// nearest existing parent folder, and require it to be inside `root`.
pub fn real_inside_root(root: &Path, p: &Path) -> bool {
    let mut cur = p.to_path_buf();
    loop {
        match dunce::canonicalize(&cur) {
            Ok(real) => return real.starts_with(root),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if !cur.pop() {
                    return false;
                }
            }
            Err(_) => return false,
        }
    }
}

/// Canonical path of `p` when it resolves inside `root`, else `None`.
/// Unlike `real_inside_root` this needs `p` itself to exist.
pub fn resolved_inside(root: &Path, p: &Path) -> Option<PathBuf> {
    let real = dunce::canonicalize(p).ok()?;
    real.starts_with(root).then_some(real)
}

pub fn mtime_ms(meta: &fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

pub fn read(root: &Path, rel: &str, initial: Option<&str>) -> Result<(Vec<u8>, f64), String> {
    let p = safe_resolve(root, rel).ok_or("not-found")?;
    if !is_md(rel) && initial != Some(rel) {
        return Err("not-found".into());
    }
    // Serve the real file: links that leave the folder (or dangle) don't resolve.
    let p = resolved_inside(root, &p).ok_or("not-found")?;
    let meta = fs::metadata(&p).map_err(|_| "not-found")?;
    if !meta.is_file() {
        return Err("not-found".into());
    }
    let data = fs::read(&p).map_err(|e| format!("This file could not be read: {e}"))?;
    Ok((data, mtime_ms(&meta)))
}

pub enum Saved {
    Done { mtime: f64, created: bool },
    Conflict(&'static str),
}

pub fn writable_target(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = safe_resolve(root, rel)
        .filter(|p| p != root && is_md(rel))
        .ok_or("Only Markdown files (.md) inside this folder can be saved.")?;
    if !real_inside_root(root, &p) {
        return Err("That file is a link to somewhere outside this folder, so Folio won’t write to it.".into());
    }
    Ok(p)
}

fn temp_name(real: &Path) -> PathBuf {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0)
        ^ std::process::id().rotate_left(16);
    let base = real.file_name().and_then(|s| s.to_str()).unwrap_or("file");
    real.with_file_name(format!(".{base}.folio-{n:08x}.tmp"))
}

/// Save `data` over `rel`. Refuses (returns a conflict) if the file changed on disk since
/// `base_mtime`, or disappeared, unless `force` is set.
pub fn write(root: &Path, rel: &str, data: &[u8], base_mtime: Option<f64>, force: bool) -> Result<Saved, String> {
    let p = writable_target(root, rel)?;
    if data.len() > MAX_SAVE {
        return Err("File is too large to save (20 MB limit).".into());
    }
    let st = fs::metadata(&p).ok();
    if !force {
        let Some(st) = &st else { return Ok(Saved::Conflict("missing")) };
        match base_mtime {
            Some(b) if (mtime_ms(st) - b).abs() <= 1.0 => {}
            _ => return Ok(Saved::Conflict("changed")),
        }
    }
    // Write through a link to its real file (inside the folder, checked above), keeping the link.
    // The real file must still be Markdown: a link can't be used to save over another file type.
    let real = match &st {
        Some(_) => {
            let real = dunce::canonicalize(&p).map_err(|e| format!("Could not save: {e}"))?;
            let md = real.file_name().and_then(|s| s.to_str()).is_some_and(is_md);
            if !real.starts_with(root) || !md {
                return Err("That link points to a file Folio can’t save.".into());
            }
            real
        }
        None => {
            if let Some(dir) = p.parent() {
                fs::create_dir_all(dir).map_err(|e| format!("Could not save: {e}"))?;
            }
            p.clone()
        }
    };
    // Atomic save: write a temporary file next to it, then rename it over the original.
    let tmp = temp_name(&real);
    let result = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
        if let Some(st) = &st {
            fs::set_permissions(&tmp, st.permissions())?;
        }
        fs::rename(&tmp, &real)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Could not save: {e}"));
    }
    let mtime = fs::metadata(&real).map(|m| mtime_ms(&m)).unwrap_or(0.0);
    Ok(Saved::Done { mtime, created: st.is_none() })
}

/// Create a new Markdown file. Returns its normalized relative path.
pub fn create(root: &Path, single: bool, rel: &str, data: &[u8]) -> Result<String, String> {
    let p = writable_target(root, rel)?;
    let rel = rel_of(root, &p).ok_or("Only Markdown files (.md) inside this folder can be saved.")?;
    if single && rel.contains('/') {
        return Err("New files go next to the file you opened.".into());
    }
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("Could not create the file: {e}"))?;
    }
    let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&p).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            "A file with that name already exists.".to_owned()
        } else {
            format!("Could not create the file: {e}")
        }
    })?;
    f.write_all(data).map_err(|e| format!("Could not create the file: {e}"))?;
    Ok(rel)
}

/// Images, audio and video the page may show inline, by extension.
pub fn media_type(rel: &str) -> Option<&'static str> {
    Some(match ext_of(rel).as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        _ => return None,
    })
}

/// Linked files that are safe to hand to their default app. Anything else is shown in the
/// file manager instead, so a link in a document can't launch a script or an app.
pub fn safe_to_open(rel: &str) -> bool {
    let e = ext_of(rel);
    (media_type(rel).is_some() && e != "svg")
        || ["pdf", "txt", "csv", "json", "log", "rtf", "tiff", "tif", "heic"].contains(&e.as_str())
}

/// A line of a file that contains what was searched for.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Hit {
    pub path: String,
    pub line: usize,
    pub text: String,
}

const SEARCH_MAX_HITS: usize = 100;
const SEARCH_PER_FILE: usize = 5;
const SEARCH_MAX_BYTES: u64 = 2 * 1024 * 1024;
const SEARCH_LINE_CHARS: usize = 200;

/// The lines of these files (the ones the sidebar lists) that contain `query`, ignoring case.
/// At most 5 lines a file and 100 in all; files over 2 MB are skipped. Lines are trimmed and
/// cut to 200 characters around the match.
pub fn search(root: &Path, files: &[String], query: &str) -> Vec<Hit> {
    let q = query.trim().to_lowercase();
    let mut out = Vec::new();
    if q.is_empty() {
        return out;
    }
    for rel in files {
        if out.len() >= SEARCH_MAX_HITS {
            break;
        }
        let Some(p) = safe_resolve(root, rel).and_then(|p| resolved_inside(root, &p)) else { continue };
        if fs::metadata(&p).map_or(true, |m| !m.is_file() || m.len() > SEARCH_MAX_BYTES) {
            continue;
        }
        let Ok(data) = fs::read(&p) else { continue };
        let text = String::from_utf8_lossy(&data);
        let mut n = 0;
        for (i, line) in text.lines().enumerate() {
            let lower = line.to_lowercase();
            let Some(at) = lower.find(&q) else { continue };
            out.push(Hit { path: rel.clone(), line: i + 1, text: excerpt(line, &lower, at) });
            n += 1;
            if n >= SEARCH_PER_FILE || out.len() >= SEARCH_MAX_HITS {
                break;
            }
        }
    }
    out
}

/// The line trimmed, and if it's long, the part around the match (`at` is a byte offset in
/// the lowercased line, so it's mapped back by characters).
fn excerpt(line: &str, lower: &str, at: usize) -> String {
    let line = line.trim_end();
    let chars: Vec<char> = line.chars().collect();
    if chars.len() <= SEARCH_LINE_CHARS {
        return line.trim_start().to_owned();
    }
    let at_char = lower[..at.min(lower.len())].chars().count().min(chars.len());
    let start = at_char.saturating_sub(60);
    let end = (start + SEARCH_LINE_CHARS).min(chars.len());
    let mut s: String = chars[start..end].iter().collect();
    if start > 0 {
        s = format!("…{}", s.trim_start());
    }
    if end < chars.len() {
        s.push('…');
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("folio-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        dunce::canonicalize(&d).unwrap()
    }

    #[test]
    fn resolve_stays_inside() {
        let r = Path::new("/root/docs");
        assert_eq!(safe_resolve(r, "a/b.md").unwrap(), r.join("a/b.md"));
        assert_eq!(safe_resolve(r, "a/../b.md").unwrap(), r.join("b.md"));
        assert!(safe_resolve(r, "../x.md").is_none());
        assert!(safe_resolve(r, "a/../../x.md").is_none());
        assert!(safe_resolve(r, "a\\..\\x.md").is_none());
        assert!(safe_resolve(r, "x\0.md").is_none());
        assert_eq!(safe_resolve(r, "/etc/passwd").unwrap(), r.join("etc/passwd")); // absolute means root-relative
    }

    #[test]
    fn save_rules() {
        let root = tmp("save");
        let out = tmp("outside");
        fs::write(root.join("a.md"), "one\r\n").unwrap();
        fs::write(out.join("t.md"), "outside").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(out.join("t.md"), root.join("link.md")).unwrap();
            std::os::unix::fs::symlink(&out, root.join("escape")).unwrap();
            std::os::unix::fs::symlink(root.join("a.md"), root.join("alias.md")).unwrap();
        }
        let m = mtime_ms(&fs::metadata(root.join("a.md")).unwrap());

        // Normal save keeps bytes exactly (CRLF), and refuses a stale base time.
        assert!(matches!(write(&root, "a.md", b"two\r\n", Some(m), false), Ok(Saved::Done { created: false, .. })));
        assert_eq!(fs::read(root.join("a.md")).unwrap(), b"two\r\n");
        assert!(matches!(write(&root, "a.md", b"x", Some(m - 5000.0), false), Ok(Saved::Conflict("changed"))));
        assert!(matches!(write(&root, "gone.md", b"x", Some(m), false), Ok(Saved::Conflict("missing"))));
        // Only Markdown, never outside, never through links that leave the folder.
        assert!(write(&root, "a.txt", b"x", None, true).is_err());
        assert!(write(&root, "../x.md", b"x", None, true).is_err());
        #[cfg(unix)]
        {
            assert!(write(&root, "link.md", b"x", None, true).is_err());
            assert!(write(&root, "escape/new.md", b"x", None, true).is_err());
            assert!(create(&root, false, "escape/new.md", b"x").is_err());
            assert_eq!(fs::read_to_string(out.join("t.md")).unwrap(), "outside");
        }
        // No temp files left behind.
        assert!(fs::read_dir(&root).unwrap().flatten().all(|e| !is_temp(e.file_name().to_str().unwrap())));

        // Create: no overwrite, subfolders only when a folder is open.
        assert_eq!(create(&root, false, "notes/new.md", b"# hi").unwrap(), "notes/new.md");
        assert!(create(&root, false, "notes/new.md", b"again").is_err());
        assert!(create(&root, true, "sub/x.md", b"x").is_err());
        // The link leaving the folder is not listed; the one staying inside is.
        #[cfg(unix)]
        assert_eq!(list_markdown(&root, false, None), vec!["a.md", "alias.md", "notes/new.md"]);
        #[cfg(not(unix))]
        assert_eq!(list_markdown(&root, false, None), vec!["a.md", "notes/new.md"]);
        #[cfg(unix)]
        assert_eq!(list_markdown(&root, true, None), vec!["a.md", "alias.md"]);
        #[cfg(not(unix))]
        assert_eq!(list_markdown(&root, true, None), vec!["a.md"]);

        // A file opened on its own: its folder, plus the subfolders opened in the sidebar.
        fs::create_dir_all(root.join("notes/deep")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::create_dir_all(root.join("node_modules")).unwrap();
        fs::write(root.join("notes/deep/z.md"), "z").unwrap();
        let (files, folders) = list_open(&root, &[], Some("a.md"));
        assert!(files.iter().all(|f| !f.contains('/')) && files.contains(&"a.md".to_owned()));
        assert_eq!(folders, vec!["notes"], "links to folders, hidden and skipped folders are left out");
        let (files, folders) = list_open(&root, &["notes".to_owned()], None);
        assert!(files.contains(&"notes/new.md".to_owned()) && !files.contains(&"notes/deep/z.md".to_owned()));
        assert_eq!(folders, vec!["notes", "notes/deep"]);
        assert_eq!(open_dir(&root, "notes/./deep/").as_deref(), Some("notes/deep"));
        for bad in ["", ".", "..", "../x", "missing", ".hidden", "node_modules", "a.md", "escape", "notes/../.."] {
            assert!(open_dir(&root, bad).is_none(), "{bad}");
        }

        // Reading: Markdown (or the file opened on purpose) only.
        assert!(read(&root, "a.md", None).is_ok());
        fs::write(root.join("secret.txt"), "x").unwrap();
        assert!(read(&root, "secret.txt", None).is_err());
        assert!(read(&root, "secret.txt", Some("secret.txt")).is_ok());
        #[cfg(unix)]
        {
            // Links: only ones resolving to a file inside the folder count.
            assert!(resolved_inside(&root, &root.join("a.md")).is_some());
            assert!(resolved_inside(&root, &root.join("alias.md")).is_some());
            assert!(resolved_inside(&root, &root.join("link.md")).is_none());
            assert!(resolved_inside(&root, &root.join("missing.md")).is_none());
            assert!(read(&root, "alias.md", None).is_ok());
            assert!(read(&root, "link.md", None).is_err());
            // Saving through an in-root Markdown link writes the real file and keeps the link.
            assert!(matches!(write(&root, "alias.md", b"via link", None, true), Ok(Saved::Done { .. })));
            assert_eq!(fs::read(root.join("a.md")).unwrap(), b"via link");
            assert!(root.join("alias.md").symlink_metadata().unwrap().file_type().is_symlink());
            // A Markdown-named link can't be used to save over a non-Markdown file.
            std::os::unix::fs::symlink(root.join("secret.txt"), root.join("secret-link.md")).unwrap();
            assert!(write(&root, "secret-link.md", b"x", None, true).is_err());
            assert_eq!(fs::read(root.join("secret.txt")).unwrap(), b"x");
        }
    }

    #[test]
    fn types() {
        assert!(is_md("A/B.MD") && is_md("x.markdown") && !is_md("md") && !is_md("x.md.txt"));
        assert_eq!(media_type("img/a.PNG"), Some("image/png"));
        assert!(media_type("a.html").is_none());
        assert!(safe_to_open("a.pdf") && !safe_to_open("a.svg") && !safe_to_open("run.command") && !safe_to_open("x.app"));
        assert!(is_temp(".a.md.folio-1a2b3c4d.tmp") && !is_temp("a.md"));
        assert!(skipped("node_modules/x.md") && skipped(".git/x") && !skipped("docs/x.md"));
    }

    #[test]
    fn search_finds_lines_ignoring_case() {
        let dir = tmp("search");
        fs::create_dir_all(dir.join("docs")).unwrap();
        fs::write(dir.join("a.md"), "# Plan\n\nRotate the Session key daily.\nnothing here\n").unwrap();
        fs::write(dir.join("docs/b.md"), format!("{}session{}\n", "x".repeat(300), "y".repeat(300))).unwrap();
        fs::write(dir.join("c.md"), "session\n".repeat(20)).unwrap();
        let files: Vec<String> = ["a.md", "docs/b.md", "c.md", "../outside.md"].iter().map(|s| s.to_string()).collect();
        let hits = search(&dir, &files, "  SESSION ");
        assert_eq!(hits[0], Hit { path: "a.md".into(), line: 3, text: "Rotate the Session key daily.".into() });
        let long = &hits[1];
        assert_eq!(long.path, "docs/b.md");
        assert!(long.text.starts_with('…') && long.text.ends_with('…') && long.text.contains("session"));
        assert!(long.text.chars().count() <= SEARCH_LINE_CHARS + 2);
        assert_eq!(hits.iter().filter(|h| h.path == "c.md").count(), SEARCH_PER_FILE);
        assert_eq!(hits.len(), 2 + SEARCH_PER_FILE);
        assert!(search(&dir, &files, "   ").is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
