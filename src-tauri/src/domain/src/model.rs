use crate::catalog::Catalog;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeSet, HashSet};
use std::path::{Component, Path};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelManifest {
    pub schema_version: u32,
    pub asset_id: String,
    pub model_path: String,
    pub compatible_templates: Vec<CompatibleTemplate>,
    pub mappings: Vec<NodeMapping>,
    pub unmapped_components: Vec<String>,
    pub provenance: ModelProvenance,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompatibleTemplate {
    pub template_id: String,
    pub version: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NodeMapping {
    pub node: String,
    pub component_ids: Vec<String>,
    pub shared_reason: Option<String>,
    pub original: Transform,
    pub explosion_offset: [f64; 3],
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Transform {
    pub position: [f64; 3],
    pub rotation: [f64; 4],
    pub scale: [f64; 3],
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelProvenance {
    pub schema_version: u32,
    pub creator: String,
    pub origin: String,
    pub production_method: String,
    pub rights: ModelRights,
    pub alterations: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelRights {
    pub kind: RightsKind,
    pub details: String,
    pub attribution: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RightsKind {
    Owned,
    ThirdPartyLicense,
    OwnershipUnspecified,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ModelCoverage {
    pub unmapped_components: Vec<String>,
}

fn present(s: &str) -> bool {
    !s.trim().is_empty()
}

fn local_file(base: &Path, path: &str) -> Result<std::path::PathBuf, String> {
    let relative = Path::new(path);
    if !present(path)
        || relative
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("invalid local asset path: {path}"));
    }
    let root = base.canonicalize().map_err(|e| e.to_string())?;
    let file = root
        .join(relative)
        .canonicalize()
        .map_err(|e| format!("missing asset file {path}: {e}"))?;
    if !file.starts_with(&root) || !file.is_file() {
        return Err(format!("asset path escapes bundle: {path}"));
    }
    Ok(file)
}

fn read_model(base: &Path, path: &str) -> Result<Value, String> {
    let file = local_file(base, path)?;
    let data = std::fs::read(&file).map_err(|e| e.to_string())?;
    let json = match file.extension().and_then(|s| s.to_str()) {
        Some("gltf") => data.as_slice(),
        Some("glb") => {
            if data.len() < 20
                || &data[0..4] != b"glTF"
                || u32::from_le_bytes(data[4..8].try_into().unwrap()) != 2
                || u32::from_le_bytes(data[8..12].try_into().unwrap()) as usize != data.len()
                || &data[16..20] != b"JSON"
            {
                return Err("invalid GLB header".into());
            }
            let length = u32::from_le_bytes(data[12..16].try_into().unwrap()) as usize;
            data.get(20..20 + length).ok_or("invalid GLB JSON chunk")?
        }
        _ => return Err("model must be glTF or GLB".into()),
    };
    let model: Value =
        serde_json::from_slice(json).map_err(|e| format!("invalid model JSON: {e}"))?;
    if model.pointer("/asset/version").and_then(Value::as_str) != Some("2.0") {
        return Err("model must use glTF 2.0".into());
    }
    for collection in ["buffers", "images"] {
        if let Some(items) = model.get(collection).and_then(Value::as_array) {
            for item in items {
                if let Some(uri) = item.get("uri").and_then(Value::as_str) {
                    if !uri.starts_with("data:") {
                        let parent = file.parent().ok_or("model has no parent")?;
                        local_file(parent, uri)?;
                    }
                }
            }
        }
    }
    Ok(model)
}

fn vector<const N: usize>(value: Option<&Value>, default: [f64; N]) -> Result<[f64; N], String> {
    let Some(value) = value else {
        return Ok(default);
    };
    let values = value.as_array().ok_or("invalid node transform")?;
    if values.len() != N {
        return Err("invalid node transform length".into());
    }
    let mut result = [0.0; N];
    for (i, value) in values.iter().enumerate() {
        result[i] = value
            .as_f64()
            .filter(|n| n.is_finite())
            .ok_or("invalid node transform value")?;
    }
    Ok(result)
}

fn close(a: &[f64], b: &[f64]) -> bool {
    a.iter().zip(b).all(|(a, b)| (a - b).abs() <= 0.00001)
}

fn displayable_mesh(mesh: &Value, model: &Value) -> bool {
    let Some(accessors) = model.get("accessors").and_then(Value::as_array) else {
        return false;
    };
    mesh.get("primitives")
        .and_then(Value::as_array)
        .is_some_and(|primitives| {
            !primitives.is_empty()
                && primitives.iter().all(|primitive| {
                    primitive
                        .pointer("/attributes/POSITION")
                        .and_then(Value::as_u64)
                        .and_then(|i| accessors.get(i as usize))
                        .is_some_and(|accessor| {
                            accessor.get("type").and_then(Value::as_str) == Some("VEC3")
                                && accessor
                                    .get("count")
                                    .and_then(Value::as_u64)
                                    .is_some_and(|count| count > 0)
                        })
                })
        })
}

impl ModelManifest {
    pub fn parse(json: &str) -> Result<Self, String> {
        serde_json::from_str(json).map_err(|e| format!("invalid manifest: {e}"))
    }

    pub fn validate(&self, catalog: &Catalog, bundle: &Path) -> Result<ModelCoverage, String> {
        catalog.validate()?;
        let p = &self.provenance;
        if self.schema_version != 1
            || !present(&self.asset_id)
            || p.schema_version != 1
            || !present(&p.creator)
            || !present(&p.origin)
            || !present(&p.production_method)
            || !present(&p.rights.details)
            || !present(&p.rights.attribution)
            || p.alterations.iter().any(|s| !present(s))
        {
            return Err("invalid manifest identity or provenance".into());
        }
        if self.compatible_templates.is_empty() {
            return Err("no compatible templates".into());
        }
        let mut templates = HashSet::new();
        let mut expected = BTreeSet::new();
        for compatible in &self.compatible_templates {
            if !templates.insert((&compatible.template_id, compatible.version))
                || !catalog.templates.iter().any(|t| {
                    t.template.template_id.0 == compatible.template_id
                        && t.template.version.get() == compatible.version
                })
            {
                return Err(format!(
                    "unknown or duplicate template: {}",
                    compatible.template_id
                ));
            }
            let template = catalog
                .templates
                .iter()
                .find(|t| {
                    t.template.template_id.0 == compatible.template_id
                        && t.template.version.get() == compatible.version
                })
                .unwrap();
            if template
                .template
                .asset_id
                .as_ref()
                .is_some_and(|id| id.0 != self.asset_id)
            {
                return Err(format!(
                    "template asset mismatch: {}",
                    compatible.template_id
                ));
            }
            for component in &catalog.components {
                let d = &component.definition;
                if d.template_id.0 == compatible.template_id
                    && d.template_version.get() == compatible.version
                {
                    expected.insert(d.component_definition_id.0.clone());
                }
            }
        }
        let model = read_model(bundle, &self.model_path)?;
        let nodes = model
            .get("nodes")
            .and_then(Value::as_array)
            .ok_or("model has no nodes")?;
        let meshes = model
            .get("meshes")
            .and_then(Value::as_array)
            .ok_or("model has no meshes")?;
        let scene_index = model
            .get("scene")
            .and_then(Value::as_u64)
            .ok_or("model has no default scene")? as usize;
        let roots = model
            .get("scenes")
            .and_then(Value::as_array)
            .and_then(|s| s.get(scene_index))
            .and_then(|s| s.get("nodes"))
            .and_then(Value::as_array)
            .ok_or("model has no scene roots")?;
        let mut mapped = HashSet::new();
        let mut mapped_nodes = HashSet::new();
        for mapping in &self.mappings {
            if !present(&mapping.node)
                || !mapped_nodes.insert(&mapping.node)
                || mapping.component_ids.is_empty()
            {
                return Err("empty or duplicate node mapping".into());
            }
            if mapping.component_ids.len() > 1
                && !mapping.shared_reason.as_deref().is_some_and(present)
            {
                return Err(format!("shared node {} requires a reason", mapping.node));
            }
            if mapping.component_ids.len() == 1 && mapping.shared_reason.is_some() {
                return Err("shared reason requires multiple components".into());
            }
            let mut node_components = HashSet::new();
            for id in &mapping.component_ids {
                if !expected.contains(id) || !node_components.insert(id) {
                    return Err(format!("unknown or duplicate component mapping: {id}"));
                }
                mapped.insert(id.clone());
            }
            let matches: Vec<_> = nodes
                .iter()
                .enumerate()
                .filter(|(_, n)| n.get("name").and_then(Value::as_str) == Some(&mapping.node))
                .collect();
            if matches.len() != 1 {
                return Err(format!("missing or ambiguous node: {}", mapping.node));
            }
            let (index, node) = matches[0];
            if !roots.iter().any(|v| v.as_u64() == Some(index as u64))
                || nodes.iter().any(|n| {
                    n.get("children")
                        .and_then(Value::as_array)
                        .is_some_and(|c| c.iter().any(|v| v.as_u64() == Some(index as u64)))
                })
                || node.get("matrix").is_some()
                || node
                    .get("mesh")
                    .and_then(Value::as_u64)
                    .and_then(|i| meshes.get(i as usize))
                    .is_none_or(|mesh| !displayable_mesh(mesh, &model))
            {
                return Err(format!(
                    "mapped node must be a root mesh with TRS: {}",
                    mapping.node
                ));
            }
            let t = &mapping.original;
            let all = t
                .position
                .iter()
                .chain(&t.rotation)
                .chain(&t.scale)
                .chain(&mapping.explosion_offset);
            let norm: f64 = t.rotation.iter().map(|n| n * n).sum();
            if !all.into_iter().all(|n| n.is_finite())
                || (norm - 1.0).abs() > 0.00001
                || t.scale.iter().any(|n| *n <= 0.0)
            {
                return Err(format!("invalid transform: {}", mapping.node));
            }
            if !close(&t.position, &vector(node.get("translation"), [0.0; 3])?)
                || !close(
                    &t.rotation,
                    &vector(node.get("rotation"), [0.0, 0.0, 0.0, 1.0])?,
                )
                || !close(&t.scale, &vector(node.get("scale"), [1.0; 3])?)
            {
                return Err(format!(
                    "original transform differs from node: {}",
                    mapping.node
                ));
            }
        }
        let missing: BTreeSet<_> = expected
            .into_iter()
            .filter(|id| !mapped.contains(id))
            .collect();
        let declared: BTreeSet<_> = self.unmapped_components.iter().cloned().collect();
        if declared.len() != self.unmapped_components.len() || declared != missing {
            return Err(format!(
                "unmapped components must be declared exactly: {}",
                missing.iter().cloned().collect::<Vec<_>>().join(", ")
            ));
        }
        Ok(ModelCoverage {
            unmapped_components: missing.into_iter().collect(),
        })
    }
}
