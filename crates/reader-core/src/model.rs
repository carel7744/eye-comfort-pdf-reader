//! Plain data types shared with the frontend (serialized as camelCase JSON).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub id: String,
    pub path: String,
    pub title: String,
    pub num_pages: i64,
    pub size_bytes: i64,
    pub added_at: i64,
    pub last_opened_at: i64,
    pub last_page: i64,
    pub read_seconds: i64,
    pub favorite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Highlight {
    pub id: String,
    pub doc_id: String,
    pub page: i64,
    pub color: String,
    pub text: String,
    pub rects: Vec<Rect>,
    #[serde(default)]
    pub note: Option<String>,
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stroke {
    pub id: String,
    pub doc_id: String,
    pub page: i64,
    pub tool: String,
    pub color: String,
    pub width: f64,
    pub opacity: f64,
    pub points: Vec<Point>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub doc_id: String,
    pub page: i64,
    pub body: String,
    #[serde(default)]
    pub quote: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Marker {
    pub id: String,
    pub doc_id: String,
    pub page: i64,
    pub kind: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: String,
    pub doc_id: String,
    pub page: i64,
    pub label: String,
    pub created_at: i64,
}

/// Everything the reader needs for one document, in one round trip.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DocMarks {
    pub highlights: Vec<Highlight>,
    pub strokes: Vec<Stroke>,
    pub notes: Vec<Note>,
    pub markers: Vec<Marker>,
    pub bookmarks: Vec<Bookmark>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Flashcard {
    pub id: String,
    #[serde(default)]
    pub doc_id: Option<String>,
    #[serde(default)]
    pub page: Option<i64>,
    pub front: String,
    pub back: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub known: i64,
    #[serde(default)]
    pub unknown: i64,
    #[serde(default)]
    pub last_reviewed: Option<i64>,
    #[serde(default)]
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub doc_id: String,
    pub doc_title: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub seconds: i64,
    pub pages: i64,
    pub day: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayStat {
    pub day: String,
    pub seconds: i64,
    pub pages: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StatsSummary {
    pub today_seconds: i64,
    pub today_pages: i64,
    pub total_seconds: i64,
    pub total_pages: i64,
    pub streak_days: i64,
    pub avg_session_seconds: i64,
    pub sessions_count: i64,
    pub days: Vec<DayStat>,
    pub recent_sessions: Vec<Session>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudyHit {
    pub kind: String,
    pub doc_id: String,
    pub doc_title: String,
    pub page: i64,
    pub snippet: String,
}

/// One search hit inside a single document (highlights, notes, markers).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocHit {
    pub kind: String,
    pub page: i64,
    pub snippet: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Schema version of the persisted blob. Field-level default (0) so a
    /// pre-versioning blob is recognisable as such, unlike fresh defaults.
    #[serde(default)]
    pub settings_version: i64,
    pub theme: String,
    pub brightness: f64,
    pub warmth: f64,
    pub contrast: f64,
    pub grayscale: bool,
    pub page_invert: f64,
    pub reading_width: f64,
    pub custom_bg: String,
    pub custom_text: String,
    pub custom_accent: String,
    pub custom_contrast: f64,
    pub page_gap: f64,
    pub lang: String,
    pub view_mode: String,
    pub breaks_enabled: bool,
    pub break_interval_min: f64,
    pub break_duration_sec: f64,
    pub break_skippable: bool,
    pub long_break_min: f64,
    pub long_break_every: i64,
    pub blink_nudge: bool,
    pub blink_nudge_min: f64,
    pub stretch_limit_min: f64,
    #[serde(default = "default_pre_break_warn_sec")]
    pub pre_break_warn_sec: f64,
    #[serde(default)]
    pub break_sound: bool,
    #[serde(default)]
    pub breaks_paused: bool,
    #[serde(default = "default_comfort_idle_sec")]
    pub comfort_idle_sec: f64,
    #[serde(default = "default_profile")]
    pub profile: String,
    #[serde(default)]
    pub custom_profiles: Vec<serde_json::Value>,
    #[serde(default)]
    pub comfort_log: Option<serde_json::Value>,
    pub focus_minutes: i64,
    pub ambient: String,
    pub ambient_volume: f64,
    pub page_transitions: bool,
    pub reduce_motion: bool,
    pub highlight_colors: Vec<String>,
}

fn default_pre_break_warn_sec() -> f64 { 60.0 }
fn default_comfort_idle_sec() -> f64 { 60.0 }
fn default_profile() -> String { "standard".into() }

impl Default for Settings {
    fn default() -> Self {
        Settings {
            settings_version: 2,
            theme: "warm-dark".into(),
            brightness: 88.0,
            warmth: 14.0,
            contrast: 100.0,
            grayscale: false,
            page_invert: 0.0,
            reading_width: 100.0,
            custom_bg: "#14161a".into(),
            custom_text: "#e8e2d6".into(),
            custom_accent: "#8ab4a0".into(),
            custom_contrast: 100.0,
            page_gap: 24.0,
            lang: "en".into(),
            view_mode: "scroll".into(),
            breaks_enabled: true,
            break_interval_min: 20.0,
            break_duration_sec: 20.0,
            break_skippable: false,
            long_break_min: 5.0,
            long_break_every: 3,
            blink_nudge: true,
            blink_nudge_min: 5.0,
            stretch_limit_min: 45.0,
            pre_break_warn_sec: 60.0,
            break_sound: false,
            breaks_paused: false,
            comfort_idle_sec: 60.0,
            profile: "standard".into(),
            custom_profiles: vec![],
            comfort_log: None,
            focus_minutes: 25,
            ambient: "off".into(),
            ambient_volume: 0.25,
            page_transitions: true,
            reduce_motion: false,
            highlight_colors: vec![
                "#f4d06f".into(),
                "#9ad29b".into(),
                "#8cc7e8".into(),
                "#e79fb4".into(),
                "#c3a6ea".into(),
            ],
        }
    }
}
