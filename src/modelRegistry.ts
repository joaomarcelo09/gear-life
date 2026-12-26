import modelUrl from '../assets/models/hatchback.glb?url';
import manifest from '../assets/models/hatchback.manifest.json';
import unoUrl from '../assets/models/uno-2003/uno-2003.glb?url';
import unoManifest from '../assets/models/uno-2003/uno-2003.manifest.json';
import unoContextNodes from '../assets/models/uno-2003/context-nodes.json';
import unoV2Url from '../assets/models/uno-2003-v2/uno-2003-v2.glb?url';
import unoV2Manifest from '../assets/models/uno-2003-v2/uno-2003-v2.manifest.json';
import unoV2ContextNodes from '../assets/models/uno-2003-v2/context-nodes.json';
import type { VehicleSummary } from './commands';
import { assemblies, hatchbackAssemblies, type Assembly } from './vehicleScene';

export type ModelMapping = { node: string; componentIds: string[]; sharedReason: string | null; original: { position: number[]; rotation: number[]; scale: number[] }; explosionOffset: number[] };
export type ModelManifest = { schemaVersion: number; assetId: string; modelPath: string; provenance: { schemaVersion: number; creator: string; origin: string; productionMethod: string; rights: { kind: string; details: string; attribution: string }; alterations: string[] }; compatibleTemplates: { templateId: string; version: number }[]; mappings: ModelMapping[]; unmappedComponents: string[] };
export type ModelDescriptor = { templateId: string; version: number; assetId: string | null; assemblies: Assembly[] | null; model?: { url: string; manifest: ModelManifest; contextNodes: string[] } };

export const modelRegistry: ModelDescriptor[] = [
  { templateId: 'synthetic-fictional-template', version: 4, assetId: null, assemblies },
  { templateId: 'synthetic-fictional-template', version: 5, assetId: 'fictional-hatchback', assemblies: hatchbackAssemblies, model: { url: modelUrl, manifest, contextNodes: ['body_shell'] } },
  { templateId: 'synthetic-uno-mille-fire-2003', version: 2, assetId: 'illustrative-uno-mille-fire-2003-v2', assemblies: null, model: { url: unoV2Url, manifest: unoV2Manifest, contextNodes: unoV2ContextNodes } },
  { templateId: 'synthetic-uno-mille-fire-2003', version: 1, assetId: 'illustrative-uno-mille-fire-2003', assemblies: null, model: { url: unoUrl, manifest: unoManifest, contextNodes: unoContextNodes } },
];

export function resolveModel(vehicle: VehicleSummary, registry: ModelDescriptor[] = modelRegistry) {
  const { template } = vehicle;
  if (!template || vehicle.vehicle.templateId !== template.templateId || vehicle.vehicle.templateVersion !== template.version) return null;
  const matches = registry.filter(entry => entry.templateId === template.templateId && entry.version === template.version && entry.assetId === template.assetId);
  if (matches.length !== 1) return null;
  const descriptor = matches[0];
  if (descriptor.model) {
    const { manifest: modelManifest } = descriptor.model;
    if (modelManifest.schemaVersion !== 1 || modelManifest.assetId !== descriptor.assetId || !modelManifest.compatibleTemplates.some(item => item.templateId === descriptor.templateId && item.version === descriptor.version)) return null;
    const nodes = new Set<string>();
    for (const mapping of modelManifest.mappings) {
      if (!mapping.node || nodes.has(mapping.node)) return null;
      if (!mapping.componentIds.length || new Set(mapping.componentIds).size !== mapping.componentIds.length) return null;
      if (mapping.componentIds.length > 1 && !mapping.sharedReason?.trim()) return null;
      if (mapping.componentIds.length === 1 && mapping.sharedReason !== null) return null;
      if (mapping.explosionOffset.length !== 3 || mapping.explosionOffset.some(value => !Number.isFinite(value))) return null;
      if (mapping.componentIds.some(id => modelManifest.unmappedComponents.includes(id))) return null;
      nodes.add(mapping.node);
    }
    if (new Set(descriptor.model.contextNodes).size !== descriptor.model.contextNodes.length || descriptor.model.contextNodes.some(node => !node || nodes.has(node))) return null;
  }
  return descriptor;
}

export type TirePosition = 'fl' | 'fr' | 'rl' | 'rr';
export type TireAssignments = Record<TirePosition, string>;

export function mappingsForVehicle(mappings: ModelMapping[], assignments?: TireAssignments | null): ModelMapping[] {
  if (assignments === null) return mappings.filter(mapping => !/^uno_tire_(fl|fr|rl|rr)$/.test(mapping.node));
  if (!assignments) return mappings;
  const positions: TirePosition[] = ['fl', 'fr', 'rl', 'rr'];
  const tires = positions.map(position => mappings.find(mapping => mapping.node === `uno_tire_${position}`)?.componentIds[0]);
  const assigned = positions.map(position => assignments[position]);
  if (tires.some(id => !id) || new Set(assigned).size !== positions.length || assigned.some(id => !tires.includes(id))) return mappings;
  return mappings.map(mapping => {
    const position = positions.find(slot => mapping.node === `uno_tire_${slot}`);
    return position ? { ...mapping, componentIds: [assignments[position]] } : mapping;
  });
}
