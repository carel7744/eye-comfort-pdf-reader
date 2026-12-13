use reader_core::files::check_pdf;

fn dir(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("lumen-files-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn accepts_real_pdf_signature_with_any_extension_case() {
    let d = dir("ok");
    let p = d.join("Book.PDF");
    std::fs::write(&p, b"%PDF-1.7\n1 0 obj\n").unwrap();
    assert!(check_pdf(p.to_str().unwrap()).is_ok());
    // some producers prepend a few junk bytes before the header
    let q = d.join("junk.pdf");
    std::fs::write(&q, b"\xEF\xBB\xBF  %PDF-1.4").unwrap();
    assert!(check_pdf(q.to_str().unwrap()).is_ok());
}

#[test]
fn rejects_non_pdf_names_even_if_content_matches() {
    let d = dir("name");
    let p = d.join("secret.txt");
    std::fs::write(&p, b"%PDF-1.7").unwrap();
    assert!(check_pdf(p.to_str().unwrap()).is_err());
}

#[test]
fn rejects_pdf_named_files_without_signature_missing_files_and_directories() {
    let d = dir("bad");
    let fake = d.join("id_rsa.pdf");
    std::fs::write(&fake, b"-----BEGIN OPENSSH PRIVATE KEY-----").unwrap();
    assert!(check_pdf(fake.to_str().unwrap()).unwrap_err().contains("not a PDF"));
    assert!(check_pdf(d.join("missing.pdf").to_str().unwrap()).is_err());
    let folder = d.join("folder.pdf");
    std::fs::create_dir_all(&folder).unwrap();
    assert!(check_pdf(folder.to_str().unwrap()).is_err());
    assert!(check_pdf("").is_err());
}
