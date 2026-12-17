use monapdfsa_core::pdf::crypto::{self, InspectOutcome, InspectedPdf};
use monapdfsa_core::pdf::image_import::image_to_pdf_bytes;
use monapdfsa_core::pdf::pipeline::{
    execute_export_plan, parse_framed_payload, CoreError, ErrorCode, ExportPdfRequest,
    ExportSplitRequest, OpenStatus, OperationReport, RepairOutcome, SourceMeta, SplitExportReport,
    MAX_FRAMED_PAYLOAD_BYTES,
};
use monapdfsa_core::pdf::repair;
use serde::Deserialize;
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::State;

use crate::session::{NewSourceMetadata, SessionStore, MAX_SESSION_BYTES};

fn display_name_of(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|f| f.to_string_lossy().to_string())
        .unwrap_or_else(|| "document.pdf".to_string())
}

fn lock_store<'a>(
    state: &'a State<'_, Mutex<SessionStore>>,
) -> Result<std::sync::MutexGuard<'a, SessionStore>, CoreError> {
    state
        .lock()
        .map_err(|_| CoreError::io("SessionStore lock poisoned"))
}

/// Check the file size against the session cap before reading the file.
fn read_pdf_file_checked(
    state: &State<'_, Mutex<SessionStore>>,
    path: &str,
    replace_source_id: Option<&str>,
) -> Result<Vec<u8>, CoreError> {
    let meta = fs::metadata(path)
        .map_err(|e| CoreError::io(format!("Failed to read file metadata: {}", e)))?;
    let file_len = meta.len() as usize;
    if file_len > MAX_SESSION_BYTES {
        return Err(CoreError::new(
            ErrorCode::MemoryLimitExceeded,
            "File exceeds 256 MiB session limit",
        ));
    }
    lock_store(state)?.check_quota_for(file_len, replace_source_id)?;
    fs::read(path).map_err(|e| CoreError::io(format!("Failed to read '{}': {}", path, e)))
}

fn register_inspected(
    state: &State<'_, Mutex<SessionStore>>,
    original_bytes: Vec<u8>,
    info: InspectedPdf,
    path: &str,
    replace_source_id: Option<&str>,
) -> Result<SourceMeta, CoreError> {
    let bytes = info.plain_bytes.unwrap_or(original_bytes);
    lock_store(state)?.insert_replacing(
        bytes,
        NewSourceMetadata {
            display_name: display_name_of(path),
            page_count: info.page_count,
            was_encrypted: info.was_encrypted,
            owner_lock_removed: info.owner_lock_removed,
            has_digital_signature: info.has_digital_signature,
        },
        path.to_string(),
        replace_source_id,
    )
}

#[tauri::command]
pub async fn doc_open(
    state: State<'_, Mutex<SessionStore>>,
    path: String,
    replace_source_id: Option<String>,
) -> Result<OpenStatus, CoreError> {
    if !Path::new(&path).exists() {
        return Err(CoreError::io(format!("File does not exist: {}", path)));
    }

    let ext = Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let is_image = matches!(ext.as_str(), "jpg" | "jpeg" | "png");
    if !is_image && ext != "pdf" {
        return Err(CoreError::new(
            ErrorCode::UnsupportedFileType,
            format!("Unsupported file extension: .{}", ext),
        ));
    }

    let display_name = display_name_of(&path);

    if is_image {
        let meta_len = fs::metadata(&path)
            .map_err(|e| CoreError::io(format!("Failed to read file metadata: {}", e)))?
            .len() as usize;
        lock_store(&state)?.check_quota_for(meta_len, replace_source_id.as_deref())?;
        let path_clone = path.clone();
        let pdf_bytes = tauri::async_runtime::spawn_blocking(move || {
            image_to_pdf_bytes(&path_clone).map_err(CoreError::io)
        })
        .await
        .map_err(|e| CoreError::io(format!("Background task failed: {}", e)))??;
        let source = lock_store(&state)?.insert_replacing(
            pdf_bytes,
            NewSourceMetadata {
                display_name,
                page_count: 1,
                was_encrypted: false,
                owner_lock_removed: false,
                has_digital_signature: false,
            },
            path,
            replace_source_id.as_deref(),
        )?;
        return Ok(OpenStatus::Ready { source });
    }

    let raw = read_pdf_file_checked(&state, &path, replace_source_id.as_deref())?;
    let (raw, outcome) = tauri::async_runtime::spawn_blocking(move || {
        let outcome = crypto::inspect_pdf_bytes(&raw);
        (raw, outcome)
    })
    .await
    .map_err(|e| CoreError::io(format!("Background task failed: {}", e)))?;

    match outcome {
        InspectOutcome::Ready(info) => {
            let source =
                register_inspected(&state, raw, info, &path, replace_source_id.as_deref())?;
            Ok(OpenStatus::Ready { source })
        }
        InspectOutcome::PasswordRequired => Ok(OpenStatus::PasswordRequired {
            file_path: path,
            display_name,
        }),
        InspectOutcome::UnsupportedEncryption(message) => Ok(OpenStatus::UnsupportedEncryption {
            file_path: path,
            display_name,
            message,
        }),
        InspectOutcome::Corrupted(error) => Ok(OpenStatus::Corrupted {
            file_path: path,
            display_name,
            error,
        }),
    }
}

/// Open a password-protected PDF with a user password. Passwords are never stored.
#[tauri::command]
pub async fn doc_unlock(
    state: State<'_, Mutex<SessionStore>>,
    path: String,
    password: String,
    replace_source_id: Option<String>,
) -> Result<SourceMeta, CoreError> {
    let raw = read_pdf_file_checked(&state, &path, replace_source_id.as_deref())?;
    let info = tauri::async_runtime::spawn_blocking(move || {
        crypto::load_decrypted_bytes(&raw, &password)
    })
    .await
    .map_err(|e| CoreError::io(format!("Background task failed: {}", e)))??;

    register_inspected(&state, Vec::new(), info, &path, replace_source_id.as_deref())
}

/// Recover valid pages from a damaged PDF and load the result into the session.
#[tauri::command]
pub async fn doc_repair(
    state: State<'_, Mutex<SessionStore>>,
    path: String,
    replace_source_id: Option<String>,
) -> Result<RepairOutcome, CoreError> {
    let raw = read_pdf_file_checked(&state, &path, replace_source_id.as_deref())?;
    let (fixed, report) =
        tauri::async_runtime::spawn_blocking(move || repair::repair_pdf_bytes(&raw))
            .await
            .map_err(|e| CoreError::io(format!("Background task failed: {}", e)))??;

    let has_signature = crypto::bytes_have_signature(&fixed);
    let source = lock_store(&state)?.insert_replacing(
        fixed,
        NewSourceMetadata {
            display_name: display_name_of(&path),
            page_count: report.recovered_pages,
            was_encrypted: false,
            owner_lock_removed: false,
            has_digital_signature: has_signature,
        },
        path,
        replace_source_id.as_deref(),
    )?;

    Ok(RepairOutcome { source, report })
}

#[tauri::command]
pub fn doc_get_bytes(
    state: State<'_, Mutex<SessionStore>>,
    source_id: String,
) -> Result<tauri::ipc::Response, CoreError> {
    let bytes = {
        let store = state
            .lock()
            .map_err(|_| CoreError::io("SessionStore lock poisoned"))?;
        store.get_bytes(&source_id)?
    };
    Ok(tauri::ipc::Response::new((*bytes).clone()))
}

#[tauri::command]
pub fn doc_close(
    state: State<'_, Mutex<SessionStore>>,
    source_id: String,
) -> Result<(), CoreError> {
    let mut store = state
        .lock()
        .map_err(|_| CoreError::io("SessionStore lock poisoned"))?;
    store.remove(&source_id);
    Ok(())
}

#[tauri::command]
pub async fn export_pdf(
    state: State<'_, Mutex<SessionStore>>,
    request: tauri::ipc::Request<'_>,
) -> Result<OperationReport, CoreError> {
    let raw_bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => {
            return Err(CoreError::new(
                ErrorCode::InvalidPageSpec,
                "Expected raw binary IPC body",
            ))
        }
    };

    let (req_header, asset_offset) = {
        let (header, blob): (ExportPdfRequest, &[u8]) =
            parse_framed_payload(&raw_bytes, MAX_FRAMED_PAYLOAD_BYTES)?;
        let offset = raw_bytes.len() - blob.len();
        (header, offset)
    };

    let source_ids: Vec<String> = req_header
        .plan
        .pages
        .iter()
        .map(|p| p.source_id.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();

    let sources = {
        let store = state
            .lock()
            .map_err(|_| CoreError::io("SessionStore lock poisoned"))?;
        store.snapshot_sources(&source_ids)?
    };

    tauri::async_runtime::spawn_blocking(move || {
        let asset_blob = &raw_bytes[asset_offset..];
        execute_export_plan(
            &sources,
            asset_blob,
            &req_header.plan.assets,
            &req_header.plan,
            Path::new(&req_header.output_path),
        )
    })
    .await
    .map_err(|e| CoreError::io(format!("Export background task failed: {}", e)))?
}

#[tauri::command]
pub async fn export_split_pdfs(
    state: State<'_, Mutex<SessionStore>>,
    request: tauri::ipc::Request<'_>,
) -> Result<SplitExportReport, CoreError> {
    let raw_bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => {
            return Err(CoreError::new(
                ErrorCode::InvalidPageSpec,
                "Expected raw binary IPC body",
            ))
        }
    };

    let (req_header, asset_offset) = {
        let (header, blob): (ExportSplitRequest, &[u8]) =
            parse_framed_payload(&raw_bytes, MAX_FRAMED_PAYLOAD_BYTES)?;
        let offset = raw_bytes.len() - blob.len();
        (header, offset)
    };

    if req_header.plans.len() < 2 {
        return Err(CoreError::new(
            ErrorCode::InvalidPageSpec,
            "At least two split groups are required",
        ));
    }

    let dir = PathBuf::from(&req_header.output_dir);
    if !dir.is_dir() {
        return Err(CoreError::io(format!(
            "Output directory does not exist: {}",
            req_header.output_dir
        )));
    }

    if req_header.base_name.trim().is_empty() {
        return Err(CoreError::new(
            ErrorCode::InvalidPageSpec,
            "Base file name cannot be empty",
        ));
    }
    let stem = Path::new(&req_header.base_name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "document".to_string());

    let source_ids: Vec<String> = req_header
        .plans
        .iter()
        .flat_map(|pl| pl.pages.iter().map(|p| p.source_id.clone()))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();

    let sources = {
        let store = state
            .lock()
            .map_err(|_| CoreError::io("SessionStore lock poisoned"))?;
        store.snapshot_sources(&source_ids)?
    };

    tauri::async_runtime::spawn_blocking(move || {
        let asset_blob = &raw_bytes[asset_offset..];
        let mut files = Vec::with_capacity(req_header.plans.len());
        let mut number = 1u32;

        for plan in &req_header.plans {
            let (out_path, next_num) = next_split_output_path(&dir, &stem, number);
            let report = execute_export_plan(
                &sources,
                asset_blob,
                &req_header.assets,
                plan,
                &out_path,
            )?;
            files.push(report);
            number = next_num;
        }

        Ok(SplitExportReport { files })
    })
    .await
    .map_err(|e| CoreError::io(format!("Split export background task failed: {}", e)))?
}

/// Build the next non-colliding `{stem}_{n}.pdf` output path.
fn next_split_output_path(dir: &Path, stem: &str, start: u32) -> (PathBuf, u32) {
    let mut number = start;
    loop {
        let candidate = dir.join(format!("{}_{}.pdf", stem, number));
        if !candidate.exists() {
            return (candidate, number + 1);
        }
        number += 1;
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteJpgPageRequest {
    pub output_dir: String,
    pub file_stem: String,
    pub page_number: u32,
    #[serde(default)]
    pub format: Option<String>,
}

/// Atomically create a numbered image file (`<stem>_page_001.<ext>`, `_1.<ext>` on collision).
pub fn write_image_page_to_dir(
    dir: &Path,
    file_stem: &str,
    page_number: u32,
    image_bytes: &[u8],
    ext: &str,
) -> Result<String, CoreError> {
    if !dir.is_dir() {
        return Err(CoreError::io(format!(
            "Output directory does not exist: {}",
            dir.display()
        )));
    }
    let clean_stem = Path::new(file_stem)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "page".to_string());
    let safe_ext = if ext.eq_ignore_ascii_case("png") {
        "png"
    } else {
        "jpg"
    };

    let mut suffix = 0u32;
    loop {
        let name = if suffix == 0 {
            format!("{}_page_{:03}.{}", clean_stem, page_number, safe_ext)
        } else {
            format!("{}_page_{:03}_{}.{}", clean_stem, page_number, suffix, safe_ext)
        };
        let candidate = dir.join(name);
        match OpenOptions::new().write(true).create_new(true).open(&candidate) {
            Ok(mut file) => {
                file.write_all(image_bytes)
                    .map_err(|e| CoreError::io(format!("Failed to write {}: {}", safe_ext.to_uppercase(), e)))?;
                file.sync_all()
                    .map_err(|e| CoreError::io(format!("Failed to sync {}: {}", safe_ext.to_uppercase(), e)))?;
                return Ok(candidate.to_string_lossy().to_string());
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                suffix += 1;
            }
            Err(e) => {
                return Err(CoreError::io(format!(
                    "Failed to create '{}': {}",
                    candidate.display(),
                    e
                )));
            }
        }
    }
}

/// Atomically create a numbered `.jpg` file (`<stem>_page_001.jpg`, `_1.jpg` on collision).
pub fn write_jpg_page_to_dir(
    dir: &Path,
    file_stem: &str,
    page_number: u32,
    jpeg_bytes: &[u8],
) -> Result<String, CoreError> {
    write_image_page_to_dir(dir, file_stem, page_number, jpeg_bytes, "jpg")
}

#[tauri::command]
pub async fn write_jpg_page(request: tauri::ipc::Request<'_>) -> Result<String, CoreError> {
    let raw_bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => {
            return Err(CoreError::new(
                ErrorCode::InvalidPageSpec,
                "Expected raw binary IPC body",
            ))
        }
    };

    let (req, offset) = {
        let (header, blob): (WriteJpgPageRequest, &[u8]) =
            parse_framed_payload(&raw_bytes, MAX_FRAMED_PAYLOAD_BYTES)?;
        let offset = raw_bytes.len() - blob.len();
        (header, offset)
    };

    let ext = req.format.unwrap_or_else(|| "jpg".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        write_image_page_to_dir(
            Path::new(&req.output_dir),
            &req.file_stem,
            req.page_number,
            &raw_bytes[offset..],
            &ext,
        )
    })
    .await
    .map_err(|e| CoreError::io(format!("JPG write task failed: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::next_split_output_path;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn split_output_names_use_numbers_and_skip_existing_files() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "monapdfsa_split_{}_{}",
            std::process::id(),
            unique
        ));
        fs::create_dir_all(&dir).unwrap();

        let (first, next) = next_split_output_path(&dir, "document", 1);
        assert_eq!(first.file_name().unwrap().to_string_lossy(), "document_1.pdf");
        assert_eq!(next, 2);

        fs::write(&first, b"existing").unwrap();
        let (second, next) = next_split_output_path(&dir, "document", next);
        assert_eq!(
            second.file_name().unwrap().to_string_lossy(),
            "document_2.pdf"
        );
        assert_eq!(next, 3);

        fs::remove_dir_all(&dir).unwrap();
    }
}
