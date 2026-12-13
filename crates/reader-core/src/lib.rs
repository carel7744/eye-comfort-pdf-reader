//! Core persistence layer for Lumen, the eye-comfort PDF study reader.
//!
//! This crate has no Tauri dependency so it can be unit-tested on any
//! platform (`cargo test`), while the desktop shell in `src-tauri` only
//! wraps it in commands. The original PDF is never written to: every
//! annotation lives here, page-relative, keyed by document path.

pub mod codec;
pub mod db;
pub mod docs;
pub mod files;
pub mod marks;
pub mod model;
pub mod search;
pub mod study;
pub mod text;

pub use db::Store;
pub use model::*;

/// Shared result type for command wrappers.
pub type CoreResult<T> = Result<T, String>;

/// Convert a `rusqlite`/IO error into a message the frontend can show.
pub fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}
