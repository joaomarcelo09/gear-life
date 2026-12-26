import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Box3, Group, Material, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, Sphere, Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import manifest from '../assets/models/hatchback.manifest.json';
import type { ModelMapping } from './modelRegistry';
import { targetPosition, transitionScale, type SceneMode, type Vector } from './vehicleScene';

export const modelMappings = manifest.mappings;

export function availableMappings(scene: Object3D, mappings: ModelMapping[] = modelMappings) {
  return mappings.filter(mapping => {
    const matches: Object3D[] = [];
    scene.traverse(node => { if (node.name === mapping.node) matches.push(node); });
    return matches.length === 1 && matches[0].getObjectsByProperty('isMesh', true).some(node => node instanceof Mesh && (node.geometry.getAttribute('position')?.count ?? 0) >= 3);
  });
}

function ModelPart({ source, offset, mode, visible, selected, reduced, onSelect, intercept = false, translucent = false }: { intercept?: boolean; translucent?: boolean; source: Object3D; offset: Vector; mode: SceneMode; visible: boolean; selected: boolean; reduced: boolean; onSelect?: () => void }) {
  const group = useRef<Group>(null);
  const part = useMemo(() => {
    source.updateWorldMatrix(true, false);
    const clone = source.clone(true);
    source.matrixWorld.decompose(clone.position, clone.quaternion, clone.scale);
    clone.traverse(node => {
      if (!(node instanceof Mesh)) return;
      const cloneMaterial = (material: Material) => material.clone();
      node.material = Array.isArray(node.material) ? node.material.map(cloneMaterial) : cloneMaterial(node.material);
    });
    return clone;
  }, [source]);
  useEffect(() => {
    part.traverse(node => {
      if (!(node instanceof Mesh)) return;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      materials.forEach(material => { if (material instanceof MeshStandardMaterial) material.emissive.set(selected ? '#775900' : '#000000'); material.transparent = translucent; material.opacity = translucent ? 0.18 : 1; material.depthWrite = !translucent; material.needsUpdate = true; });
    });
  }, [part, selected, translucent]);
  useEffect(() => () => { part.traverse(node => { if (node instanceof Mesh) (Array.isArray(node.material) ? node.material : [node.material]).forEach(material => material.dispose()); }); }, [part]);
  const destination = targetPosition([0, 0, 0], offset, mode);
  useLayoutEffect(() => { if (reduced && group.current) { group.current.position.set(...destination); group.current.scale.setScalar(visible ? 1 : 0); group.current.visible = visible; } }, [reduced, visible, mode, destination[0], destination[1], destination[2]]);
  useFrame((state, delta) => {
    if (!group.current) return;
    const scale = transitionScale(group.current.scale.x, visible, reduced, delta);
    group.current.scale.setScalar(scale);
    group.current.visible = scale > 0;
    const target = new Vector3(...destination);
    if (reduced) group.current.position.copy(target);
    else group.current.position.lerp(target, 1 - Math.exp(-8 * delta));
    if (Math.abs(scale - (visible ? 1 : 0)) > 0.001 || group.current.position.distanceToSquared(target) > 0.000001) state.invalidate();
  });
  return <group ref={group} onClick={intercept ? event => { event.stopPropagation(); onSelect?.(); } : undefined}><primitive object={part} /></group>;
}

export function HatchbackModel({ scene, selected, mode, reduced, onSelect, controls, descriptor, resetKey }: { resetKey: number; descriptor: { mappings: ModelMapping[]; contextNodes: string[] }; scene: Object3D; selected: string | undefined; mode: SceneMode; reduced: boolean; onSelect: (id: string) => void; controls: React.RefObject<OrbitControlsImpl | null> }) {
  const { camera } = useThree();
  const mappings = useMemo(() => availableMappings(scene, descriptor.mappings), [scene, descriptor.mappings]);
  const previousMode = useRef<SceneMode | null>(null);
  const previousReset = useRef(resetKey);
  const { size } = useThree();
  const previousSize = useRef({ width: size.width, height: size.height });
  useEffect(() => {
    if (!controls.current || !(camera instanceof PerspectiveCamera)) return;
    const changed = previousMode.current !== mode;
    const reset = previousReset.current !== resetKey;
    previousReset.current = resetKey;
    const resized = previousSize.current.width !== size.width || previousSize.current.height !== size.height;
    previousMode.current = mode;
    previousSize.current = { width: size.width, height: size.height };
    if (mode !== 'isolated' && !changed && !reset && !(mode === 'exploded' && resized)) return;
    const bounds = new Box3();
    if (mode === 'isolated') {
      for (const mapping of mappings.filter(item => item.componentIds.includes(selected || ''))) {
        const node = scene.getObjectByName(mapping.node);
        if (node) bounds.union(new Box3().setFromObject(node));
      }
    } else {
      for (const name of descriptor.contextNodes) {
        const node = scene.getObjectByName(name);
        if (node) bounds.union(new Box3().setFromObject(node));
      }
      for (const mapping of mappings) {
        const node = scene.getObjectByName(mapping.node);
        if (!node) continue;
        const partBounds = new Box3().setFromObject(node);
        if (mode === 'exploded') partBounds.translate(new Vector3(...mapping.explosionOffset as Vector));
        bounds.union(partBounds);
      }
    }
    if (bounds.isEmpty()) return;
    const sphere = bounds.getBoundingSphere(new Sphere());
    const vertical = camera.fov * Math.PI / 180;
    const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
    const distance = sphere.radius / Math.sin(Math.min(vertical, horizontal) / 2) * 1.18;
    const direction = reset ? new Vector3(5, 3.5, 5).normalize() : camera.position.clone().sub(controls.current.target).normalize();
    camera.position.copy(sphere.center).addScaledVector(direction, Math.max(distance, 0.45));
    controls.current.target.copy(sphere.center);
    controls.current.update();
  }, [camera, controls, mappings, mode, scene, selected, size.width, size.height, descriptor.contextNodes, resetKey]);
  return <>
    {descriptor.contextNodes.map(name => {
      const node = scene.getObjectByName(name);
      return node && <ModelPart key={name} source={node} offset={[0, 0, 0]} mode={mode} visible={mode !== 'isolated'} selected={false} reduced={reduced} translucent={mode === 'normal' && !!selected && mappings.some(mapping => mapping.componentIds.includes(selected))} />;
    })}
    {mappings.map(mapping => {
      const node = scene.getObjectByName(mapping.node);
      if (!node) return null;
      const isSelected = !!selected && mapping.componentIds.includes(selected);
      const id = mapping.componentIds.length === 1 ? mapping.componentIds[0] : undefined;
      return <ModelPart key={mapping.node} source={node} offset={mapping.explosionOffset as Vector} mode={mode} visible={mode !== 'isolated' || isSelected} selected={isSelected} reduced={reduced} intercept onSelect={id ? () => onSelect(id) : undefined} />;
    })}
  </>;
}
