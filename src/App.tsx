import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Projections, formatProfile } from './Projections';
import { ComponentWorkspace } from './ComponentWorkspace';
import { MaintenanceEntry, HistoryFilters, formatCost } from './Maintenance';
import { CorrectionEditor, CorrectionHistory, labels, type Editor } from './CorrectionDetails';
import { commands, type VehicleSummary, type VehicleTemplate, type Contracts, type EntityType, type ReplacementValues } from './commands';

function identity(template: VehicleTemplate, demo = false) {
  if (demo) return `${template.make} ${template.model} · modelo fictício`;
  return `${template.make} ${template.model} ${template.modelYear} · ${template.variant} · ${template.engine} · ${template.body} · ${template.market}`;
}

export default function App() {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [templates, setTemplates] = useState<VehicleTemplate[]>([]);
  const [vehicles, setVehicles] = useState<VehicleSummary[]>([]);
  const [demo, setDemo] = useState(false);
  const [selected, setSelected] = useState('');
  const [usageProfile, setUsageProfile] = useState<'NORMAL' | 'SEVERE' | ''>('');
  const [projectionVehicle, setProjectionVehicle] = useState('');
  const [workspaceVehicle, setWorkspaceVehicle] = useState('');
  const [nickname, setNickname] = useState('');
  const [km, setKm] = useState('');
  const [date, setDate] = useState('');
  const [readingVehicle, setReadingVehicle] = useState('');
  const [readingKm, setReadingKm] = useState('');
  const [readingDate, setReadingDate] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState<Set<string>>(new Set());
  const writingRef = useRef(new Set<string>());
  const [records, setRecords] = useState<Contracts['correction_records'][1] | null>(null);
  const [components, setComponents] = useState<Contracts['list_components'][1]['components']>([]);
  const [history, setHistory] = useState<Contracts['list_maintenance_history'][1]['entries']>([]);
  const [editing, setEditing] = useState<Editor | null>(null);
  const [reason, setReason] = useState('');
  const [showRecords, setShowRecords] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [projectionVersion, setProjectionVersion] = useState(0);

  const currentRequest = useRef(0);
  const currentVehicle = useRef('');
  const garageRequest = useRef(0);
  const vehicleRequests = useRef<Record<string, number>>({});
  const mutations = useRef<Record<string, number>>({});
  const [workspaceUpdates, setWorkspaceUpdates] = useState<Record<string, number>>({});

  function startWrite(vehicleId: string) {
    if (writingRef.current.has(vehicleId)) return false;
    writingRef.current.add(vehicleId);
    setWriting(new Set(writingRef.current));
    return true;
  }

  function endWrite(vehicleId: string) {
    writingRef.current.delete(vehicleId);
    setWriting(new Set(writingRef.current));
  }

  function committed(vehicleId: string, updateWorkspace = false) {
    mutations.current[vehicleId] = (mutations.current[vehicleId] ?? 0) + 1;
    if (updateWorkspace) setWorkspaceUpdates(items => ({ ...items, [vehicleId]: (items[vehicleId] ?? 0) + 1 }));
  }

  function nextVehicleRequest(vehicleId: string) {
    const version = (vehicleRequests.current[vehicleId] ?? 0) + 1;
    vehicleRequests.current[vehicleId] = version;
    return version;
  }

  async function refreshGarageVehicle(vehicleId: string) {
    garageRequest.current++;
    const version = nextVehicleRequest(vehicleId);
    const garage = await commands.listVehicles({});
    if (vehicleRequests.current[vehicleId] !== version) return;
    const updated = garage.vehicles.find(item => item.vehicle.vehicleId === vehicleId);
    if (updated) setVehicles(items => items.map(item => item.vehicle.vehicleId === vehicleId ? updated : item));
  }
  async function openRecords(vehicleId: string) {
    garageRequest.current++;
    setWorkspaceVehicle('');
    setProjectionVehicle(current => current === vehicleId ? current : '');
    const request = ++currentRequest.current;
    currentVehicle.current = vehicleId;
    setReadingVehicle(vehicleId);
    setShowRecords(true);
    setEditing(null);
    setRecords(null);
    setHistory([]);
    setComponents([]);
    setReason('');
    try {
      const [data, events, componentData] = await Promise.all([commands.correctionRecords({ vehicleId }), commands.listMaintenanceHistory({ vehicleId }), commands.listComponents({ vehicleId })]);
      if (request !== currentRequest.current) return;
      setComponents(componentData.components);
      setRecords(data);
      setHistory(events.entries);
      setMessage('');
      return true;
    } catch { if (request === currentRequest.current) setMessage('Não foi possível carregar os registros.'); return false; }
  }

  async function refreshAfterMaintenance(vehicleId: string) {
    setProjectionVersion(value => value + 1);
    const [, data, events, componentData] = await Promise.all([refreshGarageVehicle(vehicleId), commands.correctionRecords({ vehicleId }), commands.listMaintenanceHistory({ vehicleId }), commands.listComponents({ vehicleId })]);
    if (currentVehicle.current !== vehicleId) return;
    setRecords(data);
    setHistory(events.entries);
    setComponents(componentData.components);
    setRefreshVersion(value => value + 1);
  }

  async function retryRefresh(vehicleId: string) {
    setBusy(true);
    try {
      await refreshAfterMaintenance(vehicleId);
      if (currentVehicle.current === vehicleId) {
        setEditing(null);
        setReason('');
        setRefreshVersion(value => value + 1);
        setMessage('Registros e garagem atualizados.');
      }
    } catch {
      if (currentVehicle.current === vehicleId) setMessage('Não foi possível atualizar os registros e a garagem.');
    } finally { setBusy(false); }
  }

  function editRecord(entityType: EntityType, entityId: string, expectedRevision: number, values: Record<string, string | number | null>) {
    setEditing({ entityType, entityId, expectedRevision, values: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === null ? '' : String(value)])) });
    setReason('');
  }

  async function correct(event: FormEvent) {
    event.preventDefault();
    if (!editing || currentVehicle.current !== readingVehicle || !records) return;
    const values: Record<string, string | number | null> = { ...editing.values };
    for (const key of ['km', 'costCents', 'ruleVersion']) {
      if (key in values) {
        const value = String(values[key]).trim();
        if (value === '' && key !== 'km') values[key] = null;
        else if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) { setMessage('Informe números inteiros válidos.'); return; }
        else values[key] = Number(value);
      }
    }
    for (const key of ['notes', 'evidenceReference', 'findings', 'ruleId']) if (values[key] === '') values[key] = null;
    if (!startWrite(readingVehicle)) return;
    setBusy(true);
    garageRequest.current++;
    try {
      await commands.correctRecord({ entityType: editing.entityType, entityId: editing.entityId, expectedRevision: editing.expectedRevision, replacementValues: values as ReplacementValues, reason });
      committed(readingVehicle, true);
      setRefreshVersion(value => value + 1);
      if (currentVehicle.current === readingVehicle) {
        setEditing(null);
        setRecords(null);
      }
      try {
        await refreshGarageVehicle(readingVehicle);
        if (currentVehicle.current === readingVehicle) {
          const refreshed = await openRecords(readingVehicle);
          if (!refreshed && currentVehicle.current === readingVehicle) setMessage('Correção salva, mas não foi possível atualizar os registros.');
        }
      } catch {
        if (currentVehicle.current === readingVehicle) setMessage('Correção salva, mas não foi possível atualizar a garagem.');
      }
    } catch (error) {
      const code = (error as { code?: string })?.code;
      setMessage(code === 'REVISION_CONFLICT' ? 'O registro foi alterado. Atualize os registros e tente novamente.' : code === 'CHRONOLOGY_CONFLICT' ? 'A data e a quilometragem contradizem outros registros.' : 'Não foi possível corrigir. Confira os campos, o motivo e a ação selecionada.');
    } finally { setBusy(false); endWrite(readingVehicle); }
  }
  const [backupMessage, setBackupMessage] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const load = useCallback(() => {
    const garageVersion = ++garageRequest.current;
    setState('loading');
    Promise.all([commands.environment({}), commands.listVehicleTemplates({}), commands.listVehicles({})]).then(([environment, catalog, garage]) => {
      setDemo(environment.demo);
      setTemplates(catalog.templates);
      if (garageVersion === garageRequest.current) setVehicles(garage.vehicles);
      setState('ready');
    }).catch(() => setState('error'));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function create(event: FormEvent) {
    event.preventDefault();
    const template = templates[Number(selected)];
    if (!template || !Number.isSafeInteger(Number(km)) || Number(km) < 0) {
      setMessage('Informe um modelo e uma quilometragem inteira válida.');
      return;
    }
    setBusy(true);
    setMessage('');
    garageRequest.current++;
    try {
      const result = await commands.createVehicle({ templateId: template.templateId, templateVersion: template.version, nickname, currentKm: Number(km), readingDate: date, usageProfile: usageProfile || null });
      garageRequest.current++;
      setVehicles(items => [...items, result.vehicle]);
      setNickname('');
      setKm('');
      setDate('');
      setUsageProfile('');
    } catch {
      setMessage('Não foi possível criar o veículo. Confira os dados e tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  async function record(event: FormEvent) {
    event.preventDefault();
    if (!Number.isSafeInteger(Number(readingKm)) || Number(readingKm) < 0) {
      setMessage('Informe uma quilometragem inteira válida.');
      return;
    }
    if (!startWrite(readingVehicle)) return;
    setBusy(true);
    setMessage('');
    garageRequest.current++;
    const version = mutations.current[readingVehicle] ?? 0;
    try {
      const result = await commands.recordOdometer({ vehicleId: readingVehicle, readingDate, kilometres: Number(readingKm) });
      if ((mutations.current[readingVehicle] ?? 0) === version) {
        garageRequest.current++;
        nextVehicleRequest(readingVehicle);
        setVehicles(items => items.map(item => item.vehicle.vehicleId === readingVehicle ? result.vehicle : item));
      }
      committed(readingVehicle, true);
      setRefreshVersion(value => value + 1);
      setReadingVehicle('');
      setReadingKm('');
      setReadingDate('');
    } catch {
      setMessage('Não foi possível registrar a leitura. Confira a data e a sequência de quilometragens.');
    } finally {
      setBusy(false);
      endWrite(readingVehicle);
    }
  }

  const selectedTemplate = selected === '' ? undefined : templates[Number(selected)];
  const activeVehicle = vehicles.find(item => item.vehicle.vehicleId === readingVehicle);

  function selectReadingVehicle(vehicleId: string) {
    garageRequest.current++;
    setWorkspaceVehicle('');
    setProjectionVehicle(current => current === vehicleId ? current : '');
    currentRequest.current++;
    currentVehicle.current = vehicleId;
    setRecords(null);
    setEditing(null);
    setReadingVehicle(vehicleId);
    setShowRecords(false);
    setReadingKm('');
    setReadingDate('');
    setMessage('');
  }

  async function exportBackup() {
    setBackupBusy(true);
    setBackupMessage('');
    try {
      const result = await commands.exportBackup({});
      setBackupMessage(result ? `Cópia salva em ${result.destination} · versão ${result.schemaVersion} · ${result.exportedAt}` : 'Exportação cancelada.');
    } catch (error) {
      const message = (error as { message?: unknown })?.message;
      setBackupMessage(typeof message === 'string' ? message : 'Não foi possível exportar a cópia. Verifique o local e tente novamente.');
    } finally {
      setBackupBusy(false);
    }
  }

  return <main className="shell">
    <header>
      <p className="eyebrow">GEAR LIFE</p>
      <h1>Seu espaço automotivo</h1>
      <p className="intro">Acompanhe seus veículos e cuidados em um só lugar.</p>
    </header>
    {demo && <p className="demo" role="status">Demonstração: dados fictícios, sem aplicação veicular verificada.</p>}
    {state === 'loading' && <p>Carregando dados locais...</p>}
    {state === 'error' && (
      <section className="empty-state">
        <h2>Não foi possível abrir os dados locais</h2>
        <p>Verifique o acesso ao armazenamento e tente novamente.</p>
        <button type="button" onClick={load}>Tentar novamente</button>
      </section>
    )}
    {state === 'ready' && (
      <>
        {workspaceVehicle && vehicles.find(item => item.vehicle.vehicleId === workspaceVehicle) && <ComponentWorkspace key={workspaceVehicle} vehicle={vehicles.find(item => item.vehicle.vehicleId === workspaceVehicle)!} onClose={() => { garageRequest.current++; setWorkspaceVehicle(''); }} onCommitted={() => committed(workspaceVehicle)} updateVersion={workspaceUpdates[workspaceVehicle] ?? 0} onSaved={() => refreshGarageVehicle(workspaceVehicle)} startWrite={() => startWrite(workspaceVehicle)} endWrite={() => endWrite(workspaceVehicle)} />}
        <section className="empty-state">
          <h2>Cópia de segurança</h2>
          <p>A cópia contém seus dados locais, que podem incluir informações pessoais. Guarde o arquivo em um local seguro.</p>
          <button type="button" disabled={backupBusy} onClick={exportBackup}>Exportar cópia</button>
          {backupMessage && <p role="status">{backupMessage}</p>}
        </section>
        <section className="empty-state">
          <h2>Garagem</h2>
          {vehicles.length === 0 ? <p>Nenhum veículo cadastrado.</p> : (
            <ul className="vehicles">
              {vehicles.map(item => (
                <li key={item.vehicle.vehicleId}>
                  <h3>{item.vehicle.nickname}</h3>
                  <p>{identity(item.template, demo)}</p>
                  <p>Uso fixado: {formatProfile(item.vehicle.usageProfile)}</p>
                  <p>{item.latestKm.toLocaleString('pt-BR')} km · {item.readingDate}</p>
                  <button type="button" disabled={writing.has(item.vehicle.vehicleId)} onClick={() => { selectReadingVehicle(''); setProjectionVehicle(''); setWorkspaceVehicle(item.vehicle.vehicleId); }}>Explorar componentes</button>
                  <button type="button" onClick={() => { garageRequest.current++; setWorkspaceVehicle(''); if (readingVehicle && readingVehicle !== item.vehicle.vehicleId) selectReadingVehicle(''); setProjectionVehicle(item.vehicle.vehicleId); }}>Ver referências</button>
                  <button type="button" disabled={busy || writing.has(item.vehicle.vehicleId)} onClick={() => selectReadingVehicle(item.vehicle.vehicleId)}>Registrar leitura</button>
                  <button type="button" disabled={busy || writing.has(item.vehicle.vehicleId)} onClick={() => openRecords(item.vehicle.vehicleId)}>Registros e correções</button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {projectionVehicle && vehicles.some(item => item.vehicle.vehicleId === projectionVehicle) && <Projections key={projectionVehicle} vehicle={vehicles.find(item => item.vehicle.vehicleId === projectionVehicle)!} demo={demo} refreshVersion={refreshVersion + projectionVersion} onClose={() => setProjectionVehicle('')} />}
        {message && <p role="alert">{message}</p>}
        {activeVehicle && !showRecords && (
          <section className="empty-state">
            <h2>Nova leitura</h2>
            <p>{activeVehicle.vehicle.nickname} · {identity(activeVehicle.template, demo)}</p>
            <form onSubmit={record}>
              <label>Data da leitura
                <input type="date" required value={readingDate} onChange={e => setReadingDate(e.target.value)} />
              </label>
              <label>Quilometragem
                <input type="number" required min="0" step="1" value={readingKm} onChange={e => setReadingKm(e.target.value)} />
              </label>
              <button disabled={busy}>Salvar leitura</button>
              <button type="button" disabled={busy} onClick={() => selectReadingVehicle('')}>Cancelar</button>
            </form>
          </section>
        )}
        {activeVehicle && showRecords && records && <section className="empty-state">
          <h2>Registros de {activeVehicle.vehicle.nickname}</h2>
          <button type="button" disabled={busy} onClick={() => retryRefresh(readingVehicle)}>Atualizar registros</button>
          <MaintenanceEntry key={readingVehicle} vehicleId={readingVehicle} components={components} busy={busy || writing.has(readingVehicle)} setBusy={setBusy} startWrite={() => startWrite(readingVehicle)} endWrite={() => endWrite(readingVehicle)} onSaved={vehicleId => { committed(vehicleId); return refreshAfterMaintenance(vehicleId); }} refreshVersion={refreshVersion} />
          <h3>Leituras</h3>
          <ul>{records.readings.map(reading => <li key={reading.readingId}>{reading.readingDate} · {reading.km} km <button type="button" disabled={busy} onClick={() => editRecord('ODOMETER_READING', reading.readingId, reading.revision, { readingDate: reading.readingDate, km: reading.km })}>Corrigir</button></li>)}</ul>
          <HistoryFilters key={readingVehicle} history={history} components={components}>{filtered => <ul>{filtered.map(({event}) => <li key={event.eventId}>{event.serviceDate} · {event.km} km · custo {event.costCents === null ? 'não informado' : formatCost(event.costCents)}
            {event.notes && <p>Observações: {event.notes}</p>}{event.evidenceReference && <p>Comprovante: {event.evidenceReference}</p>}
            <button type="button" disabled={busy} onClick={() => editRecord('MAINTENANCE_EVENT', event.eventId, event.revision, { serviceDate: event.serviceDate, km: event.km, costCents: event.costCents, notes: event.notes, evidenceReference: event.evidenceReference })}>Corrigir manutenção</button>
            <ul>{records.actions.filter(item => item.action.eventId === event.eventId).map(({ action, revision }) => <li key={action.actionId}>{labels[action.type]} · {components.find(item => item.component.vehicleComponentId === action.vehicleComponentId)?.definition.displayName ?? 'Componente indisponível'} · Precisão: {labels[action.baselinePrecision]} {action.findings && <span>· Constatações: {action.findings}</span>} <button type="button" disabled={busy} onClick={() => editRecord('MAINTENANCE_ACTION', action.actionId, revision, { vehicleComponentId: action.vehicleComponentId, type: action.type, findings: action.findings, baselinePrecision: action.baselinePrecision, ruleId: null, ruleVersion: null })}>Corrigir ação</button></li>)}</ul>
          </li>)}</ul>}</HistoryFilters>
          {editing && <CorrectionEditor editing={editing} setEditing={setEditing} components={components} reason={reason} setReason={setReason} busy={busy} onSubmit={correct} />}
          <CorrectionHistory audits={records.audits} components={components} />
        </section>}
        <section className="empty-state">
          {templates.length === 0 ? (
            <>
              <p className="eyebrow">COMECE POR AQUI</p>
              <h2>Nenhum modelo disponível por enquanto</h2>
              <p>O catálogo ainda não possui modelos verificados.</p>
            </>
          ) : (
            <>
              <h2>Adicionar veículo</h2>
              <form onSubmit={create}>
                <label>Modelo
                  <select required value={selected} onChange={e => setSelected(e.target.value)}>
                    <option value="">Selecione</option>
                    {templates.map((template, index) => (
                      <option key={`${template.templateId}:${template.version}`} value={index}>
                        {identity(template, demo)}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedTemplate && !demo && <p className="template-details">{identity(selectedTemplate)}</p>}
                <label>Perfil de uso
                  <select required value={usageProfile} onChange={e => setUsageProfile(e.target.value as 'NORMAL' | 'SEVERE' | '')}>
                    <option value="">Selecione</option><option value="NORMAL">Normal</option><option value="SEVERE">Severo</option>
                  </select>
                </label>
                <label>Apelido
                  <input required value={nickname} onChange={e => setNickname(e.target.value)} />
                </label>
                <label>Quilometragem atual
                  <input type="number" required min="0" step="1" value={km} onChange={e => setKm(e.target.value)} />
                </label>
                <label>Data da leitura
                  <input type="date" required value={date} onChange={e => setDate(e.target.value)} />
                </label>
                <button disabled={busy}>Adicionar veículo</button>
              </form>
            </>
          )}
        </section>
      </>
    )}
  </main>;
}
