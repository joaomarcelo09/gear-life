import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { commands, type Contracts, type VehicleSummary } from './commands';
import { labels } from './CorrectionDetails';
import { MaintenanceEntry, formatCost } from './Maintenance';
import { ProjectionDetails, formatProfile } from './Projections';

type Components = Contracts['list_components'][1]['components'];
type Data = { vehicleId: string; components: Components; projections: Contracts['get_vehicle_projections'][1]['projections']; history: Contracts['list_maintenance_history'][1]['entries'] };

export function ComponentWorkspace({ vehicle, onClose, onSaved, onCommitted, updateVersion = 0, startWrite, endWrite }: { startWrite?: () => boolean; endWrite?: () => void; vehicle: VehicleSummary; onClose: () => void; onSaved: () => Promise<void>; onCommitted?: () => void; updateVersion?: number }) {
  const vehicleId = vehicle.vehicle.vehicleId;
  const [loaded, setData] = useState<Data | null>(null);
  const data = loaded?.vehicleId === vehicleId ? loaded : null;
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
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
      const [components, projections, history] = await Promise.all([commands.listComponents({ vehicleId }), commands.getVehicleProjections({ vehicleId }), commands.listMaintenanceHistory({ vehicleId })]);
      if (current !== request.current) return;
      setData({ vehicleId, components: components.components, projections: projections.projections, history: history.entries });
      setSelected(previous => components.components.some(item => item.component.vehicleComponentId === previous) ? previous : '');
    } catch (error) {
      if (current === request.current) setError('Não foi possível carregar os componentes.');
      throw error;
    }
  }, [vehicleId]);
  useEffect(() => { load().catch(() => {}); return () => { request.current++; operation.current++; }; }, [load]);
  useEffect(() => {
    if (previousUpdate.current === updateVersion) return;
    previousUpdate.current = updateVersion;
    refresh().catch(() => {});
  }, [updateVersion]);
  const filtered = (data?.components ?? []).filter(({ definition }) => `${definition.system} ${definition.position ?? ''} ${definition.displayName}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const groups: { system: string; positions: { name: string; entries: Components }[] }[] = [];
  for (const entry of filtered) {
    let group = groups.find(value => value.system === entry.definition.system);
    if (!group) { group = { system: entry.definition.system, positions: [] }; groups.push(group); }
    const name = entry.definition.position || 'Sem posição';
    let position = group.positions.find(value => value.name === name);
    if (!position) { position = { name, entries: [] }; group.positions.push(position); }
    position.entries.push(entry);
  }
  const ordered = groups.flatMap(group => group.positions.flatMap(position => position.entries));
  const item = data?.components.find(entry => entry.component.vehicleComponentId === selected);
  const projection = data?.projections.find(entry => entry.vehicleComponentId === selected);
  const history = data?.history.filter(entry => entry.actions.some(action => action.vehicleComponentId === selected)) ?? [];
  function select(id: string) { setSelected(id); setShowForm(false); }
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
    select(nextId);
    buttons.current[nextId]?.focus();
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
    {stale && refreshing && !error && <p role="status">Atualizando dados...</p>}
    {stale && !refreshing && !error && <p role="alert">Não foi possível atualizar todos os dados. <button type="button" disabled={busy || refreshing} onClick={() => { retrySaved().catch(() => {}); }}>Tentar novamente</button></p>}
    {!data && !error && <p>Carregando componentes...</p>}
    {data && <div className="workspace-grid">
      <nav aria-label="Componentes"><label>Buscar componentes<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        {filtered.length === 0 && <p>{data.components.length ? 'Nenhum componente encontrado.' : 'Nenhum componente disponível para este veículo.'}</p>}
        {groups.map(group => <section key={group.system}><h3>{group.system}</h3>
          {group.positions.map(position => <div key={position.name}><h4>{position.name}</h4><ul className="component-list">
            {position.entries.map(entry => <li key={entry.component.vehicleComponentId}><button type="button" ref={node => { buttons.current[entry.component.vehicleComponentId] = node; }} aria-pressed={selected === entry.component.vehicleComponentId} onKeyDown={event => navigate(event, entry.component.vehicleComponentId)} onClick={() => select(entry.component.vehicleComponentId)}>{entry.definition.displayName} · {position.name}{position.entries.filter(other => other.definition.displayName === entry.definition.displayName).length > 1 && ` · ${entry.component.vehicleComponentId}`}</button></li>)}
          </ul></div>)}
        </section>)}
      </nav>
      <div className="workspace-viewport" role="region" aria-label="Visualização do veículo"><p>Visualização do modelo indisponível.</p><p>Use a lista para selecionar e registrar cuidados dos componentes.</p></div>
      <section className="workspace-details" aria-label="Detalhes do componente">
        {!item ? <p>Selecione um componente para ver os detalhes.</p> : <><h3>{item.definition.displayName}</h3><p>{item.definition.system} · {item.definition.position || 'Sem posição'}</p>
          <button type="button" onClick={() => { setShowForm(true); form.current?.querySelector('input')?.focus(); }}>Registrar ação</button>
          {showForm && <div ref={form}><MaintenanceEntry key={selected} vehicleId={vehicleId} components={data.components} busy={busy || refreshing} setBusy={setBusy} startWrite={startWrite} endWrite={endWrite} onSaved={() => { onCommitted?.(); return saved(); }} refreshVersion={version} initialComponentId={selected} autoFocus /></div>}
          {!stale && <>
          {projection ? <><ProjectionDetails projection={projection} /><p>Último serviço: {projection.latestService ? `${projection.latestService.serviceDate} · ${projection.latestService.km.toLocaleString('pt-BR')} km` : 'Não registrado'}</p></> : <p>Referência e projeção indisponíveis para este componente.</p>}
          <h4>Histórico do componente</h4>{history.length === 0 ? <p>Nenhuma manutenção registrada.</p> : <ul>{history.map(({ event, actions }) => <li key={event.eventId}>{event.serviceDate} · {event.km.toLocaleString('pt-BR')} km · {event.costCents === null ? 'Custo não informado' : formatCost(event.costCents)}<ul>{actions.filter(action => action.vehicleComponentId === selected).map(action => <li key={action.actionId}>{labels[action.type]}{action.findings && ` · ${action.findings}`}</li>)}</ul></li>)}</ul>}
          </>}
        </>}
      </section>
    </div>}
    {data && <button type="button" disabled={busy || refreshing} onClick={() => { (stale ? retrySaved() : refresh()).catch(() => {}); }}>Atualizar componentes</button>}
  </section>;
}
