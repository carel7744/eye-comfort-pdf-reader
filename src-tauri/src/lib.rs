//! Rust core for the Eye-Comfort PDF Study Reader.
//!
//! Responsibilities: local file access and SQLite-backed persistence for
//! annotations (highlights), page notes, bookmarks, reading history and
//! settings. The original PDF file is never modified; annotations are stored
//! page-relative in the app database.
//!
//! NOTE (v0.2): the frontend storage module now uses `kv_get`/`kv_set`
//! (settings + per-document state JSON, incl. highlights, strokes and
//! markers) via `invoke()` when running inside Tauri, and falls back to
//! localStorage in a plain browser with identical data shapes. The
//! first-class annotation/note/bookmark/history commands remain available
//! for a later row-level migration. This code has NOT been compiled yet —
//! the development VM has no Rust toolchain. First Windows build must
//! verify it (see README).

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State};

pub struct Db(pub Mutex<Connection>);

#[derive(Serialize, Deserialize, Clone)]
pub struct Annotation {
    pub id: String,
    pub doc_id: String,
    pub page: i64,
    pub color: String,
    pub text: String,
    /// JSON array of page-relative rects [{x,y,w,h}] in 0..1 coordinates.
    pub rects_json: String,
    pub created_at: i64,
}

fn db_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app data dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("create app data dir: {e}"))?;
    Ok(dir.join("reader.db"))
}

fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS kv (
             key TEXT PRIMARY KEY,
             value TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS annotations (
             id TEXT PRIMARY KEY,
             doc_id TEXT NOT NULL,
             page INTEGER NOT NULL,
             color TEXT NOT NULL,
             text TEXT NOT NULL DEFAULT '',
             rects_json TEXT NOT NULL DEFAULT '[]',
             created_at INTEGER NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS idx_annotations_doc
             ON annotations(doc_id, page);
         CREATE TABLE IF NOT EXISTS notes (
             doc_id TEXT NOT NULL,
             page INTEGER NOT NULL,
             body TEXT NOT NULL DEFAULT '',
             PRIMARY KEY (doc_id, page)
         );
         CREATE TABLE IF NOT EXISTS bookmarks (
             doc_id TEXT NOT NULL,
             page INTEGER NOT NULL,
             PRIMARY KEY (doc_id, page)
         );
         CREATE TABLE IF NOT EXISTS history (
             doc_id TEXT PRIMARY KEY,
             path TEXT NOT NULL DEFAULT '',
             last_page INTEGER NOT NULL DEFAULT 1,
             opened_at INTEGER NOT NULL DEFAULT 0
         );",
    )
    .map_err(|e| format!("init schema: {e}"))
}

/// Read a local file (e.g. a PDF chosen by the user) as raw bytes.
/// The frontend passes the bytes to PDF.js; the file itself is never written.
#[tauri::command]
fn read_file_bytes(path: String) -> Result<Vec<u8>, String> {
    std::fs::read(&path).map_err(|e| format!("read {path}: {e}"))
}

#[tauri::command]
fn kv_get(db: State<'_, Db>, key: String) -> Result<Option<String>, String> {
    let conn = db.0.lock().map_err(|_| "db lock poisoned".to_string())?;
    let mut stmt = conn
        .prepare("SELECT value FROM kv WHERE key = ?1")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query(params![key]).map_err(|e| e.to_string())?;
    match rows.next().map_err(|e| e.to_string())? {
        Some(row) => Ok(Some(row.get(0).map_err(|e| e.to_string())?)),
        None => Ok(None),
    }
}

#[tauri::command]
fn kv_set(db: State<'_, Db>, key: String, value: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|_| "db lock poisoned".to_string())?;
    conn.execute(
        "INSERT INTO kv(key, value) VALUES(?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn list_annotations(db: State<'_, Db>, doc_id: String) -> Result<Vec<Annotation>, String> {
    let conn = db.0.lock().map_err(|_| "db lock poisoned".to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, doc_id, page, color, text, rects_json, created_at
             FROM annotations WHERE doc_id = ?1 ORDER BY page, created_at",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![doc_id], |row| {
            Ok(Annotation {
                id: row.get(0)?,
                doc_id: row.get(1)?,
                page: row.get(2)?,
                color: row.get(3)?,
                text: row.get(4)?,
                rects_json: row.get(5)?,
                created_at: row.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[tauri::command]
fn upsert_annotation(db: State<'_, Db>, annotation: Annotation) -> Result<(), String> {
    let conn = db.0.lock().map_err(|_| "db lock poisoned".to_string())?;
    conn.execute(
        "INSERT INTO annotations(id, doc_id, page, color, text, rects_json, created_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
             page = excluded.page, color = excluded.color,
             text = excluded.text, rects_json = excluded.rects_json",
        params![
            annotation.id,
            annotation.doc_id,
            annotation.page,
            annotation.color,
            annotation.text,
            annotation.rects_json,
            annotation.created_at
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn delete_annotation(db: State<'_, Db>, id: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|_| "db lock poisoned".to_string())?;
    conn.execute("DELETE FROM annotations WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn set_note(db: State<'_, Db>, doc_id: String, page: i64, body: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|_| "db lock poisoned".to_string())?;
    conn.execute(
        "INSERT INTO notes(doc_id, page, body) VALUES(?1, ?2, ?3)
         ON CONFLICT(doc_id, page) DO UPDATE SET body = excluded.body",
        params![doc_id, page, body],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn set_bookmark(
    db: State<'_, Db>,
    doc_id: String,
    page: i64,
    bookmarked: bool,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|_| "db lock poisoned".to_string())?;
    if bookmarked {
        conn.execute(
            "INSERT OR IGNORE INTO bookmarks(doc_id, page) VALUES(?1, ?2)",
            params![doc_id, page],
        )
    } else {
        conn.execute(
            "DELETE FROM bookmarks WHERE doc_id = ?1 AND page = ?2",
            params![doc_id, page],
        )
    }
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn record_history(
    db: State<'_, Db>,
    doc_id: String,
    path: String,
    last_page: i64,
    opened_at: i64,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|_| "db lock poisoned".to_string())?;
    conn.execute(
        "INSERT INTO history(doc_id, path, last_page, opened_at) VALUES(?1, ?2, ?3, ?4)
         ON CONFLICT(doc_id) DO UPDATE SET
             path = excluded.path, last_page = excluded.last_page,
             opened_at = excluded.opened_at",
        params![doc_id, path, last_page, opened_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let path = db_path(app.handle())?;
            let conn = Connection::open(&path).map_err(|e| format!("open db: {e}"))?;
            init_schema(&conn)?;
            app.manage(Db(Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_file_bytes,
            kv_get,
            kv_set,
            list_annotations,
            upsert_annotation,
            delete_annotation,
            set_note,
            set_bookmark,
            record_history
        ])
        .run(tauri::generate_context!())
        .expect("error while running Eye-Comfort PDF Study Reader");
}
