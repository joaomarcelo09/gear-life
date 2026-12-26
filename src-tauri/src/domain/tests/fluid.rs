use gear_life_domain::{
    ConcentrationBasis, FluidContents, FluidDetails, FluidOperation, ProductForm, WaterType,
};

#[test]
fn legacy_action_and_boxed_replacement_round_trip() {
    let action = serde_json::json!({"actionId":"a","eventId":"e","vehicleComponentId":"c","type":"FLUID_CHANGE","findings":null,"baselinePrecision":"UNKNOWN","ruleId":null,"ruleVersion":null});
    let decoded: gear_life_domain::MaintenanceAction =
        serde_json::from_value(action.clone()).unwrap();
    assert_eq!(serde_json::to_value(decoded).unwrap(), action);
    let replacement = serde_json::json!({"vehicleComponentId":"c","type":"FLUID_TOP_UP","findings":null,"baselinePrecision":"UNKNOWN","ruleId":null,"ruleVersion":null,"fluidDetails":water()});
    let decoded: gear_life_domain::MaintenanceActionReplacement =
        serde_json::from_value(replacement.clone()).unwrap();
    assert_eq!(serde_json::to_value(decoded).unwrap(), replacement);
}

fn water() -> FluidDetails {
    FluidDetails {
        operation: FluidOperation::TopUp,
        contents: FluidContents::WaterOnly,
        product: None,
        product_form: ProductForm::NotApplicable,
        concentration_percent: None,
        concentration_basis: None,
        water_type: WaterType::Tap,
        water_details: None,
        amount: None,
        amount_unit: None,
        observations: None,
        evidence_reference: None,
        source: None,
        confidence: None,
    }
}

#[test]
fn fluid_details_round_trip_without_inventing_concentration() {
    let details = water();
    let encoded = serde_json::to_string(&details).unwrap();
    let decoded: FluidDetails = serde_json::from_str(&encoded).unwrap();
    assert_eq!(decoded, details);
    assert!(decoded.validate().is_ok());
}

#[test]
fn concentration_requires_a_valid_value_and_basis() {
    let mut details = water();
    details.contents = FluidContents::CoolantWaterMixture;
    details.product_form = ProductForm::Concentrate;
    details.concentration_percent = Some(50.0);
    assert!(details.validate().is_err());
    details.concentration_basis = Some(ConcentrationBasis::AddedMixture);
    assert!(details.validate().is_ok());
    details.concentration_percent = Some(101.0);
    assert!(details.validate().is_err());
    details.concentration_percent = Some(f64::NAN);
    assert!(details.validate().is_err());
}

#[test]
fn water_only_rejects_product_and_concentration() {
    let mut details = water();
    details.product = Some("Product".into());
    assert!(details.validate().is_err());
}

#[test]
fn added_mixture_basis_is_only_valid_for_top_up() {
    let mut details = water();
    details.contents = FluidContents::CoolantWaterMixture;
    details.product_form = ProductForm::Concentrate;
    details.concentration_percent = Some(50.0);
    details.concentration_basis = Some(ConcentrationBasis::AddedMixture);
    assert!(details.validate().is_ok());
    details.operation = FluidOperation::FullChange;
    assert!(details.validate().is_err());
}

#[test]
fn amount_requires_a_positive_value_and_unit() {
    let mut details = water();
    details.amount = Some(1.0);
    assert!(details.validate().is_err());
    details.amount_unit = Some("L".into());
    assert!(details.validate().is_ok());
    details.amount = Some(0.0);
    assert!(details.validate().is_err());
    details.amount = Some(f64::INFINITY);
    assert!(details.validate().is_err());
}

#[test]
fn legacy_optional_values_round_trip_without_fabrication() {
    let mut details = water();
    details.operation = FluidOperation::ExistingFill;
    details.contents = FluidContents::Unknown;
    details.product_form = ProductForm::Unknown;
    details.water_type = WaterType::Unknown;
    let encoded = serde_json::to_string(&details).unwrap();
    let decoded: FluidDetails = serde_json::from_str(&encoded).unwrap();
    assert_eq!(decoded, details);
    assert!(decoded.validate().is_ok());
    assert_eq!(decoded.concentration_percent, None);
    assert_eq!(decoded.concentration_basis, None);
}
