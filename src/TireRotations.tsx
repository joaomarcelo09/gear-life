import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { commands, type Contracts, type TireAssignment, type TireAssignmentState, type TirePosition, type TireRotation } from './commands';
import { positionLabel } from './CorrectionDetails';
import { errorMessage } from './errors';

type Components = Contracts['list_components'][1]['components'];
type Audit = Contracts['correction_records'][1]['audits'][number];
const positions: TirePosition[] = ['FL', 'FR', 'RL', 'RR'];

type Draft = { before: TireAssignment[]; after: TireAssignment[]; date: string; km: string; notes: string; reason: string; rotation: TireRotation | null };

export function TireRotations({ vehicleId, onClose, onDirtyChange, startWrite, endWrite, onCommitted }: { vehicleId: string; onClose: () => void; onDirtyChange: (value: boolean) => void; startWrite: () => boolean; endWrite: () => void; onCommitted: () => void }) {
  const [state, setState] = useState<TireAssignmentState | null>(null);
  const [components, setComponents] = useState<Components>([]);
  const [rotations, setRotations] = useState<TireRotation[]>([]);
  const [audits, setAudits] = useState<Audit[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    const [assignments, history, items, records] = await Promise.all([commands.tireAssignments({ vehicleId }), commands.tireRotations({ vehicleId }), commands.listComponents({ vehicleId }), commands.correctionRecords({ vehicleId })]);
    if (current !== request.current) return;
    setState(assignments); setRotations(history); setComponents(items.components); setAudits(records.audits); setStale(false); setError('');
  }, [vehicleId]);
  useEffect(() => { load().catch(() => setError('Não foi possível carregar as posições dos pneus.')); return () => { request.current++; }; }, [load]);
  function name(id: string) { return components.find(item => item.component.vehicleComponentId === id)?.definition.displayName ?? 'Pneu indisponível'; }
  function change(next: Draft) { setDraft(next); onDirtyChange(true); }
  function begin(rotation: TireRotation | null) {
    if (!state) return;
    if (draft && !window.confirm('Descartar as alterações não salvas?')) return;
    setDraft({ before: rotation?.before ?? state.assignments, after: rotation?.after ?? state.assignments, date: rotation?.rotationDate ?? '', km: rotation ? String(rotation.km) : '', notes: rotation?.notes ?? '', reason: '', rotation });
    onDirtyChange(false); setError('');
  }
  function cancel() {
    if (draft && !window.confirm('Descartar as alterações não salvas?')) return;
    setDraft(null); onDirtyChange(false); setError('');
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!state || !draft || busy || stale) return;
    const ids = draft.after.map(item => item.vehicleComponentId);
    if (ids.length !== 4 || new Set(ids).size !== 4 || ids.some(id => !draft.before.some(item => item.vehicleComponentId === id))) { setError('Escolha cada pneu uma única vez.'); return; }
    if (draft.after.every(item => draft.before.some(previous => previous.position === item.position && previous.vehicleComponentId === item.vehicleComponentId))) { setError('Altere pelo menos duas posições.'); return; }
    if (!draft.date || draft.km.trim() === '' || !Number.isSafeInteger(Number(draft.km)) || Number(draft.km) < 0 || (draft.rotation && !draft.reason.trim())) { setError(draft.rotation ? 'Informe data, quilometragem válida e o motivo da correção.' : 'Informe data e quilometragem válida.'); return; }
    if (!startWrite()) return;
    setBusy(true); setError('');
    const replacement = { vehicleId, expectedRevision: state.revision, rotationDate: draft.date, km: Number(draft.km), notes: draft.notes || null, before: draft.before, after: draft.after };
    try {
      if (draft.rotation) await commands.correctTireRotation({ rotationId: draft.rotation.rotationId, expectedRotationRevision: draft.rotation.revision, replacement, reason: draft.reason });
      else await commands.recordTireRotation(replacement);
      onCommitted(); setDraft(null); onDirtyChange(false); setStale(true);
      try { await load(); } catch { setError('Rodízio salvo, mas não foi possível atualizar os dados. Atualize antes de continuar.'); }
    } catch (failure) {
      if ((failure as { code?: string })?.code === 'REVISION_CONFLICT') setStale(true);
      setError(errorMessage(failure, 'Não foi possível salvar o rodízio. Confira os dados e tente novamente.'));
    } finally { setBusy(false); endWrite(); }
  }
  return <section className="empty-state">
    <button type="button" disabled={busy} onClick={onClose}>Voltar à garagem</button>
    <h3>Rodízio de pneus</h3>
    {error && <p role="alert">{error}</p>}
    {(!state || stale) && <button type="button" disabled={busy} onClick={() => { if (draft && !window.confirm('Descartar as alterações não salvas?')) return; setDraft(null); onDirtyChange(false); load().catch(() => setError('Não foi possível atualizar as posições dos pneus.')); }}>Atualizar posições</button>}
    {state && <>
      <h4>Posições atuais</h4><ul>{positions.map(position => <li key={position}>{positionLabel(position)}: {name(state.assignments.find(item => item.position === position)?.vehicleComponentId ?? '')}</li>)}</ul>
      <button type="button" disabled={busy || stale} onClick={() => begin(null)}>Novo rodízio</button>
      {draft && <form onSubmit={save}><fieldset disabled={busy || stale}><legend>{draft.rotation ? 'Corrigir rodízio' : 'Propor rodízio'}</legend>
        <p>Escolha a posição de cada pneu e revise antes de salvar.</p>
        {positions.map(position => <label key={position}>{positionLabel(position)}<select value={draft.after.find(item => item.position === position)?.vehicleComponentId ?? ''} onChange={event => change({ ...draft, after: draft.after.map(item => item.position === position ? { ...item, vehicleComponentId: event.target.value } : item) })}>{draft.before.map(item => <option key={item.vehicleComponentId} value={item.vehicleComponentId}>{name(item.vehicleComponentId)}</option>)}</select></label>)}
        <label>Data do rodízio<input type="date" required value={draft.date} onChange={event => change({ ...draft, date: event.target.value })} /></label>
        <label>Quilometragem do rodízio<input type="number" min="0" step="1" required value={draft.km} onChange={event => change({ ...draft, km: event.target.value })} /></label>
        <label>Observações<textarea value={draft.notes} onChange={event => change({ ...draft, notes: event.target.value })} /></label>
        {draft.rotation && <label>Motivo da correção<input required value={draft.reason} onChange={event => change({ ...draft, reason: event.target.value })} /></label>}
        <h4>Revisão das posições</h4><ul>{positions.map(position => <li key={position}>{positionLabel(position)}: {name(draft.before.find(item => item.position === position)?.vehicleComponentId ?? '')} → {name(draft.after.find(item => item.position === position)?.vehicleComponentId ?? '')}</li>)}</ul>
        <button type="submit">{draft.rotation ? 'Salvar correção' : 'Salvar rodízio'}</button><button type="button" onClick={cancel}>Cancelar</button>
      </fieldset></form>}
      <h4>Histórico de rodízios</h4>{rotations.length === 0 && <p>Nenhum rodízio registrado.</p>}
      {rotations.map(rotation => <article key={rotation.rotationId}><h5>{rotation.rotationDate} · {rotation.km.toLocaleString('pt-BR')} km</h5><p>Observações: {rotation.notes || 'Não informadas'}</p><ul>{positions.map(position => <li key={position}>{positionLabel(position)}: {name(rotation.before.find(item => item.position === position)?.vehicleComponentId ?? '')} → {name(rotation.after.find(item => item.position === position)?.vehicleComponentId ?? '')}</li>)}</ul><button type="button" disabled={busy || stale} onClick={() => begin(rotation)}>Corrigir rodízio de {rotation.rotationDate}</button>{audits.filter(audit => audit.entityType === 'TIRE_ROTATION' && audit.entityId === rotation.rotationId).map(audit => { const prior = audit.priorValues as TireRotation; return <div key={audit.auditId}><p>Correção: {audit.reason} · {audit.correctedAt} · revisão {audit.newRevision}</p><p>Registro anterior: {prior.rotationDate} · {prior.km?.toLocaleString('pt-BR')} km · {prior.notes || 'Sem observações'}</p><ul>{prior.after?.map(item => <li key={item.position}>{positionLabel(item.position)}: {name(item.vehicleComponentId)}</li>)}</ul></div>; })}</article>)}
    </>}
  </section>;
}
