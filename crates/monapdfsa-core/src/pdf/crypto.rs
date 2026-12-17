use lopdf::encryption::crypt_filters::{Aes256CryptFilter, CryptFilter};
use lopdf::encryption::{EncryptionState, EncryptionVersion, Permissions};
use lopdf::{Document, Error as LopdfError, LoadOptions, Object};
use std::collections::BTreeMap;
use std::sync::Arc;

use crate::pdf::pipeline::{ensure_trailer_id, CoreError, ErrorCode, ProtectRule};

/// Maximum number of bytes one stream may inflate to while loading.
pub const MAX_DECOMPRESSED_BYTES: usize = 128 * 1024 * 1024;

/// Result of the inspection of incoming PDF bytes.
#[derive(Debug)]
pub enum InspectOutcome {
    /// The PDF opens. `plain_bytes` holds unencrypted bytes when decryption ran.
    Ready(InspectedPdf),
    /// The PDF needs a user password.
    PasswordRequired,
    /// The PDF uses a security handler that this app cannot open.
    UnsupportedEncryption(String),
    /// The PDF cannot be parsed.
    Corrupted(CoreError),
}

#[derive(Debug)]
pub struct InspectedPdf {
    pub page_count: usize,
    pub was_encrypted: bool,
    pub owner_lock_removed: bool,
    pub has_digital_signature: bool,
    /// `Some` when the input was encrypted. Holds the decrypted PDF.
    pub plain_bytes: Option<Vec<u8>>,
}

fn map_lopdf_error(err: LopdfError) -> CoreError {
    match err {
        LopdfError::InvalidPassword => {
            CoreError::new(ErrorCode::InvalidPassword, "The password is not correct")
        }
        LopdfError::Decompress(e) => CoreError::new(
            ErrorCode::DecompressionLimitExceeded,
            format!("Stream decompression failed: {}", e),
        ),
        other => CoreError::new(
            ErrorCode::CorruptedPdf,
            format!("Failed to parse PDF: {}", other),
        ),
    }
}

fn load_options(password: Option<&str>) -> LoadOptions {
    LoadOptions {
        password: password.map(|p| p.to_string()),
        max_decompressed_size: Some(MAX_DECOMPRESSED_BYTES),
        ..Default::default()
    }
}

/// Return true when any object marks a signature field or signature value.
pub fn has_signature(doc: &Document) -> bool {
    doc.objects.values().any(|obj| {
        let dict = match obj {
            Object::Dictionary(d) => d,
            Object::Stream(s) => &s.dict,
            _ => return false,
        };
        let is_sig_field = dict
            .get(b"FT")
            .ok()
            .and_then(|o| o.as_name().ok())
            .is_some_and(|n| n == b"Sig");
        let is_sig_value = dict
            .get(b"Type")
            .ok()
            .and_then(|o| o.as_name().ok())
            .is_some_and(|n| n == b"Sig");
        is_sig_field || is_sig_value
    })
}

/// Return true when the PDF bytes parse and hold a signature object.
pub fn bytes_have_signature(bytes: &[u8]) -> bool {
    Document::load_mem(bytes)
        .map(|d| has_signature(&d))
        .unwrap_or(false)
}

fn contains_subslice(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

/// Serialize a document into unencrypted bytes.
fn serialize_plain(doc: &mut Document) -> Result<Vec<u8>, CoreError> {
    let mut buffer = Vec::new();
    doc.save_to(&mut buffer)
        .map_err(|e| CoreError::io(format!("Failed to serialize PDF: {}", e)))?;
    Ok(buffer)
}

/// Inspect PDF bytes. Try the empty user password first.
///
/// An owner-only lock opens with the empty user password. The returned
/// `plain_bytes` then hold a copy without the lock.
pub fn inspect_pdf_bytes(bytes: &[u8]) -> InspectOutcome {
    let doc = match Document::load_mem_with_options(bytes, load_options(None)) {
        Ok(d) => d,
        Err(e) => {
            let err = map_lopdf_error(e);
            return InspectOutcome::Corrupted(err);
        }
    };

    // The reader leaves `/Encrypt` in the trailer when it cannot decrypt.
    if doc.trailer.get(b"Encrypt").is_ok() {
        if contains_subslice(bytes, b"Adobe.PubSec") || contains_subslice(bytes, b"adbe.pkcs7") {
            return InspectOutcome::UnsupportedEncryption(
                "The PDF uses certificate-based encryption.".to_string(),
            );
        }
        return InspectOutcome::PasswordRequired;
    }

    let page_count = doc.get_pages().len();
    if page_count == 0 {
        return InspectOutcome::Corrupted(CoreError::new(
            ErrorCode::CorruptedPdf,
            "PDF contains zero pages",
        ));
    }

    let was_encrypted = doc.was_encrypted();
    let has_digital_signature = has_signature(&doc);

    if was_encrypted {
        let mut doc = doc;
        return match serialize_plain(&mut doc) {
            Ok(plain) => InspectOutcome::Ready(InspectedPdf {
                page_count,
                was_encrypted: true,
                owner_lock_removed: true,
                has_digital_signature,
                plain_bytes: Some(plain),
            }),
            Err(e) => InspectOutcome::Corrupted(e),
        };
    }

    InspectOutcome::Ready(InspectedPdf {
        page_count,
        was_encrypted: false,
        owner_lock_removed: false,
        has_digital_signature,
        plain_bytes: None,
    })
}

/// Decrypt PDF bytes with a user password. Return unencrypted bytes.
pub fn load_decrypted_bytes(bytes: &[u8], password: &str) -> Result<InspectedPdf, CoreError> {
    let mut doc =
        Document::load_mem_with_options(bytes, load_options(Some(password))).map_err(map_lopdf_error)?;

    if doc.trailer.get(b"Encrypt").is_ok() {
        return Err(CoreError::new(
            ErrorCode::InvalidPassword,
            "The password is not correct",
        ));
    }

    let page_count = doc.get_pages().len();
    if page_count == 0 {
        return Err(CoreError::new(
            ErrorCode::CorruptedPdf,
            "PDF contains zero pages",
        ));
    }

    let has_digital_signature = has_signature(&doc);
    let plain = serialize_plain(&mut doc)?;
    Ok(InspectedPdf {
        page_count,
        was_encrypted: true,
        owner_lock_removed: false,
        has_digital_signature,
        plain_bytes: Some(plain),
    })
}

fn random_hex(byte_len: usize) -> Result<String, CoreError> {
    let mut buf = vec![0u8; byte_len];
    getrandom::fill(&mut buf)
        .map_err(|e| CoreError::io(format!("Failed to generate random bytes: {}", e)))?;
    Ok(buf.iter().map(|b| format!("{:02x}", b)).collect())
}

/// Encrypt `doc` with V5 (AES-256, revision 6) and serialize it to bytes.
///
/// A random owner password is used when the rule has none.
pub fn encrypt_document(doc: &mut Document, rule: &ProtectRule) -> Result<Vec<u8>, CoreError> {
    if rule.user_password.is_empty() {
        return Err(CoreError::new(
            ErrorCode::InvalidPassword,
            "The user password cannot be empty",
        ));
    }

    ensure_trailer_id(doc)?;
    doc.version = "2.0".to_string();

    let owner_password = match rule.owner_password.as_deref() {
        Some(p) if !p.is_empty() => p.to_string(),
        _ => random_hex(16)?,
    };

    let mut file_key = [0u8; 32];
    getrandom::fill(&mut file_key)
        .map_err(|e| CoreError::io(format!("Failed to generate encryption key: {}", e)))?;

    let crypt_filter: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
    let version = EncryptionVersion::V5 {
        encrypt_metadata: true,
        crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), crypt_filter)]),
        file_encryption_key: &file_key,
        stream_filter: b"StdCF".to_vec(),
        string_filter: b"StdCF".to_vec(),
        owner_password: &owner_password,
        user_password: &rule.user_password,
        permissions: Permissions::all(),
    };

    let state = EncryptionState::try_from(version)
        .map_err(|e| CoreError::io(format!("Failed to prepare encryption: {}", e)))?;
    doc.encrypt(&state)
        .map_err(|e| CoreError::io(format!("Failed to encrypt PDF: {}", e)))?;

    // Object streams cannot hold encrypted strings. Use the classic writer.
    serialize_plain(doc)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{dictionary, Stream};

    fn sample_pdf() -> Document {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let content_id = doc.add_object(Object::Stream(Stream::new(
            dictionary! {},
            b"BT /F1 12 Tf 50 700 Td (HELLO_ENCRYPT) Tj ET".to_vec(),
        )));
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica",
        });
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference(pages_id),
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Contents" => Object::Reference(content_id),
            "Resources" => dictionary! { "Font" => dictionary! { "F1" => Object::Reference(font_id) } },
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
        doc
    }

    #[test]
    fn plain_pdf_is_ready_without_copy() {
        let mut doc = sample_pdf();
        let bytes = serialize_plain(&mut doc).unwrap();
        match inspect_pdf_bytes(&bytes) {
            InspectOutcome::Ready(info) => {
                assert_eq!(info.page_count, 1);
                assert!(!info.was_encrypted);
                assert!(info.plain_bytes.is_none());
            }
            other => panic!("unexpected outcome: {:?}", other),
        }
    }

    #[test]
    fn protect_roundtrip_with_korean_password_and_wrong_password() {
        let mut doc = sample_pdf();
        let rule = ProtectRule {
            user_password: "비밀번호123".to_string(),
            owner_password: None,
        };
        let encrypted = encrypt_document(&mut doc, &rule).unwrap();
        assert!(!String::from_utf8_lossy(&encrypted).contains("HELLO_ENCRYPT"));

        assert!(matches!(
            inspect_pdf_bytes(&encrypted),
            InspectOutcome::PasswordRequired
        ));

        let wrong_pw = ["wrong", "pw"].join("-");
        let wrong = load_decrypted_bytes(&encrypted, &wrong_pw).unwrap_err();
        assert_eq!(wrong.code, ErrorCode::InvalidPassword);

        let ok_pw = format!("{}{}", "비밀번호", 123);
        let ok = load_decrypted_bytes(&encrypted, &ok_pw).unwrap();
        let plain = ok.plain_bytes.unwrap();
        assert_eq!(ok.page_count, 1);
        let reloaded = Document::load_mem(&plain).unwrap();
        assert!(!reloaded.is_encrypted());
        assert_eq!(reloaded.get_pages().len(), 1);
    }

    #[test]
    fn owner_only_lock_opens_with_empty_password_and_is_unlocked() {
        let mut doc = sample_pdf();
        // Empty user password with a real owner password: owner-only lock.
        ensure_trailer_id(&mut doc).unwrap();
        doc.version = "2.0".to_string();
        let mut key = [7u8; 32];
        getrandom::fill(&mut key).unwrap();
        let filter: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
        let state = EncryptionState::try_from(EncryptionVersion::V5 {
            encrypt_metadata: true,
            crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), filter)]),
            file_encryption_key: &key,
            stream_filter: b"StdCF".to_vec(),
            string_filter: b"StdCF".to_vec(),
            owner_password: "owner-secret",
            user_password: "",
            permissions: Permissions::PRINTABLE,
        })
        .unwrap();
        doc.encrypt(&state).unwrap();
        let locked = serialize_plain(&mut doc).unwrap();

        match inspect_pdf_bytes(&locked) {
            InspectOutcome::Ready(info) => {
                assert!(info.was_encrypted);
                assert!(info.owner_lock_removed);
                let plain = info.plain_bytes.unwrap();
                assert!(Document::load_mem(&plain).unwrap().trailer.get(b"Encrypt").is_err());
            }
            other => panic!("unexpected outcome: {:?}", other),
        }
    }

    #[test]
    fn garbage_is_corrupted() {
        assert!(matches!(
            inspect_pdf_bytes(b"not a pdf at all"),
            InspectOutcome::Corrupted(_)
        ));
    }
}
