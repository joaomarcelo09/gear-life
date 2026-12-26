import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/App';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

beforeEach(() => { invoke.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  const template = { templateId: 'fictional', version: 1, make: 'Fictício', model: 'Demonstração', modelYear: 2000, engine: 'Motor', body: 'Carroceria', market: 'Brasil', variant: 'Padrão', assetId: null, reviewStatus: 'DRAFT' };
  const makeVehicle = (vehicleId: string, nickname: string) => ({ vehicle: { vehicleId, nickname, templateId: 'fictional', templateVersion: 1, usageProfile: 'NORMAL', createdAt: '2024-01-01T00:00:00Z', revision: 0 }, template, latestKm: 100, readingDate: '2024-01-01', componentCounts: { total: 1, tracked: 0, due: 0, unknown: 1 } });

import {act} from '@testing-library/react';
test.each(['reading first', 'refresh first', 'new vehicle'])('workspace garage refresh preserves both vehicles: %s', async order => {
  let finish: (value: unknown) => void = () => {};
  const pending = new Promise(resolve => { finish = resolve; });
  let finishReading: (value: unknown) => void = () => {};
  const reading = new Promise(resolve => { finishReading = resolve; });
  let garageCalls = 0;
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return ++garageCalls === 1 ? Promise.resolve({ vehicles: [makeVehicle('v1', 'Primeiro'), makeVehicle('v2', 'Segundo')] }) : pending;
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { system: 'Motor', displayName: 'Motor', position: null } }] });
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [], counts: makeVehicle('v1', 'Primeiro').componentCounts });
    if (name === 'list_maintenance_history') return Promise.resolve({ entries: [], totals: { eventCount: 0, eventsWithCost: 0, costCents: 0 } });
    if (name === 'record_odometer') return reading;
    if (name === 'create_vehicle') return Promise.resolve({ vehicle: { ...makeVehicle('v3', 'Terceiro'), latestKm: 300 } });
    return Promise.resolve({});
  });
  render(<App />);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Explorar componentes' }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Motor · Sem posição' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-02-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect(garageCalls).toBe(2));
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  if (order === 'new vehicle') {
    const form = screen.getByRole('button', { name: 'Adicionar veículo' }).closest('form')!;
    fireEvent.change(within(form).getByLabelText('Modelo'), { target: { value: '0' } });
    fireEvent.change(within(form).getByLabelText('Perfil de uso'), { target: { value: 'NORMAL' } });
    fireEvent.change(within(form).getByLabelText('Apelido'), { target: { value: 'Terceiro' } });
    fireEvent.change(within(form).getByLabelText('Quilometragem atual'), { target: { value: '300' } });
    fireEvent.change(within(form).getByLabelText('Data da leitura'), { target: { value: '2024-03-01' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Adicionar veículo' }));
    await screen.findByText(/300 km/);
    await act(async () => { finish({ vehicles: [{ ...makeVehicle('v1', 'Primeiro'), latestKm: 120 }, makeVehicle('v2', 'Segundo')] }); await pending; });
    expect(screen.getByText(/120 km/)).toBeTruthy();
    expect(screen.getByText(/300 km/)).toBeTruthy();
    return;
  }
  fireEvent.click(screen.getAllByRole('button', { name: 'Registrar leitura' })[1]);
  fireEvent.change(within(screen.getByRole('button', { name: 'Salvar leitura' }).closest('form')!).getByLabelText('Data da leitura'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar leitura' }));
  const finishGarage = async () => { await act(async () => { finish({ vehicles: [{ ...makeVehicle('v1', 'Primeiro'), latestKm: 120 }, makeVehicle('v2', 'Segundo')] }); await pending; }); };
  const finishOdometer = async () => { await act(async () => { finishReading({ vehicle: { ...makeVehicle('v2', 'Segundo'), latestKm: 200 } }); await reading; }); };
  if (order === 'reading first') { await finishOdometer(); await finishGarage(); }
  else { await finishGarage(); await finishOdometer(); }
  expect(screen.getByText(/120 km/)).toBeTruthy();
  expect(screen.getByText(/200 km/)).toBeTruthy();
});
function records(id:string){return {readings:[{readingId:id+"-read",vehicleId:id,readingDate:"2024-02-11",km:id==="v1"?54321:98765,createdAt:"2024-02-11T00:00:00Z",revision:0}],audits:[],actions:[]}}

test('history and maintenance refresh survive unavailable tire assignments', async () => {
  const uno = { ...makeVehicle('v1', 'Uno'), vehicle: { ...makeVehicle('v1', 'Uno').vehicle, templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 2 } };
  const parts = [{ component: { vehicleComponentId: 'tire' }, definition: { componentDefinitionId: 'synthetic-uno-tire-a', displayName: 'Pneu A', position: 'FL', system: 'Pneus' } }, { component: { vehicleComponentId: 'steering' }, definition: { componentDefinitionId: 'steering', displayName: 'Direção', position: null, system: 'Direção' } }];
  const action = { actionId: 'a', eventId: 'e', vehicleComponentId: 'steering', type: 'INSPECTION', findings: 'Verificada', baselinePrecision: 'EXACT', ruleId: null, ruleVersion: null };
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return Promise.resolve({ vehicles: [uno] });
    if (name === 'tire_assignments') return Promise.reject(new Error('offline'));
    if (name === 'tire_rotations') return Promise.resolve([]);
    if (name === 'list_components') return Promise.resolve({ components: parts });
    if (name === 'correction_records') return Promise.resolve({ ...records('v1'), actions: [{ action, revision: 0 }] });
    if (name === 'list_maintenance_history') return Promise.resolve({ entries: [{ event: { eventId: 'e', serviceDate: '2024-02-01', km: 100, costCents: null, revision: 0 }, actions: [action] }] });
    return Promise.resolve({});
  });
  render(<App />);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Registros e correções' }))[0]);
  expect((await screen.findByRole('alert')).textContent).toContain('Posições dos pneus indisponíveis');
  expect(screen.getByText(/Constatações: Verificada/)).toBeTruthy();
  expect(within(screen.getByLabelText('Componente da ação')).getByRole('option', { name: 'Pneu A · Pneus' }).getAttribute('value')).toBe('tire');
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'steering' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect(await screen.findByText('Manutenção salva.')).toBeTruthy();
  expect(screen.getByText(/Constatações: Verificada/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Corrigir ação' })).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('Posições dos pneus indisponíveis');
});

test.each(['success', 'rejection'])('pending registration fields stay protected on %s', async outcome => {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise((done, fail) => { resolve = done; reject = fail; });
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return Promise.resolve({ vehicles: [] });
    if (name === 'create_vehicle') return pending;
    return Promise.resolve({});
  });
  render(<App />);
  const form = (await screen.findByRole('button', { name: 'Adicionar veículo' })).closest('form')!;
  const fields = within(form);
  fireEvent.change(fields.getByLabelText('Modelo'), { target: { value: '0' } });
  fireEvent.change(fields.getByLabelText('Perfil de uso'), { target: { value: 'NORMAL' } });
  fireEvent.change(fields.getByLabelText('Apelido'), { target: { value: 'Primeiro' } });
  fireEvent.change(fields.getByLabelText('Quilometragem atual'), { target: { value: '100' } });
  fireEvent.change(fields.getByLabelText('Data da leitura'), { target: { value: '2024-01-01' } });
  fireEvent.submit(form);
  for (const name of ['Modelo', 'Perfil de uso', 'Apelido', 'Quilometragem atual', 'Data da leitura']) expect(fields.getByLabelText(name).closest('fieldset')?.disabled).toBe(true);
  if (outcome === 'success') await act(async () => { resolve({ vehicle: makeVehicle('v1', 'Primeiro') }); await pending; });
  else await act(async () => { reject(new Error('offline')); await pending.catch(() => {}); });
  expect((fields.getByLabelText('Apelido') as HTMLInputElement).value).toBe(outcome === 'success' ? '' : 'Primeiro');
  if (outcome === 'rejection') expect((fields.getByLabelText('Quilometragem atual') as HTMLInputElement).value).toBe('100');
});

test.each(['success', 'rejection'])('pending reading fields and rejected draft remain protected on %s', async outcome => {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise((done, fail) => { resolve = done; reject = fail; });
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return Promise.resolve({ vehicles: [makeVehicle('v1', 'Primeiro'), makeVehicle('v2', 'Segundo')] });
    if (name === 'record_odometer') return pending;
    return Promise.resolve({});
  });
  render(<App />);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Registrar leitura' }))[0]);
  const form = screen.getByRole('button', { name: 'Salvar leitura' }).closest('form')!;
  fireEvent.change(within(form).getByLabelText('Data da leitura'), { target: { value: '2024-03-01' } });
  fireEvent.change(within(form).getByLabelText('Quilometragem'), { target: { value: '200' } });
  fireEvent.submit(form);
  expect(within(form).getByLabelText('Quilometragem').closest('fieldset')?.disabled).toBe(true);
  expect(within(form).getByLabelText('Data da leitura').closest('fieldset')?.disabled).toBe(true);
  if (outcome === 'success') await act(async () => { resolve({ vehicle: makeVehicle('v1', 'Primeiro') }); await pending; });
  else {
    await act(async () => { reject(new Error('offline')); await pending.catch(() => {}); });
    expect((within(form).getByLabelText('Quilometragem') as HTMLInputElement).value).toBe('200');
    expect((within(form).getByLabelText('Data da leitura') as HTMLInputElement).value).toBe('2024-03-01');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getAllByRole('button', { name: 'Registrar leitura' })[1]);
    expect(confirm).toHaveBeenCalled();
    expect((within(form).getByLabelText('Quilometragem') as HTMLInputElement).value).toBe('200');
  }
});
function desktop(load:(id:string)=>any){
 invoke.mockImplementation((name:string,p:any)=>{
 const id=p.request.vehicleId;
 if(name==='environment')return Promise.resolve({demo:true});
 if(name==='list_vehicle_templates')return Promise.resolve({templates:[template]});
 if(name==='list_vehicles')return Promise.resolve({vehicles:[makeVehicle("v1","Primeiro"),makeVehicle("v2","Segundo")]});
 if(name==='list_maintenance_history')return Promise.resolve({entries:[],totals:{eventCount:0,eventsWithCost:0,costCents:0}});
 if(name==='list_components')return Promise.resolve({components:[]});
 if(name==='correction_records')return load(id);
 return Promise.resolve({});
 });render(<App/>);
}
test("failed second load never offers corrections for first vehicle",async()=>{
 desktop((id:string)=>id==="v1"?Promise.resolve(records(id)):Promise.reject({code:'STORAGE_ERROR'}));
 const buttons=await screen.findAllByRole("button",{name:/Registros e correções/i});fireEvent.click(buttons[0]);
 await screen.findByRole("button",{name:/^Corrigir$/i});
 fireEvent.click(buttons[1]);await screen.findByRole("alert");
 expect(screen.queryAllByRole("button",{name:/^Corrigir$/i})).toHaveLength(0);
});
test("slow first load cannot replace second vehicle",async()=>{
 let accept:(v:any)=>void=()=>{};const waiting=new Promise(res=>{accept=res});
 desktop((id:string)=>id==="v1"?waiting:Promise.resolve(records(id)));
 const buttons=await screen.findAllByRole("button",{name:/Registros e correções/i});
 fireEvent.click(buttons[0]);fireEvent.click(buttons[1]);await screen.findByText(/98.?765/);
 await act(async()=>{accept(records('v1'));await waiting;});
 expect(screen.queryByText(/54.?321/)).toBeNull();
 expect(screen.queryByText(/98.?765/)).toBeTruthy();
});


test('action editor submits the revision paired with displayed action values', async () => {
  const action = { actionId: 'a', eventId: 'e', vehicleComponentId: 'c', type: 'REPAIR', findings: 'new', baselinePrecision: 'EXACT', ruleId: null, ruleVersion: null };
  desktop(() => Promise.resolve({ ...records('v1'), actions: [{ action, revision: 2 }] }));
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return Promise.resolve({ vehicles: [makeVehicle('v1', 'Primeiro')] });
    if (name === 'correction_records') return Promise.resolve({ ...records('v1'), actions: [{ action, revision: 2 }] });
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { displayName: 'Motor' } }] });
    if (name === 'list_maintenance_history') return Promise.resolve({ entries: [{ event: { eventId: 'e', serviceDate: '2024-02-01', km: 100, costCents: null, revision: 0 }, actions: [{ ...action, findings: 'old' }] }] });
    if (name === 'correct_record') return Promise.reject({ code: 'REVISION_CONFLICT' });
    return Promise.resolve({});
  });
  fireEvent.click((await screen.findAllByRole('button', { name: /Registros e correções/i }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Corrigir ação' }));
  expect((within(screen.getByRole('button', { name: 'Salvar correção' }).closest('form')!).getByLabelText('Constatações') as HTMLInputElement).value).toBe('new');
  fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'ajuste' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('correct_record', expect.objectContaining({ request: expect.objectContaining({ expectedRevision: 2, replacementValues: expect.objectContaining({ findings: 'new' }) }) })));
});

test.each(['clear then transition', 'transition with details', 'untouched legacy'])('coolant correction preserves the intended water details: %s', async scenario => {
  const legacy = scenario === 'untouched legacy';
  const details = { operation: 'FULL_CHANGE', contents: legacy ? 'COOLANT_PRODUCT' : 'COOLANT_WATER_MIXTURE', product: 'Produto', productForm: legacy ? 'READY_TO_USE' : 'CONCENTRATE', concentrationPercent: null, concentrationBasis: null, waterType: legacy ? 'NOT_APPLICABLE' : 'TAP', waterDetails: 'Água anterior', amount: null, amountUnit: null, observations: null, evidenceReference: null, source: null, confidence: null };
  const action = { actionId: 'a', eventId: 'e', vehicleComponentId: 'c', type: 'FLUID_CHANGE', findings: null, baselinePrecision: 'UNKNOWN', ruleId: null, ruleVersion: null, fluidDetails: details };
  desktop(() => Promise.resolve({ ...records('v1'), actions: [{ action, revision: 0 }] }));
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return Promise.resolve({ vehicles: [makeVehicle('v1', 'Primeiro')] });
    if (name === 'correction_records') return Promise.resolve({ ...records('v1'), actions: [{ action, revision: 0 }] });
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { componentDefinitionId: 'synthetic-uno-coolant', displayName: 'Arrefecimento' } }] });
    if (name === 'list_maintenance_history') return Promise.resolve({ entries: [{ event: { eventId: 'e', serviceDate: '2024-02-01', km: 100, costCents: null, revision: 0 }, actions: [action] }] });
    if (name === 'correct_record') return Promise.reject({ code: 'REVISION_CONFLICT' });
    return Promise.resolve({});
  });
  fireEvent.click((await screen.findAllByRole('button', { name: /Registros e correções/i }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Corrigir ação' }));
  if (!legacy) {
    if (scenario === 'clear then transition') fireEvent.change(screen.getByLabelText('Detalhes da água ou diluente (opcional)'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Conteúdo informado'), { target: { value: 'COOLANT_PRODUCT' } });
    fireEvent.change(screen.getByLabelText('Forma do produto'), { target: { value: 'READY_TO_USE' } });
    expect(screen.queryByLabelText('Detalhes da água ou diluente (opcional)')).toBeNull();
  }
  fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'ajuste' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('correct_record', expect.objectContaining({ request: expect.objectContaining({ replacementValues: expect.objectContaining({ fluidDetails: expect.objectContaining({ contents: 'COOLANT_PRODUCT', productForm: 'READY_TO_USE', waterType: 'NOT_APPLICABLE', waterDetails: legacy ? 'Água anterior' : null }) }) }) })));
});

test('changing the correction component clears the old rule pair', async () => {
  const action = { actionId: 'a', eventId: 'e', vehicleComponentId: 'c', type: 'REPAIR', findings: null, baselinePrecision: 'EXACT', ruleId: 'old-rule', ruleVersion: 3 };
  desktop(() => Promise.resolve({ ...records('v1'), actions: [{ action, revision: 0 }] }));
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return Promise.resolve({ vehicles: [makeVehicle('v1', 'Primeiro')] });
    if (name === 'correction_records') return Promise.resolve({ ...records('v1'), actions: [{ action, revision: 0 }] });
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { displayName: 'Motor' } }, { component: { vehicleComponentId: 'd' }, definition: { displayName: 'Freio' } }] });
    if (name === 'list_maintenance_history') return Promise.resolve({ entries: [{ event: { eventId: 'e', serviceDate: '2024-02-01', km: 100, costCents: null, revision: 0 }, actions: [action] }] });
    if (name === 'correct_record') return Promise.reject({ code: 'REVISION_CONFLICT' });
    return Promise.resolve({});
  });
  fireEvent.click((await screen.findAllByRole('button', { name: /Registros e correções/i }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Corrigir ação' }));
  fireEvent.change(screen.getByLabelText('Componente'), { target: { value: 'd' } });
  fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'ajuste' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('correct_record', expect.objectContaining({ request: expect.objectContaining({ replacementValues: expect.objectContaining({ vehicleComponentId: 'd', ruleId: null, ruleVersion: null }) }) })));
});

test('audit renders free text literally, including inherited property names', async () => {
  desktop(() => Promise.resolve({ ...records('v1'), audits: [{ auditId: 'audit', entityType: 'MAINTENANCE_EVENT', priorRevision: 0, newRevision: 1, priorValues: { notes: 'REPAIR' }, newValues: { notes: '__proto__' }, reason: 'teste', correctedAt: '2024-01-01' }] }));
  fireEvent.click((await screen.findAllByRole('button', { name: /Registros e correções/i }))[0]);
  expect(await screen.findByText('Observações: REPAIR')).toBeTruthy();
  expect(screen.getByText('Observações: __proto__')).toBeTruthy();
});

test('blank mileage is rejected and a committed correction is closed when refresh fails', async () => {
  let correctionSaved = false;
  desktop(() => Promise.resolve(records('v1')));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'list_vehicles' && correctionSaved) return Promise.reject({ code: 'STORAGE_ERROR' });
    if (name === 'correct_record') return original(name, p).then((result: unknown) => {
      correctionSaved = true;
      return result;
    });
    return original(name, p);
  });
  fireEvent.click((await screen.findAllByRole('button', { name: /Registros e correções/i }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: /^Corrigir$/i }));
  fireEvent.change(screen.getByLabelText('Quilometragem'), { target: { value: '   ' } });
  fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'ajuste' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  expect(screen.getByRole('alert').textContent).toContain('Informe números inteiros válidos');
  expect(invoke.mock.calls.filter(([name]) => name === 'correct_record')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Quilometragem'), { target: { value: ' 123 ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Correção salva, mas não foi possível atualizar a garagem'));
  expect(screen.queryByRole('button', { name: 'Salvar correção' })).toBeNull();
  expect(invoke).toHaveBeenCalledWith('correct_record', expect.objectContaining({ request: expect.objectContaining({ replacementValues: expect.objectContaining({ km: 123 }) }) }));
});

test('whitespace optional cost is submitted as null', async () => {
  desktop(() => Promise.resolve(records('v1')));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'list_maintenance_history') return Promise.resolve({ entries: [{ event: { eventId: 'e', serviceDate: '2024-02-01', km: 100, costCents: 0, notes: null, evidenceReference: null, revision: 0 }, actions: [] }] });
    if (name === 'correct_record') return Promise.reject({ code: 'REVISION_CONFLICT' });
    return original(name, p);
  });
  fireEvent.click((await screen.findAllByRole('button', { name: /Registros e correções/i }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Corrigir manutenção' }));
  fireEvent.change(screen.getByLabelText(/Custo em centavos/), { target: { value: '  ' } });
  fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'ajuste' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('correct_record', expect.objectContaining({ request: expect.objectContaining({ replacementValues: expect.objectContaining({ costCents: null }) }) })));
});

test('vehicle selection is locked while a maintenance save is pending', async () => {
  let finish: (value: unknown) => void = () => {};
  const pending = new Promise(resolve => { finish = resolve; });
  desktop(() => Promise.resolve(records('v1')));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { displayName: 'Exemplo' } }] });
    if (name === 'record_maintenance') return pending;
    return original(name, p);
  });
  const buttons = await screen.findAllByRole('button', { name: 'Registros e correções' });
  fireEvent.click(buttons[0]);
  fireEvent.change(await screen.findByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'c' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await waitFor(() => expect((buttons[1] as HTMLButtonElement).disabled).toBe(true));
  expect(invoke).toHaveBeenCalledWith('record_maintenance', expect.objectContaining({ request: expect.objectContaining({ vehicleId: 'v1' }) }));
  await act(async () => { finish({}); await pending; });
});

test('retry after a saved maintenance refreshes garage without another write', async () => {
  let saved = false;
  let failRefresh = true;
  desktop(() => Promise.resolve(records('v1')));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { displayName: 'Exemplo' } }] });
    if (name === 'record_maintenance') { saved = true; return Promise.resolve({}); }
    if (name === 'list_vehicles' && saved) {
      if (failRefresh) return Promise.reject({ code: 'STORAGE_ERROR' });
      return Promise.resolve({ vehicles: [{ ...makeVehicle('v1', 'Primeiro'), latestKm: 120 }] });
    }
    return original(name, p);
  });
  fireEvent.click((await screen.findAllByRole('button', { name: 'Registros e correções' }))[0]);
  fireEvent.change(await screen.findByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'c' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await screen.findByText(/Manutenção salva, mas não foi possível atualizar/);
  expect((screen.getByLabelText('Quilometragem do serviço') as HTMLInputElement).value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar registros' }));
  await screen.findByText('Não foi possível atualizar os registros e a garagem.');
  expect(screen.getByText(/Manutenção salva, mas não foi possível atualizar/)).toBeTruthy();
  failRefresh = false;
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar registros' }));
  await screen.findByText(/120 km/);
  await waitFor(() => expect(screen.queryByText(/Manutenção salva, mas não foi possível atualizar/)).toBeNull());
  expect(screen.getByText('Manutenção salva.')).toBeTruthy();
  expect(invoke.mock.calls.filter(([name]) => name === 'record_maintenance')).toHaveLength(1);
});

test('refresh after a revision conflict closes the stale editor and preserves the maintenance draft', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  let revision = 0;
  desktop(() => Promise.resolve({ ...records('v1'), readings: [{ ...records('v1').readings[0], revision, km: revision ? 54322 : 54321 }] }));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { displayName: 'Exemplo' } }] });
    if (name === 'correct_record') { revision = 1; return Promise.reject({ code: 'REVISION_CONFLICT' }); }
    return original(name, p);
  });
  fireEvent.click((await screen.findAllByRole('button', { name: 'Registros e correções' }))[0]);
  fireEvent.change(await screen.findByLabelText('Observações'), { target: { value: 'rascunho' } });
  fireEvent.click(screen.getByRole('button', { name: /^Corrigir$/ }));
  fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'ajuste' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  await screen.findByText(/O registro foi alterado/);
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar registros' }));
  await screen.findByText('Registros e garagem atualizados.');
  expect(screen.queryByRole('button', { name: 'Salvar correção' })).toBeNull();
  expect((screen.getByLabelText('Observações') as HTMLTextAreaElement).value).toBe('rascunho');
  fireEvent.click(screen.getByRole('button', { name: /^Corrigir$/ }));
  expect((screen.getByLabelText('Quilometragem') as HTMLInputElement).value).toBe('54322');
  fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'novo ajuste' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith('correct_record', expect.objectContaining({ request: expect.objectContaining({ expectedRevision: 1, replacementValues: expect.objectContaining({ km: 54322 }) }) })));
});

test('history shows service details and Brazilian currency without editing', async () => {
  desktop(() => Promise.resolve({ ...records('v1'), actions: [{ action: { actionId: 'a', eventId: 'e', vehicleComponentId: 'c', type: 'INSPECTION', findings: 'observado', baselinePrecision: 'EXACT' }, revision: 0 }] }));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { displayName: 'Exemplo' } }] });
    if (name === 'list_maintenance_history') return Promise.resolve({ entries: [{ event: { eventId: 'e', serviceDate: '2024-02-01', km: 100, costCents: 123456, notes: 'nota', evidenceReference: 'recibo', revision: 0 }, actions: [{ actionId: 'a', eventId: 'e', vehicleComponentId: 'c', type: 'INSPECTION', findings: 'observado', baselinePrecision: 'EXACT', ruleId: null, ruleVersion: null }] }] });
    return original(name, p);
  });
  fireEvent.click((await screen.findAllByRole('button', { name: 'Registros e correções' }))[0]);
  expect(await screen.findByText('Observações: nota')).toBeTruthy();
  expect(screen.getByText('Comprovante: recibo')).toBeTruthy();
  expect(screen.getByText(/Constatações: observado/)).toBeTruthy();
  expect(screen.getByText(/Precisão: Exata/)).toBeTruthy();
  expect(screen.getAllByText(/1\.234,56/).length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText('Filtrar tipo'), { target: { value: 'REPAIR' } });
  expect(screen.queryByText(/Constatações: observado/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Filtrar tipo'), { target: { value: 'INSPECTION' } });
  expect(screen.getByText(/Constatações: observado/)).toBeTruthy();
});


test('refreshes projections after a committed service even when garage refresh fails', async () => {
  let saved = false;
  desktop(() => Promise.resolve({ ...records('v1'), baselines: [] }));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { displayName: 'Exemplo' } }] });
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [{ vehicleComponentId: 'c', asOfDate: '2024-03-01', trackingState: 'UNKNOWN', scheduleState: 'UNKNOWN', strategy: 'UNKNOWN', baseline: null, scheduleBaseline: null, evidenceClass: 'UNKNOWN', mileageIsStale: false, reference: null, userReference: null, source: null, latestReading: null, latestService: null, latestInspection: null, progress: saved ? 5 : 20, distanceRemainingKm: null, daysRemaining: null, dueDate: null, partialCoverage: false }] });
    if (name === 'record_maintenance') { saved = true; return Promise.resolve({}); }
    if (name === 'list_vehicles' && saved) return Promise.reject(new Error('offline'));
    return original(name, p);
  });
  fireEvent.click((await screen.findAllByRole('button', { name: 'Ver referências' }))[0]);
  expect(await screen.findByText('Progresso da referência: 20%')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Registros e correções' })[0]);
  fireEvent.change(await screen.findByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'c' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  expect(await screen.findByText(/Manutenção salva, mas não foi possível atualizar/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Referências' }));
  expect(await screen.findByText('Progresso da referência: 5%')).toBeTruthy();
});

test.each(['success', 'failure', 'maintenance rejection'])('workspace write guards its vehicle through settlement: %s', async outcome => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  let finishMaintenance!: (value: unknown) => void;
  let rejectMaintenance!: (reason: Error) => void;
  let finishGarage!: (value: unknown) => void;
  let finishReading!: (value: unknown) => void;
  let rejectReading!: (reason: Error) => void;
  const maintenance = new Promise((resolve, reject) => { finishMaintenance = resolve; rejectMaintenance = reject; });
  const garage = new Promise(resolve => { finishGarage = resolve; });
  const reading = new Promise((resolve, reject) => { finishReading = resolve; rejectReading = reject; });
  let garageCalls = 0;
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return ++garageCalls === 1 ? Promise.resolve({ vehicles: [makeVehicle('v1', 'Primeiro'), makeVehicle('v2', 'Segundo')] }) : garage;
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { system: 'Motor', displayName: 'Motor', position: null } }] });
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [], counts: makeVehicle('v1', 'Primeiro').componentCounts });
    if (name === 'list_maintenance_history') return Promise.resolve({ entries: [], totals: { eventCount: 0, eventsWithCost: 0, costCents: 0 } });
    if (name === 'record_maintenance') return maintenance;
    if (name === 'record_odometer') return reading;
    return Promise.resolve({});
  });
  render(<App />);
  const first = screen.findByRole('heading', { name: 'Primeiro' });
  const firstCard = (await first).closest('li')!;
  const secondCard = screen.getByRole('heading', { name: 'Segundo' }).closest('li')!;
  fireEvent.click(within(firstCard).getByRole('button', { name: 'Explorar componentes' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Motor · Sem posição' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-02-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  expect((within(firstCard).getByRole('button', { name: 'Registrar leitura' }) as HTMLButtonElement).disabled).toBe(true);
  expect((within(firstCard).getByRole('button', { name: 'Registros e correções' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(within(secondCard).getByRole('button', { name: 'Explorar componentes' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fechar explorador' }));
  expect((within(firstCard).getByRole('button', { name: 'Explorar componentes' }) as HTMLButtonElement).disabled).toBe(true);
  expect((within(secondCard).getByRole('button', { name: 'Registrar leitura' }) as HTMLButtonElement).disabled).toBe(false);
  if (outcome === 'maintenance rejection') {
    await act(async () => { rejectMaintenance(new Error('offline')); await maintenance.catch(() => {}); });
  } else {
    await act(async () => { finishMaintenance({}); await maintenance; });
    await waitFor(() => expect(garageCalls).toBe(2));
    expect((within(firstCard).getByRole('button', { name: 'Registrar leitura' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { finishGarage({ vehicles: [{ ...makeVehicle('v1', 'Primeiro'), latestKm: 120 }, makeVehicle('v2', 'Segundo')] }); await garage; });
    await waitFor(() => expect(within(firstCard).getByText(/120 km/)).toBeTruthy());
  }
  await waitFor(() => expect((within(firstCard).getByRole('button', { name: 'Registrar leitura' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(within(firstCard).getByRole('button', { name: 'Registrar leitura' }));
  const form = screen.getByRole('button', { name: 'Salvar leitura' }).closest('form')!;
  fireEvent.change(within(form).getByLabelText('Data da leitura'), { target: { value: '2024-03-01' } });
  fireEvent.change(within(form).getByLabelText('Quilometragem'), { target: { value: '200' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Salvar leitura' }));
  if (outcome === 'failure') {
    await act(async () => { rejectReading(new Error('offline')); await reading.catch(() => {}); });
    expect(within(firstCard).getByText(/120 km/)).toBeTruthy();
  } else {
    await act(async () => { finishReading({ vehicle: { ...makeVehicle('v1', 'Primeiro'), latestKm: 200 } }); await reading; });
    expect(within(firstCard).getByText(/200 km/)).toBeTruthy();
  }
});

test.each(['reading', 'correction'])('a pending %s blocks only its vehicle explorer until it settles', async kind => {
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return Promise.resolve({ vehicles: [makeVehicle('v1', 'Primeiro'), makeVehicle('v2', 'Segundo')] });
    if (name === 'correction_records') return Promise.resolve(records('v1'));
    if (name === 'list_components') return Promise.resolve({ components: [] });
    if (name === 'list_maintenance_history') return Promise.resolve({ entries: [], totals: { eventCount: 0, eventsWithCost: 0, costCents: 0 } });
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [], counts: makeVehicle('v1', 'Primeiro').componentCounts });
    if (name === 'record_odometer' || name === 'correct_record') return pending;
    return Promise.resolve({});
  });
  render(<App />);
  const first = (await screen.findByRole('heading', { name: 'Primeiro' })).closest('li')!;
  const second = screen.getByRole('heading', { name: 'Segundo' }).closest('li')!;
  if (kind === 'reading') {
    fireEvent.click(within(first).getByRole('button', { name: 'Registrar leitura' }));
    const form = screen.getByRole('button', { name: 'Salvar leitura' }).closest('form')!;
    fireEvent.change(within(form).getByLabelText('Data da leitura'), { target: { value: '2024-03-01' } });
    fireEvent.change(within(form).getByLabelText('Quilometragem'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar leitura' }));
  } else {
    fireEvent.click(within(first).getByRole('button', { name: 'Registros e correções' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Corrigir' }));
    fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'ajuste' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  }
  if (kind === 'correction') fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  await waitFor(() => expect((within(first).getByRole('button', { name: 'Explorar componentes' }) as HTMLButtonElement).disabled).toBe(true));
  expect((within(second).getByRole('button', { name: 'Explorar componentes' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(within(first).getByRole('button', { name: 'Explorar componentes' }));
  expect(screen.queryByRole('heading', { name: 'Componentes de Primeiro' })).toBeNull();
  await act(async () => { finish(kind === 'reading' ? { vehicle: { ...makeVehicle('v1', 'Primeiro'), latestKm: 200 } } : {}); await pending; });
  await waitFor(() => expect((within(first).getByRole('button', { name: 'Explorar componentes' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(within(first).getByRole('button', { name: 'Explorar componentes' }));
  expect(await screen.findByRole('heading', { name: 'Componentes de Primeiro' })).toBeTruthy();
});

test('garage validation stays visible and a correction draft survives navigation', async () => {
  desktop(() => Promise.resolve(records('v1')));
  fireEvent.click((await screen.findAllByRole('button', { name: 'Registros e correções' }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Corrigir' }));
  fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'rascunho' } });
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  fireEvent.submit(screen.getByRole('button', { name: 'Adicionar veículo' }).closest('form')!);
  expect(screen.getByRole('alert').textContent).toContain('Informe um modelo');
  fireEvent.click(screen.getByRole('button', { name: 'Histórico' }));
  expect((screen.getByLabelText('Motivo da correção') as HTMLInputElement).value).toBe('rascunho');
  expect(screen.queryByRole('alert')).toBeNull();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Explorar componentes' })[1]);
  expect(confirm).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Histórico' }));
  expect((screen.getByLabelText('Motivo da correção') as HTMLInputElement).value).toBe('rascunho');
});

test('a rejected maintenance draft is protected when opening another vehicle', async () => {
  desktop(() => Promise.resolve(records('v1')));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { system: 'Motor', displayName: 'Exemplo' } }] });
    if (name === 'record_maintenance') return Promise.reject({ code: 'STORAGE_ERROR' });
    return original(name, p);
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Registros e correções' }))[0]);
  fireEvent.change(await screen.findByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('Componente da ação'), { target: { value: 'c' } });
  fireEvent.change(screen.getByLabelText('Observações'), { target: { value: 'rascunho' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  await screen.findByText(/Não foi possível salvar/);
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Registros e correções' })[1]);
  expect(confirm).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Histórico' }));
  expect((screen.getByLabelText('Observações') as HTMLTextAreaElement).value).toBe('rascunho');
});

test('garage presents the supplied component counts', async () => {
  desktop(() => Promise.resolve(records('v1')));
  const card = (await screen.findByRole('heading', { name: 'Primeiro' })).closest('li')!;
  expect(within(card).getByText(/1 no total · 0 acompanhados, incluindo estimativas · 0 com prazo vencido ou devido · 1 com situação desconhecida/)).toBeTruthy();
});

test('a late workspace save cannot clear another vehicle draft guard', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  desktop(() => Promise.resolve(records('v1')));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'list_components') return Promise.resolve({ components: [{ component: { vehicleComponentId: 'c' }, definition: { system: 'Motor', displayName: 'Motor', position: null } }] });
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [] });
    if (name === 'record_maintenance') return pending;
    return original(name, p);
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Explorar componentes' }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Motor · Sem posição' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Data do serviço'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem do serviço'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar manutenção' }));
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Explorar componentes' })[1]);
  fireEvent.click(await screen.findByRole('button', { name: 'Motor · Sem posição' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar ação' }));
  fireEvent.change(screen.getByLabelText('Observações'), { target: { value: 'segundo rascunho' } });
  await act(async () => { finish({}); await pending; });
  confirm.mockClear().mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Fechar explorador' }));
  expect(confirm).toHaveBeenCalled();
  expect((screen.getByLabelText('Observações') as HTMLTextAreaElement).value).toBe('segundo rascunho');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Fechar explorador' }));
  expect(screen.getByRole('heading', { name: 'Seus veículos' })).toBeTruthy();
});

test.each(['declaration', 'correction'])('rejected reference %s survives canceled navigation and can be discarded', async kind => {
  const baseline = { baselineId: 'old', vehicleComponentId: 'c', purpose: 'SERVICE', date: '2024-01-01', km: 100, precision: 'APPROXIMATE', origin: 'USER_DECLARATION', createdAt: '2024-01-02', revision: 2 };
  desktop(() => Promise.resolve({ ...records('v1'), baselines: [baseline] }));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [{ vehicleComponentId: 'c', asOfDate: '2024-03-01', trackingState: 'UNKNOWN', scheduleState: 'UNKNOWN', strategy: 'UNKNOWN', baseline: null, scheduleBaseline: null, evidenceClass: 'UNKNOWN', mileageIsStale: false, reference: null, userReference: null, source: null, latestReading: null, latestService: null, latestInspection: null, progress: null, distanceRemainingKm: null, daysRemaining: null, dueDate: null, partialCoverage: false }] });
    if (name === 'declare_baseline' || name === 'correct_record') return Promise.reject({ code: 'STORAGE_ERROR' });
    return original(name, p);
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Ver referências' }))[0]);
  fireEvent.click(await screen.findByText('Declarar premissas do usuário'));
  if (kind === 'declaration') {
    fireEvent.change(screen.getAllByLabelText('Quilometragem aproximada')[1], { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar referência aproximada' }));
  } else {
    fireEvent.change(screen.getByLabelText('Motivo da correção da referência'), { target: { value: 'rascunho' } });
    fireEvent.click(screen.getByRole('button', { name: 'Corrigir referência aproximada' }));
  }
  await screen.findByText(/Não foi possível salvar/);
  fireEvent.click(screen.getByRole('button', { name: 'Fechar referências' }));
  expect(confirm).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Ver referências' })[1]);
  fireEvent.click(screen.getAllByRole('button', { name: 'Explorar componentes' })[1]);
  fireEvent.click(screen.getByRole('button', { name: 'Referências' }));
  if (kind === 'declaration') expect((screen.getAllByLabelText('Quilometragem aproximada')[1] as HTMLInputElement).value).toBe('200');
  else expect((screen.getByLabelText('Motivo da correção da referência') as HTMLInputElement).value).toBe('rascunho');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Fechar referências' }));
  expect(screen.getByRole('heading', { name: 'Seus veículos' })).toBeTruthy();
});

test.each(['Registrar leitura', 'Registros e correções'])('protects reference drafts when opening %s for another vehicle', async action => {
  desktop(() => Promise.resolve({ ...records('v1'), baselines: [] }));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [{ vehicleComponentId: 'c', asOfDate: '2024-03-01', trackingState: 'UNKNOWN', scheduleState: 'UNKNOWN', strategy: 'UNKNOWN', baseline: null, scheduleBaseline: null, evidenceClass: 'UNKNOWN', mileageIsStale: false, reference: null, userReference: null, source: null, latestReading: null, latestService: null, latestInspection: null, progress: null, distanceRemainingKm: null, daysRemaining: null, dueDate: null, partialCoverage: false }] });
    return original(name, p);
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Ver referências' }))[0]);
  fireEvent.click(await screen.findByText('Declarar premissas do usuário'));
  fireEvent.change(screen.getByLabelText('Quilometragem aproximada'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  fireEvent.click(screen.getAllByRole('button', { name: action })[1]);
  expect(confirm).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Referências' }));
  expect((screen.getByLabelText('Quilometragem aproximada') as HTMLInputElement).value).toBe('200');
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getAllByRole('button', { name: action })[1]);
  expect(screen.queryByRole('button', { name: 'Referências' })).toBeNull();
});

test('same vehicle reading refresh preserves a reference draft', async () => {
  desktop(() => Promise.resolve({ ...records('v1'), baselines: [] }));
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((name: string, p: any) => {
    if (name === 'record_odometer') return Promise.resolve({ vehicle: makeVehicle('v1', 'Primeiro') });
    if (name === 'get_vehicle_projections') return Promise.resolve({ projections: [{ vehicleComponentId: 'c', asOfDate: '2024-03-01', trackingState: 'UNKNOWN', scheduleState: 'UNKNOWN', strategy: 'UNKNOWN', baseline: null, scheduleBaseline: null, evidenceClass: 'UNKNOWN', mileageIsStale: false, reference: null, userReference: null, source: null, latestReading: null, latestService: null, latestInspection: null, progress: null, distanceRemainingKm: null, daysRemaining: null, dueDate: null, partialCoverage: false }] });
    return original(name, p);
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Ver referências' }))[0]);
  fireEvent.click(await screen.findByText('Declarar premissas do usuário'));
  fireEvent.change(screen.getByLabelText('Quilometragem aproximada'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Garagem' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Registrar leitura' })[0]);
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.change(within(screen.getByRole('button', { name: 'Salvar leitura' }).closest('form')!).getByLabelText('Data da leitura'), { target: { value: '2024-03-01' } });
  fireEvent.change(screen.getByLabelText('Quilometragem'), { target: { value: '200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar leitura' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('record_odometer', expect.anything()));
  fireEvent.click(screen.getByRole('button', { name: 'Referências' }));
  fireEvent.click(await screen.findByText('Declarar premissas do usuário'));
  expect((screen.getByLabelText('Quilometragem aproximada') as HTMLInputElement).value).toBe('200');
});

test.each(['rotation', 'correction'])('refreshes only the affected garage vehicle after a tire %s', async kind => {
  const uno = { ...makeVehicle('v1', 'Uno'), vehicle: { ...makeVehicle('v1', 'Uno').vehicle, templateId: 'synthetic-uno-mille-fire-2003', templateVersion: 2 } };
  const other = makeVehicle('v2', 'Segundo');
  const positions = ['FL', 'FR', 'RL', 'RR'];
  const before = positions.map((position, index) => ({ position, vehicleComponentId: `t${index}` }));
  const after = before.map((item, index) => ({ ...item, vehicleComponentId: before[[1, 0, 2, 3][index]].vehicleComponentId }));
  const rotation = { rotationId: 'r', vehicleId: 'v1', rotationDate: '2024-02-01', km: 120, notes: null, revision: 0, assignmentRevision: 1, before, after };
  let saved = false;
  invoke.mockImplementation((name: string) => {
    if (name === 'environment') return Promise.resolve({ demo: true });
    if (name === 'list_vehicle_templates') return Promise.resolve({ templates: [template] });
    if (name === 'list_vehicles') return Promise.resolve({ vehicles: saved ? [{ ...uno, latestKm: 120 }, { ...other, latestKm: 999 }] : [uno, other] });
    if (name === 'tire_assignments') return Promise.resolve({ vehicleId: 'v1', revision: 1, assignments: before });
    if (name === 'tire_rotations') return Promise.resolve([rotation]);
    if (name === 'list_components') return Promise.resolve({ components: before.map((item, index) => ({ component: { vehicleComponentId: item.vehicleComponentId }, definition: { displayName: `Pneu ${index}` } })) });
    if (name === 'correction_records') return Promise.resolve({ audits: [] });
    if (name === 'record_tire_rotation' || name === 'correct_tire_rotation') { saved = true; return Promise.resolve({}); }
    return Promise.resolve({});
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Rodízio de pneus' }));
  if (kind === 'rotation') {
    fireEvent.click(await screen.findByRole('button', { name: 'Novo rodízio' }));
    fireEvent.change(screen.getByLabelText('Dianteira esquerda'), { target: { value: 't1' } });
    fireEvent.change(screen.getByLabelText('Dianteira direita'), { target: { value: 't0' } });
    fireEvent.change(screen.getByLabelText('Data do rodízio'), { target: { value: '2024-02-01' } });
    fireEvent.change(screen.getByLabelText('Quilometragem do rodízio'), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rodízio' }));
  } else {
    fireEvent.click(await screen.findByRole('button', { name: 'Corrigir rodízio de 2024-02-01' }));
    fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'Ajuste' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
  }
  await waitFor(() => expect(saved).toBe(true));
  const back = await screen.findByRole('button', { name: 'Voltar à garagem' });
  await waitFor(() => expect((back as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(back);
  expect(await screen.findByText(/120 km/)).toBeTruthy();
  expect(screen.getByText(/100 km/)).toBeTruthy();
  expect(screen.queryByText(/999 km/)).toBeNull();
});
