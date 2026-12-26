import { componentLabel } from './CorrectionDetails';
import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { Group, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { availableMappings, HatchbackModel } from './HatchbackModel';
import { mappingsForVehicle, resolveModel, type ModelDescriptor, type TireAssignments } from './modelRegistry';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { Contracts, VehicleSummary } from './commands';
import { assemblyVisible, moveCamera, resetCamera, targetPosition, transitionScale, type Assembly, type SceneMode, type Vector } from './vehicleScene';

type Components = Contracts['list_components'][1]['components'];
type Props = { vehicle: VehicleSummary; components: Components; selected: string; selectionVersion?: number; onSelect: (id: string) => void; reduced?: boolean; tireAssignments?: TireAssignments | null };

class ViewportBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function Part({ assembly, mode, selected, visible, reduced, onSelect }: { assembly: Assembly; mode: SceneMode; selected: boolean; visible: boolean; reduced: boolean; onSelect: () => void }) {
  const group = useRef<Group>(null);
  const original = useRef<Vector>([...assembly.position]);
  useLayoutEffect(() => { if (group.current) original.current = group.current.position.toArray() as Vector; }, []);
  const target = targetPosition(original.current, assembly.offset, mode);
  useFrame((state, delta) => {
    if (!group.current) return;
    const scale = transitionScale(group.current.scale.x, visible, reduced, delta);
    group.current.scale.setScalar(scale);
    group.current.visible = scale > 0;
    const destination = new Vector3(...target);
    if (reduced) group.current.position.copy(destination);
    else group.current.position.lerp(destination, 1 - Math.exp(-8 * delta));
    if (Math.abs(scale - (visible ? 1 : 0)) > 0.001 || group.current.position.distanceToSquared(destination) > 0.000001) state.invalidate();
  });
  useLayoutEffect(() => { if (reduced && group.current) { group.current.scale.setScalar(visible ? 1 : 0); group.current.visible = visible; group.current.position.set(...target); } }, [reduced, visible, mode]);
  return <group ref={group} position={assembly.position}>
    <mesh onClick={event => { event.stopPropagation(); onSelect(); }} rotation={assembly.wheel ? [Math.PI / 2, 0, 0] : [0, 0, 0]}>
      {assembly.wheel ? <cylinderGeometry args={[assembly.size[0], assembly.size[1], assembly.size[2], 32]} /> : <boxGeometry args={assembly.size} />}
      <meshStandardMaterial color={selected ? '#ffe17d' : assembly.color} emissive={selected ? '#775900' : '#000000'} />
    </mesh>
  </group>;
}


function Body({ visible, reduced }: { visible: boolean; reduced: boolean }) {
  const group = useRef<Group>(null);
  useLayoutEffect(() => { if (reduced && group.current) { group.current.scale.setScalar(visible ? 1 : 0); group.current.visible = visible; } }, [reduced, visible]);
  useFrame((state, delta) => {
    if (!group.current) return;
    const scale = transitionScale(group.current.scale.x, visible, reduced, delta);
    group.current.scale.setScalar(scale);
    group.current.visible = scale > 0;
    if (Math.abs(scale - (visible ? 1 : 0)) > 0.001) state.invalidate();
  });
  return <group ref={group}>
    <mesh position={[0, 0.72, 0]}><boxGeometry args={[3.5, 0.65, 1.6]} /><meshStandardMaterial color="#599caa" transparent opacity={0.4} depthWrite={false} /></mesh>
    <mesh position={[-0.55, 1.35, 0]}><boxGeometry args={[1.8, 0.7, 1.4]} /><meshStandardMaterial color="#8fc7cf" transparent opacity={0.38} depthWrite={false} /></mesh>
  </group>;
}

function Scene({ vehicleId, components, selected, mode, reduced, onSelect, resetKey, keyboard, model, descriptor, tireAssignments }: { tireAssignments?: TireAssignments | null; vehicleId: string; descriptor: ModelDescriptor; components: Components; selected: string; mode: SceneMode; reduced: boolean; onSelect: (id: string) => void; resetKey: number; keyboard: { key: string; sequence: number }; model: Object3D | null }) {
  const selectedDefinition = components.find(entry => entry.component.vehicleComponentId === selected)?.definition.componentDefinitionId;
  const activeMode = mode;
  const mappings = useMemo(() => descriptor.model ? mappingsForVehicle(descriptor.model.manifest.mappings, tireAssignments) : [], [descriptor, tireAssignments]);
  const { camera } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);
  useEffect(() => { if (!model && controls.current) resetCamera(camera, controls.current); }, [camera, model, resetKey]);
  useEffect(() => { if (controls.current && keyboard.key) moveCamera(camera, controls.current, keyboard.key); }, [camera, keyboard]);
  return <>
    <ambientLight intensity={1.1} /><directionalLight position={[4, 7, 5]} intensity={2.5} />
    {model ? <HatchbackModel resetKey={resetKey} descriptor={{ mappings, contextNodes: descriptor.model!.contextNodes }} scene={model} selected={selectedDefinition} mode={activeMode} reduced={reduced} controls={controls} onSelect={id => { const entries = components.filter(item => item.definition.componentDefinitionId === id && item.component.vehicleId === vehicleId); if (entries.length === 1) onSelect(entries[0].component.vehicleComponentId); }} /> : <>
    <Body visible={activeMode !== 'isolated'} reduced={reduced} />
    {(descriptor.assemblies ?? []).map(assembly => {
      const entries = components.filter(item => item.definition.componentDefinitionId === assembly.id && item.component.vehicleId === vehicleId);
      if (entries.length !== 1) return null;
      const entry = entries[0];
      return <Part key={assembly.id} assembly={assembly} mode={activeMode} visible={assemblyVisible(assembly.id, selectedDefinition, activeMode)} reduced={reduced} selected={selectedDefinition === assembly.id} onSelect={() => onSelect(entry.component.vehicleComponentId)} />;
    })}
    </>}
    <OrbitControls ref={controls} makeDefault enableDamping={false} enablePan={false} minDistance={0.2} maxDistance={100} />
  </>;
}

export function VehicleViewport(props: Props) {
  const { vehicle } = props;
  const key = `${vehicle.vehicle.vehicleId}:${vehicle.vehicle.templateId}:${vehicle.vehicle.templateVersion}:${vehicle.template?.templateId}:${vehicle.template?.version}:${vehicle.template?.assetId}`;
  return <VehicleViewportContent key={key} {...props} />;
}

function VehicleViewportContent({ vehicle, components, selected, selectionVersion = 0, onSelect, reduced: preference, tireAssignments }: Props) {
  const [mode, setMode] = useState<SceneMode>('normal');
  const [resetKey, setResetKey] = useState(0);
  const [clearedSelection, setClearedSelection] = useState<{ selected: string; version: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [keyboard, setKeyboard] = useState({ key: '', sequence: 0 });
  const [systemReduced, setReduced] = useState(false);
  const reduced = preference ?? systemReduced;
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null);
  const [model, setModel] = useState<Object3D | null>(null);
  const [modelFailed, setModelFailed] = useState(false);
  const descriptor = resolveModel(vehicle);
  const modelDescriptor = descriptor?.model;
  const supported = !!descriptor;
  useEffect(() => {
    if (!modelDescriptor) { setModel(null); setModelFailed(false); return; }
    let active = true;
    setModel(null); setModelFailed(false);
    new GLTFLoader().load(modelDescriptor.url, gltf => {
      if (!active) return;
      if (availableMappings(gltf.scene, modelDescriptor.manifest.mappings).length > 0) setModel(gltf.scene);
      else setModelFailed(true);
    }, undefined, () => { if (active) setModelFailed(true); });
    return () => { active = false; };
  }, [modelDescriptor]);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReduced(query.matches);
    update(); query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    const element = canvas;
    const lost = (event: Event) => { event.preventDefault(); setFailed(true); };
    element?.addEventListener('webglcontextlost', lost, true);
    return () => element?.removeEventListener('webglcontextlost', lost, true);
  }, [canvas]);
  const isMapped = (id: string | undefined) => {
    if (!descriptor || !id) return false;
    if (model) return availableMappings(model, mappingsForVehicle(descriptor.model!.manifest.mappings, tireAssignments)).some(mapping => mapping.componentIds.includes(id));
    if (descriptor.model && !modelFailed) return false;
    return descriptor.assemblies?.some(assembly => assembly.id === id) ?? false;
  };
  const unmapped = components.filter(entry => !isMapped(entry.definition.componentDefinitionId));
  const selectedDefinition = components.find(entry => entry.component.vehicleComponentId === selected)?.definition.componentDefinitionId;
  const visualSelected = clearedSelection?.selected === selected && clearedSelection.version === selectionVersion ? '' : selected;
  const activeMode = mode === 'isolated' && !isMapped(selectedDefinition) ? 'normal' : mode;
  useLayoutEffect(() => { if (mode !== activeMode) setMode(activeMode); }, [mode, activeMode]);
  return <div className="workspace-viewport" role="region" aria-label="Visualização do veículo">
    <p>{vehicle.template?.templateId === 'synthetic-uno-mille-fire-2003' ? 'Uno ilustrativo: geometria e localização dos componentes aproximadas, dados fictícios, sem aplicação veicular verificada ou intervalos de manutenção.' : 'Ilustração fictícia e inexata, sem valor de referência técnica.'}</p>
    {modelDescriptor && modelFailed && <p>{descriptor?.assemblies ? 'Modelo indisponível; exibindo ilustração alternativa.' : 'Modelo indisponível.'}</p>}
    {modelDescriptor && !model && !modelFailed && !failed && <p role="status">Carregando modelo...</p>}
    {supported && !failed && (!modelDescriptor || !!model || (modelFailed && !!descriptor?.assemblies)) ? <>
      <div className="vehicle-canvas" ref={setCanvas} tabIndex={0} role="group" aria-label="Controles de câmera da visualização" onKeyDown={event => {
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-'].includes(event.key)) {
          event.preventDefault();
          setKeyboard(value => ({ key: event.key, sequence: value.sequence + 1 }));
        }
      }}>
        <ViewportBoundary onError={() => setFailed(true)}><Canvas frameloop="demand" camera={{ position: [5, 3.5, 5], fov: 45 }} fallback={<p>Prévia 3D opcional. Use a lista para navegar pelos componentes com o teclado.</p>}><Scene vehicleId={vehicle.vehicle.vehicleId} components={components} selected={visualSelected} reduced={reduced} onSelect={id => { if (id === selected) setClearedSelection(null); onSelect(id); }} resetKey={resetKey} keyboard={keyboard} model={model} descriptor={descriptor!} tireAssignments={tireAssignments} mode={activeMode} /></Canvas></ViewportBoundary>
      </div>
      <div className="viewport-controls" aria-label="Controles da visualização">
        <button type="button" aria-pressed={activeMode === 'normal'} onClick={() => setMode('normal')}>Normal</button>
        <button type="button" aria-pressed={activeMode === 'exploded'} onClick={() => setMode('exploded')}>Explodido</button>
        <button type="button" aria-pressed={activeMode === 'isolated'} disabled={!isMapped(selectedDefinition)} onClick={() => { setClearedSelection(null); setMode('isolated'); }}>Isolar selecionado</button>
        <button type="button" onClick={() => { setClearedSelection({ selected, version: selectionVersion }); setMode('normal'); setResetKey(value => value + 1); }}>Restaurar e redefinir câmera</button>
      </div>
      {modelDescriptor && <p>Use Explodido para revelar e selecionar peças que ficam ocultas pela carroceria.</p>}
      <p>Arraste para girar e use a roda do mouse para aproximar. Na visualização, use as setas para girar e + ou - para aproximar ou afastar. Use a lista para selecionar pelo teclado.</p>
    </> : <>{(!modelDescriptor || modelFailed || failed) && <p>Visualização do modelo indisponível.</p>}<p>Use a lista para selecionar e registrar cuidados dos componentes.</p></>}
    {unmapped.length > 0 && <details><summary>Componentes sem representação ({unmapped.length})</summary><ul>{unmapped.map(entry => <li key={entry.component.vehicleComponentId}><button type="button" onClick={() => onSelect(entry.component.vehicleComponentId)}>Selecionar sem representação: {componentLabel(entry.definition)}{!entry.definition.position && ' · Sem posição'}</button></li>)}</ul></details>}
  </div>;
}
