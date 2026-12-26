use crate::{error, DomainResult, ErrorCode};
use serde::{Deserialize, Serialize};

macro_rules! fluid_enum {
    ($name:ident { $($variant:ident),+ }) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
        #[serde(rename_all = "SCREAMING_SNAKE_CASE")]
        pub enum $name { $($variant),+ }
    };
}

fluid_enum!(FluidOperation {
    FullChange,
    TopUp,
    ExistingFill
});
fluid_enum!(FluidContents {
    CoolantProduct,
    CoolantWaterMixture,
    WaterOnly,
    MixedOrUncertain,
    Unknown
});
fluid_enum!(ProductForm {
    Concentrate,
    ReadyToUse,
    Unknown,
    NotApplicable
});
fluid_enum!(WaterType {
    Demineralized,
    Tap,
    Other,
    Unknown,
    NotApplicable
});
fluid_enum!(ConcentrationBasis {
    Product,
    ResultingFill,
    AddedMixture
});

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FluidDetails {
    pub operation: FluidOperation,
    pub contents: FluidContents,
    pub product: Option<String>,
    pub product_form: ProductForm,
    pub concentration_percent: Option<f64>,
    pub concentration_basis: Option<ConcentrationBasis>,
    pub water_type: WaterType,
    pub water_details: Option<String>,
    pub amount: Option<f64>,
    pub amount_unit: Option<String>,
    pub observations: Option<String>,
    pub evidence_reference: Option<String>,
    pub source: Option<String>,
    pub confidence: Option<String>,
}

impl FluidDetails {
    pub fn validate(&self) -> DomainResult<()> {
        let invalid = |field| error(ErrorCode::InvalidValue, field, "Invalid fluid details");
        if self.concentration_percent.is_some() != self.concentration_basis.is_some() {
            return Err(invalid("concentrationBasis"));
        }
        if let Some(value) = self.concentration_percent {
            if !value.is_finite() || !(0.0..=100.0).contains(&value) {
                return Err(invalid("concentrationPercent"));
            }
        }
        if self.amount.is_some()
            != self
                .amount_unit
                .as_ref()
                .is_some_and(|unit| !unit.trim().is_empty())
        {
            return Err(invalid("amountUnit"));
        }
        if self
            .amount
            .is_some_and(|value| !value.is_finite() || value <= 0.0)
        {
            return Err(invalid("amount"));
        }
        if self
            .water_details
            .as_ref()
            .is_some_and(|value| value.trim().is_empty())
        {
            return Err(invalid("waterDetails"));
        }
        if self
            .product
            .as_ref()
            .is_some_and(|value| value.trim().is_empty())
        {
            return Err(invalid("product"));
        }
        if self.product_form == ProductForm::NotApplicable && self.product.is_some() {
            return Err(invalid("productForm"));
        }
        if self.concentration_basis == Some(ConcentrationBasis::AddedMixture)
            && self.operation != FluidOperation::TopUp
        {
            return Err(invalid("concentrationBasis"));
        }
        if self.contents == FluidContents::WaterOnly
            && (self.water_type == WaterType::NotApplicable
                || self.product_form != ProductForm::NotApplicable
                || self.product.is_some()
                || self.concentration_percent.is_some())
        {
            return Err(invalid("contents"));
        }
        if self.contents == FluidContents::CoolantWaterMixture
            && self.water_type == WaterType::NotApplicable
        {
            return Err(invalid("waterType"));
        }
        if self.product_form == ProductForm::ReadyToUse
            && self.contents == FluidContents::CoolantProduct
            && self.water_type != WaterType::NotApplicable
        {
            return Err(invalid("waterType"));
        }
        Ok(())
    }
}
