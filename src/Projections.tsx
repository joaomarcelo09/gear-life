import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { commands, type Contracts, type Projection, type VehicleSummary } from './commands';

const tracking = { UNKNOWN: 'Desconhecido', ESTIMATED: 'Estimado', TRACKED: 'Acompanhado' };
const schedule = { UNKNOWN: 'Desconhecido', NOT_DUE: 'Ainda não atingido', DUE_SOON: 'Próximo da referência', DUE: 'Referência atingida', OVERDUE: 'Referência ultrapassada', INSPECTION_REQUIRED: 'Inspeção indicada' };
const evidence = { UNKNOWN: 'Desconhecida', OFFICIAL: 'Oficial', TECHNICAL_ESTIMATE: 'Estimativa técnica', USER_ASSUMPTION: 'Premissa do usuário' };
const value = (n: number | null | undefined, suffix: string) => n == null ? 'Desconhecido' : `${n.toLocaleString('pt-BR')} ${suffix}`;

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
  return <div className="projection-details">
    <p className={`schedule-${p.scheduleState.toLowerCase()}`}>Acompanhamento: {tracking[p.trackingState]} · Situação: {status}</p>
    <p>Referência: {p.strategy === 'OFFICIAL_INTERVAL' ? 'Intervalo oficial' : p.strategy === 'THEORETICAL_LIFESPAN' ? p.userReference ? 'Vida útil teórica, referência do usuário; não é serviço obrigatório' : 'Vida útil teórica, estimativa técnica; não é serviço obrigatório' : p.strategy === 'INSPECTION' ? 'Inspeção' : 'Desconhecida'} · Evidência: {evidence[p.evidenceClass]}</p>
    <p>Calculado em: {p.asOfDate}</p>
    {p.userReference && <p>Vida útil declarada pelo usuário: {value(p.userReference.lifespanKm, 'km')} · Declarada em {p.userReference.createdAt} · revisão {p.userReference.revision}</p>}
    {p.reference && <p>Intervalo da referência: {value(p.reference.intervalKm, 'km')} · {value(p.reference.intervalMonths, 'meses')} · versão {p.reference.version}</p>}
    {p.strategy !== 'INSPECTION' && p.progress != null && <><p>Progresso da referência: {p.progress.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</p><progress max={100} value={Math.max(0, Math.min(100, p.progress))} aria-label="Progresso da referência" /></>}
    {p.strategy !== 'INSPECTION' && <><p>Distância restante: {value(p.distanceRemainingKm, 'km')}</p><p>Tempo restante: {value(p.daysRemaining, 'dias')} · Data de referência: {p.dueDate ?? 'Desconhecida'}</p></>}
    {p.strategy === 'INSPECTION' && <><p>Distância restante: {value(p.distanceRemainingKm, 'km')}</p><p>Data de referência da inspeção: {p.dueDate ?? 'Desconhecida'} · Tempo restante: {value(p.daysRemaining, 'dias')}</p></>}
    <p>Leitura: {value(p.latestReading?.km, 'km')} · Data: {p.latestReading?.readingDate ?? 'Desconhecida'}{p.mileageIsStale ? ' · Quilometragem desatualizada' : ''}</p>
    {p.partialCoverage && <p>Dados parciais: nem todas as dimensões da referência estão disponíveis.</p>}
    <p>Última referência efetiva: {baseline?.date ?? 'Data desconhecida'} · {value(baseline?.km, 'km')} · Precisão: {baseline ? ({ EXACT: 'Exata', APPROXIMATE: 'Aproximada', UNKNOWN: 'Desconhecida' }[baseline.precision]) : 'Desconhecida'}{baseline?.declaration ? ' · declaração do usuário' : baseline?.action ? ' · ação registrada' : ''}</p>
    <p>Última inspeção: {inspection ? `${inspection.serviceDate} · ${value(inspection.km, 'km')} · Constatações: ${inspection.action.findings || 'Não informadas'}` : 'Não registrada'}</p>
    <details><summary>Fonte e condições</summary>
      <p>Condições da referência: {p.reference?.conditions ?? 'Não informadas'}</p>
      <p>Fonte: {p.source?.title ?? 'Não informada'}{p.source && ` · ${p.source.urlOrDocumentId} · ${p.source.sectionOrPage ?? 'seção não informada'} · ${p.source.reviewStatus} · consulta ${p.source.retrievedOn}`}</p>
      <p>Condições da fonte: {p.source?.conditions ?? 'Não informadas'}</p>
      {p.source?.notes && <p>{p.source.notes}</p>}
    </details>
  </div>;
}

function Assumptions({ p, reload }: { p: Projection; reload: () => Promise<void> }) {
  const [date, setDate] = useState(p.baseline?.date ?? '');
  const [km, setKm] = useState(p.baseline?.km == null ? '' : String(p.baseline.km));
  const [purpose, setPurpose] = useState<'SERVICE' | 'INSTALLATION'>(p.baseline?.purpose ?? 'SERVICE');
  const [lifespan, setLifespan] = useState(p.userReference ? String(p.userReference.lifespanKm) : '');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent, kind: 'baseline' | 'reference') {
    event.preventDefault(); setMessage('');
    if (kind === 'baseline' && !date && !km) { setMessage('Informe uma data ou quilometragem aproximada.'); return; }
    const number = kind === 'baseline' ? km : lifespan;
    if (number && (!/^\d+$/.test(number) || !Number.isSafeInteger(Number(number)) || (kind === 'reference' && Number(number) === 0))) { setMessage('Informe uma quilometragem inteira válida.'); return; }
    setBusy(true);
    try {
      if (kind === 'baseline' && p.baseline) await commands.correctRecord({ entityType: 'BASELINE_DECLARATION', entityId: p.baseline.baselineId, expectedRevision: p.baseline.revision, replacementValues: { purpose, date: date || null, km: km ? Number(km) : null, precision: 'APPROXIMATE', origin: 'USER_DECLARATION' }, reason });
      else if (kind === 'baseline') await commands.declareBaseline({ vehicleComponentId: p.vehicleComponentId, purpose, date: date || null, km: km ? Number(km) : null, precision: 'APPROXIMATE' });
      else if (p.userReference) await commands.correctRecord({ entityType: 'USER_REFERENCE', entityId: p.userReference.referenceId, expectedRevision: p.userReference.revision, replacementValues: { lifespanKm: Number(lifespan) }, reason });
      else await commands.setUserReference({ vehicleComponentId: p.vehicleComponentId, lifespanKm: Number(lifespan) });
      try { await reload(); setMessage('Premissa salva.'); } catch { setMessage('Premissa salva, mas não foi possível atualizar as referências.'); }
    } catch (error) { const detail = (error as { message?: string }).message; setMessage(`Não foi possível salvar a premissa. ${detail || 'Confira os valores e a sequência dos registros.'}`); }
    finally { setBusy(false); }
  }
  return <details><summary>Declarar premissas do usuário</summary>
    <p>Valores aproximados declarados por você são premissas, não evidência verificada.</p>
    <form onSubmit={e => save(e, 'baseline')}><fieldset disabled={busy}><legend>Referência aproximada</legend>
      <label>Finalidade<select value={purpose} onChange={e => setPurpose(e.target.value as typeof purpose)}><option value="SERVICE">Serviço</option><option value="INSTALLATION">Instalação</option></select></label>
      <label>Data aproximada<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label>Quilometragem aproximada<input type="number" min="0" step="1" value={km} onChange={e => setKm(e.target.value)} /></label>
      {p.baseline && <><p>Declarada em {p.baseline.createdAt} · revisão {p.baseline.revision}</p><label>Motivo da correção da referência<input required value={reason} onChange={e => setReason(e.target.value)} /></label></>}
      <button>{p.baseline ? 'Corrigir referência aproximada' : 'Salvar referência aproximada'}</button></fieldset></form>
    {(p.strategy === 'UNKNOWN' || p.strategy === 'THEORETICAL_LIFESPAN') && <form onSubmit={e => save(e, 'reference')}><fieldset disabled={busy}><legend>Vida útil teórica declarada</legend>
      <label>Vida útil estimada em km<input required type="number" min="1" step="1" value={lifespan} onChange={e => setLifespan(e.target.value)} /></label>
      {p.userReference && <><p>Declarada em {p.userReference.createdAt} · revisão {p.userReference.revision}</p><label>Motivo da correção<input required value={reason} onChange={e => setReason(e.target.value)} /></label></>}
      <button>{p.userReference ? 'Corrigir vida útil' : 'Salvar vida útil'}</button></fieldset></form>}
    {message && <p role="status">{message}</p>}
  </details>;
}

export function Projections({ vehicle, demo, onClose, refreshVersion = 0 }: { vehicle: VehicleSummary; demo: boolean; onClose: () => void; refreshVersion?: number }) {
  const [data, setData] = useState<{ projections: Projection[]; components: Components } | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    const [projections, components] = await Promise.all([commands.getVehicleProjections({ vehicleId: vehicle.vehicle.vehicleId }), commands.listComponents({ vehicleId: vehicle.vehicle.vehicleId })]);
    if (current === request.current) { setData({ projections: projections.projections, components: components.components }); setError(''); }
  }, [vehicle.vehicle.vehicleId]);
  useEffect(() => { let active = true; load().catch(() => { if (active) setError('Não foi possível carregar as referências.'); }); return () => { active = false; request.current++; }; }, [load, refreshVersion]);
  return <section className="empty-state"><h2>Referências de {vehicle.vehicle.nickname}</h2><button type="button" onClick={onClose}>Fechar referências</button>
    <p>Perfil fixado: {vehicle.vehicle.usageProfile === 'NORMAL' ? 'Normal' : vehicle.vehicle.usageProfile === 'SEVERE' ? 'Severo' : 'Não informado'}</p>
    {demo && <p>Exemplos fictícios para demonstração, sem aplicação verificada.</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => { load().catch(() => setError('Não foi possível carregar as referências.')); }}>Tentar novamente</button></p>}
    {!data && !error && <p>Carregando referências...</p>}
    {data && <><p>{data.projections.length} componentes · {data.projections.filter(p => p.trackingState !== 'UNKNOWN').length} acompanhados · {data.projections.filter(p => p.scheduleState === 'UNKNOWN').length} sem situação conhecida</p>
      {data.projections.length === 0 && <p>Nenhum componente disponível.</p>}
      {data.projections.map(p => <article key={p.vehicleComponentId}><h3>{data.components.find(c => c.component.vehicleComponentId === p.vehicleComponentId)?.definition.displayName ?? 'Componente indisponível'}</h3><ProjectionDetails projection={p} /><Assumptions key={`${p.vehicleComponentId}:${p.userReference?.revision ?? ''}`} p={p} reload={load} /></article>)}
    </>}
  </section>;
}
