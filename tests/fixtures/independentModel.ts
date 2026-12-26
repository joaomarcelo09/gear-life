import modelUrl from './independent.glb?url';
import type { ModelDescriptor } from '../../src/modelRegistry';

export const independentModel: ModelDescriptor = {
  templateId: 'test-independent', version: 7, assetId: 'test-asset', assemblies: null,
  model: {
    url: modelUrl, contextNodes: ['platform'],
    manifest: {
      schemaVersion: 1, assetId: 'test-asset', compatibleTemplates: [{ templateId: 'test-independent', version: 7 }],
      mappings: [
        { node: 'rotor_left', componentIds: ['test-rotor'], sharedReason: null, explosionOffset: [-1, 0, 0] },
        { node: 'rotor_right', componentIds: ['test-rotor'], sharedReason: null, explosionOffset: [1, 0, 0] },
        { node: 'shared_bracket', componentIds: ['test-bracket', 'test-mount'], sharedReason: 'One bracket represents both definitions', explosionOffset: [0, 1, 0] },
      ],
      unmappedComponents: ['test-unmapped'],
    },
  },
};
