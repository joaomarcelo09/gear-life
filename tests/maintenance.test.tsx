import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { HistoryFilters, MaintenanceEntry } from '../src/Maintenance';
import { commands, type Contracts } from '../src/commands';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
afterEach(() => { cleanup(); });
beforeEach(() => { vi.restoreAllMocks(); });

const components = ['one', 'two'].map(id => ({ component: { vehicleComponentId: id, vehicleId: 'v', componentDefinitionId: id, templateVersion: 1 }, definition: { componentDefinitionId: id, templateId: 't', templateVersion: 1, parentId: null, system: 'fictional', displayName: id, position: null, meshIds: [], applicability: 'fictional' } }));

test('retains a multi-action draft on failure and submits it on retry', async () => {
  const save = vi.spyOn(commands, 'recordMaintenance').mockRejectedValueOnce({ code: 'CHRONOLOGY_CONFLICT' }).mockResolvedValueOnce({} as Contracts['record_maintenance'][1]);
  const refreshed = vi.fn().mockResolvedValue(undefined);
  render(<MaintenanceEntry vehicleId="v" components={components} busy={false} setBusy={() => {}} onSaved={refreshed} />);
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Custo em reais (opcional)'), { target: { value: '0,00' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar ação' }));
  fireEvent.change(screen.getAllByLabelText('Componente da ação')[1], { target: { value: 'two' } });
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar ação' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remover ação 3' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect((await screen.findByRole('alert')).textContent).toContain('contradizem');
  expect((screen.getByLabelText('Quilometragem do serviço') as HTMLInputElement).value).toBe('120');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(refreshed).toHaveBeenCalledWith('v'));
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ vehicleId: 'v', costCents: 0, actions: expect.arrayContaining([expect.objectContaining({ vehicleComponentId: 'one' }), expect.objectContaining({ vehicleComponentId: 'two' })]) }));
});

test('filters events by the same action and totals only visible costs', () => {
  const event = (eventId: string, costCents: number | null) => ({ event: { eventId, vehicleId: 'v', serviceDate: '2024-01-01', km: 1, costCents, notes: null, evidenceReference: null, createdAt: '', revision: 1 }, actions: [{ actionId: eventId, eventId, vehicleComponentId: eventId, type: 'INSPECTION' as const, findings: null, baselinePrecision: 'UNKNOWN' as const, ruleId: null, ruleVersion: null }] });
  render(<HistoryFilters components={components} history={[event('one', 0), event('two', null)]}>{entries => <ul>{entries.map(item => <li key={item.event.eventId}>{item.event.eventId}</li>)}</ul>}</HistoryFilters>);
  expect(screen.getByText(/2 manutenções · 1 com custo informado/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Filtrar componente'), { target: { value: 'one' } });
  expect(screen.getByText(/1 manutenção · 1 com custo informado · Total/).textContent).toContain('0,00');
  expect(within(screen.getByRole('list')).getByText('one')).toBeTruthy();
});

test('filters actions within an event while retaining its full cost', () => {
  const action = (actionId: string, vehicleComponentId: string, type: 'INSPECTION' | 'REPAIR') => ({ actionId, eventId: 'e', vehicleComponentId, type, findings: actionId, baselinePrecision: 'UNKNOWN' as const, ruleId: null, ruleVersion: null });
  const entry = { event: { eventId: 'e', vehicleId: 'v', serviceDate: '2024-01-01', km: 1, costCents: 1200, notes: null, evidenceReference: null, createdAt: '', revision: 1 }, actions: [action('one inspection', 'one', 'INSPECTION'), action('one repair', 'one', 'REPAIR'), action('two inspection', 'two', 'INSPECTION')] };
  render(<HistoryFilters components={components} history={[entry]}>{entries => <ul>{entries.flatMap(item => item.actions.map(item => <li key={item.actionId}>{item.findings}</li>))}</ul>}</HistoryFilters>);
  fireEvent.change(screen.getByLabelText('Filtrar componente'), { target: { value: 'one' } });
  fireEvent.change(screen.getByLabelText('Filtrar tipo'), { target: { value: 'INSPECTION' } });
  expect(screen.getByText('one inspection')).toBeTruthy();
  expect(screen.queryByText('one repair')).toBeNull();
  expect(screen.queryByText('two inspection')).toBeNull();
  expect(screen.getByText(/1 manutenção · 1 com custo informado · Total/).textContent).toContain('12,00');
  fireEvent.change(screen.getByLabelText('Filtrar componente'), { target: { value: '' } });
  expect(screen.getByText('two inspection')).toBeTruthy();
  expect(screen.queryByText('one repair')).toBeNull();
});

test('keeps fields locked until a pending save finishes', async () => {
  let resolveSave: (value: Contracts['record_maintenance'][1]) => void = () => {};
  vi.spyOn(commands, 'recordMaintenance').mockImplementation(() => new Promise(resolve => { resolveSave = resolve; }));
  function Pending() {
    const [busy, setBusy] = useState(false);
    return <MaintenanceEntry vehicleId="v" components={components} busy={busy} setBusy={setBusy} onSaved={async () => {}} />;
  }
  render(<Pending />);
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect((screen.getByLabelText('Quilometragem do serviço') as HTMLInputElement).matches(':disabled')).toBe(true);
  resolveSave({} as Contracts['record_maintenance'][1]);
  await screen.findByText('Manutenção salva.');
});

test('clears a previous success when a new submission fails validation', async () => {
  const save = vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Contracts['record_maintenance'][1]);
  render(<MaintenanceEntry vehicleId="v" components={components} busy={false} setBusy={() => {}} onSaved={async () => {}} />);
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await screen.findByText('Manutenção salva.');
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-02' } });
  expect(screen.queryByText('Manutenção salva.')).toBeNull();
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '130' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  fireEvent.change(screen.getByLabelText('Custo em reais (opcional)'), { target: { value: 'inválido' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect(screen.getByRole('alert').textContent).toContain('Informe um custo válido');
  expect(screen.queryByText('Manutenção salva.')).toBeNull();
  expect(save).toHaveBeenCalledTimes(1);
});

test('unfiltered history retains events without actions and formats zero cost', () => {
  const entry = { event: { eventId: 'empty', vehicleId: 'v', serviceDate: '2024-01-01', km: 1, costCents: 0, notes: null, evidenceReference: null, createdAt: '', revision: 1 }, actions: [] };
  render(<HistoryFilters components={components} history={[entry]}>{entries => <p>{entries.length} visíveis</p>}</HistoryFilters>);
  expect(screen.getByText('1 visíveis')).toBeTruthy();
  expect(screen.getByText(/1 manutenção · 1 com custo informado/).textContent).toContain('0,00');
  fireEvent.change(screen.getByLabelText('Filtrar componente'), { target: { value: 'one' } });
  expect(screen.getByText('0 visíveis')).toBeTruthy();
});

const coolantComponents = [{ ...components[0], component: { ...components[0].component, componentDefinitionId: 'synthetic-uno-coolant' }, definition: { ...components[0].definition, componentDefinitionId: 'synthetic-uno-coolant' } }, components[1]];

test('records a structured full change and retains its draft after a failed save', async () => {
  const save = vi.spyOn(commands, 'recordMaintenance').mockRejectedValueOnce({ code: 'CHRONOLOGY_CONFLICT' }).mockResolvedValueOnce({} as Contracts['record_maintenance'][1]);
  render(<MaintenanceEntry vehicleId="v" components={coolantComponents} busy={false} setBusy={() => {}} onSaved={async () => {}} />);
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  fireEvent.change(screen.getByLabelText('Tipo da ação'), { target: { value: 'FLUID_CHANGE' } });
  fireEvent.change(screen.getByLabelText('Conteúdo informado'), { target: { value: 'COOLANT_WATER_MIXTURE' } });
  fireEvent.change(screen.getByLabelText('Nome do produto (opcional)'), { target: { value: 'Produto A' } });
  fireEvent.change(screen.getByLabelText('Forma do produto'), { target: { value: 'CONCENTRATE' } });
  fireEvent.change(screen.getByLabelText('Concentração informada (%)'), { target: { value: '40,5' } });
  fireEvent.change(screen.getByLabelText('Base da concentração'), { target: { value: 'PRODUCT' } });
  fireEvent.change(screen.getByLabelText('Água ou diluente'), { target: { value: 'DEMINERALIZED' } });
  fireEvent.change(screen.getByLabelText('Observações do líquido'), { target: { value: 'Relatado' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect((await screen.findByRole('alert')).textContent).toContain('contradizem');
  expect((screen.getByLabelText('Nome do produto (opcional)') as HTMLInputElement).value).toBe('Produto A');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ actions: [expect.objectContaining({ type: 'FLUID_CHANGE', fluidDetails: expect.objectContaining({ operation: 'FULL_CHANGE', contents: 'COOLANT_WATER_MIXTURE', product: 'Produto A', productForm: 'CONCENTRATE', concentrationPercent: 40.5, concentrationBasis: 'PRODUCT', waterType: 'DEMINERALIZED', observations: 'Relatado' }) })] }));
});

test('records water added and an unknown observed fill as separate operations', async () => {
  const save = vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Contracts['record_maintenance'][1]);
  render(<MaintenanceEntry vehicleId="v" components={coolantComponents} busy={false} setBusy={() => {}} onSaved={async () => {}} />);
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  fireEvent.change(screen.getByLabelText('Tipo da ação'), { target: { value: 'FLUID_TOP_UP' } });
  fireEvent.change(screen.getByLabelText('Conteúdo adicionado'), { target: { value: 'WATER_ONLY' } });
  fireEvent.change(screen.getByLabelText('Água ou diluente'), { target: { value: 'TAP' } });
  expect(screen.queryByLabelText('Nome do produto (opcional)')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar ação' }));
  fireEvent.change(screen.getAllByLabelText('Componente da ação')[1], { target: { value: 'one' } });
  fireEvent.change(screen.getAllByLabelText('Tipo da ação')[1], { target: { value: 'FLUID_EXISTING_FILL' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][0].actions).toEqual([expect.objectContaining({ fluidDetails: expect.objectContaining({ operation: 'TOP_UP', contents: 'WATER_ONLY', productForm: 'NOT_APPLICABLE', waterType: 'TAP', concentrationPercent: null }) }), expect.objectContaining({ fluidDetails: expect.objectContaining({ operation: 'EXISTING_FILL', contents: 'UNKNOWN', concentrationPercent: null, concentrationBasis: null }) })]);
});

test('validates concentration and preserves generic fluid change behavior', async () => {
  const save = vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Contracts['record_maintenance'][1]);
  render(<MaintenanceEntry vehicleId="v" components={coolantComponents} busy={false} setBusy={() => {}} onSaved={async () => {}} />);
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  fireEvent.change(screen.getByLabelText('Tipo da ação'), { target: { value: 'FLUID_CHANGE' } });
  fireEvent.change(screen.getByLabelText('Concentração informada (%)'), { target: { value: '101' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect(screen.getByRole('alert').textContent).toContain('entre 0 e 100');
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'two' } });
  expect(screen.queryByLabelText('Conteúdo informado')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][0].actions[0]).not.toHaveProperty('fluidDetails');
});

test('shows structured coolant details in audit values', async () => {
  const { CorrectionHistory } = await import('../src/CorrectionDetails');
  const details = { operation: 'TOP_UP', contents: 'WATER_ONLY', product: null, productForm: 'NOT_APPLICABLE', concentrationPercent: null, concentrationBasis: null, waterType: 'TAP', waterDetails: null, observations: 'Adição', amount: null, amountUnit: null, evidenceReference: null, source: null, confidence: null };
  render(<CorrectionHistory components={components} audits={[{ auditId: 'a', entityType: 'MAINTENANCE_ACTION', entityId: 'x', priorRevision: 1, newRevision: 2, priorValues: { fluidDetails: details }, newValues: { fluidDetails: { ...details, waterType: 'DEMINERALIZED' } }, reason: 'Correção', correctedAt: '2024-01-01' }]} />);
  expect(screen.getByText(/Água de torneira/)).toBeTruthy();
  expect(screen.getByText(/Água desmineralizada/)).toBeTruthy();
  expect(screen.getAllByText(/Concentração: Não informada/)).toHaveLength(2);
});

test('filters coolant additions separately from complete changes', () => {
  const event = (id: string, type: 'FLUID_CHANGE' | 'FLUID_TOP_UP') => ({ event: { eventId: id, vehicleId: 'v', serviceDate: '2024-01-01', km: 1, costCents: null, notes: null, evidenceReference: null, createdAt: '', revision: 1 }, actions: [{ actionId: id, eventId: id, vehicleComponentId: 'one', type, findings: null, baselinePrecision: 'UNKNOWN' as const, ruleId: null, ruleVersion: null }] });
  render(<HistoryFilters components={coolantComponents} history={[event('troca', 'FLUID_CHANGE'), event('complemento', 'FLUID_TOP_UP')]}>{entries => <ul>{entries.map(item => <li key={item.event.eventId}>{item.event.eventId}</li>)}</ul>}</HistoryFilters>);
  fireEvent.change(screen.getByLabelText('Filtrar tipo'), { target: { value: 'FLUID_TOP_UP' } });
  expect(within(screen.getByRole('list')).getByText('complemento')).toBeTruthy();
  expect(within(screen.getByRole('list')).queryByText('troca')).toBeNull();
});

test('requires an explicit concentration basis and saves action evidence', async () => {
  const save = vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Contracts['record_maintenance'][1]);
  render(<MaintenanceEntry vehicleId="v" components={coolantComponents} busy={false} setBusy={() => {}} onSaved={async () => {}} />);
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  fireEvent.change(screen.getByLabelText('Tipo da ação'), { target: { value: 'FLUID_TOP_UP' } });
  fireEvent.change(screen.getByLabelText('Concentração informada (%)'), { target: { value: '40' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect(screen.getByRole('alert').textContent).toContain('base da concentração');
  fireEvent.change(screen.getByLabelText('Base da concentração'), { target: { value: 'ADDED_MIXTURE' } });
  fireEvent.change(screen.getByLabelText('Tipo da ação'), { target: { value: 'FLUID_CHANGE' } });
  expect((screen.getByLabelText('Base da concentração') as HTMLSelectElement).value).toBe('');
  fireEvent.change(screen.getByLabelText('Base da concentração'), { target: { value: 'PRODUCT' } });
  fireEvent.change(screen.getByLabelText('Quantidade do líquido (opcional)'), { target: { value: '1,5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect(screen.getByRole('alert').textContent).toContain('quantidade e sua unidade');
  fireEvent.change(screen.getByLabelText('Unidade da quantidade (opcional)'), { target: { value: 'L' } });
  fireEvent.change(screen.getByLabelText('Comprovante do líquido (opcional)'), { target: { value: 'recibo' } });
  fireEvent.change(screen.getByLabelText('Fonte do líquido (opcional)'), { target: { value: 'oficina' } });
  fireEvent.change(screen.getByLabelText('Confiança da informação (opcional)'), { target: { value: 'alta' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][0].actions[0].fluidDetails).toMatchObject({ concentrationBasis: 'PRODUCT', amount: 1.5, amountUnit: 'L', evidenceReference: 'recibo', source: 'oficina', confidence: 'alta' });
});

test('adapts structured and legacy coolant corrections without losing evidence', async () => {
  const { CorrectionEditor, FluidDisplay } = await import('../src/CorrectionDetails');
  const { fluidDraft, fluidDetails } = await import('../src/FluidFields');
  const original = { operation: 'TOP_UP' as const, contents: 'UNKNOWN' as const, product: null, productForm: 'UNKNOWN' as const, concentrationPercent: 30, concentrationBasis: 'ADDED_MIXTURE' as const, waterType: 'UNKNOWN' as const, waterDetails: null, amount: 2, amountUnit: 'L', observations: null, evidenceReference: 'nota', source: 'mecânico', confidence: 'alta' };
  function Editor({ legacy }: { legacy: boolean }) {
    const [editing, setEditing] = useState({ entityType: 'MAINTENANCE_ACTION' as const, entityId: 'a', expectedRevision: 0, values: { vehicleComponentId: 'one', type: legacy ? 'FLUID_CHANGE' : 'FLUID_TOP_UP' }, ...(legacy ? {} : { fluid: original, fluidDraft: fluidDraft(original) }) });
    return <CorrectionEditor editing={editing} setEditing={value => { if (value) setEditing(value as typeof editing); }} components={coolantComponents} reason="" setReason={() => {}} busy={false} onSubmit={e => e.preventDefault()} />;
  }
  const view = render(<Editor legacy={false} />);
  fireEvent.change(screen.getByLabelText('Tipo de ação'), { target: { value: 'FLUID_CHANGE' } });
  expect((screen.getByLabelText('Base da concentração') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText('Comprovante do líquido (opcional)') as HTMLInputElement).value).toBe('nota');
  view.unmount();
  render(<Editor legacy />);
  fireEvent.change(screen.getByLabelText('Tipo de ação'), { target: { value: 'FLUID_TOP_UP' } });
  expect(screen.getByLabelText('Conteúdo adicionado')).toBeTruthy();
  cleanup();
  render(<FluidDisplay details={fluidDetails('FLUID_TOP_UP', fluidDraft(original))} />);
  expect(screen.getByText(/Quantidade: 2 L.*Comprovante: nota.*Fonte: mecânico.*Confiança: alta/)).toBeTruthy();
});

test('saves a sourced inspection measurement with unknown confidence', async () => {
  const save = vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Contracts['record_maintenance'][1]);
  render(<MaintenanceEntry vehicleId="v" components={components} busy={false} setBusy={() => {}} onSaved={async () => {}} />);
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  for (const [label, value] of [['Nome do teste', 'Teste'], ['Método', 'Método A'], ['Valor medido', '2.5'], ['Unidade', 'u'], ['Referência da evidência', 'Relatório']]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ actions: [expect.objectContaining({ measurement: expect.objectContaining({ testName: 'Teste', method: 'Método A', value: 2.5, unit: 'u', evidenceReference: 'Relatório', confidence: 'UNKNOWN' }) })] })));
});

test('saves coolant details and an inspection measurement in the same event', async () => {
  const save = vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Contracts['record_maintenance'][1]);
  render(<MaintenanceEntry vehicleId="v" components={coolantComponents} busy={false} setBusy={() => {}} onSaved={async () => {}} />);
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'one' } });
  fireEvent.change(screen.getByLabelText('Tipo da ação'), { target: { value: 'FLUID_TOP_UP' } });
  fireEvent.change(screen.getByLabelText('Conteúdo adicionado'), { target: { value: 'WATER_ONLY' } });
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar ação' }));
  fireEvent.change(screen.getAllByLabelText('Componente da ação')[1], { target: { value: 'one' } });
  for (const [label, value] of [['Nome do teste', 'Teste'], ['Método', 'Método A'], ['Valor medido', '2.5'], ['Unidade', 'u']]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][0].actions).toEqual([
    expect.objectContaining({ type: 'FLUID_TOP_UP', measurement: null, fluidDetails: expect.objectContaining({ operation: 'TOP_UP', contents: 'WATER_ONLY' }) }),
    expect.objectContaining({ type: 'INSPECTION', measurement: expect.objectContaining({ testName: 'Teste', value: 2.5 }) }),
  ]);
  expect(save.mock.calls[0][0].actions[1]).not.toHaveProperty('fluidDetails');
});
