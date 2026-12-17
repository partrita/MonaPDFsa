use lopdf::content::Content;
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use std::collections::HashMap;

use crate::pdf::image_import::{embed_image_xobject, zlib_compress};
use crate::pdf::merge::read_page_box;
use crate::pdf::pipeline::{OverlayPlacement, VisibleBoxRect};
use crate::pdf::redact::{add_ext_gstate_to_page_resources, add_xobjects_to_page_resources};

/// Compute the 6-element PDF `cm` matrix placing `rect` inside `visible_box` for `rotation`.
pub fn compute_overlay_transform(
    visible_box: [f64; 4],
    rotation: i64,
    rect: &VisibleBoxRect,
) -> [f64; 6] {
    let [cx0, cy0, cx1, cy1] = visible_box;
    let cw = (cx1 - cx0).max(1.0);
    let ch = (cy1 - cy0).max(1.0);
    let nx = rect.x;
    let ny = rect.y;
    let nw = rect.width;
    let nh = rect.height;

    match rotation.rem_euclid(360) {
        90 => [
            0.0,
            nw * ch,
            -nh * cw,
            0.0,
            cx0 + (ny + nh) * cw,
            cy0 + nx * ch,
        ],
        180 => [
            -nw * cw,
            0.0,
            0.0,
            -nh * ch,
            cx0 + (1.0 - nx) * cw,
            cy0 + (ny + nh) * ch,
        ],
        270 => [
            0.0,
            -nw * ch,
            nh * cw,
            0.0,
            cx0 + (1.0 - ny - nh) * cw,
            cy0 + (1.0 - nx) * ch,
        ],
        _ => [
            nw * cw,
            0.0,
            0.0,
            nh * ch,
            cx0 + nx * cw,
            cy0 + (1.0 - ny - nh) * ch,
        ],
    }
}

/// Read all content stream bytes of `page_id` in order.
fn read_page_content_bytes(doc: &Document, page_id: ObjectId) -> Vec<u8> {
    let Ok(Object::Dictionary(page_dict)) = doc.get_object(page_id) else {
        return Vec::new();
    };
    let mut combined = Vec::new();
    match page_dict.get(b"Contents") {
        Ok(Object::Reference(cid)) => {
            if let Ok(Object::Stream(s)) = doc.get_object(*cid) {
                combined.extend_from_slice(&s.decompressed_content().unwrap_or_else(|_| s.content.clone()));
            }
        }
        Ok(Object::Array(arr)) => {
            for item in arr {
                if let Ok(cid) = item.as_reference() {
                    if let Ok(Object::Stream(s)) = doc.get_object(cid) {
                        if !combined.is_empty() {
                            combined.push(b'\n');
                        }
                        combined.extend_from_slice(
                            &s.decompressed_content().unwrap_or_else(|_| s.content.clone()),
                        );
                    }
                }
            }
        }
        Ok(Object::Stream(s)) => {
            combined.extend_from_slice(&s.decompressed_content().unwrap_or_else(|_| s.content.clone()));
        }
        _ => {}
    }
    combined
}

/// Count net `q`/`Q` depth so unbalanced existing content cannot pop the overlay's graphics state.
fn normalize_balanced_contents(raw: &[u8]) -> Vec<u8> {
    let mut depth: i32 = 0;
    let mut min_depth: i32 = 0;
    if let Ok(content) = Content::decode(raw) {
        for op in &content.operations {
            match op.operator.as_str() {
                "q" => depth += 1,
                "Q" => {
                    depth -= 1;
                    if depth < min_depth {
                        min_depth = depth;
                    }
                }
                _ => {}
            }
        }
    }

    let extra_leading_q = (-min_depth).max(0) as usize;
    let final_depth = depth + extra_leading_q as i32;
    let extra_trailing_q = final_depth.max(0) as usize;

    let mut out = Vec::with_capacity(raw.len() + extra_leading_q * 2 + extra_trailing_q * 2 + 8);
    out.extend_from_slice(b"q\n");
    for _ in 0..extra_leading_q {
        out.extend_from_slice(b"q\n");
    }
    out.extend_from_slice(raw);
    out.push(b'\n');
    for _ in 0..extra_trailing_q {
        out.extend_from_slice(b"Q\n");
    }
    out.extend_from_slice(b"Q\n");
    out
}

/// Apply visual overlays across pages, deduplicating shared Image XObjects and ExtGState objects.
pub fn apply_overlays(
    doc: &mut Document,
    asset_map: &HashMap<&str, &[u8]>,
    page_overlays: &[(u32, &[OverlayPlacement])],
) -> Result<(), String> {
    if page_overlays.is_empty() {
        return Ok(());
    }

    let mut xobj_cache: HashMap<String, ObjectId> = HashMap::new();
    let mut gstate_cache: HashMap<u32, (String, ObjectId)> = HashMap::new();
    let mut next_xobj_idx = 1usize;
    let mut next_gs_idx = 1usize;
    let pages = doc.get_pages();

    for &(page_num, placements) in page_overlays {
        if placements.is_empty() {
            continue;
        }
        let Some(&page_id) = pages.get(&page_num) else {
            continue;
        };

        let visible_box = read_page_box(doc, page_id, b"CropBox")
            .or_else(|| read_page_box(doc, page_id, b"MediaBox"))
            .unwrap_or([0.0, 0.0, 595.0, 842.0]);
        let rotation = doc
            .get_object(page_id)
            .ok()
            .and_then(|o| o.as_dict().ok())
            .and_then(|d| d.get(b"Rotate").ok())
            .and_then(|o| o.as_i64().ok())
            .unwrap_or(0);

        let mut xobj_additions: Vec<(String, ObjectId)> = Vec::new();
        let mut gs_additions: Vec<(String, ObjectId)> = Vec::new();
        let mut draw_ops = String::new();

        for placement in placements {
            let xobj_id = if let Some(&cached_id) = xobj_cache.get(&placement.asset_id) {
                cached_id
            } else {
                let bytes = asset_map.get(placement.asset_id.as_str()).ok_or_else(|| {
                    format!("Overlay asset '{}' not found", placement.asset_id)
                })?;
                let (id, _, _) = embed_image_xobject(doc, bytes)?;
                xobj_cache.insert(placement.asset_id.clone(), id);
                id
            };

            let xobj_name = format!("MonaOvl_{}", next_xobj_idx);
            next_xobj_idx += 1;
            xobj_additions.push((xobj_name.clone(), xobj_id));

            let alpha = placement.opacity.clamp(0.0, 1.0);
            let alpha_key = (alpha * 1000.0).round() as u32;
            let (gs_name, gs_id) = if let Some(cached) = gstate_cache.get(&alpha_key) {
                cached.clone()
            } else {
                let gs_dict = dictionary! {
                    "Type" => "ExtGState",
                    "ca" => alpha,
                    "CA" => alpha,
                };
                let id = doc.add_object(Object::Dictionary(gs_dict));
                let name = format!("MonaGs_{}", next_gs_idx);
                next_gs_idx += 1;
                gstate_cache.insert(alpha_key, (name.clone(), id));
                (name, id)
            };
            if !gs_additions.iter().any(|(n, _)| n == &gs_name) {
                gs_additions.push((gs_name.clone(), gs_id));
            }

            let cm = compute_overlay_transform(visible_box, rotation, &placement.visible_rect);
            draw_ops.push_str(&format!(
                "q\n/{} gs\n{:.4} {:.4} {:.4} {:.4} {:.4} {:.4} cm\n/{} Do\nQ\n",
                gs_name, cm[0], cm[1], cm[2], cm[3], cm[4], cm[5], xobj_name
            ));
        }

        add_xobjects_to_page_resources(doc, page_id, &xobj_additions);
        add_ext_gstate_to_page_resources(doc, page_id, &gs_additions);

        let existing = read_page_content_bytes(doc, page_id);
        let mut combined = normalize_balanced_contents(&existing);
        combined.extend_from_slice(draw_ops.as_bytes());

        let compressed = zlib_compress(&combined)?;
        let new_content_id = doc.add_object(Object::Stream(Stream::new(
            dictionary! {
                "Filter" => "FlateDecode",
            },
            compressed,
        )));
        if let Ok(Object::Dictionary(page_dict)) = doc.get_object_mut(page_id) {
            page_dict.set("Contents", Object::Reference(new_content_id));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};

    fn make_two_page_doc(unbalanced_q: bool) -> Document {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let mut kids = Vec::new();

        for idx in 0..2 {
            let content = if unbalanced_q && idx == 0 {
                b"Q Q BT /F1 12 Tf ET".to_vec()
            } else {
                b"q BT /F1 12 Tf ET Q".to_vec()
            };
            let cid = doc.add_object(Object::Stream(Stream::new(dictionary! {}, content)));
            let pid = doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => Object::Reference(pages_id),
                "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
                "Contents" => Object::Reference(cid),
            });
            kids.push(Object::Reference(pid));
        }

        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Count" => 2,
                "Kids" => kids,
            }),
        );
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => Object::Reference(pages_id),
        });
        doc.trailer.set("Root", Object::Reference(catalog_id));
        doc
    }

    #[test]
    fn overlay_deduplicates_shared_xobject_and_balances_unbalanced_q() {
        let rgba = ImageBuffer::from_pixel(12, 12, Rgba([200u8, 10u8, 10u8, 128]));
        let mut png_bytes = Vec::new();
        rgba.write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .unwrap();

        let mut doc = make_two_page_doc(true);
        let mut assets = HashMap::new();
        assets.insert("wm", png_bytes.as_slice());

        let placement = OverlayPlacement {
            asset_id: "wm".to_string(),
            visible_rect: VisibleBoxRect {
                x: 0.25,
                y: 0.25,
                width: 0.5,
                height: 0.5,
            },
            opacity: 0.3,
        };
        let p1_list = vec![placement.clone()];
        let p2_list = vec![placement];
        let overlays: Vec<(u32, &[OverlayPlacement])> =
            vec![(1, p1_list.as_slice()), (2, p2_list.as_slice())];

        apply_overlays(&mut doc, &assets, &overlays).unwrap();

        let pages = doc.get_pages();
        let xobj1 = doc
            .get_object(pages[&1])
            .unwrap()
            .as_dict()
            .unwrap()
            .get_deref(b"Resources", &doc)
            .unwrap()
            .as_dict()
            .unwrap()
            .get_deref(b"XObject", &doc)
            .unwrap()
            .as_dict()
            .unwrap()
            .get(b"MonaOvl_1")
            .unwrap()
            .as_reference()
            .unwrap();
        let xobj2 = doc
            .get_object(pages[&2])
            .unwrap()
            .as_dict()
            .unwrap()
            .get_deref(b"Resources", &doc)
            .unwrap()
            .as_dict()
            .unwrap()
            .get_deref(b"XObject", &doc)
            .unwrap()
            .as_dict()
            .unwrap()
            .get(b"MonaOvl_2")
            .unwrap()
            .as_reference()
            .unwrap();
        assert_eq!(xobj1, xobj2);
    }

    #[test]
    fn compute_overlay_transform_handles_all_rotations() {
        let r = VisibleBoxRect {
            x: 0.1,
            y: 0.2,
            width: 0.3,
            height: 0.4,
        };
        let m0 = compute_overlay_transform([0.0, 0.0, 100.0, 200.0], 0, &r);
        assert!((m0[0] - 30.0).abs() < 1e-6);
        assert!((m0[3] - 80.0).abs() < 1e-6);

        let m90 = compute_overlay_transform([0.0, 0.0, 100.0, 200.0], 90, &r);
        assert!((m90[1] - 60.0).abs() < 1e-6);
        assert!((m90[2] - (-40.0)).abs() < 1e-6);

        let m180 = compute_overlay_transform([0.0, 0.0, 100.0, 200.0], 180, &r);
        assert!((m180[0] - (-30.0)).abs() < 1e-6);
        assert!((m180[3] - (-80.0)).abs() < 1e-6);

        let m270 = compute_overlay_transform([0.0, 0.0, 100.0, 200.0], 270, &r);
        assert!((m270[1] - (-60.0)).abs() < 1e-6);
        assert!((m270[2] - 40.0).abs() < 1e-6);
    }
}
