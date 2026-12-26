import { expect, test } from 'vitest';
import { Box3, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import modelData from '../assets/models/uno-2003/uno-2003.glb?url&inline';
import { resolveModel } from '../src/modelRegistry';
import type { VehicleSummary } from '../src/commands';

async function loadModel() {
  const binary = atob(modelData.slice(modelData.indexOf(',') + 1));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return (await new GLTFLoader().parseAsync(bytes.buffer, '')).scene;
}

test('registered Uno bundle covers every exported root without a different fallback', async () => {
  const vehicle = { vehicle: { templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 1 }, template: { templateId: 'synthetic-uno-mille-fire-2003', version: 1, assetId: 'illustrative-uno-mille-fire-2003' } } as VehicleSummary;
  const descriptor = resolveModel(vehicle)!;
  const scene = await loadModel();
  expect(descriptor.assemblies).toBeNull();
  expect(descriptor.model!.url).toContain('uno-2003');
  expect(descriptor.model!.contextNodes).toContain('rear_roof_bridge');
  expect(descriptor.model!.contextNodes).toContain('rear_window_sill');
  const registered = [...descriptor.model!.contextNodes, ...descriptor.model!.manifest.mappings.map(mapping => mapping.node)];
  expect(new Set(registered).size).toBe(registered.length);
  expect(registered.sort()).toEqual(scene.children.map(node => node.name).sort());
  expect(resolveModel({ ...vehicle, template: { ...vehicle.template, assetId: 'fictional-hatchback' } })).toBeNull();
});

test('exterior parts are unique root objects with finite transforms and geometry', async () => {
  const scene = await loadModel();
  const names = ['body_left', 'body_right', 'hood', 'glass_windshield', 'glass_rear',
    'glass_side_front_left', 'glass_side_front_right', 'glass_side_rear_left', 'glass_side_rear_right',
    'headlamp_left', 'headlamp_right', 'tail_lamp_left', 'tail_lamp_right', 'bumper_front', 'bumper_rear',
    'wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr', 'engine_bay_floor', 'engine_bay_firewall'];
  for (const name of names) {
    const matches = scene.children.filter(child => child.name === name);
    expect(matches).toHaveLength(1);
    const node = matches[0];
    expect([...node.position.toArray(), ...node.quaternion.toArray(), ...node.scale.toArray()].every(Number.isFinite)).toBe(true);
    const bounds = new Box3().setFromObject(node);
    expect(bounds.isEmpty()).toBe(false);
    expect([...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)).toBe(true);
  }
});

test('wheel positions and engine bay follow the documented axes', async () => {
  const scene = await loadModel();
  const center = (name: string) => new Box3().setFromObject(scene.getObjectByName(name)!).getCenter(new Vector3());
  for (const [name, front, left] of [['wheel_fl', 1, 1], ['wheel_fr', 1, -1], ['wheel_rl', -1, 1], ['wheel_rr', -1, -1]] as const) {
    const position = center(name);
    expect(position.x * front).toBeGreaterThan(1);
    expect(position.z * left).toBeLessThan(-0.7);
    expect(position.y).toBeCloseTo(0.34, 1);
  }
  expect(center('engine_bay_floor').x).toBeGreaterThan(center('engine_bay_firewall').x);
  expect(center('hood').y).toBeGreaterThan(center('engine_bay_floor').y);
  const size = new Box3().setFromObject(scene).getSize(new Vector3());
  expect(size.x).toBeGreaterThan(3);
  expect(size.x).toBeLessThan(4);
  expect(size.y).toBeGreaterThan(1);
  expect(size.y).toBeLessThan(2);
});

test('rear roof bridge and both roof edges face outward', async () => {
  const scene = await loadModel();
  scene.updateMatrixWorld(true);
  const cases = [
    ['rear_roof_bridge', new Vector3(-1.57, 2, 0), new Vector3(0, -1, 0)],
    ['roof_edge_left', new Vector3(-1, 1.60, -1), new Vector3(0, 0, 1)],
    ['roof_edge_right', new Vector3(-1, 1.60, 1), new Vector3(0, 0, -1)],
  ] as const;
  for (const [name, origin, direction] of cases) {
    const node = scene.getObjectByName(name);
    expect(node).toBeDefined();
    expect(new Raycaster(origin, direction).intersectObject(node!).length).toBeGreaterThan(0);
  }
});

test('rear window sill closes the strip above the rear body panel', async () => {
  const scene = await loadModel();
  scene.updateMatrixWorld(true);
  for (const height of [0.951, 0.965]) {
    const ray = new Raycaster(new Vector3(-3, height, 0), new Vector3(1, 0, 0));
    expect(ray.intersectObjects(scene.children, true)[0]?.object.name).toBe('rear_window_sill');
  }
});

test('service assemblies are separate roots with distinct exploded bounds', async () => {
  const scene = await loadModel();
  const manifest = (await import('../assets/models/uno-2003/uno-2003.manifest.json')).default;
  const bounds = manifest.mappings.map(mapping => {
    const matches = scene.children.filter(child => child.name === mapping.node);
    expect(matches).toHaveLength(1);
    const node = matches[0];
    expect(node.position.toArray()).toEqual(mapping.original.position);
    expect(node.quaternion.toArray()).toEqual(mapping.original.rotation);
    expect(node.scale.toArray()).toEqual(mapping.original.scale);
    const original = new Box3().setFromObject(node);
    expect(original.isEmpty()).toBe(false);
    node.position.fromArray(mapping.original.position).add(new Vector3().fromArray(mapping.explosionOffset));
    const exploded = new Box3().setFromObject(node);
    node.position.fromArray(mapping.original.position);
    expect(new Box3().setFromObject(node).equals(original)).toBe(true);
    return exploded;
  });
  for (let i = 0; i < bounds.length; i++) {
    for (let j = i + 1; j < bounds.length; j++) expect(bounds[i].intersectsBox(bounds[j])).toBe(false);
  }
});
