import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import App from '../src/App';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

beforeEach(() => invoke.mockReset());

test('renders an empty catalog after initialization', async () => {
  invoke.mockResolvedValue({ templates: [] });
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Nenhum modelo disponível por enquanto' })).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith('list_vehicle_templates', { request: {} });
});

test('shows a failure and retries initialization', async () => {
  invoke.mockRejectedValueOnce({ code: 'STORAGE_ERROR', field: null, message: 'error' }).mockResolvedValueOnce({ templates: [] });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Nenhum modelo disponível por enquanto' })).toBeTruthy());
});
