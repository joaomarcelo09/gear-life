import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { CorrectionEditor, CorrectionHistory } from '../src/CorrectionDetails';
import { Projections } from '../src/Projections';
import type { Contracts, VehicleSummary } from '../src/commands';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
afterEach(() => { cleanup(); invoke.mockReset(); });

const positions = ['Dianteira esquerda', 'Dianteira direita', 'Traseira esquerda', 'Traseira direita'];
const components = positions.map((position, index) => ({ component: { vehicleComponentId: `wheel-${index}` }, definition: { displayName: 'Roda', position } })) as Contracts['list_components'][1]['components'];

test('identifies wheel positions in correction choices and audit values without changing IDs', () => {
  const audits = positions.map((_, index) => ({ auditId: `audit-${index}`, entityType: 'MAINTENANCE_ACTION', priorRevision: 0, newRevision: 1, priorValues: { vehicleComponentId: `wheel-${index}` }, newValues: {}, reason: 'ajuste', correctedAt: '2024-01-01' })) as Contracts['correction_records'][1]['audits'];
  render(<><CorrectionEditor editing={{ entityType: 'MAINTENANCE_ACTION', entityId: 'a', expectedRevision: 0, values: { vehicleComponentId: 'wheel-0' } }} setEditing={() => {}} components={components} reason="" setReason={() => {}} busy={false} onSubmit={() => {}} /><CorrectionHistory audits={audits} components={components} /></>);
  const select = screen.getByLabelText('Componente') as HTMLSelectElement;
  positions.forEach((position, index) => {
    expect(within(select).getByRole('option', { name: `Roda · ${position}` }).getAttribute('value')).toBe(`wheel-${index}`);
    expect(screen.getByText(`Componente: Roda · ${position}`)).toBeTruthy();
  });
});

test('identifies wheel positions in references', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL' } } as VehicleSummary;
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'list_components' ? { components } : name === 'get_vehicle_projections' ? { projections: positions.map((_, index) => ({ vehicleComponentId: `wheel-${index}`, trackingState: 'UNKNOWN', scheduleState: 'UNKNOWN', strategy: 'UNKNOWN', evidenceClass: 'UNKNOWN', progress: null })) } : { baselines: [] }));
  render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} />);
  for (const position of positions) expect(await screen.findByRole('heading', { name: `Roda · ${position}` })).toBeTruthy();
});

test.each(['BASELINE_DECLARATION', 'USER_REFERENCE'] as const)('resolves %s audit entities to wheel positions and handles missing records', entityType => {
  const audits = [...positions.map((_, index) => ({ auditId: `audit-${index}`, entityType, entityId: `entity-${index}`, priorRevision: 0, newRevision: 1, priorValues: { km: 100 }, newValues: { km: 200 }, reason: 'ajuste', correctedAt: '2024-01-01' })), { auditId: 'missing', entityType, entityId: 'missing', priorRevision: 0, newRevision: 1, priorValues: {}, newValues: {}, reason: 'ajuste', correctedAt: '2024-01-01' }];
  const baselines = positions.map((_, index) => ({ baselineId: `entity-${index}`, vehicleComponentId: `wheel-${index}` })) as Contracts['correction_records'][1]['baselines'];
  const userReferences = positions.map((_, index) => ({ referenceId: `entity-${index}`, vehicleComponentId: `wheel-${index}` })) as Contracts['correction_records'][1]['userReferences'];
  render(<CorrectionHistory audits={audits} components={components} baselines={baselines} userReferences={userReferences} />);
  positions.forEach(position => expect(screen.getByText(`Componente: Roda · ${position}`)).toBeTruthy());
  expect(screen.getByText('Componente: Componente indisponível')).toBeTruthy();
});
