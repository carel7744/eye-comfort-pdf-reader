//! Tauri command surface: a thin, typed wrapper over `reader-core`.
//!
//! The shell owns no logic of its own — it resolves the app data directory,
//! opens the dialog, reads the PDF bytes and forwards everything else to the
//! tested core crate. The PDF file itself is only ever read, never written.

use reader_core::{
    codec, docs, err, files::check_pdf, marks,
    model::{DocHit, DocMarks, Document, Flashcard, Highlight, Note, Session, Settings, StatsSummary, Stroke, StudyHit},
    search, study, Store,
};
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{ipc::Response, State};

/// Command result: errors cross IPC as plain strings the frontend can show.
pub type Res<T> = Result<T, String>;

pub struct AppState {
    pub store: Mutex<Store>,
    pub data_dir: PathBuf,
    /// Set when the library had to be recovered/migrated; shown once to the user.
    pub startup_notice: Option<String>,
    /// PDF passed on the command line (`Lumen.exe book.pdf`, "Open with"), handed out once.
    pub launch_file: Mutex<Option<String>>,
    /// Paths the user picked in a native *Save as* dialog. Only these may be written.
    pub save_paths: Mutex<HashSet<PathBuf>>,
}

impl AppState {
    /// Run `f` against the locked store, converting core errors to strings.
    pub fn with<T, E: std::fmt::Display>(
        &self,
        f: impl FnOnce(&Store) -> Result<T, E>,
    ) -> Res<T> {
        let store = self
            .store
            .lock()
            .map_err(|_| "library unavailable".to_string())?;
        f(&store).map_err(err)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFile {
    pub path: String,
    pub title: String,
    pub size_bytes: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub data_dir: String,
    pub database: String,
    pub backups: String,
    pub startup_notice: Option<String>,
}

fn file_title(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

fn file_size(path: &Path) -> i64 {
    std::fs::metadata(path).map(|m| m.len() as i64).unwrap_or(0)
}

/* ---------------- app + files ---------------- */

#[tauri::command]
pub fn app_info(state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: state.data_dir.to_string_lossy().to_string(),
        database: state.data_dir.join("reader.db").to_string_lossy().to_string(),
        backups: state.data_dir.join("backups").to_string_lossy().to_string(),
        startup_notice: state.startup_notice.clone(),
    }
}

/// The PDF this process was started with (command line / "Open with"), once.
#[tauri::command]
pub fn launch_file(state: State<'_, AppState>) -> Option<String> {
    state.launch_file.lock().ok().and_then(|mut slot| slot.take())
}

/// Native "open PDF" dialog. Returns the chosen path (the caller then reads it).
#[tauri::command]
pub async fn pick_pdf(app: tauri::AppHandle) -> Res<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let file = app
        .dialog()
        .file()
        .add_filter("PDF documents", &["pdf"])
        .blocking_pick_file();
    Ok(file
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().to_string()))
}

/// Register a document path and hand back its bytes for PDF.js.
#[tauri::command]
pub fn read_document(path: String) -> Res<Response> {
    let p = check_pdf(&path)?;
    let bytes = std::fs::read(&p).map_err(|e| format!("Cannot read {path}: {e}"))?;
    Ok(Response::new(bytes))
}

/// Native "save as" dialog used by exports (Markdown, CSV, annotated PDF).
#[tauri::command]
pub async fn pick_save_path(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    default_name: String,
) -> Res<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let file = app
        .dialog()
        .file()
        .set_file_name(&default_name)
        .blocking_save_file();
    let chosen = file.and_then(|p| p.into_path().ok());
    if let Some(path) = &chosen {
        if let Ok(mut allowed) = state.save_paths.lock() {
            allowed.insert(path.clone());
        }
    }
    Ok(chosen.map(|p| p.to_string_lossy().to_string()))
}

/// Only paths the user chose in the native Save dialog may be written.
fn ensure_save_allowed(state: &AppState, path: &str) -> Res<()> {
    let allowed = state.save_paths.lock().map_err(|_| "save list unavailable".to_string())?;
    if allowed.contains(&PathBuf::from(path)) {
        Ok(())
    } else {
        Err("Refusing to write: this location was not chosen in a Save dialog.".into())
    }
}

/// Metadata for a path without loading the whole file into the webview.
#[tauri::command]
pub fn inspect_document(path: String) -> Res<OpenedFile> {
    let p = check_pdf(&path)?;
    Ok(OpenedFile {
        title: file_title(&p),
        size_bytes: file_size(&p),
        path: path.clone(),
    })
}

#[tauri::command]
pub fn register_document(
    state: State<'_, AppState>,
    path: String,
    title: String,
    num_pages: i64,
    size_bytes: i64,
    now: i64,
) -> Res<Document> {
    state.with(|s| docs::upsert(s, &path, &title, num_pages, size_bytes, now))
}

#[tauri::command]
pub fn list_documents(state: State<'_, AppState>) -> Res<Vec<Document>> {
    state.with(docs::list)
}

#[tauri::command]
pub fn document_path(state: State<'_, AppState>, doc_id: String) -> Res<Option<String>> {
    Ok(state.with(|s| docs::get(s, &doc_id))?.map(|d| d.path))
}

#[tauri::command]
pub fn save_progress(state: State<'_, AppState>, doc_id: String, page: i64, now: i64) -> Res<()> {
    state.with(|s| docs::touch(s, &doc_id, page, now))
}

#[tauri::command]
pub fn add_read_seconds(state: State<'_, AppState>, doc_id: String, seconds: i64) -> Res<()> {
    state.with(|s| docs::add_read_seconds(s, &doc_id, seconds))
}

#[tauri::command]
pub fn set_favorite(state: State<'_, AppState>, doc_id: String, favorite: bool) -> Res<()> {
    state.with(|s| docs::set_favorite(s, &doc_id, favorite))
}

#[tauri::command]
pub fn remove_document(state: State<'_, AppState>, doc_id: String) -> Res<()> {
    state.with(|s| docs::remove(s, &doc_id))
}

/* ---------------- settings ---------------- */

#[tauri::command]
pub fn load_settings(state: State<'_, AppState>) -> Res<Settings> {
    state.with(|s| s.load_settings())
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: Settings) -> Res<()> {
    state.with(|s| s.save_settings(&settings))
}

/* ---------------- annotations ---------------- */

#[tauri::command]
pub fn load_marks(state: State<'_, AppState>, doc_id: String) -> Res<DocMarks> {
    state.with(|s| marks::load(s, &doc_id))
}

#[tauri::command]
pub fn save_highlight(state: State<'_, AppState>, highlight: Highlight) -> Res<()> {
    state.with(|s| marks::save_highlight(s, &highlight))
}

#[tauri::command]
pub fn delete_highlight(state: State<'_, AppState>, id: String) -> Res<()> {
    state.with(|s| marks::delete_highlight(s, &id))
}

#[tauri::command]
pub fn save_stroke(state: State<'_, AppState>, stroke: Stroke) -> Res<()> {
    state.with(|s| marks::save_stroke(s, &stroke))
}

#[tauri::command]
pub fn delete_stroke(state: State<'_, AppState>, id: String) -> Res<()> {
    state.with(|s| marks::delete_stroke(s, &id))
}

#[tauri::command]
pub fn clear_page_strokes(state: State<'_, AppState>, doc_id: String, page: i64) -> Res<()> {
    state.with(|s| marks::clear_page_strokes(s, &doc_id, page))
}

#[tauri::command]
pub fn save_note(state: State<'_, AppState>, note: Note) -> Res<()> {
    state.with(|s| marks::save_note(s, &note))
}

#[tauri::command]
pub fn delete_note(state: State<'_, AppState>, id: String) -> Res<()> {
    state.with(|s| marks::delete_note(s, &id))
}

#[tauri::command]
pub fn toggle_marker(
    state: State<'_, AppState>,
    doc_id: String,
    page: i64,
    kind: String,
    id: String,
    now: i64,
) -> Res<bool> {
    state.with(|s| marks::toggle_marker(s, &doc_id, page, &kind, &id, now))
}

#[tauri::command]
pub fn toggle_bookmark(
    state: State<'_, AppState>,
    doc_id: String,
    page: i64,
    label: String,
    id: String,
    now: i64,
) -> Res<bool> {
    state.with(|s| marks::toggle_bookmark(s, &doc_id, page, &label, &id, now))
}

#[tauri::command]
pub fn search_doc(state: State<'_, AppState>, doc_id: String, query: String) -> Res<Vec<DocHit>> {
    state.with(|s| marks::search_doc(s, &doc_id, &query))
}

#[tauri::command]
pub fn search_all(state: State<'_, AppState>, query: String, limit: i64) -> Res<Vec<StudyHit>> {
    state.with(|s| search::search_all(s, &query, limit))
}

/* ---------------- flashcards ---------------- */

#[tauri::command]
pub fn list_flashcards(state: State<'_, AppState>, doc_id: Option<String>) -> Res<Vec<Flashcard>> {
    state.with(|s| study::list_flashcards(s, doc_id.as_deref()))
}

#[tauri::command]
pub fn save_flashcard(state: State<'_, AppState>, card: Flashcard) -> Res<()> {
    state.with(|s| study::save_flashcard(s, &card))
}

#[tauri::command]
pub fn delete_flashcard(state: State<'_, AppState>, id: String) -> Res<()> {
    state.with(|s| study::delete_flashcard(s, &id))
}

#[tauri::command]
pub fn grade_flashcard(state: State<'_, AppState>, id: String, known: bool, now: i64) -> Res<()> {
    state.with(|s| study::grade_flashcard(s, &id, known, now))
}

/* ---------------- sessions and stats ---------------- */

#[tauri::command]
pub fn record_session(state: State<'_, AppState>, session: Session) -> Res<()> {
    state.with(|s| study::record_session(s, &session))
}

#[tauri::command]
pub fn stats_summary(state: State<'_, AppState>, today: String, window_days: i64) -> Res<StatsSummary> {
    state.with(|s| study::summary(s, &today, window_days))
}

/* ---------------- export ---------------- */

/// Write a binary file chosen by the user (annotated PDF export).
/// The payload arrives base64-encoded because the IPC channel is JSON.
#[tauri::command]
pub fn save_bytes(state: State<'_, AppState>, path: String, data_base64: String) -> Res<usize> {
    ensure_save_allowed(&state, &path)?;
    codec::write_base64_file(Path::new(&path), &data_base64)
}

/// Write a text file chosen by the user (Markdown / CSV export).
#[tauri::command]
pub fn save_text_file(state: State<'_, AppState>, path: String, contents: String) -> Res<()> {
    ensure_save_allowed(&state, &path)?;
    std::fs::write(&path, contents).map_err(|e| format!("Cannot write {path}: {e}"))
}
