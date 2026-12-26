import type { Measurement } from './commands';

export type MeasurementDraft = { testName: string; method: string; value: string; unit: string; conditions: string; evidenceReference: string; confidence: string; group: string; fillPeriod: string; additions: string };
export const emptyMeasurement = (): MeasurementDraft => ({ testName: '', method: '', value: '', unit: '', conditions: '', evidenceReference: '', confidence: 'UNKNOWN', group: '', fillPeriod: '', additions: '' });
export const measurementLabels: Record<keyof MeasurementDraft, string> = { testName: 'Nome do teste', method: 'Método', value: 'Valor medido', unit: 'Unidade', conditions: 'Condições', evidenceReference: 'Referência da evidência', confidence: 'Confiança informada', group: 'Grupo de medição', fillPeriod: 'Período do preenchimento', additions: 'Adições intervenientes' };
export function measurementDraft(value?: Measurement | null): MeasurementDraft {
  return value ? { ...value, value: String(value.value), conditions: value.conditions ?? '', evidenceReference: value.evidenceReference ?? '', group: value.group ?? '', fillPeriod: value.fillPeriod ?? '', additions: value.additions ?? '' } : emptyMeasurement();
}
export function parseMeasurement(draft: MeasurementDraft): Measurement | null {
  if (!Object.entries(draft).some(([key, value]) => key !== 'confidence' && value.trim())) return null;
  if (!draft.testName.trim() || !draft.method.trim() || !draft.unit.trim() || !draft.value.trim() || !Number.isFinite(Number(draft.value))) throw new Error('Informe teste, método, valor numérico e unidade.');
  return { testName: draft.testName.trim(), method: draft.method.trim(), value: Number(draft.value), unit: draft.unit.trim(), conditions: draft.conditions.trim() || null, evidenceReference: draft.evidenceReference.trim() || null, confidence: draft.confidence.trim() || 'UNKNOWN', group: draft.group.trim() || null, fillPeriod: draft.fillPeriod.trim() || null, additions: draft.additions.trim() || null };
}
export function MeasurementFields({ value, onChange }: { value: MeasurementDraft; onChange: (value: MeasurementDraft) => void }) {
  return <fieldset><legend>Teste opcional</legend>{(Object.keys(measurementLabels) as (keyof MeasurementDraft)[]).map(key => <label key={key}>{measurementLabels[key]}<input value={value[key]} onChange={e => onChange({ ...value, [key]: e.target.value })} /></label>)}<p>Para indicar que não houve adições intervenientes, informe “nenhuma”.</p></fieldset>;
}
export function MeasurementDetails({ measurement }: { measurement?: Measurement | null }) {
  if (!measurement) return null;
  return <div><p>Teste: {measurement.testName} · Método: {measurement.method} · Valor: {measurement.value} {measurement.unit}</p><p>Condições: {measurement.conditions || 'Desconhecidas'} · Evidência informada pelo usuário: {measurement.evidenceReference || 'Desconhecida'} · Confiança informada: {measurement.confidence === 'UNKNOWN' ? 'Desconhecida' : measurement.confidence}</p><p>Grupo: {measurement.group || 'Desconhecido'} · Período: {measurement.fillPeriod || 'Desconhecido'} · Adições: {measurement.additions || 'Desconhecidas'}</p></div>;
}

export function compatibleMeasurements(a?: Measurement | null, b?: Measurement | null) {
  const noAdditions = (value?: string | null) => ['none', 'nenhuma'].includes(value?.trim().toLowerCase() ?? '');
  if (!a || !b || !a.group || !a.fillPeriod || !a.conditions) return false;
  if (!noAdditions(a.additions) || !noAdditions(b.additions)) return false;
  const sameTest = a.testName === b.testName && a.method === b.method && a.unit === b.unit;
  const sameContext = a.group === b.group && a.fillPeriod === b.fillPeriod && a.conditions === b.conditions;
  return sameTest && sameContext;
}
