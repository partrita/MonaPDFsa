use app_lib::commands::write_jpg_page_to_dir;
use app_lib::session::{NewSourceMetadata, SessionStore, MAX_SESSION_BYTES};
use monapdfsa_core::pdf::pipeline::ErrorCode;

fn meta(name: &str) -> NewSourceMetadata {
    NewSourceMetadata {
        display_name: name.to_string(),
        page_count: 1,
        was_encrypted: false,
        owner_lock_removed: false,
        has_digital_signature: false,
    }
}

#[test]
fn session_store_cap_swap_and_idempotent_close() {
    let mut store = SessionStore::new();
    let half = vec![0u8; MAX_SESSION_BYTES / 2];
    let s1 = store
        .insert_replacing(half.clone(), meta("a.pdf"), "a.pdf".into(), None)
        .unwrap();
    let s2 = store
        .insert_replacing(half, meta("b.pdf"), "b.pdf".into(), None)
        .unwrap();
    assert_eq!(store.total_bytes(), MAX_SESSION_BYTES);

    // Exceeds cap without replace.
    assert_eq!(
        store.check_quota_for(1024, None).unwrap_err().code,
        ErrorCode::MemoryLimitExceeded
    );

    // Swap-aware replace succeeds.
    let s3 = store
        .insert_replacing(
            vec![1u8; MAX_SESSION_BYTES / 2],
            meta("c.pdf"),
            "c.pdf".into(),
            Some(&s1.source_id),
        )
        .unwrap();
    assert!(store.get_bytes(&s3.source_id).is_ok());
    assert_eq!(
        store.get_bytes(&s1.source_id).unwrap_err().code,
        ErrorCode::SourceNotFound
    );

    store.remove(&s2.source_id);
    store.remove(&s3.source_id);
    store.remove(&s3.source_id);
    assert_eq!(store.total_bytes(), 0);
}

#[test]
fn write_jpg_page_handles_collisions_atomically() {
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("monapdfsa_jpg_{}_{}", std::process::id(), unique));
    std::fs::create_dir_all(&dir).unwrap();

    let p1 = write_jpg_page_to_dir(&dir, "sample.pdf", 1, b"jpg1").unwrap();
    let p2 = write_jpg_page_to_dir(&dir, "sample.pdf", 1, b"jpg2").unwrap();
    assert!(p1.ends_with("sample_page_001.jpg"));
    assert!(p2.ends_with("sample_page_001_1.jpg"));
    assert_eq!(std::fs::read(p1).unwrap(), b"jpg1");
    assert_eq!(std::fs::read(p2).unwrap(), b"jpg2");

    std::fs::remove_dir_all(&dir).unwrap();
}
