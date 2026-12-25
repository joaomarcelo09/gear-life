use crate::{
    ActionType, ComponentDefinition, EvidenceClass, ReferenceRule, ReviewStatus, Source, Strategy,
    UsageProfile, VehicleTemplate, Version,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Catalog {
    pub schema_version: Version,
    pub catalog_id: String,
    pub provenance: Provenance,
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Provenance {
    Synthetic,
    Production,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum EvidencePurpose {
    Applicability,
    OfficialSchedule,
    TechnicalLifespan,
    OfficialInspection,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VehicleIdentity {
    pub make: String,
    pub model: String,
    pub model_year: u16,
    pub engine: String,
    pub body: String,
    pub market: String,
    pub variant: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogSource {
    pub source: Source,
    pub provenance: Provenance,
    pub purpose: EvidencePurpose,
    pub vehicle: VehicleIdentity,
    pub component_id: Option<crate::ComponentDefinitionId>,
    pub usage_profile: Option<UsageProfile>,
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
                || s.url_or_document_id != s.url_or_document_id.trim()
                || s.section_or_page
                    .as_deref()
                    .is_some_and(|value| value != value.trim())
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
            if rule.strategy == Strategy::Inspection
                && rule
                    .reset_actions
                    .iter()
                    .any(|action| *action != ActionType::Inspection)
            {
                return fail("inspection rule has non-inspection reset action");
            }
            let numerical = rule.interval_km.is_some() || rule.interval_months.is_some();
            if numerical
                && !matches!(
                    rule.strategy,
                    Strategy::OfficialInterval
                        | Strategy::TheoreticalLifespan
                        | Strategy::Inspection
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
        if self.catalog_id != previous.catalog_id || self.provenance != previous.provenance {
            return fail("catalog identity differs");
        }
        if self.version < previous.version || (self.version == previous.version && self != previous)
        {
            return fail("immutable catalog version conflict");
        }
        if previous.templates.iter().any(|old| {
            !self
                .templates
                .iter()
                .any(|item| item.template.template_id == old.template.template_id)
        }) || previous.components.iter().any(|old| {
            !self.components.iter().any(|item| {
                item.definition.component_definition_id == old.definition.component_definition_id
            })
        }) || previous
            .rules
            .iter()
            .any(|old| !self.rules.iter().any(|item| item.rule_id == old.rule_id))
            || previous.sources.iter().any(|old| {
                !self
                    .sources
                    .iter()
                    .any(|item| item.source.source_id == old.source.source_id)
            })
        {
            return fail("catalog records cannot be removed");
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
        if self.provenance != Provenance::Production {
            return fail("synthetic catalog cannot be activated");
        }
        let template = self
            .templates
            .iter()
            .find(|t| &t.template.template_id == template_id)
            .ok_or("unknown template")?;
        if template.template.review_status != ReviewStatus::Verified
            || !reviewed_sources(
                &template.source_ids,
                &self.sources,
                &template.template,
                None,
            )
        {
            return fail("template lacks reviewed applicability evidence");
        }
        for component in self
            .components
            .iter()
            .filter(|c| &c.definition.template_id == template_id)
        {
            if !reviewed_sources(
                &component.source_ids,
                &self.sources,
                &template.template,
                Some(&component.definition.component_definition_id),
            ) {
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
                                | (Strategy::Inspection, EvidenceClass::Official)
                        )
                        || !source_complete(source)
                        || !source_matches_vehicle(source, &template.template)
                        || source.component_id.as_ref()
                            != Some(&component.definition.component_definition_id)
                        || source.usage_profile != Some(rule.usage_profile)
                        || source.purpose
                            != match rule.strategy {
                                Strategy::OfficialInterval => EvidencePurpose::OfficialSchedule,
                                Strategy::TheoreticalLifespan => EvidencePurpose::TechnicalLifespan,
                                Strategy::Inspection => EvidencePurpose::OfficialInspection,
                                Strategy::Unknown => return fail("unknown numerical strategy"),
                            }
                    {
                        return fail("numerical rule lacks reviewed evidence");
                    }
                    if rule.usage_profile == UsageProfile::Severe
                        && self
                            .rules
                            .iter()
                            .filter(|other| {
                                other.component_definition_id == rule.component_definition_id
                                    && other.usage_profile == UsageProfile::Normal
                            })
                            .filter_map(|other| other.source_id.as_ref())
                            .filter_map(|id| {
                                self.sources.iter().find(|s| &s.source.source_id == id)
                            })
                            .any(|normal| {
                                normal.source.url_or_document_id == source.source.url_or_document_id
                                    && normal.source.section_or_page
                                        == source.source.section_or_page
                            })
                    {
                        return fail("severe rule lacks independent evidence");
                    }
                    if rule.usage_profile == UsageProfile::Severe
                        && (source
                            .source
                            .conditions
                            .as_deref()
                            .is_none_or(|s| !nonempty(s))
                            || rule.conditions.as_deref().is_none_or(|s| !nonempty(s)))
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
    source.provenance == Provenance::Production
        && source
            .source
            .section_or_page
            .as_deref()
            .is_some_and(nonempty)
        && source.source.variant.as_deref().is_some_and(nonempty)
        && matches!(
            source.source.evidence_class,
            EvidenceClass::Official | EvidenceClass::TechnicalEstimate
        )
}

fn source_matches_vehicle(source: &CatalogSource, template: &VehicleTemplate) -> bool {
    let vehicle = &source.vehicle;
    vehicle.make == template.make
        && vehicle.model == template.model
        && vehicle.model_year == template.model_year
        && vehicle.engine == template.engine
        && vehicle.body == template.body
        && vehicle.market == template.market
        && vehicle.variant == template.variant
        && source.source.variant.as_deref() == Some(template.variant.as_str())
}

fn reviewed_sources(
    ids: &[crate::SourceId],
    sources: &[CatalogSource],
    template: &VehicleTemplate,
    component_id: Option<&crate::ComponentDefinitionId>,
) -> bool {
    !ids.is_empty()
        && ids.iter().all(|id| {
            sources.iter().any(|s| {
                s.source.source_id == *id
                    && s.source.review_status == ReviewStatus::Verified
                    && s.purpose == EvidencePurpose::Applicability
                    && s.component_id.as_ref() == component_id
                    && s.usage_profile.is_none()
                    && source_matches_vehicle(s, template)
                    && source_complete(s)
            })
        })
}
