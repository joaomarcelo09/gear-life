import { expect, test } from 'vitest';
import { availableMappings } from '../src/HatchbackModel';
import { modelRegistry, resolveModel } from '../src/modelRegistry';
import type { VehicleSummary } from '../src/commands';
import { independentModel } from './fixtures/independentModel';

const vehicle = { vehicle: { vehicleId: 'one', templateId: 'test-independent', templateVersion: 7 }, template: { templateId: 'test-independent', version: 7, assetId: 'test-asset' } } as VehicleSummary;

test('resolves only exact and compatible pinned identities', () => {
  const registry = [...modelRegistry, independentModel];
  expect(resolveModel(vehicle, registry)).toBe(independentModel);
  expect(resolveModel({ ...vehicle, template: { ...vehicle.template, assetId: 'other' } }, registry)).toBeNull();
  expect(resolveModel({ ...vehicle, template: { ...vehicle.template, version: 8 } }, registry)).toBeNull();
  expect(resolveModel({ ...vehicle, vehicle: { ...vehicle.vehicle, templateId: 'other' } }, registry)).toBeNull();
  expect(resolveModel(vehicle, [...registry, independentModel])).toBeNull();
  const model = independentModel.model!;
  expect(resolveModel(vehicle, [{ ...independentModel, model: { ...model, manifest: { ...model.manifest, assetId: 'other' } } }])).toBeNull();
  expect(resolveModel(vehicle, [{ ...independentModel, model: { ...model, manifest: { ...model.manifest, compatibleTemplates: [] } } }])).toBeNull();
  expect(resolveModel(vehicle, [{ ...independentModel, model: { ...model, manifest: { ...model.manifest, mappings: [{ ...model.manifest.mappings[2], sharedReason: null }] } } }])).toBeNull();
  const mapping = model.manifest.mappings[0];
  for (const mappings of [
    [mapping, mapping],
    [{ ...mapping, componentIds: [] }],
    [{ ...mapping, componentIds: ['test-rotor', 'test-rotor'], sharedReason: 'duplicate' }],
    [{ ...mapping, sharedReason: 'unexpected' }],
    [{ ...mapping, explosionOffset: [0, 0, Infinity] }],
    [{ ...mapping, componentIds: ['test-unmapped'] }],
  ]) {
    expect(resolveModel(vehicle, [{ ...independentModel, model: { ...model, manifest: { ...model.manifest, mappings } } }])).toBeNull();
  }
});

test('registered demonstration snapshots resolve only with their own assets', () => {
  const demo = { ...vehicle, vehicle: { ...vehicle.vehicle, templateId: 'synthetic-fictional-template', templateVersion: 4 }, template: { ...vehicle.template, templateId: 'synthetic-fictional-template', version: 4, assetId: null } };
  expect(resolveModel(demo)?.assemblies).toBeTruthy();
  const newer = { ...demo, vehicle: { ...demo.vehicle, templateVersion: 5 }, template: { ...demo.template, version: 5, assetId: 'fictional-hatchback' } };
  expect(resolveModel(newer)?.model?.manifest.assetId).toBe('fictional-hatchback');
  expect(resolveModel({ ...newer, template: { ...newer.template, assetId: null } })).toBeNull();
});

test('independent local GLB has usable multi-node and shared mappings and named context', async () => {
  const { default: data } = await import('./fixtures/independent.glb?url&inline');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const binary = atob(data.slice(data.indexOf(',') + 1));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  const scene = (await new GLTFLoader().parseAsync(bytes.buffer, '')).scene;
  const mappings = independentModel.model!.manifest.mappings;
  expect(independentModel.model!.manifest.modelPath).toBe('independent.glb');
  expect(independentModel.model!.manifest.provenance.rights.kind).toBe('OWNED');
  for (const mapping of mappings) {
    const node = scene.getObjectByName(mapping.node)!;
    expect(node.position.toArray()).toEqual(mapping.original.position);
    expect(node.quaternion.toArray()).toEqual(mapping.original.rotation);
    expect(node.scale.toArray()).toEqual(mapping.original.scale);
  }
  expect(scene.getObjectByName('platform')).toBeTruthy();
  expect(scene.getObjectByName('body_shell')).toBeUndefined();
  expect(availableMappings(scene, mappings).filter(item => item.componentIds.includes('test-rotor'))).toHaveLength(2);
  expect(availableMappings(scene, mappings).find(item => item.node === 'shared_bracket')?.componentIds).toEqual(['test-bracket', 'test-mount']);
  scene.remove(scene.getObjectByName('rotor_left')!);
  expect(availableMappings(scene, mappings).filter(item => item.componentIds.includes('test-rotor'))).toHaveLength(1);
  scene.clear();
  expect(availableMappings(scene, mappings)).toHaveLength(0);
});
