import { expect, test, vi } from 'vitest';
import { commands, type IpcError } from '../src/commands';
import errors from '../src-tauri/src/commands/fixtures/errors.json';
import fixture from '../src-tauri/src/domain/tests/fixtures/record_maintenance.json';

const invoke = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

test('all wrappers use their exact command name and request envelope', async () => {
  await commands.listVehicleTemplates({});
  await commands.createVehicle({ templateId: 't', templateVersion: 1, nickname: 'n', currentKm: 0, readingDate: '2024-01-01' });
  await commands.getVehicle({ vehicleId: 'v' });
  await commands.listComponents({ vehicleId: 'v' });
  await commands.getComponentProjection({ vehicleComponentId: 'c' });
  await commands.getVehicleProjections({ vehicleId: 'v' });
  await commands.recordOdometer({ vehicleId: 'v', readingDate: '2024-01-01', kilometres: 0 });
  await commands.recordMaintenance({ ...fixture, actions: [{ ...fixture.actions[0], type: 'INSPECTION' }] });
  await commands.listMaintenanceHistory({ vehicleId: 'v' });
  await commands.correctRecord({ entityType: 'VEHICLE', entityId: 'v', expectedRevision: 0, replacementValues: { nickname: 'n', usageProfile: null }, reason: 'fix' });
  await commands.exportBackup({ destination: 'backup' });
  expect(invoke.mock.calls.map(([name]) => name)).toEqual(['list_vehicle_templates', 'create_vehicle', 'get_vehicle', 'list_components', 'get_component_projection', 'get_vehicle_projections', 'record_odometer', 'record_maintenance', 'list_maintenance_history', 'correct_record', 'export_backup']);
  expect(invoke.mock.calls[7][1]).toEqual({ request: fixture });
});


test('shared error contracts pass through the command client', async () => {
  const fixtures: IpcError[] = [errors.required, errors.invalid, errors.storage, errors.notImplemented];
  expect(fixtures.map(({ code, field }) => [code, field])).toEqual([
    ['REQUIRED', 'vehicleId'], ['INVALID_VALUE', null], ['STORAGE_ERROR', null], ['NOT_IMPLEMENTED', null],
  ]);
  for (const error of fixtures) {
    invoke.mockRejectedValueOnce(error);
    await expect(commands.getVehicle({ vehicleId: 'v' })).rejects.toEqual(error);
  }
});
