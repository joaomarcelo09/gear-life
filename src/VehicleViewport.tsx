import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { Group, Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { Contracts, VehicleSummary } from './commands';
import { assemblies, assemblyVisible, effectiveMode, mappedDefinition, resetCamera, targetPosition, type Assembly, type SceneMode, type Vector } from './vehicleScene';

type Components = Contracts['list_components'][1]['components'];
type Props = { vehicle: VehicleSummary; components: Components; selected: string; onSelect: (id: string) => void };

class ViewportBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function Part({ assembly, mode, selected, reduced, onSelect }: { assembly: Assembly; mode: SceneMode; selected: boolean; reduced: boolean; onSelect: () => void }) {
  const group = useRef<Group>(null);
  const original = useRef<Vector>([...assembly.position]);
  useLayoutEffect(() => { if (group.current) original.current = group.current.position.toArray() as Vector; }, []);
  const target = targetPosition(original.current, assembly.offset, mode);
  useFrame((_, delta) => {
    if (!group.current) return;
    const destination = new Vector3(...target);
    if (reduced) group.current.position.copy(destination);
    else group.current.position.lerp(destination, 1 - Math.exp(-8 * delta));
  });
  return <group ref={group} position={assembly.position}>
    <mesh onClick={event => { event.stopPropagation(); onSelect(); }} rotation={assembly.wheel ? [Math.PI / 2, 0, 0] : [0, 0, 0]}>
      {assembly.wheel ? <cylinderGeometry args={[assembly.size[0], assembly.size[1], assembly.size[2], 32]} /> : <boxGeometry args={assembly.size} />}
      <meshStandardMaterial color={selected ? '#ffe17d' : assembly.color} emissive={selected ? '#775900' : '#000000'} />
    </mesh>
  </group>;
}


function Scene({ components, selected, mode, reduced, onSelect, resetKey }: { components: Components; selected: string; mode: SceneMode; reduced: boolean; onSelect: (id: string) => void; resetKey: number }) {
  const selectedDefinition = components.find(entry => entry.component.vehicleComponentId === selected)?.definition.componentDefinitionId;
  const activeMode = effectiveMode(mode, selectedDefinition);
  const { camera } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);
  useEffect(() => { if (controls.current) resetCamera(camera, controls.current); }, [camera, resetKey]);
  return <>
    <ambientLight intensity={1.1} /><directionalLight position={[4, 7, 5]} intensity={2.5} />
    {activeMode !== 'isolated' && <group>
      <mesh position={[0, 0.72, 0]}><boxGeometry args={[3.5, 0.65, 1.6]} /><meshStandardMaterial color="#599caa" transparent opacity={0.4} depthWrite={false} /></mesh>
      <mesh position={[-0.55, 1.35, 0]}><boxGeometry args={[1.8, 0.7, 1.4]} /><meshStandardMaterial color="#8fc7cf" transparent opacity={0.38} depthWrite={false} /></mesh>
    </group>}
    {assemblies.map(assembly => {
      const entry = components.find(item => item.definition.componentDefinitionId === assembly.id);
      if (!entry || !assemblyVisible(assembly.id, selectedDefinition, activeMode)) return null;
      return <Part key={assembly.id} assembly={assembly} mode={activeMode} reduced={reduced} selected={selectedDefinition === assembly.id} onSelect={() => onSelect(entry.component.vehicleComponentId)} />;
    })}
    <OrbitControls ref={controls} makeDefault enablePan={false} minDistance={3} maxDistance={12} />
  </>;
}

export function VehicleViewport({ vehicle, components, selected, onSelect }: Props) {
  const [mode, setMode] = useState<SceneMode>('normal');
  const [resetKey, setResetKey] = useState(0);
  const [failed, setFailed] = useState(false);
  const [reduced, setReduced] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const supported = vehicle.vehicle.templateId === 'synthetic-fictional-template' && vehicle.vehicle.templateVersion === 4;
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReduced(query.matches);
    update(); query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    const element = canvas.current;
    const lost = (event: Event) => { event.preventDefault(); setFailed(true); };
    element?.addEventListener('webglcontextlost', lost, true);
    return () => element?.removeEventListener('webglcontextlost', lost, true);
  }, [supported, failed]);
  const unmapped = components.filter(entry => !supported || !mappedDefinition(entry.definition.componentDefinitionId));
  const selectedDefinition = components.find(entry => entry.component.vehicleComponentId === selected)?.definition.componentDefinitionId;
  return <div className="workspace-viewport" role="region" aria-label="Visualização do veículo">
    <p>Ilustração fictícia e inexata, sem valor de referência técnica.</p>
    {supported && !failed ? <>
      <div className="viewport-controls" aria-label="Controles da visualização">
        <button type="button" aria-pressed={mode === 'normal'} onClick={() => setMode('normal')}>Normal</button>
        <button type="button" aria-pressed={mode === 'exploded'} onClick={() => setMode('exploded')}>Explodido</button>
        <button type="button" aria-pressed={mode === 'isolated'} disabled={!mappedDefinition(selectedDefinition)} onClick={() => setMode('isolated')}>Isolar selecionado</button>
        <button type="button" onClick={() => { setMode('normal'); setResetKey(value => value + 1); }}>Restaurar e redefinir câmera</button>
      </div>
      <p>Arraste para girar e use a roda do mouse para aproximar. Use a lista para selecionar pelo teclado.</p>
      <div className="vehicle-canvas" ref={canvas}>
        <ViewportBoundary onError={() => setFailed(true)}><Canvas camera={{ position: [5, 3.5, 5], fov: 45 }} fallback={<p>Visualização do modelo indisponível.</p>}><Scene components={components} selected={selected} mode={mode} reduced={reduced} onSelect={onSelect} resetKey={resetKey} /></Canvas></ViewportBoundary>
      </div>
    </> : <><p>Visualização do modelo indisponível.</p><p>Use a lista para selecionar e registrar cuidados dos componentes.</p></>}
    {unmapped.length > 0 && <details><summary>Componentes sem representação ({unmapped.length})</summary><ul>{unmapped.map(entry => <li key={entry.component.vehicleComponentId}><button type="button" onClick={() => onSelect(entry.component.vehicleComponentId)}>Selecionar sem representação: {entry.definition.displayName} · {entry.definition.position || 'Sem posição'}</button></li>)}</ul></details>}
  </div>;
}
