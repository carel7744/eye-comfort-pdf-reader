//! Desktop shell for Lumen, the eye-comfort PDF study reader.
//!
//! Responsibilities are deliberately small: create the window, open the
//! SQLite store in the app data directory and expose `reader-core` through
//! typed commands. All persistence logic lives in the `reader-core` crate,
//! which is unit-tested independently of Tauri.

mod commands;

use commands::AppState;
use reader_core::Store;
use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;
use tauri::Manager;

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Rolling safety copy of the library, at most one per 12 hours.
const BACKUP_EVERY_SECS: i64 = 12 * 3600;
const BACKUPS_KEPT: usize = 7;

fn launch_pdf_from_args() -> Option<String> {
    std::env::args()
        .skip(1)
        .find(|a| !a.starts_with('-') && a.to_lowercase().ends_with(".pdf") && Path::new(a).is_file())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("app data dir unavailable: {e}"))?;
            std::fs::create_dir_all(&data_dir)?;
            let backups = data_dir.join("backups");
            let now = now_secs();

            let (store, startup_notice) = match Store::open_or_recover(&data_dir.join("reader.db"), &backups, now) {
                Ok((store, report)) => {
                    let notice = recovery_notice(&report);
                    if Store::newest_backup_time(&backups).map_or(true, |t| now - t >= BACKUP_EVERY_SECS) {
                        if let Err(e) = store.backup(&backups, now, BACKUPS_KEPT) {
                            eprintln!("backup failed: {e}");
                        }
                    }
                    (store, notice)
                }
                Err(message) => {
                    // Never run on top of a library we could not open: tell the
                    // user, then quit. (An in-memory store keeps the window
                    // from panicking while the dialog is on screen.)
                    let handle = app.handle().clone();
                    let text = message.clone();
                    std::thread::spawn(move || {
                        use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
                        handle
                            .dialog()
                            .message(text)
                            .title("Lumen cannot open its library")
                            .kind(MessageDialogKind::Error)
                            .blocking_show();
                        handle.exit(1);
                    });
                    (Store::in_memory().map_err(|e| e.to_string())?, Some(message))
                }
            };

            app.manage(AppState {
                store: Mutex::new(store),
                data_dir,
                startup_notice,
                launch_file: Mutex::new(launch_pdf_from_args()),
                save_paths: Mutex::new(HashSet::new()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::launch_file,
            commands::pick_pdf,
            commands::read_document,
            commands::inspect_document,
            commands::pick_save_path,
            commands::register_document,
            commands::list_documents,
            commands::document_path,
            commands::save_progress,
            commands::add_read_seconds,
            commands::set_favorite,
            commands::remove_document,
            commands::load_settings,
            commands::save_settings,
            commands::load_marks,
            commands::save_highlight,
            commands::delete_highlight,
            commands::save_stroke,
            commands::delete_stroke,
            commands::clear_page_strokes,
            commands::save_note,
            commands::delete_note,
            commands::toggle_marker,
            commands::toggle_bookmark,
            commands::search_doc,
            commands::search_all,
            commands::list_flashcards,
            commands::save_flashcard,
            commands::delete_flashcard,
            commands::grade_flashcard,
            commands::record_session,
            commands::stats_summary,
            commands::save_text_file,
            commands::save_bytes,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Lumen");

    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            // Fold the write-ahead log into the main file so a copied or
            // restored reader.db is always complete.
            if let Some(state) = handle.try_state::<AppState>() {
                if let Ok(store) = state.store.lock() {
                    let _ = store.checkpoint();
                }
            }
        }
    });
}

fn recovery_notice(report: &reader_core::db::OpenReport) -> Option<String> {
    if let Some(aside) = &report.quarantined {
        let kept = aside.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        return Some(match &report.restored_from {
            Some(backup) => format!(
                "Your library file was damaged. It was kept as \"{kept}\" and the latest backup ({}) was restored.",
                backup.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
            ),
            None => format!("Your library file was damaged and no backup existed. It was kept as \"{kept}\"; Lumen started with an empty library."),
        });
    }
    None
}
