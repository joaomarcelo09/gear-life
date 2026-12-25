use crate::{
    ComponentDefinition, EvidenceClass, ReferenceRule, ReviewStatus, Source, Strategy,
    UsageProfile, VehicleTemplate, Version,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Catalog {
    pub schema_version: Version,
    pub catalog_id: String,
    pub version: Version,
    pub templates: Vec<CatalogTemplate>,
    pub components: Vec<CatalogComponent>,
    pub rules: Vec<ReferenceRule>,
    pub sources: Vec<CatalogSource>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogTemplate {
    pub template: VehicleTemplate,
    pub source_ids: Vec<crate::SourceId>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogComponent {
    pub definition: ComponentDefinition,
    pub source_ids: Vec<crate::SourceId>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogSource {
    pub source: Source,
    pub publisher: Option<String>,
    pub applicability: String,
    pub interpretation: String,
    pub limitations: String,
}

fn nonempty(value: &str) -> bool {
    !value.trim().is_empty()
}
fn fail(message: impl Into<String>) -> Result<(), String> {
    Err(message.into())
}

impl Catalog {
    pub fn parse(json: &str) -> Result<Self, String> {
        let value: serde_json::Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
        let rules = value
            .get("rules")
            .and_then(|v| v.as_array())
            .ok_or("rules must be an array")?;
        for rule in rules {
            for field in ["intervalKm", "intervalMonths"] {
                if rule.get(field).is_none() {
                    return Err(format!("missing explicit {field}"));
                }
            }
        }
        let catalog: Self = serde_json::from_value(value).map_err(|e| e.to_string())?;
        catalog.validate()?;
        Ok(catalog)
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.schema_version.get() != 1 || !nonempty(&self.catalog_id) {
            return fail("invalid catalog identity or schema version");
        }
        let mut templates = HashMap::new();
        let mut components = HashMap::new();
        let mut sources = HashMap::new();
        let mut rules = HashSet::new();
        for item in &self.sources {
            let s = &item.source;
            if !nonempty(&s.source_id.0)
                || !nonempty(&s.title)
                || !nonempty(&s.url_or_document_id)
                || !nonempty(&item.applicability)
                || !nonempty(&item.interpretation)
                || !nonempty(&item.limitations)
                || sources.insert(&s.source_id.0, item).is_some()
            {
                return fail("invalid or duplicate source");
            }
        }
        for item in &self.templates {
            let t = &item.template;
            if !nonempty(&t.template_id.0)
                || [&t.make, &t.model, &t.engine, &t.body, &t.market, &t.variant]
                    .iter()
                    .any(|s| !nonempty(s))
                || t.model_year == 0
                || templates.insert(&t.template_id.0, item).is_some()
            {
                return fail("invalid or duplicate template");
            }
            check_sources(&item.source_ids, &sources)?;
        }
        for item in &self.components {
            let c = &item.definition;
            if !nonempty(&c.component_definition_id.0)
                || !nonempty(&c.system)
                || !nonempty(&c.display_name)
                || !nonempty(&c.applicability)
                || components
                    .insert(&c.component_definition_id.0, item)
                    .is_some()
            {
                return fail("invalid or duplicate component");
            }
            let template = templates
                .get(&c.template_id.0)
                .ok_or("unknown component template")?;
            if template.template.version != c.template_version {
                return fail("conflicting template version");
            }
            check_sources(&item.source_ids, &sources)?;
        }
        for item in &self.components {
            let mut seen = HashSet::new();
            let mut current = item;
            while let Some(parent) = &current.definition.parent_id {
                if !seen.insert(&current.definition.component_definition_id.0) {
                    return fail("component hierarchy cycle");
                }
                current = components
                    .get(&parent.0)
                    .ok_or("unknown parent component")?;
                if current.definition.template_id != item.definition.template_id
                    || current.definition.template_version != item.definition.template_version
                {
                    return fail("parent belongs to another template");
                }
            }
        }
        let mut profiles = HashSet::new();
        for rule in &self.rules {
            if !nonempty(&rule.rule_id.0) || !rules.insert(&rule.rule_id.0) {
                return fail("invalid or duplicate rule");
            }
            if !components.contains_key(&rule.component_definition_id.0) {
                return fail("unknown rule component");
            }
            if rule.usage_profile == UsageProfile::Unknown {
                return fail("rule profile must be normal or severe");
            }
            let profile = match rule.usage_profile {
                UsageProfile::Normal => 0,
                UsageProfile::Severe => 1,
                UsageProfile::Unknown => unreachable!(),
            };
            if !profiles.insert((&rule.component_definition_id.0, profile)) {
                return fail("duplicate component profile");
            }
            if rule.usage_profile == UsageProfile::Severe
                && rule.source_id.is_some()
                && self.rules.iter().any(|other| {
                    other.component_definition_id == rule.component_definition_id
                        && other.usage_profile == UsageProfile::Normal
                        && other.source_id == rule.source_id
                })
            {
                return fail("profiles require separate sources");
            }
            if let Some(id) = &rule.source_id {
                let source = sources.get(&id.0).ok_or("unknown rule source")?;
                if source.source.evidence_class != rule.evidence_class {
                    return fail("conflicting evidence class");
                }
            }
            let numerical = rule.interval_km.is_some() || rule.interval_months.is_some();
            if numerical
                && !matches!(
                    rule.strategy,
                    Strategy::OfficialInterval | Strategy::TheoreticalLifespan
                )
            {
                return fail("interval conflicts with strategy");
            }
        }
        Ok(())
    }

    pub fn validate_successor(&self, previous: &Self) -> Result<(), String> {
        self.validate()?;
        previous.validate()?;
        if self.catalog_id != previous.catalog_id {
            return fail("catalog identity differs");
        }
        if self.version < previous.version || (self.version == previous.version && self != previous)
        {
            return fail("immutable catalog version conflict");
        }
        for item in &self.templates {
            if let Some(old) = previous
                .templates
                .iter()
                .find(|old| old.template.template_id == item.template.template_id)
            {
                if item.template.version < old.template.version
                    || (item.template.version == old.template.version && item != old)
                {
                    return fail("immutable template version conflict");
                }
            }
        }
        for item in &self.sources {
            if let Some(old) = previous
                .sources
                .iter()
                .find(|old| old.source.source_id == item.source.source_id)
            {
                if item != old {
                    return fail("immutable source conflict");
                }
            }
        }
        for item in &self.components {
            if let Some(old) = previous.components.iter().find(|old| {
                old.definition.component_definition_id == item.definition.component_definition_id
            }) {
                if item.definition.template_version < old.definition.template_version
                    || (item.definition.template_version == old.definition.template_version
                        && item != old)
                {
                    return fail("immutable component conflict");
                }
            }
        }
        for rule in &self.rules {
            if let Some(old) = previous
                .rules
                .iter()
                .find(|old| old.rule_id == rule.rule_id)
            {
                if rule.version < old.version || (rule.version == old.version && rule != old) {
                    return fail("immutable rule version conflict");
                }
            }
        }
        Ok(())
    }

    pub fn production_eligible(&self, template_id: &crate::TemplateId) -> Result<(), String> {
        self.validate()?;
        let template = self
            .templates
            .iter()
            .find(|t| &t.template.template_id == template_id)
            .ok_or("unknown template")?;
        if template.template.review_status != ReviewStatus::Verified
            || !reviewed_sources(&template.source_ids, &self.sources)
        {
            return fail("template lacks reviewed applicability evidence");
        }
        for component in self
            .components
            .iter()
            .filter(|c| &c.definition.template_id == template_id)
        {
            if !reviewed_sources(&component.source_ids, &self.sources) {
                return fail("component lacks reviewed applicability evidence");
            }
            for rule in self.rules.iter().filter(|r| {
                r.component_definition_id == component.definition.component_definition_id
            }) {
                if rule.interval_km.is_some() || rule.interval_months.is_some() {
                    let source = rule
                        .source_id
                        .as_ref()
                        .and_then(|id| self.sources.iter().find(|s| s.source.source_id == *id))
                        .ok_or("numerical rule lacks source")?;
                    if rule.review_status != ReviewStatus::Verified
                        || source.source.review_status != ReviewStatus::Verified
                        || !matches!(
                            (rule.strategy, rule.evidence_class),
                            (Strategy::OfficialInterval, EvidenceClass::Official)
                                | (
                                    Strategy::TheoreticalLifespan,
                                    EvidenceClass::TechnicalEstimate
                                )
                        )
                        || !source_complete(source)
                    {
                        return fail("numerical rule lacks reviewed evidence");
                    }
                    if rule.usage_profile == UsageProfile::Severe
                        && (source
                            .source
                            .conditions
                            .as_deref()
                            .map_or(true, |s| !nonempty(s))
                            || rule.conditions.as_deref().map_or(true, |s| !nonempty(s)))
                    {
                        return fail("severe rule lacks conditions");
                    }
                }
            }
        }
        Ok(())
    }
}

fn check_sources(
    ids: &[crate::SourceId],
    sources: &HashMap<&String, &CatalogSource>,
) -> Result<(), String> {
    let mut seen = HashSet::new();
    for id in ids {
        if !seen.insert(&id.0) || !sources.contains_key(&id.0) {
            return fail("duplicate or unknown source reference");
        }
    }
    Ok(())
}

fn source_complete(source: &CatalogSource) -> bool {
    source
        .source
        .section_or_page
        .as_deref()
        .map_or(false, nonempty)
        && source.source.variant.as_deref().map_or(false, nonempty)
        && matches!(
            source.source.evidence_class,
            EvidenceClass::Official | EvidenceClass::TechnicalEstimate
        )
}

fn reviewed_sources(ids: &[crate::SourceId], sources: &[CatalogSource]) -> bool {
    !ids.is_empty()
        && ids.iter().all(|id| {
            sources.iter().any(|s| {
                s.source.source_id == *id
                    && s.source.review_status == ReviewStatus::Verified
                    && source_complete(s)
            })
        })
}
