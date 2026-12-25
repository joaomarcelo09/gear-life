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

fn reviewed_fixture() -> Value {
    let mut v = fixture();
    v["sources"] = json!([{ "source": {"sourceId":"s", "title":"Synthetic", "urlOrDocumentId":"synthetic", "sectionOrPage":"Example", "variant":"Example", "conditions":"Example", "retrievedOn":"2024-01-01", "evidenceClass":"OFFICIAL", "reviewStatus":"VERIFIED", "notes":null}, "publisher":null, "applicability":"Example", "interpretation":"Example", "limitations":"Synthetic only" }]);
    v["templates"][0]["template"]["reviewStatus"] = json!("VERIFIED");
    v["templates"][0]["sourceIds"] = json!(["s"]);
    v["components"][0]["sourceIds"] = json!(["s"]);
    v
}

#[test]
fn activation_requires_evidence_for_each_numerical_rule() {
    let mut v = reviewed_fixture();
    assert!(parse(&v)
        .unwrap()
        .production_eligible(&TemplateId("template".into()))
        .is_ok());
    v["rules"][0]["strategy"] = json!("OFFICIAL_INTERVAL");
    v["rules"][0]["intervalKm"] = json!(100);
    assert!(parse(&v)
        .unwrap()
        .production_eligible(&TemplateId("template".into()))
        .is_err());
    v["rules"][0]["sourceId"] = json!("s");
    v["rules"][0]["evidenceClass"] = json!("OFFICIAL");
    v["rules"][0]["reviewStatus"] = json!("VERIFIED");
    assert!(parse(&v)
        .unwrap()
        .production_eligible(&TemplateId("template".into()))
        .is_ok());
    v["rules"][1]["sourceId"] = json!("s");
    v["rules"][1]["evidenceClass"] = json!("OFFICIAL");
    assert!(parse(&v).is_err());
}
