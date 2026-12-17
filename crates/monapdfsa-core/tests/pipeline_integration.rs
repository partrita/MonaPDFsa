use image::{ImageBuffer, Rgb, Rgba};
use lopdf::{dictionary, Document, Object, Stream, StringFormat};
use monapdfsa_core::pdf::crypto::{inspect_pdf_bytes, load_decrypted_bytes, InspectOutcome};
use monapdfsa_core::pdf::pipeline::{
    execute_export_plan, write_atomic, AssetFormat, AssetManifestEntry, CompressRule, ErrorCode,
    ExportPagePlan, ExportPlan, MediaBoxRect, OverlayPlacement, ProtectRule, VisibleBoxRect,
};
use monapdfsa_core::pdf::repair::repair_pdf_bytes;
use std::collections::HashMap;

fn sample_pdf_with_two_pages_and_leaks() -> Vec<u8> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });
    let resources_id = doc.add_object(dictionary! {
        "Font" => dictionary! { "F1" => Object::Reference(font_id) },
    });

    let c1 = doc.add_object(Object::Stream(Stream::new(
        dictionary! {},
        b"BT /F1 18 Tf 80 700 Td (SECRET_P1_TEXT) Tj ET".to_vec(),
    )));
    let p1_id = doc.new_object_id();
    let annot_id = doc.add_object(dictionary! {
        "Type" => "Annot",
        "Subtype" => "Text",
        "Contents" => Object::String(b"SECRET_ANNOT".to_vec(), StringFormat::Literal),
        "Rect" => vec![20.into(), 20.into(), 80.into(), 80.into()],
        "P" => Object::Reference(p1_id),
    });
    let thumb_id = doc.add_object(Object::Stream(Stream::new(
        dictionary! {},
        b"SECRET_THUMB".to_vec(),
    )));
    doc.objects.insert(
        p1_id,
        Object::Dictionary(dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference(pages_id),
            "Contents" => Object::Reference(c1),
            "Annots" => vec![Object::Reference(annot_id)],
            "Thumb" => Object::Reference(thumb_id),
            "PieceInfo" => dictionary! { "App" => Object::String(b"SECRET_PIECE".to_vec(), StringFormat::Literal) },
        }),
    );

    let c2 = doc.add_object(Object::Stream(Stream::new(
        dictionary! {},
        b"BT /F1 18 Tf 80 700 Td (PUBLIC_P2_TEXT) Tj ET".to_vec(),
    )));
    let p2_id = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => Object::Reference(pages_id),
        "Contents" => Object::Reference(c2),
    });

    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Count" => 2,
            "Kids" => vec![Object::Reference(p1_id), Object::Reference(p2_id)],
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Resources" => Object::Reference(resources_id),
        }),
    );
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
    });
    doc.trailer.set("Root", Object::Reference(catalog_id));

    let mut out = Vec::new();
    doc.save_to(&mut out).unwrap();
    out
}

fn sample_jpeg() -> Vec<u8> {
    let img = ImageBuffer::from_pixel(120, 120, Rgb([250u8, 250u8, 250u8]));
    let mut out = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 88);
    enc.encode(img.as_raw(), 120, 120, image::ExtendedColorType::Rgb8)
        .unwrap();
    out
}

fn sample_rgba_png() -> Vec<u8> {
    let img = ImageBuffer::from_pixel(32, 32, Rgba([220u8, 20u8, 60u8, 128]));
    let mut out = Vec::new();
    img.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
        .unwrap();
    out
}

#[test]
fn end_to_end_combined_pipeline_preserves_smask_and_protects() {
    let pdf = sample_pdf_with_two_pages_and_leaks();
    let flat_jpg = sample_jpeg();
    let wm_png = sample_rgba_png();

    let mut blob = Vec::new();
    blob.extend_from_slice(&flat_jpg);
    let wm_offset = blob.len();
    blob.extend_from_slice(&wm_png);

    let assets = vec![
        AssetManifestEntry {
            asset_id: "flat_1".to_string(),
            byte_offset: 0,
            byte_length: flat_jpg.len(),
            format: AssetFormat::Jpeg,
        },
        AssetManifestEntry {
            asset_id: "wm_shared".to_string(),
            byte_offset: wm_offset,
            byte_length: wm_png.len(),
            format: AssetFormat::Png,
        },
    ];

    let overlay = OverlayPlacement {
        asset_id: "wm_shared".to_string(),
        visible_rect: VisibleBoxRect {
            x: 0.25,
            y: 0.25,
            width: 0.5,
            height: 0.5,
        },
        opacity: 0.4,
    };

    let plan = ExportPlan {
        pages: vec![
            ExportPagePlan {
                source_id: "doc1".to_string(),
                source_page_index: 1,
                rotation_delta: 90,
                crop_box: Some(MediaBoxRect {
                    x: 0.05,
                    y: 0.05,
                    width: 0.9,
                    height: 0.9,
                }),
                flattened_asset_id: Some("flat_1".to_string()),
                overlays: vec![overlay.clone()],
            },
            ExportPagePlan {
                source_id: "doc1".to_string(),
                source_page_index: 2,
                rotation_delta: 0,
                crop_box: None,
                flattened_asset_id: None,
                overlays: vec![overlay],
            },
        ],
        assets: assets.clone(),
        compression: Some(CompressRule { level: 50 }),
        protect: Some(ProtectRule {
            user_password: "테스트-암호".to_string(),
            owner_password: None,
        }),
        has_session_edits: true,
    };

    let mut sources = HashMap::new();
    sources.insert("doc1".to_string(), pdf);

    let tmp = tempfile::NamedTempFile::new().unwrap();
    let report = execute_export_plan(&sources, &blob, &assets, &plan, tmp.path()).unwrap();
    assert!(report.output_bytes > 0);

    let saved = std::fs::read(tmp.path()).unwrap();
    assert!(matches!(
        inspect_pdf_bytes(&saved),
        InspectOutcome::PasswordRequired
    ));

    let test_pw = ["테스트", "암호"].join("-");
    let unlocked = load_decrypted_bytes(&saved, &test_pw).unwrap();
    assert_eq!(unlocked.page_count, 2);
    let plain = unlocked.plain_bytes.unwrap();
    let plain_str = String::from_utf8_lossy(&plain);
    assert!(!plain_str.contains("SECRET_P1_TEXT"));
    assert!(!plain_str.contains("SECRET_ANNOT"));
    assert!(!plain_str.contains("SECRET_THUMB"));
    assert!(!plain_str.contains("SECRET_PIECE"));

    let doc = Document::load_mem(&plain).unwrap();
    let pages = doc.get_pages();
    assert_eq!(pages.len(), 2);
    let p2_content = String::from_utf8_lossy(&doc.get_page_content(pages[&2])).into_owned();
    assert!(p2_content.contains("PUBLIC_P2_TEXT"));

    // /SMask must survive compression.
    let smask_count = doc
        .objects
        .values()
        .filter(|o| o.as_stream().map(|s| s.dict.get(b"SMask").is_ok()).unwrap_or(false))
        .count();
    assert!(smask_count >= 1);
}

#[test]
fn repair_recovers_damaged_pdf_and_fails_on_garbage() {
    let mut damaged = b"NOISE_HEADER\n".to_vec();
    damaged.extend_from_slice(&sample_pdf_with_two_pages_and_leaks());
    damaged.extend_from_slice(b"\nTRAILING_NOISE");

    let (fixed, report) = repair_pdf_bytes(&damaged).unwrap();
    assert_eq!(report.recovered_pages, 2);
    assert_eq!(Document::load_mem(&fixed).unwrap().get_pages().len(), 2);

    let err = repair_pdf_bytes(b"corrupted bytes").unwrap_err();
    assert_eq!(err.code, ErrorCode::UnrecoverablePdf);
}

#[test]
fn write_atomic_overwrites_existing_file_cleanly() {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    write_atomic(tmp.path(), b"first-version").unwrap();
    assert_eq!(std::fs::read(tmp.path()).unwrap(), b"first-version");
    write_atomic(tmp.path(), b"second-version").unwrap();
    assert_eq!(std::fs::read(tmp.path()).unwrap(), b"second-version");
}
