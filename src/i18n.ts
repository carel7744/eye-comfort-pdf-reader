export type Lang = "en" | "fa";

export const STRINGS: Record<Lang, Record<string, string>> = {
  en: {
    open: "Open PDF", fitWidth: "Fit width", searchPh: "Search in PDF…",
    pages: "Pages", bookmarks: "Bookmarks", notes: "Notes", results: "Results",
    noteForPage: "Note for this page", highlight: "Highlight",
    emptyTitle: "Open a PDF to start studying",
    emptyHint: "Drag & drop a PDF here, or use Open PDF. Files stay on your device.",
    comfort: "Reading comfort", brightness: "Page brightness", warmth: "Warmth",
    contrast: "Contrast", grayscale: "Grayscale page",
    adjNote: "These adjustments apply to the rendered page, not the PDF file.",
    breaks: "Break reminders (20-20-20)", breakEvery: "Remind every (minutes)",
    breakLength: "Break length (seconds)",
    breakNote: "A gentle routine reminder — look at something far away, blink, breathe, move a little. It is not a medical treatment.",
    focus: "Focus timer", start: "Start", pause: "Pause", reset: "Reset",
    breakTitle: "Time for a short break",
    breakBody: "Look at something about 6 metres (20 feet) away. Blink slowly, breathe, roll your shoulders.",
    breakWait: "Reading resumes when the countdown ends.",
    dropHere: "Drop the PDF to open it",
    page: "Page", noBookmarks: "No bookmarks yet. Use ☆ in the toolbar.",
    noResults: "No matches.", searching: "Searching…", matches: "matches",
    nextBreakIn: "Next break in", min: "min", highlights: "Highlights",
    openError: "Could not open this PDF.",
    toc: "Contents", noToc: "This PDF has no table of contents.",
    print: "Print page", annotate: "Annotate", pen: "Pen",
    highlighter: "Highlighter", eraser: "Eraser", brushSize: "Size",
    brushOpacity: "Opacity", clearPageInk: "Clear page ink",
    markers: "Markers", important: "Important", question: "Question",
    review: "Review", noMarkers: "No markers yet. Mark a page from the toolbar.",
    closeTab: "Close tab", untitled: "Document",
  },
  fa: {
    open: "باز کردن PDF", fitWidth: "عرض صفحه", searchPh: "جستجو در PDF…",
    pages: "صفحه‌ها", bookmarks: "نشانک‌ها", notes: "یادداشت‌ها", results: "نتیجه‌ها",
    noteForPage: "یادداشت این صفحه", highlight: "هایلایت",
    emptyTitle: "برای شروع مطالعه یک PDF باز کن",
    emptyHint: "PDF را اینجا بکش و رها کن، یا از دکمهٔ باز کردن استفاده کن. فایل‌ها روی دستگاه خودت می‌مانند.",
    comfort: "راحتی مطالعه", brightness: "روشنایی صفحه", warmth: "گرمی رنگ",
    contrast: "کنتراست", grayscale: "صفحهٔ خاکستری",
    adjNote: "این تنظیم‌ها روی صفحهٔ نمایش‌داده‌شده اعمال می‌شوند، نه روی خود فایل PDF.",
    breaks: "یادآوری استراحت (۲۰-۲۰-۲۰)", breakEvery: "یادآوری هر چند دقیقه",
    breakLength: "مدت استراحت (ثانیه)",
    breakNote: "یک یادآوری ملایم برای عادت مطالعه — به دوردست نگاه کن، پلک بزن، نفس بکش، کمی حرکت کن. درمان پزشکی نیست.",
    focus: "تایمر تمرکز", start: "شروع", pause: "مکث", reset: "از اول",
    breakTitle: "وقت یک استراحت کوتاه است",
    breakBody: "به چیزی در فاصلهٔ حدود ۶ متر نگاه کن. آرام پلک بزن، نفس بکش، شانه‌ها را بچرخان.",
    breakWait: "بعد از پایان شمارش، مطالعه ادامه پیدا می‌کند.",
    dropHere: "PDF را رها کن تا باز شود",
    page: "صفحه", noBookmarks: "هنوز نشانکی نیست. از ☆ در نوار ابزار استفاده کن.",
    noResults: "نتیجه‌ای پیدا نشد.", searching: "در حال جستجو…", matches: "نتیجه",
    nextBreakIn: "استراحت بعدی تا", min: "دقیقه", highlights: "هایلایت‌ها",
    openError: "این PDF باز نشد.",
    toc: "فهرست مطالب", noToc: "این PDF فهرست مطالب ندارد.",
    print: "چاپ صفحه", annotate: "حاشیه‌نویسی", pen: "قلم",
    highlighter: "هایلایتر", eraser: "پاک‌کن", brushSize: "ضخامت",
    brushOpacity: "شفافیت", clearPageInk: "پاک کردن نوشته‌های صفحه",
    markers: "نشانه‌ها", important: "مهم", question: "سؤال",
    review: "مرور", noMarkers: "هنوز نشانه‌ای نیست. از نوار ابزار صفحه را نشانه بزن.",
    closeTab: "بستن تب", untitled: "سند",
  },
};

export function applyLang(lang: Lang): void {
  const dict = STRINGS[lang];
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "fa" ? "rtl" : "ltr";
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n!;
    if (dict[key]) el.textContent = dict[key];
  });
  document.querySelectorAll<HTMLInputElement>("[data-i18n-ph]").forEach((el) => {
    const key = el.dataset.i18nPh!;
    if (dict[key]) el.placeholder = dict[key];
  });
  const btn = document.getElementById("btn-lang");
  if (btn) btn.textContent = lang === "fa" ? "English" : "فارسی";
}
