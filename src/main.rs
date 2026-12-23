//! Bunny Write: the Tauri shell around the backend in `lib.rs`.
//!
//! Commands here are thin wrappers: they lock the open notes folder, call into
//! `bunny_write`, and turn errors into strings for the frontend.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use bunny_write::external::Externals;
use bunny_write::frontmatter::Kind;
use bunny_write::search::Hit;
use bunny_write::state::{Listing, VaultState};
use bunny_write::vault::{Change, Document, Summary, Vault};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};

/// The open notes folder with its pins and recents, and any files open from
/// outside it.
struct Open {
    vault: Vault,
    state: VaultState,
    external: Externals,
}

#[derive(Default)]
struct App {
    open: Mutex<Option<Open>>,
    /// Dropping the watcher stops it, and with it the thread that drains it.
    watcher: Mutex<Option<RecommendedWatcher>>,
    /// Watches the folders the external files are in.
    external_watcher: Mutex<Option<RecommendedWatcher>>,
    /// Set once the frontend has saved everything, so quitting may go ahead.
    flushed: AtomicBool,
    flush_requested: AtomicBool,
}

type CmdResult<T> = Result<T, String>;

fn with_open<T>(app: &App, f: impl FnOnce(&mut Open) -> io::Result<T>) -> CmdResult<T> {
    let mut guard = app
        .open
        .lock()
        .map_err(|_| "the app state is poisoned".to_string())?;
    let open = guard
        .as_mut()
        .ok_or_else(|| "no notes folder is open".to_string())?;
    f(open).map_err(|err| err.to_string())
}

fn not_found() -> io::Error {
    io::Error::new(io::ErrorKind::NotFound, "no such document")
}

// ---------------------------------------------------------------------------
// The notes folder

#[derive(Serialize, Deserialize, Default)]
struct Config {
    folder: Option<PathBuf>,
    /// External files left open. They are kept here rather than with the pins
    /// because the notes folder may sync to a computer without these files.
    #[serde(default)]
    external: Vec<PathBuf>,
}

fn config_path(handle: &AppHandle) -> Option<PathBuf> {
    Some(handle.path().app_config_dir().ok()?.join("config.json"))
}

fn load_config(handle: &AppHandle) -> Config {
    config_path(handle)
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_config(handle: &AppHandle, config: &Config) -> io::Result<()> {
    let path = config_path(handle).ok_or_else(|| io::Error::other("no config directory"))?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(
        path,
        serde_json::to_string_pretty(config).map_err(io::Error::other)?,
    )
}

fn open_vault(handle: &AppHandle, app: &App, folder: &Path) -> io::Result<PathBuf> {
    let vault = Vault::open(folder)?;
    let root = vault.root().to_path_buf();
    let mut state = VaultState::load(&root);
    if state.prune(&vault) {
        let _ = state.save(&root);
    }

    let mut external = Externals::restore(&load_config(handle).external);
    external.retain(|path| vault.id_of(path).is_none());
    let external_paths = external.paths();

    // Swap the watcher first so events for the old folder stop arriving.
    let watcher = watch(handle, &[(&root, RecursiveMode::Recursive)]).map_err(io::Error::other)?;
    *app.watcher
        .lock()
        .map_err(|_| io::Error::other("poisoned"))? = Some(watcher);
    *app.open.lock().map_err(|_| io::Error::other("poisoned"))? = Some(Open {
        vault,
        state,
        external,
    });
    watch_external(handle, app, &external_paths);
    Ok(root)
}

#[tauri::command]
fn current_folder(app: State<App>) -> Option<String> {
    let guard = app.open.lock().ok()?;
    guard
        .as_ref()
        .map(|open| open.vault.root().display().to_string())
}

#[tauri::command]
fn open_folder(handle: AppHandle, app: State<App>, path: String) -> CmdResult<String> {
    let root = open_vault(&handle, &app, Path::new(&path)).map_err(|e| e.to_string())?;
    save_config(
        &handle,
        &Config {
            folder: Some(root.clone()),
            ..load_config(&handle)
        },
    )
    .map_err(|e| e.to_string())?;
    Ok(root.display().to_string())
}

// ---------------------------------------------------------------------------
// Watching for outside changes

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct VaultChanged {
    changed: Vec<String>,
    removed: Vec<String>,
}

fn watch(
    handle: &AppHandle,
    folders: &[(&Path, RecursiveMode)],
) -> notify::Result<RecommendedWatcher> {
    let (sender, events) = mpsc::channel();
    let mut watcher = notify::recommended_watcher(sender)?;
    for (folder, mode) in folders {
        watcher.watch(folder, *mode)?;
    }

    let handle = handle.clone();
    thread::spawn(move || {
        // Collect a burst of events, then act on them together.
        while let Ok(first) = events.recv() {
            let mut batch = vec![first];
            while let Ok(more) = events.recv_timeout(Duration::from_millis(150)) {
                batch.push(more);
            }
            apply_events(&handle, batch);
        }
    });
    Ok(watcher)
}

/// Watches the folders of the open external files, replacing the watcher for
/// the previous ones. A watch on a file itself would lose it when an editor
/// saves by swapping in a new one.
fn watch_external(handle: &AppHandle, app: &App, paths: &[PathBuf]) {
    let mut folders: Vec<_> = paths
        .iter()
        .filter_map(|path| Some((path.parent()?, RecursiveMode::NonRecursive)))
        .collect();
    folders.sort_by_key(|(folder, _)| *folder);
    folders.dedup();
    let watcher = if folders.is_empty() {
        None
    } else {
        watch(handle, &folders)
            .inspect_err(|err| eprintln!("could not watch the external files: {err}"))
            .ok()
    };
    if let Ok(mut current) = app.external_watcher.lock() {
        *current = watcher;
    }
}

fn apply_events(handle: &AppHandle, batch: Vec<notify::Result<notify::Event>>) {
    let app = handle.state::<App>();
    let Ok(mut guard) = app.open.lock() else {
        return;
    };
    let Some(open) = guard.as_mut() else { return };

    let mut rescan = false;
    let mut changes = Vec::new();
    for event in batch {
        let Ok(event) = event else {
            rescan = true;
            continue;
        };
        rescan |= event.need_rescan();
        for path in event.paths {
            changes.extend(open.external.refresh(&path));
            let markdown = path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("md"));
            if markdown {
                changes.extend(open.vault.refresh(&path));
            } else if open.vault.is_visible(&path) && (path.is_dir() || !path.exists()) {
                // A folder appeared, vanished or moved.
                rescan = true;
            }
        }
    }
    if rescan {
        changes.extend(open.vault.rescan());
        changes.extend(open.external.rescan());
    }
    if changes.is_empty() {
        return;
    }

    let mut payload = VaultChanged::default();
    for change in changes {
        match change {
            Change::Changed(id) if !payload.changed.contains(&id) => payload.changed.push(id),
            Change::Removed(id) if !payload.removed.contains(&id) => payload.removed.push(id),
            _ => {}
        }
    }
    payload
        .changed
        .retain(|id| open.vault.contains(id) || open.external.contains(id));
    if open.state.prune(&open.vault) {
        let _ = open.state.save(open.vault.root());
    }
    drop(guard);
    let _ = handle.emit("vault-changed", payload);
}

// ---------------------------------------------------------------------------
// Documents

#[tauri::command]
fn list_documents(app: State<App>) -> CmdResult<Listing> {
    with_open(&app, |open| {
        Ok(open.state.listing(&open.vault, &open.external))
    })
}

#[tauri::command]
fn open_document(app: State<App>, id: String) -> CmdResult<Document> {
    with_open(&app, |open| {
        if open.external.contains(&id) {
            return open.external.read(&id);
        }
        let doc = open.vault.get(&id).ok_or_else(not_found)?;
        open.state.opened(&id);
        open.state.save(open.vault.root())?;
        Ok(doc)
    })
}

#[tauri::command]
fn save_document(app: State<App>, id: String, title: String, body: String) -> CmdResult<Summary> {
    with_open(&app, |open| {
        if open.external.contains(&id) {
            return open.external.save(&id, &body);
        }
        open.vault.save(&id, &title, &body)
    })
}

#[tauri::command]
fn rename_document(app: State<App>, id: String, title: String) -> CmdResult<Summary> {
    with_open(&app, |open| {
        let summary = open.vault.rename(&id, &title)?;
        if summary.id != id {
            open.state.renamed(&id, &summary.id);
            open.state.save(open.vault.root())?;
        }
        Ok(summary)
    })
}

#[tauri::command]
fn create_document(app: State<App>, kind: Kind) -> CmdResult<Document> {
    let title = match kind {
        Kind::Document => "Untitled",
        Kind::Journal => "Untitled journal",
    };
    with_open(&app, |open| {
        let doc = open.vault.create(kind, title)?;
        open.state.opened(&doc.summary.id);
        open.state.save(open.vault.root())?;
        Ok(doc)
    })
}

#[tauri::command]
fn delete_document(app: State<App>, id: String) -> CmdResult<()> {
    with_open(&app, |open| {
        open.vault.delete(&id)?;
        open.state.removed(&id);
        open.state.save(open.vault.root())
    })
}

#[tauri::command]
fn set_pinned(app: State<App>, id: String, pinned: bool) -> CmdResult<()> {
    with_open(&app, |open| {
        if !open.vault.contains(&id) {
            return Err(not_found());
        }
        open.state.set_pinned(&id, pinned);
        open.state.save(open.vault.root())
    })
}

#[tauri::command]
fn search(app: State<App>, query: String) -> CmdResult<Vec<Hit>> {
    with_open(&app, |open| Ok(open.vault.search(&query)))
}

// ---------------------------------------------------------------------------
// Files from outside the notes folder

/// Opens a file and returns its id. One that is in the notes folder after all
/// is simply that note.
#[tauri::command]
fn open_external(handle: AppHandle, app: State<App>, path: String) -> CmdResult<String> {
    let (id, paths) = with_open(&app, |open| {
        let path = fs::canonicalize(&path)?;
        if let Some(id) = open.vault.id_of(&path) {
            // It may be too new for the watcher to have reported.
            open.vault.refresh(&path);
            return Ok((id, None));
        }
        let id = open.external.open(&path)?;
        Ok((id, Some(open.external.paths())))
    })?;
    if let Some(paths) = paths {
        external_changed(&handle, &app, paths)?;
    }
    Ok(id)
}

#[tauri::command]
fn close_external(handle: AppHandle, app: State<App>, id: String) -> CmdResult<()> {
    let paths = with_open(&app, |open| {
        open.external.close(&id);
        Ok(open.external.paths())
    })?;
    external_changed(&handle, &app, paths)
}

fn external_changed(handle: &AppHandle, app: &App, paths: Vec<PathBuf>) -> CmdResult<()> {
    watch_external(handle, app, &paths);
    save_config(
        handle,
        &Config {
            external: paths,
            ..load_config(handle)
        },
    )
    .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// The menu bar

const OPEN_EXTERNAL: &str = "open-external";
const COPY_FOR_SLACK: &str = "copy-for-slack";
const COPY_FOR_DOCS: &str = "copy-for-docs";

/// Tauri's usual menus plus our own items. Choosing one of ours sends its id
/// to the frontend, which does the work.
fn build_menu(handle: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let item =
        |id: &str, text: &str, keys: &str| MenuItem::with_id(handle, id, text, true, Some(keys));
    let menu = Menu::default(handle)?;
    for submenu in menu.items()?.iter().filter_map(|kind| kind.as_submenu()) {
        match submenu.text()?.as_str() {
            "File" => submenu.insert_items(
                &[
                    &item(OPEN_EXTERNAL, "Open External File…", "CmdOrCtrl+O")?,
                    &PredefinedMenuItem::separator(handle)?,
                ],
                0,
            )?,
            // After Undo, Redo, a separator, Cut and Copy.
            "Edit" => submenu.insert_items(
                &[
                    &item(COPY_FOR_SLACK, "Copy for Slack", "CmdOrCtrl+Shift+C")?,
                    &item(COPY_FOR_DOCS, "Copy for Google Docs", "CmdOrCtrl+Alt+C")?,
                ],
                5,
            )?,
            _ => {}
        }
    }
    Ok(menu)
}

// ---------------------------------------------------------------------------
// Quitting without losing the last few keystrokes
//
// Closing the window or quitting first asks the frontend to save, and the
// frontend calls `quit` once it has. If it never answers, quit anyway.

fn request_flush(handle: &AppHandle) {
    if handle
        .state::<App>()
        .flush_requested
        .swap(true, Ordering::SeqCst)
    {
        return;
    }
    let _ = handle.emit("flush-before-quit", ());
    let handle = handle.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(2));
        handle.state::<App>().flushed.store(true, Ordering::SeqCst);
        handle.exit(0);
    });
}

// ---------------------------------------------------------------------------
// Test hooks
//
// Debug builds only: with BUNNY_EVAL set to a file path, the window runs that
// file's JavaScript every time the file changes, and the script can print
// results to the terminal through `debug_report`. This drives the UI when real
// input can't reach it, e.g. while the screen is locked. See AGENTS.md.

#[cfg(debug_assertions)]
fn watch_eval_file(handle: &AppHandle) {
    let Ok(path) = std::env::var("BUNNY_EVAL") else {
        return;
    };
    let handle = handle.clone();
    thread::spawn(move || {
        let modified = |path: &str| fs::metadata(path).and_then(|m| m.modified()).ok();
        let mut last = modified(&path);
        loop {
            thread::sleep(Duration::from_millis(200));
            let now = modified(&path);
            if now == last {
                continue;
            }
            last = now;
            if let (Ok(js), Some(window)) =
                (fs::read_to_string(&path), handle.get_webview_window("main"))
            {
                let _ = window.eval(&js);
            }
        }
    });
}

#[tauri::command]
fn debug_report(text: String) {
    eprintln!("[report] {text}");
}

#[tauri::command]
fn quit(handle: AppHandle, app: State<App>) {
    app.flushed.store(true, Ordering::SeqCst);
    handle.exit(0);
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(App::default())
        .menu(build_menu)
        .on_menu_event(|handle, event| {
            let id = event.id().as_ref();
            if [OPEN_EXTERNAL, COPY_FOR_SLACK, COPY_FOR_DOCS].contains(&id) {
                let _ = handle.emit("menu", id);
            }
        })
        .setup(|app| {
            let handle = app.handle();
            #[cfg(debug_assertions)]
            watch_eval_file(handle);
            if let Some(folder) = load_config(handle).folder
                && let Err(err) = open_vault(handle, &app.state::<App>(), &folder)
            {
                eprintln!("could not open {}: {err}", folder.display());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event
                && !window.state::<App>().flushed.load(Ordering::SeqCst)
            {
                api.prevent_close();
                request_flush(window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            current_folder,
            open_folder,
            list_documents,
            open_document,
            save_document,
            rename_document,
            create_document,
            delete_document,
            set_pinned,
            search,
            open_external,
            close_external,
            quit,
            debug_report,
        ])
        .build(tauri::generate_context!())
        .expect("error while building the app")
        .run(|handle, event| {
            if let RunEvent::ExitRequested { api, .. } = event {
                let app = handle.state::<App>();
                let has_window = !handle.webview_windows().is_empty();
                if has_window && !app.flushed.load(Ordering::SeqCst) {
                    api.prevent_exit();
                    request_flush(handle);
                }
            }
        });
}
