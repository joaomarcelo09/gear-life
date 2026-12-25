import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/App';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

beforeEach(() => { invoke.mockReset(); });
afterEach(cleanup);

  const template = { templateId: 'fictional', version: 1, make: 'Fictício', model: 'Demonstração', modelYear: 2000, engine: 'Motor', body: 'Carroceria', market: 'Brasil', variant: 'Padrão', assetId: null, reviewStatus: 'DRAFT' };
  const makeVehicle = (vehicleId: string, nickname: string) => ({ vehicle: { vehicleId, nickname, templateId: 'fictional', templateVersion: 1, usageProfile: 'NORMAL', createdAt: '2024-01-01T00:00:00Z', revision: 0 }, template, latestKm: 100, readingDate: '2024-01-01', componentCounts: { total: 1, tracked: 0, due: 0, unknown: 1 } });

import {act} from '@testing-library/react';
function records(id:string){return {readings:[{readingId:id+"-read",vehicleId:id,readingDate:"2024-02-11",km:id==="v1"?54321:98765,createdAt:"2024-02-11T00:00:00Z",revision:0}],audits:[],actionRevisions:{}}}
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

