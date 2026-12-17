use monapdfsa_core::pdf::pipeline::{CoreError, ErrorCode, SourceMeta};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

pub const MAX_SESSION_BYTES: usize = 256 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct SourceEntry {
    pub bytes: Arc<Vec<u8>>,
    pub meta: SourceMeta,
    pub original_path: String,
}

pub struct NewSourceMetadata {
    pub display_name: String,
    pub page_count: usize,
    pub was_encrypted: bool,
    pub owner_lock_removed: bool,
    pub has_digital_signature: bool,
}

/// Pure in-memory store holding active source PDFs with a 256 MiB combined cap.
pub struct SessionStore {
    next_id: AtomicU64,
    entries: HashMap<String, SourceEntry>,
    total_bytes: usize,
}

impl Default for SessionStore {
    fn default() -> Self {
        Self::new()
    }
}

impl SessionStore {
    pub fn new() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            entries: HashMap::new(),
            total_bytes: 0,
        }
    }

    pub fn total_bytes(&self) -> usize {
        self.total_bytes
    }

    /// Check whether inserting `new_bytes` (optionally replacing `replace_source_id`) fits within 256 MiB.
    pub fn check_quota_for(
        &self,
        new_bytes: usize,
        replace_source_id: Option<&str>,
    ) -> Result<(), CoreError> {
        let replaced_len = replace_source_id
            .and_then(|id| self.entries.get(id))
            .map(|e| e.bytes.len())
            .unwrap_or(0);
        let projected = self
            .total_bytes
            .saturating_sub(replaced_len)
            .saturating_add(new_bytes);
        if projected > MAX_SESSION_BYTES {
            return Err(CoreError::new(
                ErrorCode::MemoryLimitExceeded,
                format!(
                    "Session memory limit ({} MiB) exceeded",
                    MAX_SESSION_BYTES / (1024 * 1024)
                ),
            ));
        }
        Ok(())
    }

    /// Insert new source bytes and optionally drop `replace_source_id` atomically after success.
    pub fn insert_replacing(
        &mut self,
        bytes: Vec<u8>,
        info: NewSourceMetadata,
        original_path: String,
        replace_source_id: Option<&str>,
    ) -> Result<SourceMeta, CoreError> {
        self.check_quota_for(bytes.len(), replace_source_id)?;

        let seq = self.next_id.fetch_add(1, Ordering::Relaxed);
        let source_id = format!("src_{}", seq);
        let file_size = bytes.len() as u64;

        let meta = SourceMeta {
            source_id: source_id.clone(),
            display_name: info.display_name,
            file_size,
            page_count: info.page_count,
            was_encrypted: info.was_encrypted,
            owner_lock_removed: info.owner_lock_removed,
            has_digital_signature: info.has_digital_signature,
        };

        if let Some(old_id) = replace_source_id {
            if let Some(removed) = self.entries.remove(old_id) {
                self.total_bytes = self.total_bytes.saturating_sub(removed.bytes.len());
            }
        }

        self.total_bytes += bytes.len();
        self.entries.insert(
            source_id,
            SourceEntry {
                bytes: Arc::new(bytes),
                meta: meta.clone(),
                original_path,
            },
        );

        Ok(meta)
    }

    pub fn get_bytes(&self, source_id: &str) -> Result<Arc<Vec<u8>>, CoreError> {
        self.entries
            .get(source_id)
            .map(|e| Arc::clone(&e.bytes))
            .ok_or_else(|| {
                CoreError::new(
                    ErrorCode::SourceNotFound,
                    format!("Source '{}' not found", source_id),
                )
            })
    }

    /// Clone referenced source bytes under a short lock for `spawn_blocking` export.
    pub fn snapshot_sources(&self, ids: &[String]) -> Result<HashMap<String, Vec<u8>>, CoreError> {
        let mut out = HashMap::new();
        for id in ids {
            if out.contains_key(id) {
                continue;
            }
            let entry = self.entries.get(id).ok_or_else(|| {
                CoreError::new(
                    ErrorCode::SourceNotFound,
                    format!("Source '{}' not found", id),
                )
            })?;
            out.insert(id.clone(), (*entry.bytes).clone());
        }
        Ok(out)
    }

    pub fn remove(&mut self, source_id: &str) {
        if let Some(removed) = self.entries.remove(source_id) {
            self.total_bytes = self.total_bytes.saturating_sub(removed.bytes.len());
        }
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.total_bytes = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dummy_meta(name: &str) -> NewSourceMetadata {
        NewSourceMetadata {
            display_name: name.to_string(),
            page_count: 1,
            was_encrypted: false,
            owner_lock_removed: false,
            has_digital_signature: false,
        }
    }

    #[test]
    fn session_store_enforces_cap_and_swap_quota() {
        let mut store = SessionStore::new();
        let bytes_150m = vec![0u8; 150 * 1024 * 1024];
        let s1 = store
            .insert_replacing(bytes_150m, dummy_meta("a.pdf"), "a.pdf".into(), None)
            .unwrap();
        assert_eq!(store.total_bytes(), 150 * 1024 * 1024);

        // Appending another 150 MiB without replacing must fail.
        let err = store
            .check_quota_for(150 * 1024 * 1024, None)
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::MemoryLimitExceeded);

        // Replacing s1 with another 150 MiB must succeed.
        let bytes_150m_2 = vec![1u8; 150 * 1024 * 1024];
        let s2 = store
            .insert_replacing(
                bytes_150m_2,
                dummy_meta("b.pdf"),
                "b.pdf".into(),
                Some(&s1.source_id),
            )
            .unwrap();
        assert_eq!(store.total_bytes(), 150 * 1024 * 1024);
        assert_eq!(
            store.get_bytes(&s1.source_id).unwrap_err().code,
            ErrorCode::SourceNotFound
        );
        assert!(store.get_bytes(&s2.source_id).is_ok());

        // Remove is idempotent.
        store.remove(&s2.source_id);
        store.remove(&s2.source_id);
        assert_eq!(store.total_bytes(), 0);
    }
}
