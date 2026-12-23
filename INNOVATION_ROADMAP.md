# Dual-Track Innovation Roadmap — Upstream Three.js & `ather3d`

> Separates **Track 1 (Upstream Three.js Compatible Evolution)** from **Track 2 (`ather3d` Clean-Slate TypeScript Engine)** so neither compromises the other's philosophy.

```mermaid
flowchart LR
    subgraph T1["Track 1: Upstream Three.js (Compatible)"]
        U1["0–3m: 5 Surgical PRs\n(BatchedMesh, FileLoader, InstancedMesh,\nPropertyBinding, Skeleton)"]
        U2["3–9m: Addons & Hardening\n(GLTFLoader AbortSignal, disposeHierarchy,\nWebGPU Unit Tests, ClusteredLightsNode)"]
        U3["9–24m: Convergence\n(TSL Stabilization, Device-Loss Recovery,\nPhysicsAdapter RFC)"]
        U1 --> U2 --> U3
    end

    subgraph T2["Track 2: ather3d Clean-Slate (Strict TS + SemVer)"]
        A1["v0.1 Prototype (Done)\nZero-dep Core, Dirty-Epoch Graph,\nRef-Count + Symbol.dispose, SAH BVH,\nWGSL+GLSL AST, <35 KB gz"]
        A15["v0.2 Browser Rendering (Now)\nWebGPU + WebGL2 Executors, Textures + Mips,\nglTF Scene Loading,\nAutomatic Device-Loss Replay"]
        A2["v0.5 Production Beta\nClustered Forward+, RenderGraph Aliasing,\nProgressive glTF + OPFS Cache"]
        A3["v1.0 LTS\nGPU-Driven Hi-Z Culling, Animation Graphs,\nPhysicsAdapter, MSDF UI, WebXR Layers,\nToggleable Inspector"]
        A1 --> A15 --> A2 --> A3
    end

    I["Interop Bridge\n(ather3d/interop-three + glTF 2.0)"]
    U1 -.->|"Audit Lessons"| A1
    I --> A1
```

---

## Track 1 — Upstream Three.js Compatible Evolution

### Horizon 1: 0–3 Months (Surgical, Zero-Dependency PRs)
1. **Fix `BatchedMesh._updateDrawParameters()` `ArrayCamera` world-space culling bug** (`AUDIT-06`) — restores correctness in WebXR and stereo rendering.
2. **Fix `FileLoader` coalesced URL bugs & dropped HTTP response headers** (`AUDIT-13`) — prevents cross-caller abort corruption, broken `LoadingManager` progress, and empty `blob.type`.
3. **Optimize `InstancedMesh.raycast()` zero-scale skip & `BatchedMesh` undefined-material guard** (`AUDIT-07`, `AUDIT-10`) — eliminates singular matrix inversions and fixes `origin/dev` `#36112` `_mesh.morphTargetInfluences` leak.
4. **Optimize `AnimationMixer` binding via per-root node index map** (`AUDIT-15`) — cuts clip bind cost from $O(T \times N)$ to $O(T + N)$.
5. **Skip redundant `Skeleton.update()` `boneTexture.needsUpdate` & remove dead `Object3D.toJSON` `_drawRanges`** (`AUDIT-16`, `AUDIT-05`).
6. **Complete `Mesh.tests.js:74` (`raycast`)** removing the final `QUnit.todo` in the entire repository.

### Horizon 2: 3–9 Months (Opt-in Addons & WebGPU Reliability)
- **Propagate `AbortSignal` through `GLTFLoader`, `DRACOLoader`, and `KTX2Loader`** with partial `ImageBitmap`/texture cleanup on abort.
- **Ship `disposeHierarchy(root, options)` utility addon** + official `RenderObjects` lifecycle documentation.
- **Expand headless Node unit tests for `src/renderers/common/`** (targeting `>25%` coverage, up from `4.1%` in `r188`).
- **Promote `ClusteredLightsNode` & `TRAANode`** toward stable, documented first-class `RenderPipeline` recipes.
- **Publish automated `rNNN` → `rNNN+1` migration codemods** alongside each monthly release.

### Horizon 3: 9–24 Months (Long-Term Architectural Convergence)
- **Opt-in `WebGPUBackend` device-loss recovery** (lightweight resource descriptor tracking).
- **Standardized `PhysicsAdapter` RFC** unifying `RapierPhysics`, `JoltPhysics`, and `AmmoPhysics`.
- **Cross-backend `Inspector` & DevTools v2** adding memory-leak snapshot diffs and frame-pass timings.

---

## Track 2 — `ather3d` Clean-Slate Next-Gen Engine

### Concrete Quantitative Targets
| Metric | Three.js `r188` Baseline | `ather3d` v0.1 Target | `ather3d` v1.0 Target |
| --- | ---: | ---: | ---: |
| Minimal Shadowed PBR Cube (gzip lvl 9) | `125.61 KB` (WebGL) / `215.06 KB` (WebGPU) | **`< 35 KB`** (v0.2 measures `11.54 KB`) | **`< 45 KB`** (w/ Forward+) |
| Runtime Dependencies | `0` | **`0`** | **`0`** |
| TypeScript Strictness | External `@types/three` | First-party `strict` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` | Same + full API stability (SemVer 1.x) |
| 100k-tri Raycast Latency | `4.824 ms` (brute force) | **`< 0.05 ms`** (native SAH BVH) | **`< 0.02 ms`** (WASM SIMD opt-in) |
| 10k-node Matrix Update (10 dirty) | `0.311 ms` ($O(N)$) | **`< 0.02 ms`** ($O(\text{dirty})$) | **`< 0.01 ms`** (SoA TypedArrays) |
| SPA Unmount GPU Memory Leaks | Manual (easy to leak) | **0 bytes** (`using` / ref-counted handles) | **0 bytes** + LRU budget eviction |
| Device-Loss Recovery | WebGL only (WebGPU manual) | Descriptor-replay HAL hook (v0.2: automatic on both GPU backends) | Full transparent async replay |

### Milestone Phases
- **v0.1 (Completed Prototype in This Repo):** Zero-dep strict TS monorepo subpaths, dirty-epoch `SceneNode`, ref-counted `ResourceHandle` (`Symbol.dispose`), explicit `'webgpu'` / `'webgl2'` / `'headless'` HAL, typed `MaterialGraph` → WGSL + GLSL 300 es, flat-array SAH `MeshBVH` + `SceneBVH`, `OrbitController`, glTF `.glb` chunk parser, zero-copy `importThreeScene`, verified `minimal-pbr-cube.ts`.
- **v0.2 (Current):**
  - **Browser backends:** WebGPU and WebGL 2 pass executors with per-draw uniforms, shadow maps and instancing.
  - **Textures:** sRGB and linear textures with mipmaps and per-texture samplers.
  - **glTF loading:** `loadGLB` / `loadGLTF` build hierarchies, PBR materials and textures (embedded, data-URI or external).
  - **Device-loss recovery:** automatic on both GPU backends.
  - **Verification:** a browser demo checked in headless Chrome on both backends.
- **v0.5 (Production Beta):** Clustered Forward+ lighting, transient render-target aliasing `RenderGraph`, HTTP Range progressive glTF streaming + unified worker pool + OPFS cache, production KTX2/Meshopt decoder plugins.
- **v1.0 (LTS Release):** GPU-driven frustum + Hi-Z occlusion culling, meshlet visibility buffer path, animation state machine + IK + GPU crowd skinning, `PhysicsAdapter` (Rapier/Jolt), MSDF spatial UI, WebXR composition layers/anchors/depth-occlusion, DOM/ARIA accessibility bridge, and standalone virtualized Inspector/Editor.
