import { adaptFluid, blankFluid, FluidFields, type FluidDraft } from './FluidFields';
import type { FluidDetails, ActionType } from './commands';
import { measurementLabels, type MeasurementDraft } from './Measurement';
import type { FormEvent } from 'react';
import type { Contracts, EntityType } from './commands';

type Components = Contracts['list_components'][1]['components'];
type Audit = Contracts['correction_records'][1]['audits'][number];
type Field = `measurement_${keyof MeasurementDraft}` | 'readingDate' | 'serviceDate' | 'km' | 'costCents' | 'notes' | 'evidenceReference' | 'vehicleComponentId' | 'type' | 'findings' | 'baselinePrecision' | 'ruleId' | 'ruleVersion';
export type Editor = { entityType: EntityType; entityId: string; expectedRevision: number; values: Partial<Record<Field, string>>; fluid?: FluidDetails; fluidDraft?: FluidDraft };

export const labels: Record<string, string> = { COOLANT_COMPARISON: 'Comparação de líquido', ODOMETER_READING: 'Leitura', MAINTENANCE_EVENT: 'Manutenção', MAINTENANCE_ACTION: 'Ação', REPLACEMENT: 'Substituição', FLUID_CHANGE: 'Troca de fluido', FLUID_TOP_UP: 'Complemento de líquido', FLUID_EXISTING_FILL: 'Conteúdo existente observado', INSPECTION: 'Inspeção', REPAIR: 'Reparo', LUBRICATION: 'Lubrificação', EXACT: 'Exata', APPROXIMATE: 'Aproximada', UNKNOWN: 'Desconhecida', readingDate: 'Data da leitura', serviceDate: 'Data do serviço', km: 'Quilometragem', costCents: 'Custo em centavos', notes: 'Observações', evidenceReference: 'Comprovante', vehicleComponentId: 'Componente', type: 'Tipo', findings: 'Constatações', baselinePrecision: 'Precisão', ruleId: 'Regra', ruleVersion: 'Versão da regra' };

const positionLabels: Record<string, string> = { FL: 'Dianteira esquerda', FR: 'Dianteira direita', RL: 'Traseira esquerda', RR: 'Traseira direita' };

export function positionLabel(position: string | null | undefined) {
  return position ? positionLabels[position] || position : 'Sem posição';
}

export function componentLabel(definition: { displayName: string; position?: string | null } | undefined) {
  if (!definition) return 'Componente indisponível';
  if (!definition.position) return definition.displayName;
  const position = positionLabel(definition.position);
  if (definition.displayName.toLocaleLowerCase().endsWith(` ${position.toLocaleLowerCase()}`)) return definition.displayName;
  return `${definition.displayName} · ${position}`;
}

function label(value: string): string {
  return Object.prototype.hasOwnProperty.call(labels, value) ? labels[value] : value;
}

function auditValue(value: unknown): string {
  if (value == null || value === '') return 'Não informado';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function AuditValues({ values, components, coolant = false }: { values: unknown; components: Components; coolant?: boolean }) {
  if (coolant) {
    if (!values || typeof values !== 'object' || !('reference' in values)) return <p>Não registrado</p>;
    const record = values as { reference: { name: string; vehicleComponentId: string; intervalKm: number | null; intervalMonths: number | null }; revision: number };
    return <ul><li>Nome: {record.reference.name}</li><li>Componente: {componentLabel(components.find(item => item.component.vehicleComponentId === record.reference.vehicleComponentId)?.definition)}</li><li>Intervalo em km: {record.reference.intervalKm ?? 'Não informado'}</li><li>Intervalo em meses: {record.reference.intervalMonths ?? 'Não informado'}</li><li>Revisão: {record.revision}</li></ul>;
  }
  if (!values || typeof values !== 'object') return null;
  return <ul>{Object.entries(values).filter(([key]) => key !== 'ruleId' && key !== 'ruleVersion').map(([key, value]) => {
    if (key === 'fluidDetails' && value && typeof value === 'object') return <li key={key}>Detalhes do líquido: <FluidDisplay details={value as FluidDetails} /></li>;
    let display = auditValue(value);
    if (key === 'vehicleComponentId') display = componentLabel(components.find(item => item.component.vehicleComponentId === value)?.definition);
    if (key === 'type' || key === 'baselinePrecision') display = label(display);
    return <li key={key}>{label(key)}: {display}</li>;
  })}</ul>;
}

const fluidLabels: Record<string, string> = { FULL_CHANGE: 'Troca completa', TOP_UP: 'Complemento', EXISTING_FILL: 'Conteúdo observado', COOLANT_PRODUCT: 'Produto de arrefecimento', COOLANT_WATER_MIXTURE: 'Mistura de produto e água', WATER_ONLY: 'Somente água', MIXED_OR_UNCERTAIN: 'Misturado ou incerto', UNKNOWN: 'Desconhecido', CONCENTRATE: 'Concentrado', READY_TO_USE: 'Pronto para uso', NOT_APPLICABLE: 'Não se aplica', DEMINERALIZED: 'Água desmineralizada', TAP: 'Água de torneira', OTHER: 'Outro', PRODUCT: 'Produto', RESULTING_FILL: 'Conteúdo do sistema', ADDED_MIXTURE: 'Mistura adicionada' };
export function FluidDisplay({ details: d }: { details: FluidDetails }) {
  const name = (v: string | null) => v ? fluidLabels[v] ?? v : 'Não informado';
  return <p>{name(d.operation)} · Conteúdo: {name(d.contents)} · Produto: {name(d.product)} · Forma: {name(d.productForm)} · Concentração: {d.concentrationPercent == null ? 'Não informada' : `${d.concentrationPercent}% · ${name(d.concentrationBasis)}`} · Água ou diluente: {name(d.waterType)}{d.waterDetails && ` · ${d.waterDetails}`} {d.observations && `· Observações: ${d.observations}`}{d.amount != null && ` · Quantidade: ${d.amount} ${d.amountUnit ?? ''}`}{d.evidenceReference && ` · Comprovante: ${d.evidenceReference}`}{d.source && ` · Fonte: ${d.source}`}{d.confidence && ` · Confiança: ${d.confidence}`}</p>;
}

export function CorrectionHistory({ audits, components, baselines = [], userReferences = [] }: { audits: Audit[]; components: Components; baselines?: Contracts['correction_records'][1]['baselines']; userReferences?: Contracts['correction_records'][1]['userReferences'] }) {
  function auditComponent(audit: Audit) {
    let componentId: string | undefined;
    if (audit.entityType === 'BASELINE_DECLARATION') componentId = baselines.find(baseline => baseline.baselineId === audit.entityId)?.vehicleComponentId;
    if (audit.entityType === 'USER_REFERENCE') componentId = userReferences.find(reference => reference.referenceId === audit.entityId)?.vehicleComponentId;
    return componentLabel(components.find(item => item.component.vehicleComponentId === componentId)?.definition);
  }
  return <><h3>Histórico de correções</h3>{audits.length === 0 ? <p>Nenhuma correção registrada.</p> : <ul>{audits.map(audit => <li key={audit.auditId}>
    <p>{audit.correctedAt} · {label(audit.entityType)} · revisão {audit.priorRevision} → {audit.newRevision}</p>
    {(audit.entityType === 'BASELINE_DECLARATION' || audit.entityType === 'USER_REFERENCE') && <p>Componente: {auditComponent(audit)}</p>}
    <p>Motivo: {audit.reason}</p><p>Antes:</p><AuditValues values={audit.priorValues} components={components} coolant={audit.entityType === 'COOLANT_COMPARISON'} />
    <p>Depois:</p><AuditValues values={audit.newValues} components={components} coolant={audit.entityType === 'COOLANT_COMPARISON'} />
  </li>)}</ul>}</>;
}

const fieldLabels: Record<string, string> = { readingDate: 'Data da leitura', serviceDate: 'Data do serviço', km: 'Quilometragem', costCents: 'Custo em centavos (vazio para não informado)', notes: 'Observações', evidenceReference: 'Referência do comprovante', vehicleComponentId: 'Componente', type: 'Tipo de ação', findings: 'Constatações', baselinePrecision: 'Precisão', ruleId: 'Regra', ruleVersion: 'Versão da regra' };

export function CorrectionEditor({ editing, setEditing, components, reason, setReason, busy, onSubmit }: { editing: Editor; setEditing: (value: Editor | null) => void; components: Components; reason: string; setReason: (value: string) => void; busy: boolean; onSubmit: (event: FormEvent) => void }) {
  function update(key: Field, value: string) {
    const values = { ...editing.values, [key]: value };
    if (key === 'vehicleComponentId' && value !== editing.values.vehicleComponentId) {
      values.ruleId = '';
      values.ruleVersion = '';
    }
    const coolant = components.some(item => item.component.vehicleComponentId === values.vehicleComponentId && item.definition.componentDefinitionId === 'synthetic-uno-coolant');
    if (key === 'vehicleComponentId' && !coolant && ['FLUID_TOP_UP', 'FLUID_EXISTING_FILL'].includes(values.type ?? '')) values.type = 'INSPECTION';
    const fluidType = ['FLUID_CHANGE', 'FLUID_TOP_UP', 'FLUID_EXISTING_FILL'].includes(values.type ?? '');
    let draft = editing.fluidDraft;
    if (key === 'type' && draft) draft = adaptFluid(draft, value);
    if (key === 'type' && coolant && fluidType) draft = draft ?? blankFluid();
    setEditing({ ...editing, values, fluidDraft: draft });
  }
  function field(key: Field, value: string) {
    if (key === 'vehicleComponentId') {
      return <select disabled={!!editing.fluid} value={value} onChange={e => update(key, e.target.value)}>{components.map(item => <option key={item.component.vehicleComponentId} value={item.component.vehicleComponentId}>{componentLabel(item.definition)}</option>)}</select>;
    }
    if (key === 'type' || key === 'baselinePrecision') {
      const coolant = components.some(item => item.component.vehicleComponentId === editing.values.vehicleComponentId && item.definition.componentDefinitionId === 'synthetic-uno-coolant');
      let options = ['EXACT', 'APPROXIMATE', 'UNKNOWN'];
      if (key === 'type') {
        if (editing.fluid) {
          options = ['FLUID_CHANGE', 'FLUID_TOP_UP', 'FLUID_EXISTING_FILL'];
        } else {
          options = ['REPLACEMENT', 'FLUID_CHANGE'];
          if (coolant) options.push('FLUID_TOP_UP', 'FLUID_EXISTING_FILL');
          options.push('INSPECTION', 'REPAIR', 'LUBRICATION');
        }
      }
      return <select value={value} onChange={e => update(key, e.target.value)}>{options.map(option => <option key={option} value={option}>{label(option)}</option>)}</select>;
    }
    return <input value={value} type={key.endsWith('Date') ? 'date' : 'text'} required={['readingDate', 'serviceDate', 'km'].includes(key)} onChange={e => update(key, e.target.value)} />;
  }
  return <form onSubmit={onSubmit}><h3>Corrigir registro</h3><fieldset disabled={busy}>
    {(Object.entries(editing.values) as [Field, string][]).filter(([key]) => key !== 'ruleId' && key !== 'ruleVersion').map(([key, value]) => <label key={key}>{fieldLabels[key] ?? measurementLabels[key.slice(12) as keyof MeasurementDraft]}{field(key, value)}</label>)}
    {editing.fluidDraft && ['FLUID_CHANGE', 'FLUID_TOP_UP', 'FLUID_EXISTING_FILL'].includes(editing.values.type ?? '') && components.some(item => item.component.vehicleComponentId === editing.values.vehicleComponentId && item.definition.componentDefinitionId === 'synthetic-uno-coolant') && <FluidFields type={editing.values.type as ActionType} draft={editing.fluidDraft} onChange={value => setEditing({ ...editing, fluidDraft: { ...editing.fluidDraft!, ...value } })} />}
    <label>Motivo da correção<input required value={reason} onChange={e => setReason(e.target.value)} /></label>
    <button disabled={busy}>Salvar correção</button><button type="button" disabled={busy} onClick={() => setEditing(null)}>Cancelar</button>
  </fieldset></form>;
}
