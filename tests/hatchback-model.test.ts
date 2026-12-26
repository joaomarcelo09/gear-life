import { expect, test } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { availableMappings, modelMappings } from '../src/HatchbackModel';
import { assemblyVisible, targetPosition, type Vector } from '../src/vehicleScene';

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
  const { default: modelData } = await import('../assets/models/hatchback.glb?inline');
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
  for (const [name, sign] of [['wheel_fl', -1], ['wheel_rl', -1], ['wheel_fr', 1], ['wheel_rr', 1]] as const) {
    const node = gltf.scene.getObjectByName(name)!;
    expect(new Box3().setFromObject(node).getCenter(new Vector3()).z * sign).toBeGreaterThan(0);
    expect(modelMappings.find(item => item.node === name)!.explosionOffset[2] * sign).toBeGreaterThan(0);
  }
});
