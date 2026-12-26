import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ComponentWorkspace } from '../src/ComponentWorkspace';
import { commands, type VehicleSummary } from '../src/commands';

vi.mock('../src/VehicleViewport', () => ({ VehicleViewport: ({ selected, onSelect }: { selected: string; onSelect: (id: string) => void }) => <div><output data-testid="viewport-selection">{selected}</output><button onClick={() => onSelect('wheel')}>Selecionar na visualização</button></div> }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('viewport and tree share the selected vehicle component and details', async () => {
  const vehicle = { vehicle: { vehicleId: 'v1', nickname: 'Demo', templateVersion: 4, usageProfile: 'NORMAL' }, componentCounts: { total: 1, tracked: 0, due: 0, unknown: 1 } } as VehicleSummary;
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components: [{ component: { vehicleComponentId: 'wheel', vehicleId: 'v1', componentDefinitionId: 'synthetic-wheel-fl', templateVersion: 4 }, definition: { componentDefinitionId: 'synthetic-wheel-fl', templateId: 'synthetic-fictional-template', templateVersion: 4, parentId: null, system: 'Rodas', displayName: 'Roda', position: 'Dianteira esquerda', meshIds: [], applicability: 'Fictício' } }] });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Selecionar na visualização' }));
  expect(screen.getByRole('button', { name: 'Roda · Dianteira esquerda' }).getAttribute('aria-pressed')).toBe('true');
  expect(within(screen.getByRole('region', { name: 'Detalhes do componente' })).getByText('Roda')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Roda · Dianteira esquerda' }));
  expect(screen.getByTestId('viewport-selection').textContent).toBe('wheel');
});
