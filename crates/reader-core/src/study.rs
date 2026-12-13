//! Flashcards, study sessions and reading statistics.

use crate::db::Store;
use crate::model::{DayStat, Flashcard, Session, StatsSummary};
use rusqlite::{params, Result};

/* ---------------- calendar helpers (no external date crate) ---------------- */

/// Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Parse a `YYYY-MM-DD` day string into days since the epoch.
pub fn parse_day(day: &str) -> Option<i64> {
    let mut parts = day.split('-');
    let y: i64 = parts.next()?.parse().ok()?;
    let m: i64 = parts.next()?.parse().ok()?;
    let d: i64 = parts.next()?.parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some(days_from_civil(y, m, d))
}

/// Format days since the epoch as `YYYY-MM-DD`.
pub fn format_day(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Shift a `YYYY-MM-DD` day string by `delta` days.
pub fn shift_day(day: &str, delta: i64) -> String {
    match parse_day(day) {
        Some(days) => format_day(days + delta),
        None => day.to_string(),
    }
}

/* ---------------- flashcards ---------------- */

pub fn list_flashcards(store: &Store, doc_id: Option<&str>) -> Result<Vec<Flashcard>> {
    let sql = "SELECT id, doc_id, page, front, back, source, known, unknown, last_reviewed, created_at
               FROM flashcards";
    let map = |row: &rusqlite::Row<'_>| -> rusqlite::Result<Flashcard> {
        Ok(Flashcard {
            id: row.get(0)?,
            doc_id: row.get(1)?,
            page: row.get(2)?,
            front: row.get(3)?,
            back: row.get(4)?,
            source: row.get(5)?,
            known: row.get(6)?,
            unknown: row.get(7)?,
            last_reviewed: row.get(8)?,
            created_at: row.get(9)?,
        })
    };
    match doc_id {
        Some(id) => {
            let mut stmt = store
                .conn()
                .prepare(&format!("{sql} WHERE doc_id = ?1 ORDER BY created_at"))?;
            let rows = stmt.query_map(params![id], map)?;
            rows.collect()
        }
        None => {
            let mut stmt = store.conn().prepare(&format!("{sql} ORDER BY created_at"))?;
            let rows = stmt.query_map([], map)?;
            rows.collect()
        }
    }
}

pub fn save_flashcard(store: &Store, card: &Flashcard) -> Result<()> {
    store.conn().execute(
        "INSERT INTO flashcards(id, doc_id, page, front, back, source, known, unknown,
                                last_reviewed, created_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(id) DO UPDATE SET
             front = excluded.front, back = excluded.back, source = excluded.source,
             known = excluded.known, unknown = excluded.unknown,
             last_reviewed = excluded.last_reviewed",
        params![
            card.id,
            card.doc_id,
            card.page,
            card.front,
            card.back,
            card.source,
            card.known,
            card.unknown,
            card.last_reviewed,
            card.created_at
        ],
    )?;
    Ok(())
}

pub fn delete_flashcard(store: &Store, id: &str) -> Result<()> {
    store
        .conn()
        .execute("DELETE FROM flashcards WHERE id = ?1", params![id])?;
    Ok(())
}

/// Grade a card: `known = true` marks it remembered, otherwise "not yet".
pub fn grade_flashcard(store: &Store, id: &str, known: bool, now: i64) -> Result<()> {
    let column = if known { "known" } else { "unknown" };
    store.conn().execute(
        &format!("UPDATE flashcards SET {column} = {column} + 1, last_reviewed = ?2 WHERE id = ?1"),
        params![id, now],
    )?;
    Ok(())
}

/* ---------------- sessions and statistics ---------------- */

pub fn record_session(store: &Store, session: &Session) -> Result<()> {
    store.conn().execute(
        "INSERT INTO sessions(id, doc_id, doc_title, started_at, ended_at, seconds, pages, day)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
             ended_at = excluded.ended_at, seconds = excluded.seconds, pages = excluded.pages",
        params![
            session.id,
            session.doc_id,
            session.doc_title,
            session.started_at,
            session.ended_at,
            session.seconds,
            session.pages,
            session.day
        ],
    )?;
    Ok(())
}

pub fn summary(store: &Store, today: &str, window_days: i64) -> Result<StatsSummary> {
    let window = window_days.clamp(1, 366);
    let start = shift_day(today, -(window - 1));

    let (total_seconds, total_pages, sessions_count): (i64, i64, i64) = store.conn().query_row(
        "SELECT COALESCE(SUM(seconds), 0), COALESCE(SUM(pages), 0), COUNT(*) FROM sessions",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;

    let (today_seconds, today_pages): (i64, i64) = store.conn().query_row(
        "SELECT COALESCE(SUM(seconds), 0), COALESCE(SUM(pages), 0) FROM sessions WHERE day = ?1",
        params![today],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;

    let mut days: Vec<DayStat> = Vec::new();
    {
        let mut stmt = store.conn().prepare(
            "SELECT day, SUM(seconds), SUM(pages) FROM sessions
             WHERE day >= ?1 GROUP BY day ORDER BY day",
        )?;
        let rows = stmt.query_map(params![start], |r| {
            Ok(DayStat {
                day: r.get(0)?,
                seconds: r.get(1)?,
                pages: r.get(2)?,
            })
        })?;
        for row in rows {
            days.push(row?);
        }
    }
    // Fill empty days so the frontend can draw a continuous chart.
    let mut filled: Vec<DayStat> = Vec::new();
    for offset in (0..window).rev() {
        let day = shift_day(today, -offset);
        let found = days.iter().find(|d| d.day == day);
        filled.push(DayStat {
            day: day.clone(),
            seconds: found.map(|d| d.seconds).unwrap_or(0),
            pages: found.map(|d| d.pages).unwrap_or(0),
        });
    }

    // Streak: consecutive days with reading, ending today or yesterday.
    let mut all_days: Vec<String> = Vec::new();
    {
        let mut stmt = store
            .conn()
            .prepare("SELECT DISTINCT day FROM sessions WHERE seconds > 0 ORDER BY day DESC")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for row in rows {
            all_days.push(row?);
        }
    }
    let mut streak = 0;
    if let (Some(first), Some(today_num)) = (all_days.first(), parse_day(today)) {
        let first_num = parse_day(first).unwrap_or(today_num);
        let mut cursor = if first_num == today_num { today_num } else { today_num - 1 };
        for day in &all_days {
            match parse_day(day) {
                Some(n) if n == cursor => {
                    streak += 1;
                    cursor -= 1;
                }
                Some(n) if n > cursor => continue,
                _ => break,
            }
        }
    }

    let mut recent_sessions: Vec<Session> = Vec::new();
    {
        let mut stmt = store.conn().prepare(
            "SELECT id, doc_id, doc_title, started_at, ended_at, seconds, pages, day
             FROM sessions ORDER BY started_at DESC LIMIT 12",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(Session {
                id: r.get(0)?,
                doc_id: r.get(1)?,
                doc_title: r.get(2)?,
                started_at: r.get(3)?,
                ended_at: r.get(4)?,
                seconds: r.get(5)?,
                pages: r.get(6)?,
                day: r.get(7)?,
            })
        })?;
        for row in rows {
            recent_sessions.push(row?);
        }
    }

    Ok(StatsSummary {
        today_seconds,
        today_pages,
        total_seconds,
        total_pages,
        streak_days: streak,
        avg_session_seconds: if sessions_count > 0 { total_seconds / sessions_count } else { 0 },
        sessions_count,
        days: filled,
        recent_sessions,
    })
}
