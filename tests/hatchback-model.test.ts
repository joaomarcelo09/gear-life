import { expect, test } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { availableMappings, modelMappings } from '../src/HatchbackModel';
import { assemblies, hatchbackAssemblies, assemblyVisible, targetPosition, type Vector } from '../src/vehicleScene';

test('only uniquely named drawable nodes are available to selection', () => {
  const scene = new Group();
  const engine = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  engine.name = 'engine';
  scene.add(engine);
  const missingMesh = new Group();
  missingMesh.name = 'oil';
  scene.add(missingMesh);
  expect(availableMappings(scene).map(mapping => mapping.node)).toEqual(['engine']);
  const duplicate = engine.clone();
  scene.add(duplicate);
  expect(availableMappings(scene)).toEqual([]);
});

test('manifest offsets restore original transforms and isolate the selected definition', () => {
  for (const mapping of modelMappings) {
    const position = mapping.original.position as Vector;
    const offset = mapping.explosionOffset as Vector;
    const id = mapping.componentIds[0];
    expect(targetPosition(position, offset, 'exploded')).not.toEqual(position);
    expect(targetPosition(position, offset, 'normal')).toEqual(position);
    expect(targetPosition(position, offset, 'isolated')).toEqual(position);
    expect(assemblyVisible(id, id, 'isolated')).toBe(true);
    expect(assemblyVisible(id, 'synthetic-unmapped', 'isolated')).toBe(false);
  }
});

test('driver-side wheels and catalog mesh IDs agree with the exported model', async () => {
  const { default: modelData } = await import('../assets/models/hatchback.glb?url&inline');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { Box3, Vector3 } = await import('three');
  const catalog = (await import('../src-tauri/fixtures/demo-v5.json')).default;
  const encoded = modelData.slice(modelData.indexOf(',') + 1);
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '');
  for (const mapping of modelMappings) {
    const definition = catalog.components.find(item => item.definition.componentDefinitionId === mapping.componentIds[0]);
    expect(definition?.definition.meshIds).toContain(mapping.node);
  }
  expect(catalog.components.find(item => item.definition.componentDefinitionId === 'synthetic-unmapped')?.definition.meshIds).toEqual([]);
  for (const [name, front, side] of [['wheel_fl', 1, -1], ['wheel_rl', -1, -1], ['wheel_fr', 1, 1], ['wheel_rr', -1, 1]] as const) {
    const node = gltf.scene.getObjectByName(name)!;
    const center = new Box3().setFromObject(node).getCenter(new Vector3());
    const mapping = modelMappings.find(item => item.node === name)!;
    const id = `synthetic-${name.replace('_', '-')}`;
    const fallback = hatchbackAssemblies.find(item => item.id === id)!;
    const previous = assemblies.find(item => item.id === id)!;
    expect(mapping.componentIds).toEqual([id]);
    expect(center.x * front).toBeGreaterThan(0);
    expect(center.z * side).toBeGreaterThan(0);
    expect(mapping.explosionOffset[0] * front).toBeGreaterThan(0);
    expect(mapping.explosionOffset[2] * side).toBeGreaterThan(0);
    expect(fallback.position[0] * front).toBeGreaterThan(0);
    expect(fallback.position[2] * side).toBeGreaterThan(0);
    expect(fallback.offset[0] * front).toBeGreaterThan(0);
    expect(fallback.offset[2] * side).toBeGreaterThan(0);
    expect(targetPosition(fallback.position, fallback.offset, 'exploded')[2] * side).toBeGreaterThan(Math.abs(fallback.position[2]));
    expect(previous.position[2]).toBe(-fallback.position[2]);
    expect(previous.offset[2]).toBe(-fallback.offset[2]);
  }
});
