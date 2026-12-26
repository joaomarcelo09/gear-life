import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { VehicleViewport } from '../src/VehicleViewport';
import type { VehicleSummary, Contracts } from '../src/commands';

vi.mock('@react-three/fiber', () => ({ Canvas: () => { throw new Error('WebGL unavailable'); }, useFrame: vi.fn(), useThree: vi.fn() }));
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('WebGL failure retains selection through the component list', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const vehicle = { vehicle: { templateId: 'synthetic-fictional-template', templateVersion: 4 }, template: { templateId: 'synthetic-fictional-template', version: 4, assetId: null } } as VehicleSummary;
  const components = [{ component: { vehicleComponentId: 'v-unmapped' }, definition: { componentDefinitionId: 'synthetic-unmapped', displayName: 'Item', position: 'Interior' } }] as Contracts['list_components'][1]['components'];
  const select = vi.fn();
  render(<VehicleViewport vehicle={vehicle} components={components} selected="" onSelect={select} />);
  expect(screen.getByText('Visualização do modelo indisponível.')).toBeTruthy();
  fireEvent.click(screen.getByText('Componentes sem representação (1)'));
  fireEvent.click(screen.getByRole('button', { name: 'Selecionar sem representação: Item · Interior' }));
  expect(select).toHaveBeenCalledWith('v-unmapped');
});

test('WebGL failure leaves component details and maintenance entry available', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { ComponentWorkspace } = await import('../src/ComponentWorkspace');
  const { commands } = await import('../src/commands');
  const vehicle = { vehicle: { vehicleId: 'v1', nickname: 'Demo', templateId: 'synthetic-fictional-template', templateVersion: 4, usageProfile: 'NORMAL' }, template: { templateId: 'synthetic-fictional-template', version: 4, assetId: null }, componentCounts: { total: 1, tracked: 0, due: 0, unknown: 1 } } as VehicleSummary;
  const components = [{ component: { vehicleComponentId: 'wheel', vehicleId: 'v1', componentDefinitionId: 'synthetic-wheel-fl', templateVersion: 4 }, definition: { componentDefinitionId: 'synthetic-wheel-fl', templateId: 'synthetic-fictional-template', templateVersion: 4, parentId: null, system: 'Rodas', displayName: 'Roda', position: 'Dianteira esquerda', meshIds: [], applicability: 'Fictício' } }];
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  expect(await screen.findByText('Visualização do modelo indisponível.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Roda · Dianteira esquerda' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  expect((screen.getByLabelText('Componente da ação') as HTMLSelectElement).value).toBe('wheel');
});
