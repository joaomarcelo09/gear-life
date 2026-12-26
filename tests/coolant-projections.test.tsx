import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Projections } from '../src/Projections';
import type { CoolantProjection, Projection, VehicleSummary } from '../src/commands';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
afterEach(() => { cleanup(); invoke.mockReset(); });

const history = { fullChange: { date: '2025-01-01', km: 1000, precision: 'APPROXIMATE' as const, declaration: null, action: null }, elapsedDays: 365, elapsedKm: 2000 };
const projection: Projection = { vehicleComponentId: 'c', asOfDate: '2026-01-01', trackingState: 'ESTIMATED', scheduleState: 'UNKNOWN', strategy: 'UNKNOWN', baseline: null, scheduleBaseline: null, evidenceClass: 'UNKNOWN', mileageIsStale: true, reference: null, userReference: null, source: null, latestReading: null, latestService: null, latestInspection: null, progress: null, distanceRemainingKm: null, daysRemaining: null, dueDate: null, partialCoverage: false, coolantHistory: history };
const coolant: CoolantProjection = { eligibility: 'NO_RULE', fill: null, additions: [], history, readingDate: '2025-12-01', mileageIsStale: true, official: null, officialRule: null, officialSource: null, comparisons: [{ reference: { name: 'Cenário A', vehicleComponentId: 'c', intervalKm: 10000, intervalMonths: null }, evidenceClass: 'USER_ASSUMPTION', unrepresentable: false, interval: { targetKm: 11000, remainingKm: 8000, targetDate: null, remainingDays: null, distancePercent: 20, calendarPercent: null, consumedPercent: 20, partialCoverage: false, state: 'NOT_DUE' } }] };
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
  expect(screen.getByText(/não há regra revisada aplicável/i)).toBeTruthy();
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
  invoke.mockImplementation((name: string) => {
    if (name === 'update_coolant_comparison') return Promise.reject({ code: 'REVISION_CONFLICT' });
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [projection] });
    if (name === 'correction_records') return Promise.resolve({ baselines: [], actions: [] });
    if (name === 'get_coolant_projection') return Promise.resolve(coolant);
    if (name === 'list_coolant_comparisons') return Promise.resolve([{ id: 'a', revision: 2, reference: coolant.comparisons[0].reference }]);
    return Promise.resolve({ components: [] });
  });
  const edit = (await screen.findByText('Editar Cenário A · revisão 2')).closest('form')!;
  fireEvent.change(within(edit).getByLabelText('Nome da comparação'), { target: { value: 'Novo nome' } });
  fireEvent.change(within(edit).getByLabelText('Motivo da alteração'), { target: { value: 'Correção' } });
  fireEvent.submit(edit);
  expect((await screen.findByRole('alert')).textContent).toContain('O registro foi alterado');
  expect((within(edit).getByLabelText('Nome da comparação') as HTMLInputElement).value).toBe('Novo nome');
});

test('shows the recorded fill and dated addition with its eligibility outcome', async () => {
  const details = { operation: 'TOP_UP' as const, contents: 'WATER_ONLY' as const, product: null, productForm: 'NOT_APPLICABLE' as const, concentrationPercent: null, concentrationBasis: null, waterType: 'TAP' as const, waterDetails: null, amount: 1, amountUnit: 'L', observations: null, evidenceReference: null, source: null, confidence: null };
  const action = { actionId: 'topup', eventId: 'event', vehicleComponentId: 'c', type: 'FLUID_TOP_UP' as const, findings: null, baselinePrecision: 'EXACT' as const, ruleId: null, ruleVersion: null, fluidDetails: details };
  setup();
  const result = { ...coolant, eligibility: 'INCOMPATIBLE_ADDITION', fill: { serviceDate: '2025-01-01', km: 1000, action: { ...action, actionId: 'fill', fluidDetails: null } }, additions: [{ serviceDate: '2025-06-01', km: 2000, action }] };
  invoke.mockImplementation((name: string) => {
    if (name === 'get_coolant_projection') return Promise.resolve(result);
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [projection] });
    if (name === 'correction_records') return Promise.resolve({ baselines: [], actions: [] });
    if (name === 'list_coolant_comparisons') return Promise.resolve([]);
    return Promise.resolve({ components: [] });
  });
  expect(await screen.findByText(/Uma adição registrada é incompatível/)).toBeTruthy();
  expect(screen.getByText(/Data: 2025-06-01/)).toBeTruthy();
  expect(screen.getByText(/Somente água/)).toBeTruthy();
  expect(screen.getByText(/Detalhes do líquido desconhecidos/)).toBeTruthy();
  expect(screen.getByText(/Tempo decorrido: 365 dias/)).toBeTruthy();
});

test('shows an addition without inventing a full change or elapsed history', async () => {
  const action = { actionId: 'topup', eventId: 'event', vehicleComponentId: 'c', type: 'FLUID_TOP_UP' as const, findings: null, baselinePrecision: 'EXACT' as const, ruleId: null, ruleVersion: null, fluidDetails: null };
  const emptyHistory = { fullChange: null, elapsedDays: null, elapsedKm: null };
  const interval = { ...coolant.comparisons[0].interval, targetKm: null, remainingKm: null, distancePercent: null, consumedPercent: null, partialCoverage: true, state: 'UNKNOWN' as const };
  const result = { ...coolant, history: emptyHistory, additions: [{ serviceDate: '2025-06-01', km: 2000, action }], comparisons: [{ ...coolant.comparisons[0], interval }] };
  setup();
  invoke.mockImplementation((name: string) => {
    if (name === 'get_coolant_projection') return Promise.resolve(result);
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [projection] });
    if (name === 'correction_records') return Promise.resolve({ baselines: [], actions: [] });
    if (name === 'list_coolant_comparisons') return Promise.resolve([]);
    return Promise.resolve({ components: [] });
  });
  expect(await screen.findByText(/Data: 2025-06-01/)).toBeTruthy();
  expect(screen.getByText(/Tempo decorrido: Desconhecido · Distância percorrida: Desconhecido/)).toBeTruthy();
  expect(screen.getAllByText(/Distância restante: Desconhecido · Dias restantes: Desconhecido/).length).toBeGreaterThan(0);
  expect(screen.queryByText('Nenhuma adição registrada.')).toBeNull();
});

test('shows the representable official limit and explains partial coverage', async () => {
  const official = { ...coolant.comparisons[0].interval, remainingKm: -100, consumedPercent: 101, distancePercent: 101, partialCoverage: true, state: 'OVERDUE' as const };
  const officialRule = { ruleId: 'r', version: 1, componentDefinitionId: 'c', strategy: 'OFFICIAL_INTERVAL' as const, intervalKm: 10000, intervalMonths: 100000, resetActions: ['FLUID_CHANGE' as const], usageProfile: 'NORMAL' as const, sourceId: 's', evidenceClass: 'OFFICIAL' as const, reviewStatus: 'VERIFIED' as const, conditions: null };
  const officialSource = { sourceId: 's', title: 'Manual sintético', urlOrDocumentId: 'synthetic', sectionOrPage: null, variant: null, conditions: null, retrievedOn: '2025-01-01', evidenceClass: 'OFFICIAL' as const, reviewStatus: 'VERIFIED' as const, notes: null };
  const result = { ...coolant, eligibility: 'UNREPRESENTABLE', official, officialRule, officialSource };
  setup();
  invoke.mockImplementation((name: string) => {
    if (name === 'get_coolant_projection') return Promise.resolve(result);
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [projection] });
    if (name === 'correction_records') return Promise.resolve({ baselines: [], actions: [] });
    if (name === 'list_coolant_comparisons') return Promise.resolve([]);
    return Promise.resolve({ components: [] });
  });
  expect(await screen.findByText(/Um ou mais limites oficiais não podem ser representados/)).toBeTruthy();
  expect(screen.getByText(/Distância restante: -100 km · Dias restantes: Desconhecido/)).toBeTruthy();
  expect(screen.getByText(/Dados parciais/)).toBeTruthy();
});

test('requires resolving a stale draft before submitting against a newer revision', async () => {
  let revision = 2;
  invoke.mockImplementation((name: string) => {
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [projection] });
    if (name === 'correction_records') return Promise.resolve({ baselines: [], actions: [] });
    if (name === 'get_coolant_projection') return Promise.resolve(coolant);
    if (name === 'list_coolant_comparisons') {
      const reference = { ...coolant.comparisons[0].reference, name: revision === 2 ? 'Cenário A' : 'Valor atualizado' };
      return Promise.resolve([{ id: 'a', revision, reference }]);
    }
    return Promise.resolve({ components: [] });
  });
  const view = render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={0} />);
  const edit = (await screen.findByText('Editar Cenário A · revisão 2')).closest('form')!;
  fireEvent.change(within(edit).getByLabelText('Nome da comparação'), { target: { value: 'Meu rascunho' } });
  fireEvent.change(within(edit).getByLabelText('Motivo da alteração'), { target: { value: 'Correção' } });
  revision = 3;
  view.rerender(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={1} />);
  const updated = (await screen.findByText('Editar Valor atualizado · revisão 3')).closest('form')!;
  expect(within(updated).getByText(/iniciado na revisão 2/)).toBeTruthy();
  expect((within(updated).getByRole('button', { name: 'Salvar comparação' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.submit(updated);
  expect(invoke).not.toHaveBeenCalledWith('update_coolant_comparison', expect.anything());
  fireEvent.click(within(updated).getByRole('button', { name: 'Manter rascunho para revisão atual' }));
  fireEvent.submit(updated);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('update_coolant_comparison', expect.objectContaining({ request: expect.objectContaining({ revision: 3, reference: expect.objectContaining({ name: 'Meu rascunho' }) }) })));
});

test('renders comparison audit snapshots as labelled values', async () => {
  const { CorrectionHistory } = await import('../src/CorrectionDetails');
  const stored = { id: 'a', revision: 1, reference: coolant.comparisons[0].reference };
  render(<CorrectionHistory components={[]} audits={[{ auditId: '1', entityType: 'COOLANT_COMPARISON', entityId: 'a', priorRevision: 0, newRevision: 1, priorValues: null, newValues: stored, reason: 'Criação', correctedAt: '2026-01-01' }]} />);
  expect(screen.getByText(/Comparação de líquido/)).toBeTruthy();
  expect(screen.getByText('Nome: Cenário A')).toBeTruthy();
  expect(screen.getByText('Intervalo em km: 10000')).toBeTruthy();
  expect(screen.getByText('Não registrado')).toBeTruthy();
});
