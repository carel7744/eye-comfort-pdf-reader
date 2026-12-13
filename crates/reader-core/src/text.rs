//! Search-text folding shared (by identical rules and test vectors) with the
//! TypeScript side (`src/core/textfold.ts`).
//!
//! Goal: a person typing Persian, Arabic or Latin text finds it regardless of
//! the keyboard or the PDF's encoding quirks:
//!  * compatibility forms are decomposed (NFKD) — PDFs frequently carry Arabic
//!    *presentation forms* (U+FB50…U+FEFF) instead of base letters,
//!  * Arabic yeh/kaf variants are unified with the Persian ones (ي ى → ی, ك → ک),
//!  * Arabic-Indic and Persian digits become ASCII digits,
//!  * diacritics, tatweel, zero-width joiners and bidi marks are dropped,
//!  * Latin accents are dropped, text is lower-cased, spaces are collapsed.

use unicode_normalization::UnicodeNormalization;

fn drop_char(c: char) -> bool {
    matches!(c,
        '\u{0000}'                  // NUL: glyph without a Unicode mapping
        | '\u{0300}'..='\u{036F}'      // combining diacritics (Latin)
        | '\u{064B}'..='\u{065F}'    // Arabic harakat
        | '\u{0670}'                 // superscript alef
        | '\u{06D6}'..='\u{06ED}'    // Quranic marks
        | '\u{0640}'                 // tatweel
        | '\u{200B}'..='\u{200F}'    // ZW space/non-joiner/joiner, LRM, RLM
        | '\u{202A}'..='\u{202E}'    // bidi embeddings
        | '\u{2066}'..='\u{2069}'    // bidi isolates
        | '\u{FEFF}'                 // BOM / ZW no-break space
        | '\u{00AD}'                 // soft hyphen
    )
}

fn map_char(c: char) -> char {
    match c {
        '\u{064A}' | '\u{0649}' | '\u{06D2}' | '\u{06CE}' => '\u{06CC}', // ي ى ے ێ → ی
        '\u{0643}' => '\u{06A9}',                                        // ك → ک
        '\u{06C1}' | '\u{06BE}' => '\u{0647}',                           // ہ ھ → ه
        '\u{0660}'..='\u{0669}' => char::from(b'0' + (c as u32 - 0x0660) as u8),
        '\u{06F0}'..='\u{06F9}' => char::from(b'0' + (c as u32 - 0x06F0) as u8),
        _ => c,
    }
}

/// Fold one source character into zero or more output characters.
fn fold_char(c: char, out: &mut String) {
    for d in std::iter::once(c).nfkd() {
        if drop_char(d) {
            continue;
        }
        let d = map_char(d);
        if d.is_whitespace() {
            out.push(' ');
        } else {
            out.extend(d.to_lowercase());
        }
    }
}

/// Fold `input` for matching. Idempotent.
pub fn fold(input: &str) -> String {
    let mut raw = String::with_capacity(input.len());
    for c in input.chars() {
        fold_char(c, &mut raw);
    }
    let mut out = String::with_capacity(raw.len());
    let mut last_space = true;
    for c in raw.chars() {
        if c == ' ' {
            if !last_space {
                out.push(' ');
            }
            last_space = true;
        } else {
            out.push(c);
            last_space = false;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

/// Escape `%`, `_` and the escape character for a SQL `LIKE ... ESCAPE '\'`.
pub fn like_pattern(query: &str) -> String {
    let folded = fold(query);
    let escaped = folded.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    format!("%{escaped}%")
}
