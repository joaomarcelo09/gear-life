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
