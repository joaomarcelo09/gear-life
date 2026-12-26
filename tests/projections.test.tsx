import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  const status = screen.getByText(new RegExp(`Situação: ${label}`));
  expect(status.className).toBe(`schedule-${state.toLowerCase()}`);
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
  expect(await screen.findByText(/Perfil fixado: Severo/)).toBeTruthy();
  fireEvent.click(screen.getByText('Declarar premissas do usuário'));
  fireEvent.change(screen.getByLabelText('Quilometragem aproximada'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar referência aproximada' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('declare_baseline', { request: { vehicleComponentId: 'c', purpose: 'SERVICE', date: null, km: 200, precision: 'APPROXIMATE' } }));
  expect(await screen.findByText('Premissa salva.')).toBeTruthy();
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


test('shows the effective user interval separately from superseded technical evidence', () => {
  const reference = { ruleId: 'rule', version: 3, componentDefinitionId: 'd', strategy: 'THEORETICAL_LIFESPAN', intervalKm: 40000, intervalMonths: null, resetActions: [], usageProfile: 'NORMAL', sourceId: null, evidenceClass: 'TECHNICAL_ESTIMATE', reviewStatus: 'VERIFIED', conditions: null } as const;
  render(<ProjectionDetails projection={{ ...base, strategy: 'THEORETICAL_LIFESPAN', reference: { ...reference, resetActions: [] }, userReference: { referenceId: 'r', vehicleComponentId: 'c', lifespanKm: 10000, createdAt: '2024-01-01', revision: 0 } }} />);
  expect(screen.getByText(/Vida útil declarada pelo usuário: 10.000 km/)).toBeTruthy();
  expect(screen.getByText(/Referência técnica substituída.*40.000 km.*versão da regra 3/)).toBeTruthy();
  expect(screen.queryByText(/^Intervalo da referência:/)).toBeNull();
});

test('preserves superseded declarations for correction and defaults theoretical baselines to installation', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL', templateVersion: 7 } } as VehicleSummary;
  const baseline = { baselineId: 'old', vehicleComponentId: 'c', purpose: 'SERVICE', date: '2024-01-01', km: 100, precision: 'APPROXIMATE', origin: 'USER_DECLARATION', createdAt: '2024-01-02', revision: 2 };
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'get_vehicle_projections' ? { projections: [{ ...base, strategy: 'THEORETICAL_LIFESPAN' }] } : name === 'correction_records' ? { baselines: [baseline] } : { components: [] }));
  render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} />);
  expect(await screen.findByText(/Versão do modelo fixado: 7/)).toBeTruthy();
  fireEvent.click(screen.getByText('Declarar premissas do usuário'));
  expect(screen.getByText(/vida útil teórica exige uma referência de instalação/)).toBeTruthy();
  expect((screen.getAllByLabelText('Finalidade')[1] as HTMLSelectElement).value).toBe('INSTALLATION');
  fireEvent.change(screen.getByLabelText('Motivo da correção da referência'), { target: { value: 'Correção' } });
  fireEvent.click(screen.getByRole('button', { name: 'Corrigir referência aproximada' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('correct_record', expect.objectContaining({ request: expect.objectContaining({ entityId: 'old', expectedRevision: 2, reason: 'Correção' }) })));
});

test('hides stale projections after refresh failure and ignores superseded failures', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL', templateVersion: 1 } } as VehicleSummary;
  let rejectOld: (reason?: unknown) => void = () => {};
  let count = 0;
  invoke.mockImplementation((name: string) => {
    if (name === 'get_vehicle_projections') {
      count++;
      if (count === 2) return new Promise((_resolve, reject) => { rejectOld = reject; });
      if (count === 4) return Promise.reject(new Error('offline'));
      return Promise.resolve({ projections: [{ ...base, progress: count === 1 ? 20 : 30 }] });
    }
    if (name === 'correction_records') return Promise.resolve({ baselines: [] });
    return Promise.resolve({ components: [] });
  });
  const { rerender } = render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={0} />);
  expect(await screen.findByText('Progresso da referência: 20%')).toBeTruthy();
  rerender(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={1} />);
  expect(screen.queryByText('Progresso da referência: 20%')).toBeNull();
  rerender(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={2} />);
  expect(await screen.findByText('Progresso da referência: 30%')).toBeTruthy();
  rejectOld(new Error('old failure'));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  rerender(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={3} />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Progresso da referência: 30%')).toBeNull();
});

test.each(['external first', 'declaration first'] as const)('refreshes after overlapping declaration and external refresh: %s', async order => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL', templateVersion: 1 } } as VehicleSummary;
  let finishSave: () => void = () => {};
  let finishExternal: (value: unknown) => void = () => {};
  let finishLatest: (value: unknown) => void = () => {};
  let count = 0;
  invoke.mockImplementation((name: string) => {
    if (name === 'declare_baseline') return new Promise<void>(resolve => { finishSave = resolve; });
    if (name === 'get_vehicle_projections') {
      count++;
      if (count === 2) return new Promise(resolve => { finishExternal = resolve; });
      if (count === 3) return new Promise(resolve => { finishLatest = resolve; });
      return Promise.resolve({ projections: [{ ...base, progress: 20 }] });
    }
    return Promise.resolve(name === 'correction_records' ? { baselines: [] } : { components: [] });
  });
  const { rerender } = render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={0} />);
  fireEvent.click(await screen.findByText('Declarar premissas do usuário'));
  fireEvent.change(screen.getByLabelText('Quilometragem aproximada'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar referência aproximada' }));
  rerender(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={1} />);
  await waitFor(() => expect(count).toBe(2));
  if (order === 'external first') {
    await act(async () => { finishExternal({ projections: [{ ...base, progress: 30 }] }); });
    expect(screen.getByText('Progresso da referência: 30%')).toBeTruthy();
  }
  await act(async () => { finishSave(); });
  await waitFor(() => expect(count).toBe(3));
  expect(screen.queryByText('Progresso da referência: 20%')).toBeNull();
  expect(screen.queryByText('Progresso da referência: 30%')).toBeNull();
  await act(async () => { finishLatest({ projections: [{ ...base, progress: 40 }] }); });
  expect(await screen.findByText('Progresso da referência: 40%')).toBeTruthy();
  if (order === 'declaration first') {
    await act(async () => { finishExternal({ projections: [{ ...base, progress: 30 }] }); });
    expect(screen.getByText('Progresso da referência: 40%')).toBeTruthy();
  }
});

test('a save for a previous vehicle cannot invalidate the current vehicle', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL', templateVersion: 1 } } as VehicleSummary;
  const other = { vehicle: { ...vehicle.vehicle, vehicleId: 'other', nickname: 'Outro' } } as VehicleSummary;
  let finishSave: () => void = () => {};
  invoke.mockImplementation((name: string) => {
    if (name === 'declare_baseline') return new Promise<void>(resolve => { finishSave = resolve; });
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [base] });
    return Promise.resolve(name === 'correction_records' ? { baselines: [] } : { components: [] });
  });
  const { rerender } = render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} />);
  fireEvent.click(await screen.findByText('Declarar premissas do usuário'));
  fireEvent.change(screen.getByLabelText('Quilometragem aproximada'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar referência aproximada' }));
  rerender(<Projections vehicle={other} demo={false} onClose={() => {}} />);
  await waitFor(() => expect(invoke.mock.calls.filter(([name]) => name === 'get_vehicle_projections')).toHaveLength(2));
  await act(async () => { finishSave(); });
  expect(invoke.mock.calls.filter(([name]) => name === 'get_vehicle_projections')).toHaveLength(2);
  expect(await screen.findByText('Referências de Outro')).toBeTruthy();
});

test('a failed refresh after a declaration offers a retry without showing stale data', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL', templateVersion: 1 } } as VehicleSummary;
  let count = 0;
  invoke.mockImplementation((name: string) => {
    if (name === 'get_vehicle_projections') {
      count++;
      if (count === 2) return Promise.reject(new Error('offline'));
      return Promise.resolve({ projections: [{ ...base, progress: count === 1 ? 20 : 40 }] });
    }
    return Promise.resolve(name === 'correction_records' ? { baselines: [] } : { components: [] });
  });
  render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} />);
  fireEvent.click(await screen.findByText('Declarar premissas do usuário'));
  fireEvent.change(screen.getByLabelText('Quilometragem aproximada'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar referência aproximada' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Progresso da referência: 20%')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Progresso da referência: 40%')).toBeTruthy();
});

test('keeps other reference drafts when a declaration refreshes the projections', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL' } } as VehicleSummary;
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'get_vehicle_projections' ? { projections: [base] } : name === 'correction_records' ? { baselines: [] } : { components: [] }));
  const onDirtyChange = vi.fn();
  render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} onDirtyChange={onDirtyChange} />);
  fireEvent.click(await screen.findByText('Declarar premissas do usuário'));
  fireEvent.change(screen.getByLabelText('Vida útil estimada em km'), { target: { value: '10000' } });
  fireEvent.change(screen.getByLabelText('Quilometragem aproximada'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar referência aproximada' }));
  await screen.findByText('Premissa salva.');
  await waitFor(() => expect(screen.getByText('Declarar premissas do usuário')).toBeTruthy());
  fireEvent.click(screen.getByText('Declarar premissas do usuário'));
  expect((screen.getByLabelText('Vida útil estimada em km') as HTMLInputElement).value).toBe('10000');
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);
});


test.each([
  ['baseline', false, 'Salvar referência aproximada'], ['lifespan', false, 'Salvar vida útil'], ['baseline correction', false, 'Corrigir referência aproximada'], ['lifespan correction', false, 'Corrigir vida útil'],
  ['baseline', true, 'Salvar referência aproximada'], ['lifespan', true, 'Salvar vida útil'], ['baseline correction', true, 'Corrigir referência aproximada'], ['lifespan correction', true, 'Corrigir vida útil'],
] as const)('preserves a newer %s draft after a sibling refresh when the pending write rejects: %s', async (kind, reject, buttonLabel) => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL' } } as VehicleSummary;
  const baseline = { baselineId: 'baseline-a', vehicleComponentId: 'a', purpose: 'SERVICE', date: null, km: 100, precision: 'APPROXIMATE', origin: 'USER_DECLARATION', createdAt: '2024-01-01', revision: 0 };
  const reference = { referenceId: 'reference-a', vehicleComponentId: 'a', lifespanKm: 100, createdAt: '2024-01-01', revision: 0 };
  const isBaseline = kind.startsWith('baseline');
  const correction = kind.endsWith('correction');
  let settle: (error?: Error) => void = () => {};
  invoke.mockImplementation((name: string, args: { request?: { vehicleComponentId?: string; entityId?: string } }) => {
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [{ ...base, vehicleComponentId: 'a', userReference: !isBaseline && correction ? reference : null }, { ...base, vehicleComponentId: 'b' }] });
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'a' }, definition: { displayName: 'A' } }, { component: { vehicleComponentId: 'b' }, definition: { displayName: 'B' } }] });
    if (name === 'correction_records') return Promise.resolve({ baselines: isBaseline && correction ? [baseline] : [] });
    if ((args?.request?.vehicleComponentId === 'a' || args?.request?.entityId === 'baseline-a' || args?.request?.entityId === 'reference-a') && ['declare_baseline', 'set_user_reference', 'correct_record'].includes(name)) return new Promise<void>((resolve, fail) => { settle = error => error ? fail(error) : resolve(); });
    return Promise.resolve({});
  });
  const dirty = vi.fn();
  const { rerender } = render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} onDirtyChange={dirty} />);
  const article = (name: string) => screen.getByRole('heading', { name }).closest('article')!;
  await screen.findByRole('heading', { name: 'A' });
  fireEvent.click(within(article('A')).getByText('Declarar premissas do usuário'));
  const getForm = () => {
    const section = within(article('A'));
    const button = section.getByRole('button', { name: buttonLabel });
    return within(button.closest('form')!);
  };
  const valueLabel = isBaseline ? 'Quilometragem aproximada' : 'Vida útil estimada em km';
  fireEvent.change(getForm().getByLabelText(valueLabel), { target: { value: '5555' } });
  if (correction) fireEvent.change(getForm().getByLabelText(/Motivo da correção/), { target: { value: 'primeiro motivo' } });
  fireEvent.submit(getForm().getByRole('button').closest('form')!);
  fireEvent.click(within(article('B')).getByText('Declarar premissas do usuário'));
  fireEvent.change(within(article('B')).getByLabelText('Quilometragem aproximada'), { target: { value: '5511' } });
  fireEvent.click(within(article('B')).getByRole('button', { name: 'Salvar referência aproximada' }));
  await screen.findByText('Premissa salva.');
  await waitFor(() => expect(screen.getByRole('heading', { name: 'A' })).toBeTruthy());
  fireEvent.click(within(article('A')).getByText('Declarar premissas do usuário'));
  fireEvent.change(getForm().getByLabelText(valueLabel), { target: { value: '9393' } });
  if (correction) fireEvent.change(getForm().getByLabelText(/Motivo da correção/), { target: { value: 'novo motivo' } });
  await act(async () => { settle(reject ? new Error('offline') : undefined); });
  rerender(<Projections vehicle={vehicle} demo={false} onClose={() => {}} onDirtyChange={dirty} refreshVersion={1} />);
  await waitFor(() => expect(screen.getByRole('heading', { name: 'A' })).toBeTruthy());
  fireEvent.click(within(article('A')).getByText('Declarar premissas do usuário'));
  expect((getForm().getByLabelText(valueLabel) as HTMLInputElement).value).toBe('9393');
  if (correction) expect((getForm().getByLabelText(/Motivo da correção/) as HTMLInputElement).value).toBe('novo motivo');
  expect(dirty).toHaveBeenLastCalledWith(true);
});
