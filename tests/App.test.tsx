import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import App from '../src/App';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

beforeEach(() => invoke.mockReset());

test('renders an empty catalog after initialization', async () => {
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: false } : name === 'list_vehicles' ? { vehicles: [] } : { templates: [] }));
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Nenhum modelo disponível por enquanto' })).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith('list_vehicle_templates', { request: {} });
});

test('shows a failure and retries initialization', async () => {
  invoke.mockImplementationOnce(() => Promise.reject({ code: 'STORAGE_ERROR' })).mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: false } : name === 'list_vehicles' ? { vehicles: [] } : { templates: [] }));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Nenhum modelo disponível por enquanto' })).toBeTruthy());
});

test('creates a fictional vehicle and records a reading', async () => {
  const template = { templateId: 'fictional', version: 1, make: 'Fictício', model: 'Demonstração', modelYear: 2000, engine: 'Motor', body: 'Carroceria', market: 'Brasil', variant: 'Padrão', assetId: null, reviewStatus: 'DRAFT' };
  const vehicle = { vehicle: { vehicleId: 'v1', nickname: 'Meu carro', templateId: 'fictional', templateVersion: 1, usageProfile: 'NORMAL', createdAt: '2024-01-01T00:00:00Z', revision: 0 }, template, latestKm: 100, readingDate: '2024-01-01', componentCounts: { total: 1, tracked: 0, due: 0, unknown: 1 } };
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return Promise.resolve({ vehicles: [] });
    if (name === 'create_vehicle') return Promise.resolve({ vehicle });
    if (name === 'record_odometer') return Promise.resolve({ vehicle: { ...vehicle, latestKm: 120, readingDate: '2024-02-01' } });
    return Promise.reject();
  });
  render(<App />);
  expect(await screen.findByText(/dados fictícios/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Modelo'), { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText('Apelido'), { target: { value: 'Meu carro' } });
  fireEvent.change(screen.getByLabelText('Quilometragem atual'), { target: { value: '100' } });
  fireEvent.change(screen.getByLabelText('Data da leitura'), { target: { value: '2024-01-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar veículo' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Registrar leitura' }));
  fireEvent.change(screen.getByLabelText('Quilometragem'), { target: { value: '120' } });
  fireEvent.change(screen.getAllByLabelText('Data da leitura')[0], { target: { value: '2024-02-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar leitura' }));
  expect(await screen.findByText(/120 km/)).toBeTruthy();
});
