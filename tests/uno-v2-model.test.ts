import { expect, test } from 'vitest';
import { Box3, PerspectiveCamera, Raycaster, Sphere, Vector2, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import modelData from '../assets/models/uno-2003-v2/uno-2003-v2.glb?url&inline';
import { availableMappings } from '../src/HatchbackModel';
import { mappingsForVehicle, resolveModel } from '../src/modelRegistry';
import type { VehicleSummary } from '../src/commands';

const vehicle = { vehicle: { templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 2 }, template: { templateId: 'synthetic-uno-mille-fire-2003', version: 2, assetId: 'illustrative-uno-mille-fire-2003-v2' } } as VehicleSummary;

async function model() {
  const binary = atob(modelData.slice(modelData.indexOf(',') + 1));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return (await new GLTFLoader().parseAsync(bytes.buffer, '')).scene;
}

test('v2 resolves its own eighteen targets and two list-only fluids', async () => {
  const descriptor = resolveModel(vehicle)!;
  const manifest = descriptor.model!.manifest;
  const scene = await model();
  expect(manifest.mappings).toHaveLength(18);
  expect(new Set(manifest.mappings.flatMap(mapping => mapping.componentIds)).size).toBe(18);
  expect(manifest.unmappedComponents.sort()).toEqual(['synthetic-uno-coolant', 'synthetic-uno-engine-oil']);
  expect(availableMappings(scene, manifest.mappings)).toHaveLength(18);
  expect(resolveModel({ ...vehicle, template: { ...vehicle.template, assetId: 'illustrative-uno-mille-fire-2003' } })).toBeNull();
  const nodes = [...descriptor.model!.contextNodes, ...manifest.mappings.map(mapping => mapping.node)];
  expect(nodes.sort()).toEqual(scene.children.map(node => node.name).sort());
  scene.remove(scene.getObjectByName('uno_tire_fl')!);
  expect(availableMappings(scene, manifest.mappings)).toHaveLength(17);
});

test('vehicle assignment resolves tire slots without modifying shared mappings', () => {
  const mappings = resolveModel(vehicle)!.model!.manifest.mappings;
  const assignments = { fl: 'synthetic-uno-tire-b', fr: 'synthetic-uno-tire-a', rl: 'synthetic-uno-tire-c', rr: 'synthetic-uno-tire-d' };
  const resolved = mappingsForVehicle(mappings, assignments);
  expect(resolved.find(mapping => mapping.node === 'uno_tire_fl')!.componentIds).toEqual(['synthetic-uno-tire-b']);
  expect(resolved.find(mapping => mapping.node === 'uno_tire_fr')!.componentIds).toEqual(['synthetic-uno-tire-a']);
  expect(mappings.find(mapping => mapping.node === 'uno_tire_fl')!.componentIds).toEqual(['synthetic-uno-tire-a']);
  expect(mappingsForVehicle(mappings, { ...assignments, fr: assignments.fl })).toBe(mappings);
  expect(mappingsForVehicle(mappings, { ...assignments, fr: 'other' })).toBe(mappings);
});

test('exploded parts have separate bounds and respond to raycasts', async () => {
  const scene = await model();
  const mappings = resolveModel(vehicle)!.model!.manifest.mappings;
  const bounds = mappings.map(mapping => {
    const node = scene.getObjectByName(mapping.node)!;
    const original = new Box3().setFromObject(node);
    expect(original.isEmpty()).toBe(false);
    node.position.fromArray(mapping.explosionOffset);
    node.updateMatrixWorld(true);
    const box = new Box3().setFromObject(node);
    const center = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const origins = [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, -1, 0), new Vector3(0, 0, 1), new Vector3(0, 0, -1)];
    expect(origins.some(direction => new Raycaster(center.clone().addScaledVector(direction, size.length() + 1), direction.clone().negate()).intersectObject(node, true).length > 0)).toBe(true);
    node.position.set(0, 0, 0);
    node.updateMatrixWorld(true);
    expect(new Box3().setFromObject(node).equals(original)).toBe(true);
    return box;
  });
  bounds.forEach((box, index) => bounds.slice(index + 1).forEach(other => expect(box.intersectsBox(other)).toBe(false)));
});


test('all road assemblies and thermostat can be picked from the initial exploded view', async () => {
  const scene = await model();
  const mappings = resolveModel(vehicle)!.model!.manifest.mappings;
  const targets = new Map(mappings.map(mapping => {
    const node = scene.getObjectByName(mapping.node)!;
    node.position.fromArray(mapping.explosionOffset);
    return [node, mapping.node] as const;
  }));
  scene.updateMatrixWorld(true);
  const sphere = new Box3().setFromObject(scene).getBoundingSphere(new Sphere());
  const camera = new PerspectiveCamera(45, 426 / 291, 0.1, 1000);
  camera.position.copy(sphere.center).addScaledVector(new Vector3(5, 3.5, 5).normalize(), sphere.radius / Math.sin(Math.PI / 8) * 1.18);
  camera.lookAt(sphere.center);
  camera.updateMatrixWorld(true);
  const ray = new Raycaster();
  const picked = new Set<string>();
  for (let y = 0; y < 291; y++) {
    for (let x = 0; x < 426; x++) {
      ray.setFromCamera(new Vector2(2 * x / 426 - 1, 1 - 2 * y / 291), camera);
      let node = ray.intersectObject(scene, true)[0]?.object;
      while (node && !targets.has(node)) node = node.parent ?? undefined;
      if (node) picked.add(targets.get(node)!);
    }
  }
  for (const name of ['uno_rim_fl', 'uno_rim_fr', 'uno_rim_rl', 'uno_rim_rr', 'uno_tire_fl', 'uno_tire_fr', 'uno_tire_rl', 'uno_tire_rr', 'uno_thermostat']) {
    expect(picked.has(name), name).toBe(true);
  }
});
