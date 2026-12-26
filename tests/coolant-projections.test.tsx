import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Projections } from '../src/Projections';
import type { CoolantProjection, Projection, VehicleSummary } from '../src/commands';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
afterEach(() => { cleanup(); invoke.mockReset(); });

const history = { fullChange: { date: '2025-01-01', km: 1000, precision: 'APPROXIMATE' as const, declaration: null, action: null }, elapsedDays: 365, elapsedKm: 2000 };
const projection: Projection = { vehicleComponentId: 'c', asOfDate: '2026-01-01', trackingState: 'ESTIMATED', scheduleState: 'UNKNOWN', strategy: 'UNKNOWN', baseline: null, scheduleBaseline: null, evidenceClass: 'UNKNOWN', mileageIsStale: true, reference: null, userReference: null, source: null, latestReading: null, latestService: null, latestInspection: null, progress: null, distanceRemainingKm: null, daysRemaining: null, dueDate: null, partialCoverage: false, coolantHistory: history };
const coolant: CoolantProjection = { history, readingDate: '2025-12-01', mileageIsStale: true, official: null, officialRule: null, officialSource: null, comparisons: [{ reference: { name: 'Cenário A', vehicleComponentId: 'c', intervalKm: 10000, intervalMonths: null }, evidenceClass: 'USER_ASSUMPTION', interval: { targetKm: 11000, remainingKm: 8000, targetDate: null, remainingDays: null, distancePercent: 20, calendarPercent: null, consumedPercent: 20, partialCoverage: false, state: 'NOT_DUE' } }] };
const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', templateId: 't', templateVersion: 1, usageProfile: null } } as VehicleSummary;

function setup() {
  invoke.mockImplementation((name: string) => {
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [projection] });
    if (name === 'list_components') return Promise.resolve({ components: [] });
    if (name === 'correction_records') return Promise.resolve({ baselines: [], actions: [] });
    if (name === 'get_coolant_projection') return Promise.resolve(coolant);
    if (name === 'list_coolant_comparisons') return Promise.resolve([{ id: 'a', revision: 2, reference: coolant.comparisons[0].reference }]);
    return Promise.resolve({});
  });
  render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} />);
}

test('separates factual history, unknown official schedule and hypothetical comparison', async () => {
  setup();
  expect(await screen.findByText(/Cenário A · Comparação do usuário/)).toBeTruthy();
  expect(screen.getByText(/Tempo decorrido: 365 dias · Distância percorrida: 2.000 km/).textContent).toContain('Quilometragem desatualizada');
  expect(screen.getByText(/não há regra revisada aplicável/)).toBeTruthy();
  expect(screen.getByText(/Referência consumida: 20 %/).textContent).toContain('Distância: 20 %');
  expect(screen.getByText(/Distância restante: 8.000 km/)).toBeTruthy();
  expect(screen.getByText(/não são recomendações/)).toBeTruthy();
  expect(screen.queryByText(/vida útil declarada/i)).toBeNull();
});

test('creates, corrects and removes comparisons with reason and revision', async () => {
  setup();
  const newForm = (await screen.findByText('Nova comparação opcional')).closest('form')!;
  fireEvent.change(within(newForm).getByLabelText('Nome da comparação'), { target: { value: 'Cenário B' } });
  fireEvent.change(within(newForm).getByLabelText('Intervalo em meses'), { target: { value: '12' } });
  fireEvent.change(within(newForm).getByLabelText('Motivo da alteração'), { target: { value: 'Planejamento' } });
  fireEvent.submit(newForm);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('create_coolant_comparison', { request: { vehicleId: 'v', componentId: 'c', reference: { name: 'Cenário B', vehicleComponentId: 'c', intervalKm: null, intervalMonths: 12 }, reason: 'Planejamento' } }));
  const edit = (await screen.findByText('Editar Cenário A · revisão 2')).closest('form')!;
  fireEvent.change(within(edit).getByLabelText('Motivo da alteração'), { target: { value: 'Correção' } });
  fireEvent.submit(edit);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('update_coolant_comparison', expect.objectContaining({ request: expect.objectContaining({ comparisonId: 'a', revision: 2, reason: 'Correção' }) })));
  const remove = (await screen.findByText('Editar Cenário A · revisão 2')).closest('form')!;
  fireEvent.change(within(remove).getByLabelText('Motivo da alteração'), { target: { value: 'Remoção' } });
  fireEvent.click(within(remove).getByRole('button', { name: 'Remover comparação' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('remove_coolant_comparison', { request: { vehicleId: 'v', componentId: 'c', comparisonId: 'a', revision: 2, reason: 'Remoção' } }));
});

test('keeps drafts and exposes revision conflicts', async () => {
  setup();
  invoke.mockImplementation((name: string) => name === 'update_coolant_comparison' ? Promise.reject({ code: 'REVISION_CONFLICT' }) : name === 'get_vehicle_projections' ? Promise.resolve({ projections: [projection] }) : name === 'correction_records' ? Promise.resolve({ baselines: [], actions: [] }) : name === 'get_coolant_projection' ? Promise.resolve(coolant) : name === 'list_coolant_comparisons' ? Promise.resolve([{ id: 'a', revision: 2, reference: coolant.comparisons[0].reference }]) : Promise.resolve({ components: [] }));
  const edit = (await screen.findByText('Editar Cenário A · revisão 2')).closest('form')!;
  fireEvent.change(within(edit).getByLabelText('Nome da comparação'), { target: { value: 'Novo nome' } });
  fireEvent.change(within(edit).getByLabelText('Motivo da alteração'), { target: { value: 'Correção' } });
  fireEvent.submit(edit);
  expect(await screen.findByRole('alert')).toHaveTextContent('O registro foi alterado');
  expect(within(edit).getByLabelText('Nome da comparação')).toHaveValue('Novo nome');
});
