import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { VehicleViewport } from '../src/VehicleViewport';
import type { VehicleSummary, Contracts } from '../src/commands';

vi.mock('@react-three/fiber', () => ({ Canvas: () => null, useFrame: vi.fn(), useThree: vi.fn() }));
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null }));

afterEach(cleanup);

test('unmapped selection exits isolation permanently and keyboard controls are documented', () => {
  const vehicle = { vehicle: { templateId: 'synthetic-fictional-template', templateVersion: 4 }, template: { templateId: 'synthetic-fictional-template', version: 4, assetId: null } } as VehicleSummary;
  const components = [
    { component: { vehicleComponentId: 'mapped' }, definition: { componentDefinitionId: 'synthetic-component', displayName: 'Motor', position: '' } },
    { component: { vehicleComponentId: 'unmapped' }, definition: { componentDefinitionId: 'unmapped', displayName: 'Outro', position: '' } },
  ] as Contracts['list_components'][1]['components'];
  const props = { vehicle, components, onSelect: vi.fn() };
  const view = render(<VehicleViewport {...props} selected="mapped" />);
  fireEvent.click(screen.getByRole('button', { name: 'Isolar selecionado' }));
  expect(screen.getByRole('button', { name: 'Isolar selecionado' }).getAttribute('aria-pressed')).toBe('true');
  view.rerender(<VehicleViewport {...props} selected="unmapped" />);
  expect(screen.getByRole('button', { name: 'Normal' }).getAttribute('aria-pressed')).toBe('true');
  expect((screen.getByRole('button', { name: 'Isolar selecionado' }) as HTMLButtonElement).disabled).toBe(true);
  view.rerender(<VehicleViewport {...props} selected="mapped" />);
  expect(screen.getByRole('button', { name: 'Normal' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText(/use as setas para girar/)).toBeTruthy();
  const camera = screen.getByRole('group', { name: 'Controles de câmera da visualização' });
  expect(camera.tabIndex).toBe(0);
  expect(fireEvent.keyDown(camera, { key: 'ArrowLeft' })).toBe(false);
  expect(fireEvent.keyDown(camera, { key: '+' })).toBe(false);
});

test('a failed bundled model keeps the illustrative controls and selection available', async () => {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, _load, _progress, error) => { error?.(new Error('corrupt model')); return undefined as never; });
  const vehicle = { vehicle: { templateId: 'synthetic-fictional-template', templateVersion: 5 }, template: { templateId: 'synthetic-fictional-template', version: 5, assetId: 'fictional-hatchback' } } as VehicleSummary;
  const components = [{ component: { vehicleComponentId: 'unmapped' }, definition: { componentDefinitionId: 'synthetic-unmapped', displayName: 'Outro', position: '' } }] as Contracts['list_components'][1]['components'];
  const onSelect = vi.fn();
  render(<VehicleViewport vehicle={vehicle} components={components} selected="unmapped" onSelect={onSelect} />);
  expect(await screen.findByText('Modelo indisponível; exibindo ilustração alternativa.')).toBeTruthy();
  fireEvent.click(screen.getByText('Componentes sem representação (1)'));
  fireEvent.click(screen.getByRole('button', { name: 'Selecionar sem representação: Outro · Sem posição' }));
  expect(onSelect).toHaveBeenCalledWith('unmapped');
  vi.restoreAllMocks();
});

test('a missing model assembly remains selectable from the fallback list', async () => {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { BoxGeometry, Group, Mesh, MeshBasicMaterial } = await import('three');
  const scene = new Group();
  for (const name of ['body_shell', 'engine']) {
    const node = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    node.name = name;
    scene.add(node);
  }
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, load) => { load?.({ scene } as never); return undefined as never; });
  const vehicle = { vehicle: { templateId: 'synthetic-fictional-template', templateVersion: 5 }, template: { templateId: 'synthetic-fictional-template', version: 5, assetId: 'fictional-hatchback' } } as VehicleSummary;
  const components = [{ component: { vehicleComponentId: 'oil' }, definition: { componentDefinitionId: 'synthetic-interval', displayName: 'Óleo', position: 'Dianteiro' } }] as Contracts['list_components'][1]['components'];
  const onSelect = vi.fn();
  render(<VehicleViewport vehicle={vehicle} components={components} selected="oil" onSelect={onSelect} />);
  expect((screen.getByRole('button', { name: 'Isolar selecionado' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('Componentes sem representação (1)'));
  fireEvent.click(screen.getByRole('button', { name: 'Selecionar sem representação: Óleo · Dianteiro' }));
  expect(onSelect).toHaveBeenCalledWith('oil');
  vi.restoreAllMocks();
});
