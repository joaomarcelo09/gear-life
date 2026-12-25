import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ProjectionDetails, Projections } from '../src/Projections';
import type { Projection, VehicleSummary } from '../src/commands';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
afterEach(() => { cleanup(); invoke.mockReset(); });

const base: Projection = { vehicleComponentId: 'c', asOfDate: '2026-01-01', trackingState: 'UNKNOWN', scheduleState: 'UNKNOWN', strategy: 'UNKNOWN', baseline: null, scheduleBaseline: null, evidenceClass: 'UNKNOWN', mileageIsStale: false, reference: null, userReference: null, source: null, latestReading: null, latestService: null, latestInspection: null, progress: null, distanceRemainingKm: null, daysRemaining: null, dueDate: null, partialCoverage: false };

test.each([['UNKNOWN', 'Desconhecido'], ['ESTIMATED', 'Estimado'], ['TRACKED', 'Acompanhado']] as const)('renders tracking state %s', (state, label) => {
  render(<ProjectionDetails projection={{ ...base, trackingState: state }} />);
  expect(screen.getByText(new RegExp(`Acompanhamento: ${label}`))).toBeTruthy();
});

test.each([['UNKNOWN', 'Desconhecido'], ['NOT_DUE', 'Ainda não atingido'], ['DUE_SOON', 'Próximo da referência'], ['DUE', 'Referência atingida'], ['OVERDUE', 'Referência ultrapassada'], ['INSPECTION_REQUIRED', 'Inspeção indicada']] as const)('renders schedule state %s', (state, label) => {
  render(<ProjectionDetails projection={{ ...base, scheduleState: state }} />);
  expect(screen.getByText(new RegExp(`Situação: ${label}`))).toBeTruthy();
});

test('shows unknown, partial, stale and actual overdue progress with a clamped bar', () => {
  const { rerender } = render(<ProjectionDetails projection={base} />);
  expect(screen.getByText('Distância restante: Desconhecido')).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
  rerender(<ProjectionDetails projection={{ ...base, strategy: 'OFFICIAL_INTERVAL', evidenceClass: 'OFFICIAL', progress: 150, distanceRemainingKm: -500, partialCoverage: true, mileageIsStale: true }} />);
  expect(screen.getByText('Progresso da referência: 150%')).toBeTruthy();
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('100');
  expect(screen.getByText(/Quilometragem desatualizada/)).toBeTruthy();
  expect(screen.getByText(/Dados parciais/)).toBeTruthy();
  expect(screen.getByText(/Distância restante: -500 km/)).toBeTruthy();
});

test('inspection shows findings and date without invented progress', () => {
  render(<ProjectionDetails projection={{ ...base, strategy: 'INSPECTION', progress: 0.9, dueDate: '2026-02-01', latestInspection: { serviceDate: '2025-01-01', km: 100, action: { actionId: 'a', eventId: 'e', vehicleComponentId: 'c', type: 'INSPECTION', findings: 'Sem observações', baselinePrecision: 'EXACT', ruleId: null, ruleVersion: null } } }} />);
  expect(screen.getByText(/Constatações: Sem observações/)).toBeTruthy();
  expect(screen.getByText(/2026-02-01/)).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
});

test('evidence disclosure is a keyboard focusable native summary', () => {
  render(<ProjectionDetails projection={base} />);
  const summary = screen.getByText('Fonte e condições');
  summary.focus(); expect(document.activeElement).toBe(summary);
  expect(summary.tagName).toBe('SUMMARY');
  fireEvent.click(summary);
  expect(summary.parentElement?.hasAttribute('open')).toBe(true);
  expect(screen.getByText(/Condições da referência/)).toBeTruthy();
});

test('submits an approximate declaration for the selected vehicle component', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'SEVERE' } } as VehicleSummary;
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'get_vehicle_projections' ? { projections: [base] } : name === 'list_components' ? { components: [{ component: { vehicleComponentId: 'c' }, definition: { displayName: 'Peça' } }] } : {}));
  render(<Projections vehicle={vehicle} demo onClose={() => {}} />);
  expect(await screen.findByText('Perfil fixado: Severo')).toBeTruthy();
  fireEvent.click(screen.getByText('Declarar premissas do usuário'));
  fireEvent.change(screen.getByLabelText('Quilometragem aproximada'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar referência aproximada' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('declare_baseline', { request: { vehicleComponentId: 'c', purpose: 'SERVICE', date: null, km: 200, precision: 'APPROXIMATE' } }));
});

test('shows theoretical wording and saves an explicit lifespan assumption', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL' } } as VehicleSummary;
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'get_vehicle_projections' ? { projections: [base] } : name === 'list_components' ? { components: [] } : {}));
  render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} />);
  fireEvent.click(await screen.findByText('Declarar premissas do usuário'));
  fireEvent.change(screen.getByLabelText('Vida útil estimada em km'), { target: { value: '10000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar vida útil' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('set_user_reference', { request: { vehicleComponentId: 'c', lifespanKm: 10000 } }));
});

test('labels a theoretical reference as a user assumption', () => {
  render(<ProjectionDetails projection={{ ...base, strategy: 'THEORETICAL_LIFESPAN', evidenceClass: 'USER_ASSUMPTION', userReference: { referenceId: 'r', vehicleComponentId: 'c', lifespanKm: 10000, createdAt: '2024-01-01', revision: 0 } }} />);
  expect(screen.getByText(/não é serviço obrigatório/)).toBeTruthy();
  expect(screen.getByText(/Premissa do usuário/)).toBeTruthy();
});


test.each([[20, '20%', '20'], [125.4, '125,4%', '100']] as const)('renders percentage points %s', (progress, label, bar) => {
  render(<ProjectionDetails projection={{ ...base, progress }} />);
  expect(screen.getByText(`Progresso da referência: ${label}`)).toBeTruthy();
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe(bar);
});

test('inspection shows distance and technical estimates are not attributed to the user', () => {
  const { rerender } = render(<ProjectionDetails projection={{ ...base, strategy: 'INSPECTION', distanceRemainingKm: 250 }} />);
  expect(screen.getByText('Distância restante: 250 km')).toBeTruthy();
  rerender(<ProjectionDetails projection={{ ...base, strategy: 'THEORETICAL_LIFESPAN', evidenceClass: 'TECHNICAL_ESTIMATE' }} />);
  expect(screen.getByText(/estimativa técnica/)).toBeTruthy();
  expect(screen.queryByText(/referência do usuário/)).toBeNull();
});

test('refreshes the projection when the vehicle data changes', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL' } } as VehicleSummary;
  let progress = 20;
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'get_vehicle_projections' ? { projections: [{ ...base, progress }] } : { components: [] }));
  const { rerender } = render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={0} />);
  expect(await screen.findByText('Progresso da referência: 20%')).toBeTruthy();
  progress = 125.4;
  rerender(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={1} />);
  expect(await screen.findByText('Progresso da referência: 125,4%')).toBeTruthy();
});
