import { commands, type Contracts, type TireAssignmentState, type TireRotation, type VehicleSummary } from './commands';
import type { TireAssignments } from './modelRegistry';

type Components = Contracts['list_components'][1]['components'];

export function hasTires(vehicle: VehicleSummary) {
  return vehicle.vehicle.templateId === 'synthetic-uno-mille-fire-2003' && vehicle.vehicle.templateVersion === 2;
}

export async function loadTires(vehicle: VehicleSummary) {
  if (!hasTires(vehicle)) return null;
  const [state, rotations] = await Promise.all([commands.tireAssignments({ vehicleId: vehicle.vehicle.vehicleId }), commands.tireRotations({ vehicleId: vehicle.vehicle.vehicleId })]);
  return { state, rotations };
}

export function bindTires(components: Components, state: TireAssignmentState | undefined) {
  if (!state) return components;
  return components.map(item => {
    const assignment = state.assignments.find(entry => entry.vehicleComponentId === item.component.vehicleComponentId);
    return assignment ? { ...item, definition: { ...item.definition, position: assignment.position } } : item;
  });
}

export function hideTirePositions(components: Components) {
  return components.map(item => item.definition.componentDefinitionId.startsWith('synthetic-uno-tire-') ? { ...item, definition: { ...item.definition, position: '' } } : item);
}

export function sceneTires(components: Components, state: TireAssignmentState | undefined): TireAssignments | undefined {
  if (!state) return undefined;
  const entries = state.assignments.map(assignment => [assignment.position.toLowerCase(), components.find(item => item.component.vehicleComponentId === assignment.vehicleComponentId)?.definition.componentDefinitionId]);
  if (entries.length !== 4 || entries.some(([, id]) => !id)) return undefined;
  return Object.fromEntries(entries) as TireAssignments;
}

export function positionAtService(id: string, date: string, km: number, state: TireAssignmentState | undefined, rotations: TireRotation[]) {
  if (!state?.assignments.some(item => item.vehicleComponentId === id)) return undefined;
  const ordered = [...rotations].sort((a, b) => a.assignmentRevision - b.assignmentRevision);
  let assignments = ordered[0]?.before ?? state.assignments;
  for (const rotation of ordered) {
    if (rotation.rotationDate === date && rotation.km === km) {
      const before = rotation.before.find(item => item.vehicleComponentId === id)?.position;
      const after = rotation.after.find(item => item.vehicleComponentId === id)?.position;
      if (before !== after) return null;
    }
    if (rotation.rotationDate > date || (rotation.rotationDate === date && rotation.km > km)) break;
    assignments = rotation.after;
  }
  return assignments.find(item => item.vehicleComponentId === id)?.position;
}
