import { expect, test } from 'vitest';
import { bindTires, positionAtService, sceneTires } from '../src/tireBinding';
import { mappingsForVehicle, resolveModel } from '../src/modelRegistry';
import type { Contracts, TireAssignmentState, TireRotation, VehicleSummary } from '../src/commands';

const components = ['a', 'b', 'c', 'd'].map((name, i) => ({ component: { vehicleComponentId: `v-${name}`, vehicleId: 'v', componentDefinitionId: `synthetic-uno-tire-${name}`, templateVersion: 2 }, definition: { componentDefinitionId: `synthetic-uno-tire-${name}`, templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 2, parentId: null, system: 'Pneus', displayName: `Pneu ${name.toUpperCase()}`, position: ['FL', 'FR', 'RL', 'RR'][i], meshIds: [], applicability: '' } })) as Contracts['list_components'][1]['components'];
const before = ['FL', 'FR', 'RL', 'RR'].map((position, i) => ({ position, vehicleComponentId: `v-${['a', 'b', 'c', 'd'][i]}` })) as TireAssignmentState['assignments'];
const after = before.map((item, i) => ({ ...item, vehicleComponentId: before[[1, 0, 2, 3][i]].vehicleComponentId }));
const state = { vehicleId: 'v', revision: 1, assignments: after };
const rotation = { rotationId: 'r', vehicleId: 'v', rotationDate: '2024-02-01', km: 200, notes: null, revision: 0, assignmentRevision: 1, before, after } as TireRotation;

test('binds current list positions and scene slots without changing the manifest or another vehicle', () => {
  const vehicle = { vehicle: { templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 2 }, template: { templateId: 'synthetic-uno-mille-fire-2003', version: 2, assetId: 'illustrative-uno-mille-fire-2003-v2' } } as VehicleSummary;
  const manifest = resolveModel(vehicle)!.model!.manifest.mappings;
  const bound = bindTires(components, state);
  expect(bound[0].definition.position).toBe('FR');
  expect(components[0].definition.position).toBe('FL');
  const swapped = mappingsForVehicle(manifest, sceneTires(bound, state));
  const original = mappingsForVehicle(manifest, sceneTires(components, { ...state, assignments: before }));
  expect(swapped.find(item => item.node === 'uno_tire_fl')?.componentIds).toEqual(['synthetic-uno-tire-b']);
  expect(swapped.find(item => item.componentIds.includes('synthetic-uno-tire-a'))?.node).toBe('uno_tire_fr');
  expect(original.find(item => item.node === 'uno_tire_fl')?.componentIds).toEqual(['synthetic-uno-tire-a']);
  expect(manifest.find(item => item.node === 'uno_tire_fl')?.componentIds).toEqual(['synthetic-uno-tire-a']);
});

test('uses the service chronology and reports an ambiguous same-date and mileage position', () => {
  expect(positionAtService('v-a', '2024-01-01', 100, state, [rotation])).toBe('FL');
  expect(positionAtService('v-a', '2024-03-01', 300, state, [rotation])).toBe('FR');
  expect(positionAtService('v-a', '2024-02-01', 200, state, [rotation])).toBeNull();
  expect(positionAtService('v-c', '2024-02-01', 200, state, [rotation])).toBe('RL');
  expect(positionAtService('v-d', '2024-02-01', 200, state, [rotation])).toBe('RR');
  expect(positionAtService('rim', '2024-01-01', 100, state, [rotation])).toBeUndefined();
});

test('keeps a legacy tied service indeterminate after later rotations and reload', () => {
  const next = { ...rotation, rotationId: 'r2', rotationDate: '2024-04-01', km: 400, assignmentRevision: 2, before: after, after: before };
  const reloadedState = { ...state, revision: 2, assignments: before };
  const reloadedRotations = JSON.parse(JSON.stringify([rotation, next])) as TireRotation[];
  expect(positionAtService('v-a', '2024-02-01', 200, reloadedState, reloadedRotations)).toBeNull();
  expect(positionAtService('v-a', '2024-03-01', 300, reloadedState, reloadedRotations)).toBe('FR');
});
