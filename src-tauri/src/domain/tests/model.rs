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
