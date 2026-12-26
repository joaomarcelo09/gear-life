import { errorMessage } from './errors';
import { CoolantProjections } from './CoolantProjections';
import { useCallback, useEffect, useRef, useState, type FormEvent, type MutableRefObject } from 'react';
import { commands, type Contracts, type Projection, type VehicleSummary, type Baseline, type UsageProfile } from './commands';
import { componentLabel } from './CorrectionDetails';
import { bindTires, hasTires, hideTirePositions } from './tireBinding';

const tracking = { UNKNOWN: 'Desconhecido', ESTIMATED: 'Estimado', TRACKED: 'Acompanhado' };
const schedule = { UNKNOWN: 'Desconhecido', NOT_DUE: 'Ainda não atingido', DUE_SOON: 'Próximo da referência', DUE: 'Referência atingida', OVERDUE: 'Referência ultrapassada', INSPECTION_REQUIRED: 'Inspeção indicada' };
const evidence = { UNKNOWN: 'Desconhecida', OFFICIAL: 'Oficial', TECHNICAL_ESTIMATE: 'Estimativa técnica', USER_ASSUMPTION: 'Premissa do usuário' };
const value = (n: number | null | undefined, suffix: string) => n == null ? 'Desconhecido' : `${n.toLocaleString('pt-BR')} ${suffix}`;

export function formatProfile(profile: UsageProfile | null) {
  if (profile === 'NORMAL') return 'Normal';
  if (profile === 'SEVERE') return 'Severo';
  return 'Não informado';
}

function referenceLabel(p: Projection) {
  if (p.strategy === 'OFFICIAL_INTERVAL') return 'Intervalo oficial';
  if (p.strategy === 'THEORETICAL_LIFESPAN') {
    if (p.userReference) return 'Vida útil teórica, referência do usuário; não é serviço obrigatório';
    return 'Vida útil teórica, estimativa técnica; não é serviço obrigatório';
  }
  if (p.strategy === 'INSPECTION') return 'Inspeção';
  return 'Desconhecida';
}

function baselineOrigin(baseline: Projection['scheduleBaseline']) {
  if (baseline?.declaration) return ' · declaração do usuário';
  if (baseline?.action) return ' · ação registrada';
  return '';
}

type Components = Contracts['list_components'][1]['components'];

export function ProjectionDetails({ projection: p }: { projection: Projection }) {
  const baseline = p.scheduleBaseline;
  const inspection = p.latestInspection;
  let status: string = schedule[p.scheduleState];
  if (p.strategy === 'OFFICIAL_INTERVAL') {
    if (p.scheduleState === 'DUE') status = 'Prazo oficial atingido';
    if (p.scheduleState === 'OVERDUE') status = 'Prazo oficial vencido';
    if (p.scheduleState === 'DUE_SOON') status = 'Prazo oficial próximo';
  }
  return <div className={`projection-details schedule-${p.scheduleState.toLowerCase()}`}>
    <p className={`schedule-${p.scheduleState.toLowerCase()}`}>Acompanhamento: {tracking[p.trackingState]} · Situação: {status}</p>
    <p>Referência: {referenceLabel(p)} · Evidência: {evidence[p.evidenceClass]}</p>
    <p>Calculado em: {p.asOfDate}</p>
    {p.userReference && <p>Intervalo efetivo · Vida útil declarada pelo usuário: {value(p.userReference.lifespanKm, 'km')} · Declarada em {p.userReference.createdAt} · revisão {p.userReference.revision}</p>}
    {p.reference && !p.userReference && <p>Intervalo da referência: {value(p.reference.intervalKm, 'km')} · {value(p.reference.intervalMonths, 'meses')} · versão da regra {p.reference.version}</p>}
    {p.strategy !== 'INSPECTION' && p.progress != null && <><p>Progresso da referência: {p.progress.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</p><progress max={100} value={Math.max(0, Math.min(100, p.progress))} aria-label="Progresso da referência" /></>}
    {p.strategy !== 'INSPECTION' && <><p>Distância restante: {value(p.distanceRemainingKm, 'km')}</p><p>Tempo restante: {value(p.daysRemaining, 'dias')} · Data de referência: {p.dueDate ?? 'Desconhecida'}</p></>}
    {p.strategy === 'INSPECTION' && <><p>Distância restante: {value(p.distanceRemainingKm, 'km')}</p><p>Data de referência da inspeção: {p.dueDate ?? 'Desconhecida'} · Tempo restante: {value(p.daysRemaining, 'dias')}</p></>}
    <p>Leitura: {value(p.latestReading?.km, 'km')} · Data: {p.latestReading?.readingDate ?? 'Desconhecida'}{p.mileageIsStale ? ' · Quilometragem desatualizada' : ''}</p>
    {p.partialCoverage && <p>Dados parciais: nem todas as dimensões da referência estão disponíveis.</p>}
    <p>Última referência efetiva: {baseline?.date ?? 'Data desconhecida'} · {value(baseline?.km, 'km')} · Precisão: {baseline ? ({ EXACT: 'Exata', APPROXIMATE: 'Aproximada', UNKNOWN: 'Desconhecida' }[baseline.precision]) : 'Desconhecida'}{baselineOrigin(baseline)}</p>
    {p.coolantHistory && <p>Última troca completa: {p.coolantHistory.fullChange?.date ?? 'Data desconhecida'} · {value(p.coolantHistory.fullChange?.km, 'km')} · Precisão: {p.coolantHistory.fullChange ? ({ EXACT: 'Exata', APPROXIMATE: 'Aproximada', UNKNOWN: 'Desconhecida' }[p.coolantHistory.fullChange.precision]) : 'Desconhecida'} · Tempo decorrido: {value(p.coolantHistory.elapsedDays, 'dias')} · Distância percorrida: {value(p.coolantHistory.elapsedKm, 'km')}</p>}
    <p>Última inspeção: {inspection ? `${inspection.serviceDate} · ${value(inspection.km, 'km')} · Constatações: ${inspection.action.findings || 'Não informadas'}` : 'Não registrada'}</p>
    <details><summary>Fonte e condições</summary>
      {p.userReference && p.reference && <p>Referência técnica substituída pela vida útil declarada: {value(p.reference.intervalKm, 'km')} · {value(p.reference.intervalMonths, 'meses')} · versão da regra {p.reference.version}</p>}
      {p.userReference && p.source && <p>Fonte da referência técnica substituída:</p>}
      <p>Condições da referência: {p.reference?.conditions ?? 'Não informadas'}</p>
      <p>Fonte: {p.source?.title ?? 'Não informada'}{p.source && ` · ${p.source.urlOrDocumentId} · ${p.source.sectionOrPage ?? 'seção não informada'} · ${p.source.reviewStatus} · consulta ${p.source.retrievedOn}`}</p>
      <p>Condições da fonte: {p.source?.conditions ?? 'Não informadas'}</p>
      {p.source?.notes && <p>{p.source.notes}</p>}
    </details>
  </div>;
}

type Drafts = MutableRefObject<Record<string, Record<string, string>>>;

function BaselineForm({ p, baseline, reload, drafts, updateDrafts, onFailure }: { p: Projection; baseline: Baseline | null; reload: () => void; drafts: Drafts; updateDrafts: () => void; onFailure: (message: string) => void }) {
  const draftKey = `baseline:${p.vehicleComponentId}:${baseline?.baselineId ?? 'new'}`;
  const draft = drafts.current[draftKey];
  const [date, setDate] = useState(draft?.date ?? baseline?.date ?? '');
  const [km, setKm] = useState(draft?.km ?? (baseline?.km == null ? '' : String(baseline.km)));
  const [purpose, setPurpose] = useState<'SERVICE' | 'INSTALLATION' | 'COOLANT_FULL_CHANGE'>((draft?.purpose as 'SERVICE' | 'INSTALLATION' | 'COOLANT_FULL_CHANGE' | undefined) ?? baseline?.purpose ?? (p.strategy === 'THEORETICAL_LIFESPAN' ? 'INSTALLATION' : 'SERVICE'));
  const [reason, setReason] = useState(draft?.reason ?? '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault(); setMessage('');
    if (!date && !km) { setMessage('Informe uma data ou quilometragem aproximada.'); return; }
    if (km && (!/^\d+$/.test(km) || !Number.isSafeInteger(Number(km)))) { setMessage('Informe uma quilometragem inteira válida.'); return; }
    setBusy(true);
    const submittedDraft = drafts.current[draftKey];
    try {
      if (baseline) await commands.correctRecord({ entityType: 'BASELINE_DECLARATION', entityId: baseline.baselineId, expectedRevision: baseline.revision, replacementValues: { purpose, date: date || null, km: km ? Number(km) : null, precision: baseline.precision, origin: 'USER_DECLARATION' }, reason });
      else await commands.declareBaseline({ vehicleComponentId: p.vehicleComponentId, purpose, date: date || null, km: km ? Number(km) : null, precision: 'APPROXIMATE' });
      if (drafts.current[draftKey] === submittedDraft) delete drafts.current[draftKey];
      updateDrafts(); reload(); setMessage('Premissa salva.');
    } catch (error) { onFailure(errorMessage(error, 'Não foi possível salvar a premissa. Confira os valores e a sequência dos registros.')); }
    finally { setBusy(false); }
  }
  return <form onSubmit={save} onChangeCapture={event => { const form = event.currentTarget; drafts.current[draftKey] = { date: (form.elements.namedItem('date') as HTMLInputElement).value, km: (form.elements.namedItem('km') as HTMLInputElement).value, purpose: (form.elements.namedItem('purpose') as HTMLSelectElement).value, reason: (form.elements.namedItem('reason') as HTMLInputElement | null)?.value ?? '' }; updateDrafts(); }}><fieldset disabled={busy}><legend>{baseline ? `Declaração ${baseline.createdAt} · revisão ${baseline.revision}` : 'Referência aproximada'}</legend>
    <label>Finalidade<select name="purpose" value={purpose} onChange={e => setPurpose(e.target.value as typeof purpose)}><option value="SERVICE">Serviço</option><option value="INSTALLATION">Instalação</option>{p.coolantHistory && <option value="COOLANT_FULL_CHANGE">Troca completa do líquido</option>}</select></label>
    <label>Data aproximada<input name="date" type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
    <label>Quilometragem aproximada<input name="km" type="number" min="0" step="1" value={km} onChange={e => setKm(e.target.value)} /></label>
    {baseline && <label>Motivo da correção da referência<input name="reason" required value={reason} onChange={e => setReason(e.target.value)} /></label>}
    <button>{baseline ? 'Corrigir referência aproximada' : 'Salvar referência aproximada'}</button>
    {message && <p role="status">{message}</p>}
  </fieldset></form>;
}

function Assumptions({ p, baselines, reload, drafts, updateDrafts, onFailure }: { p: Projection; baselines: Baseline[]; reload: () => void; drafts: Drafts; updateDrafts: () => void; onFailure: (message: string) => void }) {
  const draftKey = `lifespan:${p.vehicleComponentId}`;
  const draft = drafts.current[draftKey];
  const [lifespan, setLifespan] = useState(draft?.lifespan ?? (p.userReference ? String(p.userReference.lifespanKm) : ''));
  const [reason, setReason] = useState(draft?.reason ?? '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault(); setMessage('');
    if (!/^\d+$/.test(lifespan) || !Number.isSafeInteger(Number(lifespan)) || Number(lifespan) === 0) { setMessage('Informe uma quilometragem inteira válida.'); return; }
    setBusy(true);
    const submittedDraft = drafts.current[draftKey];
    try {
      if (p.userReference) await commands.correctRecord({ entityType: 'USER_REFERENCE', entityId: p.userReference.referenceId, expectedRevision: p.userReference.revision, replacementValues: { lifespanKm: Number(lifespan) }, reason });
      else await commands.setUserReference({ vehicleComponentId: p.vehicleComponentId, lifespanKm: Number(lifespan) });
      if (drafts.current[draftKey] === submittedDraft) delete drafts.current[draftKey];
      updateDrafts(); reload(); setMessage('Premissa salva.');
    } catch (error) { onFailure(errorMessage(error, 'Não foi possível salvar a premissa. Confira os valores e a sequência dos registros.')); }
    finally { setBusy(false); }
  }
  return <details><summary>Declarar premissas do usuário</summary>
    <p>{p.coolantHistory ? 'Valores aproximados declarados por você são premissas, não evidência verificada.' : 'Valores aproximados declarados por você são premissas, não evidência verificada. A vida útil teórica exige uma referência de instalação.'}</p>
    {baselines.map(baseline => <BaselineForm key={`${baseline.baselineId}:${baseline.revision}`} p={p} baseline={baseline} reload={reload} drafts={drafts} updateDrafts={updateDrafts} onFailure={onFailure} />)}
    <BaselineForm p={p} baseline={null} reload={reload} drafts={drafts} updateDrafts={updateDrafts} onFailure={onFailure} />
    {!p.coolantHistory && (p.strategy === 'UNKNOWN' || p.strategy === 'THEORETICAL_LIFESPAN') && <form onSubmit={save} onChangeCapture={event => { const form = event.currentTarget; drafts.current[draftKey] = { lifespan: (form.elements.namedItem('lifespan') as HTMLInputElement).value, reason: (form.elements.namedItem('reason') as HTMLInputElement | null)?.value ?? '' }; updateDrafts(); }}><fieldset disabled={busy}><legend>Vida útil teórica declarada</legend>
      <label>Vida útil estimada em km<input name="lifespan" required type="number" min="1" step="1" value={lifespan} onChange={e => setLifespan(e.target.value)} /></label>
      {p.userReference && <><p>Declarada em {p.userReference.createdAt} · revisão {p.userReference.revision}</p><label>Motivo da correção<input name="reason" required value={reason} onChange={e => setReason(e.target.value)} /></label></>}
      <button>{p.userReference ? 'Corrigir vida útil' : 'Salvar vida útil'}</button></fieldset></form>}
    {message && <p role="status">{message}</p>}
  </details>;
}

export function Projections({ vehicle, demo, onClose, onChanged, onDirtyChange, refreshVersion = 0 }: { vehicle: VehicleSummary; demo: boolean; onClose: () => void; onChanged?: () => void; onDirtyChange?: (value: boolean) => void; refreshVersion?: number }) {
  const drafts = useRef<Record<string, Record<string, string>>>({});
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  function updateDrafts() { if (mounted.current) onDirtyChange?.(Object.keys(drafts.current).length > 0); }
  const [data, setData] = useState<{ projections: Projection[]; components: Components; baselines: Baseline[]; actions: Contracts['correction_records'][1]['actions']; tireError: boolean; version: number; declarationVersion: number; vehicleId: string } | null>(null);
  const [declarationVersion, setDeclarationVersion] = useState(0);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saveError, setSaveError] = useState('');
  const request = useRef(0);
  const vehicleId = vehicle.vehicle.vehicleId;
  const currentVehicle = useRef(vehicleId);
  currentVehicle.current = vehicleId;
  const invalidate = useCallback(() => {
    if (currentVehicle.current === vehicleId) { onChanged?.(); setSaveError(''); setSuccess('Premissa salva.'); setDeclarationVersion(version => version + 1); }
  }, [vehicleId, onChanged]);
  const load = useCallback(async () => {
    const current = ++request.current;
    setData(null);
    setError('');
    try {
      const [projections, components, records, tires] = await Promise.all([commands.getVehicleProjections({ vehicleId }), commands.listComponents({ vehicleId }), commands.correctionRecords({ vehicleId }), (hasTires(vehicle) ? commands.tireAssignments({ vehicleId }) : Promise.resolve(undefined)).then(value => ({ value, failed: false }), () => ({ value: undefined, failed: true }))]);
      if (current === request.current) setData({ projections: projections.projections, components: tires.failed ? hideTirePositions(components.components) : bindTires(components.components, tires.value), baselines: records.baselines ?? [], actions: records.actions ?? [], tireError: tires.failed, version: refreshVersion, declarationVersion, vehicleId });
    } catch (error) {
      if (current !== request.current) return;
      setError('Não foi possível carregar as referências.');
      throw error;
    }
  }, [vehicleId, vehicle.vehicle.templateId, vehicle.vehicle.templateVersion, refreshVersion, declarationVersion]);
  useEffect(() => { load().catch(() => {}); return () => { request.current++; }; }, [load]);
  const currentData = data?.version === refreshVersion && data.declarationVersion === declarationVersion && data.vehicleId === vehicleId ? data : null;
  return <section className="empty-state"><h2>Referências de {vehicle.vehicle.nickname}</h2><button type="button" onClick={onClose}>Fechar referências</button>
    <p>Perfil fixado: {formatProfile(vehicle.vehicle.usageProfile)} · Versão do modelo fixado: {vehicle.vehicle.templateVersion}</p>
    {demo && <p>Exemplos fictícios para demonstração, sem aplicação verificada.</p>}
    {success && <p role="status">{success}</p>}
    {saveError && <p role="alert">{saveError}</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => { load().catch(() => {}); }}>Tentar novamente</button></p>}
    {!currentData && !error && <p>Carregando referências...</p>}
    {currentData && <><p>{currentData.projections.length} componentes · {currentData.projections.filter(p => p.trackingState !== 'UNKNOWN').length} acompanhados · {currentData.projections.filter(p => p.scheduleState === 'UNKNOWN').length} sem situação conhecida</p>
      {currentData.tireError && <p role="alert">Posições dos pneus indisponíveis.</p>}
      {currentData.projections.length === 0 && <p>Nenhum componente disponível.</p>}
      {currentData.projections.map(p => <article key={p.vehicleComponentId}><h3>{componentLabel(currentData.components.find(c => c.component.vehicleComponentId === p.vehicleComponentId)?.definition)}</h3>{p.coolantHistory ? <CoolantProjections vehicleId={vehicleId} componentId={p.vehicleComponentId} actions={currentData.actions.map(entry => entry.action).filter(action => action.vehicleComponentId === p.vehicleComponentId)} drafts={drafts} updateDrafts={updateDrafts} reload={invalidate} onFailure={message => { if (mounted.current && currentVehicle.current === vehicleId) { setSuccess(''); setSaveError(message); } }} /> : <ProjectionDetails projection={p} />}<Assumptions key={`${p.vehicleComponentId}:${p.userReference?.revision ?? ''}`} p={p} baselines={currentData.baselines.filter(b => b.vehicleComponentId === p.vehicleComponentId)} reload={invalidate} drafts={drafts} updateDrafts={updateDrafts} onFailure={message => { if (mounted.current && currentVehicle.current === vehicleId) { setSuccess(''); setSaveError(message); } }} /></article>)}
    </>}
  </section>;
}
