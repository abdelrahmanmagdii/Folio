// The Mac Open dialog. Unlike the dialog plugin's file and folder pickers, it lets you choose
// Markdown files *or* folders in one panel, the way Office's Open (and VS Code's) work, so no
// open button ever shows your notes greyed out. Adding a workspace shows it for folders only.

use std::cell::Cell;
use std::path::PathBuf;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSModalResponse, NSModalResponseOK, NSOpenPanel, NSWindow};
use objc2_foundation::{NSArray, NSString};

/// Show the panel and call `done` with what was chosen (nothing if cancelled).
/// `parent` is the window's NSWindow pointer: the panel slides down from that window as a sheet.
/// `files`: Markdown files can be chosen too, not only folders. Must run on the main thread.
#[allow(unused_unsafe)]
pub fn show(parent: Option<*mut std::ffi::c_void>, files: bool, extensions: &[&str], done: impl FnOnce(Vec<PathBuf>) + 'static) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let panel = unsafe { NSOpenPanel::openPanel(mtm) };
    unsafe {
        panel.setCanChooseFiles(files);
        panel.setCanChooseDirectories(true);
        panel.setAllowsMultipleSelection(true);
        let types: Vec<_> = extensions.iter().map(|e| NSString::from_str(e)).collect();
        // Only applies to files: folders stay choosable.
        #[allow(deprecated)]
        panel.setAllowedFileTypes(Some(&NSArray::from_retained_slice(&types)));
    }

    let chosen = |panel: &NSOpenPanel| -> Vec<PathBuf> {
        unsafe { panel.URLs() }.iter().filter_map(|u| unsafe { u.path() }.map(|p| PathBuf::from(p.to_string()))).collect()
    };
    let parent = parent.and_then(|p| unsafe { Retained::retain(p.cast::<NSWindow>()) });
    match parent {
        Some(win) => {
            let done = Cell::new(Some(done));
            let p = panel.clone();
            let handler = RcBlock::new(move |resp: NSModalResponse| {
                if let Some(done) = done.take() {
                    done(if resp == NSModalResponseOK { chosen(&p) } else { Vec::new() });
                }
            });
            unsafe { panel.beginSheetModalForWindow_completionHandler(&win, &handler) };
        }
        None => {
            let resp = unsafe { panel.runModal() };
            done(if resp == NSModalResponseOK { chosen(&panel) } else { Vec::new() });
        }
    }
}
