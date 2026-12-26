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

test('isolation visibility transitions restore without scale drift and respect reduced motion', async () => {
  const { transitionScale } = await import('../src/vehicleScene');
  let scale = 1;
  for (let cycle = 0; cycle < 10; cycle++) {
    expect(transitionScale(scale, false, false, 0.016)).toBeGreaterThan(0);
    for (let frame = 0; frame < 100; frame++) scale = transitionScale(scale, false, false, 0.016);
    expect(scale).toBe(0);
    expect(transitionScale(scale, true, false, 0.016)).toBeGreaterThan(0);
    for (let frame = 0; frame < 100; frame++) scale = transitionScale(scale, true, false, 0.016);
    expect(scale).toBe(1);
  }
  expect(transitionScale(1, false, true, 0)).toBe(0);
  expect(transitionScale(0, true, true, 0)).toBe(1);
});

test('keyboard orbit and zoom update the camera and reset remains stable', async () => {
  const { moveCamera } = await import('../src/vehicleScene');
  const camera = new PerspectiveCamera();
  const controls = { target: new Vector3(), update: () => {} };
  resetCamera(camera, controls);
  expect(moveCamera(camera, controls, 'ArrowLeft')).toBe(true);
  expect(camera.position.toArray()).not.toEqual([5, 3.5, 5]);
  const distance = camera.position.distanceTo(controls.target);
  expect(moveCamera(camera, controls, '+')).toBe(true);
  expect(camera.position.distanceTo(controls.target)).toBeLessThan(distance);
  resetCamera(camera, controls);
  for (let frame = 0; frame < 10; frame++) controls.update();
  expect(camera.position.toArray()).toEqual([5, 3.5, 5]);
  expect(controls.target.toArray()).toEqual([0, 0, 0]);
});

test('reset remains stable after an active orbit with damping disabled', async () => {
  const { OrbitControls } = await import('three-stdlib');
  const camera = new PerspectiveCamera();
  camera.position.set(5, 3.5, 5);
  const controls = new OrbitControls(camera);
  controls.enableDamping = false;
  controls.setAzimuthalAngle(controls.getAzimuthalAngle() + 0.7);
  expect(camera.position.x).not.toBeCloseTo(5);
  resetCamera(camera, controls);
  for (let frame = 0; frame < 10; frame++) controls.update();
  expect(camera.position.x).toBeCloseTo(5);
  expect(camera.position.y).toBeCloseTo(3.5);
  expect(camera.position.z).toBeCloseTo(5);
  expect(controls.target.toArray()).toEqual([0, 0, 0]);
  controls.dispose();
});
