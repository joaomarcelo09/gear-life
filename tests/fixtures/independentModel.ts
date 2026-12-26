import modelUrl from './independent.glb?url';
import manifest from './independent.manifest.json';
import type { ModelDescriptor } from '../../src/modelRegistry';

export const independentModel: ModelDescriptor = {
  templateId: 'test-independent', version: 7, assetId: 'test-asset', assemblies: null,
  model: { url: modelUrl, contextNodes: ['platform'], manifest },
};
