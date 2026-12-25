import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { commands, type VehicleSummary, type VehicleTemplate } from './commands';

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
  const [nickname, setNickname] = useState('');
  const [km, setKm] = useState('');
  const [date, setDate] = useState('');
  const [readingVehicle, setReadingVehicle] = useState('');
  const [readingKm, setReadingKm] = useState('');
  const [readingDate, setReadingDate] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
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
    setReadingVehicle(vehicleId);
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
                  <p>{item.latestKm.toLocaleString('pt-BR')} km · {item.readingDate}</p>
                  <button type="button" disabled={busy} onClick={() => selectReadingVehicle(item.vehicle.vehicleId)}>Registrar leitura</button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {message && <p role="alert">{message}</p>}
        {activeVehicle && (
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
