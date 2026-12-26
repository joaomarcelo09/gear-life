import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { VehicleViewport } from '../src/VehicleViewport';
import type { VehicleSummary, Contracts } from '../src/commands';

vi.mock('@react-three/fiber', () => ({ Canvas: () => null, useFrame: vi.fn(), useThree: vi.fn() }));
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null }));

afterEach(cleanup);

test('unmapped selection exits isolation permanently and keyboard controls are documented', () => {
  const vehicle = { vehicle: { templateId: 'synthetic-fictional-template', templateVersion: 4 } } as VehicleSummary;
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
