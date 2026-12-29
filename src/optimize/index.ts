// For scenes of many objects: fewer draw calls (batch.ts) and fewer triangles far away (lod.ts).
export { batchMeshes, type BatchOptions, type MeshBatch } from './batch.ts';
export { LODs, type LODEntry, type LODLevel } from './lod.ts';
export { simplifyGeometry } from './simplify.ts';
export { addAutoLOD, type AutoLODOptions } from './auto-lod.ts';
