import { Camera, Spherical, Vector3 } from 'three';

export type SceneMode = 'normal' | 'exploded' | 'isolated';
export type Vector = [number, number, number];
export type Assembly = { id: string; position: Vector; offset: Vector; size: Vector; color: string; wheel?: boolean };

export const assemblies: Assembly[] = [
  { id: 'synthetic-component', position: [1.1, 0.65, 0], offset: [1, 1.1, 0], size: [0.8, 0.55, 0.85], color: '#7e8994' },
  { id: 'synthetic-component-two', position: [1.1, 0.4, 0.55], offset: [0.8, 0, 1.1], size: [0.25, 0.35, 0.25], color: '#e9c46a' },
  { id: 'synthetic-interval', position: [1.1, 0.35, -0.53], offset: [0.8, 0, -1.1], size: [0.33, 0.25, 0.25], color: '#dfab53' },
  { id: 'synthetic-inspection', position: [1.15, 0.4, 0.79], offset: [0.3, 0, 1.1], size: [0.34, 0.34, 0.12], color: '#d9765e', wheel: true },
  { id: 'synthetic-wheel-fl', position: [1.15, 0.4, 0.95], offset: [0.5, -0.1, 1], size: [0.42, 0.42, 0.25], color: '#222a31', wheel: true },
  { id: 'synthetic-wheel-fr', position: [1.15, 0.4, -0.95], offset: [0.5, -0.1, -1], size: [0.42, 0.42, 0.25], color: '#222a31', wheel: true },
  { id: 'synthetic-wheel-rl', position: [-1.15, 0.4, 0.95], offset: [-0.5, -0.1, 1], size: [0.42, 0.42, 0.25], color: '#222a31', wheel: true },
  { id: 'synthetic-wheel-rr', position: [-1.15, 0.4, -0.95], offset: [-0.5, -0.1, -1], size: [0.42, 0.42, 0.25], color: '#222a31', wheel: true },
  { id: 'synthetic-battery', position: [0.7, 0.65, -0.58], offset: [0, 1, -1], size: [0.38, 0.4, 0.3], color: '#578cab' },
];

export const hatchbackAssemblies = assemblies.map(assembly => {
  if (!assembly.id.startsWith('synthetic-wheel-')) return assembly;
  const position: Vector = [assembly.position[0], assembly.position[1], -assembly.position[2]];
  const offset: Vector = [assembly.offset[0], assembly.offset[1], -assembly.offset[2]];
  return { ...assembly, position, offset };
});

export function targetPosition(original: Vector, offset: Vector, mode: SceneMode): Vector {
  return mode === 'exploded' ? original.map((value, index) => value + offset[index]) as Vector : [...original];
}

export function assemblyVisible(id: string, selected: string | undefined, mode: SceneMode) {
  return mode !== 'isolated' || !selected || id === selected;
}

export function mappedDefinition(id: string | undefined) {
  return assemblies.some(assembly => assembly.id === id);
}

export function effectiveMode(mode: SceneMode, selected: string | undefined): SceneMode {
  return mode === 'isolated' && !mappedDefinition(selected) ? 'normal' : mode;
}

export function resetCamera(camera: Camera, controls: { target: Vector3; update: () => unknown }) {
  camera.position.set(5, 3.5, 5);
  controls.target.set(0, 0, 0);
  camera.lookAt(controls.target);
  controls.update();
}

export function transitionScale(current: number, visible: boolean, reduced: boolean, delta: number) {
  const target = visible ? 1 : 0;
  if (reduced) return target;
  const next = current + (target - current) * (1 - Math.exp(-8 * delta));
  return Math.abs(next - target) < 0.001 ? target : next;
}

export function moveCamera(camera: Camera, controls: { target: Vector3; update: () => unknown }, key: string) {
  const offset = camera.position.clone().sub(controls.target);
  const spherical = new Spherical().setFromVector3(offset);
  if (key === 'ArrowLeft') spherical.theta -= 0.15;
  else if (key === 'ArrowRight') spherical.theta += 0.15;
  else if (key === 'ArrowUp') spherical.phi -= 0.15;
  else if (key === 'ArrowDown') spherical.phi += 0.15;
  else if (key === '+' || key === '=') spherical.radius = Math.max(0.2, spherical.radius * 0.9);
  else if (key === '-') spherical.radius = Math.min(12, spherical.radius / 0.9);
  else return false;
  spherical.makeSafe();
  camera.position.copy(controls.target).add(new Vector3().setFromSpherical(spherical));
  controls.update();
  return true;
}
