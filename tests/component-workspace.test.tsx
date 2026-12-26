import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ComponentWorkspace } from '../src/ComponentWorkspace';
import { commands, type VehicleSummary } from '../src/commands';

const template = { templateId: 'fictional', version: 1, make: 'Fictício', model: 'Hatch', modelYear: 2000, engine: 'Motor', body: 'Hatch', market: 'Brasil', variant: 'Padrão', assetId: null, reviewStatus: 'DRAFT' as const };
const vehicle: VehicleSummary = { vehicle: { vehicleId: 'v1', nickname: 'Carro', templateId: 'fictional', templateVersion: 1, usageProfile: 'NORMAL', createdAt: '', revision: 0 }, template, latestKm: 100, readingDate: '2024-01-01', componentCounts: { total: 2, tracked: 0, due: 0, unknown: 2 } };
const components = ['Esquerda', 'Direita'].map((position, index) => ({ component: { vehicleComponentId: `c${index}`, vehicleId: 'v1', componentDefinitionId: `d${index}`, templateVersion: 1 }, definition: { componentDefinitionId: `d${index}`, templateId: 'fictional', templateVersion: 1, parentId: null, system: 'Rodas', displayName: 'Roda', position, meshIds: [], applicability: 'fictional' } }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('search, keyboard selection, refresh and model-free maintenance follow the selected component', async () => {
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  const save = vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Awaited<ReturnType<typeof commands.recordMaintenance>>);
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  expect(await screen.findByText('Visualização do modelo indisponível.')).toBeTruthy();
  const left = screen.getByRole('button', { name: 'Roda · Esquerda' });
  fireEvent.click(left);
  fireEvent.keyDown(left, { key: 'ArrowDown' });
  const right = screen.getByRole('button', { name: 'Roda · Direita' });
  expect(document.activeElement).toBe(right);
  expect(right.getAttribute('aria-pressed')).toBe('true');
  fireEvent.change(screen.getByLabelText('Buscar componentes'), { target: { value: 'nada' } });
  expect(screen.getByText('Nenhum componente encontrado.')).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'Detalhes do componente' })).getByText('Rodas · Direita')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Buscar componentes'), { target: { value: 'direita' } });
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar componentes' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Roda · Direita' }).getAttribute('aria-pressed')).toBe('true'));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  expect(document.activeElement).toBe(screen.getByLabelText('Data do serviço'));
  expect(screen.getByRole('button', { name: 'Registrar ação' }).nextElementSibling?.contains(screen.getByLabelText('Data do serviço'))).toBe(true);
  expect((screen.getByLabelText('Componente da ação') as HTMLSelectElement).value).toBe('c1');
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-02-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ vehicleId: 'v1', actions: [expect.objectContaining({ vehicleComponentId: 'c1' })] })));
  expect(await screen.findByText('Manutenção salva.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  expect(document.activeElement).toBe(screen.getByLabelText('Data do serviço'));
  expect((screen.getByLabelText('Componente da ação') as HTMLSelectElement).value).toBe('c1');
});

test('shows loading while a post-save projection request is pending and restores details on success', async () => {
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components });
  const projections = { projections: [], counts: vehicle.componentCounts };
  let finish!: (value: typeof projections) => void;
  const pending = new Promise<typeof projections>(resolve => { finish = resolve; });
  const load = vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue(projections);
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Awaited<ReturnType<typeof commands.recordMaintenance>>);
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Roda · Esquerda' }));
  load.mockReturnValueOnce(pending);
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-02-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect(await screen.findByText('Atualizando dados...')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tentar novamente' })).toBeNull();
  expect(screen.queryByText('Nenhuma manutenção registrada.')).toBeNull();
  await act(async () => { finish(projections); await pending; });
  expect(await screen.findByText('Nenhuma manutenção registrada.')).toBeTruthy();
  expect(screen.queryByText('Atualizando dados...')).toBeNull();
});

test('hides old history after a failed post-save reload and recovers on retry', async () => {
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  const history = vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Awaited<ReturnType<typeof commands.recordMaintenance>>);
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Roda · Esquerda' }));
  expect(screen.getByText('Nenhuma manutenção registrada.')).toBeTruthy();
  let fail!: (reason: Error) => void;
  const pending = new Promise<Awaited<ReturnType<typeof commands.listMaintenanceHistory>>>((_, reject) => { fail = reject; });
  history.mockReturnValueOnce(pending);
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-02-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect(await screen.findByText('Atualizando dados...')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => { fail(new Error('offline')); await pending.catch(() => {}); });
  expect(await screen.findByText(/Manutenção salva, mas não foi possível atualizar/)).toBeTruthy();
  expect(screen.queryByText('Nenhuma manutenção registrada.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Nenhuma manutenção registrada.')).toBeTruthy();
});

test('ignores a late response after switching vehicles', async () => {
  let resolveFirst!: (value: { components: typeof components }) => void;
  vi.spyOn(commands, 'listComponents').mockImplementation(({ vehicleId }) => vehicleId === 'v1' ? new Promise(resolve => { resolveFirst = resolve; }) : Promise.resolve({ components: [] }));
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  const view = render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  const second = { ...vehicle, vehicle: { ...vehicle.vehicle, vehicleId: 'v2', nickname: 'Outro' } };
  view.rerender(<ComponentWorkspace vehicle={second} onClose={() => {}} onSaved={async () => {}} />);
  expect(await screen.findByText('Nenhum componente disponível para este veículo.')).toBeTruthy();
  resolveFirst({ components });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Roda · Esquerda' })).toBeNull());
  expect(screen.getByRole('heading', { name: 'Componentes de Outro' })).toBeTruthy();
});

test('distinguishes components with the same name and position in navigation and the action form', async () => {
  const duplicates = [components[0], { ...components[0], component: { ...components[0].component, vehicleComponentId: 'c2' } }];
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components: duplicates });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Roda · Esquerda · c2' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  const select = screen.getByLabelText('Componente da ação') as HTMLSelectElement;
  expect(select.value).toBe('c2');
  expect(within(select).getByRole('option', { name: 'Roda · Esquerda · Rodas · c2' })).toBeTruthy();
});

test('manual refresh disables submission until it finishes', async () => {
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components });
  const projections = { projections: [], counts: vehicle.componentCounts };
  let finish!: (value: typeof projections) => void;
  const pending = new Promise<typeof projections>(resolve => { finish = resolve; });
  const load = vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue(projections);
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  const save = vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Awaited<ReturnType<typeof commands.recordMaintenance>>);
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Roda · Esquerda' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-02-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  load.mockReturnValueOnce(pending);
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar componentes' }));
  expect(screen.getByRole('button', { name: 'Salvar manutenção' }).matches(':disabled')).toBe(true);
  expect(save).not.toHaveBeenCalled();
  await act(async () => { finish(projections); await pending; });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Salvar manutenção' }).matches(':disabled')).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
});

test.each(['reading', 'correction'])('external %s completion reloads an open workspace', async () => {
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components });
  const projections = { projections: [], counts: vehicle.componentCounts };
  let finish!: (value: typeof projections) => void;
  const pending = new Promise<typeof projections>(resolve => { finish = resolve; });
  const load = vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue(projections);
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  const view = render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} updateVersion={0} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Roda · Esquerda' }));
  load.mockReturnValueOnce(pending);
  view.rerender(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} updateVersion={1} />);
  expect(await screen.findByText('Atualizando dados...')).toBeTruthy();
  expect(screen.queryByText('Nenhuma manutenção registrada.')).toBeNull();
  await act(async () => { finish(projections); await pending; });
  expect(await screen.findByText('Nenhuma manutenção registrada.')).toBeTruthy();
});

test('details route focuses the selected component and switching protects a draft', async () => {
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Roda · Esquerda' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ir para detalhes de Roda' }));
  expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Detalhes do componente' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Observações'), { target: { value: 'rascunho' } });
  fireEvent.click(screen.getByRole('button', { name: 'Roda · Direita' }));
  expect(confirm).toHaveBeenCalled();
  expect((screen.getByLabelText('Observações') as HTMLTextAreaElement).value).toBe('rascunho');
  expect(screen.getByRole('button', { name: 'Roda · Esquerda' }).getAttribute('aria-pressed')).toBe('true');
});

test('shows Uno tire positions and records a steering inspection without a model', async () => {
  const uno = { ...vehicle, vehicle: { ...vehicle.vehicle, templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 2 }, template: { ...vehicle.template, templateId: 'synthetic-uno-mille-fire-2003', version: 2, assetId: 'unavailable-test-asset' } };
  const entries = [
    ...['FL', 'FR', 'RL', 'RR'].map((position, index) => ({ component: { ...components[0].component, vehicleComponentId: `rim-${index}`, componentDefinitionId: `rim-${index}` }, definition: { ...components[0].definition, displayName: `Roda (aro) ${['dianteira esquerda', 'dianteira direita', 'traseira esquerda', 'traseira direita'][index]}`, position } })),
    ...['FL', 'FR', 'RL', 'RR'].map((position, index) => ({ component: { ...components[0].component, vehicleComponentId: `tire-${index}`, componentDefinitionId: `tire-${index}` }, definition: { ...components[0].definition, displayName: `Pneu ${'ABCD'[index]}`, position } })),
    { component: { ...components[0].component, vehicleComponentId: 'steering', componentDefinitionId: 'steering' }, definition: { ...components[0].definition, displayName: 'Caixa de direção', system: 'Direção', position: '' } },
  ];
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components: entries });
  vi.spyOn(commands, 'tireAssignments').mockResolvedValue({ vehicleId: 'v1', revision: 0, assignments: ['FL', 'FR', 'RL', 'RR'].map((position, index) => ({ position: position as 'FL' | 'FR' | 'RL' | 'RR', vehicleComponentId: `tire-${index}` })) });
  vi.spyOn(commands, 'tireRotations').mockResolvedValue([]);
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  const save = vi.spyOn(commands, 'recordMaintenance').mockResolvedValue({} as Awaited<ReturnType<typeof commands.recordMaintenance>>);
  render(<ComponentWorkspace vehicle={uno} onClose={() => {}} onSaved={async () => {}} />);
  expect(await screen.findByText('Visualização do modelo indisponível.')).toBeTruthy();
  for (const [index, position] of ['Dianteira esquerda', 'Dianteira direita', 'Traseira esquerda', 'Traseira direita'].entries()) {
    expect(screen.getByRole('button', { name: `Pneu ${'ABCD'[index]} · ${position}` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Roda (aro) ${position.toLowerCase()}` })).toBeTruthy();
  }
  fireEvent.change(screen.getByLabelText('Buscar componentes'), { target: { value: 'FL' } });
  fireEvent.click(screen.getByRole('button', { name: 'Roda (aro) dianteira esquerda' }));
  expect(within(screen.getByRole('region', { name: 'Detalhes do componente' })).getByText('Rodas · Dianteira esquerda')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  expect(within(screen.getByLabelText('Componente da ação')).getByRole('option', { name: 'Roda (aro) dianteira esquerda · Rodas' }).getAttribute('value')).toBe('rim-0');
  fireEvent.change(screen.getByLabelText('Buscar componentes'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Caixa de direção · Sem posição' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-02-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Tipo da ação'), { target: { value: 'INSPECTION' } });
  fireEvent.change(screen.getByLabelText('Constatações da ação'), { target: { value: 'Folga observada' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ actions: [expect.objectContaining({ vehicleComponentId: 'steering', type: 'INSPECTION', findings: 'Folga observada' })] })));
});

test('shows the current tire position after refresh and keeps the selected tire', async () => {
  const uno = { ...vehicle, vehicle: { ...vehicle.vehicle, templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 2 }, template: { ...vehicle.template, templateId: 'synthetic-uno-mille-fire-2003', version: 2 } };
  const tires = ['a', 'b', 'c', 'd'].map((name, index) => ({ component: { vehicleComponentId: `t${index}`, vehicleId: 'v1', componentDefinitionId: `synthetic-uno-tire-${name}`, templateVersion: 2 }, definition: { componentDefinitionId: `synthetic-uno-tire-${name}`, templateId: uno.vehicle.templateId, templateVersion: 2, parentId: null, system: 'Pneus', displayName: `Pneu ${name.toUpperCase()}`, position: ['FL', 'FR', 'RL', 'RR'][index], meshIds: [], applicability: '' } }));
  const assignments = ['FL', 'FR', 'RL', 'RR'].map((position, index) => ({ position: position as 'FL' | 'FR' | 'RL' | 'RR', vehicleComponentId: `t${index}` }));
  const load = vi.spyOn(commands, 'tireAssignments').mockResolvedValue({ vehicleId: 'v1', revision: 0, assignments });
  vi.spyOn(commands, 'tireRotations').mockResolvedValue([]);
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components: tires });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  render(<ComponentWorkspace vehicle={uno} onClose={() => {}} onSaved={async () => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Pneu A · Dianteira esquerda' }));
  load.mockResolvedValue({ vehicleId: 'v1', revision: 1, assignments: assignments.map((item, index) => ({ ...item, vehicleComponentId: `t${[1, 0, 2, 3][index]}` })) });
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar componentes' }));
  expect((await screen.findByRole('button', { name: 'Pneu A · Dianteira direita' })).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Pneu B · Dianteira esquerda' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  expect((screen.getByLabelText('Componente da ação') as HTMLSelectElement).value).toBe('t0');
});

test('keeps unrelated components and history usable when tire assignments fail', async () => {
  const uno = { ...vehicle, vehicle: { ...vehicle.vehicle, templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 2 } };
  const entries = [{ ...components[0], definition: { ...components[0].definition, displayName: 'Caixa de direção', system: 'Direção', position: '' } }, { ...components[1], definition: { ...components[1].definition, displayName: 'Fluido', system: 'Fluidos', position: '' } }];
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components: entries });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'tireAssignments').mockRejectedValue(new Error('offline'));
  vi.spyOn(commands, 'tireRotations').mockResolvedValue([]);
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [{ event: { eventId: 'e', vehicleId: 'v1', serviceDate: '2024-01-01', km: 1, costCents: null, notes: null, evidenceReference: null, createdAt: '', revision: 0 }, actions: [{ actionId: 'a', eventId: 'e', vehicleComponentId: 'c0', type: 'INSPECTION', findings: 'Folga observada', baselinePrecision: 'UNKNOWN', ruleId: null, ruleVersion: null }] }], totals: { eventCount: 1, costCents: 0, eventsWithCost: 0 } });
  render(<ComponentWorkspace vehicle={uno} onClose={() => {}} onSaved={async () => {}} />);
  expect(await screen.findByText(/Não foi possível carregar as posições/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Caixa de direção · Sem posição' }));
  expect(screen.getByText(/Folga observada/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  expect(screen.getByLabelText('Data do serviço')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Fluido · Sem posição' }));
  expect(screen.getByRole('button', { name: 'Registrar ação' })).toBeTruthy();
});
