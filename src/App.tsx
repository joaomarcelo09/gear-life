import { MeasurementDetails, measurementDraft, parseMeasurement, type MeasurementDraft } from './Measurement';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { usePreferences, type MotionPreference, type DisplayPreference } from './preferences';
import { errorMessage } from './errors';
import { Projections, formatProfile } from './Projections';
import { ComponentWorkspace } from './ComponentWorkspace';
import { TireRotations } from './TireRotations';
import { bindTires, hideTirePositions, loadTires, positionAtService } from './tireBinding';
import { positionLabel } from './CorrectionDetails';
import { MaintenanceEntry, HistoryFilters, formatCost } from './Maintenance';
import { fluidDetails, fluidDraft, fluidError } from './FluidFields';
import { CorrectionEditor, CorrectionHistory, FluidDisplay, componentLabel, labels, type Editor } from './CorrectionDetails';
import { commands, type ActionType, type VehicleSummary, type VehicleTemplate, type Contracts, type EntityType, type ReplacementValues } from './commands';

function identity(template: VehicleTemplate, demo = false) {
  if (demo) return `${template.make} ${template.model} · modelo ilustrativo fictício`;
  return `${template.make} ${template.model} ${template.modelYear} · ${template.variant} · ${template.engine} · ${template.body} · ${template.market}`;
}

export default function App() {
  const preferences = usePreferences();
  const [view, setView] = useState<'garage' | 'explorer' | 'references' | 'history' | 'settings' | 'tires'>('garage');
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const correctionError = useRef<HTMLParagraphElement>(null);
  const readingHeading = useRef<HTMLHeadingElement>(null);
  const correctionForm = useRef<HTMLDivElement>(null);
  useEffect(() => { viewHeading.current?.focus(); }, [view]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [templates, setTemplates] = useState<VehicleTemplate[]>([]);
  const [vehicles, setVehicles] = useState<VehicleSummary[]>([]);
  const [demo, setDemo] = useState(false);
  const [selected, setSelected] = useState('');
  const [usageProfile, setUsageProfile] = useState<'NORMAL' | 'SEVERE' | ''>('');
  const [projectionVehicle, setProjectionVehicle] = useState('');
  const [workspaceVehicle, setWorkspaceVehicle] = useState('');
  const [tireVehicle, setTireVehicle] = useState('');
  const tireDirty = useRef(false);
  const [nickname, setNickname] = useState('');
  const [km, setKm] = useState('');
  const [date, setDate] = useState('');
  const [readingVehicle, setReadingVehicle] = useState('');
  const [readingKm, setReadingKm] = useState('');
  const [readingDate, setReadingDate] = useState('');
  const [message, setMessage] = useState('');
  const [garageMessage, setGarageMessage] = useState('');
  const [readingMessage, setReadingMessage] = useState('');
  const historyDirty = useRef(false);
  const correctionDirty = useRef(false);
  const workspaceDirty = useRef(false);
  const referenceDirty = useRef(false);
  const readingDirty = useRef(false);
  const readingGeneration = useRef(0);
  const registrationGeneration = useRef(0);
  function discardDrafts(...drafts: { current: boolean }[]) {
    if (drafts.some(draft => draft.current) && !window.confirm('Descartar as alterações não salvas?')) return false;
    drafts.forEach(draft => { draft.current = false; });
    return true;
  }
  function navigateView(next: typeof view) {
    if (view === 'tires' && next !== 'tires') {
      if (writingRef.current.has(tireVehicle) || !discardDrafts(tireDirty)) return;
      setTireVehicle('');
    }
    setView(next);
  }
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState<Set<string>>(new Set());
  const writingRef = useRef(new Set<string>());
  const [records, setRecords] = useState<Contracts['correction_records'][1] | null>(null);
  const [components, setComponents] = useState<Contracts['list_components'][1]['components']>([]);
  const [tires, setTires] = useState<Awaited<ReturnType<typeof loadTires>>>(null);
  const [tireError, setTireError] = useState(false);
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
  async function openRecords(vehicleId: string, navigate = true) {
    readingGeneration.current++;
    garageRequest.current++;
    setWorkspaceVehicle('');
    setProjectionVehicle(current => current === vehicleId ? current : '');
    const request = ++currentRequest.current;
    currentVehicle.current = vehicleId;
    setReadingVehicle(vehicleId);
    setMessage('');
    setShowRecords(true);
    if (navigate) setView('history');
    setEditing(null);
    setRecords(null);
    setHistory([]);
    setComponents([]);
    setTires(null);
    setTireError(false);
    setReason('');
    try {
      const vehicle = vehicles.find(item => item.vehicle.vehicleId === vehicleId);
      const [data, events, componentData, tireResult] = await Promise.all([commands.correctionRecords({ vehicleId }), commands.listMaintenanceHistory({ vehicleId }), commands.listComponents({ vehicleId }), (vehicle ? loadTires(vehicle) : Promise.resolve(null)).then(value => ({ value, failed: false }), () => ({ value: null, failed: true }))]);
      if (request !== currentRequest.current) return;
      setComponents(tireResult.failed ? hideTirePositions(componentData.components) : bindTires(componentData.components, tireResult.value?.state));
      setTires(tireResult.value);
      setTireError(tireResult.failed);
      setRecords(data);
      setHistory(events.entries);
      setMessage('');
      return true;
    } catch { if (request === currentRequest.current) setMessage('Não foi possível carregar os registros.'); return false; }
  }

  async function refreshAfterMaintenance(vehicleId: string) {
    setProjectionVersion(value => value + 1);
    const request = currentVehicle.current === vehicleId ? ++currentRequest.current : -1;
    const vehicle = vehicles.find(item => item.vehicle.vehicleId === vehicleId);
    const [, data, events, componentData, tireResult] = await Promise.all([refreshGarageVehicle(vehicleId), commands.correctionRecords({ vehicleId }), commands.listMaintenanceHistory({ vehicleId }), commands.listComponents({ vehicleId }), (vehicle ? loadTires(vehicle) : Promise.resolve(null)).then(value => ({ value, failed: false }), () => ({ value: null, failed: true }))]);
    if (currentVehicle.current !== vehicleId || request !== currentRequest.current) return;
    setRecords(data);
    setHistory(events.entries);
    setComponents(tireResult.failed ? hideTirePositions(componentData.components) : bindTires(componentData.components, tireResult.value?.state));
    setTires(tireResult.value);
    setTireError(tireResult.failed);
    setRefreshVersion(value => value + 1);
  }

  async function retryRefresh(vehicleId: string) {
    if (editing && correctionDirty.current && !window.confirm('Descartar as alterações não salvas da correção?')) return;
    setBusy(true);
    try {
      await refreshAfterMaintenance(vehicleId);
      if (currentVehicle.current === vehicleId) {
        correctionDirty.current = false;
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
    if (editing && !discardDrafts(correctionDirty)) return false;
    setEditing({ entityType, entityId, expectedRevision, values: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === null ? '' : String(value)])) });
    setReason('');
    setMessage('');
    requestAnimationFrame(() => correctionForm.current?.querySelector<HTMLElement>('input, select')?.focus());
    return true;
  }

  async function correct(event: FormEvent) {
    event.preventDefault();
    if (!editing || currentVehicle.current !== readingVehicle || !records) return;
    const values: Record<string, unknown> = { ...editing.values };
    if (editing.fluidDraft && ['FLUID_CHANGE', 'FLUID_TOP_UP', 'FLUID_EXISTING_FILL'].includes(editing.values.type ?? '') && components.some(item => item.component.vehicleComponentId === editing.values.vehicleComponentId && item.definition.componentDefinitionId === 'synthetic-uno-coolant')) {
      const issue = fluidError(editing.fluidDraft);
      if (issue) { setMessage(issue); return; }
      const readyToUse = editing.fluidDraft.contents === 'COOLANT_PRODUCT' && editing.fluidDraft.productForm === 'READY_TO_USE';
      const waterDetails = readyToUse ? editing.fluidDraft.waterDetails || null : editing.fluidDraft.waterDetails.trim() || null;
      values.fluidDetails = { ...fluidDetails(editing.values.type as ActionType, editing.fluidDraft), waterDetails };
    }
    for (const key of ['km', 'costCents', 'ruleVersion']) {
      if (key in values) {
        const value = String(values[key]).trim();
        if (value === '' && key !== 'km') values[key] = null;
        else if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) { setMessage('Informe números inteiros válidos.'); requestAnimationFrame(() => correctionError.current?.focus()); return; }
        else values[key] = Number(value);
      }
    }
    for (const key of ['notes', 'evidenceReference', 'findings', 'ruleId']) if (values[key] === '') values[key] = null;
    if (editing.entityType === 'MAINTENANCE_ACTION') {
      try {
        const draft = Object.fromEntries(Object.entries(values).filter(([key]) => key.startsWith('measurement_')).map(([key, value]) => [key.slice(12), value])) as MeasurementDraft;
        for (const key of Object.keys(values)) if (key.startsWith('measurement_')) delete values[key];
        (values as Record<string, unknown>).measurement = parseMeasurement(draft);
      } catch (error) { setMessage((error as Error).message); return; }
    }
    if (historyDirty.current && !window.confirm('Descartar as alterações não salvas da manutenção após salvar a correção?')) return;
    if (!startWrite(readingVehicle)) return;
    setBusy(true);
    garageRequest.current++;
    try {
      await commands.correctRecord({ entityType: editing.entityType, entityId: editing.entityId, expectedRevision: editing.expectedRevision, replacementValues: values as ReplacementValues, reason });
      correctionDirty.current = false;
      historyDirty.current = false;
      committed(readingVehicle, true);
      setRefreshVersion(value => value + 1);
      if (currentVehicle.current === readingVehicle) {
        setEditing(null);
        setRecords(null);
      }
      try {
        await refreshGarageVehicle(readingVehicle);
        if (currentVehicle.current === readingVehicle) {
          const refreshed = await openRecords(readingVehicle, false);
          if (!refreshed && currentVehicle.current === readingVehicle) setMessage('Correção salva, mas não foi possível atualizar os registros.');
        }
      } catch {
        if (currentVehicle.current === readingVehicle) setMessage('Correção salva, mas não foi possível atualizar a garagem.');
      }
    } catch (error) {
      setMessage(errorMessage(error, 'Não foi possível corrigir. Confira os campos, o motivo e a ação selecionada.'));
      requestAnimationFrame(() => correctionError.current?.focus());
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
    if (!selected || !km.trim() || !template || !Number.isSafeInteger(Number(km)) || Number(km) < 0) {
      setGarageMessage('Informe um modelo e uma quilometragem inteira válida.');
      return;
    }
    setBusy(true);
    setGarageMessage('');
    garageRequest.current++;
    const generation = registrationGeneration.current;
    try {
      const result = await commands.createVehicle({ templateId: template.templateId, templateVersion: template.version, nickname, currentKm: Number(km), readingDate: date, usageProfile: usageProfile || null });
      garageRequest.current++;
      setVehicles(items => [...items, result.vehicle]);
      if (registrationGeneration.current === generation) {
        setNickname('');
        setKm('');
        setDate('');
        setUsageProfile('');
      }
    } catch {
      setGarageMessage('Não foi possível criar o veículo. Confira os dados e tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  async function record(event: FormEvent) {
    event.preventDefault();
    if (!Number.isSafeInteger(Number(readingKm)) || Number(readingKm) < 0) {
      setReadingMessage('Informe uma quilometragem inteira válida.');
      return;
    }
    if (!startWrite(readingVehicle)) return;
    setBusy(true);
    setReadingMessage('');
    garageRequest.current++;
    const version = mutations.current[readingVehicle] ?? 0;
    const generation = readingGeneration.current;
    try {
      const result = await commands.recordOdometer({ vehicleId: readingVehicle, readingDate, kilometres: Number(readingKm) });
      if ((mutations.current[readingVehicle] ?? 0) === version) {
        garageRequest.current++;
        nextVehicleRequest(readingVehicle);
        setVehicles(items => items.map(item => item.vehicle.vehicleId === readingVehicle ? result.vehicle : item));
      }
      committed(readingVehicle, true);
      setRefreshVersion(value => value + 1);
      if (readingGeneration.current === generation) {
        readingDirty.current = false;
        setReadingVehicle('');
        setReadingKm('');
        setReadingDate('');
      }
    } catch {
      if (readingGeneration.current === generation) setReadingMessage('Não foi possível registrar a leitura. Confira a data e a sequência de quilometragens.');
    } finally {
      setBusy(false);
      endWrite(readingVehicle);
    }
  }

  const selectedTemplate = selected === '' ? undefined : templates[Number(selected)];
  const activeVehicle = vehicles.find(item => item.vehicle.vehicleId === readingVehicle);

  function selectReadingVehicle(vehicleId: string) {
    readingGeneration.current++;
    garageRequest.current++;
    setWorkspaceVehicle('');
    setProjectionVehicle(current => !vehicleId || current === vehicleId ? current : '');
    currentRequest.current++;
    currentVehicle.current = vehicleId;
    setRecords(null);
    setEditing(null);
    setReadingVehicle(vehicleId);
    setShowRecords(false);
    setReadingKm('');
    setReadingDate('');
    setReadingMessage('');
    if (vehicleId) requestAnimationFrame(() => readingHeading.current?.focus());
  }

  async function exportBackup() {
    setBackupBusy(true);
    setBackupMessage('');
    try {
      const result = await commands.exportBackup({});
      setBackupMessage(result ? `Cópia salva em ${result.destination} · versão ${result.schemaVersion} · ${result.exportedAt}` : 'Exportação cancelada.');
    } catch (error) {
      setBackupMessage(errorMessage(error, 'Não foi possível exportar a cópia. Verifique o local e tente novamente.'));
    } finally {
      setBackupBusy(false);
    }
  }

  return <main className={`shell display-${preferences.display}`} data-reduced-motion={preferences.reduced}>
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
        <nav className="main-nav" aria-label="Navegação principal"><button type="button" aria-current={view === 'garage' ? 'page' : undefined} onClick={() => navigateView('garage')}>Garagem</button>{workspaceVehicle && <button type="button" aria-current={view === 'explorer' ? 'page' : undefined} onClick={() => navigateView('explorer')}>Explorador</button>}{projectionVehicle && <button type="button" aria-current={view === 'references' ? 'page' : undefined} onClick={() => navigateView('references')}>Referências</button>}{showRecords && <button type="button" aria-current={view === 'history' ? 'page' : undefined} onClick={() => navigateView('history')}>Histórico</button>}<button type="button" aria-current={view === 'settings' ? 'page' : undefined} onClick={() => navigateView('settings')}>Configurações</button></nav>
        <h2 className="view-title" ref={viewHeading} tabIndex={-1}>{({ garage: 'Garagem', explorer: 'Explorador', references: 'Referências', history: 'Histórico e registros', settings: 'Configurações', tires: 'Rodízio de pneus' })[view]}</h2>
        {view === 'tires' && tireVehicle && <TireRotations key={tireVehicle} vehicleId={tireVehicle} onClose={() => navigateView('garage')} onDirtyChange={value => { tireDirty.current = value; }} startWrite={() => startWrite(tireVehicle)} endWrite={() => endWrite(tireVehicle)} onCommitted={() => { committed(tireVehicle, true); setRefreshVersion(value => value + 1); setProjectionVersion(value => value + 1); if (currentVehicle.current === tireVehicle) refreshAfterMaintenance(tireVehicle).catch(() => setMessage('Não foi possível atualizar os registros.')); else refreshGarageVehicle(tireVehicle).catch(() => setGarageMessage('Não foi possível atualizar o resumo do veículo. Tente novamente.')); }} />}
        <div hidden={view !== 'explorer'}>
        {workspaceVehicle && vehicles.find(item => item.vehicle.vehicleId === workspaceVehicle) && <ComponentWorkspace key={workspaceVehicle} vehicle={vehicles.find(item => item.vehicle.vehicleId === workspaceVehicle)!} onClose={() => { if (!discardDrafts(workspaceDirty)) return; garageRequest.current++; setWorkspaceVehicle(''); setView('garage'); }} onDirtyChange={value => { workspaceDirty.current = value; }} reduced={preferences.reduced} onCommitted={() => committed(workspaceVehicle)} updateVersion={workspaceUpdates[workspaceVehicle] ?? 0} onSaved={() => refreshGarageVehicle(workspaceVehicle)} startWrite={() => startWrite(workspaceVehicle)} endWrite={() => endWrite(workspaceVehicle)} />}
        </div>
        <section className="empty-state" hidden={view !== 'settings'}>
          <h2>Preferências de exibição</h2>
          <p>Idioma: português brasileiro · Distâncias: km · Moeda: real brasileiro</p>
          <label>Movimento<select value={preferences.motion} onChange={e => preferences.updatePreferences(e.target.value as MotionPreference, preferences.display)}><option value="system">Seguir o sistema</option><option value="reduce">Reduzir movimento</option><option value="full">Movimento completo</option></select></label>
          <label>Espaçamento<select value={preferences.display} onChange={e => preferences.updatePreferences(preferences.motion, e.target.value as DisplayPreference)}><option value="comfortable">Confortável</option><option value="compact">Compacto</option></select></label>
          {preferences.storageError && <p role="alert">Não foi possível guardar as preferências. Verifique o armazenamento e tente novamente.</p>}
          <h2>Cópia de segurança</h2>
          <p>A cópia contém seus dados locais, que podem incluir informações pessoais. Guarde o arquivo em um local seguro.</p>
          <button type="button" disabled={backupBusy} onClick={exportBackup}>Exportar cópia</button>
          {backupMessage && <p role="status">{backupMessage}</p>}
        </section>
        <section className="empty-state" hidden={view !== 'garage'}>
          <h2>Seus veículos</h2>
          {vehicles.length === 0 ? <p>Nenhum veículo cadastrado. Para conhecer o aplicativo com dados fictícios em um banco isolado, execute <code>gear-life --demo</code>.</p> : (
            <ul className="vehicles">
              {vehicles.map(item => (
                <li key={item.vehicle.vehicleId}>
                  <h3>{item.vehicle.nickname}</h3>
                  <p>{identity(item.template, demo)}</p>
                  <p>Uso fixado: {formatProfile(item.vehicle.usageProfile)}</p>
                  <p>{item.latestKm.toLocaleString('pt-BR')} km · {item.readingDate}</p>
                  <p>Componentes: {item.componentCounts.total} no total · {item.componentCounts.tracked} acompanhados, incluindo estimativas · {item.componentCounts.due} com prazo vencido ou devido · {item.componentCounts.unknown} com situação desconhecida</p>
                  <button type="button" disabled={writing.has(item.vehicle.vehicleId)} onClick={() => { if (!discardDrafts(historyDirty, correctionDirty, workspaceDirty, readingDirty, referenceDirty)) return; selectReadingVehicle(''); setProjectionVehicle(''); setWorkspaceVehicle(item.vehicle.vehicleId); setView('explorer'); }}>Explorar componentes</button>
                  {item.vehicle.templateId === 'synthetic-uno-mille-fire-2003' && item.vehicle.templateVersion === 2 && <button type="button" disabled={writing.has(item.vehicle.vehicleId)} onClick={() => { if (!discardDrafts(historyDirty, correctionDirty, workspaceDirty, readingDirty, referenceDirty)) return; selectReadingVehicle(''); setProjectionVehicle(''); setTireVehicle(item.vehicle.vehicleId); setView('tires'); }}>Rodízio de pneus</button>}
                  <button type="button" onClick={() => { if (!discardDrafts(workspaceDirty, ...(projectionVehicle && projectionVehicle !== item.vehicle.vehicleId ? [referenceDirty] : []), ...(readingVehicle && readingVehicle !== item.vehicle.vehicleId ? [historyDirty, correctionDirty, readingDirty] : []))) return; garageRequest.current++; setWorkspaceVehicle(''); if (readingVehicle && readingVehicle !== item.vehicle.vehicleId) selectReadingVehicle(''); setProjectionVehicle(item.vehicle.vehicleId); setView('references'); }}>Ver referências</button>
                  <button type="button" disabled={busy || writing.has(item.vehicle.vehicleId)} onClick={() => { if (discardDrafts(historyDirty, correctionDirty, workspaceDirty, readingDirty, ...(projectionVehicle && projectionVehicle !== item.vehicle.vehicleId ? [referenceDirty] : []))) selectReadingVehicle(item.vehicle.vehicleId); }}>Registrar leitura</button>
                  <button type="button" disabled={busy || writing.has(item.vehicle.vehicleId)} onClick={() => { if (showRecords && readingVehicle === item.vehicle.vehicleId && records) setView('history'); else if (discardDrafts(historyDirty, correctionDirty, workspaceDirty, readingDirty, ...(projectionVehicle && projectionVehicle !== item.vehicle.vehicleId ? [referenceDirty] : []))) openRecords(item.vehicle.vehicleId); }}>Registros e correções</button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div hidden={view !== 'references'}>{projectionVehicle && vehicles.some(item => item.vehicle.vehicleId === projectionVehicle) && <Projections onDirtyChange={value => { referenceDirty.current = value; }} onChanged={() => { refreshGarageVehicle(projectionVehicle).catch(() => setGarageMessage('Não foi possível atualizar o resumo do veículo. Tente novamente.')); }} key={projectionVehicle} vehicle={vehicles.find(item => item.vehicle.vehicleId === projectionVehicle)!} demo={demo} refreshVersion={refreshVersion + projectionVersion} onClose={() => { if (!discardDrafts(referenceDirty)) return; setProjectionVehicle(''); setView('garage'); }} />}</div>
        {view === 'garage' && garageMessage && <p role="alert">{garageMessage}</p>}
        {view === 'history' && message && !editing && <p role="alert">{message}</p>}
        {view === 'garage' && activeVehicle && !showRecords && (
          <section className="empty-state">
            <h2 ref={readingHeading} tabIndex={-1}>Nova leitura</h2>
            {readingMessage && <p role="alert">{readingMessage}</p>}
            <p>{activeVehicle.vehicle.nickname} · {identity(activeVehicle.template, demo)}</p>
            <form onSubmit={record} onChange={() => { readingDirty.current = true; readingGeneration.current++; }}><fieldset disabled={busy}>
              <label>Data da leitura
                <input type="date" required value={readingDate} onChange={e => setReadingDate(e.target.value)} />
              </label>
              <label>Quilometragem
                <input type="number" required min="0" step="1" value={readingKm} onChange={e => setReadingKm(e.target.value)} />
              </label>
              <button disabled={busy}>Salvar leitura</button>
              <button type="button" disabled={busy} onClick={() => { readingDirty.current = false; selectReadingVehicle(''); }}>Cancelar</button>
            </fieldset></form>
          </section>
        )}
        {view === 'history' && !records && !message && <p role="status">Carregando registros...</p>}
        {view === 'history' && !records && message && <button type="button" onClick={() => openRecords(readingVehicle)}>Tentar novamente</button>}
        {activeVehicle && showRecords && records && <section hidden={view !== 'history'} className="empty-state">
          <h2>Registros de {activeVehicle.vehicle.nickname}</h2>
          {tireError && <p role="alert">Posições dos pneus indisponíveis.</p>}
          <button type="button" disabled={busy} onClick={() => retryRefresh(readingVehicle)}>Atualizar registros</button>
          <div onChangeCapture={() => { historyDirty.current = true; }} onClickCapture={event => { if ((event.target as HTMLElement).closest('button[type="button"]')) historyDirty.current = true; }}><MaintenanceEntry key={readingVehicle} vehicleId={readingVehicle} components={components} busy={busy || writing.has(readingVehicle)} setBusy={setBusy} startWrite={() => startWrite(readingVehicle)} endWrite={() => endWrite(readingVehicle)} onSaved={vehicleId => { historyDirty.current = false; committed(vehicleId); return refreshAfterMaintenance(vehicleId); }} refreshVersion={refreshVersion} /></div>
          <h3>Leituras</h3>
          <ul>{records.readings.map(reading => <li key={reading.readingId}>{reading.readingDate} · {reading.km} km <button type="button" disabled={busy} onClick={() => editRecord('ODOMETER_READING', reading.readingId, reading.revision, { readingDate: reading.readingDate, km: reading.km })}>Corrigir</button></li>)}</ul>
          <HistoryFilters key={readingVehicle} history={history} components={components}>{filtered => <ul>{filtered.map(({event, actions}) => <li key={event.eventId}>{event.serviceDate} · {event.km} km · custo {event.costCents === null ? 'não informado' : formatCost(event.costCents)}
            {event.notes && <p>Observações: {event.notes}</p>}{event.evidenceReference && <p>Comprovante: {event.evidenceReference}</p>}
            <button type="button" disabled={busy} onClick={() => editRecord('MAINTENANCE_EVENT', event.eventId, event.revision, { serviceDate: event.serviceDate, km: event.km, costCents: event.costCents, notes: event.notes, evidenceReference: event.evidenceReference })}>Corrigir manutenção</button>
            <ul>{records.actions.filter(item => actions.some(action => action.actionId === item.action.actionId)).map(({ action, revision }) => <li key={action.actionId}>{labels[action.type]} · {componentLabel(components.find(item => item.component.vehicleComponentId === action.vehicleComponentId)?.definition)}{tires && positionAtService(action.vehicleComponentId, event.serviceDate, event.km, tires.state, tires.rotations) !== undefined && ` · Posição no serviço: ${positionAtService(action.vehicleComponentId, event.serviceDate, event.km, tires.state, tires.rotations) === null ? 'Indeterminada' : positionLabel(positionAtService(action.vehicleComponentId, event.serviceDate, event.km, tires.state, tires.rotations))}`} · Precisão: {labels[action.baselinePrecision]} {action.findings && <span>· Constatações: {action.findings}</span>}<MeasurementDetails measurement={action.measurement} />{action.fluidDetails && <FluidDisplay details={action.fluidDetails} />} <button type="button" disabled={busy} onClick={() => { if (!editRecord('MAINTENANCE_ACTION', action.actionId, revision, { vehicleComponentId: action.vehicleComponentId, type: action.type, findings: action.findings, baselinePrecision: action.baselinePrecision, ruleId: action.ruleId, ruleVersion: action.ruleVersion, ...Object.fromEntries(Object.entries(measurementDraft(action.measurement)).map(([key, value]) => [`measurement_${key}`, value])) })) return; if (action.fluidDetails) setEditing(current => current && ({ ...current, fluid: action.fluidDetails!, fluidDraft: fluidDraft(action.fluidDetails!) })); }}>Corrigir ação</button></li>)}</ul>
          </li>)}</ul>}</HistoryFilters>
          {editing && message && <p ref={correctionError} tabIndex={-1} role="alert">{message}</p>}
          {editing && <div ref={correctionForm} onChangeCapture={() => { correctionDirty.current = true; }}><CorrectionEditor editing={editing} setEditing={value => { if (!value) correctionDirty.current = false; setEditing(value); }} components={components} reason={reason} setReason={setReason} busy={busy} onSubmit={correct} /></div>}
          <CorrectionHistory audits={records.audits} components={components} baselines={records.baselines} userReferences={records.userReferences} />
        </section>}
        <section className="empty-state" hidden={view !== 'garage'}>
          {templates.length === 0 ? (
            <>
              <p className="eyebrow">COMECE POR AQUI</p>
              <h2>Nenhum modelo disponível por enquanto</h2>
              <p>O catálogo ainda não possui modelos verificados.</p>
            </>
          ) : (
            <>
              <h2>Adicionar veículo</h2>
              <form onSubmit={create} onChange={() => { registrationGeneration.current++; }}><fieldset disabled={busy}>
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
              </fieldset></form>
            </>
          )}
        </section>
      </>
    )}
  </main>;
}
