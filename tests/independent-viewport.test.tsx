import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VehicleViewport } from '../src/VehicleViewport';
import { modelRegistry } from '../src/modelRegistry';
import type { Contracts, VehicleSummary } from '../src/commands';
import { independentModel } from './fixtures/independentModel';

vi.mock('@react-three/fiber', () => ({ Canvas: () => null, useFrame: vi.fn(), useThree: vi.fn() }));
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null }));

const vehicle = { vehicle: { vehicleId: 'one', templateId: 'test-independent', templateVersion: 7 }, template: { templateId: 'test-independent', version: 7, assetId: 'test-asset' } } as VehicleSummary;
const components = [
  { component: { vehicleComponentId: 'rotor-one', vehicleId: 'one' }, definition: { componentDefinitionId: 'test-rotor', displayName: 'Rotor', position: null } },
  { component: { vehicleComponentId: 'other-one', vehicleId: 'one' }, definition: { componentDefinitionId: 'test-unmapped', displayName: 'Other', position: null } },
] as Contracts['list_components'][1]['components'];

function scene() {
  const result = new Group();
  for (const name of ['platform', 'rotor_left', 'rotor_right']) {
    const node = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    node.name = name;
    result.add(node);
  }
  return result;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); const index = modelRegistry.indexOf(independentModel); if (index >= 0) modelRegistry.splice(index, 1); });

test('independent geometry enables isolation and restores for unmapped selection', async () => {
  modelRegistry.push(independentModel);
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, load) => { load?.({ scene: scene() } as never); return undefined as never; });
  const view = render(<VehicleViewport vehicle={vehicle} components={components} selected="rotor-one" onSelect={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Isolar selecionado' }));
  expect(screen.getByRole('button', { name: 'Isolar selecionado' }).getAttribute('aria-pressed')).toBe('true');
  view.rerender(<VehicleViewport vehicle={vehicle} components={components} selected="other-one" onSelect={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Normal' }).getAttribute('aria-pressed')).toBe('true');
});

test('stale loads cannot activate an unsupported vehicle and context loss preserves list', async () => {
  modelRegistry.push(independentModel);
  let finish: ((value: never) => void) | undefined;
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, load) => { finish = load; return undefined as never; });
  const view = render(<VehicleViewport vehicle={vehicle} components={components} selected="rotor-one" onSelect={vi.fn()} />);
  const other = { ...vehicle, vehicle: { ...vehicle.vehicle, vehicleId: 'two', templateId: 'unknown' }, template: { ...vehicle.template, templateId: 'unknown' } };
  view.rerender(<VehicleViewport vehicle={other} components={components} selected="" onSelect={vi.fn()} />);
  finish?.({ scene: scene() } as never);
  expect(screen.getByText('Visualização do modelo indisponível.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Isolar selecionado' })).toBeNull();
  view.rerender(<VehicleViewport vehicle={vehicle} components={components} selected="rotor-one" onSelect={vi.fn()} />);
  finish?.({ scene: scene() } as never);
  const camera = await screen.findByRole('group', { name: 'Controles de câmera da visualização' });
  fireEvent(camera, new Event('webglcontextlost', { bubbles: true, cancelable: true }));
  await waitFor(() => expect(screen.getByText('Visualização do modelo indisponível.')).toBeTruthy());
});


test('asynchronous failure mounts a fallback with a removable context loss listener', async () => {
  let fail: (() => void) | undefined;
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, _load, _progress, error) => { fail = () => error?.(new ErrorEvent('error')); return undefined as never; });
  const demo = { ...vehicle, vehicle: { ...vehicle.vehicle, templateId: 'synthetic-fictional-template', templateVersion: 5 }, template: { ...vehicle.template, templateId: 'synthetic-fictional-template', version: 5, assetId: 'fictional-hatchback' } };
  const view = render(<VehicleViewport vehicle={demo} components={components} selected="" onSelect={vi.fn()} />);
  expect(screen.queryByRole('group', { name: 'Controles de câmera da visualização' })).toBeNull();
  act(() => fail?.());
  const canvas = await screen.findByRole('group', { name: 'Controles de câmera da visualização' });
  const remove = vi.spyOn(canvas, 'removeEventListener');
  const event = new Event('webglcontextlost', { bubbles: true, cancelable: true });
  fireEvent(canvas, event);
  expect(event.defaultPrevented).toBe(true);
  expect(screen.getByText('Visualização do modelo indisponível.')).toBeTruthy();
  expect(remove).toHaveBeenCalledWith('webglcontextlost', expect.any(Function), true);
  view.unmount();
});
