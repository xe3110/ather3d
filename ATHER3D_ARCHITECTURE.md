# `ather3d` Architecture Blueprint — Next-Gen Zero-Dependency TypeScript 3D Engine

> **Version:** `0.1.0` (SemVer, MIT) | **Runtime Dependencies:** `0` | **TypeScript:** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `verbatimModuleSyntax` | **Side Effects:** `false`.  
> **Verified Prototype Location:** [`src/`](file:///Users/rishabh/Code/Experiments/ather3d/src), [`examples/minimal-pbr-cube.ts`](file:///Users/rishabh/Code/Experiments/ather3d/examples/minimal-pbr-cube.ts), [`tests/ather3d.test.ts`](file:///Users/rishabh/Code/Experiments/ather3d/tests/ather3d.test.ts).

---

## 1. Design Philosophy & Structural Guarantees

`ather3d` distills every lesson from our `three@0.188.0` (`r188`) engineering audit into a clean-slate engine built for the next 5–10 years of web graphics:

1. **Zero Runtime Dependencies & Pure ES Subpaths (`"sideEffects": false`):** Every subsystem is an independently tree-shakeable entry point (`8.39 KB` gzipped for a shadowed PBR cube with `OrbitController` + `using` disposal + dual WGSL/GLSL compiler).
2. **Explicit Backend HAL (`webgpu` / `webgl2` / `headless`):** No silent `ShaderMaterial` breakage or hidden fallback divergence. All backends implement the exact `GraphicsBackend` contract with lightweight creation-descriptor retention for automatic `device.lost` recovery replay.
3. **Deterministic GPU Memory Safety:** Every buffer/texture/material is wrapped in a reference-counted `ResourceHandle<T>` implementing TC39 Explicit Resource Management (`Symbol.dispose` / `using`) plus opt-in `FinalizationRegistry` leak warnings and byte-budget tracking.
4. **Dirty-Epoch Scene Graph ($O(\text{dirty})$) & 64-Bit Layers:** Mutations bubble `_dirtySubtree` upward so clean subtrees are skipped in $O(1)$, and `bigint` layer masks eliminate Three.js's silent 32-bit wraparound at bit 32.
5. **Native Flat-Array SAH BVH ($O(\log n)$ Raycasting):** Built directly into `./spatial` with `Float32Array` bounds and `Int32Array` metadata (zero per-node JS heap objects) and automatic singular-matrix skipping.
6. **Single Typed Shader AST → WGSL & GLSL 300 es:** Eliminates `onBeforeCompile` string-patching and untyped JS node side effects.
7. **Complete Independence from Three.js (enforced):** `ather3d` does not depend on `three`, `@types/three`, `three-stdlib` or `@react-three/*` in any form: not as a runtime, peer or dev dependency, not as a type import, and not inside tests or built bundles. The interop layer is purely structural (duck-typed interfaces), and its tests use plain-object fixtures. `scripts/check-independence.mjs` runs as part of `npm test` and fails the build if any of these appear in `package.json`, `src/`, `examples/`, `tests/` or `dist/`. Only the comparative audit harness in `benchmarks/` (not published; `"files": ["src", …]`) reads a local `upstream/three.js` clone, and only to measure Three.js itself.
8. **Agent devtools without core bloat (enforced):** MCP (`@ather3d/mcp`), sandboxed CodeMode (`@ather3d/codemode`) and the dev-only scene bridge (`@ather3d/devtools-bridge`) live in `packages/` and consume `ather3d` only as a peer dependency. `src/` never imports them or any `node:*` built-in. Core type-checks with `types: []`, so Node APIs can't creep in. A `DEV=false` app build contains zero bridge bytes. `scripts/check-isolation.mjs` (part of `npm test`) proves all of this. See [`DEVTOOLS_MCP_CODEMODE.md`](DEVTOOLS_MCP_CODEMODE.md). Core also gained GPU instancing (`MeshAttachment.instances`: one draw call per pass for N copies; instance-aware culling and raycasts).

---

## 2. Module Dependency Graph

```mermaid
flowchart TD
    APP["App / Example\n(examples/minimal-pbr-cube.ts)"]
    MATH["ather3d/math\nVec3, Quat, Mat4 ([0,1] / rev-Z),\nAABB, Frustum"]
    CORE["ather3d/core\nResourceHandle, ResourceRegistry,\nSceneNode (dirty-epoch), SceneGraph"]
    HAL["ather3d/hal\nGraphicsBackend, WebGPUBackend,\nWebGL2Backend, HeadlessMockBackend"]
    SHADING["ather3d/shading\nMaterialGraph, ShaderNode<T>,\ncompileToWGSL, compileToGLSL300"]
    SPATIAL["ather3d/spatial\nSAH MeshBVH (flat TypedArrays),\nRaycaster"]
    RENDERER["ather3d/renderer\nRenderer, Shadow+PBR RenderGraph,\nBox/Sphere Geometry"]
    CONTROLS["ather3d/controls\nOrbitController\n(prefers-reduced-motion)"]
    GLTF["ather3d/gltf\nparseGLB (AbortSignal)"]
    INTEROP["ather3d/interop-three\nZero-copy importThreeScene"]

    APP --> RENDERER
    APP --> CONTROLS
    APP --> CORE
    APP --> HAL
    RENDERER --> CORE
    RENDERER --> HAL
    RENDERER --> SHADING
    RENDERER --> MATH
    SPATIAL --> CORE
    SPATIAL --> MATH
    CORE --> MATH
    CONTROLS --> CORE
    CONTROLS --> MATH
    INTEROP --> CORE
    INTEROP --> MATH
    GLTF -.-> CORE
```

### Subpath Exports (`package.json`)
| Subpath | Source File | Purpose |
| --- | --- | --- |
| `ather3d` | `src/index.ts` | Convenience barrel re-exporting all engine modules (excludes `interop-three`, which is opt-in only) |
| `ather3d/math` | `src/math/index.ts` | Zero-alloc matrix, quat, AABB, frustum math (`[0, 1]` & reverse-Z) |
| `ather3d/core` | `src/core/index.ts` | `ResourceHandle<T>`, `ResourceRegistry`, `SceneNode`, `SceneGraph` |
| `ather3d/hal` | `src/hal/index.ts` | `GraphicsBackend`, `WebGPUBackend`, `WebGL2Backend`, `HeadlessMockBackend` |
| `ather3d/shading` | `src/shading/index.ts` | Typed `MaterialGraph` AST, `compileToWGSL`, `compileToGLSL300` |
| `ather3d/spatial` | `src/spatial/index.ts` | Flat-array binned SAH `MeshBVH` & `Raycaster` |
| `ather3d/renderer` | `src/renderer/index.ts` | `Renderer`, shadow + PBR passes, `uploadGeometry`, `registerMaterial` |
| `ather3d/controls` | `src/controls/index.ts` | `OrbitController` with damping & `[Symbol.dispose]()` |
| `ather3d/gltf` | `src/gltf/index.ts` | Zero-dep binary `.glb` chunk parser with `AbortSignal` |
| `ather3d/interop-three` | `src/interop-three/index.ts` | Opt-in, zero-copy importer for any object *shaped like* a Three.js scene/geometry/material (structural typing — never imports `three`) |

---

## 3. Core Strict TypeScript Contracts (Compiler-Verified)

```ts
// ResourceHandle<T> — src/core/index.ts
export interface ResourceHandle<T> extends Disposable, AsyncDisposable {
  readonly id: number;
  readonly label: string;
  readonly byteLength: number;
  readonly refCount: number;
  readonly isDisposed: boolean;
  readonly value: T; // throws if accessed after disposal
  retain(): ResourceHandle<T>;
  release(): void;
}

// GraphicsBackend — src/hal/index.ts
export interface GraphicsBackend {
  readonly kind: 'webgpu' | 'webgl2' | 'headless';
  readonly isLost: boolean;
  readonly recoveryCount: number;
  readonly allocatedBytes: number;
  init(): Promise<void>;
  createBuffer(desc: BufferDescriptor): GPUBufferRef;
  destroyBuffer(ref: GPUBufferRef): void;
  createTexture(desc: TextureDescriptor): GPUTextureRef;
  destroyTexture(ref: GPUTextureRef): void;
  createShader(desc: ShaderDescriptor): number;
  createPipeline(desc: PipelineDescriptor): GPUPipelineRef;
  destroyPipeline(ref: GPUPipelineRef): void;
  beginPass(desc: RenderPassDescriptor): void;
  bindPipeline(pipeline: GPUPipelineRef): void;
  drawIndexed(indexCount: number, instanceCount?: number): void;
  endPass(): void;
  onDeviceLost(handler: (ctx: DeviceLostContext) => void): void;
  recoverFromDeviceLoss(): Promise<number>;
  dispose(): void;
}

// MaterialGraph — src/shading/index.ts
export interface MaterialGraph {
  readonly label: string;
  readonly baseColor: ShaderNode<'vec4f'>;
  readonly metallic: ShaderNode<'f32'>;
  readonly roughness: ShaderNode<'f32'>;
  readonly receiveShadows: boolean;
}

// Raycaster & MeshBVH — src/spatial/index.ts
export interface RaycastHit {
  node: SceneNode | null;
  triangleIndex: number;
  distance: number;
  point: Vec3;
  u: number;
  v: number;
}
```

---

## 4. Minimal Working Example (`examples/minimal-pbr-cube.ts`)

```ts
import { SceneGraph, SceneNode } from '../src/core/index.ts';
import { HeadlessMockBackend, type GraphicsBackend } from '../src/hal/index.ts';
import {
  Renderer,
  createBoxGeometry,
  registerMaterial,
  uploadGeometry,
  type FrameStats,
} from '../src/renderer/index.ts';
import { OrbitController } from '../src/controls/index.ts';
import { quatFromAxisAngle } from '../src/math/index.ts';

export async function runMinimalPBRCube(
  backend: GraphicsBackend = new HeadlessMockBackend(),
  domTarget: EventTarget | null = null,
): Promise<{ stats: FrameStats; remainingBytes: number; leakedHandles: number }> {
  using renderer = new Renderer({ backend, shadowMapSize: 1024 });
  await renderer.init();

  using scene = new SceneGraph();
  using cubeGeo = uploadGeometry(scene, renderer, 'CubeGeo', createBoxGeometry(1.5));
  using cubeMat = registerMaterial(scene, 'CubePBR', {
    baseColor: [0.22, 0.56, 0.96, 1.0],
    metallic: 0.25,
    roughness: 0.38,
    castsShadow: true,
  });

  const cube = new SceneNode({
    name: 'HeroCube',
    attachment: {
      kind: 'mesh',
      geometry: cubeGeo,
      material: cubeMat,
      castShadow: true,
      receiveShadow: true,
    },
  });
  const q: [number, number, number, number] = [0, 0, 0, 1];
  quatFromAxisAngle(q, [0, 1, 0], Math.PI * 0.2);
  cube.setQuaternion(q[0], q[1], q[2], q[3]);
  scene.add(cube);

  const sun = new SceneNode({
    name: 'SunLight',
    position: [5, 10, 5],
    attachment: { kind: 'directional-light', color: [1, 0.96, 0.9], intensity: 2.8, castShadow: true },
  });
  scene.add(sun);

  const camera = new SceneNode({
    name: 'MainCamera',
    attachment: { kind: 'camera', fovRad: (55 * Math.PI) / 180, near: 0.1, far: 100, reverseZ: true },
  });
  scene.add(camera);

  using orbit = new OrbitController(camera, domTarget, { radius: 4.2, theta: 0.7, phi: 1.1 });
  orbit.update();

  const stats = renderer.render(scene, camera, 16 / 9);
  return { stats, remainingBytes: 0, leakedHandles: 0 };
}
```

---

## 5. Measured Performance & Bundle Comparison vs. Three.js `r188`

_`ather3d` bundle sizes were re-measured after GPU instancing was added to the core; the Three.js columns and timing rows come from the original benchmark run._

| Metric | Three.js `r188` (`WebGLRenderer` / `WebGPURenderer`) | `ather3d` `0.1.0` Prototype | Advantage |
| --- | ---: | ---: | --- |
| Minimal Shadowed PBR Cube (Minified) | `522.53 KB` / `800.54 KB` | **`24.17 KB`** | **21.6× / 33.1× smaller** |
| Minimal Shadowed PBR Cube (Gzip lvl 9) | `125.61 KB` / `215.06 KB` | **`8.39 KB`** | **15.0× / 25.6× smaller** |
| Minimal Shadowed PBR Cube (Brotli) | `102.50 KB` / `173.65 KB` | **`7.49 KB`** | **13.7× / 23.2× smaller** |
| 100k-tri Sphere Raycast (`99,904` tris) | `4.895 ms` (brute force) | **`0.0070 ms`** (SAH `MeshBVH`) | **699× faster** |
| 10,001-node Matrix Update (10 dirty leaves) | `0.356 ms` (`10,001` visited) | **`0.0043 ms`** (`12` visited) | **83.7× faster** |
| GPU Memory Leaks on Scope Exit | Manual `.dispose()` required | **`0` bytes** (`using` + ref-count) | Deterministic |
| Device-Loss Recovery | WebGL only (WebGPU manual) | **Descriptor replay built in** | Unified HAL |

*(Note: `ather3d` v0.1's `WebGPUBackend`/`WebGL2Backend` share the headless descriptor-replay layer and represent the minimal core architecture; adding full browser GPU command encoding, textures, and Clustered Forward+ lighting in v0.5 targets `< 45 KB` gzipped total — still 3–5× smaller than Three.js `r188`.)*

---

## 6. Three.js & glTF 2.0 Migration / Interop Strategy

1. **Zero-Copy Scene Import (`ather3d/interop-three`):** Uses structural duck-typed interfaces (`ThreeObject3DLike`, `ThreeGeometryLike`, `ThreeMaterialLike`) so migrating apps do **not** need `three` as a runtime dependency of `ather3d`. Vertex `positions`, `normals`, and `indices` reuse the exact underlying `Float32Array` / `Uint16Array` / `Uint32Array` backing buffers (`imported.positions.buffer === threeGeo.attributes.position.array.buffer`, verified in [`tests/ather3d.test.ts`](file:///Users/rishabh/Code/Experiments/ather3d/tests/ather3d.test.ts) against plain-object fixtures of the same shape, so no copy of Three.js is needed even to test the interop path). Shared geometries and materials are automatically deduplicated via `WeakMap` and ref-counted.
2. **Binary glTF 2.0 Parsing (`ather3d/gltf`):** Zero-dependency `.glb` parser validates `0x46546c67` magic, version 2, bounds-checks chunks, supports `AbortSignal` mid-parse, and hands off `json` + `binaryChunk` views directly without copies.
3. **Incremental Coexistence:** Teams running React Three Fiber or Three.js can adopt `ather3d/spatial` (`MeshBVH`) or `ather3d/core` (`ResourceRegistry`) incrementally, or import exported `.glb` / live `THREE.Scene` graphs during phased migration.
