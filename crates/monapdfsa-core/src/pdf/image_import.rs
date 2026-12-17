use base64::prelude::*;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use image::GenericImageView;
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use std::fs;
use std::io::Write;
use std::path::Path;

const MAX_IMAGE_FILE_BYTES: u64 = 256 * 1024 * 1024;

/// Compress raw bytes using zlib for FlateDecode PDF streams.
pub fn zlib_compress(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(data)
        .map_err(|e| format!("zlib compression failed: {}", e))?;
    encoder
        .finish()
        .map_err(|e| format!("zlib finish failed: {}", e))
}

/// Embed raw JPEG or PNG bytes into `doc` as an Image XObject (preserving alpha as `/SMask`).
pub fn embed_image_xobject(doc: &mut Document, img_bytes: &[u8]) -> Result<(ObjectId, u32, u32), String> {
    let is_jpeg = img_bytes.starts_with(&[0xFF, 0xD8, 0xFF]);

    if is_jpeg {
        let dyn_img = image::load_from_memory(img_bytes)
            .map_err(|e| format!("JPEG image decode failed: {}", e))?;
        let (w, h) = dyn_img.dimensions();
        let stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => w as i64,
                "Height" => h as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            },
            img_bytes.to_vec(),
        );
        let id = doc.add_object(Object::Stream(stream));
        return Ok((id, w, h));
    }

    let dyn_img = image::load_from_memory(img_bytes)
        .map_err(|e| format!("Image decode failed: {}", e))?;
    let (w, h) = dyn_img.dimensions();

    if dyn_img.color().has_alpha() {
        let rgba = dyn_img.to_rgba8();
        let px_count = (w as usize) * (h as usize);
        let mut rgb = Vec::with_capacity(px_count * 3);
        let mut alpha = Vec::with_capacity(px_count);
        for p in rgba.pixels() {
            rgb.extend_from_slice(&p.0[0..3]);
            alpha.push(p.0[3]);
        }

        let compressed_rgb = zlib_compress(&rgb)?;
        let compressed_alpha = zlib_compress(&alpha)?;

        let smask_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => w as i64,
                "Height" => h as i64,
                "ColorSpace" => "DeviceGray",
                "BitsPerComponent" => 8,
                "Filter" => "FlateDecode",
            },
            compressed_alpha,
        );
        let smask_id = doc.add_object(Object::Stream(smask_stream));

        let img_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => w as i64,
                "Height" => h as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "FlateDecode",
                "SMask" => Object::Reference(smask_id),
            },
            compressed_rgb,
        );
        let img_id = doc.add_object(Object::Stream(img_stream));
        return Ok((img_id, w, h));
    }

    let rgb_raw = dyn_img.to_rgb8();
    let compressed = zlib_compress(&rgb_raw)?;
    let stream = Stream::new(
        dictionary! {
            "Type" => "XObject",
            "Subtype" => "Image",
            "Width" => w as i64,
            "Height" => h as i64,
            "ColorSpace" => "DeviceRGB",
            "BitsPerComponent" => 8,
            "Filter" => "FlateDecode",
        },
        compressed,
    );
    let id = doc.add_object(Object::Stream(stream));
    Ok((id, w, h))
}

/// Create a standard A4 (595 x 842 pt) PDF document from a `.png`, `.jpg`, or `.jpeg` file.
pub fn image_to_pdf_document(image_path: &str) -> Result<Document, String> {
    let path = Path::new(image_path);
    if !path.exists() {
        return Err(format!("Image file not found: {}", image_path));
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !matches!(ext.as_str(), "jpg" | "jpeg" | "png") {
        return Err(format!("Unsupported image format: .{}", ext));
    }

    let meta = fs::metadata(path)
        .map_err(|e| format!("Failed to read image metadata '{}': {}", image_path, e))?;
    if meta.len() > MAX_IMAGE_FILE_BYTES {
        return Err(format!(
            "Image file exceeds 256 MiB limit ({} bytes)",
            meta.len()
        ));
    }

    let img_bytes = fs::read(path)
        .map_err(|e| format!("Failed to read image '{}': {}", image_path, e))?;

    let mut doc = Document::with_version("1.5");
    let (image_id, img_w_u32, img_h_u32) = embed_image_xobject(&mut doc, &img_bytes)?;
    let img_w = img_w_u32 as f64;
    let img_h = img_h_u32 as f64;

    // Standard A4 dimensions in PDF points (72 DPI)
    let page_w = 595.0;
    let page_h = 842.0;

    let margin = 20.0;
    let avail_w = page_w - (margin * 2.0);
    let avail_h = page_h - (margin * 2.0);
    let fit_scale = (avail_w / img_w).min(avail_h / img_h);

    let draw_w = img_w * fit_scale;
    let draw_h = img_h * fit_scale;
    let draw_x = (page_w - draw_w) / 2.0;
    let draw_y = (page_h - draw_h) / 2.0;

    let res_name = "Im0";
    let draw_content = format!(
        "q\n{:.3} 0 0 {:.3} {:.3} {:.3} cm\n/{} Do\nQ\n",
        draw_w, draw_h, draw_x, draw_y, res_name
    );
    let compressed_draw = zlib_compress(draw_content.as_bytes())?;

    let content_id = doc.new_object_id();
    let content_stream = Stream::new(
        dictionary! {
            "Filter" => "FlateDecode",
        },
        compressed_draw,
    );
    doc.objects.insert(content_id, Object::Stream(content_stream));

    let page_id = doc.new_object_id();
    let pages_id = doc.new_object_id();

    let page_dict = dictionary! {
        "Type" => "Page",
        "Parent" => Object::Reference(pages_id),
        "MediaBox" => vec![0.into(), 0.into(), page_w.into(), page_h.into()],
        "Contents" => Object::Reference(content_id),
        "Resources" => dictionary! {
            "XObject" => dictionary! {
                res_name => Object::Reference(image_id),
            },
        },
    };
    doc.objects.insert(page_id, Object::Dictionary(page_dict));

    let pages_dict = dictionary! {
        "Type" => "Pages",
        "Count" => 1,
        "Kids" => vec![Object::Reference(page_id)],
    };
    doc.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_id = doc.new_object_id();
    let catalog_dict = dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
    };
    doc.objects.insert(catalog_id, Object::Dictionary(catalog_dict));
    doc.trailer.set("Root", Object::Reference(catalog_id));

    Ok(doc)
}

/// Convert an image file to a single-page PDF byte vector.
pub fn image_to_pdf_bytes(image_path: &str) -> Result<Vec<u8>, String> {
    let mut doc = image_to_pdf_document(image_path)?;
    let mut buffer = Vec::new();
    doc.save_to(&mut buffer)
        .map_err(|e| format!("PDF serialization failed: {}", e))?;
    Ok(buffer)
}

/// Convert an image file to a single-page PDF and return Base64 encoded data.
pub fn image_to_pdf_base64(image_path: &str) -> Result<String, String> {
    let bytes = image_to_pdf_bytes(image_path)?;
    Ok(BASE64_STANDARD.encode(&bytes))
}
