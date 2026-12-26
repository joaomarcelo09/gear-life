import { useEffect, useRef, useState, type FormEvent, type MutableRefObject } from 'react';
import { commands, type CoolantInterval, type CoolantProjection, type StoredCoolantComparison, type MaintenanceAction } from './commands';
import { errorMessage } from './errors';
import { MeasurementDetails } from './Measurement';
import { FluidDisplay } from './CorrectionDetails';
import type { CoolantEligibility, ProjectionService } from './commands';

const value = (n: number | null | undefined, unit: string) => n == null ? 'Desconhecido' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${unit}`;
type Drafts = MutableRefObject<Record<string, Record<string, string>>>;

function Interval({ interval }: { interval: CoolantInterval }) {
  return <div><p>Limite: {value(interval.targetKm, 'km')} · Data: {interval.targetDate ?? 'Desconhecida'}</p>
    <p>Distância restante: {value(interval.remainingKm, 'km')} · Dias restantes: {value(interval.remainingDays, 'dias')}</p>
    <p>Referência consumida: {value(interval.consumedPercent, '%')} · Distância: {value(interval.distancePercent, '%')} · Calendário: {value(interval.calendarPercent, '%')}</p>
    {interval.partialCoverage && <p>Dados parciais: faltam informações para uma ou mais dimensões.</p>}</div>;
}

const eligibilityMessages: Record<CoolantEligibility, string> = { NO_RULE: 'Não há regra revisada aplicável.', RULE_MISMATCH: 'A regra revisada não corresponde ao veículo, componente, uso ou evidência registrados.', MISSING_FULL_CHANGE: 'Não há troca completa conhecida para aplicar a regra.', FILL_MISMATCH: 'O preenchimento registrado não corresponde às condições da regra.', AMBIGUOUS_ADDITION: 'Uma adição não pode ser situada com segurança após a troca completa.', INCOMPATIBLE_ADDITION: 'Uma adição registrada é incompatível com a regra revisada.', APPLICABLE: 'Regra revisada aplicável.', UNREPRESENTABLE: 'Um ou mais limites oficiais não podem ser representados para esta troca.' };

function FluidRecord({ service }: { service: ProjectionService }) {
  return <div><p>Data: {service.serviceDate} · Quilometragem: {value(service.km, 'km')}</p>{service.action.fluidDetails ? <FluidDisplay details={service.action.fluidDetails} /> : <p>Detalhes do líquido desconhecidos.</p>}</div>;
}

function ComparisonForm({ vehicleId, componentId, comparison, drafts, updateDrafts, reload, onFailure }: { vehicleId: string; componentId: string; comparison?: StoredCoolantComparison; drafts: Drafts; updateDrafts: () => void; reload: () => void; onFailure: (message: string) => void }) {
  const key = `coolant:${componentId}:${comparison?.id ?? 'new'}`;
  const draft = drafts.current[key];
  const [name, setName] = useState(draft?.name ?? comparison?.reference.name ?? '');
  const [km, setKm] = useState(draft?.km ?? (comparison?.reference.intervalKm?.toString() ?? ''));
  const [months, setMonths] = useState(draft?.months ?? (comparison?.reference.intervalMonths?.toString() ?? ''));
  const [reason, setReason] = useState(draft?.reason ?? '');
  const [originRevision, setOriginRevision] = useState(draft?.revision ?? comparison?.revision.toString() ?? '');
  const conflict = !!comparison && originRevision !== comparison.revision.toString();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function save(event: FormEvent, remove = false) {
    event.preventDefault(); setMessage('');
    if (conflict) { setMessage('Resolva o conflito de revisão antes de salvar ou remover.'); return; }
    if (!reason.trim()) { setMessage('Informe o motivo para registrar a alteração.'); return; }
    if (!remove && (!name.trim() || (!km && !months) || [km, months].some(v => v && (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v)) || Number(v) <= 0)))) { setMessage('Informe um nome e pelo menos um intervalo inteiro positivo.'); return; }
    setBusy(true);
    const submitted = drafts.current[key];
    try {
      const owner = { vehicleId, componentId };
      const reference = { name: name.trim(), vehicleComponentId: componentId, intervalKm: km ? Number(km) : null, intervalMonths: months ? Number(months) : null };
      if (comparison && remove) await commands.removeCoolantComparison({ ...owner, comparisonId: comparison.id, revision: Number(originRevision), reason });
      else if (comparison) await commands.updateCoolantComparison({ ...owner, comparisonId: comparison.id, revision: Number(originRevision), reference, reason });
      else await commands.createCoolantComparison({ ...owner, reference, reason });
      if (drafts.current[key] === submitted) delete drafts.current[key];
      updateDrafts(); reload();
    } catch (error) { onFailure(errorMessage(error, 'Não foi possível salvar a comparação. Confira os valores e tente novamente.')); }
    finally { setBusy(false); }
  }
  return <form onSubmit={save} onChangeCapture={event => { const form = event.currentTarget; drafts.current[key] = { ...Object.fromEntries(['name', 'km', 'months', 'reason'].map(field => [field, (form.elements.namedItem(field) as HTMLInputElement).value])), revision: originRevision }; updateDrafts(); }}><fieldset disabled={busy}>
    <legend>{comparison ? `Editar ${comparison.reference.name} · revisão ${comparison.revision}` : 'Nova comparação opcional'}</legend>
    {conflict && comparison && <div role="alert"><p>Este rascunho foi iniciado na revisão {originRevision}; a revisão atual é {comparison.revision}. Confira os valores atuais: {comparison.reference.name} · {value(comparison.reference.intervalKm, 'km')} · {value(comparison.reference.intervalMonths, 'meses')}.</p><button type="button" onClick={() => { const revision = comparison.revision.toString(); setOriginRevision(revision); drafts.current[key] = { name, km, months, reason, revision }; updateDrafts(); }}>Manter rascunho para revisão atual</button><button type="button" onClick={() => { setName(comparison.reference.name); setKm(comparison.reference.intervalKm?.toString() ?? ''); setMonths(comparison.reference.intervalMonths?.toString() ?? ''); setReason(''); setOriginRevision(comparison.revision.toString()); delete drafts.current[key]; updateDrafts(); }}>Descartar rascunho e carregar valores atuais</button></div>}
    <label>Nome da comparação<input name="name" value={name} onChange={e => setName(e.target.value)} /></label>
    <label>Intervalo em km<input name="km" type="number" min="1" step="1" value={km} onChange={e => setKm(e.target.value)} /></label>
    <label>Intervalo em meses<input name="months" type="number" min="1" step="1" value={months} onChange={e => setMonths(e.target.value)} /></label>
    <label>Motivo da alteração<input name="reason" value={reason} onChange={e => setReason(e.target.value)} /></label>
    <button type="submit" disabled={conflict}>{comparison ? 'Salvar comparação' : 'Criar comparação'}</button>
    {comparison && <button type="button" disabled={conflict} onClick={event => void save(event as unknown as FormEvent, true)}>Remover comparação</button>}
    {message && <p role="alert">{message}</p>}
  </fieldset></form>;
}

export function CoolantProjections({ vehicleId, componentId, actions, drafts, updateDrafts, reload, onFailure }: { vehicleId: string; componentId: string; actions: MaintenanceAction[]; drafts: Drafts; updateDrafts: () => void; reload: () => void; onFailure: (message: string) => void }) {
  const [data, setData] = useState<{ projection: CoolantProjection; comparisons: StoredCoolantComparison[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  useEffect(() => {
    const current = ++request.current;
    setData(null); setError(false);
    Promise.all([commands.getCoolantProjection({ vehicleId, componentId }), commands.listCoolantComparisons({ vehicleId, componentId })]).then(([projection, comparisons]) => { if (current === request.current) setData({ projection, comparisons }); }, () => { if (current === request.current) setError(true); });
    return () => { request.current++; };
  }, [vehicleId, componentId, attempt]);
  if (error) return <p role="alert">Não foi possível carregar as comparações do líquido. <button type="button" onClick={() => setAttempt(n => n + 1)}>Tentar novamente</button></p>;
  if (!data) return <p>Carregando comparações do líquido...</p>;
  const { projection: p, comparisons } = data;
  const baseline = p.history.fullChange;
  const measured = actions.filter(action => action.measurement || action.findings);
  return <div>
    <section><h4>Histórico decorrido</h4><p>Última troca completa: {baseline?.date ?? 'Data desconhecida'} · {value(baseline?.km, 'km')} · Precisão: {baseline ? ({ EXACT: 'Exata', APPROXIMATE: 'Aproximada', UNKNOWN: 'Desconhecida' }[baseline.precision]) : 'Desconhecida'}{baseline?.declaration ? ' · declaração do usuário' : baseline?.action ? ' · ação registrada' : ''}</p>
      <p>Tempo decorrido: {value(p.history.elapsedDays, 'dias')} · Distância percorrida: {value(p.history.elapsedKm, 'km')} · Data da leitura: {p.readingDate ?? 'Desconhecida'}{p.mileageIsStale ? ' · Quilometragem desatualizada' : ''}</p><h5>Preenchimento da troca completa</h5>{p.fill ? <FluidRecord service={p.fill} /> : <p>Preenchimento desconhecido.</p>}<h5>Adições registradas</h5>{p.additions.length ? p.additions.map(service => <FluidRecord key={service.action.actionId} service={service} />) : <p>Nenhuma adição registrada.</p>}</section>
    <section><h4>Intervalo oficial revisado</h4>{p.official && p.officialRule && p.officialSource ? <><p>Fonte: {p.officialSource.title} · {p.officialSource.urlOrDocumentId} · {p.officialSource.sectionOrPage ?? 'seção não informada'} · {p.officialSource.reviewStatus} · consulta {p.officialSource.retrievedOn}</p><p>Evidência: Oficial · Regra versão {p.officialRule.version} · Condições: {p.officialRule.conditions ?? 'Não informadas'}</p>{p.eligibility === 'UNREPRESENTABLE' && <p>{eligibilityMessages.UNREPRESENTABLE}</p>}<Interval interval={p.official} /></> : <><p>Desconhecido: {eligibilityMessages[p.eligibility]}</p><p>Distância restante: Desconhecido · Dias restantes: Desconhecido</p></>}</section>
    <section><h4>Comparações do usuário</h4><p>Referências hipotéticas escolhidas por você; não são recomendações nem indicam a condição do líquido.</p>
      {p.comparisons.length === 0 && <p>Nenhuma comparação cadastrada.</p>}
      {p.comparisons.map((comparison, index) => <div key={index}><h5>{comparison.reference.name} · Comparação do usuário</h5><p>Fonte: premissa do usuário · Intervalo: {value(comparison.reference.intervalKm, 'km')} · {value(comparison.reference.intervalMonths, 'meses')}</p>{comparison.unrepresentable && <p>O limite desta comparação não pode ser representado para a troca registrada.</p>}<Interval interval={comparison.interval} /></div>)}
      {comparisons.map(comparison => <ComparisonForm key={`${comparison.id}:${comparison.revision}`} {...{ vehicleId, componentId, comparison, drafts, updateDrafts, reload, onFailure }} />)}
      <ComparisonForm {...{ vehicleId, componentId, drafts, updateDrafts, reload, onFailure }} /></section>
    <section><h4>Constatações e medições registradas</h4>{measured.length === 0 ? <p>Nenhuma constatação ou medição registrada.</p> : measured.map(action => <div key={action.actionId}>{action.findings && <p>Constatação: {action.findings}</p>}<MeasurementDetails measurement={action.measurement} /></div>)}</section>
  </div>;
}
