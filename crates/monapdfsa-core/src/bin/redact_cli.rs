use image::{ImageBuffer, Rgb};
use lopdf::Document;
use monapdfsa_core::pdf::pipeline::{
    execute_export_plan, AssetFormat, AssetManifestEntry, ExportPagePlan, ExportPlan,
};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

/// Build raw JPEG bytes for a flattened test page.
fn create_test_flattened_jpeg(width: u32, height: u32) -> Vec<u8> {
    let mut img = ImageBuffer::<Rgb<u8>, Vec<u8>>::new(width, height);
    for y in 0..height {
        for x in 0..width {
            img.put_pixel(x, y, Rgb([255u8, 255u8, 255u8]));
        }
    }
    for y in 140..170 {
        for x in 80..800 {
            if x < width && y < height {
                img.put_pixel(x, y, Rgb([0u8, 0u8, 0u8]));
            }
        }
    }

    let mut jpeg_bytes = Vec::new();
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg_bytes, 92);
    encoder
        .encode(img.as_raw(), width, height, image::ExtendedColorType::Rgb8)
        .expect("JPEG encode failed");
    jpeg_bytes
}

fn main() {
    let input_candidates = [
        "examples/sample_document.pdf",
        "sample_document.pdf",
        "../examples/sample_document.pdf",
        "../../examples/sample_document.pdf",
    ];
    let input_path = input_candidates
        .iter()
        .find(|p| Path::new(p).exists())
        .copied()
        .expect("Input sample_document.pdf not found");

    let output_path = if Path::new("../../examples").exists() {
        "../../examples/sample_document_redacted.pdf"
    } else {
        let _ = fs::create_dir_all("examples");
        "examples/sample_document_redacted.pdf"
    };

    let raw_pdf = fs::read(input_path).expect("Failed to read sample_document.pdf");
    let src_doc = Document::load_mem(&raw_pdf).expect("Failed to parse sample_document.pdf");
    let page_count = src_doc.get_pages().len();

    let flat_jpeg = create_test_flattened_jpeg(1190, 1684);
    let mut sources = HashMap::new();
    sources.insert("sample".to_string(), raw_pdf);

    let mut pages = Vec::with_capacity(page_count);
    for p in 1..=page_count {
        pages.push(ExportPagePlan {
            source_id: "sample".to_string(),
            source_page_index: p as u32,
            rotation_delta: 0,
            crop_box: None,
            flattened_asset_id: if p == 1 {
                Some("flat_p1".to_string())
            } else {
                None
            },
            overlays: vec![],
        });
    }

    let assets = vec![AssetManifestEntry {
        asset_id: "flat_p1".to_string(),
        byte_offset: 0,
        byte_length: flat_jpeg.len(),
        format: AssetFormat::Jpeg,
    }];

    let plan = ExportPlan {
        pages,
        assets: assets.clone(),
        compression: None,
        protect: None,
        has_session_edits: true,
    };

    let report = execute_export_plan(&sources, &flat_jpeg, &assets, &plan, Path::new(output_path))
        .expect("Pipeline export failed");
    println!("Exported redacted PDF: {} ({} bytes)", report.output_path, report.output_bytes);

    let doc = Document::load(output_path).expect("Failed to load exported PDF");
    let out_pages = doc.get_pages();
    if let Some(&p1_id) = out_pages.get(&1) {
        let content_bytes = doc.get_page_content(p1_id);
        let content_str = String::from_utf8_lossy(&content_bytes);
        assert!(!content_str.contains("Tj") && !content_str.contains("TJ"));
        assert!(content_str.contains("Do"));
    }
    if let Some(&p3_id) = out_pages.get(&3) {
        let content_bytes = doc.get_page_content(p3_id);
        let content_str = String::from_utf8_lossy(&content_bytes);
        assert!(content_str.contains("PAGE 3"));
    }
}
