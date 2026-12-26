import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/App';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

beforeEach(() => { invoke.mockReset(); });
afterEach(cleanup);

test('shows backup metadata, cancellation and actionable failures', async () => {
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: false } : name === 'list_vehicles' ? { vehicles: [] } : { templates: [] }));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Configurações' }));
  const button = screen.getByRole('button', { name: 'Exportar cópia' });
  invoke.mockResolvedValueOnce({ destination: '/chosen/backup.sqlite3', schemaVersion: 4, exportedAt: '2026-01-01T00:00:00Z' });
  fireEvent.click(button);
  expect(await screen.findByText(/\/chosen\/backup.sqlite3 · versão 4/)).toBeTruthy();
  invoke.mockResolvedValueOnce(null);
  fireEvent.click(button);
  expect(await screen.findByText('Exportação cancelada.')).toBeTruthy();
  invoke.mockRejectedValueOnce({ message: 'Escolha outro nome ou local.' });
  fireEvent.click(button);
  expect(await screen.findByText('Não foi possível exportar a cópia. Verifique o local e tente novamente.')).toBeTruthy();
});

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
  expect(await screen.findByText(/Demonstração: dados fictícios/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Modelo'), { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText('Perfil de uso'), { target: { value: 'NORMAL' } });
  fireEvent.change(screen.getByLabelText('Apelido'), { target: { value: 'Meu carro' } });
  fireEvent.change(screen.getByLabelText('Quilometragem atual'), { target: { value: '100' } });
  fireEvent.change(screen.getByLabelText('Data da leitura'), { target: { value: '2024-01-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar veículo' }));
  expect(invoke).toHaveBeenCalledWith('create_vehicle', expect.objectContaining({ request: expect.objectContaining({ usageProfile: 'NORMAL' }) }));
  fireEvent.click(await screen.findByRole('button', { name: 'Registrar leitura' }));
  const readingForm = within(screen.getByRole('button', { name: 'Salvar leitura' }).closest('form')!);
  fireEvent.change(readingForm.getByLabelText('Quilometragem'), { target: { value: '120' } });
  fireEvent.change(readingForm.getByLabelText('Data da leitura'), { target: { value: '2024-02-01' } });
  fireEvent.click(readingForm.getByRole('button', { name: 'Salvar leitura' }));
  expect(await screen.findByText(/120 km/)).toBeTruthy();
});

test('clears reading drafts when switching vehicles or cancelling', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const template = { templateId: 'fictional', version: 1, make: 'Fictício', model: 'Demonstração', modelYear: 2000, engine: 'Motor', body: 'Carroceria', market: 'Brasil', variant: 'Padrão', assetId: null, reviewStatus: 'DRAFT' };
  const makeVehicle = (vehicleId: string, nickname: string) => ({ vehicle: { vehicleId, nickname, templateId: 'fictional', templateVersion: 1, usageProfile: 'NORMAL', createdAt: '2024-01-01T00:00:00Z', revision: 0 }, template, latestKm: 100, readingDate: '2024-01-01', componentCounts: { total: 1, tracked: 0, due: 0, unknown: 1 } });
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: true } : name === 'list_vehicles' ? { vehicles: [makeVehicle('v1', 'Primeiro'), makeVehicle('v2', 'Segundo')] } : { templates: [] }));
  render(<App />);
  const buttons = await screen.findAllByRole('button', { name: 'Registrar leitura' });
  fireEvent.click(buttons[0]);
  const readingForm = within(screen.getByRole('button', { name: 'Salvar leitura' }).closest('form')!);
  fireEvent.change(readingForm.getByLabelText('Data da leitura'), { target: { value: '2024-02-01' } });
  fireEvent.change(readingForm.getByLabelText('Quilometragem'), { target: { value: '120' } });
  fireEvent.click(buttons[1]);
  expect(screen.getByText(/Segundo · Fictício Demonstração/)).toBeTruthy();
  expect((readingForm.getByLabelText('Data da leitura') as HTMLInputElement).value).toBe('');
  expect((readingForm.getByLabelText('Quilometragem') as HTMLInputElement).value).toBe('');
  fireEvent.change(readingForm.getByLabelText('Quilometragem'), { target: { value: '130' } });
  fireEvent.click(readingForm.getByRole('button', { name: 'Cancelar' }));
  fireEvent.click(buttons[1]);
  const reopenedForm = within(screen.getByRole('button', { name: 'Salvar leitura' }).closest('form')!);
  expect((reopenedForm.getByLabelText('Quilometragem') as HTMLInputElement).value).toBe('');
  expect((reopenedForm.getByLabelText('Data da leitura') as HTMLInputElement).value).toBe('');
  vi.restoreAllMocks();
});

test('distinguishes production templates and shows the full selected identity', async () => {
  const template = { templateId: 'one', version: 1, make: 'Marca', model: 'Modelo', modelYear: 2020, engine: 'Motor A', body: 'Sedã', market: 'Brasil', variant: 'Padrão', assetId: null, reviewStatus: 'VERIFIED' };
  const other = { ...template, templateId: 'two', engine: 'Motor B', body: 'Hatch', market: 'Argentina' };
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: false } : name === 'list_vehicles' ? { vehicles: [] } : { templates: [template, other] }));
  render(<App />);
  const select = await screen.findByLabelText('Modelo');
  expect(screen.getByRole('option', { name: /Motor A · Sedã · Brasil/ })).toBeTruthy();
  expect(screen.getByRole('option', { name: /Motor B · Hatch · Argentina/ })).toBeTruthy();
  fireEvent.change(select, { target: { value: '1' } });
  expect(screen.getByText('Marca Modelo 2020 · Padrão · Motor B · Hatch · Argentina', { selector: 'p' })).toBeTruthy();
});


test('persists local display and motion preferences across restart', async () => {
  localStorage.clear();
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: false } : name === 'list_vehicles' ? { vehicles: [] } : { templates: [] }));
  const app = render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Configurações' }));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Configurações' }));
  fireEvent.change(screen.getByLabelText('Movimento'), { target: { value: 'reduce' } });
  fireEvent.change(screen.getByLabelText('Espaçamento'), { target: { value: 'compact' } });
  expect(document.querySelector('main')?.getAttribute('data-reduced-motion')).toBe('true');
  app.unmount();
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Configurações' }));
  expect((screen.getByLabelText('Movimento') as HTMLSelectElement).value).toBe('reduce');
  expect((screen.getByLabelText('Espaçamento') as HTMLSelectElement).value).toBe('compact');
  localStorage.clear();
});

test('explains the isolated demo in an empty garage', async () => {
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: false } : name === 'list_vehicles' ? { vehicles: [] } : { templates: [] }));
  render(<App />);
  expect(await screen.findByText('gear-life --demo')).toBeTruthy();
});

test('follows system reduced motion by default', async () => {
  localStorage.clear();
  const original = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) });
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: false } : name === 'list_vehicles' ? { vehicles: [] } : { templates: [] }));
  render(<App />);
  await screen.findByRole('button', { name: 'Configurações' });
  expect(document.querySelector('main')?.getAttribute('data-reduced-motion')).toBe('true');
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: original });
});

test.each([
  ['BACKUP_EXISTS', 'O arquivo já existe. Escolha outro nome ou local.'],
  ['BACKUP_BUSY', 'Conclua as alterações pendentes e tente novamente.'],
  ['BACKUP_DESTINATION', 'Não foi possível gravar no local escolhido. Verifique o acesso e o espaço disponível.'],
  ['BACKUP_INVALID', 'Não foi possível criar ou validar a cópia. Tente novamente.'],
  ['BACKUP_PICKER', 'Não foi possível abrir o seletor de arquivos. Verifique o ambiente gráfico e tente novamente.'],
])('offers recovery guidance for %s', async (code, guidance) => {
  invoke.mockImplementation((name: string) => name === 'export_backup' ? Promise.reject({ code }) : Promise.resolve(name === 'environment' ? { demo: false } : name === 'list_vehicles' ? { vehicles: [] } : { templates: [] }));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Configurações' }));
  fireEvent.click(screen.getByRole('button', { name: 'Exportar cópia' }));
  expect(await screen.findByText(guidance)).toBeTruthy();
});

test('rejects empty registration without issuing a create command', async () => {
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: false } : name === 'list_vehicles' ? { vehicles: [] } : { templates: [{ templateId: 't', version: 1, make: 'A', model: 'B', modelYear: 2020, variant: 'C', engine: 'D', body: 'E', market: 'BR' }] }));
  render(<App />);
  const form = (await screen.findByRole('button', { name: 'Adicionar veículo' })).closest('form')!;
  fireEvent.submit(form);
  expect(screen.getByRole('alert').textContent).toContain('Informe um modelo');
  expect(invoke.mock.calls.some(([name]) => name === 'create_vehicle')).toBe(false);
  fireEvent.change(within(form).getByLabelText('Modelo'), { target: { value: '0' } });
  fireEvent.submit(form);
  expect(invoke.mock.calls.some(([name]) => name === 'create_vehicle')).toBe(false);
});

test('labels the Uno as illustrative in demo registration and garage', async () => {
  const template = { templateId: 'synthetic-uno-mille-fire-2003', version: 1, make: 'Fiat', model: 'Uno', modelYear: 2003, engine: 'Ilustrativo', body: 'Ilustrativo', market: 'Demonstração', variant: 'Ilustrativo', assetId: 'illustrative-uno-mille-fire-2003', reviewStatus: 'DRAFT' };
  const vehicle = { vehicle: { vehicleId: 'uno', nickname: 'Meu Uno', templateId: template.templateId, templateVersion: 1, usageProfile: 'NORMAL', createdAt: '2024-01-01T00:00:00Z', revision: 0 }, template, latestKm: 100, readingDate: '2024-01-01', componentCounts: { total: 6, tracked: 0, due: 0, unknown: 6 } };
  invoke.mockImplementation((name: string) => Promise.resolve(name === 'environment' ? { demo: true } : name === 'list_vehicles' ? { vehicles: [vehicle] } : { templates: [template] }));
  render(<App />);
  expect(await screen.findByRole('option', { name: 'Fiat Uno · modelo ilustrativo fictício' })).toBeTruthy();
  expect(screen.getAllByText('Fiat Uno · modelo ilustrativo fictício')).toHaveLength(2);
  expect(screen.getByText(/Demonstração: dados fictícios, sem aplicação veicular verificada/)).toBeTruthy();
});
