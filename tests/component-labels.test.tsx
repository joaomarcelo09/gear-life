import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { componentLabel, CorrectionEditor, CorrectionHistory } from '../src/CorrectionDetails';
import { Projections } from '../src/Projections';
import type { Contracts, VehicleSummary } from '../src/commands';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
afterEach(() => { cleanup(); invoke.mockReset(); });

const positions = ['Dianteira esquerda', 'Dianteira direita', 'Traseira esquerda', 'Traseira direita'];
const components = positions.map((position, index) => ({ component: { vehicleComponentId: `wheel-${index}` }, definition: { displayName: 'Roda', position } })) as Contracts['list_components'][1]['components'];

test('keeps positions distinct without repeating a position already in the name', () => {
  ['FL', 'FR', 'RL', 'RR'].forEach((code, index) => {
    const position = positions[index];
    expect(componentLabel({ displayName: `Roda (aro) ${position.toLowerCase()}`, position: code })).toBe(`Roda (aro) ${position.toLowerCase()}`);
    expect(componentLabel({ displayName: `Pneu ${index}`, position: code })).toBe(`Pneu ${index} · ${position}`);
    expect(componentLabel({ displayName: 'Roda', position })).toBe(`Roda · ${position}`);
  });
  expect(componentLabel({ displayName: 'Roda dianteira esquerda', position: 'FR' })).toBe('Roda dianteira esquerda · Dianteira direita');
  expect(componentLabel({ displayName: 'Filtro', position: null })).toBe('Filtro');
  expect(componentLabel(undefined)).toBe('Componente indisponível');
});

test('uses the same rim labels in correction choices and history', () => {
  const rims = components.map((item, index) => ({ ...item, definition: { ...item.definition, displayName: `Roda (aro) ${positions[index].toLowerCase()}`, position: ['FL', 'FR', 'RL', 'RR'][index] } }));
  const audits = rims.map((item, index) => ({ auditId: `rim-audit-${index}`, entityType: 'MAINTENANCE_ACTION', priorRevision: 0, newRevision: 1, priorValues: { vehicleComponentId: item.component.vehicleComponentId }, newValues: {}, reason: 'ajuste', correctedAt: '2024-01-01' })) as Contracts['correction_records'][1]['audits'];
  render(<><CorrectionEditor editing={{ entityType: 'MAINTENANCE_ACTION', entityId: 'a', expectedRevision: 0, values: { vehicleComponentId: 'wheel-0' } }} setEditing={() => {}} components={rims} reason="" setReason={() => {}} busy={false} onSubmit={() => {}} /><CorrectionHistory audits={audits} components={rims} /></>);
  positions.forEach((position, index) => {
    const label = `Roda (aro) ${position.toLowerCase()}`;
    expect(within(screen.getByLabelText('Componente')).getByRole('option', { name: label }).getAttribute('value')).toBe(`wheel-${index}`);
    expect(screen.getByText(`Componente: ${label}`)).toBeTruthy();
  });
});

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

test('references use current tire assignments and hide positions after a failed refresh', async () => {
  const vehicle = { vehicle: { vehicleId: 'v', nickname: 'Carro', usageProfile: 'NORMAL', templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 2 } } as VehicleSummary;
  const tires = ['a', 'b'].map((name, index) => ({ component: { vehicleComponentId: `tire-${name}` }, definition: { componentDefinitionId: `synthetic-uno-tire-${name}`, displayName: `Pneu ${name.toUpperCase()}`, position: ['FL', 'FR'][index] } }));
  let fail = false;
  invoke.mockImplementation((name: string) => {
    if (name === 'tire_assignments') return fail ? Promise.reject(new Error('offline')) : Promise.resolve({ vehicleId: 'v', revision: 1, assignments: [{ position: 'FR', vehicleComponentId: 'tire-a' }, { position: 'FL', vehicleComponentId: 'tire-b' }] });
    if (name === 'list_components') return Promise.resolve({ components: tires });
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: tires.map(item => ({ vehicleComponentId: item.component.vehicleComponentId, trackingState: 'UNKNOWN', scheduleState: 'UNKNOWN', strategy: 'UNKNOWN', evidenceClass: 'UNKNOWN', progress: null })) });
    return Promise.resolve({ baselines: [] });
  });
  const view = render(<Projections vehicle={vehicle} demo={false} onClose={() => {}} />);
  expect(await screen.findByRole('heading', { name: 'Pneu A · Dianteira direita' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Pneu B · Dianteira esquerda' })).toBeTruthy();
  fail = true;
  view.rerender(<Projections vehicle={vehicle} demo={false} onClose={() => {}} refreshVersion={1} />);
  expect((await screen.findByRole('alert')).textContent).toContain('Posições dos pneus indisponíveis');
  expect(screen.getByRole('heading', { name: 'Pneu A' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: /Pneu A ·/ })).toBeNull();
});

test.each(['BASELINE_DECLARATION', 'USER_REFERENCE'] as const)('resolves %s audit entities to wheel positions and handles missing records', entityType => {
  const audits = [...positions.map((_, index) => ({ auditId: `audit-${index}`, entityType, entityId: `entity-${index}`, priorRevision: 0, newRevision: 1, priorValues: { km: 100 }, newValues: { km: 200 }, reason: 'ajuste', correctedAt: '2024-01-01' })), { auditId: 'missing', entityType, entityId: 'missing', priorRevision: 0, newRevision: 1, priorValues: {}, newValues: {}, reason: 'ajuste', correctedAt: '2024-01-01' }];
  const baselines = positions.map((_, index) => ({ baselineId: `entity-${index}`, vehicleComponentId: `wheel-${index}` })) as Contracts['correction_records'][1]['baselines'];
  const userReferences = positions.map((_, index) => ({ referenceId: `entity-${index}`, vehicleComponentId: `wheel-${index}` })) as Contracts['correction_records'][1]['userReferences'];
  render(<CorrectionHistory audits={audits} components={components} baselines={baselines} userReferences={userReferences} />);
  positions.forEach(position => expect(screen.getByText(`Componente: Roda · ${position}`)).toBeTruthy());
  expect(screen.getByText('Componente: Componente indisponível')).toBeTruthy();
});
