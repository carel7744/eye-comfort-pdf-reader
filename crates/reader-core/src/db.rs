//! SQLite connection, schema migrations, settings persistence, integrity
//! checks, rolling backups and corruption recovery.
//!
//! Data-safety rules this module enforces:
//!  * a database is never deleted or overwritten — a damaged file is renamed
//!    aside and the newest valid backup is restored;
//!  * migrations run inside one transaction and are preceded by a backup;
//!  * a database written by a *newer* schema is refused, not "downgraded";
//!  * unreadable settings are kept verbatim under `app.unreadable` and only the
//!    broken fields fall back to defaults.

use crate::model::Settings;
use crate::text;
use rusqlite::functions::FunctionFlags;
use rusqlite::{Connection, OptionalExtension, Result};
use std::path::{Path, PathBuf};

pub const SCHEMA_VERSION: i64 = 2;

pub struct Store {
    conn: Connection,
}

/// What happened while opening the database (shown to the user when notable).
#[derive(Debug, Default, Clone)]
pub struct OpenReport {
    /// The damaged database was moved here.
    pub quarantined: Option<PathBuf>,
    /// A backup was restored from this file.
    pub restored_from: Option<PathBuf>,
    /// Schema version before migration, when a migration ran.
    pub migrated_from: Option<i64>,
    pub notes: Vec<String>,
}

impl Store {
    /// Open (or create) the database at `path`, run migrations.
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let store = Store { conn: Connection::open(path)? };
        store.configure()?;
        store.migrate()?;
        Ok(store)
    }

    /// In-memory store, used by the unit tests.
    pub fn in_memory() -> Result<Self> {
        let store = Store { conn: Connection::open_in_memory()? };
        store.configure()?;
        store.migrate()?;
        Ok(store)
    }

    /// Production entry point: open `path`, but never lose data doing so.
    ///
    /// * healthy file → open (backing it up first if a migration is pending),
    /// * damaged file → quarantine it, restore the newest valid backup, else
    ///   start empty (the damaged file stays on disk for manual recovery),
    /// * newer schema → refuse with a clear message.
    pub fn open_or_recover(path: &Path, backups: &Path, now: i64) -> std::result::Result<(Self, OpenReport), String> {
        let mut report = OpenReport::default();
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("cannot create data folder: {e}"))?;
        }
        if path.exists() {
            match probe(path) {
                Probe::Healthy { version } => {
                    if version > SCHEMA_VERSION {
                        return Err(format!(
                            "This library was created by a newer Lumen (database version {version}, this build understands {SCHEMA_VERSION}). Update Lumen; your data was not touched."
                        ));
                    }
                    if version < SCHEMA_VERSION && version > 0 {
                        report.migrated_from = Some(version);
                        if let Ok(old) = Connection::open(path) {
                            let tag = format!("pre-migration-v{version}-{now}");
                            if let Err(e) = backup_connection(&old, backups, &tag) {
                                report.notes.push(format!("pre-migration backup failed: {e}"));
                            }
                        }
                    }
                }
                Probe::Damaged(reason) => {
                    let aside = quarantine(path, now).map_err(|e| format!("database is damaged ({reason}) and could not be moved aside: {e}"))?;
                    report.notes.push(format!("database damaged: {reason}"));
                    report.quarantined = Some(aside);
                    if let Some(good) = newest_valid_backup(backups) {
                        std::fs::copy(&good, path).map_err(|e| format!("cannot restore backup: {e}"))?;
                        report.restored_from = Some(good);
                    }
                }
            }
        }
        let store = Store::open(path).map_err(|e| format!("cannot open database: {e}"))?;
        Ok((store, report))
    }

    pub fn conn(&self) -> &Connection {
        &self.conn
    }

    fn configure(&self) -> Result<()> {
        // WAL keeps writes cheap while a big PDF is being read; the pragmas
        // are best-effort (an in-memory database ignores journal_mode).
        let _ = self.conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             PRAGMA foreign_keys=ON;
             PRAGMA busy_timeout=4000;",
        );
        // fold(): same normalisation as the frontend search (see text.rs).
        self.conn.create_scalar_function(
            "fold",
            1,
            FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
            |ctx| {
                let value: Option<String> = ctx.get(0)?;
                Ok(value.map(|v| text::fold(&v)).unwrap_or_default())
            },
        )?;
        Ok(())
    }

    pub fn schema_version(&self) -> Result<i64> {
        self.conn.query_row("PRAGMA user_version", [], |r| r.get(0))
    }

    fn migrate(&self) -> Result<()> {
        let version = self.schema_version()?;
        if version >= SCHEMA_VERSION {
            return Ok(());
        }
        // One transaction for the whole upgrade: either every step lands or none.
        self.conn.execute_batch("BEGIN IMMEDIATE")?;
        let result = (|| -> Result<()> {
            if version < 1 {
                self.conn.execute_batch(SCHEMA_V1)?;
            }
            if version < 2 {
                // Library removal hides a document instead of cascading a delete
                // over every highlight, note and bookmark.
                self.conn
                    .execute_batch("ALTER TABLE documents ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;")?;
            }
            self.conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            Ok(())
        })();
        match result {
            Ok(()) => self.conn.execute_batch("COMMIT"),
            Err(e) => {
                let _ = self.conn.execute_batch("ROLLBACK");
                Err(e)
            }
        }
    }

    /// `quick_check` result; `Ok(())` when the file is structurally sound.
    pub fn integrity_check(&self) -> std::result::Result<(), String> {
        let rows: Vec<String> = self
            .conn
            .prepare("PRAGMA quick_check")
            .and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0))?.collect())
            .map_err(|e| e.to_string())?;
        if rows.len() == 1 && rows[0] == "ok" {
            Ok(())
        } else {
            Err(rows.join("; "))
        }
    }

    /// Fold the WAL into the main file (call before the app exits).
    pub fn checkpoint(&self) -> Result<()> {
        self.conn
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .optional()
            .map(|_| ())
    }

    /// Write a consistent copy named `reader-<now>.db` into `dir` and keep
    /// only the newest `keep` automatic copies. Returns the new file.
    pub fn backup(&self, dir: &Path, now: i64, keep: usize) -> std::result::Result<PathBuf, String> {
        let file = backup_connection(&self.conn, dir, &format!("{now}")).map_err(|e| e.to_string())?;
        prune_backups(dir, keep);
        Ok(file)
    }

    /// Seconds-since-epoch of the newest automatic backup, if any.
    pub fn newest_backup_time(dir: &Path) -> Option<i64> {
        list_backups(dir).first().map(|(t, _)| *t)
    }

    /* ---------------- settings ---------------- */

    pub fn load_settings(&self) -> Result<Settings> {
        let raw: Option<String> = self
            .conn
            .query_row("SELECT value FROM settings WHERE key = 'app'", [], |r| r.get(0))
            .optional()?;
        let Some(json) = raw else { return Ok(Settings::default()) };
        if let Ok(settings) = serde_json::from_str::<Settings>(&json) {
            return Ok(settings);
        }
        // Something in the stored blob no longer fits (older/newer build, manual
        // edit, partial write). Keep the original, salvage every valid field.
        let _ = self.conn.execute(
            "INSERT INTO settings(key, value) VALUES('app.unreadable', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [&json],
        );
        Ok(salvage_settings(&json))
    }

    pub fn save_settings(&self, settings: &Settings) -> Result<()> {
        let json = serde_json::to_string(settings).unwrap_or_else(|_| "{}".into());
        self.conn.execute(
            "INSERT INTO settings(key, value) VALUES('app', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [json],
        )?;
        Ok(())
    }
}

fn salvage_settings(json: &str) -> Settings {
    let Ok(serde_json::Value::Object(stored)) = serde_json::from_str::<serde_json::Value>(json) else {
        return Settings::default();
    };
    let mut merged = match serde_json::to_value(Settings::default()) {
        Ok(serde_json::Value::Object(map)) => map,
        _ => return Settings::default(),
    };
    // A blob without a version stamp predates versioning: keep it recognisable
    // as version 0 so the frontend migration still runs on salvaged settings.
    if !stored.contains_key("settingsVersion") {
        merged.insert("settingsVersion".into(), serde_json::json!(0));
    }
    for (key, value) in stored {
        if !merged.contains_key(&key) {
            continue;
        }
        let previous = merged.insert(key.clone(), value);
        if serde_json::from_value::<Settings>(serde_json::Value::Object(merged.clone())).is_err() {
            if let Some(prev) = previous {
                merged.insert(key, prev);
            }
        }
    }
    serde_json::from_value(serde_json::Value::Object(merged)).unwrap_or_default()
}

/* ---------------- recovery helpers ---------------- */

enum Probe {
    Healthy { version: i64 },
    Damaged(String),
}

fn probe(path: &Path) -> Probe {
    let conn = match Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(c) => c,
        Err(e) => return Probe::Damaged(e.to_string()),
    };
    let check: std::result::Result<String, _> = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0));
    match check {
        Ok(ref s) if s == "ok" => {}
        Ok(s) => return Probe::Damaged(s),
        Err(e) => return Probe::Damaged(e.to_string()),
    }
    match conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)) {
        Ok(version) => Probe::Healthy { version },
        Err(e) => Probe::Damaged(e.to_string()),
    }
}

fn quarantine(path: &Path, now: i64) -> std::io::Result<PathBuf> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "reader.db".into());
    let aside = path.with_file_name(format!("{name}.corrupt-{now}"));
    std::fs::rename(path, &aside)?;
    for suffix in ["-wal", "-shm"] {
        let side = PathBuf::from(format!("{}{suffix}", path.to_string_lossy()));
        if side.exists() {
            let _ = std::fs::rename(&side, PathBuf::from(format!("{}{suffix}", aside.to_string_lossy())));
        }
    }
    Ok(aside)
}

fn backup_connection(conn: &Connection, dir: &Path, tag: &str) -> Result<PathBuf> {
    let _ = std::fs::create_dir_all(dir);
    let file = dir.join(format!("reader-{tag}.db"));
    if file.exists() {
        return Ok(file);
    }
    conn.execute("VACUUM INTO ?1", [file.to_string_lossy().to_string()])?;
    Ok(file)
}

/// Automatic backups `reader-<epoch>.db`, newest first.
fn list_backups(dir: &Path) -> Vec<(i64, PathBuf)> {
    let mut found: Vec<(i64, PathBuf)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let stamp = name.strip_prefix("reader-")?.strip_suffix(".db")?;
            Some((stamp.parse::<i64>().ok()?, entry.path()))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found
}

fn prune_backups(dir: &Path, keep: usize) {
    for (_, path) in list_backups(dir).into_iter().skip(keep.max(1)) {
        let _ = std::fs::remove_file(path);
    }
}

fn newest_valid_backup(dir: &Path) -> Option<PathBuf> {
    let mut candidates: Vec<(i64, PathBuf)> = list_backups(dir);
    // Pre-migration copies are valid restore points too.
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(rest) = name.strip_prefix("reader-pre-migration-v").and_then(|r| r.strip_suffix(".db")) {
                if let Some(stamp) = rest.rsplit('-').next().and_then(|t| t.parse::<i64>().ok()) {
                    candidates.push((stamp, entry.path()));
                }
            }
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    candidates
        .into_iter()
        .map(|(_, p)| p)
        .find(|p| matches!(probe(p), Probe::Healthy { version } if version <= SCHEMA_VERSION))
}

const SCHEMA_V1: &str = r#"
CREATE TABLE IF NOT EXISTS documents (
    id             TEXT PRIMARY KEY,
    path           TEXT NOT NULL,
    title          TEXT NOT NULL,
    num_pages      INTEGER NOT NULL DEFAULT 0,
    size_bytes     INTEGER NOT NULL DEFAULT 0,
    added_at       INTEGER NOT NULL,
    last_opened_at INTEGER NOT NULL,
    last_page      INTEGER NOT NULL DEFAULT 1,
    read_seconds   INTEGER NOT NULL DEFAULT 0,
    favorite       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_path ON documents(path);

CREATE TABLE IF NOT EXISTS highlights (
    id         TEXT PRIMARY KEY,
    doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page       INTEGER NOT NULL,
    color      TEXT NOT NULL,
    text       TEXT NOT NULL DEFAULT '',
    rects      TEXT NOT NULL DEFAULT '[]',
    note       TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_highlights_doc ON highlights(doc_id, page);

CREATE TABLE IF NOT EXISTS strokes (
    id         TEXT PRIMARY KEY,
    doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page       INTEGER NOT NULL,
    tool       TEXT NOT NULL,
    color      TEXT NOT NULL,
    width      REAL NOT NULL,
    opacity    REAL NOT NULL,
    points     TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_strokes_doc ON strokes(doc_id, page);

CREATE TABLE IF NOT EXISTS notes (
    id         TEXT PRIMARY KEY,
    doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page       INTEGER NOT NULL,
    body       TEXT NOT NULL DEFAULT '',
    quote      TEXT,
    color      TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_notes_doc ON notes(doc_id, page);

CREATE TABLE IF NOT EXISTS markers (
    id         TEXT PRIMARY KEY,
    doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page       INTEGER NOT NULL,
    kind       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(doc_id, page, kind)
);

CREATE TABLE IF NOT EXISTS bookmarks (
    id         TEXT PRIMARY KEY,
    doc_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page       INTEGER NOT NULL,
    label      TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    UNIQUE(doc_id, page)
);

CREATE TABLE IF NOT EXISTS flashcards (
    id            TEXT PRIMARY KEY,
    doc_id        TEXT,
    page          INTEGER,
    front         TEXT NOT NULL,
    back          TEXT NOT NULL,
    source        TEXT NOT NULL DEFAULT '',
    known         INTEGER NOT NULL DEFAULT 0,
    unknown       INTEGER NOT NULL DEFAULT 0,
    last_reviewed INTEGER,
    created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_flashcards_doc ON flashcards(doc_id);

CREATE TABLE IF NOT EXISTS sessions (
    id         TEXT PRIMARY KEY,
    doc_id     TEXT NOT NULL DEFAULT '',
    doc_title  TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    ended_at   INTEGER NOT NULL,
    seconds    INTEGER NOT NULL,
    pages      INTEGER NOT NULL DEFAULT 0,
    day        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_day ON sessions(day);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"#;
