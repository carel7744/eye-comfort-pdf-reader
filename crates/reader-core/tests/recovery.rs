//! Open/migrate/backup/recovery behaviour of the on-disk database.
use reader_core::{db::Store, docs, marks, model::{Highlight, Rect}};
use std::path::PathBuf;

fn tmp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("lumen-test-{}-{}", name, std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn hl(doc: &str) -> Highlight {
    Highlight {
        id: "h1".into(), doc_id: doc.into(), page: 3, color: "#ff0".into(), text: "keep me".into(),
        rects: vec![Rect { x: 0.1, y: 0.1, w: 0.2, h: 0.02 }], note: None, created_at: 1, updated_at: 1,
    }
}

const V1_SQL: &str = include_str!("fixtures/schema_v1.sql");

/// A database exactly as Lumen 1.0.x created it (schema v1, user data inside).
fn make_v1_db(path: &std::path::Path) {
    let conn = rusqlite::Connection::open(path).unwrap();
    conn.execute_batch(V1_SQL).unwrap();
    conn.execute_batch("PRAGMA user_version = 1;").unwrap();
}

#[test]
fn v1_database_migrates_to_current_without_losing_data_and_is_backed_up_first() {
    let dir = tmp("migrate");
    let db = dir.join("reader.db");
    make_v1_db(&db);
    let backups = dir.join("backups");
    let (store, report) = Store::open_or_recover(&db, &backups, 1_700_000_000).unwrap();
    assert_eq!(report.migrated_from, Some(1));
    assert_eq!(store.schema_version().unwrap(), reader_core::db::SCHEMA_VERSION);
    let all = docs::list(&store).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].title, "old.pdf");
    assert_eq!(marks::load(&store, &all[0].id).unwrap().highlights.len(), 1);
    assert_eq!(store.load_settings().unwrap().theme, "sepia");
    // The pre-migration copy exists and is itself a valid v1 database.
    let copies: Vec<_> = std::fs::read_dir(&backups).unwrap().flatten().collect();
    assert_eq!(copies.len(), 1);
    let old = rusqlite::Connection::open(copies[0].path()).unwrap();
    let v: i64 = old.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(v, 1);
}

#[test]
fn migration_is_repeatable_and_current_db_is_not_touched() {
    let dir = tmp("again");
    let db = dir.join("reader.db");
    let backups = dir.join("backups");
    drop(Store::open_or_recover(&db, &backups, 10).unwrap());
    let (store, report) = Store::open_or_recover(&db, &backups, 20).unwrap();
    assert_eq!(report.migrated_from, None);
    assert!(report.quarantined.is_none());
    assert_eq!(store.schema_version().unwrap(), reader_core::db::SCHEMA_VERSION);
}

#[test]
fn newer_schema_is_refused_and_left_untouched() {
    let dir = tmp("newer");
    let db = dir.join("reader.db");
    make_v1_db(&db);
    rusqlite::Connection::open(&db).unwrap().execute_batch("PRAGMA user_version = 99;").unwrap();
    let before = std::fs::read(&db).unwrap();
    let err = Store::open_or_recover(&db, &dir.join("b"), 1).err().expect("must refuse");
    assert!(err.contains("newer"), "{err}");
    assert_eq!(std::fs::read(&db).unwrap(), before);
}

#[test]
fn damaged_database_is_quarantined_and_latest_backup_restored() {
    let dir = tmp("corrupt");
    let db = dir.join("reader.db");
    let backups = dir.join("backups");
    {
        let (store, _) = Store::open_or_recover(&db, &backups, 100).unwrap();
        let d = docs::upsert(&store, "/b/book.pdf", "book.pdf", 10, 1, 1).unwrap();
        marks::save_highlight(&store, &hl(&d.id)).unwrap();
        store.backup(&backups, 200, 7).unwrap();
        store.checkpoint().unwrap();
    }
    // Simulate disk damage: garbage over the database file.
    std::fs::write(&db, b"this is definitely not a sqlite database, it is garbage ".repeat(64)).unwrap();
    let (store, report) = Store::open_or_recover(&db, &backups, 300).unwrap();
    let aside = report.quarantined.clone().expect("damaged file kept aside");
    assert!(aside.exists());
    assert!(report.restored_from.is_some());
    let all = docs::list(&store).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(marks::load(&store, &all[0].id).unwrap().highlights[0].text, "keep me");
}

#[test]
fn damaged_database_without_backup_starts_fresh_but_keeps_the_old_file() {
    let dir = tmp("corrupt-nobackup");
    let db = dir.join("reader.db");
    std::fs::write(&db, vec![0xAB; 4096]).unwrap();
    let (store, report) = Store::open_or_recover(&db, &dir.join("backups"), 5).unwrap();
    assert!(report.restored_from.is_none());
    assert!(report.quarantined.unwrap().exists());
    assert!(docs::list(&store).unwrap().is_empty());
}

#[test]
fn backups_rotate_and_report_age() {
    let dir = tmp("rotate");
    let (store, _) = Store::open_or_recover(&dir.join("reader.db"), &dir.join("backups"), 1).unwrap();
    for t in 1..=10 {
        store.backup(&dir.join("backups"), t * 1000, 3).unwrap();
    }
    let names: Vec<_> = std::fs::read_dir(dir.join("backups")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
    assert_eq!(names.len(), 3, "{names:?}");
    assert_eq!(Store::newest_backup_time(&dir.join("backups")), Some(10_000));
    assert!(store.integrity_check().is_ok());
}

#[test]
fn fold_vectors_match_the_shared_table() {
    let raw = include_str!("fold_vectors.json");
    let rows: Vec<(String, String)> = serde_json::from_str(raw).unwrap();
    for (input, expected) in rows {
        assert_eq!(reader_core::text::fold(&input), expected, "fold({input:?})");
        // idempotent
        assert_eq!(reader_core::text::fold(&expected), expected);
    }
}
