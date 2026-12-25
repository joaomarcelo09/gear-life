import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import App from '../src/App';

test('renders the empty shell without vehicle records', () => {
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Nenhum veículo por enquanto' })).toBeTruthy();
  expect(screen.getByText(/está sendo preparado/)).toBeTruthy();
  expect(screen.queryByRole('list')).toBeNull();
});
