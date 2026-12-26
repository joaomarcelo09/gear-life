import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ComponentWorkspace } from '../src/ComponentWorkspace';
import { commands, type VehicleSummary } from '../src/commands';
import { modelRegistry } from '../src/modelRegistry';
import { independentModel } from './fixtures/independentModel';

vi.mock('@react-three/fiber', () => ({ Canvas: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, useFrame: vi.fn(), useThree: () => ({ camera: new PerspectiveCamera() }) }));
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null }));
vi.mock('../src/HatchbackModel', async importOriginal => ({ ...await importOriginal<typeof import('../src/HatchbackModel')>(), HatchbackModel: ({ onSelect }: { onSelect: (id: string) => void }) => <button onClick={() => onSelect('test-rotor')}>Selecionar rotor na visualização</button> }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); const index = modelRegistry.indexOf(independentModel); if (index >= 0) modelRegistry.splice(index, 1); });

test('scene definition selection chooses the current vehicle instance and updates the list', async () => {
  modelRegistry.push(independentModel);
  const vehicle = { vehicle: { vehicleId: 'second', nickname: 'Test', templateId: 'test-independent', templateVersion: 7 }, template: { templateId: 'test-independent', version: 7, assetId: 'test-asset' } } as VehicleSummary;
  const scene = new Group();
  const rotor = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  rotor.name = 'rotor_left';
  scene.add(rotor);
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, load) => { load?.({ scene } as never); return undefined as never; });
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components: [{ component: { vehicleComponentId: 'rotor-second', vehicleId: 'second', componentDefinitionId: 'test-rotor', templateVersion: 7 }, definition: { componentDefinitionId: 'test-rotor', templateId: 'test-independent', templateVersion: 7, parentId: null, system: 'Test', displayName: 'Rotor', position: null, meshIds: ['rotor_left'], applicability: 'Test' } }] });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  vi.spyOn(commands, 'listMaintenanceHistory').mockResolvedValue({ entries: [], totals: { eventCount: 0, costCents: 0, eventsWithCost: 0 } });
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Selecionar rotor na visualização' }));
  expect(screen.getByRole('button', { name: 'Rotor · Sem posição' }).getAttribute('aria-pressed')).toBe('true');
});
