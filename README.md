# Folio

**A Markdown reader for the files your coding agents write.** Folio shows plans, reports and notes as clean rendered pages, reloads them as they change on disk, and tells you what changed while you were looking elsewhere. It is also a full editor. It runs as a Mac app or in your browser, and it never uploads your documents.

![Folio showing a workspace list, changed files and a rendered plan](docs/screenshot.png)

## Why Folio

- **Follow along.** Turn on Follow and Folio opens each file as it is written and scrolls to the change.
- **See what changed.** A green dot marks files that changed on disk, and a Changed list gathers them across your folders.
- **Go back.** The Mac app keeps earlier versions of every Markdown file in an open folder, so you can compare or restore one even without git.
- **Stay in your project.** In the Mac app, folders you choose are workspaces, each with its own tabs and file tree. A file you open from Finder lands in its workspace.
- **Read comfortably.** Serif text, code cards with a copy button, tables, math, Mermaid diagrams, light and dark themes.
- **Nothing to set up.** Open any `.md` file or folder. Folio adds nothing to your folders and needs no account.

Remote images and media can contact their hosts when they load; with no network connection, Folio renders local assets only.

[Contributor guide](CONTRIBUTING.md) · [MIT license](LICENSE)

## Try it

Use Node.js 18 or later. Prefer a supported LTS release. Run this command from the repository root. It needs no install or build step:

```bash
node bin/folio.js --browser samples
```

The command starts a local server on this machine and opens your browser to the samples folder. Select `showcase.md` in the sidebar to see every feature, then follow its link to the guide. Press `Ctrl+C` in Terminal to stop the server. This stops the local server only — it does not stop the native app.

## Open files

Folio runs two ways: in your browser through the **local server**, or as the **native app** on macOS. Both read and edit the same files.

**Local server (live reload and saving):**

```bash
folio --browser notes.md      # one file
folio --browser ~/docs        # a whole folder
folio --browser               # the current folder
```

Your browser opens to the document. If `folio` isn't set up as a command yet, link it onto your PATH once from the repository root:

```bash
npm link    # exposes folio if npm's global bin folder is on your PATH
```

On macOS, `folio` prefers the native app when it is installed; `--browser` uses your web browser instead.

**The Mac app** is organized around **workspaces**: the folders you work in, listed at the top of the sidebar in the order you put them. Click **+** beside *Workspaces* (or *File ▸ Add Workspace…*, `⇧⌘O`, or drop a folder on the window) to add one; it goes at the end of the list. `⌘1` to `⌘9` switch to the first nine. The list never reorders itself as you use it: right-click a workspace to move it up or down, open it in a new window, show it in Finder, see its deleted files, or remove it from the list (that only takes it off the list; nothing on disk changes). A workspace whose folder isn't there now, say on a drive that isn't connected, stays on the list, dimmed, until you remove it.

Open `.md` files from Finder (double-click, *Open With*, or drop them on the Dock icon or the window), *File ▸ Open…* (`⌘O`), *File ▸ Open Recent* or a link, and each opens **in its workspace**: the workspace that holds it (the deepest one, if one workspace is inside another) comes to the front with the file's tab active and the folders above it open. Files in folders the sidebar leaves out (hidden folders, `node_modules`, more than ten folders deep) open and read the same way.

**Tabs belong to a workspace.** The tab bar shows the tabs of the workspace in front; switch workspaces and it swaps, and coming back brings back that workspace's tabs as you left them, with the tab in front, scroll position, view, unsaved edits and undo history. Unsaved edits in another workspace's tabs are kept (a dot marks that workspace), autosave and the questions when you close the window or quit cover them too, and their files still reload when they change on disk. Folio remembers each workspace's tabs, and the workspace you were in, for the next time you open it; files that are gone are skipped. A file opened from Finder as Folio starts comes to the front, and the other tabs come back behind it. Clicking a file in the sidebar or a link opens it in the current tab; `⌘`-click opens a new tab. Drag tabs to reorder them. `⌘W` closes a tab, `⌃Tab` and `⌃⇧Tab` (or `⌘⇧]` and `⌘⇧[`) move between the workspace's tabs, and `⌘T` opens a file from the workspace in a new tab. *File ▸ New Window* (`⇧⌘N`) gives you a separate window.

Below the workspaces, the sidebar shows the one in front, and it changes only when you switch workspaces:

- **Filter files…** narrows the tree as you type: files whose path holds every word you typed, with their folders open. `↓` goes to the first match, `Return` opens it, and `Esc` clears the filter and brings back the folders you had open.
- **Recent here** lists up to five files you opened lately in this workspace, latest first, each with its folder beside it (the file in front isn't listed). It doesn't change while the pointer is over it, so a row never moves as you click it; it catches up when you move away.
- **Files** is the workspace's tree, in name order, with folders closed until you open them. Folders with no Markdown in them don't show, and a chain of folders that each hold just one folder shows as one row (`a / b / c`).

Files outside every workspace are **loose files**. When you have some open, **Loose files** appears at the end of the workspace list. It lists just those open files, each with its folder, and their links and pictures work as they always did. Point at one and click the folder button, or right-click it, to **add its folder as a workspace**: the folder joins the list and its open files move into it, edits and all.

Once you've clicked a row, the arrow keys move through the sidebar: `↑` and `↓` between rows, `→` and `←` to open and close folders, `Return` to open a file, `Esc` to go back to the document.

*File ▸ New File…* (`⌘N`) creates a Markdown file in any folder you choose and opens it. *New File in This Folder* (`⌥⌘N`) adds one to the open folder, right in the sidebar.

Files you opened before are also in ***File ▸ Open Recent***, which lists pinned files, then the last ten, latest first, with *Clear Menu* at the end. **Find a file** (`⌘P`, or the magnifier beside the filter) lists the same recent files before you type, above the workspace's files, and searches both as you type. Type two letters or more and it also searches **inside** the workspace's Markdown files: the lines that contain what you typed are listed under *In files*, and choosing one opens the file at that line. Point at a recent file there and click the pin to keep it at the top of Open Recent. Files that have been deleted drop out.

The browser version (`folio --browser`) shows one folder, with the same filter and tree.

## Reading and editing

The switch in the top bar has three views:

- **Read**: the rendered document, with an outline of its headings.
- **Split**: the Markdown on the left and a live preview on the right. The two sides scroll together. Drag the divider to resize it.
- **Write**: just the editor, in a centered column.

Edits save automatically about a second after you stop typing. You can turn that off in Settings and press `⌘S` instead. The top bar always shows whether your changes are saved.

If the file changes on disk while you have unsaved edits (for example, another editor or an AI agent wrote to it), Folio doesn't overwrite anything until you choose. You can save your version as a separate copy, load the disk version (with an Undo button), or overwrite the disk version with yours.

Documents open in Read. `⌘⇧E` switches to editing and back.

If you edit the file somewhere else while Folio has no unsaved changes, the page simply updates.

The editor helps with Markdown:

- Pressing Enter continues lists, numbered lists, checklists and quotes. Pressing Enter on an empty item ends the list.
- Typing `*`, `_`, `` ` ``, `~`, `(`, `[` or `"` with text selected wraps the selection.
- Pasting a link over selected text turns it into `[text](link)`.
- The toolbar adds headings (from a menu of levels), lists, quotes, code blocks, tables and dividers. `⌘F` finds and replaces.

Line endings (Windows CRLF or Unix LF) and a byte-order mark are kept as they were when you save. Files that aren't UTF-8 text open read-only, so saving can't garble their characters. You can still download an edited copy.

The new-file button in the sidebar creates a `.md` file. Type `folder/name` to create it in a subfolder.

## Reviewing a file someone else is writing

These tools are for a file that another person or an AI agent keeps rewriting, such as a plan or a spec.

**Changes since you read it.** When a file you have open changes on disk, Folio marks what is different from the version you last read. A green bar sits beside each block that is new or reworded, and the new words are highlighted. A small red mark shows where words were removed (click it to see them), and a *Removed* line shows where whole blocks were (click it to open them). The bar at the foot of the page counts the changes and steps through them with the arrows. **Mark as read** clears the marks, and what's on screen becomes the version you've read. Your own edits are never marked. Folio remembers the version you read of the last 40 files you opened, so the marks are still there after you quit and open Folio again. It keeps these copies in the page's storage on this computer, up to about a million characters in all; a file over 200,000 characters is remembered only while its window is open.

**Changed files.** When a file in an open folder changes on disk or is deleted while you're looking at something else, a green dot marks it in the sidebar, on a closed folder that holds it, and on its tab. The **Changed** list in the sidebar collects these files from every folder open in the window, newest first, with the folder each is in. It's for several agents working at once, each in its own folder. Click a file to open it. If you had read it before, the page marks what changed since. In the Mac app, clicking a deleted file opens its version history, so you can restore it. Opening a file clears its dot. **Clear** empties the list. Folio's own saves and the files you move to the Trash aren't listed. When a folder opens, the list also shows the files you'd read there that changed or were deleted since you last looked at them, say while agents worked overnight.

**Follow.** Turn on the eye button in the top bar (or press `⌘⇧L`) and Folio shows each file as it's written: when a file in an open folder changes, Folio opens it and scrolls to its first change. It's for keeping Folio beside the terminal panes where agents run. In the Mac app it follows the workspace in front, and never switches workspaces on its own. It doesn't move while you're scrolling, typing, editing, writing a comment or selecting text. It waits until you've stopped for a few seconds, then goes to the file that changed last. Folio remembers the setting.

**Version history (Mac app).** While a folder is open, Folio keeps earlier versions of its Markdown files on this computer, in `~/Library/Application Support/app.folio.reader/history/`, never inside the folder. It takes a copy of each file when the folder opens, each time a file changes on disk, and before Folio itself saves, restores or trashes a file. If a file is deleted, its last version stays. Choose *File ▸ Version History…*, or right-click a file in the sidebar, to see its versions. Select one to read it. **Compare with current** marks what has changed since that version, the same way as the changes above. **Restore this version** writes it back, and the text that was there before stays in the history. *File ▸ Deleted Files…*, also on a workspace's right-click menu, lists a workspace's deleted files so you can restore them. Folio keeps up to 50 versions of a file for 30 days, and up to 200 MB for each folder. A file's newest version is always kept. A deleted file is kept for 30 days after it was deleted. Your own saves within ten minutes of each other count as one version. Files over 5 MB aren't copied.

**Comments.** Select text in the Read view (or the preview in Split) and click **Comment**, or press `⌘⌥M`. Type a note and press `⌘Return`. The passage stays highlighted, and your comments are listed beside the outline. In a narrow window or in Split the list opens from the bar at the foot of the page. Click a comment to jump to its passage. Click a highlighted passage to edit or delete its comment. **Copy feedback** puts every comment on the clipboard with the file's path, each quoted passage, its line number and your note, ready to paste to whoever wrote the file. Comments are kept by Folio on this computer and are never written into the Markdown file. If a commented passage is rewritten, the comment stays in the list marked *Passage changed*.

## What it renders

- GitHub-flavored Markdown: tables, task lists, strikethrough, autolinks
- Syntax-highlighted code in about 40 languages, with a copy button on every block
- Math with KaTeX: `$inline$`, `$$block$$`, `\( \)`, `\[ \]`
- Mermaid diagrams in ` ```mermaid ` blocks
- GitHub callouts: `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`
- YAML front matter, shown as a collapsible Properties box
- `==highlight==`, raw HTML (sanitized), relative images, and links between `.md` files

## Settings

The sliders button in the top-right controls:

- Appearance: System, Light or Dark
- Theme: Standard, Paper, Sepia or Forest
- Font: Serif, Sans or Mono
- Text size and line width
- Outline on or off, and wrapping for long code lines
- Automatic saving and line numbers in the editor

Your choices are saved in the browser.

## Shortcuts

| Keys | Action |
| --- | --- |
| `⌘1` … `⌘9` | Switch to a workspace (Mac app) |
| `⌥⌘1` / `⌥⌘2` / `⌥⌘3` | Read / Edit with Preview / Edit (Mac app) |
| `⌘⇧E` | Switch between reading and editing |
| `⌘S` | Save |
| `⌘P` | Find a file, or text in the folder's files (also `⌘K` outside the editor) |
| `⌘⇧L` | Follow changes |
| `⌘⌥N` | New file |
| `⌘B` / `⌘I` / `⌘⇧X` | Bold / italic / strikethrough |
| `⌘E` / `⌘K` | Inline code / link (in the editor) |
| `⌘⇧H` | Cycle heading level (the toolbar's H button opens a menu) |
| `⌘⇧8` / `⌘⇧7` / `⌘⇧9` | Bulleted list / numbered list / checklist |
| `⌘⇧.` | Quote |
| `⌘⌥C` | Code block |
| `⌘F` | Find and replace |
| `⌘⌥M` | Comment on the selected text |
| `⌘\` | Show or hide the file sidebar |
| `⌘O` | Open a file (Mac app) |
| `⇧⌘O` | Add a workspace (Mac app) |
| `Esc` | Close panels |

On Windows and Linux, use `Ctrl` in place of `⌘`. The print button saves a clean PDF of the rendered page.

## Files

- `src-tauri/`: the Mac app (Tauri). Its Rust code lists, reads and saves files with the same rules as the local server, watches for changes, and adds the menus and file dialogs. `npm run app:build` builds `src-tauri/target/release/bundle/macos/Folio.app`. The same code is meant to build for Windows and Linux later.
- `bin/folio.js`: the local server. It has no dependencies and binds only to `127.0.0.1`. The server checks that document and asset paths resolve inside the open folder. To read a link target outside that folder, open the target directly. It saves only `.md` files inside that folder, never writes through a link that leaves it, and only accepts saves from the Folio page itself.
- `app/`: the reader and editor (HTML, CSS and JS). `app/compare.js` decides what the change marks call new, reworded or removed, and `test/compare.test.js` tests it.
- `editor/entry.js`: the editor's source. `npm ci` and then `npm run build:editor` rebuild `app/vendor/folio-editor.js`.
- `LICENSE`: the project's license — MIT.
- `app/vendor/`: bundled open-source libraries for the reader and editor (marked, DOMPurify, highlight.js, KaTeX, Mermaid, CodeMirror/Lezer). Their license texts and notices are in `app/vendor/licenses/`, indexed in its README.
- `samples/`: a showcase document that uses every feature.
- `scripts/release-mac.sh` and `packaging/homebrew/`: the signed Mac release and its Homebrew cask. See [RELEASING.md](RELEASING.md).

The editor (about 550 KB) loads only when you switch to editing, and the diagram library (about 5 MB) only when a document has a diagram, so reading stays light.

## Privacy and safety

- Folio does not upload documents. The local server binds to `127.0.0.1` and answers only requests addressed to this machine.
- Remote images and media can contact their hosts when they load (for example a README badge fetched from the web). With no network connection, Folio renders local assets only.
- The page runs under a strict content security policy in both the local server and the native app.
- Folio sanitizes raw HTML and removes forms before it displays Markdown. The local server serves linked files, including HTML and SVG, with a sandbox policy that disables scripts. This policy does not apply to files opened in another app.
