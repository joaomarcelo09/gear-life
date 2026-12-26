import { emptyMeasurement, MeasurementFields, parseMeasurement, type MeasurementDraft } from './Measurement';
import { errorMessage } from './errors';
import { adaptFluid, blankFluid, fluidDetails, fluidError, FluidFields, type FluidDraft } from './FluidFields';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { commands, type ActionType, type Contracts, type Precision } from './commands';
import { componentLabel, labels } from './CorrectionDetails';

type Components = Contracts['list_components'][1]['components'];
type Action = { vehicleComponentId: string; type: ActionType; findings: string; baselinePrecision: Precision; fluid: FluidDraft; measurement: MeasurementDraft };
const types: ActionType[] = ['REPLACEMENT', 'FLUID_CHANGE', 'INSPECTION', 'REPAIR', 'LUBRICATION'];
const precisions: Precision[] = ['EXACT', 'APPROXIMATE', 'UNKNOWN'];
const blankAction = (): Action => ({ vehicleComponentId: '', type: 'INSPECTION', findings: '', baselinePrecision: 'UNKNOWN', fluid: blankFluid(), measurement: emptyMeasurement() });

export function MaintenanceEntry({ vehicleId, components, busy, setBusy, onSaved, refreshVersion = 0, initialComponentId = '', autoFocus = false, startWrite, endWrite }: { startWrite?: () => boolean; endWrite?: () => void; autoFocus?: boolean; initialComponentId?: string; vehicleId: string; components: Components; busy: boolean; setBusy: (value: boolean) => void; onSaved: (vehicleId: string) => Promise<void>; refreshVersion?: number }) {
  const [date, setDate] = useState('');
  const [km, setKm] = useState('');
  const [cost, setCost] = useState('');
  const [notes, setNotes] = useState('');
  const [evidence, setEvidence] = useState('');
  const [actions, setActions] = useState<Action[]>([{ ...blankAction(), vehicleComponentId: initialComponentId }]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  useEffect(() => {
    setSuccess(value => value === 'Manutenção salva, mas não foi possível atualizar os dados. Atualize os registros.' ? 'Manutenção salva.' : value);
  }, [refreshVersion]);
  function update(index: number, value: Partial<Action>) {
    setActions(items => items.map((item, i) => i === index ? { ...item, ...value } : item));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setSuccess('');
    if (!date) { setError('Informe a data do serviço.'); return; }
    if (!/^\d+$/.test(km) || !Number.isSafeInteger(Number(km))) { setError('Informe uma quilometragem inteira válida.'); return; }
    const match = cost.trim().match(/^(\d+)(?:[,.](\d{1,2}))?$/);
    if (cost.trim() && !match) { setError('Informe um custo válido em reais, com até duas casas decimais.'); return; }
    const cents = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null;
    if (cents !== null && !Number.isSafeInteger(cents)) { setError('O custo é muito alto.'); return; }
    if (!actions.length || actions.some(action => !action.vehicleComponentId)) { setError('Selecione o componente de cada ação.'); return; }
    for (const action of actions) {
      const coolant = components.some(item => item.component.vehicleComponentId === action.vehicleComponentId && item.definition.componentDefinitionId === 'synthetic-uno-coolant');
      if (!coolant || !['FLUID_CHANGE', 'FLUID_TOP_UP', 'FLUID_EXISTING_FILL'].includes(action.type)) continue;
      const issue = fluidError(action.fluid);
      if (issue) { setError(issue); return; }
    }
    let prepared: ReturnType<typeof parseMeasurement>[];
    try { prepared = actions.map(action => { const measurement = parseMeasurement(action.measurement); if (measurement && action.type !== 'INSPECTION') throw new Error('O teste só pode ser associado a uma inspeção.'); return measurement; }); }
    catch (error) { setError((error as Error).message); return; }
    if (startWrite && !startWrite()) return;
    setBusy(true);
    setError('');
    try {
      await commands.recordMaintenance({ vehicleId, serviceDate: date, kilometres: Number(km), costCents: cents, notes: notes.trim() || null, evidenceReference: evidence.trim() || null, actions: actions.map(({ fluid, measurement, ...action }, index) => ({ ...action, measurement: prepared[index], findings: action.findings.trim() || null, ...(components.some(item => item.component.vehicleComponentId === action.vehicleComponentId && item.definition.componentDefinitionId === 'synthetic-uno-coolant') && ['FLUID_CHANGE', 'FLUID_TOP_UP', 'FLUID_EXISTING_FILL'].includes(action.type) ? { fluidDetails: fluidDetails(action.type, fluid) } : {}) })) });
    } catch (err) {
      const issue = err as { code?: string; field?: string };
      setError(errorMessage(err, `Não foi possível salvar. Confira ${issue.field ? labels[issue.field] ?? 'os campos' : 'os campos'} e tente novamente.`));
      setBusy(false);
      endWrite?.();
      return;
    }
    setDate(''); setKm(''); setCost(''); setNotes(''); setEvidence(''); setActions([{ ...blankAction(), vehicleComponentId: initialComponentId }]);
    try { await onSaved(vehicleId); setSuccess('Manutenção salva.'); }
    catch { setSuccess('Manutenção salva, mas não foi possível atualizar os dados. Atualize os registros.'); }
    finally { setBusy(false); endWrite?.(); }
  }
  return <section><h3>Registrar manutenção</h3>
    {components.length === 0 ? <p>Nenhum componente disponível para este veículo.</p> : <form onSubmit={submit} onChange={() => setSuccess(value => value === 'Manutenção salva.' ? '' : value)} onInvalid={() => setSuccess('')}>
      <fieldset disabled={busy}>
        <label>Data do serviço<input type="date" required autoFocus={autoFocus} value={date} onChange={e => setDate(e.target.value)} /></label>
        <label>Quilometragem do serviço<input type="number" required min="0" step="1" value={km} onChange={e => setKm(e.target.value)} /></label>
        <label>Custo em reais (opcional)<input inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} /></label>
        <label>Observações<textarea value={notes} onChange={e => setNotes(e.target.value)} /></label>
        <label>Referência do comprovante<input value={evidence} onChange={e => setEvidence(e.target.value)} /></label>
        {actions.map((action, index) => <fieldset key={index}><legend>Ação {index + 1}</legend>
          <label>Componente da ação<select required value={action.vehicleComponentId} onChange={e => update(index, { vehicleComponentId: e.target.value, ...(['FLUID_TOP_UP', 'FLUID_EXISTING_FILL'].includes(action.type) && !components.some(item => item.component.vehicleComponentId === e.target.value && item.definition.componentDefinitionId === 'synthetic-uno-coolant') ? { type: 'INSPECTION' as const, fluid: adaptFluid(action.fluid, 'INSPECTION') } : {}) })}><option value="">Selecione</option>{components.map(item => <option key={item.component.vehicleComponentId} value={item.component.vehicleComponentId}>{componentLabel(item.definition)} · {item.definition.system}{components.filter(other => other.definition.displayName === item.definition.displayName && other.definition.position === item.definition.position && other.definition.system === item.definition.system).length > 1 && ` · ${item.component.vehicleComponentId}`}</option>)}</select></label>
          <label>Tipo da ação<select value={action.type} onChange={e => update(index, { type: e.target.value as ActionType, fluid: adaptFluid(action.fluid, e.target.value) })}>{types.map(type => <option key={type} value={type}>{labels[type]}</option>)}{components.some(item => item.component.vehicleComponentId === action.vehicleComponentId && item.definition.componentDefinitionId === 'synthetic-uno-coolant') && <><option value="FLUID_TOP_UP">Complemento de líquido</option><option value="FLUID_EXISTING_FILL">Conteúdo existente observado</option></>}</select></label>
          {components.some(item => item.component.vehicleComponentId === action.vehicleComponentId && item.definition.componentDefinitionId === 'synthetic-uno-coolant') && ['FLUID_CHANGE', 'FLUID_TOP_UP', 'FLUID_EXISTING_FILL'].includes(action.type) && <FluidFields type={action.type} draft={action.fluid} onChange={value => update(index, { fluid: { ...action.fluid, ...value } })} />}
          <label>Constatações da ação<input value={action.findings} onChange={e => update(index, { findings: e.target.value })} /></label>
          {action.type === 'INSPECTION' && <MeasurementFields value={action.measurement} onChange={measurement => update(index, { measurement })} />}
          <label>Precisão da referência<select value={action.baselinePrecision} onChange={e => update(index, { baselinePrecision: e.target.value as Precision })}>{precisions.map(value => <option key={value} value={value}>{labels[value]}</option>)}</select></label>
          <button type="button" disabled={actions.length === 1} onClick={() => setActions(items => items.filter((_, i) => i !== index))}>Remover ação {index + 1}</button>
        </fieldset>)}
        <button type="button" onClick={() => setActions(items => [...items, blankAction()])}>Adicionar ação</button>
        <button>Salvar manutenção</button>
      </fieldset>
    </form>}
    {error && <p role="alert">{error}</p>}{success && <p role="status">{success}</p>}
  </section>;
}

export function formatCost(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function HistoryFilters({ components, history, children }: { components: Components; history: Contracts['list_maintenance_history'][1]['entries']; children: (entries: Contracts['list_maintenance_history'][1]['entries']) => ReactNode }) {
  const [component, setComponent] = useState('');
  const [type, setType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const entries = history.filter(({ event }) => (!from || event.serviceDate >= from) && (!to || event.serviceDate <= to)).map(entry => ({ ...entry, actions: entry.actions.filter(action => (!component || action.vehicleComponentId === component) && (!type || action.type === type)) })).filter(entry => (!component && !type) || entry.actions.length > 0);
  const costs = entries.filter(({ event }) => event.costCents !== null);
  const total = costs.reduce((sum, { event }) => sum + (event.costCents ?? 0), 0);
  return <><h3>Histórico de manutenções</h3><div className="filters">
    <label>Filtrar componente<select value={component} onChange={e => setComponent(e.target.value)}><option value="">Todos</option>{components.map(item => <option key={item.component.vehicleComponentId} value={item.component.vehicleComponentId}>{componentLabel(item.definition)}</option>)}</select></label>
    <label>Filtrar tipo<select value={type} onChange={e => setType(e.target.value)}><option value="">Todos</option>{[...types, 'FLUID_TOP_UP', 'FLUID_EXISTING_FILL'].map(value => <option key={value} value={value}>{labels[value]}</option>)}</select></label>
    <label>Desde<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label><label>Até<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
  </div><p>{entries.length} {entries.length === 1 ? 'manutenção' : 'manutenções'} · {costs.length} com custo informado · Total {formatCost(total)}</p>{entries.length === 0 && <p>Nenhuma manutenção encontrada.</p>}{children(entries)}</>;
}
