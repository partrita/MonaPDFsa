use lopdf::{dictionary, Document, Object, ObjectId};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;

use crate::pdf::pipeline::MediaBoxRect;

/// Legacy page organize spec kept for compatibility with existing unit tests.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageOrganizeSpec {
    pub source_path: String,
    pub page_number: u32,
    pub rotation: i32,
}

/// Page assembly spec for in-memory session sources.
#[derive(Debug, Clone)]
pub struct SourcePageSpec {
    pub source_id: String,
    pub source_page_index: u32,
    pub rotation_delta: u16,
}

/// Check if a file path has a supported image extension (`.jpg`, `.jpeg`, `.png`).
pub fn is_image_path(path: &str) -> bool {
    let p = std::path::Path::new(path);
    match p.extension().and_then(|e| e.to_str()).map(|s| s.to_lowercase()) {
        Some(ext) => matches!(ext.as_str(), "jpg" | "jpeg" | "png"),
        None => false,
    }
}

/// Copy inherited `/MediaBox`, `/CropBox`, `/Rotate`, and `/Resources` onto `page_id` before reparenting.
pub fn materialize_inherited_page_attrs(doc: &mut Document, page_id: ObjectId) {
    let keys: [&[u8]; 4] = [b"MediaBox", b"CropBox", b"Rotate", b"Resources"];
    let mut found: HashMap<&[u8], Object> = HashMap::new();
    let mut seen = HashSet::new();
    let mut cursor = Some(page_id);

    while let Some(node_id) = cursor {
        if !seen.insert(node_id) {
            break;
        }
        let Ok(Object::Dictionary(dict)) = doc.get_object(node_id) else {
            break;
        };
        for &key in &keys {
            if !found.contains_key(key) {
                if let Ok(val) = dict.get(key) {
                    found.insert(key, val.clone());
                }
            }
        }
        if found.len() == keys.len() {
            break;
        }
        cursor = dict.get(b"Parent").ok().and_then(|o| o.as_reference().ok());
    }

    if let Ok(Object::Dictionary(page_dict)) = doc.get_object_mut(page_id) {
        for (key, val) in found {
            if !page_dict.has(key) {
                page_dict.set(key.to_vec(), val);
            }
        }
    }
}

/// Clone an indirect sub-dictionary inside a `/Resources` dictionary so edits do not leak across pages.
fn cow_clone_subdict(doc: &mut Document, res_dict: &mut lopdf::Dictionary, key: &[u8], max_id: &mut u32) {
    if let Ok(Object::Reference(sub_id)) = res_dict.get(key).cloned() {
        if let Ok(sub_obj) = doc.get_object(sub_id).cloned() {
            *max_id += 1;
            let new_sub_id = (*max_id, 0);
            doc.objects.insert(new_sub_id, sub_obj);
            res_dict.set(key.to_vec(), Object::Reference(new_sub_id));
        }
    }
}

/// Isolate `/Resources` (and indirect `/XObject` / `/ExtGState`) on `page_id` using copy-on-write.
fn isolate_page_resources(doc: &mut Document, page_id: ObjectId, max_id: &mut u32) {
    let res_ref = doc
        .get_object(page_id)
        .ok()
        .and_then(|o| o.as_dict().ok())
        .and_then(|d| d.get(b"Resources").ok())
        .and_then(|o| o.as_reference().ok());

    if let Some(res_id) = res_ref {
        if let Ok(Object::Dictionary(mut res_dict)) = doc.get_object(res_id).cloned() {
            cow_clone_subdict(doc, &mut res_dict, b"XObject", max_id);
            cow_clone_subdict(doc, &mut res_dict, b"ExtGState", max_id);
            *max_id += 1;
            let new_res_id = (*max_id, 0);
            doc.objects.insert(new_res_id, Object::Dictionary(res_dict));
            if let Ok(Object::Dictionary(page_dict)) = doc.get_object_mut(page_id) {
                page_dict.set("Resources", Object::Reference(new_res_id));
            }
        }
    } else if let Ok(Object::Dictionary(page_dict)) = doc.get_object(page_id).cloned() {
        if let Ok(Object::Dictionary(mut res_dict)) = page_dict.get(b"Resources").cloned() {
            cow_clone_subdict(doc, &mut res_dict, b"XObject", max_id);
            cow_clone_subdict(doc, &mut res_dict, b"ExtGState", max_id);
            if let Ok(Object::Dictionary(pd)) = doc.get_object_mut(page_id) {
                pd.set("Resources", Object::Dictionary(res_dict));
            }
        }
    }
}

/// Assemble pages from in-memory source PDFs, preserving inherited attributes and isolating shared resources.
pub fn assemble_pages_from_sources(
    sources: &HashMap<String, Vec<u8>>,
    specs: &[SourcePageSpec],
) -> Result<Document, String> {
    if specs.is_empty() {
        return Err("No pages specified for assembly".to_string());
    }

    let mut page_maps: HashMap<String, HashMap<u32, ObjectId>> = HashMap::new();
    let mut target_doc = Document::with_version("1.5");
    let mut max_id = 1u32;

    for spec in specs {
        if page_maps.contains_key(&spec.source_id) {
            continue;
        }
        let bytes = sources
            .get(&spec.source_id)
            .ok_or_else(|| format!("Source '{}' not found", spec.source_id))?;
        let mut doc = Document::load_mem(bytes)
            .map_err(|e| format!("Failed to parse source '{}': {}", spec.source_id, e))?;

        let page_ids: Vec<ObjectId> = doc.get_pages().values().copied().collect();
        for pid in page_ids {
            materialize_inherited_page_attrs(&mut doc, pid);
        }

        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;

        let mut pmap = HashMap::new();
        for (p_num, p_id) in doc.get_pages() {
            pmap.insert(p_num, p_id);
        }
        page_maps.insert(spec.source_id.clone(), pmap);

        for (id, object) in doc.objects {
            target_doc.objects.insert(id, object);
        }
    }

    let mut target_page_ids: Vec<Object> = Vec::with_capacity(specs.len());
    let mut used_page_ids: HashSet<ObjectId> = HashSet::new();
    let mut seen_res_ids: HashSet<ObjectId> = HashSet::new();

    for spec in specs {
        let pmap = page_maps
            .get(&spec.source_id)
            .ok_or_else(|| format!("Source '{}' missing", spec.source_id))?;
        let &base_page_id = pmap.get(&spec.source_page_index).ok_or_else(|| {
            format!(
                "Page {} not found in source '{}'",
                spec.source_page_index, spec.source_id
            )
        })?;

        let actual_page_id = if used_page_ids.insert(base_page_id) {
            let res_ref = target_doc
                .get_object(base_page_id)
                .ok()
                .and_then(|o| o.as_dict().ok())
                .and_then(|d| d.get(b"Resources").ok())
                .and_then(|o| o.as_reference().ok());
            if let Some(rid) = res_ref {
                if !seen_res_ids.insert(rid) {
                    isolate_page_resources(&mut target_doc, base_page_id, &mut max_id);
                }
            }
            base_page_id
        } else {
            max_id += 1;
            let dup_id = (max_id, 0);
            let cloned_page = target_doc
                .get_object(base_page_id)
                .cloned()
                .map_err(|e| format!("Failed to clone page: {}", e))?;
            target_doc.objects.insert(dup_id, cloned_page);
            isolate_page_resources(&mut target_doc, dup_id, &mut max_id);
            dup_id
        };

        if spec.rotation_delta != 0 {
            if let Ok(Object::Dictionary(page_dict)) = target_doc.get_object_mut(actual_page_id) {
                let current_rot = page_dict
                    .get(b"Rotate")
                    .and_then(Object::as_i64)
                    .unwrap_or(0) as i32;
                let final_rot = (current_rot + spec.rotation_delta as i32).rem_euclid(360);
                page_dict.set("Rotate", Object::Integer(final_rot as i64));
            }
        }

        target_page_ids.push(Object::Reference(actual_page_id));
    }

    max_id += 1;
    let pages_id = (max_id, 0);
    max_id += 1;
    let catalog_id = (max_id, 0);

    for page_ref in &target_page_ids {
        if let Object::Reference(page_id) = page_ref {
            if let Ok(page_dict) = target_doc
                .get_object_mut(*page_id)
                .and_then(Object::as_dict_mut)
            {
                page_dict.set("Parent", Object::Reference(pages_id));
            }
        }
    }

    let pages_dict = dictionary! {
        "Type" => "Pages",
        "Count" => target_page_ids.len() as i64,
        "Kids" => target_page_ids,
    };
    target_doc
        .objects
        .insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_dict = dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
    };
    target_doc
        .objects
        .insert(catalog_id, Object::Dictionary(catalog_dict));

    target_doc.trailer.set("Root", Object::Reference(catalog_id));
    target_doc.max_id = max_id;

    Ok(target_doc)
}

/// Convert an `Object` numeric value into `f64`.
pub fn obj_as_f64(obj: &Object) -> Option<f64> {
    match obj {
        Object::Real(f) => Some(*f as f64),
        Object::Integer(i) => Some(*i as f64),
        _ => None,
    }
}

/// Read a 4-number box array (`[x0, y0, x1, y1]`) from a page dictionary.
pub fn read_page_box(doc: &Document, page_id: ObjectId, key: &[u8]) -> Option<[f64; 4]> {
    let dict = doc.get_object(page_id).ok()?.as_dict().ok()?;
    let arr = dict.get_deref(key, doc).ok()?.as_array().ok()?;
    if arr.len() < 4 {
        return None;
    }
    let x0 = obj_as_f64(&arr[0])?;
    let y0 = obj_as_f64(&arr[1])?;
    let x1 = obj_as_f64(&arr[2])?;
    let y1 = obj_as_f64(&arr[3])?;
    Some([x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)])
}

/// Apply a normalized `MediaBoxRect` crop to `page_id`, clamping inside `/MediaBox`.
pub fn apply_crop_box(
    doc: &mut Document,
    page_id: ObjectId,
    crop: &MediaBoxRect,
) -> Result<(), String> {
    let [mx0, my0, mx1, my1] =
        read_page_box(doc, page_id, b"MediaBox").unwrap_or([0.0, 0.0, 595.0, 842.0]);
    let mw = mx1 - mx0;
    let mh = my1 - my0;

    let cx0 = (mx0 + crop.x * mw).clamp(mx0, mx1);
    let cx1 = (mx0 + (crop.x + crop.width) * mw).clamp(mx0, mx1);
    let cy1 = (my1 - crop.y * mh).clamp(my0, my1);
    let cy0 = (my1 - (crop.y + crop.height) * mh).clamp(my0, my1);

    if cx1 <= cx0 || cy1 <= cy0 {
        return Err("Degenerate crop box".to_string());
    }

    if let Ok(Object::Dictionary(page_dict)) = doc.get_object_mut(page_id) {
        page_dict.set(
            "CropBox",
            vec![cx0.into(), cy0.into(), cx1.into(), cy1.into()],
        );
        page_dict.remove(b"TrimBox");
        page_dict.remove(b"BleedBox");
        page_dict.remove(b"ArtBox");
    }

    Ok(())
}

/// Legacy disk-path PDF merge kept for existing core unit tests.
pub fn merge_pdfs(input_paths: &[String], output_path: &str) -> Result<String, String> {
    if input_paths.is_empty() {
        return Err("No input PDF files specified.".to_string());
    }

    if input_paths.len() == 1 {
        fs::copy(&input_paths[0], output_path)
            .map_err(|e| format!("Failed to copy single file: {}", e))?;
        return Ok(output_path.to_string());
    }

    let mut documents: Vec<Document> = Vec::new();
    for path in input_paths {
        let doc = if is_image_path(path) {
            crate::pdf::image_import::image_to_pdf_document(path)?
        } else {
            Document::load(path).map_err(|e| format!("Failed to load '{}': {}", path, e))?
        };
        documents.push(doc);
    }

    let mut max_id = 1;
    let mut target_doc = Document::with_version("1.5");
    let mut target_page_ids: Vec<Object> = Vec::new();

    for mut doc in documents {
        let page_ids: Vec<ObjectId> = doc.get_pages().values().copied().collect();
        for pid in page_ids {
            materialize_inherited_page_attrs(&mut doc, pid);
        }

        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;

        for (_page_num, page_id) in doc.get_pages() {
            target_page_ids.push(Object::Reference(page_id));
        }

        for (id, object) in doc.objects {
            target_doc.objects.insert(id, object);
        }
    }

    max_id += 1;
    let pages_id = (max_id, 0);
    max_id += 1;
    let catalog_id = (max_id, 0);

    for page_ref in &target_page_ids {
        if let Object::Reference(page_id) = page_ref {
            if let Ok(page_dict) = target_doc
                .get_object_mut(*page_id)
                .and_then(Object::as_dict_mut)
            {
                page_dict.set("Parent", Object::Reference(pages_id));
            }
        }
    }

    let pages_dict = dictionary! {
        "Type" => "Pages",
        "Count" => target_page_ids.len() as i64,
        "Kids" => target_page_ids,
    };
    target_doc
        .objects
        .insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_dict = dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
    };
    target_doc
        .objects
        .insert(catalog_id, Object::Dictionary(catalog_dict));

    target_doc.trailer.set("Root", Object::Reference(catalog_id));
    target_doc.max_id = max_id;
    target_doc.prune_objects();

    target_doc
        .save(output_path)
        .map_err(|e| format!("Failed to save merged PDF: {}", e))?;

    Ok(output_path.to_string())
}

/// Legacy disk-path organize/export helper kept for existing core unit tests.
pub fn organize_and_export_pages(
    page_specs: &[PageOrganizeSpec],
    output_path: &str,
) -> Result<String, String> {
    if page_specs.is_empty() {
        return Err("No pages specified for export.".to_string());
    }

    let mut page_maps: HashMap<String, HashMap<u32, ObjectId>> = HashMap::new();
    let mut target_doc = Document::with_version("1.5");
    let mut max_id = 1;

    for spec in page_specs {
        if !page_maps.contains_key(&spec.source_path) {
            let mut doc = if is_image_path(&spec.source_path) {
                crate::pdf::image_import::image_to_pdf_document(&spec.source_path)?
            } else {
                Document::load(&spec.source_path)
                    .map_err(|e| format!("Failed to load '{}': {}", spec.source_path, e))?
            };
            let page_ids: Vec<ObjectId> = doc.get_pages().values().copied().collect();
            for pid in page_ids {
                materialize_inherited_page_attrs(&mut doc, pid);
            }
            doc.renumber_objects_with(max_id);
            max_id = doc.max_id + 1;

            let mut pmap = HashMap::new();
            for (p_num, p_id) in doc.get_pages() {
                pmap.insert(p_num, p_id);
            }
            page_maps.insert(spec.source_path.clone(), pmap);

            for (id, object) in doc.objects {
                target_doc.objects.insert(id, object);
            }
        }
    }

    let mut target_page_ids: Vec<Object> = Vec::new();
    let mut used_page_ids = HashSet::new();

    for spec in page_specs {
        let Some(pmap) = page_maps.get(&spec.source_path) else {
            continue;
        };
        let Some(&base_page_id) = pmap.get(&spec.page_number) else {
            continue;
        };

        let actual_page_id = if used_page_ids.insert(base_page_id) {
            base_page_id
        } else {
            max_id += 1;
            let dup_id = (max_id, 0);
            if let Ok(page_obj) = target_doc.get_object(base_page_id).cloned() {
                target_doc.objects.insert(dup_id, page_obj);
            }
            dup_id
        };

        if spec.rotation != 0 {
            if let Ok(page_dict) = target_doc
                .get_object_mut(actual_page_id)
                .and_then(Object::as_dict_mut)
            {
                let current_rot = page_dict
                    .get(b"Rotate")
                    .and_then(Object::as_i64)
                    .unwrap_or(0) as i32;
                let final_rot = (current_rot + spec.rotation).rem_euclid(360);
                page_dict.set("Rotate", Object::Integer(final_rot as i64));
            }
        }

        target_page_ids.push(Object::Reference(actual_page_id));
    }

    max_id += 1;
    let pages_id = (max_id, 0);
    max_id += 1;
    let catalog_id = (max_id, 0);

    for page_ref in &target_page_ids {
        if let Object::Reference(page_id) = page_ref {
            if let Ok(page_dict) = target_doc
                .get_object_mut(*page_id)
                .and_then(Object::as_dict_mut)
            {
                page_dict.set("Parent", Object::Reference(pages_id));
            }
        }
    }

    let pages_dict = dictionary! {
        "Type" => "Pages",
        "Count" => target_page_ids.len() as i64,
        "Kids" => target_page_ids,
    };
    target_doc
        .objects
        .insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_dict = dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
    };
    target_doc
        .objects
        .insert(catalog_id, Object::Dictionary(catalog_dict));

    target_doc.trailer.set("Root", Object::Reference(catalog_id));
    target_doc.max_id = max_id;
    target_doc.prune_objects();

    target_doc
        .save(output_path)
        .map_err(|e| format!("Failed to save organized PDF: {}", e))?;

    Ok(output_path.to_string())
}
