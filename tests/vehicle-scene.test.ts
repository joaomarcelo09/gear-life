import { describe, expect, test } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { assemblies, effectiveMode, resetCamera, assemblyVisible, mappedDefinition, targetPosition } from '../src/vehicleScene';

describe('illustrative assembly state', () => {
  test('explodes from the original position and restores without drift on repeated changes', () => {
    for (const part of assemblies) {
      const original = [...part.position] as typeof part.position;
      const exploded = targetPosition(original, part.offset, 'exploded');
      for (let index = 0; index < 10; index++) {
        expect(targetPosition(original, part.offset, 'exploded')).toEqual(exploded);
        expect(targetPosition(original, part.offset, 'isolated')).toEqual(original);
        expect(targetPosition(original, part.offset, 'normal')).toEqual(original);
      }
      expect(part.position).toEqual(original);
    }
  });
  test('isolates the selected mapped definition and keeps unmapped definitions accessible', () => {
    const first = assemblies[0].id;
    expect(mappedDefinition(first)).toBe(true);
    expect(mappedDefinition('synthetic-unmapped')).toBe(false);
    expect(assemblyVisible(first, first, 'isolated')).toBe(true);
    expect(assemblyVisible(assemblies[1].id, first, 'isolated')).toBe(false);
    expect(assemblyVisible(assemblies[1].id, first, 'normal')).toBe(true);
  });
});

test('unmapped isolation falls back and camera reset restores eye and target', () => {
  expect(effectiveMode('isolated', 'synthetic-unmapped')).toBe('normal');
  expect(effectiveMode('isolated', assemblies[0].id)).toBe('isolated');
  const camera = new PerspectiveCamera();
  camera.position.set(9, 8, 7);
  const controls = { target: new Vector3(2, 3, 4), update: () => {} };
  resetCamera(camera, controls);
  expect(camera.position.toArray()).toEqual([5, 3.5, 5]);
  expect(controls.target.toArray()).toEqual([0, 0, 0]);
});
