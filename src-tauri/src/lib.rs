//! Desktop shell for Lumen, the eye-comfort PDF study reader.
//!
//! Responsibilities are deliberately small: create the window, open the
//! SQLite store in the app data directory and expose `reader-core` through
//! typed commands. All persistence logic lives in the `reader-core` crate,
//! which is unit-tested independently of Tauri.

mod commands;

use commands::AppState;
use reader_core::Store;
use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("app data dir unavailable: {e}"))?;
            std::fs::create_dir_all(&data_dir)?;
            let store = Store::open(&data_dir.join("reader.db"))?;
            app.manage(AppState {
                store: Mutex::new(store),
                data_dir,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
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
        .run(tauri::generate_context!())
        .expect("error while running Lumen");
}
