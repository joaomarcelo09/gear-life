import { useCallback, useEffect, useState } from 'react';
import { commands, type VehicleTemplate } from './commands';

export default function App() {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [templates, setTemplates] = useState<VehicleTemplate[]>([]);
  const load = useCallback(() => {
    setState('loading');
    commands.listVehicleTemplates({}).then(result => {
      setTemplates(result.templates);
      setState('ready');
    }).catch(() => setState('error'));
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <main className="shell">
      <header>
        <p className="eyebrow">GEAR LIFE</p>
        <h1>Seu espaço automotivo</h1>
        <p className="intro">Acompanhe seus veículos e cuidados em um só lugar.</p>
      </header>
      <section className="empty-state" aria-live="polite">
        {state === 'loading' && <p>Carregando catálogo...</p>}
        {state === 'error' && <><h2>Não foi possível abrir os dados locais</h2><p>Verifique o acesso ao armazenamento e tente novamente.</p><button type="button" onClick={load}>Tentar novamente</button></>}
        {state === 'ready' && templates.length === 0 && <><p className="eyebrow">COMECE POR AQUI</p><h2>Nenhum modelo disponível por enquanto</h2><p>O catálogo ainda não possui modelos verificados.</p></>}
        {state === 'ready' && templates.length > 0 && <><h2>Modelos disponíveis</h2><ul>{templates.map(template => <li key={`${template.templateId}:${template.version}`}>{template.make} {template.model} ({template.modelYear})</li>)}</ul></>}
      </section>
    </main>
  );
}
