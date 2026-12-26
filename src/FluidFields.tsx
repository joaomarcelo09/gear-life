import type { ActionType, ConcentrationBasis, FluidContents, FluidDetails, ProductForm, WaterType } from './commands';

export type FluidDraft = { contents: FluidContents; product: string; productForm: ProductForm; concentration: string; concentrationBasis: ConcentrationBasis | ''; amount: string; amountUnit: string; evidenceReference: string; source: string; confidence: string; waterType: WaterType; waterDetails: string; observations: string };
export const blankFluid = (): FluidDraft => ({ contents: 'UNKNOWN', product: '', productForm: 'UNKNOWN', concentration: '', concentrationBasis: '', amount: '', amountUnit: '', evidenceReference: '', source: '', confidence: '', waterType: 'UNKNOWN', waterDetails: '', observations: '' });

export function fluidDetails(type: ActionType, draft: FluidDraft): FluidDetails {
  const waterOnly = draft.contents === 'WATER_ONLY';
  const noWater = draft.contents === 'COOLANT_PRODUCT' && draft.productForm === 'READY_TO_USE';
  let operation: FluidDetails['operation'] = 'FULL_CHANGE';
  if (type === 'FLUID_TOP_UP') operation = 'TOP_UP';
  if (type === 'FLUID_EXISTING_FILL') operation = 'EXISTING_FILL';
  let concentrationBasis: ConcentrationBasis | null = draft.concentrationBasis || null;
  if (waterOnly || !draft.concentration.trim()) concentrationBasis = null;
  let waterType = draft.waterType;
  if (noWater) waterType = 'NOT_APPLICABLE';
  else if ((waterOnly || draft.contents === 'COOLANT_WATER_MIXTURE') && waterType === 'NOT_APPLICABLE') waterType = 'UNKNOWN';
  return {
    operation,
    contents: draft.contents,
    product: waterOnly || draft.productForm === 'NOT_APPLICABLE' ? null : draft.product.trim() || null,
    productForm: waterOnly ? 'NOT_APPLICABLE' : draft.productForm,
    concentrationPercent: waterOnly || !draft.concentration.trim() ? null : Number(draft.concentration.replace(',', '.')),
    concentrationBasis,
    waterType,
    waterDetails: noWater ? null : draft.waterDetails.trim() || null,
    amount: draft.amount.trim() ? Number(draft.amount.replace(',', '.')) : null, amountUnit: draft.amountUnit.trim() || null, observations: draft.observations.trim() || null, evidenceReference: draft.evidenceReference.trim() || null, source: draft.source.trim() || null, confidence: draft.confidence.trim() || null,
  };
}

export function FluidFields({ type, draft, onChange }: { type: ActionType; draft: FluidDraft; onChange: (value: Partial<FluidDraft>) => void }) {
  const waterOnly = draft.contents === 'WATER_ONLY';
  const noWater = draft.contents === 'COOLANT_PRODUCT' && draft.productForm === 'READY_TO_USE';
  function changeProduct(value: Partial<FluidDraft>) {
    const next = { ...draft, ...value };
    if (!noWater && next.contents === 'COOLANT_PRODUCT' && next.productForm === 'READY_TO_USE') value.waterDetails = '';
    onChange(value);
  }
  return <fieldset><legend>Detalhes do líquido de arrefecimento</legend>
    {type === 'FLUID_EXISTING_FILL' && <p>A data e a quilometragem informadas identificam a observação, não a instalação.</p>}
    <label>{type === 'FLUID_TOP_UP' ? 'Conteúdo adicionado' : 'Conteúdo informado'}<select value={draft.contents} onChange={e => changeProduct({ contents: e.target.value as FluidContents, waterType: draft.waterType === 'NOT_APPLICABLE' ? 'UNKNOWN' : draft.waterType })}>
      <option value="UNKNOWN">Desconhecido</option><option value="COOLANT_PRODUCT">Produto de arrefecimento</option><option value="COOLANT_WATER_MIXTURE">Mistura de produto e água</option><option value="WATER_ONLY">Somente água</option><option value="MIXED_OR_UNCERTAIN">Misturado ou incerto</option>
    </select></label>
    {!waterOnly && <>
      <label>Nome do produto (opcional)<input value={draft.product} disabled={draft.productForm === 'NOT_APPLICABLE'} onChange={e => onChange({ product: e.target.value })} /></label>
      <label>Forma do produto<select value={draft.productForm} onChange={e => changeProduct({ productForm: e.target.value as ProductForm })}>
        <option value="UNKNOWN">Desconhecida</option><option value="CONCENTRATE">Concentrado</option><option value="READY_TO_USE">Pronto para uso</option><option value="NOT_APPLICABLE">Não se aplica</option>
      </select></label>
      <label>Concentração informada (%)<input inputMode="decimal" value={draft.concentration} onChange={e => onChange({ concentration: e.target.value })} /></label>
      {draft.concentration.trim() && <label>Base da concentração<select value={draft.concentrationBasis} onChange={e => onChange({ concentrationBasis: e.target.value as ConcentrationBasis })}>
        <option value="">Selecione</option><option value="RESULTING_FILL">Conteúdo do sistema</option><option value="PRODUCT">Produto</option>{type === 'FLUID_TOP_UP' && <option value="ADDED_MIXTURE">Mistura adicionada</option>}
      </select></label>}
    </>}
    {!noWater && <>
      <label>Água ou diluente<select value={draft.waterType} onChange={e => onChange({ waterType: e.target.value as WaterType })}>
        <option value="UNKNOWN">Desconhecido</option><option value="DEMINERALIZED">Água desmineralizada</option><option value="TAP">Água de torneira</option><option value="OTHER">Outro</option>{!waterOnly && draft.contents !== 'COOLANT_WATER_MIXTURE' && <option value="NOT_APPLICABLE">Não se aplica</option>}
      </select></label>
      <label>Detalhes da água ou diluente (opcional)<input value={draft.waterDetails} onChange={e => onChange({ waterDetails: e.target.value })} /></label>
    </>}
    <label>Quantidade do líquido (opcional)<input inputMode="decimal" value={draft.amount} onChange={e => onChange({ amount: e.target.value })} /></label>
    <label>Unidade da quantidade (opcional)<input value={draft.amountUnit} onChange={e => onChange({ amountUnit: e.target.value })} /></label>
    <label>Comprovante do líquido (opcional)<input value={draft.evidenceReference} onChange={e => onChange({ evidenceReference: e.target.value })} /></label>
    <label>Fonte do líquido (opcional)<input value={draft.source} onChange={e => onChange({ source: e.target.value })} /></label>
    <label>Confiança da informação (opcional)<input value={draft.confidence} onChange={e => onChange({ confidence: e.target.value })} /></label>
    <label>Observações do líquido<textarea value={draft.observations} onChange={e => onChange({ observations: e.target.value })} /></label>
  </fieldset>;
}

export function fluidDraft(details: FluidDetails): FluidDraft {
  return { contents: details.contents, product: details.product ?? '', productForm: details.productForm, concentration: details.concentrationPercent == null ? '' : String(details.concentrationPercent), concentrationBasis: details.concentrationBasis ?? '', waterType: details.waterType, waterDetails: details.waterDetails ?? '', observations: details.observations ?? '', amount: details.amount == null ? '' : String(details.amount), amountUnit: details.amountUnit ?? '', evidenceReference: details.evidenceReference ?? '', source: details.source ?? '', confidence: details.confidence ?? '' };
}

export function fluidError(draft: FluidDraft): string | null {
  const concentration = draft.concentration.trim();
  if (draft.contents !== 'WATER_ONLY' && concentration && (!/^\d+(?:[,.]\d+)?$/.test(concentration) || Number(concentration.replace(',', '.')) > 100)) return 'Informe uma concentração entre 0 e 100%.';
  if (draft.contents !== 'WATER_ONLY' && concentration && !draft.concentrationBasis) return 'Selecione a base da concentração.';
  const amount = draft.amount.trim();
  if (amount && (!/^\d+(?:[,.]\d+)?$/.test(amount) || !Number.isFinite(Number(amount.replace(',', '.'))) || Number(amount.replace(',', '.')) <= 0)) return 'Informe uma quantidade válida maior que zero.';
  if (!!amount !== !!draft.amountUnit.trim()) return 'Informe a quantidade e sua unidade.';
  return null;
}

export function adaptFluid(draft: FluidDraft, type: string): FluidDraft {
  return type !== 'FLUID_TOP_UP' && draft.concentrationBasis === 'ADDED_MIXTURE' ? { ...draft, concentrationBasis: '' } : draft;
}
