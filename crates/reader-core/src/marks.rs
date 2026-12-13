//! Highlights, ink strokes, notes, page markers and bookmarks.

use crate::db::Store;
use crate::model::{Bookmark, DocHit, DocMarks, Highlight, Marker, Note, Point, Rect, Stroke};
use rusqlite::{params, OptionalExtension, Result};

pub fn load(store: &Store, doc_id: &str) -> Result<DocMarks> {
    Ok(DocMarks {
        highlights: highlights(store, doc_id)?,
        strokes: strokes(store, doc_id)?,
        notes: notes(store, doc_id)?,
        markers: markers(store, doc_id)?,
        bookmarks: bookmarks(store, doc_id)?,
    })
}

fn highlights(store: &Store, doc_id: &str) -> Result<Vec<Highlight>> {
    let mut stmt = store.conn().prepare(
        "SELECT id, doc_id, page, color, text, rects, note, created_at, updated_at
         FROM highlights WHERE doc_id = ?1 ORDER BY page, created_at",
    )?;
    let rows = stmt.query_map(params![doc_id], |row| {
        let rects_json: String = row.get(5)?;
        Ok(Highlight {
            id: row.get(0)?,
            doc_id: row.get(1)?,
            page: row.get(2)?,
            color: row.get(3)?,
            text: row.get(4)?,
            rects: serde_json::from_str::<Vec<Rect>>(&rects_json).unwrap_or_default(),
            note: row.get(6)?,
            created_at: row.get(7)?,
            updated_at: row.get(8)?,
        })
    })?;
    rows.collect()
}

fn strokes(store: &Store, doc_id: &str) -> Result<Vec<Stroke>> {
    let mut stmt = store.conn().prepare(
        "SELECT id, doc_id, page, tool, color, width, opacity, points, created_at
         FROM strokes WHERE doc_id = ?1 ORDER BY page, created_at",
    )?;
    let rows = stmt.query_map(params![doc_id], |row| {
        let points_json: String = row.get(7)?;
        Ok(Stroke {
            id: row.get(0)?,
            doc_id: row.get(1)?,
            page: row.get(2)?,
            tool: row.get(3)?,
            color: row.get(4)?,
            width: row.get(5)?,
            opacity: row.get(6)?,
            points: serde_json::from_str::<Vec<Point>>(&points_json).unwrap_or_default(),
            created_at: row.get(8)?,
        })
    })?;
    rows.collect()
}

fn notes(store: &Store, doc_id: &str) -> Result<Vec<Note>> {
    let mut stmt = store.conn().prepare(
        "SELECT id, doc_id, page, body, quote, color, created_at, updated_at
         FROM notes WHERE doc_id = ?1 ORDER BY page, created_at",
    )?;
    let rows = stmt.query_map(params![doc_id], |row| {
        Ok(Note {
            id: row.get(0)?,
            doc_id: row.get(1)?,
            page: row.get(2)?,
            body: row.get(3)?,
            quote: row.get(4)?,
            color: row.get(5)?,
            created_at: row.get(6)?,
            updated_at: row.get(7)?,
        })
    })?;
    rows.collect()
}

fn markers(store: &Store, doc_id: &str) -> Result<Vec<Marker>> {
    let mut stmt = store.conn().prepare(
        "SELECT id, doc_id, page, kind, created_at FROM markers WHERE doc_id = ?1
         ORDER BY page, kind",
    )?;
    let rows = stmt.query_map(params![doc_id], |row| {
        Ok(Marker {
            id: row.get(0)?,
            doc_id: row.get(1)?,
            page: row.get(2)?,
            kind: row.get(3)?,
            created_at: row.get(4)?,
        })
    })?;
    rows.collect()
}

fn bookmarks(store: &Store, doc_id: &str) -> Result<Vec<Bookmark>> {
    let mut stmt = store.conn().prepare(
        "SELECT id, doc_id, page, label, created_at FROM bookmarks WHERE doc_id = ?1
         ORDER BY page",
    )?;
    let rows = stmt.query_map(params![doc_id], |row| {
        Ok(Bookmark {
            id: row.get(0)?,
            doc_id: row.get(1)?,
            page: row.get(2)?,
            label: row.get(3)?,
            created_at: row.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn save_highlight(store: &Store, h: &Highlight) -> Result<()> {
    let rects = serde_json::to_string(&h.rects).unwrap_or_else(|_| "[]".into());
    store.conn().execute(
        "INSERT INTO highlights(id, doc_id, page, color, text, rects, note, created_at, updated_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
             page = excluded.page, color = excluded.color, text = excluded.text,
             rects = excluded.rects, note = excluded.note, updated_at = excluded.updated_at",
        params![
            h.id, h.doc_id, h.page, h.color, h.text, rects, h.note, h.created_at,
            if h.updated_at == 0 { h.created_at } else { h.updated_at }
        ],
    )?;
    Ok(())
}

pub fn delete_highlight(store: &Store, id: &str) -> Result<()> {
    store
        .conn()
        .execute("DELETE FROM highlights WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn save_stroke(store: &Store, s: &Stroke) -> Result<()> {
    let points = serde_json::to_string(&s.points).unwrap_or_else(|_| "[]".into());
    store.conn().execute(
        "INSERT INTO strokes(id, doc_id, page, tool, color, width, opacity, points, created_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
             page = excluded.page, tool = excluded.tool, color = excluded.color,
             width = excluded.width, opacity = excluded.opacity, points = excluded.points",
        params![s.id, s.doc_id, s.page, s.tool, s.color, s.width, s.opacity, points, s.created_at],
    )?;
    Ok(())
}

pub fn delete_stroke(store: &Store, id: &str) -> Result<()> {
    store.conn().execute("DELETE FROM strokes WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn clear_page_strokes(store: &Store, doc_id: &str, page: i64) -> Result<()> {
    store.conn().execute(
        "DELETE FROM strokes WHERE doc_id = ?1 AND page = ?2",
        params![doc_id, page],
    )?;
    Ok(())
}

pub fn save_note(store: &Store, n: &Note) -> Result<()> {
    store.conn().execute(
        "INSERT INTO notes(id, doc_id, page, body, quote, color, created_at, updated_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
             page = excluded.page, body = excluded.body, quote = excluded.quote,
             color = excluded.color, updated_at = excluded.updated_at",
        params![
            n.id, n.doc_id, n.page, n.body, n.quote, n.color, n.created_at,
            if n.updated_at == 0 { n.created_at } else { n.updated_at }
        ],
    )?;
    Ok(())
}

pub fn delete_note(store: &Store, id: &str) -> Result<()> {
    store.conn().execute("DELETE FROM notes WHERE id = ?1", params![id])?;
    Ok(())
}

/// Toggle a page marker; returns `true` when the marker now exists.
pub fn toggle_marker(
    store: &Store,
    doc_id: &str,
    page: i64,
    kind: &str,
    id: &str,
    now: i64,
) -> Result<bool> {
    let tx = store.conn().unchecked_transaction()?;
    let existing: Option<String> = tx
        .query_row(
            "SELECT id FROM markers WHERE doc_id = ?1 AND page = ?2 AND kind = ?3",
            params![doc_id, page, kind],
            |r| r.get(0),
        )
        .optional()?;
    let now_exists = match existing {
        Some(existing_id) => {
            tx.execute("DELETE FROM markers WHERE id = ?1", params![existing_id])?;
            false
        }
        None => {
            tx.execute(
                "INSERT INTO markers(id, doc_id, page, kind, created_at) VALUES(?1, ?2, ?3, ?4, ?5)",
                params![id, doc_id, page, kind, now],
            )?;
            true
        }
    };
    tx.commit()?;
    Ok(now_exists)
}

/// Toggle a page bookmark; returns `true` when the bookmark now exists.
pub fn toggle_bookmark(
    store: &Store,
    doc_id: &str,
    page: i64,
    label: &str,
    id: &str,
    now: i64,
) -> Result<bool> {
    let tx = store.conn().unchecked_transaction()?;
    let existing: Option<String> = tx
        .query_row(
            "SELECT id FROM bookmarks WHERE doc_id = ?1 AND page = ?2",
            params![doc_id, page],
            |r| r.get(0),
        )
        .optional()?;
    let now_exists = match existing {
        Some(existing_id) => {
            tx.execute("DELETE FROM bookmarks WHERE id = ?1", params![existing_id])?;
            false
        }
        None => {
            tx.execute(
                "INSERT INTO bookmarks(id, doc_id, page, label, created_at)
                 VALUES(?1, ?2, ?3, ?4, ?5)",
                params![id, doc_id, page, label, now],
            )?;
            true
        }
    };
    tx.commit()?;
    Ok(now_exists)
}

/// Full-text search inside one document's highlights, notes and markers.
pub fn search_doc(store: &Store, doc_id: &str, query: &str) -> Result<Vec<DocHit>> {
    let like = crate::text::like_pattern(query);
    let mut hits: Vec<DocHit> = Vec::new();
    if crate::text::fold(query).is_empty() {
        return Ok(hits);
    }

    let mut stmt = store.conn().prepare(
        "SELECT page, color, text, COALESCE(note, '') FROM highlights
         WHERE doc_id = ?1 AND (fold(text) LIKE ?2 ESCAPE '\\' OR fold(COALESCE(note,'')) LIKE ?2 ESCAPE '\\')
         ORDER BY page LIMIT 200",
    )?;
    let rows = stmt.query_map(params![doc_id, like], |row| {
        let text: String = row.get(2)?;
        let note: String = row.get(3)?;
        Ok(DocHit {
            kind: if text.trim().is_empty() { "note".into() } else { "highlight".into() },
            page: row.get(0)?,
            color: Some(row.get(1)?),
            snippet: if note.trim().is_empty() { text } else { format!("{text} — {note}") },
        })
    })?;
    for row in rows {
        hits.push(row?);
    }

    let mut stmt = store.conn().prepare(
        "SELECT page, body, COALESCE(quote, '') FROM notes
         WHERE doc_id = ?1 AND (fold(body) LIKE ?2 ESCAPE '\\' OR fold(COALESCE(quote,'')) LIKE ?2 ESCAPE '\\')
         ORDER BY page LIMIT 200",
    )?;
    let rows = stmt.query_map(params![doc_id, like], |row| {
        Ok(DocHit {
            kind: "note".into(),
            page: row.get(0)?,
            color: None,
            snippet: row.get(1)?,
        })
    })?;
    for row in rows {
        hits.push(row?);
    }

    hits.sort_by_key(|h| h.page);
    Ok(hits)
}
