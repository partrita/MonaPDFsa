use lopdf::{Document, LoadOptions};

use crate::pdf::crypto::MAX_DECOMPRESSED_BYTES;
use crate::pdf::pipeline::{CoreError, ErrorCode, RepairReport};

/// Largest input that repair accepts.
pub const MAX_REPAIR_INPUT_BYTES: usize = 256 * 1024 * 1024;

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn rfind_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).rposition(|w| w == needle)
}

/// Try to recover valid pages from a damaged PDF.
///
/// Steps: cap input, cut leading garbage before `%PDF-` (or add a header),
/// cut trailing bytes after the last `%%EOF`, load leniently, drop unreachable
/// objects, write again, and verify with a new parse.
pub fn repair_pdf_bytes(raw: &[u8]) -> Result<(Vec<u8>, RepairReport), CoreError> {
    if raw.len() > MAX_REPAIR_INPUT_BYTES {
        return Err(CoreError::new(
            ErrorCode::MemoryLimitExceeded,
            "File exceeds the 256 MiB repair limit",
        ));
    }

    let mut warnings: Vec<String> = Vec::new();
    let mut work: Vec<u8> = Vec::with_capacity(raw.len() + 16);

    match find_subslice(raw, b"%PDF-") {
        Some(0) => work.extend_from_slice(raw),
        Some(pos) => {
            warnings.push(format!("Removed {} leading bytes before the PDF header.", pos));
            work.extend_from_slice(&raw[pos..]);
        }
        None => {
            warnings.push("The PDF header was missing. Added a new header.".to_string());
            work.extend_from_slice(b"%PDF-1.7\n");
            work.extend_from_slice(raw);
        }
    }

    if let Some(eof_pos) = rfind_subslice(&work, b"%%EOF") {
        let end = eof_pos + b"%%EOF".len();
        if end < work.len() {
            let trailing = work.len() - end;
            if work[end..].iter().any(|b| !b.is_ascii_whitespace()) {
                warnings.push(format!("Removed {} trailing bytes after the last %%EOF.", trailing));
            }
            work.truncate(end);
            work.push(b'\n');
        }
    } else {
        warnings.push("The end-of-file marker was missing.".to_string());
    }

    let options = LoadOptions {
        max_decompressed_size: Some(MAX_DECOMPRESSED_BYTES),
        ..Default::default()
    };
    let mut doc = Document::load_mem_with_options(&work, options).map_err(|e| match e {
        lopdf::Error::Decompress(_) => CoreError::new(
            ErrorCode::DecompressionLimitExceeded,
            "A stream is too large to inflate",
        ),
        other => CoreError::new(
            ErrorCode::UnrecoverablePdf,
            format!("The PDF cannot be recovered: {}", other),
        ),
    })?;

    if doc.trailer.get(b"Encrypt").is_ok() || doc.was_encrypted() {
        return Err(CoreError::new(
            ErrorCode::UnrecoverablePdf,
            "An encrypted PDF that is also damaged cannot be repaired. Unlock it first.",
        ));
    }

    let declared = doc
        .reference_table
        .entries
        .values()
        .filter(|e| {
            !matches!(
                e,
                lopdf::xref::XrefEntry::Free | lopdf::xref::XrefEntry::UnusableFree
            )
        })
        .count();
    let loaded = doc.objects.len();
    let skipped_objects = declared.saturating_sub(loaded);
    if skipped_objects > 0 {
        warnings.push(format!("{} objects could not be read and were skipped.", skipped_objects));
    }

    let recovered_pages = doc.get_pages().len();
    if recovered_pages == 0 {
        return Err(CoreError::new(
            ErrorCode::UnrecoverablePdf,
            "No valid pages survived the repair",
        ));
    }

    doc.prune_objects();
    doc.renumber_objects();

    let mut out = Vec::new();
    doc.save_to(&mut out)
        .map_err(|e| CoreError::io(format!("Failed to write repaired PDF: {}", e)))?;

    let verify = Document::load_mem(&out).map_err(|e| {
        CoreError::new(
            ErrorCode::UnrecoverablePdf,
            format!("The repaired PDF failed verification: {}", e),
        )
    })?;
    if verify.get_pages().len() != recovered_pages {
        return Err(CoreError::new(
            ErrorCode::UnrecoverablePdf,
            "The repaired PDF failed verification: page count changed",
        ));
    }

    Ok((
        out,
        RepairReport {
            recovered_pages,
            skipped_objects,
            warnings,
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{dictionary, Object, Stream};

    fn sample_bytes() -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let content_id = doc.add_object(Object::Stream(Stream::new(
            dictionary! {},
            b"BT /F1 12 Tf 50 700 Td (REPAIR_ME) Tj ET".to_vec(),
        )));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference(pages_id),
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Contents" => Object::Reference(content_id),
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages", "Count" => 1, "Kids" => vec![Object::Reference(page_id)],
            }),
        );
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog", "Pages" => Object::Reference(pages_id),
        });
        doc.trailer.set("Root", Object::Reference(catalog_id));
        let mut buf = Vec::new();
        doc.save_to(&mut buf).unwrap();
        buf
    }

    #[test]
    fn repairs_leading_and_trailing_garbage() {
        let mut damaged = b"JUNK-BEFORE-HEADER\n".to_vec();
        damaged.extend_from_slice(&sample_bytes());
        damaged.extend_from_slice(b"\nTRAILING-JUNK-BYTES");

        let (fixed, report) = repair_pdf_bytes(&damaged).unwrap();
        assert_eq!(report.recovered_pages, 1);
        assert!(report.warnings.iter().any(|w| w.contains("leading")));
        assert!(report.warnings.iter().any(|w| w.contains("trailing")));
        assert_eq!(Document::load_mem(&fixed).unwrap().get_pages().len(), 1);
    }

    #[test]
    fn rejects_input_without_pages() {
        let err = repair_pdf_bytes(b"this is not a pdf").unwrap_err();
        assert_eq!(err.code, ErrorCode::UnrecoverablePdf);
    }

    #[test]
    fn rejects_oversize_input() {
        let big = vec![0u8; MAX_REPAIR_INPUT_BYTES + 1];
        assert_eq!(
            repair_pdf_bytes(&big).unwrap_err().code,
            ErrorCode::MemoryLimitExceeded
        );
    }
}
