use lopdf::{Document, Object, StringFormat};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fmt;
use std::io::Write;
use std::path::Path;

use crate::pdf::{compress, merge, overlay, redact};

pub const MAX_FRAMED_PAYLOAD_BYTES: usize = 128 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    PasswordRequired,
    InvalidPassword,
    UnsupportedEncryption,
    CorruptedPdf,
    UnrecoverablePdf,
    DecompressionLimitExceeded,
    MemoryLimitExceeded,
    SourceNotFound,
    UnsupportedFileType,
    InvalidPageSpec,
    IoError,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreError {
    pub code: ErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<u32>,
}

impl CoreError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            page: None,
        }
    }

    pub fn with_page(code: ErrorCode, message: impl Into<String>, page: u32) -> Self {
        Self {
            code,
            message: message.into(),
            page: Some(page),
        }
    }

    pub fn io(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::IoError, message)
    }
}

impl fmt::Display for CoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.page {
            Some(p) => write!(f, "{:?} (page {}): {}", self.code, p, self.message),
            None => write!(f, "{:?}: {}", self.code, self.message),
        }
    }
}

impl std::error::Error for CoreError {}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceMeta {
    pub source_id: String,
    pub display_name: String,
    pub file_size: u64,
    pub page_count: usize,
    pub was_encrypted: bool,
    pub owner_lock_removed: bool,
    pub has_digital_signature: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OpenStatus {
    Ready {
        source: SourceMeta,
    },
    PasswordRequired {
        file_path: String,
        display_name: String,
    },
    UnsupportedEncryption {
        file_path: String,
        display_name: String,
        message: String,
    },
    Corrupted {
        file_path: String,
        display_name: String,
        error: CoreError,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairReport {
    pub recovered_pages: usize,
    pub skipped_objects: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairOutcome {
    pub source: SourceMeta,
    pub report: RepairReport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationReport {
    pub input_bytes: u64,
    pub output_bytes: u64,
    pub reduction_percent: f64,
    pub image_count: usize,
    pub output_path: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitExportReport {
    pub files: Vec<OperationReport>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressRule {
    pub level: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressionStats {
    pub image_count: usize,
    pub structure_stripped: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtectRule {
    pub user_password: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_password: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaBoxRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisibleBoxRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssetFormat {
    Jpeg,
    Png,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetManifestEntry {
    pub asset_id: String,
    pub byte_offset: usize,
    pub byte_length: usize,
    pub format: AssetFormat,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayPlacement {
    pub asset_id: String,
    pub visible_rect: VisibleBoxRect,
    pub opacity: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPagePlan {
    pub source_id: String,
    pub source_page_index: u32,
    pub rotation_delta: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub crop_box: Option<MediaBoxRect>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flattened_asset_id: Option<String>,
    #[serde(default)]
    pub overlays: Vec<OverlayPlacement>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPlan {
    pub pages: Vec<ExportPagePlan>,
    #[serde(default)]
    pub assets: Vec<AssetManifestEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compression: Option<CompressRule>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protect: Option<ProtectRule>,
    pub has_session_edits: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPdfRequest {
    pub plan: ExportPlan,
    pub output_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSplitRequest {
    pub plans: Vec<ExportPlan>,
    #[serde(default)]
    pub assets: Vec<AssetManifestEntry>,
    pub output_dir: String,
    pub base_name: String,
}

/// Basic PDF check used before Wave 2 introduces full encryption inspection.
pub fn inspect_basic_pdf(bytes: &[u8]) -> Result<usize, CoreError> {
    let doc = Document::load_mem(bytes)
        .map_err(|e| CoreError::new(ErrorCode::CorruptedPdf, format!("Failed to parse PDF: {}", e)))?;
    let count = doc.get_pages().len();
    if count == 0 {
        return Err(CoreError::new(
            ErrorCode::CorruptedPdf,
            "PDF contains zero pages or requires decryption",
        ));
    }
    Ok(count)
}

/// Ensure `trailer["ID"]` exists with two 16-byte random identifiers.
pub fn ensure_trailer_id(doc: &mut Document) -> Result<(), CoreError> {
    if doc.trailer.get(b"ID").is_ok() {
        return Ok(());
    }
    let mut id1 = [0u8; 16];
    let mut id2 = [0u8; 16];
    getrandom::fill(&mut id1)
        .map_err(|e| CoreError::io(format!("Failed to generate trailer ID: {}", e)))?;
    getrandom::fill(&mut id2)
        .map_err(|e| CoreError::io(format!("Failed to generate trailer ID: {}", e)))?;
    doc.trailer.set(
        "ID",
        Object::Array(vec![
            Object::String(id1.to_vec(), StringFormat::Hexadecimal),
            Object::String(id2.to_vec(), StringFormat::Hexadecimal),
        ]),
    );
    Ok(())
}

/// Write `bytes` to a sibling temp file, sync to disk, and atomically replace `output_path`.
pub fn write_atomic(output_path: &Path, bytes: &[u8]) -> Result<(), CoreError> {
    let parent = output_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));

    let mut tmp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| CoreError::io(format!("Failed to create temporary file: {}", e)))?;
    tmp.write_all(bytes)
        .map_err(|e| CoreError::io(format!("Failed to write temporary file: {}", e)))?;
    tmp.as_file()
        .sync_all()
        .map_err(|e| CoreError::io(format!("Failed to sync temporary file: {}", e)))?;
    tmp.persist(output_path)
        .map_err(|e| CoreError::io(format!("Failed to save '{}': {}", output_path.display(), e.error)))?;

    Ok(())
}

/// Parse a stateless framed binary IPC payload (`[u32 le json_len][json][asset_bytes]`).
pub fn parse_framed_payload<T: serde::de::DeserializeOwned>(
    raw: &[u8],
    max_bytes: usize,
) -> Result<(T, &[u8]), CoreError> {
    if raw.len() > max_bytes {
        return Err(CoreError::new(
            ErrorCode::MemoryLimitExceeded,
            format!("Export payload exceeds {} byte limit", max_bytes),
        ));
    }
    if raw.len() < 4 {
        return Err(CoreError::new(
            ErrorCode::InvalidPageSpec,
            "Framed export payload is too short",
        ));
    }
    let json_len = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]) as usize;
    let header_end = 4usize
        .checked_add(json_len)
        .ok_or_else(|| CoreError::new(ErrorCode::InvalidPageSpec, "Invalid framed header length"))?;
    if header_end > raw.len() {
        return Err(CoreError::new(
            ErrorCode::InvalidPageSpec,
            "Framed header length exceeds payload size",
        ));
    }
    let header: T = serde_json::from_slice(&raw[4..header_end])
        .map_err(|e| CoreError::new(ErrorCode::InvalidPageSpec, format!("Invalid export plan JSON: {}", e)))?;
    Ok((header, &raw[header_end..]))
}

fn resolve_asset_bytes<'a, 'b>(
    manifest: &'b [AssetManifestEntry],
    asset_blob: &'a [u8],
) -> Result<HashMap<&'b str, &'a [u8]>, CoreError> {
    let mut map = HashMap::with_capacity(manifest.len());
    for entry in manifest {
        let end = entry
            .byte_offset
            .checked_add(entry.byte_length)
            .ok_or_else(|| CoreError::new(ErrorCode::InvalidPageSpec, "Asset offset overflow"))?;
        if end > asset_blob.len() {
            return Err(CoreError::new(
                ErrorCode::InvalidPageSpec,
                format!("Asset '{}' exceeds payload bounds", entry.asset_id),
            ));
        }
        map.insert(entry.asset_id.as_str(), &asset_blob[entry.byte_offset..end]);
    }
    Ok(map)
}

/// Execute the fixed 8-stage PDF export pipeline (`Assemble -> Redact -> Crop -> Overlay -> Compress -> Cleanup -> Protect -> Atomic Write`).
pub fn execute_export_plan(
    sources: &HashMap<String, Vec<u8>>,
    asset_blob: &[u8],
    manifest: &[AssetManifestEntry],
    plan: &ExportPlan,
    output_path: &Path,
) -> Result<OperationReport, CoreError> {
    if plan.pages.is_empty() {
        return Err(CoreError::new(
            ErrorCode::InvalidPageSpec,
            "Export plan contains zero pages",
        ));
    }

    let mut referenced_sources: HashSet<&str> = HashSet::new();
    for page in &plan.pages {
        if !sources.contains_key(&page.source_id) {
            return Err(CoreError::new(
                ErrorCode::SourceNotFound,
                format!("Source '{}' not found in SessionStore", page.source_id),
            ));
        }
        referenced_sources.insert(page.source_id.as_str());
    }

    let asset_map = resolve_asset_bytes(manifest, asset_blob)?;

    let input_bytes: u64 = referenced_sources
        .iter()
        .filter_map(|sid| sources.get(*sid))
        .map(|b| b.len() as u64)
        .sum();

    // Stage 1: Assemble pages from in-memory sources.
    let specs: Vec<merge::SourcePageSpec> = plan
        .pages
        .iter()
        .map(|p| merge::SourcePageSpec {
            source_id: p.source_id.clone(),
            source_page_index: p.source_page_index,
            rotation_delta: p.rotation_delta,
        })
        .collect();
    let mut doc = merge::assemble_pages_from_sources(sources, &specs)
        .map_err(|e| CoreError::new(ErrorCode::InvalidPageSpec, e))?;

    // Stage 2: Permanent Redaction on flagged pages.
    let mut flattened_pages: Vec<(u32, &[u8])> = Vec::new();
    for (idx, page) in plan.pages.iter().enumerate() {
        if let Some(ref asset_id) = page.flattened_asset_id {
            let bytes = asset_map.get(asset_id.as_str()).ok_or_else(|| {
                CoreError::with_page(
                    ErrorCode::InvalidPageSpec,
                    format!("Missing flattened asset '{}'", asset_id),
                    (idx + 1) as u32,
                )
            })?;
            flattened_pages.push(((idx + 1) as u32, *bytes));
        }
    }
    if !flattened_pages.is_empty() {
        redact::apply_pipeline_redactions(&mut doc, &flattened_pages)
            .map_err(|e| CoreError::new(ErrorCode::IoError, e))?;
    }

    // Stage 3: Apply CropBox per page.
    let doc_pages = doc.get_pages();
    for (idx, page) in plan.pages.iter().enumerate() {
        if let Some(ref crop) = page.crop_box {
            let page_num = (idx + 1) as u32;
            if let Some(&page_id) = doc_pages.get(&page_num) {
                merge::apply_crop_box(&mut doc, page_id, crop)
                    .map_err(|e| CoreError::with_page(ErrorCode::InvalidPageSpec, e, page_num))?;
            }
        }
    }

    // Stage 4: Visual Overlays (Watermarks, Page Numbers, Signatures).
    let mut page_overlays: Vec<(u32, &[OverlayPlacement])> = Vec::new();
    for (idx, page) in plan.pages.iter().enumerate() {
        if !page.overlays.is_empty() {
            page_overlays.push(((idx + 1) as u32, page.overlays.as_slice()));
        }
    }
    if !page_overlays.is_empty() {
        overlay::apply_overlays(&mut doc, &asset_map, &page_overlays)
            .map_err(|e| CoreError::new(ErrorCode::InvalidPageSpec, e))?;
    }

    // Stage 5: Optional Compression.
    let mut image_count = 0usize;
    if let Some(ref compress_rule) = plan.compression {
        let stats = compress::compress_document_in_place(&mut doc, compress_rule)
            .map_err(|e| CoreError::new(ErrorCode::IoError, e))?;
        image_count = stats.image_count;
    }

    // Stage 6: Cleanup & Trailer ID.
    doc.prune_objects();
    doc.renumber_objects();
    ensure_trailer_id(&mut doc)?;

    // Stage 7 + 8: Optional Protect (AES-256), serialize to memory.
    let mut out_buffer = Vec::new();
    if let Some(ref rule) = plan.protect {
        out_buffer = crate::pdf::crypto::encrypt_document(&mut doc, rule)?;
    } else {
        doc.save_modern(&mut out_buffer)
            .map_err(|e| CoreError::io(format!("Failed to serialize PDF: {}", e)))?;
    }

    // Stage 8: No-growth guard and atomic write.
    let mut warnings = Vec::new();
    let final_bytes: &[u8] = if plan.compression.is_some()
        && !plan.has_session_edits
        && plan.protect.is_none()
        && referenced_sources.len() == 1
    {
        let sid = *referenced_sources.iter().next().unwrap();
        let orig = &sources[sid];
        if out_buffer.len() >= orig.len() {
            warnings.push("Original file was already smaller; kept original bytes.".to_string());
            orig.as_slice()
        } else {
            out_buffer.as_slice()
        }
    } else {
        out_buffer.as_slice()
    };

    write_atomic(output_path, final_bytes)?;

    let output_bytes = final_bytes.len() as u64;
    let reduction_percent = if input_bytes > 0 && output_bytes < input_bytes {
        (1.0 - output_bytes as f64 / input_bytes as f64) * 100.0
    } else {
        0.0
    };

    Ok(OperationReport {
        input_bytes,
        output_bytes,
        reduction_percent,
        image_count,
        output_path: output_path.to_string_lossy().to_string(),
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pdf::image_import::embed_image_xobject;
    use image::{ImageBuffer, Rgb, Rgba};
    use lopdf::{dictionary, Stream};

    fn make_sample_pdf_bytes(text: &str, with_leaks: bool, nonzero_origin: bool) -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let font_id = doc.new_object_id();
        let content_id = doc.new_object_id();
        let page_id = doc.new_object_id();
        let catalog_id = doc.new_object_id();

        let content = format!("BT /F1 18 Tf 100 700 Td ({}) Tj ET", text);
        doc.objects.insert(
            content_id,
            Object::Stream(Stream::new(dictionary! {}, content.into_bytes())),
        );
        doc.objects.insert(
            font_id,
            Object::Dictionary(dictionary! {
                "Type" => "Font",
                "Subtype" => "Type1",
                "BaseFont" => "Helvetica",
            }),
        );

        let resources_id = doc.new_object_id();
        doc.objects.insert(
            resources_id,
            Object::Dictionary(dictionary! {
                "Font" => dictionary! { "F1" => Object::Reference(font_id) },
            }),
        );

        let media_box = if nonzero_origin {
            vec![10.into(), 20.into(), 605.into(), 862.into()]
        } else {
            vec![0.into(), 0.into(), 595.into(), 842.into()]
        };

        let mut page_dict = dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference(pages_id),
            "Contents" => Object::Reference(content_id),
        };

        if with_leaks {
            let annot_id = doc.new_object_id();
            doc.objects.insert(
                annot_id,
                Object::Dictionary(dictionary! {
                    "Type" => "Annot",
                    "Subtype" => "Text",
                    "Contents" => Object::String(b"SECRET_ANNOT_NOTE".to_vec(), StringFormat::Literal),
                    "Rect" => vec![50.into(), 50.into(), 100.into(), 100.into()],
                    "P" => Object::Reference(page_id),
                }),
            );
            let thumb_id = doc.new_object_id();
            doc.objects.insert(
                thumb_id,
                Object::Stream(Stream::new(dictionary! {}, b"SECRET_THUMB_BYTES".to_vec())),
            );
            let field_id = doc.new_object_id();
            doc.objects.insert(
                field_id,
                Object::Dictionary(dictionary! {
                    "FT" => "Tx",
                    "T" => Object::String(b"SecretField".to_vec(), StringFormat::Literal),
                    "V" => Object::String(b"SECRET_FIELD_VAL".to_vec(), StringFormat::Literal),
                    "P" => Object::Reference(page_id),
                }),
            );
            page_dict.set("Annots", vec![Object::Reference(annot_id)]);
            page_dict.set("Thumb", Object::Reference(thumb_id));
            page_dict.set("PieceInfo", dictionary! { "App" => Object::String(b"SECRET_PIECE".to_vec(), StringFormat::Literal) });

            let acro_id = doc.new_object_id();
            doc.objects.insert(
                acro_id,
                Object::Dictionary(dictionary! {
                    "Fields" => vec![Object::Reference(field_id)],
                }),
            );
            let struct_id = doc.new_object_id();
            doc.objects.insert(
                struct_id,
                Object::Dictionary(dictionary! {
                    "Type" => "StructTreeRoot",
                    "K" => Object::String(b"SECRET_STRUCT_TEXT".to_vec(), StringFormat::Literal),
                }),
            );

            doc.objects.insert(
                catalog_id,
                Object::Dictionary(dictionary! {
                    "Type" => "Catalog",
                    "Pages" => Object::Reference(pages_id),
                    "AcroForm" => Object::Reference(acro_id),
                    "StructTreeRoot" => Object::Reference(struct_id),
                    "MarkInfo" => dictionary! { "Marked" => true },
                }),
            );
        } else {
            doc.objects.insert(
                catalog_id,
                Object::Dictionary(dictionary! {
                    "Type" => "Catalog",
                    "Pages" => Object::Reference(pages_id),
                }),
            );
        }

        doc.objects.insert(page_id, Object::Dictionary(page_dict));

        // Inherited MediaBox & Resources on parent /Pages node
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Count" => 1,
                "Kids" => vec![Object::Reference(page_id)],
                "MediaBox" => media_box,
                "Resources" => Object::Reference(resources_id),
            }),
        );
        doc.trailer.set("Root", Object::Reference(catalog_id));

        let mut buf = Vec::new();
        doc.save_to(&mut buf).unwrap();
        buf
    }

    fn make_sample_jpeg() -> Vec<u8> {
        let img = ImageBuffer::from_pixel(100, 100, Rgb([255u8, 255u8, 255u8]));
        let mut jpeg = Vec::new();
        let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 85);
        enc.encode(img.as_raw(), 100, 100, image::ExtendedColorType::Rgb8)
            .unwrap();
        jpeg
    }

    #[test]
    fn pipeline_redaction_strips_all_leak_paths() {
        let pdf_bytes = make_sample_pdf_bytes("SECRET_BODY_TOKEN", true, true);
        let jpeg_bytes = make_sample_jpeg();
        let mut sources = HashMap::new();
        sources.insert("s1".to_string(), pdf_bytes);

        let plan = ExportPlan {
            pages: vec![ExportPagePlan {
                source_id: "s1".to_string(),
                source_page_index: 1,
                rotation_delta: 90,
                crop_box: Some(MediaBoxRect {
                    x: 0.1,
                    y: 0.1,
                    width: 0.8,
                    height: 0.8,
                }),
                flattened_asset_id: Some("flat_1".to_string()),
                overlays: vec![],
            }],
            assets: vec![AssetManifestEntry {
                asset_id: "flat_1".to_string(),
                byte_offset: 0,
                byte_length: jpeg_bytes.len(),
                format: AssetFormat::Jpeg,
            }],
            compression: None,
            protect: None,
            has_session_edits: true,
        };

        let tmp = tempfile::NamedTempFile::new().unwrap();
        let report = execute_export_plan(&sources, &jpeg_bytes, &plan.assets, &plan, tmp.path())
            .expect("pipeline export failed");
        assert!(report.output_bytes > 0);

        let saved_bytes = std::fs::read(tmp.path()).unwrap();
        let saved_str = String::from_utf8_lossy(&saved_bytes);
        assert!(!saved_str.contains("SECRET_BODY_TOKEN"));
        assert!(!saved_str.contains("SECRET_ANNOT_NOTE"));
        assert!(!saved_str.contains("SECRET_THUMB_BYTES"));
        assert!(!saved_str.contains("SECRET_FIELD_VAL"));
        assert!(!saved_str.contains("SECRET_PIECE"));
        assert!(!saved_str.contains("SECRET_STRUCT_TEXT"));

        let saved_doc = Document::load_mem(&saved_bytes).unwrap();
        let (_, page_id) = saved_doc.get_pages().into_iter().next().unwrap();
        let page_dict = saved_doc.get_object(page_id).unwrap().as_dict().unwrap();
        assert!(page_dict.get(b"Annots").is_err());
        assert!(page_dict.get(b"Thumb").is_err());
        assert!(page_dict.get(b"PieceInfo").is_err());
        assert_eq!(page_dict.get(b"Rotate").unwrap().as_i64().unwrap(), 90);
        assert!(page_dict.get(b"CropBox").is_ok());
    }

    #[test]
    fn pipeline_protect_writes_encrypted_output_that_needs_password() {
        let pdf_bytes = make_sample_pdf_bytes("PROTECTED_BODY", false, false);
        let mut sources = HashMap::new();
        sources.insert("s1".to_string(), pdf_bytes);
        let plan = ExportPlan {
            pages: vec![ExportPagePlan {
                source_id: "s1".to_string(),
                source_page_index: 1,
                rotation_delta: 0,
                crop_box: None,
                flattened_asset_id: None,
                overlays: vec![],
            }],
            assets: vec![],
            compression: None,
            protect: Some(ProtectRule {
                user_password: "pw-한글".to_string(),
                owner_password: None,
            }),
            has_session_edits: true,
        };
        let tmp = tempfile::NamedTempFile::new().unwrap();
        execute_export_plan(&sources, &[], &[], &plan, tmp.path()).unwrap();
        let saved = std::fs::read(tmp.path()).unwrap();
        assert!(!String::from_utf8_lossy(&saved).contains("PROTECTED_BODY"));
        assert!(matches!(
            crate::pdf::crypto::inspect_pdf_bytes(&saved),
            crate::pdf::crypto::InspectOutcome::PasswordRequired
        ));
        let test_pw = ["pw", "한글"].join("-");
        let info = crate::pdf::crypto::load_decrypted_bytes(&saved, &test_pw).unwrap();
        assert_eq!(info.page_count, 1);
    }

    #[test]
    fn duplicate_pages_and_inherited_attrs_are_isolated() {
        let pdf_bytes = make_sample_pdf_bytes("DUP_PAGE_TEXT", false, false);
        let mut sources = HashMap::new();
        sources.insert("s1".to_string(), pdf_bytes);

        let specs = vec![
            merge::SourcePageSpec {
                source_id: "s1".to_string(),
                source_page_index: 1,
                rotation_delta: 0,
            },
            merge::SourcePageSpec {
                source_id: "s1".to_string(),
                source_page_index: 1,
                rotation_delta: 180,
            },
        ];

        let doc = merge::assemble_pages_from_sources(&sources, &specs).unwrap();
        let pages = doc.get_pages();
        assert_eq!(pages.len(), 2);
        let p1 = pages[&1];
        let p2 = pages[&2];
        assert_ne!(p1, p2);

        let d1 = doc.get_object(p1).unwrap().as_dict().unwrap();
        let d2 = doc.get_object(p2).unwrap().as_dict().unwrap();
        assert!(d1.get(b"MediaBox").is_ok());
        assert!(d2.get(b"MediaBox").is_ok());
        assert_eq!(d1.get(b"Rotate").and_then(Object::as_i64).unwrap_or(0), 0);
        assert_eq!(d2.get(b"Rotate").and_then(Object::as_i64).unwrap_or(0), 180);
    }

    #[test]
    fn image_import_preserves_png_alpha_as_smask() {
        let rgba = ImageBuffer::from_pixel(16, 16, Rgba([255u8, 0, 0, 128]));
        let mut png_bytes = Vec::new();
        rgba.write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .unwrap();

        let mut doc = Document::with_version("1.5");
        let (img_id, w, h) = embed_image_xobject(&mut doc, &png_bytes).unwrap();
        assert_eq!((w, h), (16, 16));
        let stream = doc.get_object(img_id).unwrap().as_stream().unwrap();
        assert!(stream.dict.get(b"SMask").is_ok());
    }

    #[test]
    fn framed_payload_enforces_limit_and_roundtrips() {
        let plan = ExportPdfRequest {
            plan: ExportPlan {
                pages: vec![],
                assets: vec![],
                compression: None,
                protect: None,
                has_session_edits: false,
            },
            output_path: "out.pdf".to_string(),
        };
        let json = serde_json::to_vec(&plan).unwrap();
        let mut framed = Vec::new();
        framed.extend_from_slice(&(json.len() as u32).to_le_bytes());
        framed.extend_from_slice(&json);
        framed.extend_from_slice(b"ABCD");

        let (parsed, blob): (ExportPdfRequest, &[u8]) =
            parse_framed_payload(&framed, MAX_FRAMED_PAYLOAD_BYTES).unwrap();
        assert_eq!(parsed.output_path, "out.pdf");
        assert_eq!(blob, b"ABCD");

        let err = parse_framed_payload::<ExportPdfRequest>(&framed, 10).unwrap_err();
        assert_eq!(err.code, ErrorCode::MemoryLimitExceeded);
    }
}
