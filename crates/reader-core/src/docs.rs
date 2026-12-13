//! Document library: identity, progress and read-time accounting.

use crate::db::Store;
use crate::model::Document;
use rusqlite::{params, Result};
use sha2::{Digest, Sha256};

/// Stable document identity derived from the normalized file path, so a
/// document keeps its highlights, notes and progress when it is reopened.
pub fn doc_id(path: &str) -> String {
    let mut normalized = path.trim().replace('\\', "/");
    while normalized.contains("//") {
        normalized = normalized.replace("//", "/");
    }
    if cfg!(windows) {
        normalized = normalized.to_lowercase();
    }
    let digest = Sha256::digest(normalized.as_bytes());
    digest.iter().take(12).map(|b| format!("{b:02x}")).collect()
}

pub fn upsert(
    store: &Store,
    path: &str,
    title: &str,
    num_pages: i64,
    size_bytes: i64,
    now: i64,
) -> Result<Document> {
    let id = doc_id(path);
    store.conn().execute(
        "INSERT INTO documents(id, path, title, num_pages, size_bytes, added_at, last_opened_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?6)
         ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             -- a failed/early open reports 0 pages: keep what we already know
             num_pages = CASE WHEN excluded.num_pages > 0 THEN excluded.num_pages ELSE documents.num_pages END,
             size_bytes = CASE WHEN excluded.size_bytes > 0 THEN excluded.size_bytes ELSE documents.size_bytes END,
             last_opened_at = excluded.last_opened_at,
             hidden = 0",
        params![id, path, title, num_pages, size_bytes, now],
    )?;
    Ok(get(store, &id)?.expect("document row just written"))
}

pub fn get(store: &Store, id: &str) -> Result<Option<Document>> {
    let mut stmt = store.conn().prepare(
        "SELECT id, path, title, num_pages, size_bytes, added_at, last_opened_at,
                last_page, read_seconds, favorite
         FROM documents WHERE id = ?1",
    )?;
    let mut rows = stmt.query(params![id])?;
    match rows.next()? {
        Some(row) => Ok(Some(Document {
            id: row.get(0)?,
            path: row.get(1)?,
            title: row.get(2)?,
            num_pages: row.get(3)?,
            size_bytes: row.get(4)?,
            added_at: row.get(5)?,
            last_opened_at: row.get(6)?,
            last_page: row.get(7)?,
            read_seconds: row.get(8)?,
            favorite: row.get::<_, i64>(9)? != 0,
        })),
        None => Ok(None),
    }
}

pub fn list(store: &Store) -> Result<Vec<Document>> {
    let mut stmt = store.conn().prepare(
        "SELECT id, path, title, num_pages, size_bytes, added_at, last_opened_at,
                last_page, read_seconds, favorite
         FROM documents WHERE hidden = 0 ORDER BY favorite DESC, last_opened_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Document {
            id: row.get(0)?,
            path: row.get(1)?,
            title: row.get(2)?,
            num_pages: row.get(3)?,
            size_bytes: row.get(4)?,
            added_at: row.get(5)?,
            last_opened_at: row.get(6)?,
            last_page: row.get(7)?,
            read_seconds: row.get(8)?,
            favorite: row.get::<_, i64>(9)? != 0,
        })
    })?;
    rows.collect()
}

pub fn touch(store: &Store, id: &str, page: i64, now: i64) -> Result<()> {
    store.conn().execute(
        "UPDATE documents SET last_page = ?2, last_opened_at = ?3 WHERE id = ?1",
        params![id, page, now],
    )?;
    Ok(())
}

pub fn set_favorite(store: &Store, id: &str, favorite: bool) -> Result<()> {
    store.conn().execute(
        "UPDATE documents SET favorite = ?2 WHERE id = ?1",
        params![id, favorite as i64],
    )?;
    Ok(())
}

pub fn add_read_seconds(store: &Store, id: &str, seconds: i64) -> Result<()> {
    if seconds <= 0 {
        return Ok(());
    }
    store.conn().execute(
        "UPDATE documents SET read_seconds = read_seconds + ?2 WHERE id = ?1",
        params![id, seconds],
    )?;
    Ok(())
}

/// "Remove from library": hides the entry but keeps every highlight, note,
/// bookmark and the reading position, so opening the file again brings them back.
pub fn remove(store: &Store, id: &str) -> Result<()> {
    store.conn().execute("UPDATE documents SET hidden = 1, favorite = 0 WHERE id = ?1", params![id])?;
    Ok(())
}

/// Permanently delete a document and (by cascade) all of its annotations.
/// Not reachable from the UI by accident: callers must ask for it explicitly.
pub fn purge(store: &Store, id: &str) -> Result<()> {
    store.conn().execute("DELETE FROM documents WHERE id = ?1", params![id])?;
    Ok(())
}
