use gear_life_domain::{catalog::Catalog, TemplateId};
use serde_json::{json, Value};

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/catalog/valid.json")).unwrap()
}

fn parse(value: &Value) -> Result<Catalog, String> {
    Catalog::parse(&value.to_string())
}

#[test]
fn synthetic_catalog_is_structural_but_not_production_evidence() {
    let catalog = parse(&fixture()).unwrap();
    assert!(catalog
        .production_eligible(&TemplateId("template".into()))
        .is_err());
    assert!(catalog
        .rules
        .iter()
        .all(|r| r.interval_km.is_none() && r.interval_months.is_none()));
}

#[test]
fn invalid_fixtures_are_rejected() {
    let mut cases = Vec::new();
    let mut v = fixture();
    let component = v["components"][0].clone();
    v["components"].as_array_mut().unwrap().push(component);
    cases.push(v);
    let mut v = fixture();
    v["components"][0]["definition"]["parentId"] = json!("component");
    cases.push(v);
    let mut v = fixture();
    v["components"][0]["definition"]["parentId"] = json!("missing");
    cases.push(v);
    let mut v = fixture();
    v["components"][0]["definition"]["templateVersion"] = json!(2);
    cases.push(v);
    let mut v = fixture();
    v["rules"][0]["intervalKm"] = json!(0);
    cases.push(v);
    let mut v = fixture();
    v["rules"][0].as_object_mut().unwrap().remove("intervalKm");
    cases.push(v);
    let mut v = fixture();
    v["rules"][0]["sourceId"] = json!("missing");
    cases.push(v);
    let mut v = fixture();
    v["rules"][1]["usageProfile"] = json!("NORMAL");
    cases.push(v);
    let mut v = fixture();
    v["rules"][1]["usageProfile"] = json!("UNKNOWN");
    cases.push(v);
    for value in cases {
        assert!(parse(&value).is_err(), "{value}");
    }
}

#[test]
fn versions_are_immutable() {
    let original = parse(&fixture()).unwrap();
    let mut value = fixture();
    value["templates"][0]["template"]["make"] = json!("Changed");
    let changed = parse(&value).unwrap();
    assert!(changed.validate_successor(&original).is_err());
    value["version"] = json!(2);
    assert!(parse(&value)
        .unwrap()
        .validate_successor(&original)
        .is_err());
    value["templates"][0]["template"]["version"] = json!(2);
    value["components"][0]["definition"]["templateVersion"] = json!(2);
    assert!(parse(&value).unwrap().validate_successor(&original).is_ok());
}

fn source(id: &str, purpose: &str, component: Value, profile: Value) -> Value {
    json!({ "source": {"sourceId":id, "title":"Test", "urlOrDocumentId":id, "sectionOrPage":"Example", "variant":"Example", "conditions":"Example", "retrievedOn":"2024-01-01", "evidenceClass":"OFFICIAL", "reviewStatus":"VERIFIED", "notes":null}, "provenance":"PRODUCTION", "purpose":purpose, "vehicle":{"make":"Example", "model":"Example", "modelYear":2000, "engine":"Example", "body":"Example", "market":"Example", "variant":"Example"}, "componentId":component, "usageProfile":profile, "publisher":null, "applicability":"Example", "interpretation":"Example", "limitations":"Test only" })
}

fn reviewed_fixture() -> Value {
    let mut v = fixture();
    v["provenance"] = json!("PRODUCTION");
    v["sources"] = json!([
        source("vehicle", "APPLICABILITY", Value::Null, Value::Null),
        source(
            "component",
            "APPLICABILITY",
            json!("component"),
            Value::Null
        )
    ]);
    v["templates"][0]["template"]["reviewStatus"] = json!("VERIFIED");
    v["templates"][0]["sourceIds"] = json!(["vehicle"]);
    v["components"][0]["sourceIds"] = json!(["component"]);
    v
}

fn eligible(v: &Value) -> bool {
    parse(v)
        .unwrap()
        .production_eligible(&TemplateId("template".into()))
        .is_ok()
}

#[test]
fn activation_binds_applicability_and_provenance() {
    let v = reviewed_fixture();
    assert!(eligible(&v));
    let mut bad = v.clone();
    bad["provenance"] = json!("SYNTHETIC");
    assert!(!eligible(&bad));
    for index in 0..2 {
        let mut bad = v.clone();
        bad["sources"][index]["provenance"] = json!("SYNTHETIC");
        assert!(!eligible(&bad));
        let mut bad = v.clone();
        bad["sources"][index]["vehicle"]["modelYear"] = json!(2001);
        assert!(!eligible(&bad));
    }
    let mut bad = v.clone();
    bad["sources"][1]["componentId"] = json!("other");
    assert!(!eligible(&bad));
    bad["sources"][1]["componentId"] = Value::Null;
    assert!(!eligible(&bad));
}

#[test]
fn activation_requires_purpose_profile_and_independent_evidence() {
    let mut v = reviewed_fixture();
    v["rules"][0]["strategy"] = json!("OFFICIAL_INTERVAL");
    v["rules"][0]["intervalKm"] = json!(100);
    v["rules"][0]["sourceId"] = json!("component");
    v["rules"][0]["evidenceClass"] = json!("OFFICIAL");
    v["rules"][0]["reviewStatus"] = json!("VERIFIED");
    assert!(!eligible(&v));
    v["sources"].as_array_mut().unwrap().push(source(
        "schedule",
        "OFFICIAL_SCHEDULE",
        json!("component"),
        json!("NORMAL"),
    ));
    v["rules"][0]["sourceId"] = json!("schedule");
    assert!(eligible(&v));
    for (field, value) in [
        ("componentId", json!("other")),
        ("usageProfile", json!("SEVERE")),
        ("provenance", json!("SYNTHETIC")),
    ] {
        let mut bad = v.clone();
        bad["sources"][2][field] = value;
        assert!(!eligible(&bad));
    }
    v["rules"][1] = v["rules"][0].clone();
    v["rules"][1]["ruleId"] = json!("severe");
    v["rules"][1]["usageProfile"] = json!("SEVERE");
    v["rules"][1]["conditions"] = json!("Severe conditions");
    let mut severe = source(
        "severe-schedule",
        "OFFICIAL_SCHEDULE",
        json!("component"),
        json!("SEVERE"),
    );
    severe["source"]["urlOrDocumentId"] = json!("schedule");
    v["sources"].as_array_mut().unwrap().push(severe);
    v["rules"][1]["sourceId"] = json!("severe-schedule");
    assert!(!eligible(&v));
    for field in ["urlOrDocumentId", "sectionOrPage"] {
        for index in [2, 3] {
            for whitespace in [" ", "\t"] {
                let mut bad = v.clone();
                let citation = bad["sources"][index]["source"][field].as_str().unwrap();
                bad["sources"][index]["source"][field] =
                    json!(format!("{whitespace}{citation}{whitespace}"));
                assert!(parse(&bad).is_err());
            }
        }
    }
    v["sources"][3]["source"]["sectionOrPage"] = json!("Severe schedule");
    assert!(eligible(&v));
    v["sources"][3]["source"]["urlOrDocumentId"] = json!("different document");
    v["sources"][3]["source"]["sectionOrPage"] = json!("Example");
    assert!(eligible(&v));
}

#[test]
fn official_inspection_intervals_are_separately_sourced() {
    let mut v = reviewed_fixture();
    v["rules"][0]["strategy"] = json!("INSPECTION");
    v["rules"][0]["intervalMonths"] = json!(12);
    v["rules"][0]["sourceId"] = json!("inspection");
    v["rules"][0]["evidenceClass"] = json!("OFFICIAL");
    v["rules"][0]["reviewStatus"] = json!("VERIFIED");
    v["sources"].as_array_mut().unwrap().push(source(
        "inspection",
        "OFFICIAL_INSPECTION",
        json!("component"),
        json!("NORMAL"),
    ));
    assert!(eligible(&v));
    let mut bad = v.clone();
    bad["rules"][0]["resetActions"] = json!(["REPLACEMENT"]);
    assert!(parse(&bad).is_err());
    v["sources"][2]["purpose"] = json!("OFFICIAL_SCHEDULE");
    assert!(!eligible(&v));
    v["rules"][0]["intervalMonths"] = Value::Null;
    v["rules"][0]["sourceId"] = Value::Null;
    assert!(eligible(&v));
}

#[test]
fn successor_cannot_remove_identities() {
    let mut v = reviewed_fixture();
    let original = parse(&v).unwrap();
    v["version"] = json!(2);
    for field in ["rules", "sources", "components", "templates"] {
        let mut removed = v.clone();
        match field {
            "sources" => {
                removed["templates"][0]["sourceIds"] = json!([]);
                removed["components"][0]["sourceIds"] = json!([]);
            }
            "components" => removed["rules"] = json!([]),
            "templates" => {
                removed["components"] = json!([]);
                removed["rules"] = json!([]);
            }
            _ => (),
        }
        removed[field] = json!([]);
        assert!(
            parse(&removed)
                .unwrap()
                .validate_successor(&original)
                .is_err(),
            "{field}"
        );
    }
}

#[test]
fn uno_demo_is_an_immutable_successor_without_rules() {
    let next = Catalog::parse(include_str!("../../../fixtures/demo-v6.json")).unwrap();
    for previous in [
        include_str!("../../../fixtures/demo.json"),
        include_str!("../../../fixtures/demo-v2.json"),
        include_str!("../../../fixtures/demo-v3.json"),
        include_str!("../../../fixtures/demo-v4.json"),
        include_str!("../../../fixtures/demo-v5.json"),
    ] {
        next.validate_successor(&Catalog::parse(previous).unwrap())
            .unwrap();
    }
    let uno = TemplateId("synthetic-uno-mille-fire-2003".into());
    assert!(next.production_eligible(&uno).is_err());
    let components: Vec<_> = next
        .components
        .iter()
        .filter(|item| item.definition.template_id == uno)
        .collect();
    assert_eq!(components.len(), 6);
    let template = next
        .templates
        .iter()
        .find(|item| item.template.template_id == uno)
        .unwrap();
    assert_eq!(
        template.template.asset_id.as_ref().unwrap().0,
        "illustrative-uno-mille-fire-2003"
    );
    for id in [
        "synthetic-uno-oil-filter",
        "synthetic-uno-battery",
        "synthetic-uno-air-filter-housing",
        "synthetic-uno-coolant-reservoir",
        "synthetic-uno-engine-oil",
        "synthetic-uno-coolant",
    ] {
        assert!(components
            .iter()
            .any(|item| item.definition.component_definition_id.0 == id));
    }
    for component in components {
        assert!(component.definition.position.is_none());
        assert!(component.definition.mesh_ids.is_empty());
        assert!(!next.rules.iter().any(
            |rule| rule.component_definition_id == component.definition.component_definition_id
        ));
    }
}

#[test]
fn expanded_uno_inventory_is_a_successor_without_rules() {
    let next = Catalog::parse(include_str!("../../../fixtures/demo-v7.json")).unwrap();
    for previous in [
        include_str!("../../../fixtures/demo.json"),
        include_str!("../../../fixtures/demo-v2.json"),
        include_str!("../../../fixtures/demo-v3.json"),
        include_str!("../../../fixtures/demo-v4.json"),
        include_str!("../../../fixtures/demo-v5.json"),
        include_str!("../../../fixtures/demo-v6.json"),
    ] {
        next.validate_successor(&Catalog::parse(previous).unwrap())
            .unwrap();
    }
    let uno = TemplateId("synthetic-uno-mille-fire-2003".into());
    assert!(next.production_eligible(&uno).is_err());
    let components: Vec<_> = next
        .components
        .iter()
        .filter(|item| item.definition.template_id == uno)
        .collect();
    assert_eq!(components.len(), 20);
    let ids: std::collections::HashSet<_> = components
        .iter()
        .map(|item| &item.definition.component_definition_id)
        .collect();
    assert_eq!(ids.len(), 20);
    let meshes: std::collections::HashSet<_> = components
        .iter()
        .flat_map(|item| &item.definition.mesh_ids)
        .collect();
    assert_eq!(meshes.len(), 18);
    assert_eq!(
        components
            .iter()
            .filter(|item| item.definition.mesh_ids.is_empty())
            .count(),
        2
    );
    for item in &components {
        assert_eq!(item.definition.template_version.get(), 2);
        assert!(!next
            .rules
            .iter()
            .any(|rule| rule.component_definition_id == item.definition.component_definition_id));
    }
    for (tire, rim, position) in [
        ("a", "fl", "FL"),
        ("b", "fr", "FR"),
        ("c", "rl", "RL"),
        ("d", "rr", "RR"),
    ] {
        for id in [
            format!("synthetic-uno-tire-{tire}"),
            format!("synthetic-uno-rim-{rim}"),
        ] {
            let item = components
                .iter()
                .find(|item| item.definition.component_definition_id.0 == id)
                .unwrap();
            assert_eq!(item.definition.position.as_deref(), Some(position));
        }
    }
}
