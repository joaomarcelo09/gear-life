import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { HatchbackModel } from '../src/HatchbackModel';
import { independentModel } from './fixtures/independentModel';
import { modelRegistry } from '../src/modelRegistry';

const camera = new PerspectiveCamera(45, 1, 0.1, 1000);
vi.mock('@react-three/fiber', () => ({ useFrame: vi.fn(), useThree: () => ({ camera, size: { width: 800, height: 800 } }) }));
afterEach(cleanup);

function scene() {
  const result = new Group();
  for (const name of ['platform', 'rotor_left', 'rotor_right', 'shared_bracket']) {
    const node = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    node.name = name;
    node.position.set(50, 10, -20);
    result.add(node);
  }
  result.updateMatrixWorld(true);
  return result;
}

test('Uno exported assemblies select independently and retain isolated framing on refresh', async () => {
  const { default: data } = await import('../assets/models/uno-2003/uno-2003.glb?url&inline');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const binary = atob(data.slice(data.indexOf(',') + 1));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  const model = (await new GLTFLoader().parseAsync(bytes.buffer, '')).scene;
  const bundle = modelRegistry.find(item => item.templateId === 'synthetic-uno-mille-fire-2003' && item.version === 1 && item.assetId === 'illustrative-uno-mille-fire-2003')!.model!;
  const descriptor = { mappings: bundle.manifest.mappings, contextNodes: bundle.contextNodes };
  const select = vi.fn();
  const target = new Vector3();
  const controls = { current: { target, update: vi.fn() } } as unknown as React.RefObject<import('three-stdlib').OrbitControls>;
  camera.position.set(5, 3.5, 5);
  const view = render(<HatchbackModel scene={model} descriptor={descriptor} selected={undefined} mode="exploded" reduced={false} controls={controls} onSelect={select} resetKey={0} />);
  for (const [index, mapping] of descriptor.mappings.entries()) {
    fireEvent.click(view.container.querySelectorAll('group')[descriptor.contextNodes.length + index]);
    expect(select).toHaveBeenLastCalledWith(mapping.componentIds[0]);
    view.rerender(<HatchbackModel scene={model} descriptor={descriptor} selected={mapping.componentIds[0]} mode="isolated" reduced={false} controls={controls} onSelect={select} resetKey={0} />);
    const eye = camera.position.clone();
    const center = target.clone();
    expect(eye.distanceTo(center)).toBeGreaterThan(0);
    view.rerender(<HatchbackModel scene={model} descriptor={descriptor} selected={mapping.componentIds[0]} mode="isolated" reduced={false} controls={controls} onSelect={select} resetKey={0} />);
    expect(camera.position.equals(eye)).toBe(true);
    expect(target.equals(center)).toBe(true);
    view.rerender(<HatchbackModel scene={model} descriptor={descriptor} selected={mapping.componentIds[0]} mode="exploded" reduced={false} controls={controls} onSelect={select} resetKey={0} />);
  }
  view.rerender(<HatchbackModel scene={model} descriptor={descriptor} selected={undefined} mode="normal" reduced={false} controls={controls} onSelect={select} resetKey={1} />);
  const restored = camera.position.clone();
  view.rerender(<HatchbackModel scene={model} descriptor={descriptor} selected={undefined} mode="normal" reduced={false} controls={controls} onSelect={select} resetKey={2} />);
  expect(camera.position.distanceTo(restored)).toBeLessThan(0.00001);
});

test('shared geometry stops a click without selecting a component behind it', () => {
  const select = vi.fn();
  const behind = vi.fn();
  const controls = { current: null } as React.RefObject<never>;
  const { container } = render(<div onClick={behind}><HatchbackModel scene={scene()} descriptor={{ mappings: independentModel.model!.manifest.mappings, contextNodes: ['platform'] }} selected={undefined} mode="normal" reduced={false} controls={controls} onSelect={select} resetKey={0} /></div>);
  const groups = container.querySelectorAll('group');
  fireEvent.click(groups[3]);
  expect(select).not.toHaveBeenCalled();
  expect(behind).not.toHaveBeenCalled();
  fireEvent.click(groups[1]);
  expect(select).toHaveBeenCalledWith('test-rotor');
});

test('initial and restored framing targets the assembled model at its own position', () => {
  const target = new Vector3();
  const controls = { current: { target, update: vi.fn() } } as unknown as React.RefObject<import('three-stdlib').OrbitControls>;
  const descriptor = { mappings: independentModel.model!.manifest.mappings, contextNodes: ['platform'] };
  const model = scene();
  camera.position.set(5, 3.5, 5);
  const view = render(<HatchbackModel scene={model} descriptor={descriptor} selected={undefined} mode="normal" reduced={false} controls={controls} onSelect={vi.fn()} resetKey={0} />);
  expect(target.toArray()).toEqual([50, 10, -20]);
  target.set(0, 0, 0);
  camera.position.set(5, 3.5, 5);
  view.rerender(<HatchbackModel scene={model} descriptor={descriptor} selected={undefined} mode="normal" reduced={false} controls={controls} onSelect={vi.fn()} resetKey={1} />);
  expect(target.toArray()).toEqual([50, 10, -20]);
});

test('restore returns from behind the independent fixture to its visible initial view without drift', async () => {
  const { default: data } = await import('./fixtures/independent.glb?url&inline');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const binary = atob(data.slice(data.indexOf(',') + 1));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  const model = (await new GLTFLoader().parseAsync(bytes.buffer, '')).scene;
  model.position.set(50, 10, -20);
  model.updateMatrixWorld(true);
  const target = new Vector3();
  const controls = { current: { target, update: vi.fn() } } as unknown as React.RefObject<import('three-stdlib').OrbitControls>;
  const descriptor = { mappings: independentModel.model!.manifest.mappings, contextNodes: ['platform'] };
  const select = vi.fn();
  camera.position.set(5, 3.5, 5);
  const view = render(<HatchbackModel scene={model} descriptor={descriptor} selected={undefined} mode="normal" reduced={false} controls={controls} onSelect={select} resetKey={0} />);
  const initialEye = camera.position.clone();
  const initialTarget = target.clone();
  const part = model.getObjectByName('rotor_left') as Mesh;
  const positions = part.geometry.getAttribute('position');
  const center = new Vector3();
  for (let i = 0; i < 3; i++) center.add(new Vector3().fromBufferAttribute(positions, i));
  center.multiplyScalar(1 / 3).applyMatrix4(part.matrixWorld);
  const visible = () => new Raycaster(camera.position, center.clone().sub(camera.position).normalize()).intersectObject(part).length > 0;
  expect(visible()).toBe(true);
  camera.position.copy(target).add(new Vector3(0, 0, -initialEye.distanceTo(initialTarget)));
  expect(visible()).toBe(false);
  view.rerender(<HatchbackModel scene={model} descriptor={descriptor} selected="test-rotor" mode="isolated" reduced={false} controls={controls} onSelect={select} resetKey={0} />);
  expect(camera.position.z).toBeLessThan(target.z);
  for (const resetKey of [1, 2]) {
    view.rerender(<HatchbackModel scene={model} descriptor={descriptor} selected={undefined} mode="normal" reduced={false} controls={controls} onSelect={select} resetKey={resetKey} />);
    expect(camera.position.distanceTo(initialEye)).toBeLessThan(1e-8);
    expect(target.distanceTo(initialTarget)).toBeLessThan(1e-8);
    expect(visible()).toBe(true);
  }
});
