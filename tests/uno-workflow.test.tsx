import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ComponentWorkspace } from '../src/ComponentWorkspace';
import { VehicleViewport } from '../src/VehicleViewport';
import { commands, type Contracts, type VehicleSummary } from '../src/commands';
import manifest from '../assets/models/uno-2003/uno-2003.manifest.json';

vi.mock('@react-three/fiber', () => ({ Canvas: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, useFrame: vi.fn(), useThree: () => ({ camera: new PerspectiveCamera() }) }));
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null }));
vi.mock('../src/HatchbackModel', async importOriginal => {
  const original = await importOriginal<typeof import('../src/HatchbackModel')>();
  return { ...original, HatchbackModel: ({ onSelect, selected }: { onSelect: (id: string) => void; selected?: string }) => <div>{manifest.mappings.map(mapping => <button key={mapping.node} type="button" aria-pressed={selected === mapping.componentIds[0]} onClick={() => onSelect(mapping.componentIds[0])}>Cena: {mapping.node}</button>)}</div> };
});

const vehicle = { vehicle: { vehicleId: 'uno', nickname: 'Uno', templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 1, usageProfile: 'NORMAL' }, template: { templateId: 'synthetic-uno-mille-fire-2003', version: 1, assetId: 'illustrative-uno-mille-fire-2003' }, componentCounts: { total: 6, tracked: 0, due: 0, unknown: 6 } } as VehicleSummary;
const definitions = [
  ['oil-filter', 'Filtro de óleo'], ['battery', 'Bateria'], ['air-filter-housing', 'Caixa do filtro de ar'],
  ['coolant-reservoir', 'Reservatório de arrefecimento'], ['engine-oil', 'Óleo do motor'], ['coolant', 'Líquido de arrefecimento'],
];
const components = definitions.map(([id, displayName]) => ({ component: { vehicleComponentId: id, vehicleId: 'uno', componentDefinitionId: `synthetic-uno-${id}`, templateVersion: 1 }, definition: { componentDefinitionId: `synthetic-uno-${id}`, templateId: vehicle.vehicle.templateId, templateVersion: 1, parentId: null, system: 'Motor', displayName, position: null, meshIds: [], applicability: 'Ilustrativo' } })) as Contracts['list_components'][1]['components'];

function scene() {
  const group = new Group();
  for (const mapping of manifest.mappings) {
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    mesh.name = mapping.node;
    group.add(mesh);
  }
  return group;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('scene selection, isolation and replacement retain the Uno component and view', async () => {
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, load) => { load?.({ scene: scene() } as never); return undefined as never; });
  vi.spyOn(commands, 'listComponents').mockResolvedValue({ components });
  vi.spyOn(commands, 'getVehicleProjections').mockResolvedValue({ projections: [], counts: vehicle.componentCounts });
  let saved = false;
  vi.spyOn(commands, 'listMaintenanceHistory').mockImplementation(async () => ({ entries: saved ? [{ event: { eventId: 'event', serviceDate: '2024-02-01', km: 120, costCents: null }, actions: [{ actionId: 'action', vehicleComponentId: 'oil-filter', type: 'REPLACEMENT', findings: null }] }] : [], totals: { eventCount: saved ? 1 : 0, costCents: 0, eventsWithCost: 0 } }) as Awaited<ReturnType<typeof commands.listMaintenanceHistory>>);
  const save = vi.spyOn(commands, 'recordMaintenance').mockImplementation(async () => { saved = true; return {} as Awaited<ReturnType<typeof commands.recordMaintenance>>; });
  render(<ComponentWorkspace vehicle={vehicle} onClose={() => {}} onSaved={async () => {}} />);
  expect(await screen.findByText(/geometria e localização dos componentes aproximadas/)).toBeTruthy();
  const viewport = screen.getByRole('region', { name: 'Visualização do veículo' });
  expect(within(viewport).getByText(/geometria e localização dos componentes aproximadas/)).toBeTruthy();
  expect(viewport.compareDocumentPosition(screen.getByRole('navigation', { name: 'Componentes' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const camera = await within(viewport).findByRole('group', { name: 'Controles de câmera da visualização' });
  expect(camera.compareDocumentPosition(within(viewport).getByRole('button', { name: 'Explodido' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Explodido' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cena: uno_oil_filter' }));
  expect(screen.getByRole('button', { name: 'Filtro de óleo · Sem posição' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Isolar selecionado' }));
  expect(screen.getByText('Nenhuma manutenção registrada.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-02-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Tipo da ação'), { target: { value: 'REPLACEMENT' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ actions: [expect.objectContaining({ vehicleComponentId: 'oil-filter', type: 'REPLACEMENT' })] })));
  expect(await screen.findByText(/2024-02-01 · 120 km/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Cena: uno_oil_filter' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Isolar selecionado' }).getAttribute('aria-pressed')).toBe('true');
  for (const name of ['Óleo do motor', 'Líquido de arrefecimento', 'Reservatório de arrefecimento']) {
    fireEvent.click(screen.getByRole('button', { name: `${name} · Sem posição` }));
    expect(within(screen.getByRole('region', { name: 'Detalhes do componente' })).getByText('Nenhuma manutenção registrada.')).toBeTruthy();
    if (name !== 'Reservatório de arrefecimento') expect((screen.getByRole('button', { name: 'Isolar selecionado' }) as HTMLButtonElement).disabled).toBe(true);
  }
  fireEvent.click(screen.getByRole('button', { name: 'Filtro de óleo · Sem posição' }));
  expect(within(screen.getByRole('region', { name: 'Detalhes do componente' })).getByText(/2024-02-01 · 120 km/)).toBeTruthy();
  for (const mapping of manifest.mappings) {
    fireEvent.click(screen.getByRole('button', { name: `Cena: ${mapping.node}` }));
    expect(screen.getByRole('button', { name: `Cena: ${mapping.node}` }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Isolar selecionado' }));
    expect(screen.getByRole('button', { name: 'Isolar selecionado' }).getAttribute('aria-pressed')).toBe('true');
  }
  for (const mode of ['Explodido', 'Isolar selecionado', 'Normal', 'Explodido']) fireEvent.click(screen.getByRole('button', { name: mode }));
  fireEvent.click(screen.getByRole('button', { name: 'Filtro de óleo · Sem posição' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar e redefinir câmera' }));
  expect(screen.getByRole('button', { name: 'Normal' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Cena: uno_oil_filter' }).getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('button', { name: 'Filtro de óleo · Sem posição' }).getAttribute('aria-pressed')).toBe('true');
  expect(within(screen.getByRole('region', { name: 'Detalhes do componente' })).getByText(/2024-02-01 · 120 km/)).toBeTruthy();
  expect((screen.getByLabelText('Quilometragem do serviço') as HTMLInputElement).value).toBe('456');
  fireEvent.click(screen.getByRole('button', { name: 'Filtro de óleo · Sem posição' }));
  expect(screen.getByRole('button', { name: 'Cena: uno_oil_filter' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar e redefinir câmera' }));
  fireEvent.click(screen.getByRole('button', { name: 'Isolar selecionado' }));
  expect(screen.getByRole('button', { name: 'Cena: uno_oil_filter' }).getAttribute('aria-pressed')).toBe('true');
  expect((screen.getByLabelText('Quilometragem do serviço') as HTMLInputElement).value).toBe('456');
});

test.each(['missing', 'corrupt', 'webgl'])('Uno %s fallback preserves component selection without another model', async failure => {
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, load, _progress, error) => {
    if (failure === 'missing') error?.(new Error('missing'));
    else load?.({ scene: failure === 'corrupt' ? new Group() : scene() } as never);
    return undefined as never;
  });
  const onSelect = vi.fn();
  render(<VehicleViewport vehicle={vehicle} components={components} selected="oil-filter" onSelect={onSelect} />);
  if (failure === 'webgl') {
    const canvas = await screen.findByRole('group', { name: 'Controles de câmera da visualização' });
    fireEvent(canvas, new Event('webglcontextlost', { bubbles: true, cancelable: true }));
  }
  expect(await screen.findByText('Visualização do modelo indisponível.')).toBeTruthy();
  expect(screen.queryByText(/ilustração alternativa/)).toBeNull();
  fireEvent.click(screen.getByText(/Componentes sem representação/));
  fireEvent.click(screen.getByRole('button', { name: 'Selecionar sem representação: Óleo do motor · Sem posição' }));
  expect(onSelect).toHaveBeenCalledWith('engine-oil');
});

test('a late Uno model cannot replace the next vehicle during loading', async () => {
  let finish: ((value: never) => void) | undefined;
  vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, load) => { finish = load; return undefined as never; });
  const view = render(<VehicleViewport vehicle={vehicle} components={components} selected="oil-filter" onSelect={vi.fn()} />);
  const other = { ...vehicle, vehicle: { ...vehicle.vehicle, vehicleId: 'other', templateId: 'unknown' }, template: { ...vehicle.template, templateId: 'unknown' } };
  view.rerender(<VehicleViewport vehicle={other} components={[]} selected="" onSelect={vi.fn()} />);
  act(() => finish?.({ scene: scene() } as never));
  expect(screen.getByText('Visualização do modelo indisponível.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cena: uno_oil_filter' })).toBeNull();
});
