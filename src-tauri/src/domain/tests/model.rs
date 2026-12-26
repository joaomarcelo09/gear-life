use gear_life_domain::{catalog::Catalog, model::ModelManifest};
use serde_json::{json, Value};
use std::path::PathBuf;

fn bundle() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../assets/models/fixtures")
}

fn manifest() -> Value {
    serde_json::from_str(include_str!(
        "../../../../assets/models/fixtures/manifest.json"
    ))
    .unwrap()
}

fn catalog() -> Value {
    serde_json::from_str(include_str!("fixtures/catalog/valid.json")).unwrap()
}

fn validate(manifest: &Value, catalog: &Value) -> Result<Vec<String>, String> {
    let catalog = Catalog::parse(&catalog.to_string())?;
    Ok(ModelManifest::parse(&manifest.to_string())?
        .validate(&catalog, &bundle())?
        .unmapped_components)
}

#[test]
fn original_fixture_matches_catalog_and_model() {
    assert_eq!(
        validate(&manifest(), &catalog()).unwrap(),
        Vec::<String>::new()
    );
}

#[test]
fn incomplete_coverage_is_explicit_and_sorted() {
    let mut c = catalog();
    let mut second = c["components"][0].clone();
    second["definition"]["componentDefinitionId"] = json!("second");
    c["components"].as_array_mut().unwrap().push(second);
    let mut m = manifest();
    assert!(validate(&m, &c).unwrap_err().contains("second"));
    m["unmappedComponents"] = json!(["second"]);
    assert_eq!(validate(&m, &c).unwrap(), vec!["second"]);
    m["unmappedComponents"] = json!(["second", "second"]);
    assert!(validate(&m, &c).is_err());
}

#[test]
fn malformed_missing_and_duplicate_references_are_rejected() {
    let mut cases = Vec::new();
    let mut m = manifest();
    m["schemaVersion"] = json!(2);
    cases.push(m);
    let mut m = manifest();
    m["modelPath"] = json!("missing.gltf");
    cases.push(m);
    let mut m = manifest();
    m["modelPath"] = json!("../illustrative.gltf");
    cases.push(m);
    let mut m = manifest();
    m["compatibleTemplates"][0]["version"] = json!(2);
    cases.push(m);
    let mut m = manifest();
    m["mappings"][0]["node"] = json!("missing");
    cases.push(m);
    let mut m = manifest();
    m["mappings"][0]["componentIds"] = json!(["missing"]);
    cases.push(m);
    let mut m = manifest();
    m["mappings"][0]["componentIds"] = json!(["component", "component"]);
    m["mappings"][0]["sharedReason"] = json!("duplicate");
    cases.push(m);
    let mut m = manifest();
    let mapping = m["mappings"][0].clone();
    m["mappings"].as_array_mut().unwrap().push(mapping);
    cases.push(m);
    let mut m = manifest();
    m["mappings"][0]["original"]["scale"] = json!([1, 0, 1]);
    cases.push(m);
    let mut m = manifest();
    m["mappings"][0]["original"]["position"] = json!([1, 0, 0]);
    cases.push(m);
    let mut m = manifest();
    m["mappings"][0]["original"]["rotation"] = json!([0, 0, 0, 2]);
    cases.push(m);
    let mut m = manifest();
    m["mappings"][0]["explosionOffset"] = json!([0, 0]);
    cases.push(m);
    let mut m = manifest();
    m["provenance"]["rights"]["details"] = json!("");
    cases.push(m);
    let mut m = manifest();
    m["unexpected"] = json!(true);
    cases.push(m);
    for m in cases {
        assert!(validate(&m, &catalog()).is_err(), "{m}");
    }
    assert!(ModelManifest::parse("{broken").is_err());
    assert!(ModelManifest::parse(&manifest().to_string().replace("0.5", "1e999")).is_err());
}

#[test]
fn shared_nodes_require_documentation_and_distinct_components() {
    let mut c = catalog();
    let mut second = c["components"][0].clone();
    second["definition"]["componentDefinitionId"] = json!("second");
    c["components"].as_array_mut().unwrap().push(second);
    let mut m = manifest();
    m["mappings"][0]["componentIds"] = json!(["component", "second"]);
    assert!(validate(&m, &c).is_err());
    m["mappings"][0]["sharedReason"] = json!("Illustrative shared assembly");
    assert!(validate(&m, &c).is_ok());
}

#[test]
fn deliberately_invalid_examples_are_rejected() {
    for source in [
        include_str!("../../../../assets/models/fixtures/invalid-missing-node.json"),
        include_str!("../../../../assets/models/fixtures/invalid-transform.json"),
    ] {
        let m: Value = serde_json::from_str(source).unwrap();
        assert!(validate(&m, &catalog()).is_err());
    }
}

#[test]
fn ambiguous_nodes_and_missing_model_resources_are_rejected() {
    for path in ["invalid-duplicate-node.gltf", "invalid-missing-buffer.gltf"] {
        let mut m = manifest();
        m["modelPath"] = json!(path);
        assert!(validate(&m, &catalog()).is_err());
    }
}

#[test]
fn component_can_map_to_multiple_nodes() {
    let mut m = manifest();
    m["modelPath"] = json!("two-nodes.gltf");
    let mut second = m["mappings"][0].clone();
    second["node"] = json!("second_panel");
    m["mappings"].as_array_mut().unwrap().push(second);
    assert!(validate(&m, &catalog()).is_ok());
}

#[test]
fn pinned_asset_and_mesh_geometry_are_checked() {
    let mut c = catalog();
    c["templates"][0]["template"]["assetId"] = json!("other");
    assert!(validate(&manifest(), &c).is_err());
    c["templates"][0]["template"]["assetId"] = json!("illustrative-fixture");
    assert!(validate(&manifest(), &c).is_ok());
    let mut m = manifest();
    m["modelPath"] = json!("invalid-empty-mesh.gltf");
    assert!(validate(&m, &c).is_err());
}

fn validate_model(
    model: &Value,
    binary: Option<&[u8]>,
    glb: bool,
    manifest: &Value,
) -> Result<Vec<String>, String> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "gear-life-model-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::create_dir(&dir).unwrap();
    let mut m = manifest.clone();
    m["modelPath"] = json!(if glb { "model.glb" } else { "model.gltf" });
    if glb {
        let mut json = serde_json::to_vec(model).unwrap();
        while json.len() % 4 != 0 {
            json.push(b' ');
        }
        let total = 20 + json.len() + binary.map_or(0, |b| 8 + b.len());
        let mut data = b"glTF".to_vec();
        data.extend_from_slice(&2u32.to_le_bytes());
        data.extend_from_slice(&(total as u32).to_le_bytes());
        data.extend_from_slice(&(json.len() as u32).to_le_bytes());
        data.extend_from_slice(b"JSON");
        data.extend_from_slice(&json);
        if let Some(binary) = binary {
            data.extend_from_slice(&(binary.len() as u32).to_le_bytes());
            data.extend_from_slice(b"BIN\0");
            data.extend_from_slice(binary);
        }
        std::fs::write(dir.join("model.glb"), data).unwrap();
    } else {
        std::fs::write(dir.join("model.gltf"), model.to_string()).unwrap();
        if let Some(binary) = binary {
            std::fs::write(dir.join("mesh.bin"), binary).unwrap();
        }
    }
    let catalog = Catalog::parse(&catalog().to_string()).unwrap();
    let result = ModelManifest::parse(&m.to_string())
        .unwrap()
        .validate(&catalog, &dir)
        .map(|c| c.unmapped_components);
    std::fs::remove_dir_all(dir).unwrap();
    result
}

#[test]
fn geometry_references_and_binary_ranges_are_checked() {
    let model: Value = serde_json::from_str(include_str!(
        "../../../../assets/models/fixtures/illustrative.gltf"
    ))
    .unwrap();
    let bytes = [0u8; 36];
    assert!(validate_model(&model, None, false, &manifest()).is_ok());
    let mut external = model.clone();
    external["buffers"][0]["uri"] = json!("mesh.bin");
    assert!(validate_model(&external, Some(&bytes), false, &manifest()).is_ok());
    assert!(validate_model(&external, Some(&bytes[..32]), false, &manifest()).is_err());
    assert!(validate_model(&external, None, false, &manifest()).is_err());
    let mut cases = Vec::new();
    let mut m = model.clone();
    m["accessors"][0]["bufferView"] = json!(9);
    cases.push(m);
    let mut m = model.clone();
    m["bufferViews"][0]["buffer"] = json!(9);
    cases.push(m);
    let mut m = model.clone();
    m["bufferViews"][0]["byteLength"] = json!(35);
    cases.push(m);
    let mut m = model.clone();
    m["accessors"][0]["count"] = json!(4);
    cases.push(m);
    let mut m = model.clone();
    m["accessors"][0]["componentType"] = json!(5123);
    cases.push(m);
    let mut m = model.clone();
    m["buffers"][0]["uri"] = json!("data:application/octet-stream;base64,AA==");
    cases.push(m);
    let mut m = model.clone();
    m["meshes"][0]["primitives"][0]["indices"] = json!(8);
    cases.push(m);
    let mut m = model.clone();
    m["meshes"][0]["primitives"][0]["attributes"]["NORMAL"] = json!(8);
    cases.push(m);
    for case in cases {
        assert!(
            validate_model(&case, None, false, &manifest()).is_err(),
            "{case}"
        );
    }
}

#[test]
fn glb_payload_and_indices_are_checked() {
    let mut m = manifest();
    m["modelPath"] = json!("illustrative.glb");
    assert!(validate(&m, &catalog()).is_ok());
    let mut model: Value = serde_json::from_str(include_str!(
        "../../../../assets/models/fixtures/illustrative.gltf"
    ))
    .unwrap();
    model["buffers"][0].as_object_mut().unwrap().remove("uri");
    let bytes = [0u8; 36];
    assert!(validate_model(&model, Some(&bytes), true, &manifest()).is_ok());
    assert!(validate_model(&model, None, true, &manifest()).is_err());
    assert!(validate_model(&model, Some(&bytes[..32]), true, &manifest()).is_err());
    model["buffers"][0]["byteLength"] = json!(40);
    model["bufferViews"]
        .as_array_mut()
        .unwrap()
        .push(json!({"buffer": 0, "byteOffset": 36, "byteLength": 4}));
    model["accessors"]
        .as_array_mut()
        .unwrap()
        .push(json!({"bufferView": 1, "componentType": 5121, "count": 3, "type": "SCALAR"}));
    model["meshes"][0]["primitives"][0]["indices"] = json!(1);
    let mut indexed = vec![0u8; 40];
    indexed[36..39].copy_from_slice(&[0, 1, 2]);
    assert!(validate_model(&model, Some(&indexed), true, &manifest()).is_ok());
    indexed[38] = 3;
    assert!(validate_model(&model, Some(&indexed), true, &manifest()).is_err());
    model["accessors"][1]["componentType"] = json!(5120);
    assert!(validate_model(&model, Some(&indexed), true, &manifest()).is_err());
}

#[test]
fn primitive_modes_require_complete_drawable_counts() {
    let mut model: Value = serde_json::from_str(include_str!(
        "../../../../assets/models/fixtures/illustrative.gltf"
    ))
    .unwrap();
    model["buffers"][0] = json!({"uri": "mesh.bin", "byteLength": 80});
    model["bufferViews"][0]["byteLength"] = json!(72);
    model["bufferViews"]
        .as_array_mut()
        .unwrap()
        .push(json!({"buffer": 0, "byteOffset": 72, "byteLength": 8}));
    model["accessors"]
        .as_array_mut()
        .unwrap()
        .push(json!({"bufferView": 1, "componentType": 5121, "count": 3, "type": "SCALAR"}));
    let bytes = [0u8; 80];
    let cases = [
        (None, 2, false),
        (None, 3, true),
        (None, 4, false),
        (Some(0), 1, true),
        (Some(1), 1, false),
        (Some(1), 2, true),
        (Some(1), 3, false),
        (Some(2), 1, false),
        (Some(2), 3, true),
        (Some(3), 2, true),
        (Some(4), 6, true),
        (Some(5), 2, false),
        (Some(5), 4, true),
        (Some(6), 2, false),
        (Some(6), 4, true),
        (Some(7), 3, false),
    ];
    for indexed in [false, true] {
        for (mode, count, valid) in cases {
            let mut case = model.clone();
            let primitive = &mut case["meshes"][0]["primitives"][0];
            if let Some(mode) = mode {
                primitive["mode"] = json!(mode);
            }
            if indexed {
                primitive["indices"] = json!(1);
                case["accessors"][0]["count"] = json!(6);
                case["accessors"][1]["count"] = json!(count);
            } else {
                case["accessors"][0]["count"] = json!(count);
            }
            assert_eq!(
                validate_model(&case, Some(&bytes), false, &manifest()).is_ok(),
                valid,
                "indexed={indexed}, mode={mode:?}, count={count}"
            );
        }
    }
}

#[test]
fn exported_transform_is_validated_before_comparison() {
    let mut model: Value = serde_json::from_str(include_str!(
        "../../../../assets/models/fixtures/illustrative.gltf"
    ))
    .unwrap();
    let mut m = manifest();
    m["mappings"][0]["original"]["scale"] = json!([0.000001, 1, 1]);
    model["nodes"][0]["scale"] = json!([0, 1, 1]);
    assert!(validate_model(&model, None, false, &m).is_err());
    model["nodes"][0]["scale"] = json!([0.000001, 1, 1]);
    assert!(validate_model(&model, None, false, &m).is_ok());
    model["nodes"][0]["rotation"] = json!([0, 0, 0, 1.000009]);
    assert!(validate_model(&model, None, false, &m).is_err());
}

#[test]
fn bundled_hatchback_matches_its_demo_catalog() {
    let catalog = Catalog::parse(include_str!("../../../fixtures/demo-v5.json")).unwrap();
    let manifest = ModelManifest::parse(include_str!(
        "../../../../assets/models/hatchback.manifest.json"
    ))
    .unwrap();
    let bundle = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../assets/models");
    assert_eq!(
        manifest
            .validate(&catalog, &bundle)
            .unwrap()
            .unmapped_components,
        vec!["synthetic-unmapped"]
    );
    let mut missing = manifest.clone();
    missing.model_path = "missing.glb".into();
    assert!(missing.validate(&catalog, &bundle).is_err());
    let mut broken = manifest.clone();
    broken.mappings[0].node = "missing".into();
    assert!(broken.validate(&catalog, &bundle).is_err());
}

#[test]
fn independent_fixture_manifest_matches_model_contract() {
    let manifest = ModelManifest::parse(include_str!(
        "../../../../tests/fixtures/independent.manifest.json"
    ))
    .unwrap();
    assert_eq!(manifest.model_path, "independent.glb");
    assert_eq!(manifest.mappings[0].original.position, [-1.0, 0.0, 0.0]);
    assert_eq!(manifest.mappings[1].original.position, [1.0, 0.0, 0.0]);
    assert_eq!(manifest.mappings[2].original.position, [0.0, 0.0, 1.0]);
}

#[test]
fn uno_service_manifest_matches_export_and_catalog() {
    let catalog = Catalog::parse(include_str!("../../../fixtures/demo-v6.json")).unwrap();
    let manifest = ModelManifest::parse(include_str!(
        "../../../../assets/models/uno-2003/uno-2003.manifest.json"
    ))
    .unwrap();
    let bundle = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../assets/models/uno-2003");
    assert_eq!(
        manifest
            .validate(&catalog, &bundle)
            .unwrap()
            .unmapped_components,
        vec!["synthetic-uno-coolant", "synthetic-uno-engine-oil"]
    );
    let expected = [
        ("uno_oil_filter", "synthetic-uno-oil-filter"),
        ("uno_battery", "synthetic-uno-battery"),
        ("uno_air_filter_housing", "synthetic-uno-air-filter-housing"),
        ("uno_coolant_reservoir", "synthetic-uno-coolant-reservoir"),
    ];
    assert_eq!(manifest.mappings.len(), expected.len());
    for (node, component) in expected {
        let mapping = manifest.mappings.iter().find(|m| m.node == node).unwrap();
        assert_eq!(mapping.component_ids, vec![component]);
        assert!(mapping.explosion_offset.iter().all(|v| v.is_finite()));
        assert!(mapping.explosion_offset.iter().any(|v| *v != 0.0));
    }
    let mut invalid = manifest.clone();
    invalid.asset_id = "wrong".into();
    assert!(invalid.validate(&catalog, &bundle).is_err());
    invalid = manifest.clone();
    invalid.compatible_templates[0].version += 1;
    assert!(invalid.validate(&catalog, &bundle).is_err());
    invalid = manifest.clone();
    invalid.mappings[0].node = "missing".into();
    assert!(invalid.validate(&catalog, &bundle).is_err());
    invalid = manifest.clone();
    invalid.mappings[0].original.position[0] += 0.1;
    assert!(invalid.validate(&catalog, &bundle).is_err());
}

#[test]
fn uno_v2_manifest_matches_export_and_inventory() {
    let mut catalog: Value =
        serde_json::from_str(include_str!("../../../fixtures/demo-v6.json")).unwrap();
    let templates = catalog["templates"].as_array_mut().unwrap();
    let template = templates
        .iter_mut()
        .find(|item| item["template"]["templateId"] == "synthetic-uno-mille-fire-2003")
        .unwrap();
    template["template"]["version"] = 2.into();
    template["template"]["assetId"] = "illustrative-uno-mille-fire-2003-v2".into();
    let manifest = ModelManifest::parse(include_str!(
        "../../../../assets/models/uno-2003-v2/uno-2003-v2.manifest.json"
    ))
    .unwrap();
    let components = catalog["components"].as_array_mut().unwrap();
    for item in components
        .iter_mut()
        .filter(|item| item["definition"]["templateId"] == "synthetic-uno-mille-fire-2003")
    {
        item["definition"]["templateVersion"] = 2.into();
    }
    let prototype = components
        .iter()
        .find(|item| item["definition"]["componentDefinitionId"] == "synthetic-uno-oil-filter")
        .unwrap()
        .clone();
    for mapping in &manifest.mappings {
        let id = &mapping.component_ids[0];
        if components
            .iter()
            .any(|item| item["definition"]["componentDefinitionId"] == id.as_str())
        {
            continue;
        }
        let mut item = prototype.clone();
        item["definition"]["componentDefinitionId"] = id.clone().into();
        item["definition"]["displayName"] = id.clone().into();
        item["definition"]["meshIds"] = serde_json::json!([mapping.node]);
        components.push(item);
    }
    let catalog = Catalog::parse(&catalog.to_string()).unwrap();
    let bundle =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../assets/models/uno-2003-v2");
    assert_eq!(manifest.mappings.len(), 18);
    assert_eq!(
        manifest
            .validate(&catalog, &bundle)
            .unwrap()
            .unmapped_components,
        vec!["synthetic-uno-coolant", "synthetic-uno-engine-oil"]
    );
    let mut invalid = manifest.clone();
    invalid.mappings[0].node = "missing".into();
    assert!(invalid.validate(&catalog, &bundle).is_err());
}
