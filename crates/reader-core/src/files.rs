//! Validation of file paths that arrive from the (untrusted) webview.

use std::io::Read;
use std::path::PathBuf;

/// Largest PDF the reader will load into memory (the viewer needs the whole file).
pub const MAX_PDF_BYTES: u64 = 2 * 1024 * 1024 * 1024;

/// Validate a path before reading it: it must be an existing regular file with
/// a `.pdf` extension that really contains the `%PDF-` signature near the start.
/// A compromised page therefore cannot use the read command to pull arbitrary
/// files (keys, tokens, browser profiles …) out of the machine.
pub fn check_pdf(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    let is_pdf_name = p
        .extension()
        .map(|e| e.to_string_lossy().eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    if !is_pdf_name {
        return Err("Only .pdf files can be opened.".into());
    }
    let meta = std::fs::metadata(&p).map_err(|e| format!("Cannot read {path}: {e}"))?;
    if !meta.is_file() {
        return Err(format!("File not found: {path}"));
    }
    if meta.len() > MAX_PDF_BYTES {
        return Err("This file is larger than 2 GB and cannot be opened.".into());
    }
    let mut head = [0u8; 1024];
    let mut file = std::fs::File::open(&p).map_err(|e| format!("Cannot read {path}: {e}"))?;
    let n = file.read(&mut head).map_err(|e| format!("Cannot read {path}: {e}"))?;
    if !head[..n].windows(5).any(|w| w == b"%PDF-") {
        return Err("This file is not a PDF document.".into());
    }
    Ok(p)
}
