import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3 } from 'three';
import { HatchbackModel } from '../src/HatchbackModel';
import { independentModel } from './fixtures/independentModel';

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
