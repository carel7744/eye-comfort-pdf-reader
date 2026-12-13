use reader_core::{
    db::Store,
    docs,
    marks,
    model::{Flashcard, Highlight, Note, Point, Rect, Session, Settings, Stroke},
    search, study,
};

fn store() -> Store {
    Store::in_memory().expect("in-memory store")
}

fn seed_doc(s: &Store) -> String {
    docs::upsert(s, "/books/algorithms.pdf", "algorithms.pdf", 320, 1024, 1_000)
        .unwrap()
        .id
}

fn rect(x: f64) -> Rect {
    Rect { x, y: 0.1, w: 0.2, h: 0.02 }
}

#[test]
fn doc_id_is_stable_and_path_specific() {
    let a = docs::doc_id("/books/a.pdf");
    assert_eq!(a, docs::doc_id("/books/a.pdf"));
    assert_eq!(a, docs::doc_id("/books//a.pdf"));
    assert_eq!(a, docs::doc_id("  /books/a.pdf  "));
    assert_eq!(a, docs::doc_id("/books\\a.pdf"));
    assert_ne!(a, docs::doc_id("/books/b.pdf"));
    assert_eq!(a.len(), 24);
}

#[test]
fn upsert_keeps_progress_and_refreshes_metadata() {
    let s = store();
    let doc = seed_doc(&s);
    docs::touch(&s, &doc, 42, 2_000).unwrap();
    let reopened = docs::upsert(&s, "/books/algorithms.pdf", "algorithms.pdf", 400, 2048, 3_000).unwrap();
    assert_eq!(reopened.id, doc, "same path keeps identity");
    assert_eq!(reopened.num_pages, 400);
    assert_eq!(reopened.size_bytes, 2048);
    assert_eq!(reopened.last_page, 42, "reopening must not reset progress");
    assert_eq!(reopened.last_opened_at, 3_000);
    assert_eq!(docs::list(&s).unwrap().len(), 1, "no duplicate rows");
}

#[test]
fn favorite_and_read_seconds() {
    let s = store();
    let doc = seed_doc(&s);
    docs::set_favorite(&s, &doc, true).unwrap();
    docs::add_read_seconds(&s, &doc, 90).unwrap();
    docs::add_read_seconds(&s, &doc, 0).unwrap();
    let d = docs::get(&s, &doc).unwrap().unwrap();
    assert!(d.favorite);
    assert_eq!(d.read_seconds, 90);
}

#[test]
fn highlights_roundtrip_and_update() {
    let s = store();
    let doc = seed_doc(&s);
    let mut hl = Highlight {
        id: "h1".into(),
        doc_id: doc.clone(),
        page: 7,
        color: "#f4d06f".into(),
        text: "a quick brown fox".into(),
        rects: vec![rect(0.1), rect(0.35)],
        note: None,
        created_at: 10,
        updated_at: 0,
    };
    marks::save_highlight(&s, &hl).unwrap();
    let loaded = marks::load(&s, &doc).unwrap();
    assert_eq!(loaded.highlights.len(), 1);
    assert_eq!(loaded.highlights[0].rects.len(), 2);
    assert!((loaded.highlights[0].rects[1].x - 0.35).abs() < 1e-9);
    assert_eq!(loaded.highlights[0].updated_at, 10, "update stamp defaults to creation");

    hl.color = "#9ad29b".into();
    hl.note = Some("re-read this".into());
    hl.updated_at = 20;
    marks::save_highlight(&s, &hl).unwrap();
    let loaded = marks::load(&s, &doc).unwrap();
    assert_eq!(loaded.highlights.len(), 1);
    assert_eq!(loaded.highlights[0].color, "#9ad29b");
    assert_eq!(loaded.highlights[0].note.as_deref(), Some("re-read this"));

    marks::delete_highlight(&s, "h1").unwrap();
    assert!(marks::load(&s, &doc).unwrap().highlights.is_empty());
}

#[test]
fn strokes_roundtrip_and_clear_page() {
    let s = store();
    let doc = seed_doc(&s);
    let stroke = Stroke {
        id: "s1".into(),
        doc_id: doc.clone(),
        page: 3,
        tool: "pen".into(),
        color: "#d64545".into(),
        width: 0.004,
        opacity: 0.9,
        points: vec![Point { x: 0.1, y: 0.1 }, Point { x: 0.2, y: 0.2 }],
        created_at: 5,
    };
    marks::save_stroke(&s, &stroke).unwrap();
    marks::save_stroke(&s, &Stroke { id: "s2".into(), page: 4, ..stroke.clone() }).unwrap();
    let loaded = marks::load(&s, &doc).unwrap();
    assert_eq!(loaded.strokes.len(), 2);
    assert_eq!(loaded.strokes[0].points.len(), 2);

    marks::clear_page_strokes(&s, &doc, 3).unwrap();
    let loaded = marks::load(&s, &doc).unwrap();
    assert_eq!(loaded.strokes.len(), 1);
    assert_eq!(loaded.strokes[0].page, 4);

    marks::delete_stroke(&s, "s2").unwrap();
    assert!(marks::load(&s, &doc).unwrap().strokes.is_empty());
}

#[test]
fn notes_roundtrip() {
    let s = store();
    let doc = seed_doc(&s);
    let note = Note {
        id: "n1".into(),
        doc_id: doc.clone(),
        page: 12,
        body: "Chapter 4 summary".into(),
        quote: Some("divide and conquer".into()),
        color: Some("#8cc7e8".into()),
        created_at: 1,
        updated_at: 0,
    };
    marks::save_note(&s, &note).unwrap();
    marks::save_note(&s, &Note { body: "edited".into(), updated_at: 9, ..note.clone() }).unwrap();
    let loaded = marks::load(&s, &doc).unwrap();
    assert_eq!(loaded.notes.len(), 1);
    assert_eq!(loaded.notes[0].body, "edited");
    assert_eq!(loaded.notes[0].updated_at, 9);
    marks::delete_note(&s, "n1").unwrap();
    assert!(marks::load(&s, &doc).unwrap().notes.is_empty());
}

#[test]
fn marker_and_bookmark_toggle() {
    let s = store();
    let doc = seed_doc(&s);
    assert!(marks::toggle_marker(&s, &doc, 5, "question", "m1", 1).unwrap());
    assert_eq!(marks::load(&s, &doc).unwrap().markers.len(), 1);
    assert!(!marks::toggle_marker(&s, &doc, 5, "question", "m2", 2).unwrap());
    assert!(marks::load(&s, &doc).unwrap().markers.is_empty());

    assert!(marks::toggle_bookmark(&s, &doc, 8, "Key theorem", "b1", 1).unwrap());
    let loaded = marks::load(&s, &doc).unwrap();
    assert_eq!(loaded.bookmarks[0].label, "Key theorem");
    assert!(!marks::toggle_bookmark(&s, &doc, 8, "", "b2", 2).unwrap());
    assert!(marks::load(&s, &doc).unwrap().bookmarks.is_empty());
}

fn highlight(doc: &str, id: &str) -> Highlight {
    Highlight {
        id: id.into(),
        doc_id: doc.into(),
        page: 1,
        color: "#fff".into(),
        text: "x".into(),
        rects: vec![rect(0.0)],
        note: None,
        created_at: 1,
        updated_at: 1,
    }
}

/// BUG-REMOVE-CASCADE: removing a book from the library used to delete every
/// highlight/note silently. It now only hides the entry.
#[test]
fn removing_from_library_keeps_annotations_and_reopening_restores_the_entry() {
    let s = store();
    let doc = seed_doc(&s);
    marks::save_highlight(&s, &highlight(&doc, "h1")).unwrap();
    docs::touch(&s, &doc, 77, 5).unwrap();
    docs::remove(&s, &doc).unwrap();
    assert!(docs::list(&s).unwrap().is_empty());
    assert_eq!(marks::load(&s, &doc).unwrap().highlights.len(), 1);
    // Opening the same file again brings everything back, including the page.
    let again = docs::upsert(&s, "/books/algorithms.pdf", "algorithms.pdf", 320, 1024, 9).unwrap();
    assert_eq!(again.id, doc);
    assert_eq!(again.last_page, 77);
    assert_eq!(docs::list(&s).unwrap().len(), 1);
    assert_eq!(marks::load(&s, &doc).unwrap().highlights.len(), 1);
}

#[test]
fn purge_is_the_only_way_to_cascade_delete() {
    let s = store();
    let doc = seed_doc(&s);
    marks::save_highlight(&s, &highlight(&doc, "h1")).unwrap();
    docs::purge(&s, &doc).unwrap();
    assert!(docs::get(&s, &doc).unwrap().is_none());
    assert!(marks::load(&s, &doc).unwrap().highlights.is_empty());
}

/// BUG-NUMPAGES0: a failed open registered the file with 0 pages and wiped the
/// stored page count ("Page 5/0" in the library).
#[test]
fn registering_with_zero_pages_keeps_known_page_count() {
    let s = store();
    let doc = seed_doc(&s);
    let again = docs::upsert(&s, "/books/algorithms.pdf", "algorithms.pdf", 0, 0, 50).unwrap();
    assert_eq!(again.id, doc);
    assert_eq!(again.num_pages, 320);
    assert_eq!(again.size_bytes, 1024);
}

#[test]
fn toggles_are_idempotent_pairs_and_report_errors() {
    let s = store();
    // Unknown document → foreign-key error surfaces instead of being swallowed.
    assert!(marks::toggle_marker(&s, "nope", 1, "important", "m1", 1).is_err());
    assert!(marks::toggle_bookmark(&s, "nope", 1, "", "b1", 1).is_err());
    let doc = seed_doc(&s);
    for _ in 0..3 {
        assert!(marks::toggle_marker(&s, &doc, 3, "important", "m", 1).unwrap());
        assert!(!marks::toggle_marker(&s, &doc, 3, "important", "m", 1).unwrap());
    }
    assert!(marks::load(&s, &doc).unwrap().markers.is_empty());
}

#[test]
fn settings_roundtrip_and_tolerant_defaults() {
    let s = store();
    assert_eq!(s.load_settings().unwrap(), Settings::default());
    let mut custom = Settings::default();
    custom.theme = "sepia".into();
    custom.break_interval_min = 25.0;
    custom.lang = "fa".into();
    s.save_settings(&custom).unwrap();
    assert_eq!(s.load_settings().unwrap(), custom);

    // A settings blob written by an older build must still load.
    s.conn()
        .execute(
            "INSERT INTO settings(key, value) VALUES('app', '{\"theme\":\"deep-dark\"}')
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [],
        )
        .unwrap();
    let loaded = s.load_settings().unwrap();
    assert_eq!(loaded.theme, "deep-dark");
    assert_eq!(loaded.focus_minutes, 25);
}

#[test]
fn flashcards_save_grade_and_list() {
    let s = store();
    let doc = seed_doc(&s);
    let card = Flashcard {
        id: "c1".into(),
        doc_id: Some(doc.clone()),
        page: Some(3),
        front: "What is a heap?".into(),
        back: "A complete binary tree with the heap property.".into(),
        source: "algorithms.pdf".into(),
        known: 0,
        unknown: 0,
        last_reviewed: None,
        created_at: 100,
    };
    study::save_flashcard(&s, &card).unwrap();
    study::grade_flashcard(&s, "c1", true, 200).unwrap();
    study::grade_flashcard(&s, "c1", false, 300).unwrap();
    let cards = study::list_flashcards(&s, Some(&doc)).unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0].known, 1);
    assert_eq!(cards[0].unknown, 1);
    assert_eq!(cards[0].last_reviewed, Some(300));
    assert!(study::list_flashcards(&s, Some("other")).unwrap().is_empty());
    assert_eq!(study::list_flashcards(&s, None).unwrap().len(), 1);
    study::delete_flashcard(&s, "c1").unwrap();
    assert!(study::list_flashcards(&s, None).unwrap().is_empty());
}

#[test]
fn day_math() {
    assert_eq!(study::parse_day("1970-01-01"), Some(0));
    assert_eq!(study::parse_day("1970-01-02"), Some(1));
    assert_eq!(study::format_day(0), "1970-01-01");
    assert_eq!(study::shift_day("2026-03-01", -1), "2026-02-28");
    assert_eq!(study::shift_day("2024-03-01", -1), "2024-02-29");
    assert_eq!(study::shift_day("2026-12-31", 1), "2027-01-01");
    assert_eq!(study::parse_day("nonsense"), None);
}

fn session(id: &str, day: &str, seconds: i64, pages: i64) -> Session {
    let started_at = study::parse_day(day).unwrap_or(0) * 86_400_000;
    Session {
        id: id.into(),
        doc_id: "d".into(),
        doc_title: "doc.pdf".into(),
        started_at,
        ended_at: started_at + seconds * 1000,
        seconds,
        pages,
        day: day.into(),
    }
}

#[test]
fn stats_summary_totals_window_and_streak() {
    let s = store();
    study::record_session(&s, &session("a", "2026-12-10", 600, 4)).unwrap();
    study::record_session(&s, &session("b", "2026-12-11", 900, 6)).unwrap();
    study::record_session(&s, &session("c", "2026-12-12", 300, 2)).unwrap();
    study::record_session(&s, &session("d", "2026-12-13", 1200, 9)).unwrap();
    // A session recorded twice must be updated, not duplicated.
    study::record_session(&s, &Session { seconds: 1500, ..session("d", "2026-12-13", 0, 9) }).unwrap();

    let sum = study::summary(&s, "2026-12-13", 7).unwrap();
    assert_eq!(sum.sessions_count, 4);
    assert_eq!(sum.total_seconds, 600 + 900 + 300 + 1500);
    assert_eq!(sum.total_pages, 4 + 6 + 2 + 9);
    assert_eq!(sum.today_seconds, 1500);
    assert_eq!(sum.today_pages, 9);
    assert_eq!(sum.streak_days, 4, "four consecutive days ending today");
    assert_eq!(sum.days.len(), 7, "window is padded with empty days");
    assert_eq!(sum.days.last().unwrap().day, "2026-12-13");
    assert_eq!(sum.days[0].day, "2026-12-07");
    assert_eq!(sum.days[0].seconds, 0);
    assert_eq!(sum.recent_sessions[0].seconds, 1500, "newest first");
    assert!(sum.avg_session_seconds > 0);
}

#[test]
fn streak_counts_yesterday_when_today_is_empty() {
    let s = store();
    study::record_session(&s, &session("a", "2026-12-11", 60, 1)).unwrap();
    study::record_session(&s, &session("b", "2026-12-12", 60, 1)).unwrap();
    let sum = study::summary(&s, "2026-12-13", 7).unwrap();
    assert_eq!(sum.streak_days, 2);
    assert_eq!(sum.today_seconds, 0);
}

#[test]
fn search_finds_highlights_notes_and_cards() {
    let s = store();
    let doc = seed_doc(&s);
    marks::save_highlight(
        &s,
        &Highlight {
            id: "h1".into(),
            doc_id: doc.clone(),
            page: 2,
            color: "#fff".into(),
            text: "Binary search needs sorted input".into(),
            rects: vec![rect(0.0)],
            note: None,
            created_at: 1,
            updated_at: 1,
        },
    )
    .unwrap();
    marks::save_note(
        &s,
        &Note {
            id: "n1".into(),
            doc_id: doc.clone(),
            page: 5,
            body: "Review binary search invariants".into(),
            quote: None,
            color: None,
            created_at: 1,
            updated_at: 1,
        },
    )
    .unwrap();
    study::save_flashcard(
        &s,
        &Flashcard {
            id: "c1".into(),
            doc_id: Some(doc.clone()),
            page: Some(2),
            front: "Binary search complexity".into(),
            back: "O(log n)".into(),
            source: "algorithms.pdf".into(),
            known: 0,
            unknown: 0,
            last_reviewed: None,
            created_at: 1,
        },
    )
    .unwrap();

    let in_doc = marks::search_doc(&s, &doc, "binary").unwrap();
    assert_eq!(in_doc.len(), 2);
    assert_eq!(in_doc[0].page, 2);

    let all = search::search_all(&s, "binary", 50).unwrap();
    assert_eq!(all.len(), 3);
    assert!(all.iter().any(|h| h.kind == "card"));
    assert!(all.iter().all(|h| h.doc_title == "algorithms.pdf" || h.kind == "card"));
    assert!(search::search_all(&s, "   ", 50).unwrap().is_empty());
    // Wildcards in the query are treated literally, not as SQL wildcards.
    assert!(marks::search_doc(&s, &doc, "%").unwrap().is_empty());
}

#[test]
fn search_is_persian_and_arabic_aware() {
    let s = store();
    let doc = seed_doc(&s);
    let mut h = highlight(&doc, "fa1");
    h.text = "كتاب ياد گرفتن ۱۴۰۴ و ١٢٣".into(); // Arabic kaf/yeh, Persian + Arabic-Indic digits
    marks::save_highlight(&s, &h).unwrap();
    let mut h2 = highlight(&doc, "en1");
    h2.page = 2;
    h2.text = "Café Münster".into();
    marks::save_highlight(&s, &h2).unwrap();

    for q in ["کتاب", "كتاب", "یاد", "ياد", "1404", "۱۴۰۴", "123", "کتاب یاد"] {
        assert_eq!(marks::search_doc(&s, &doc, q).unwrap().len(), 1, "query {q:?}");
    }
    assert_eq!(marks::search_doc(&s, &doc, "cafe").unwrap().len(), 1);
    assert_eq!(marks::search_doc(&s, &doc, "MUNSTER").unwrap().len(), 1);
    assert_eq!(search::search_all(&s, "ياد", 10).unwrap().len(), 1);
}

#[test]
fn settings_with_one_bad_field_keep_the_rest_and_keep_the_original() {
    let s = store();
    s.conn()
        .execute(
            "INSERT INTO settings(key, value) VALUES('app', '{\"theme\":\"sepia\",\"brightness\":\"very bright\",\"lang\":\"fa\",\"future\":1}')",
            [],
        )
        .unwrap();
    let loaded = s.load_settings().unwrap();
    assert_eq!(loaded.theme, "sepia");
    assert_eq!(loaded.lang, "fa");
    assert_eq!(loaded.brightness, Settings::default().brightness);
    let kept: String = s
        .conn()
        .query_row("SELECT value FROM settings WHERE key = 'app.unreadable'", [], |r| r.get(0))
        .unwrap();
    assert!(kept.contains("very bright"));
    // Complete garbage → defaults, original still preserved.
    s.conn().execute("UPDATE settings SET value = 'not json {{' WHERE key = 'app'", []).unwrap();
    assert_eq!(s.load_settings().unwrap(), Settings::default());
}
