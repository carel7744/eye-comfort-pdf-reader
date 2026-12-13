//! Cross-document search over highlights, notes and flashcards.

use crate::db::Store;
use crate::model::StudyHit;
use rusqlite::{params, Result};

pub fn search_all(store: &Store, query: &str, limit: i64) -> Result<Vec<StudyHit>> {
    let needle = query.trim();
    if needle.is_empty() {
        return Ok(Vec::new());
    }
    if crate::text::fold(needle).is_empty() {
        return Ok(Vec::new());
    }
    let like = crate::text::like_pattern(needle);
    let limit = limit.clamp(1, 500);
    let mut hits: Vec<StudyHit> = Vec::new();

    let mut stmt = store.conn().prepare(
        "SELECT 'highlight', h.doc_id, d.title, h.page, h.text
         FROM highlights h JOIN documents d ON d.id = h.doc_id
         WHERE d.hidden = 0 AND (fold(h.text) LIKE ?1 ESCAPE '\\' OR fold(COALESCE(h.note, '')) LIKE ?1 ESCAPE '\\')
         ORDER BY d.last_opened_at DESC, h.page LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![like, limit], |r| {
        Ok(StudyHit {
            kind: r.get(0)?,
            doc_id: r.get(1)?,
            doc_title: r.get(2)?,
            page: r.get(3)?,
            snippet: r.get(4)?,
        })
    })?;
    for row in rows {
        hits.push(row?);
    }

    let mut stmt = store.conn().prepare(
        "SELECT 'note', n.doc_id, d.title, n.page, n.body
         FROM notes n JOIN documents d ON d.id = n.doc_id
         WHERE d.hidden = 0 AND fold(n.body) LIKE ?1 ESCAPE '\\' ORDER BY d.last_opened_at DESC, n.page LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![like, limit], |r| {
        Ok(StudyHit {
            kind: r.get(0)?,
            doc_id: r.get(1)?,
            doc_title: r.get(2)?,
            page: r.get(3)?,
            snippet: r.get(4)?,
        })
    })?;
    for row in rows {
        hits.push(row?);
    }

    let mut stmt = store.conn().prepare(
        "SELECT 'card', COALESCE(f.doc_id, ''), COALESCE(NULLIF(f.source, ''), 'Flashcards'),
                COALESCE(f.page, 0), f.front
         FROM flashcards f
         WHERE fold(f.front) LIKE ?1 ESCAPE '\\' OR fold(f.back) LIKE ?1 ESCAPE '\\'
         ORDER BY f.created_at DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![like, limit], |r| {
        Ok(StudyHit {
            kind: r.get(0)?,
            doc_id: r.get(1)?,
            doc_title: r.get(2)?,
            page: r.get(3)?,
            snippet: r.get(4)?,
        })
    })?;
    for row in rows {
        hits.push(row?);
    }

    hits.truncate(limit as usize);
    Ok(hits)
}
