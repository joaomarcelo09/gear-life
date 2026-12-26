import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { compatibleMeasurements, MeasurementDetails, measurementDraft, parseMeasurement } from '../src/Measurement';
import type { Measurement } from '../src/commands';

afterEach(cleanup);
const reading: Measurement = { testName: 'Test', method: 'Method', value: 1.5, unit: 'u', conditions: 'Ambient', evidenceReference: 'report', confidence: 'UNKNOWN', group: 'group', fillPeriod: 'fill', additions: 'none' };

test('preserves unknown evidence and reported confidence', () => {
  render(<MeasurementDetails measurement={{ ...reading, evidenceReference: null }} />);
  expect(screen.getByText(/Evidência informada pelo usuário: Desconhecida/).textContent).toContain('Confiança informada: Desconhecida');
  expect(parseMeasurement(measurementDraft(reading))).toEqual(reading);
});

test('requires compatible method, conditions and explicit history boundaries', () => {
  expect(compatibleMeasurements(reading, { ...reading, value: 2 })).toBe(true);
  expect(compatibleMeasurements(reading, { ...reading, additions: 'Nenhuma' })).toBe(true);
  for (const change of [{ method: 'other' }, { unit: 'other' }, { conditions: 'other' }, { fillPeriod: 'other' }, { additions: 'water' }, { group: null }]) expect(compatibleMeasurements(reading, { ...reading, ...change })).toBe(false);
  for (const additions of ['water', 'unknown', null]) expect(compatibleMeasurements({ ...reading, additions }, { ...reading, additions })).toBe(false);
});

test('rejects incomplete measurements and allows text-only findings', () => {
  const blank = measurementDraft();
  expect(parseMeasurement(blank)).toBeNull();
  expect(() => parseMeasurement({ ...blank, testName: 'Test' })).toThrow();
});
