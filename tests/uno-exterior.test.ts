import { expect, test } from 'vitest';
import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import modelData from '../assets/models/uno-2003/uno-2003.glb?url&inline';

async function loadModel() {
  const binary = atob(modelData.slice(modelData.indexOf(',') + 1));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return (await new GLTFLoader().parseAsync(bytes.buffer, '')).scene;
}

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
