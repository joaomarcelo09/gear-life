import { compatibleMeasurements, MeasurementDetails } from './Measurement';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { commands, type Contracts, type VehicleSummary } from './commands';
import { FluidDisplay, componentLabel, labels, positionLabel } from './CorrectionDetails';
import { MaintenanceEntry, formatCost } from './Maintenance';
import { ProjectionDetails, formatProfile } from './Projections';
import { VehicleViewport } from './VehicleViewport';
import { bindTires, hasTires, loadTires, positionAtService, sceneTires } from './tireBinding';

type Components = Contracts['list_components'][1]['components'];
type Data = { vehicleId: string; components: Components; projections: Contracts['get_vehicle_projections'][1]['projections']; history: Contracts['list_maintenance_history'][1]['entries']; tires: Awaited<ReturnType<typeof loadTires>>; tireError: boolean };

export function ComponentWorkspace({ vehicle, onClose, onSaved, onCommitted, onDirtyChange, updateVersion = 0, startWrite, endWrite, reduced = false }: { onDirtyChange?: (value: boolean) => void; reduced?: boolean; startWrite?: () => boolean; endWrite?: () => void; vehicle: VehicleSummary; onClose: () => void; onSaved: () => Promise<void>; onCommitted?: () => void; updateVersion?: number }) {
  const vehicleId = vehicle.vehicle.vehicleId;
  const [loaded, setData] = useState<Data | null>(null);
  const data = loaded?.vehicleId === vehicleId ? loaded : null;
  const [selected, setSelected] = useState('');
  const [selectionVersion, setSelectionVersion] = useState(0);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const dirty = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const details = useRef<HTMLElement>(null);
  const [version, setVersion] = useState(0);
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);
  const operation = useRef(0);
  const previousUpdate = useRef(updateVersion);
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  const form = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    const current = ++request.current;
    setError('');
    try {
      const [components, projections, history, tireResult] = await Promise.all([commands.listComponents({ vehicleId }), commands.getVehicleProjections({ vehicleId }), commands.listMaintenanceHistory({ vehicleId }), loadTires(vehicle).then(value => ({ value, failed: false }), () => ({ value: null, failed: true }))]);
      if (current !== request.current) return;
      const tires = tireResult.value;
      const entries = tireResult.failed ? components.components.map(item => item.definition.componentDefinitionId.startsWith('synthetic-uno-tire-') ? { ...item, definition: { ...item.definition, position: '' } } : item) : bindTires(components.components, tires?.state);
      setData({ vehicleId, components: entries, projections: projections.projections, history: history.entries, tires, tireError: tireResult.failed });
      setSelected(previous => components.components.some(item => item.component.vehicleComponentId === previous) ? previous : '');
    } catch (error) {
      if (current === request.current) setError('Não foi possível carregar os componentes.');
      throw error;
    }
  }, [vehicleId, vehicle.vehicle.templateId, vehicle.vehicle.templateVersion]);
  useEffect(() => { load().catch(() => {}); return () => { request.current++; operation.current++; }; }, [load]);
  useEffect(() => {
    if (previousUpdate.current === updateVersion) return;
    previousUpdate.current = updateVersion;
    refresh().catch(() => {});
  }, [updateVersion]);
  const filtered = (data?.components ?? []).filter(({ definition }) => `${definition.system} ${definition.position ?? ''} ${positionLabel(definition.position)} ${definition.displayName}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const groups: { system: string; positions: { name: string; entries: Components }[] }[] = [];
  for (const entry of filtered) {
    let group = groups.find(value => value.system === entry.definition.system);
    if (!group) { group = { system: entry.definition.system, positions: [] }; groups.push(group); }
    const name = positionLabel(entry.definition.position);
    let position = group.positions.find(value => value.name === name);
    if (!position) { position = { name, entries: [] }; group.positions.push(position); }
    position.entries.push(entry);
  }
  const ordered = groups.flatMap(group => group.positions.flatMap(position => position.entries));
  const item = data?.components.find(entry => entry.component.vehicleComponentId === selected);
  const projection = data?.projections.find(entry => entry.vehicleComponentId === selected);
  const history = data?.history.filter(entry => entry.actions.some(action => action.vehicleComponentId === selected)) ?? [];
  const measurements = [...history].reverse().flatMap(({ event, actions }) => actions.filter(action => action.vehicleComponentId === selected).map(action => ({ event, action })));
  function select(id: string) {
    if (id !== selected && dirty.current && !window.confirm('Descartar as alterações não salvas?')) return false;
    if (id !== selected) { dirty.current = false; onDirtyChange?.(false); setShowForm(false); }
    setSelected(id);
    setSelectionVersion(value => value + 1);
    return true;
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>, id: string) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = ordered.findIndex(entry => entry.component.vehicleComponentId === id);
    let next = index;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ordered.length - 1;
    else if (event.key === 'ArrowDown') next = Math.min(ordered.length - 1, index + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    const nextId = ordered[next].component.vehicleComponentId;
    if (select(nextId)) buttons.current[nextId]?.focus();
  }
  async function saved() {
    const current = ++operation.current;
    setStale(true);
    setRefreshing(true);
    try {
      const results = await Promise.allSettled([load(), onSaved()]);
      const failure = results.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
      if (current === operation.current) { setStale(false); setVersion(value => value + 1); }
    } finally {
      if (current === operation.current) setRefreshing(false);
    }
  }
  async function retrySaved() {
    if (startWrite && !startWrite()) return;
    try { await saved(); } finally { endWrite?.(); }
  }
  async function refresh() {
    const current = ++operation.current;
    setStale(true);
    setRefreshing(true);
    try { await load(); if (current === operation.current) setStale(false); }
    finally { if (current === operation.current) setRefreshing(false); }
  }
  return <section className="empty-state workspace" aria-label="Explorador de componentes">
    <div className="workspace-heading"><div><h2>Componentes de {vehicle.vehicle.nickname}</h2><p>Perfil: {formatProfile(vehicle.vehicle.usageProfile)} · Modelo versão {vehicle.vehicle.templateVersion}</p></div><button type="button" onClick={onClose}>Fechar explorador</button></div>
    {error && <p role="alert">{error} <button type="button" disabled={busy || refreshing} onClick={() => { (stale ? retrySaved() : load()).catch(() => {}); }}>Tentar novamente</button></p>}
    {data?.tireError && <p role="alert">Não foi possível carregar as posições e os rodízios dos pneus. <button type="button" disabled={busy || refreshing} onClick={() => { load().catch(() => {}); }}>Tentar novamente</button></p>}
    {stale && refreshing && !error && <p role="status">Atualizando dados...</p>}
    {stale && !refreshing && !error && <p role="alert">Não foi possível atualizar todos os dados. <button type="button" disabled={busy || refreshing} onClick={() => { retrySaved().catch(() => {}); }}>Tentar novamente</button></p>}
    {!data && !error && <p>Carregando componentes...</p>}
    {data && <div className="workspace-grid">
      <VehicleViewport reduced={reduced} key={vehicleId} vehicle={vehicle} components={data.components} tireAssignments={data.tireError && hasTires(vehicle) ? null : sceneTires(data.components, data.tires?.state)} selected={selected} selectionVersion={selectionVersion} onSelect={select} />
      <nav aria-label="Componentes"><label>Buscar componentes<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        {item && <button type="button" className="details-link" onClick={() => { details.current?.focus(); details.current?.scrollIntoView?.({ block: 'start' }); }}>Ir para detalhes de {item.definition.displayName}</button>}
        {filtered.length === 0 && <p>{data.components.length ? 'Nenhum componente encontrado.' : 'Nenhum componente disponível para este veículo.'}</p>}
        {groups.map(group => <section key={group.system}><h3>{group.system}</h3>
          {group.positions.map(position => <div key={position.name}><h4>{position.name}</h4><ul className="component-list">
            {position.entries.map(entry => <li key={entry.component.vehicleComponentId}><button type="button" ref={node => { buttons.current[entry.component.vehicleComponentId] = node; }} aria-pressed={selected === entry.component.vehicleComponentId} onKeyDown={event => navigate(event, entry.component.vehicleComponentId)} onClick={() => select(entry.component.vehicleComponentId)}>{componentLabel(entry.definition)}{!entry.definition.position && ` · ${position.name}`}{position.entries.filter(other => other.definition.displayName === entry.definition.displayName).length > 1 && ` · ${entry.component.vehicleComponentId}`}</button></li>)}
          </ul></div>)}
        </section>)}
      </nav>
      <section ref={details} tabIndex={-1} className="workspace-details" aria-label="Detalhes do componente">
        {!item ? <p>Selecione um componente para ver os detalhes.</p> : <><h3>{item.definition.displayName}</h3><p>{item.definition.system} · {positionLabel(item.definition.position)}</p>
          <button type="button" onClick={() => { setShowForm(true); form.current?.querySelector('input')?.focus(); }}>Registrar ação</button>
          {showForm && <div ref={form} onChangeCapture={() => { dirty.current = true; onDirtyChange?.(true); }} onClickCapture={event => { if ((event.target as HTMLElement).closest('button[type="button"]')) { dirty.current = true; onDirtyChange?.(true); } }}><MaintenanceEntry key={selected} vehicleId={vehicleId} components={data.components} busy={busy || refreshing} setBusy={setBusy} startWrite={startWrite} endWrite={endWrite} onSaved={() => { dirty.current = false; if (mounted.current) onDirtyChange?.(false); onCommitted?.(); return saved(); }} refreshVersion={version} initialComponentId={selected} autoFocus /></div>}
          {!stale && <>
          {projection ? <><ProjectionDetails projection={projection} /><p>Último serviço: {projection.latestService ? `${projection.latestService.serviceDate} · ${projection.latestService.km.toLocaleString('pt-BR')} km` : 'Não registrado'}</p></> : <p>Referência e projeção indisponíveis para este componente.</p>}
          <h4>Medições em ordem cronológica</h4>
          <ul>{measurements.filter(({ action }) => action.measurement).map(({ event, action }) => {
            const index = measurements.findIndex(item => item.action.actionId === action.actionId);
            const previous = measurements[index - 1];
            return <li key={action.actionId}>{event.serviceDate} · {event.km.toLocaleString('pt-BR')} km <MeasurementDetails measurement={action.measurement} />{previous && compatibleMeasurements(previous.action.measurement, action.measurement) && <span>Comparável à medição anterior informada</span>}</li>;
          })}</ul>
          {data.tires && <><h4>Rodízios do pneu</h4><ul>{data.tires.rotations.filter(rotation => rotation.before.some(entry => entry.vehicleComponentId === selected)).map(rotation => <li key={rotation.rotationId}>{rotation.rotationDate} · {rotation.km.toLocaleString('pt-BR')} km · {positionLabel(rotation.before.find(entry => entry.vehicleComponentId === selected)?.position)} → {positionLabel(rotation.after.find(entry => entry.vehicleComponentId === selected)?.position)}</li>)}</ul></>}<h4>Histórico do componente</h4>{history.length === 0 ? <p>Nenhuma manutenção registrada.</p> : <ul>{history.map(({ event, actions }) => <li key={event.eventId}>{event.serviceDate} · {event.km.toLocaleString('pt-BR')} km · {event.costCents === null ? 'Custo não informado' : formatCost(event.costCents)}<ul>{actions.filter(action => action.vehicleComponentId === selected).map(action => <li key={action.actionId}>{labels[action.type]}{data.tires && positionAtService(selected, event.serviceDate, event.km, data.tires.state, data.tires.rotations) !== undefined && ` · Posição no serviço: ${positionAtService(selected, event.serviceDate, event.km, data.tires.state, data.tires.rotations) === null ? 'Indeterminada' : positionLabel(positionAtService(selected, event.serviceDate, event.km, data.tires.state, data.tires.rotations))}`}{action.findings && ` · ${action.findings}`}<MeasurementDetails measurement={action.measurement} />{action.fluidDetails && <FluidDisplay details={action.fluidDetails} />}</li>)}</ul></li>)}</ul>}
          </>}
        </>}
      </section>
    </div>}
    {data && <button type="button" disabled={busy || refreshing} onClick={() => { (stale ? retrySaved() : refresh()).catch(() => {}); }}>Atualizar componentes</button>}
  </section>;
}
