# Feature Gap Analysis & Prioritized Backlog — Three.js (`r188`) vs. Next-Gen Requirements

> Covers **Phase 3 (Missing Features & Next-Gen Innovation Opportunities, A–J)** and **Phase 5 (Feature Prioritization Backlog)** grounded directly in the `three@0.188.0` inventory and engineering audit.

---

## Part 1 — Missing Capabilities & Innovation Opportunities (Domains A–J)

### A. Intelligent Resource Management
- **Current Three.js (`r188`) state:** Manual `.dispose()` across geometries, materials, textures, render targets, skeletons, and `Object3D` (`r186` `#34141` event-only). Zero reference counting, zero `Symbol.dispose` support, zero GPU memory budget enforcement, zero automatic leak detection in core. (`examples/jsm/inspector/tabs/Memory.js` exists only for WebGPU `Inspector`.)
- **Missing next-gen capabilities:**
  - Deterministic **reference-counted `ResourceHandle<T>`** with safe shared-asset ownership.
  - **TC39 Explicit Resource Management** (`using` / `[Symbol.dispose]()` / `[Symbol.asyncDispose]()`).
  - Opt-in **orphan GC sweep** (`WeakRef` / `FinalizationRegistry` dev-mode leak warnings pointing to allocation stack traces).
  - **GPU memory budgets** with soft eviction hooks (e.g., LRU mip/texture downgrade) and ring-buffer / transient target pooling.

### B. Advanced Performance Infrastructure
- **Current Three.js (`r188`) state:** Classic `WebGLRenderer` is forward-only with light-count shader recompiles; `WebGPURenderer` has opt-in `ClusteredLightsNode` (`examples/jsm/tsl/lighting/`) and experimental `MeshletDrawingPipeline` / `VisibilityBufferDrawingPipeline` addons. `InstancedMesh` and `BatchedMesh` are manual. No core BVH (`Raycaster` is $O(F)$ brute force). `GPUTimer` exists for WebGPU but lacks a full frame-graph pass profiler or dynamic resolution governor.
- **Missing next-gen capabilities:**
  - **Default Clustered Forward+ / Deferred** lighting path with zero shader recompilation when lights change.
  - **Native built-in SAH BVH** (`MeshBVH` + `SceneBVH`) delivering $O(\log n)$ raycasting and spatial queries out of the box.
  - **Automatic draw-call batching & instancing** keyed by pipeline/material layout.
  - **GPU-driven frustum + Hi-Z occlusion culling** with `drawIndirect` / `drawIndexedIndirect`.
  - **Automatic LOD generation & screen-space error selection** (with dithered crossfade) + **dynamic resolution scaling** targeting frame-time budgets (e.g., 16.6 ms / 11.1 ms XR).

### C. Better Asset Streaming
- **Current Three.js (`r188`) state:** `FileLoader` loads monolithic files (with `AbortController` bugs on coalesced URLs). `GLTFLoader` has zero `AbortSignal` support and decodes assets upfront. `KTX2Loader` / `DRACOLoader` manage separate worker pools without shared priority scheduling or progressive mip streaming.
- **Missing next-gen capabilities (complementing Khronos glTF extensions like `EXT_meshopt_compression`, `KHR_texture_basisu`, `KHR_draco_mesh_compression` rather than duplicating them):**
  - **Progressive glTF/GLB & HTTP Range-request streaming** (coarse LOD + low mips first, refining dynamically by camera distance).
  - **Unified worker scheduler** with priority queues, cancellation (`AbortSignal`), and backpressure limits.
  - **OPFS / IndexedDB content-addressed asset cache** using content hashes for instant repeat loads.
  - **Virtual texturing / tiled mip streaming** for gigapixel CAD, geospatial, and digital-twin textures.

### D. Modern Rendering Features
- **Current Three.js (`r188`) state:** Strong TSL addon momentum (`SSGINode`, `SSRNode`, `SSSNode`, `OITPassNode`, `TRAANode`, `TAAUNode`, `VXGINode`, `RayTracedRadiosity`, `TileShadowNode`, `LightProbeGrid`, `VolumeNodeMaterial`, `MeshSSSNodeMaterial`).
- **Missing next-gen capabilities:**
  - Promoting fragmented experimental TSL nodes into a **cohesive, tested HDR Render Graph** with automatic transient render-target aliasing.
  - **Froxel volumetric lighting/fog** integrated with shadowed lights.
  - **PCSS / Virtual Shadow Maps** (beyond classic PCF/VSM and standalone `CSM`).
  - **Unified hair/fabric BSDF standards**, production-ready **weighted blended / per-pixel OIT**, and **box-projected reflection probe blending**.
  - **WebGPU ray-tracing readiness** (tracking W3C WebGPU ray-query proposals) and standardized **path-tracing bridge** (`three-gpu-pathtracer`-style progressive convergence).
  - **Statically typed shading language** compiling cleanly to both WGSL and GLSL 300 es without runtime string patching.

### E. Advanced Animation
- **Current Three.js (`r188`) state:** `AnimationMixer` / `AnimationClip` / `KeyframeTrack` + `Skeleton` + `CCDIKSolver` addon. `PropertyBinding.findNode` is $O(T \times N)$; `Skeleton.update` unconditionally uploads `boneTexture` every frame.
- **Missing next-gen capabilities:**
  - **Animation state machines & typed blend trees/graphs** (1D/2D blend spaces, transition conditions, root motion extraction).
  - **FABRIK + analytical two-bone IK**, **skeleton retargeting**, and **motion matching** hooks.
  - **Keyframe curve compression** (quaternion smallest-three, adaptive tolerance decimation).
  - **GPU compute skinning & Vertex Animation Textures (VAT)** for thousands of animated crowd agents.
  - **Secondary spring-bone / ragdoll physics coupling**.

### F. Physics & Collision Systems
- **Current Three.js (`r188`) state:** Three thin demo wrappers (`AmmoPhysics.js`, `JoltPhysics.js`, `RapierPhysics.js`) and `RapierHelper.js` — no shared interface, no collision query abstraction, no interpolation helper.
- **Missing next-gen capabilities:**
  - Standardized **`PhysicsAdapter` contract** (swappable Rapier / Jolt / Ammo backends).
  - Unified **raycast / shapecast / overlap / sweep query** interface sharing BVH spatial semantics.
  - **Fixed-timestep accumulator with render-transform interpolation** and deterministic snapshot/rollback helpers for multiplayer/simulations.

### G. Developer Experience & Engine Essentials
- **Current Three.js (`r188`) state:** In-repo `devtools/` Chrome extension (1 Hz polling) and WebGPU-only `examples/jsm/inspector/` (`TSLGraphEditor`, `Memory`, `Performance`, `ColorGrading`). No runtime validation mode for NaNs/invalid uniforms; `@types/three` external; ~124–215 KB gzipped minimal bundle.
- **Missing next-gen capabilities:**
  - **True tree-shaking: `< 35–50 KB` gzipped** for a shadowed PBR cube (achieved in `ather3d` prototype!).
  - **Zero-cost-when-disabled dev validation mode** (NaN transforms, mismatched attribute sizes, shader compile source maps, disposed-handle use-after-free checks).
  - **Unified toggleable in-app DevTools Inspector** working across both WebGPU and WebGL2 with draw-call step-through, frame-graph pass timings, and GPU memory leak diffs.
  - **Native MSDF 2D/3D spatial UI layer** (crisp resolution-independent typography & layout inside 3D scenes).

### H. Accessibility & Interaction
- **Current Three.js (`r188`) state:** Canvas is an opaque bitmap to screen readers and keyboard users; individual controls (`OrbitControls`, `DragControls`) handle raw DOM events inconsistently.
- **Missing next-gen capabilities:**
  - **Semantic scene accessibility tree** projecting focusable `SceneNode` descriptors into synchronized hidden DOM/ARIA elements (keyboard `Tab` order, `aria-label`, `aria-live` state announcements).
  - **Unified pointer/touch/gesture input abstraction** (pinch, pan, twist, inertial drag, gamepad).
  - **Dynamic DPR budgeting** and **`prefers-reduced-motion` awareness** built into camera controllers and animation loops.

### I. WebXR & Spatial Computing
- **Current Three.js (`r188`) state:** `WebXRManager` / `XRManager` + `WebXRDepthSensing` + addon hand models and `XRPlanes`. Active fixes landing on `origin/dev` (`#36113`, `#36115`) for WebGPU XR framebuffer scale and foveation.
- **Missing next-gen capabilities (grounded in actual W3C WebXR Device API modules):**
  - Unified **WebXR Anchors Module** wrapper with persistent anchor recovery semantics.
  - **WebXR Plane/Mesh Detection & Scene Understanding** standardized occlusion geometry pipeline.
  - **Depth-sensing GPU occlusion compositing** helper integrated directly into the render graph.
  - **WebXR Composition Layers** (`XRProjectionLayer`, `XRQuadLayer`, `XREquirectLayer`) for razor-sharp UI text in headsets.
  - **XR diagnostics overlay** (reprojection, frame timing, foveation level, reference-space drift).

### J. Scene Editor & Visual Tooling
- **Current Three.js (`r188`) state:** Classic `editor/` app (WebGL2-centric, basic JSON history, no TSL node editor tab, no multi-object bulk editing, no virtualized tree) plus a separate WebGPU `TSLGraphEditor` inside `examples/jsm/inspector/`.
- **Missing next-gen capabilities (strictly separated from runtime core):**
  - **Virtualized searchable scene hierarchy** capable of smoothly handling 100k+ CAD/digital-twin nodes.
  - **Multi-object selection & transactional undo/redo** with diffable command logs.
  - **Unified node material graph editor**, **animation curve timeline**, **asset browser with KTX2/glTF preview**, and **live GPU profiler panel**.
  - **CRDT-based multiplayer collaboration** for enterprise design reviews.

---

## Part 2 — Feature Prioritization Backlog (Phase 5)

**Classification Key:** `1` Confirmed bug | `2` Performance improvement | `3` Missing core capability | `4` Missing addon | `5` DX improvement | `6` Documentation improvement | `7` Experimental feature | `8` External integration opportunity.  
**Score Scale (1–10):** `Imp` Impact | `Cmp` Complexity (10=hardest) | `Adp` Adoption | `Rsk` Regression Risk (10=highest) | `Up` Upstream Acceptance Likelihood (10=most likely).

| ID | Proposal | Cat | Imp | Cmp | Adp | Rsk | Up | Target Track |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | --- |
| P1 | Fix `BatchedMesh._updateDrawParameters()` `ArrayCamera` world-space frustum culling | 1 | 8 | 2 | 6 | 2 | 9 | **Upstream PR #1** |
| P2 | Fix `FileLoader` coalesced abort isolation, per-caller `LoadingManager` & lost HTTP headers | 1 | 9 | 3 | 9 | 3 | 9 | **Upstream PR #2** |
| P3 | Optimize `InstancedMesh.raycast()` zero-scale skip (+ `BatchedMesh` `material===undefined` early-out) | 2 | 7 | 2 | 8 | 1 | 9 | **Upstream PR #3** |
| P4 | Cache/index node lookups during `AnimationMixer` binding (`PropertyBinding` $O(T+N)$) | 2 | 8 | 3 | 8 | 2 | 8 | **Upstream PR #4** |
| P5 | Skip redundant `boneTexture.needsUpdate` in `Skeleton.update()` + remove dead `Object3D.toJSON` `_drawRanges` | 2 / 1 | 7 | 2 | 8 | 1 | 9 | **Upstream PR #5** |
| P6 | Add `Mesh.raycast()` QUnit test (replacing last `QUnit.todo` in repo) | 5 | 5 | 2 | 7 | 1 | 10 | Upstream Follow-up |
| P7 | Propagate `AbortSignal` through `GLTFLoader`, `DRACOLoader`, `KTX2Loader` | 4 | 8 | 5 | 9 | 3 | 7 | Upstream RFC |
| P8 | `disposeHierarchy()` opt-in addon + `RenderObjects` retention guide | 4 / 6 | 8 | 3 | 9 | 2 | 7 | Upstream Addon + Docs |
| P9 | Opt-in WebGPU `device.lost` descriptor-replay recovery layer | 3 | 9 | 7 | 8 | 4 | 5 | Upstream RFC / **`ather3d` Core** |
| P10 | Ref-counted `ResourceHandle<T>` + `Symbol.dispose` (`using`) + leak detector | 3 | 10 | 5 | 10 | 3 | 2 | **`ather3d` Core** |
| P11 | Native flat-array SAH `MeshBVH` + `SceneBVH` ($O(\log n)$ raycasting) | 3 | 10 | 6 | 10 | 2 | 3 | **`ather3d` Core** (Upstream uses `three-mesh-bvh`) |
| P12 | Dirty-epoch `SceneNode` transform propagation ($O(\text{dirty})$) | 2 | 8 | 4 | 9 | 2 | 2 | **`ather3d` Core** |
| P13 | Strictly typed `MaterialGraph` AST compiling to WGSL & GLSL 300 es | 3 | 10 | 8 | 9 | 3 | 2 | **`ather3d` Core** |
| P14 | True tree-shaking `< 35 KB` gzipped shadowed PBR cube + subpath exports | 3 | 10 | 7 | 10 | 2 | 2 | **`ather3d` Core** |
| P15 | Default Clustered Forward+ render graph w/ transient target aliasing | 2 | 9 | 8 | 9 | 3 | 5 | Upstream Addon / **`ather3d` v0.5** |
| P16 | Progressive glTF Range streaming + unified worker scheduler + OPFS cache | 3 | 9 | 8 | 8 | 3 | 4 | **`ather3d` v0.5** / Addon |
| P17 | Standardized `PhysicsAdapter` (Rapier/Jolt/Ammo) + fixed-step interpolation | 8 | 8 | 5 | 8 | 2 | 6 | Upstream RFC / **`ather3d` Package** |
| P18 | Semantic DOM/ARIA accessibility bridge + keyboard nav + `prefers-reduced-motion` | 4 | 7 | 5 | 7 | 2 | 6 | Addon / **`ather3d` Package** |
| P19 | Animation state machine, blend graphs, FABRIK/2-bone IK & GPU crowd skinning | 4 | 8 | 7 | 8 | 2 | 4 | **`ather3d` Package** |
| P20 | GPU-driven Hi-Z occlusion culling + meshlet visibility buffer | 7 | 9 | 9 | 7 | 5 | 5 | Upstream Experimental / **`ather3d` v1.0** |
| P21 | Unified WebXR Anchors/Planes/Depth-Occlusion + Composition Layers | 4 | 7 | 6 | 6 | 3 | 6 | Addon / **`ather3d` Package** |
| P22 | MSDF crisp 2D/3D spatial UI renderer | 4 | 8 | 6 | 8 | 1 | 5 | **`ather3d` Package** |
| P23 | Separate virtualized Scene Editor w/ multi-select, TSL graph & CRDT collab | 5 | 8 | 9 | 7 | 1 | 4 | External Tooling |

### Detailed Justification for Top Proposals (All 9 Required Attributes)

- **P1 — `BatchedMesh` `ArrayCamera` Frustum Culling (`AUDIT-06`):**
  - *Why it matters:* Fixes silent culling failures in WebXR and multi-view stereo rendering. *Who benefits:* WebXR, VR/AR, and split-screen developers using `BatchedMesh`. *Existing API:* `BatchedMesh._updateDrawParameters()`. *Why it falls short:* Tests local-space spheres against world-space `FrustumArray`. *Implementation sketch:* Premultiply instance matrix by `this.matrixWorld` when `camera.isArrayCamera === true`. *Placement:* Core (`src/objects/BatchedMesh.js`). *Backward compat:* Strictly fixes broken behavior. *Testing:* New QUnit parity test comparing `PerspectiveCamera` vs `ArrayCamera`. *Docs:* None needed (bug fix).
- **P2 — `FileLoader` Coalesced Abort, Manager Sync & Headers (`AUDIT-13`):**
  - *Why it matters:* Prevents silent cross-caller request cancellation, hung `LoadingManager` progress bars, and stripped MIME types on streamed fetches. *Who benefits:* All Three.js apps doing concurrent asset loads. *Existing API:* `FileLoader.load()` / `abort()`. *Why it falls short:* Single shared `AbortController`, skipped `itemStart`/`itemEnd` for duplicate callers, `new Response(stream)` drops headers. *Implementation sketch:* Per-caller entry `{ onLoad, onProgress, onError, manager, aborted }`, forward `{ headers: response.headers, status: response.status, statusText: response.statusText }`, abort underlying fetch only when all callers abort. *Placement:* Core (`src/loaders/FileLoader.js`). *Backward compat:* 100% compatible. *Testing:* QUnit tests with mock `fetch` + `ProgressEvent`. *Docs:* JSDoc update on `FileLoader#abort`.
- **P3 — `InstancedMesh` Zero-Scale Raycast Skip + `BatchedMesh` Guard (`AUDIT-07`, `AUDIT-10`):**
  - *Why it matters:* Eliminates >95% wasted raycast CPU time when instances are hidden via zero scale, and avoids unnecessary bounds work when `material === undefined`. *Who benefits:* Interactive CAD, scatter/foliage, and particle-like instanced apps. *Existing API:* `InstancedMesh.raycast()` / `BatchedMesh.raycast()`. *Why it falls short:* Runs matrix invert + `_mesh.raycast()` on singular `det === 0` matrices. *Implementation sketch:* Check `_instanceLocalMatrix.determinant() === 0` (skip degenerate instances); add `if ( this.material === undefined ) return;` to `BatchedMesh.raycast()`. *Placement:* Core. *Backward compat:* 100% compatible (singular matrices cannot enclose non-degenerate volume hits). *Testing:* QUnit tests + benchmark. *Docs:* None needed.
- **P4 — `PropertyBinding` / `AnimationMixer` Node Lookup Cache (`AUDIT-15`):**
  - *Why it matters:* Cuts clip-binding complexity from $O(T \times N)$ to $O(T + N)$ on complex glTF skeletons and hierarchies. *Who benefits:* Games, avatars, crowd systems, and CAD animation viewers. *Existing API:* `PropertyBinding.findNode()` / `AnimationMixer._bindAction()`. *Why it falls short:* Performs fresh DFS subtree traversal for every single track. *Implementation sketch:* Build a first-match `Map` of node `name` / `uuid` (and bone names) per root inside `AnimationMixer._bindAction` (or opt-in `nodeCache` param on `PropertyBinding.create`). *Placement:* Core (`src/animation/PropertyBinding.js`, `AnimationMixer.js`). *Backward compat:* 100% compatible, preserves exact DFS first-match order. *Testing:* QUnit parity tests (duplicate names, bone priority, UUID) + benchmark. *Docs:* Brief internal JSDoc comment.
- **P5 — `Skeleton.update()` Dirty Check + `Object3D.toJSON()` Dead Field Removal (`AUDIT-16`, `AUDIT-05`):**
  - *Why it matters:* Eliminates redundant GPU bone-texture uploads on idle skinned meshes and cleans up obsolete `undefined` fields in serialized `BatchedMesh` JSON. *Who benefits:* Every app with skinned characters or JSON serialization. *Existing API:* `Skeleton.update()`, `Object3D.toJSON()`. *Why it falls short:* Unconditionally sets `boneTexture.needsUpdate = true`; serializes removed `_drawRanges`/`_reservedRanges`. *Implementation sketch:* Track `changed` flag while copying `_offsetMatrix.elements` to `boneMatrices`; delete lines 1402–1403 in `Object3D.js`. *Placement:* Core. *Backward compat:* 100% compatible (`computeBoneTexture()` still sets initial `needsUpdate = true`). *Testing:* QUnit assertions on `boneTexture.version` and `BatchedMesh.toJSON()` keys. *Docs:* None needed.
- **P10–P14 — `ather3d` Clean-Slate Core Pillars:**
  - *Why they matter:* Solve Three.js's structural bottlenecks (manual disposal leaks, 124–215 KB baseline bundle, brute-force raycasting, $O(N)$ matrix updates, untyped GLSL/TSL split) that cannot be changed upstream without breaking backward compatibility for millions of Three.js users. *Who benefits:* Web app teams building high-reliability SPAs, CAD, digital twins, configurators, and next-gen WebGPU apps. *Placement:* `ather3d` core subpaths (`./core`, `./spatial`, `./shading`, `./hal`, `./renderer`). *Backward compat:* Clean-slate SemVer `0.1.0+`, bridged via zero-copy `ather3d/interop-three` + `.glb` parser. *Testing:* Full `tsc --noEmit` + Node unit/integration tests on headless HAL backend + esbuild size CI gate. *Docs:* `ATHER3D_ARCHITECTURE.md`.
