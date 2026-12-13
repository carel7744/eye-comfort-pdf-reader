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

-- sample user data as written by Lumen 1.0.x
INSERT INTO documents(id, path, title, num_pages, size_bytes, added_at, last_opened_at, last_page)
  VALUES('abc123', '/books/old.pdf', 'old.pdf', 42, 1000, 1, 2, 7);
INSERT INTO highlights(id, doc_id, page, color, text, rects, created_at)
  VALUES('h-old', 'abc123', 7, '#ffd866', 'legacy highlight', '[{"x":0.1,"y":0.2,"w":0.3,"h":0.02}]', 3);
INSERT INTO settings(key, value) VALUES('app', '{"theme":"sepia"}');
