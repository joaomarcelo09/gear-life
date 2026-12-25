import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { commands, type VehicleSummary, type VehicleTemplate, type Contracts, type EntityType, type ReplacementValues } from './commands';

function identity(template: VehicleTemplate, demo = false) {
  if (demo) return `${template.make} ${template.model} · modelo fictício`;
  return `${template.make} ${template.model} ${template.modelYear} · ${template.variant} · ${template.engine} · ${template.body} · ${template.market}`;
}

const labels: Record<string, string> = { ODOMETER_READING: 'Leitura', MAINTENANCE_EVENT: 'Manutenção', MAINTENANCE_ACTION: 'Ação', REPLACEMENT: 'Substituição', FLUID_CHANGE: 'Troca de fluido', INSPECTION: 'Inspeção', REPAIR: 'Reparo', LUBRICATION: 'Lubrificação', EXACT: 'Exata', APPROXIMATE: 'Aproximada', UNKNOWN: 'Desconhecida', readingDate: 'Data da leitura', serviceDate: 'Data do serviço', km: 'Quilometragem', costCents: 'Custo em centavos', notes: 'Observações', evidenceReference: 'Comprovante', vehicleComponentId: 'Componente', type: 'Tipo', findings: 'Constatações', baselinePrecision: 'Precisão', ruleId: 'Regra', ruleVersion: 'Versão da regra' };

function auditValues(values: unknown, components: Contracts['list_components'][1]['components']) {
  if (!values || typeof values !== 'object') return null;
  return Object.entries(values).filter(([key]) => key !== 'ruleId' && key !== 'ruleVersion').map(([key, value]) => {
    let display = value == null || value === '' ? 'Não informado' : String(value);
    if (key === 'vehicleComponentId') display = components.find(item => item.component.vehicleComponentId === value)?.definition.displayName ?? 'Componente indisponível';
    else display = labels[display] ?? display;
    return <li key={key}>{labels[key] ?? key}: {display}</li>;
  });
}

export default function App() {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [templates, setTemplates] = useState<VehicleTemplate[]>([]);
  const [vehicles, setVehicles] = useState<VehicleSummary[]>([]);
  const [demo, setDemo] = useState(false);
  const [selected, setSelected] = useState('');
  const [nickname, setNickname] = useState('');
  const [km, setKm] = useState('');
  const [date, setDate] = useState('');
  const [readingVehicle, setReadingVehicle] = useState('');
  const [readingKm, setReadingKm] = useState('');
  const [readingDate, setReadingDate] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [records, setRecords] = useState<Contracts['correction_records'][1] | null>(null);
  const [components, setComponents] = useState<Contracts['list_components'][1]['components']>([]);
  const [history, setHistory] = useState<Contracts['list_maintenance_history'][1]['entries']>([]);
  const [editing, setEditing] = useState<{ entityType: EntityType; entityId: string; expectedRevision: number; values: Record<string, string> } | null>(null);
  const [reason, setReason] = useState('');
  const [showRecords, setShowRecords] = useState(false);

  const currentRequest = useRef(0);
  const currentVehicle = useRef('');
  async function openRecords(vehicleId: string) {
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
    } catch { if (request === currentRequest.current) setMessage('Não foi possível carregar os registros.'); }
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
        const value = values[key];
        if (value === '' && key !== 'km') values[key] = null;
        else if (value === '' || !Number.isSafeInteger(Number(value)) || Number(value) < 0) { setMessage('Informe números inteiros válidos.'); return; }
        else values[key] = Number(value);
      }
    }
    for (const key of ['notes', 'evidenceReference', 'findings', 'ruleId']) if (values[key] === '') values[key] = null;
    setBusy(true);
    try {
      await commands.correctRecord({ entityType: editing.entityType, entityId: editing.entityId, expectedRevision: editing.expectedRevision, replacementValues: values as ReplacementValues, reason });
      const garage = await commands.listVehicles({});
      setVehicles(garage.vehicles);
      await openRecords(readingVehicle);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      setMessage(code === 'REVISION_CONFLICT' ? 'O registro foi alterado. Atualize os registros e tente novamente.' : code === 'CHRONOLOGY_CONFLICT' ? 'A data e a quilometragem contradizem outros registros.' : 'Não foi possível corrigir. Confira os campos, o motivo e a ação selecionada.');
    } finally { setBusy(false); }
  }
  const load = useCallback(() => {
    setState('loading');
    Promise.all([commands.environment({}), commands.listVehicleTemplates({}), commands.listVehicles({})]).then(([environment, catalog, garage]) => {
      setDemo(environment.demo);
      setTemplates(catalog.templates);
      setVehicles(garage.vehicles);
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
    try {
      const result = await commands.createVehicle({ templateId: template.templateId, templateVersion: template.version, nickname, currentKm: Number(km), readingDate: date });
      setVehicles(items => [...items, result.vehicle]);
      setNickname('');
      setKm('');
      setDate('');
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
    setBusy(true);
    setMessage('');
    try {
      const result = await commands.recordOdometer({ vehicleId: readingVehicle, readingDate, kilometres: Number(readingKm) });
      setVehicles(items => items.map(item => item.vehicle.vehicleId === readingVehicle ? result.vehicle : item));
      setReadingVehicle('');
      setReadingKm('');
      setReadingDate('');
    } catch {
      setMessage('Não foi possível registrar a leitura. Confira a data e a sequência de quilometragens.');
    } finally {
      setBusy(false);
    }
  }

  const selectedTemplate = selected === '' ? undefined : templates[Number(selected)];
  const activeVehicle = vehicles.find(item => item.vehicle.vehicleId === readingVehicle);

  function selectReadingVehicle(vehicleId: string) {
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
        <section className="empty-state">
          <h2>Garagem</h2>
          {vehicles.length === 0 ? <p>Nenhum veículo cadastrado.</p> : (
            <ul className="vehicles">
              {vehicles.map(item => (
                <li key={item.vehicle.vehicleId}>
                  <h3>{item.vehicle.nickname}</h3>
                  <p>{identity(item.template, demo)}</p>
                  <p>{item.latestKm.toLocaleString('pt-BR')} km · {item.readingDate}</p>
                  <button type="button" disabled={busy} onClick={() => selectReadingVehicle(item.vehicle.vehicleId)}>Registrar leitura</button>
                  <button type="button" disabled={busy} onClick={() => openRecords(item.vehicle.vehicleId)}>Registros e correções</button>
                </li>
              ))}
            </ul>
          )}
        </section>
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
          <button type="button" onClick={() => openRecords(readingVehicle)}>Atualizar registros</button>
          <h3>Leituras</h3>
          <ul>{records.readings.map(reading => <li key={reading.readingId}>{reading.readingDate} · {reading.km} km <button type="button" onClick={() => editRecord('ODOMETER_READING', reading.readingId, reading.revision, { readingDate: reading.readingDate, km: reading.km })}>Corrigir</button></li>)}</ul>
          <h3>Manutenções</h3>
          <ul>{history.map(({event, actions}) => <li key={event.eventId}>{event.serviceDate} · {event.km} km · custo {event.costCents === null ? 'não informado' : `R$ ${(event.costCents / 100).toFixed(2)}`}
            <button type="button" onClick={() => editRecord('MAINTENANCE_EVENT', event.eventId, event.revision, { serviceDate: event.serviceDate, km: event.km, costCents: event.costCents, notes: event.notes, evidenceReference: event.evidenceReference })}>Corrigir manutenção</button>
            <ul>{actions.map(action => <li key={action.actionId}>{labels[action.type]} · {components.find(item => item.component.vehicleComponentId === action.vehicleComponentId)?.definition.displayName ?? 'Componente indisponível'} <button type="button" onClick={() => editRecord('MAINTENANCE_ACTION', action.actionId, records.actionRevisions[action.actionId], { vehicleComponentId: action.vehicleComponentId, type: action.type, findings: action.findings, baselinePrecision: action.baselinePrecision, ruleId: null, ruleVersion: null })}>Corrigir ação</button></li>)}</ul>
          </li>)}</ul>
          {editing && <form onSubmit={correct}><h3>Corrigir registro</h3>
            {Object.entries(editing.values).filter(([key]) => key !== 'ruleId' && key !== 'ruleVersion').map(([key, value]) => <label key={key}>{({readingDate:'Data da leitura', serviceDate:'Data do serviço', km:'Quilometragem', costCents:'Custo em centavos (vazio para não informado)', notes:'Observações', evidenceReference:'Referência do comprovante', vehicleComponentId:'Componente', type:'Tipo de ação', findings:'Constatações', baselinePrecision:'Precisão', ruleId:'Identificador da regra', ruleVersion:'Versão da regra'} as Record<string,string>)[key]}
              {key === 'vehicleComponentId' && <select value={value} onChange={e => setEditing({ ...editing, values: { ...editing.values, [key]: e.target.value, ruleId: '', ruleVersion: '' } })}>{components.map(item => <option key={item.component.vehicleComponentId} value={item.component.vehicleComponentId}>{item.definition.displayName}</option>)}</select>}
              {key === 'type' && <select value={value} onChange={e => setEditing({ ...editing, values: { ...editing.values, [key]: e.target.value } })}>{['REPLACEMENT', 'FLUID_CHANGE', 'INSPECTION', 'REPAIR', 'LUBRICATION'].map(option => <option key={option} value={option}>{labels[option] ?? option}</option>)}</select>}
              {key === 'baselinePrecision' && <select value={value} onChange={e => setEditing({ ...editing, values: { ...editing.values, [key]: e.target.value } })}>{['EXACT', 'APPROXIMATE', 'UNKNOWN'].map(option => <option key={option} value={option}>{labels[option] ?? option}</option>)}</select>}
              {!['vehicleComponentId', 'type', 'baselinePrecision'].includes(key) && <input value={value} type={key.endsWith('Date') ? 'date' : 'text'} required={['readingDate','serviceDate','km'].includes(key)} onChange={e => setEditing({ ...editing, values: { ...editing.values, [key]: e.target.value } })} />}
            </label>)}
            <label>Motivo da correção<input required value={reason} onChange={e => setReason(e.target.value)} /></label>
            <button disabled={busy}>Salvar correção</button><button type="button" onClick={() => setEditing(null)}>Cancelar</button>
          </form>}
          <h3>Histórico de correções</h3>
          {records.audits.length === 0 ? <p>Nenhuma correção registrada.</p> : <ul>{records.audits.map(audit => <li key={audit.auditId}><p>{audit.correctedAt} · {labels[audit.entityType] ?? 'Registro'} · revisão {audit.priorRevision} → {audit.newRevision}</p><p>Motivo: {audit.reason}</p><p>Antes:</p><ul>{auditValues(audit.priorValues, components)}</ul><p>Depois:</p><ul>{auditValues(audit.newValues, components)}</ul></li>)}</ul>}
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
