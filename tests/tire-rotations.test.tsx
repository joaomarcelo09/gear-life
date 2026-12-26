import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TireRotations } from '../src/TireRotations';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
const positions = ['FL', 'FR', 'RL', 'RR'];
const assignments = positions.map((position, index) => ({ position, vehicleComponentId: `t${index}` }));
const rotation = { rotationId: 'r', vehicleId: 'v', rotationDate: '2024-02-01', km: 100, notes: 'Teste', revision: 2, assignmentRevision: 1, before: assignments, after: [assignments[1], assignments[0], assignments[2], assignments[3]].map((item, index) => ({ ...item, position: positions[index] })) };
const props = { vehicleId: 'v', onClose: vi.fn(), onDirtyChange: vi.fn(), startWrite: () => true, endWrite: vi.fn(), onCommitted: vi.fn() };

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation((name: string) => {
    if (name === 'tire_assignments') return Promise.resolve({ vehicleId: 'v', revision: 3, assignments });
    if (name === 'tire_rotations') return Promise.resolve([rotation]);
    if (name === 'list_components') return Promise.resolve({ components: assignments.map((item, index) => ({ component: { vehicleComponentId: item.vehicleComponentId }, definition: { displayName: `Pneu ${'ABCD'[index]}` } })) });
    if (name === 'correction_records') return Promise.resolve({ audits: [] });
    return Promise.resolve({});
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('rejects duplicate positions and records an explicit swap with the loaded revision', async () => {
  render(<TireRotations {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Novo rodízio' }));
  fireEvent.change(screen.getByLabelText('Dianteira esquerda'), { target: { value: 't1' } });
  fireEvent.change(screen.getByLabelText('Data do rodízio'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do rodízio'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar rodízio' }));
  expect(screen.getByRole('alert').textContent).toContain('cada pneu uma única vez');
  fireEvent.change(screen.getByLabelText('Dianteira direita'), { target: { value: 't0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar rodízio' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('record_tire_rotation', { request: expect.objectContaining({ vehicleId: 'v', expectedRevision: 3, before: assignments, after: rotation.after, km: 120 }) }));
});

test('correction sends both revisions and preserves a draft after a failed save', async () => {
  invoke.mockImplementation((name: string) => {
    if (name === 'correct_tire_rotation') return Promise.reject({ code: 'CHRONOLOGY_CONFLICT' });
    if (name === 'tire_assignments') return Promise.resolve({ vehicleId: 'v', revision: 3, assignments });
    if (name === 'tire_rotations') return Promise.resolve([rotation]);
    if (name === 'list_components') return Promise.resolve({ components: assignments.map((item, index) => ({ component: { vehicleComponentId: item.vehicleComponentId }, definition: { displayName: `Pneu ${'ABCD'[index]}` } })) });
    return Promise.resolve({ audits: [] });
  });
  render(<TireRotations {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Corrigir rodízio de 2024-02-01' }));
  fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'Data incorreta' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  expect((await screen.findByRole('alert')).textContent).toContain('contradizem');
  expect((screen.getByLabelText('Motivo da correção') as HTMLInputElement).value).toBe('Data incorreta');
  expect(invoke).toHaveBeenCalledWith('correct_tire_rotation', { request: expect.objectContaining({ rotationId: 'r', expectedRotationRevision: 2, reason: 'Data incorreta', replacement: expect.objectContaining({ expectedRevision: 3, before: rotation.before, after: rotation.after }) }) });
});

test('stale revision disables saving until the user discards the draft and reloads', async () => {
  invoke.mockImplementation((name: string) => {
    if (name === 'record_tire_rotation') return Promise.reject({ code: 'REVISION_CONFLICT' });
    if (name === 'tire_assignments') return Promise.resolve({ vehicleId: 'v', revision: 3, assignments });
    if (name === 'tire_rotations') return Promise.resolve([]);
    if (name === 'list_components') return Promise.resolve({ components: assignments.map((item, index) => ({ component: { vehicleComponentId: item.vehicleComponentId }, definition: { displayName: `Pneu ${'ABCD'[index]}` } })) });
    return Promise.resolve({ audits: [] });
  });
  render(<TireRotations {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Novo rodízio' }));
  fireEvent.change(screen.getByLabelText('Dianteira esquerda'), { target: { value: 't1' } });
  fireEvent.change(screen.getByLabelText('Dianteira direita'), { target: { value: 't0' } });
  fireEvent.change(screen.getByLabelText('Data do rodízio'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do rodízio'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar rodízio' }));
  expect((await screen.findByRole('alert')).textContent).toContain('alterado');
  expect((screen.getByRole('button', { name: 'Salvar rodízio' }) as HTMLButtonElement).closest('fieldset')?.disabled).toBe(true);
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar posições' }));
  expect((screen.getByLabelText('Quilometragem do rodízio') as HTMLInputElement).value).toBe('120');
});
