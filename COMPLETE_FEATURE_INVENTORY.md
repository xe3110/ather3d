# Complete Feature Inventory — Three.js (`three@0.188.0` / `r188`)

> **Audit Baseline:** GitHub tag `r188` (`ef8cc6431ec0caea30aa9326dcf5d55d83f77391`), npm `three@0.188.0`, `@types/three@0.188.0` (external repository `three-types/three-ts-types`).  
> **Development Branch Comparison:** `origin/dev` at `a0a285b` (12 commits ahead of `r188`; 20 files changed, +620 / −243 lines).

---

## Executive Repository Overview

| Metric | Value (`r188`) | Notes |
| --- | --- | --- |
| Package version & license | `0.188.0` / MIT | Monthly `0.x.y` non-SemVer cadence (`rNNN` -> `0.NNN.0`) |
| Runtime dependencies | `0` | Zero runtime dependencies; devDependencies only |
| `src/` JavaScript files | `766` | Includes `293` in `src/renderers/` and `225` in `src/nodes/` |
| `examples/jsm/` addon files | `488` | Exposed via both `./addons/*` and `./examples/jsm/*` |
| `examples/*.html` demos | `619` | Broad WebGL2, WebGPU, TSL, XR, physics, and post-FX coverage |
| `test/unit/src/` test files | `248` | `248 / 766` (`32.4%`) ratio; `12 / 293` (`4.1%`) in `src/renderers/`; `43 / 225` (`19.1%`) in `src/nodes/` |
| `test/unit/addons/` test files | `27` | `27 / 488` (`5.5%`) ratio |
| Remaining `QUnit.todo` stubs | `1` | `test/unit/src/objects/Mesh.tests.js:74` (`raycast`) |
| TypeScript declarations | External (`@types/three`) | No `"types"` field in `three/package.json` |
| Tree-shaking metadata | `"sideEffects": ["./src/nodes/**/*"]` | Marks all non-node modules pure, but node imports retain side effects |
| Built artifacts (`build/`) | `three.core.js` (1.4 MB), `three.module.js` (659 KB), `three.nodes.js` (1.0 MB), `three.webgpu.js` (1.4 MB), `three.tsl.js` (10 KB), `three.cjs` (631 B deprecated wrapper) | Rollup ESM output (`utils/build/rollup.config.js`); CJS entry emits `THREE_CJS_DEPRECATED` via `require(esm)` |
| Module exports (`package.json`) | `.`, `./examples/fonts/*`, `./examples/jsm/*`, `./addons`, `./addons/*`, `./src/*`, `./webgpu`, `./tsl` | Clean ES module entrypoints for WebGL2, WebGPU, and TSL |
| Developer docs & AI context | `docs/`, `manual/`, `tsl/`, `docs/llms.txt`, `docs/llms-full.txt`, `llms.txt` | JSDoc 4 pipeline (`npm run build-docs`) + automated LLM doc generation |

### Key `r186`–`r188` Baseline Shifts (Verified in Source)
- **`r179` (`#31276`):** `FileLoader` gained an internal `AbortController` and `abort()` method; `LoadingManager.abortController` added.
- **`r183`:** `PostProcessing` refactored/renamed toward `RenderPipeline` (`src/renderers/common/RenderPipeline.js`; legacy `PostProcessing.js` alias still exported).
- **`r186` (`#34141`):** `Object3D.prototype.dispose()` added (`src/core/Object3D.js:1697–1711`); dispatches `{ type: 'dispose' }` only (shallow event hook, does not dispose geometry/material/children).
- **`r186` (`#33878`):** `BufferGeometryUtils.toTrianglesDrawMode()` mutates in-place.
- **`r187` (`#34585`):** `CubeUVReflectionMapping` removed; `PMREMGenerator` now generates cube render targets directly (`src/renderers/common/extras/PMREMGenerator.js`).
- **`r187` (`#34460`):** `WebGLRenderer.setViewport()` / `setScissor()` no longer scale by pixel ratio when a render target is bound.
- **`r188` (`#35507`):** `Float16BufferAttribute` uses native `Float16Array`.
- **`r188` (`#35570`, `#35580`):** `iblIrradiance` removed; `AmbientLight` and `HemisphereLight` add indirect specular reflections on standard/physical materials.
- **`r188`:** `Object3D.DEFAULT_MATRIX_AUTO_UPDATE` and `DEFAULT_MATRIX_WORLD_AUTO_UPDATE` deprecated (`src/core/Object3D.js:1721–1759`).

### `r188` → `origin/dev` Diff Summary (12 Commits)
- `a0a285b` / `41fa1e6` / `e3906e9` (`#36115`, `#36113`, `#36114`): `XRManager` framebuffer scale factor in WebGPU XR, foveation ordering, JSDoc return type.
- `7b091ad` (`#36112`): `InstancedMesh.raycast()` supports morph data (introduces a subtle `_mesh.morphTargetInfluences` singleton leak — documented in `ENGINEERING_AUDIT.md`).
- `4ce9a10` / `8a3a51a` (`#36103`, `#35716`): `TRAANode` / `TAAUNode` / `SSAAPassNode` / `Reprojection` `useMotionDepthTest`.
- `37a5beb` (`#36075`): `WebGPURenderer` adds `options` to `compile()` / `compileAsync()`.
- `25138ad` (`#36102`): `Bindings.updateSharedForRender()` honors shared storage buffers.
- `210d9a2` (`#36101`): `MaterialNode` type fix in default branch.
- `dc6e163` (`#36105`): Rollup dependency bump.

### Architecture Split: WebGL2 vs. WebGPU/TSL
- **Classic WebGL2 stack:** `src/Three.js` → `WebGLRenderer` (3,818 lines) + `src/renderers/webgl/` (30 modules) + `src/renderers/shaders/` (132 GLSL chunk/lib modules).
- **Modern Node / Dual-Backend stack:** `src/Three.WebGPU.js` → `Renderer` (4,417 lines, `src/renderers/common/`) + `WebGPUBackend` (3,421 lines, `src/renderers/webgpu/`) **or** `WebGLBackend` (`src/renderers/webgl-fallback/`) + `src/nodes/` (225 modules) compiled via `WGSLNodeBuilder` or `GLSLNodeBuilder`.

---

## Inventory Tables (All 15 Capability Domains)

> **Column Key:** `Feature Name` | `Implementation Location` | `Core or Addon` | `Supported Renderer(s)` | `Known Limitations` | `Relevant Tests` | `Potential Improvements`

### A. Rendering

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| `WebGLRenderer` | `src/renderers/WebGLRenderer.js` (3,818 LOC), `src/renderers/webgl/*` | Core | WebGL2 only (WebGL1 dropped r163) | Monolithic coupling pulls `ShaderLib`/`ShaderChunk`/`WebGLPrograms`; forward-only light loop; high baseline bundle (~150+ KB gzip) | `WebGLExtensions.tests.js`, `WebGLRenderLists.tests.js`, E2E screenshot suite | Split optional features; modularize state/program compilation |
| `WebGPURenderer` & `Renderer` | `src/renderers/webgpu/WebGPURenderer.js`, `WebGPUBackend.js` (3,421 LOC), `src/renderers/common/Renderer.js` (4,417 LOC) | Core (`three/webgpu`) | WebGPU (primary) + WebGL2 fallback (`WebGLBackend`) | Requires `await renderer.init()`; no automatic device-loss recovery replay; `ShaderMaterial`/`onBeforeCompile` unsupported; `12 / 293` renderer unit tests | `WebGPUBackend.tests.js`, `test/e2e/puppeteer.js --webgpu` | Auto-recovery via descriptor replay; expand unit/parity tests |
| `WebGLBackend` (fallback) | `src/renderers/webgl-fallback/WebGLBackend.js`, `nodes/GLSLNodeBuilder.js` | Core (`three/webgpu`) | WebGL2 | Slight behavior/feature gaps vs native WebGPU (compute emulation limits, indirect draws, storage textures) | `WebGLNodesHandler.tests.js` | Explicit capability negotiation contract |
| `SVGRenderer` / `Projector` | `examples/jsm/renderers/SVGRenderer.js`, `Projector.js` | Addon | Software/DOM SVG | CPU-bound painter's sort; no shadows, PBR, or complex blending | None | Mark maintenance-only or document perf bounds |
| `CSS3DRenderer` / `CSS2DRenderer` | `examples/jsm/renderers/CSS3DRenderer.js`, `CSS2DRenderer.js` | Addon | DOM/CSS | No depth occlusion against WebGL/WebGPU canvas; DOM layout thrashing at scale | None | Integrate with unified spatial UI / MSDF layer |
| Capabilities & Fallbacks | `examples/jsm/capabilities/WebGL.js`, `WebGPU.js`, `src/renderers/common/Backend.js` | Addon / Core | WebGL2 / WebGPU | Runtime feature-flag drift between `WebGLCapabilities` and `WebGPUCapabilities` | `WebGLExtensions.tests.js` | Unified typed capability report object |
| Render Targets (2D, 3D, Array, Cube, MRT) | `src/renderers/WebGLRenderTarget.js`, `WebGL3DRenderTarget.js`, `WebGLArrayRenderTarget.js`, `WebGLCubeRenderTarget.js`, `src/renderers/common/CubeRenderTarget.js`, `StorageTexture.js`, `Storage3DTexture.js`, `StorageArrayTexture.js` | Core | WebGL2 / WebGPU | Split classes between classic WebGL and `common/`; manual resize/disposal | `WebGLRenderTarget*.tests.js`, `WebGLCubeRenderTarget.tests.js` | Unify target descriptors across backends |
| `CanvasTarget` & Multiple Contexts | `src/renderers/common/CanvasTarget.js` | Core (`three/webgpu`) | WebGPU / WebGL2 | Separate renderer instances duplicate caches/GPU memory per WebGL context; browser context cap | None | Shared device / multi-canvas swapchain support |
| Viewports & Scissors | `WebGLRenderer.setViewport/setScissor`, `Renderer.setViewport/setScissor` | Core | WebGL2 / WebGPU | `r187` breaking change: no longer DPR-scaled when render target bound | E2E tests | Consistent logical-vs-physical pixel typing |
| Multi-Camera / `BundleGroup` | `src/cameras/ArrayCamera.js`, `StereoCamera.js`, `src/renderers/common/BundleGroup.js` | Core | WebGL2 / WebGPU | `BatchedMesh` frustum culling uses world frustum against local sphere on `ArrayCamera` (`BatchedMesh.js:1690–1796`) | `ArrayCamera.tests.js`, `StereoCamera.tests.js` | Fix `ArrayCamera` space mismatch; expose render bundles widely |
| Instanced & Batched Rendering | `src/objects/InstancedMesh.js`, `BatchedMesh.js` (1,882 LOC), `Mesh.count` (WebGPU) | Core | WebGL2 / WebGPU | No automatic batching; `BatchedMesh` lacks `multiDrawElementsInstanced` in WebGL; `copy()` drops some fields; CPU `bufferSubData` spikes | `InstancedMesh.tests.js`, `BatchedMesh.tests.js` | Add `multiDrawElementsInstanced`, fix `copy()` & `raycast()`, GPU culling |
| Drawing Pipelines (Meshlet / Visibility Buffer) | `src/renderers/common/StandardDrawingPipeline.js`, `examples/jsm/pipelines/MeshletDrawingPipeline.js`, `VisibilityBufferDrawingPipeline.js`, `examples/jsm/utils/MeshletGeometryUtils.js` | Core / Addon | WebGPU (primarily) | Experimental addons; limited docs and tooling integration | `MeshletDrawingPipeline.tests.js` | Benchmark and promote mature pieces to core render graph |
| Depth / Stencil / Reverse-Z / Logarithmic Depth | `WebGLRenderer({ reversedDepthBuffer })`, `logarithmicDepthBuffer`, `src/renderers/common/Renderer.js` | Core | WebGL2 / WebGPU | NDC depth differs (`[-1, 1]` GL vs `[0, 1]` WebGPU); log-depth hurts early-Z on mobile | E2E tests | Standardize reverse-Z `[1, 0]` as default on WebGPU |
| Transparency / Blending / OIT | `src/renderers/common/BlendMode.js`, `RenderList.js`, `examples/jsm/tsl/display/OITPassNode.js` | Core / Addon | WebGL2 / WebGPU | Default back-to-front object centroid sort breaks intersecting translucency; OIT is TSL addon only | `WebGLRenderLists.tests.js` | Document OIT node; expose per-target blend modes clearly |
| Tone Mapping & Color Management | `src/math/ColorManagement.js`, `src/renderers/webgl/WebGLOutput.js`, `src/nodes/display/ToneMappingNode.js` | Core | WebGL2 / WebGPU | Manual output-pass sync in `EffectComposer`; easy to double-tonemap | `ColorManagement.tests.js`, `ColorSpaces.tests.js` | Built-in linear HDR render graph with automatic output transform |
| MSAA / Anti-Aliasing | Renderer `{ antialias }`, `examples/jsm/tsl/display/FXAANode.js`, `SMAANode.js`, `TRAANode.js`, `TAAUNode.js`, `SSAAPassNode.js` | Core / Addon | WebGL2 / WebGPU | No default AA in `EffectComposer` without multisampled RT; TAA/TRAA are TSL addons | E2E tests | First-class motion vectors + TRAA in `RenderPipeline` |

### B. Scene Graph & Spatial Systems

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| `Scene` & `Object3D` | `src/scenes/Scene.js`, `src/core/Object3D.js` (1,772 LOC), `Group.js` | Core | All | Full-tree `updateMatrixWorld()` traverses all `N` nodes every frame even when static (`Object3D.js:1203–1242`); shallow `dispose()` only emits event | `Scene.tests.js`, `Object3D.tests.js`, `Group.tests.js` | Dirty-epoch / dirty-bit subtree skipping; optional ref-counted disposal |
| `Mesh`, `SkinnedMesh`, `InstancedMesh`, `BatchedMesh` | `src/objects/Mesh.js`, `SkinnedMesh.js`, `InstancedMesh.js`, `BatchedMesh.js` | Core | WebGL2 / WebGPU | `Mesh.raycast` ignores `det===0` matrix inversion safety; brute-force triangle loops | `Mesh.tests.js` (`raycast` is `QUnit.todo`!), `SkinnedMesh.tests.js`, `InstancedMesh.tests.js`, `BatchedMesh.tests.js` | Complete `Mesh.raycast` test; optional BVH hook; safe zero-det skip |
| `Points`, `Line`, `LineSegments`, `LineLoop`, `Sprite`, `LOD` | `src/objects/Points.js`, `Line.js`, `LineSegments.js`, `LineLoop.js`, `Sprite.js`, `LOD.js` | Core | WebGL2 / WebGPU | Native WebGL/WebGPU lines capped at 1px; `LOD` is distance-only (no screen-space error or smooth crossfade) | Unit tests in `test/unit/src/objects/` | Screen-space error LOD + crossfade; unify wide lines (`Line2`) |
| `ClippingGroup` | `src/objects/ClippingGroup.js` | Core (`three/webgpu`) | WebGPU / WebGLBackend | Not available in classic `WebGLRenderer` | None | Document backend scope explicitly |
| `Layers` | `src/core/Layers.js` | Core | All | Fixed 32-bit signed integer bitmask ceiling (`0..31`) | `Layers.tests.js` | Allow 64-bit `bigint` or tagged masks in next-gen APIs |
| Transforms (Local/World/Pivot) | `src/core/Object3D.js` (`pivot`, `matrix`, `matrixWorld`) | Core | All | `lookAt()` / `attach()` do not support non-uniformly scaled parents; `DEFAULT_MATRIX_AUTO_UPDATE` deprecated in `r188` | `Object3D.tests.js` | Document shear limitations; dirty-epoch matrix updates |
| Frustum Culling & Bounds | `src/math/Frustum.js`, `FrustumArray.js`, `Box3.js`, `Sphere.js` | Core | All | No occlusion culling in core (only opt-in `occlusionTest` query count in `RenderList`); bounding spheres not auto-updated on dynamic vertices | `Frustum.tests.js`, `Box3.tests.js`, `Sphere.tests.js` | GPU-driven Hi-Z occlusion culling; auto-dirty bounds |
| Spatial Acceleration (`Octree`) | `examples/jsm/math/Octree.js`, `helpers/OctreeHelper.js` | Addon | CPU (all) | No native BVH in core; `Octree` is simple static capsule/ray collision only | `Octree.tests.js` | Core/official SAH BVH addon (or built-in in `ather3d`) |

### C. Geometry

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| Built-in Primitives (20 shapes) | `src/geometries/BoxGeometry.js`, `SphereGeometry.js`, `CapsuleGeometry.js`, `CylinderGeometry.js`, `ExtrudeGeometry.js`, `LatheGeometry.js`, `TubeGeometry.js`, `TorusKnotGeometry.js`, etc. | Core | All | Synchronous main-thread generation; `PolyhedronGeometry` allocates intermediate arrays | `21` tests in `test/unit/src/geometries/` | Optional indexed/packed vertex options |
| `BufferGeometry` & `BufferAttribute` | `src/core/BufferGeometry.js`, `BufferAttribute.js`, `GLBufferAttribute.js`, `Float16BufferAttribute` (`Float16Array` in `r188`) | Core | All | No built-in BVH, ref-counting, or automatic vertex attribute deduplication | `BufferGeometry.tests.js`, `BufferAttribute.tests.js` | Ref-counted GPU buffer handles; optional quantization |
| Interleaved & Instanced Attributes | `src/core/InterleavedBuffer.js`, `InterleavedBufferAttribute.js`, `InstancedBufferAttribute.js`, `InstancedInterleavedBuffer.js`, `InstancedBufferGeometry.js` | Core | WebGL2 / WebGPU | Historical WebGPU validation quirks when resizing/disposing interleaved buffers | Unit tests in `test/unit/src/core/` | Strict alignment validation in dev mode |
| Addon Geometries | `examples/jsm/geometries/RoundedBoxGeometry.js`, `ConvexGeometry.js`, `DecalGeometry.js`, `ParametricGeometry.js`, `TextGeometry.js`, `LoftGeometry.js`, `TeapotGeometry.js`, `BoxLineGeometry.js` | Addon | All | `TextGeometry` relies on tessellated JSON fonts (high polycount, no MSDF crisp scaling) | None | Add MSDF text addon |
| Geometry Utilities & Modifiers | `examples/jsm/utils/BufferGeometryUtils.js`, `GeometryCompressionUtils.js`, `GeometryUtils.js`, `unwrapUVs.js`, `SeamStitchGenerator.js`, `GutterFillGenerator.js`, `modifiers/SimplifyModifier.js`, `EdgeSplitModifier.js`, `TessellateModifier.js` | Addon | All | `toTrianglesDrawMode` mutates in-place (`r186`); `SimplifyModifier` is pure JS (slower than meshoptimizer WASM) | `BufferGeometryUtils.tests.js`, `SeamStitchGenerator.tests.js`, `unwrapUVs.tests.js` | Worker-offloadable mesh simplification + LOD generation |
| Normals, Tangents & Morph Targets | `BufferGeometry.computeVertexNormals/computeTangents`, `morphAttributes`, `src/renderers/webgl/WebGLMorphtargets.js` | Core | WebGL2 / WebGPU | High morph target counts consume substantial data-texture VRAM; `computeTangents` requires indexed geometry + UVs | `BufferGeometry.tests.js` | Sparse/compressed morph targets |

### D. Materials & Shading

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| Classic Materials (`Basic`, `Lambert`, `Phong`, `Toon`, `Normal`, `Depth`, `Matcap`, `Shadow`, `Line`, `Points`, `Sprite`) | `src/materials/*.js` (18 classic classes) | Core | WebGL2 (auto-mapped to NodeMaterials in WebGPU) | Dual maintenance surface between GLSL `ShaderLib` and Node materials | `19` tests in `test/unit/src/materials/` | Convergence on TSL/node definitions |
| PBR Materials (`MeshStandardMaterial`, `MeshPhysicalMaterial`) | `src/materials/MeshStandardMaterial.js`, `MeshPhysicalMaterial.js` | Core | WebGL2 / WebGPU | Transmission, refraction, iridescence, clearcoat, sheen, dispersion, anisotropy supported; high shader permutation cost; `r188` changed Ambient/Hemi specular | `MeshStandardMaterial.tests.js`, `MeshPhysicalMaterial.tests.js` | Explicit shader permutation budget / ubershader option |
| `ShaderMaterial` & `RawShaderMaterial` | `src/materials/ShaderMaterial.js`, `RawShaderMaterial.js` | Core | **WebGL2 only** | **Incompatible with `WebGPURenderer`**; `onBeforeCompile` string-patching is fragile across releases | `ShaderMaterial.tests.js`, `RawShaderMaterial.tests.js` | Document migration to TSL; consider transpiler warning |
| Node Materials (`NodeMaterial`, `MeshSSSNodeMaterial`, `VolumeNodeMaterial`, `NodeMaterialInstance`, etc.) | `src/materials/nodes/*` (19 exported classes) | Core (`three/webgpu`) | WebGPU / WebGLBackend | `MeshSSSNodeMaterial` / `VolumeNodeMaterial` lack classic `WebGLRenderer` parity; API still evolving rapidly | `test/benchmarks/node-material-instance.js`, `43` tests in `test/unit/src/nodes/` | Stabilize API surface & expand node parity tests |
| TSL (Three.js Shading Language) | `src/nodes/*` (225 files), `src/Three.TSL.js`, `src/Three.Nodes.js`, `examples/jsm/tsl/*`, `tsl/` interactive guide | Core (`three/tsl`) | WebGPU (WGSL) / WebGL2 (GLSL) | Untyped JS DSL (no compile-time TS vector/type checking beyond `@types/three`); `"sideEffects": ["./src/nodes/**/*"]` hurts aggressive tree-shaking | `43` tests in `test/unit/src/nodes/`, `4` tests in `test/unit/tsl/` | Strongly typed shader AST + pure side-effect-free nodes in `ather3d` |
| GLSL/ShaderToy ↔ TSL/WGSL Transpiler | `examples/jsm/transpiler/{AST,GLSLDecoder,ShaderToyDecoder,TSLEncoder,WGSLEncoder,Transpiler}.js` | Addon | Tooling / WebGPU | Best-effort syntax coverage; complex GLSL preprocessor macros fail | None | Add transpiler regression suite |
| MaterialX & Custom Addon Materials | `examples/jsm/loaders/MaterialXLoader.js`, `examples/jsm/materials/WoodNodeMaterial.js`, `LDrawConditionalLine*` | Addon | WebGPU / WebGL2 (subset) | Partial MaterialX node coverage | `MaterialXLoader.tests.js` | Track MaterialX spec conformance |

### E. Textures & Image Processing

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| Core Textures (`Texture`, `DataTexture`, `CanvasTexture`, `VideoTexture`, `VideoFrameTexture`, `HTMLTexture`, `ExternalTexture`, `FramebufferTexture`) | `src/textures/*.js` (17 files) | Core | WebGL2 / WebGPU | No ref-counting; `HTMLTexture` experimental; `ImageBitmap.close()` lifecycle traps when textures are disposed or shared | `12` tests in `test/unit/src/textures/` | Explicit ownership handles + automatic `ImageBitmap` lifecycle tracking |
| `CubeTexture`, `Data3DTexture`, `DataArrayTexture`, `DepthTexture`, `CubeDepthTexture` | `src/textures/*.js` | Core | WebGL2 / WebGPU | Manual upload/resize management | `CubeTexture.tests.js`, `Data3DTexture.tests.js`, `DataArrayTexture.tests.js`, `DepthTexture.tests.js` | Unified mip/layer streaming API |
| Compressed Textures & KTX2/Basis | `src/textures/CompressedTexture.js`, `CompressedArrayTexture.js`, `CompressedCubeTexture.js`, `examples/jsm/loaders/KTX2Loader.js`, `KTXLoader.js`, `DDSLoader.js`, `PVRLoader.js`, `examples/jsm/libs/basis/` | Core / Addon | WebGL2 / WebGPU | External WASM transcoder setup required; no `abort()` method; no progressive mip streaming | `CompressedTexture.tests.js` | Unified worker scheduler + mip streaming |
| Environment Maps, HDR/EXR & PMREM | `src/renderers/common/extras/PMREMGenerator.js`, `src/extras/PMREMGenerator.js`, `examples/jsm/loaders/HDRLoader.js`, `RGBELoader.js`, `EXRLoader.js`, `UltraHDRLoader.js`, `examples/jsm/environments/*` | Core / Addon | WebGL2 / WebGPU | `r187` removed `CubeUVReflectionMapping` (PMREM now cube render target); dual PMREMGenerator classes exist | `HDRLoader.tests.js`, `EXRExporter.tests.js` | Unify PMREM implementation across backends |
| `ImageBitmap` & Texture Utils | `src/loaders/ImageBitmapLoader.js`, `examples/jsm/utils/WebGLTextureUtils.js`, `WebGPUTextureUtils.js` | Core / Addon | WebGL2 / WebGPU | `GLTFLoader` uses `ImageBitmapLoader` where supported, losing Canvas/HTMLImageElement compatibility if users inspect `.image` | `ImageBitmapLoader.tests.js` | Document `ImageBitmap` ownership & disposal contract |

### F. Lighting & Environment

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| Analytic Lights (`Ambient`, `Directional`, `Point`, `Spot`, `Hemisphere`, `RectArea`, `LightProbe`) | `src/lights/*.js` | Core | WebGL2 / WebGPU | Classic WebGL forward rendering compiles light counts into shader defines → recompilation spikes + uniform limits at dozens of lights; `r188` adds Ambient/Hemi specular | `12` tests in `test/unit/src/lights/` | Forward+/Clustered lighting as default option |
| WebGPU Specialized Lights (`IESSpotLight`, `ProjectorLight`, `SunLight`) | `src/lights/webgpu/IESSpotLight.js`, `ProjectorLight.js`, `examples/jsm/lights/SunLight.js`, `SunLightNode.js`, `SunShadowNode.js` | Core / Addon | WebGPU / WebGLBackend | Not available on classic `WebGLRenderer` | None | Clear backend parity documentation |
| Clustered & Dynamic Lighting | `examples/jsm/lighting/ClusteredLighting.js`, `DynamicLighting.js`, `examples/jsm/tsl/lighting/ClusteredLightsNode.js`, `DynamicLightsNode.js` | Addon | WebGPU / TSL | Opt-in addon rather than core renderer default | `ClusteredLightsNode.tests.js` | Promote Forward+ clustered lighting to core `Renderer` |
| Shadow Mapping (PCF, PCFSoft, VSM, Basic, CSM, TileShadow) | `src/renderers/webgl/WebGLShadowMap.js`, `src/nodes/lighting/ShadowNode.js`, `examples/jsm/csm/CSM*.js`, `examples/jsm/tsl/shadows/TileShadowNode.js` | Core / Addon | WebGL2 / WebGPU | No PCSS / virtual shadow maps in core; shadow atlas & CSM are separate addons | E2E tests | Unified shadow atlas + PCSS option |
| GI / Radiosity / Probe Grids / VXGI | `examples/jsm/lighting/LightMapper.js`, `LightProbeGrid*.js`, `RayTracedRadiosity.js`, `examples/jsm/lighting/vxgi/*`, `examples/jsm/misc/ProgressiveLightMapGPU.js`, `examples/jsm/tsl/display/SSGINode.js` | Addon | WebGPU / TSL (partial WebGL) | Fragmented experimental addons; no unified GI pipeline or baking workflow in editor | `LightMapper.tests.js` | Standardize probe-grid + SSGI stack |
| Reflections & AO | `examples/jsm/objects/Reflector.js`, `examples/jsm/tsl/display/SSRNode.js`, `GTAONode.js`, `SSAONode.js` | Addon | WebGL2 (`Reflector`) / WebGPU (TSL nodes) | Screen-space only; no automatic reflection probe blending volumes | None | Hierarchical SSR + box-projected probe volumes |

### G. Cameras & Navigation

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| Cameras (`Perspective`, `Orthographic`, `Cube`, `Array`, `Stereo`, `CameraHelper`) | `src/cameras/*.js`, `src/helpers/CameraHelper.js` | Core | All | Manual aspect/projection updates (`camera.updateProjectionMatrix()`); no auto-resize binding | `6` tests in `test/unit/src/cameras/` | Reactive projection invalidation |
| Controls (`Orbit`, `Map`, `Arcball`, `Fly`, `FirstPerson`, `Trackball`, `PointerLock`, `Transform`, `Drag`) | `examples/jsm/controls/*.js` | Addon | All | Inconsistent event/dispose/damping APIs; `OrbitControls` lacks native `Symbol.dispose`; limited accessibility/keyboard presets | None | Standardize `Controller` interface & keyboard navigation |

### H. Animation

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| `AnimationMixer`, `AnimationClip`, `KeyframeTrack`, `AnimationAction`, `AnimationObjectGroup` | `src/animation/*.js`, `src/animation/tracks/*.js` | Core | All | `PropertyBinding.findNode()` performs $O(T \times N)$ recursive DFS scan on every bind (`PropertyBinding.js:268–323`); manual `uncacheRoot()` required to avoid retaining hierarchies | `12` tests in `test/unit/src/animation/` | Build per-root lookup map during bind; weak-ref / auto-uncache helpers |
| `Skeleton` & `SkinnedMesh` | `src/objects/Skeleton.js`, `SkinnedMesh.js`, `examples/jsm/utils/SkeletonUtils.js` | Core / Addon | WebGL2 / WebGPU | `Skeleton.update()` multiplies all bone matrices & unconditionally sets `boneTexture.needsUpdate = true` every frame even if bones did not move; `getBoneByName()` is linear scan | `SkinnedMesh.tests.js` | Dirty-check / cache bone name map; optional GPU compute skinning |
| Morph Targets | `Mesh.morphTargetInfluences`, `InstancedMesh.morphTexture`, `WebGLMorphtargets.js` | Core | WebGL2 / WebGPU | `InstancedMesh.copy()` drops `previousMorphTexture`; `origin/dev` `#36112` leaves stale `_mesh.morphTargetInfluences` | `Mesh.tests.js`, `InstancedMesh.tests.js` | Reset singleton `_mesh.morphTargetInfluences`; sparse morph buffers |
| Inverse Kinematics (`CCDIKSolver`) | `examples/jsm/animation/CCDIKSolver.js` | Addon | CPU (all) | CCD only; no FABRIK, two-bone analytical IK, motion matching, state machines, or blend graphs | None | Add state-machine / IK / retargeting package |

### I. Asset Loading & Exporting

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| `FileLoader`, `Cache`, `LoadingManager`, `Loader` | `src/loaders/FileLoader.js`, `Cache.js`, `LoadingManager.js`, `Loader.js` | Core | All | Duplicate URL coalescing breaks per-caller `AbortController` isolation & skips `manager.itemStart/itemEnd` for duplicate callers (`FileLoader.js:104–119`); `new Response(stream)` drops original HTTP headers (`FileLoader.js:184`) | `16` tests in `test/unit/src/loaders/` | Fix ref-counted abort + per-caller manager tracking + preserve headers |
| `GLTFLoader` / `GLTFExporter` + Extensions | `examples/jsm/loaders/GLTFLoader.js` (5,009 LOC), `GLTFGaussianSplatLoaderExtension.js`, `exporters/GLTFExporter.js` | Addon | All | Zero `AbortSignal` / `abort()` / `dispose()` support; partial load failures can leak decoded `ImageBitmap`/textures; no built-in progressive/streaming loader | `GLTFLoader.tests.js` | Propagate `AbortSignal`; add cleanup-on-abort; progressive range loading |
| Format Loaders (45+ formats: OBJ, FBX, USD/USDZ, Collada, STL, PLY, 3MF, 3DM, LWO, LDraw, VTK, NRRD, PDB, PCD, SVG, TTF, MaterialX, Gaussian Splats: SPLAT/KSPLAT/SPZ/PLY) | `examples/jsm/loaders/*.js`, `collada/`, `lwo/`, `materialx/`, `usd/` | Addon | All | Very uneven test coverage (`FBX`, `GLTFLoader`, `GaussianSplat*`, `HDR`, `MaterialX`, `USD` tested; ~35 others untested); no unified abort/dispose contract | `9` loader tests in `test/unit/addons/loaders/` | Shared loader base contract + fuzz tests for malformed files |
| Decoders (`DRACOLoader`, `KTX2Loader`, `WorkerPool`) | `examples/jsm/loaders/DRACOLoader.js`, `KTX2Loader.js`, `examples/jsm/utils/WorkerPool.js` | Addon | All | Both have `dispose()`, neither has `abort()`; external WASM decoder URL configuration friction | None | Unified worker task scheduler with priority & cancellation |
| Exporters (GLTF, OBJ, PLY, STL, USDZ, DRACO, EXR, KTX2) | `examples/jsm/exporters/*.js` | Addon | All | Export parity lags latest material extensions | `EXRExporter.tests.js`, `OBJExporter.tests.js`, `USDZExporter.tests.js` | Add GLTF round-trip tests |

### J. Interaction & Spatial Queries

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| `Raycaster` | `src/core/Raycaster.js`, `Mesh.raycast`, `InstancedMesh.raycast`, `BatchedMesh.raycast` | Core | All | Brute-force $O(F)$ triangle scan & $O(I)$ instance scan; allocates `Vector3`/`Vector2`/`face` objects on every hit (`Mesh.js:488–550`); no BVH built-in | `Raycaster.tests.js`, `Mesh.tests.js` (`raycast` is `QUnit.todo`!) | Optional BVH hook / native SAH BVH in `ather3d`; allocation-free hit reuse |
| Interaction Helpers & Selection | `examples/jsm/interaction/`, `examples/jsm/interactive/`, `examples/jsm/controls/DragControls.js` | Addon | All | No unified pointer/touch/gesture abstraction, hover/focus tree, or DOM/ARIA accessibility bridge | None | Unified event + semantic a11y layer |
| Collision Primitives | `examples/jsm/math/Capsule.js`, `OBB.js`, `ConvexHull.js`, `Octree.js` | Addon | CPU (all) | Fragmented utilities; no broad-phase sweep-and-prune or unified collision query API | `Octree.tests.js` | Standardized spatial/physics query interface |

### K. Post-Processing

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| Legacy `EffectComposer` & Passes | `examples/jsm/postprocessing/*.js` (24 files), `examples/jsm/shaders/*.js` (37 files) | Addon | **WebGL2 only** | Ping-pong full-screen passes with manual `OutputPass`; incompatible with `WebGPURenderer` | None | Freeze as legacy; guide migrations to `RenderPipeline` |
| Modern `RenderPipeline` / `DirectRenderPipeline` / `PostProcessing` | `src/renderers/common/RenderPipeline.js`, `DirectRenderPipeline.js`, `PostProcessing.js` | Core (`three/webgpu`) | WebGPU / WebGLBackend | Renamed in `r183` (migration friction); lacks automatic transient render-target aliasing graph | `test/e2e/puppeteer.js --webgpu` | Explicit DAG resource aliasing & pass culling |
| TSL Display Nodes (Bloom, GTAO, SSAO, SSGI, SSR, SSS, DoF, MotionBlur, FXAA, SMAA, TRAA, TAAU, Godrays, OIT, LUT3D, Outline, Film, Denoise) | `examples/jsm/tsl/display/*.js` (40+ files) | Addon | WebGPU / WebGLBackend | Minimal unit test coverage (`DenoiseNode`, `RNoise`); parameter churn across releases | `DenoiseNode.tests.js`, `RNoise.tests.js` | Visual regression tests + stable parameter contracts |

### L. WebXR & Immersive

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| `WebXRManager`, `WebXRController`, `WebXRDepthSensing` | `src/renderers/webxr/*.js`, `src/renderers/common/XRManager.js` | Core | WebGL2 / WebGPU | Split manager classes (`WebXRManager` vs `XRManager`); `origin/dev` fixing WebGPU framebuffer scale & foveation (`#36115`, `#36113`) | None automated (hardware-dependent) | Add mock XRSession unit tests; unify API contract |
| XR Addons (`VRButton`, `ARButton`, `XRButton`, Hand Models, `XRPlanes`, `XREstimatedLight`, `WebGLXRFallback`) | `examples/jsm/webxr/*.js` (13 files) | Addon | WebGL2 / WebGPU | Limited built-in spatial anchors, persistent world mesh/scene understanding, occlusion compositing wrappers | None | Standardized MR anchors/planes/depth-occlusion helpers |

### M. Audio

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| `AudioContext`, `AudioListener`, `Audio`, `PositionalAudio`, `AudioAnalyser` | `src/audio/*.js`, `examples/jsm/helpers/PositionalAudioHelper.js` | Core / Addon | All (Web Audio API) | Coupled into `three.core.js` even for silent apps; relies on legacy Web Audio `PannerNode` patterns; no AudioWorklet abstractions | `4` tests in `test/unit/src/audio/` | Move audio to optional subpath package in `ather3d` |

### N. Physics Integrations

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| `AmmoPhysics`, `JoltPhysics`, `RapierPhysics`, `RapierHelper` | `examples/jsm/physics/*.js`, `examples/jsm/helpers/RapierHelper.js` | Addon | All (WASM CPU) | Thin demo wrappers; no shared `PhysicsAdapter` interface, fixed-timestep interpolation helper, or ray/shape-cast sync contract | None | Define unified `PhysicsAdapter` contract |

### O. Developer Tooling

| Feature Name | Implementation Location | Core or Addon | Supported Renderer(s) | Known Limitations | Relevant Tests | Potential Improvements |
| --- | --- | --- | --- | --- | --- | --- |
| Three.js Editor | `editor/` (`Editor.js`, `History.js`, `Viewport.Pathtracer.js`, `Viewport.XR.js`, `Sidebar.*`) | Standalone app | WebGL2 (WebGPU optional) | No collaborative editing, TSL node graph editor tab, or multi-object bulk editing; classic JSON scene format | None | Keep strictly separate from runtime; modernize inspector/timeline |
| Built-in Runtime `Inspector` | `examples/jsm/inspector/` (`Inspector.js`, `RendererInspector.js`, tabs: `Console`, `Memory`, `Parameters`, `Performance`; extensions: `TSLGraphEditor`, `ColorGrading`) | Addon | WebGPU / `Renderer` (`InspectorBase`) | WebGPU/common `Renderer` only (not classic `WebGLRenderer`); not widely documented yet | None | Bridge classic WebGL stats + document thoroughly |
| Chrome DevTools Extension | `devtools/` (`manifest.json`, `bridge.js`, `panel/`, `highlight.js`, `preview.js`) | In-repo extension | WebGL2 & WebGPU | Polls once per second; no GPU frame capture / draw-call step-through / leak diffing; manual unpacked install | None | Add snapshot diffing & memory leak alerts |
| `GPUTimer` & Profiling | `src/renderers/common/GPUTimer.js`, `WebGLInfo.js`, `Info.js` | Core | WebGPU / WebGL2 | No built-in frame-graph pass profiler or dynamic quality governor | None | Pass-level timing + adaptive resolution addon |
| Procedural Generators & Effects | `examples/jsm/generators/` (City, Forest, Terrain, Tree), `examples/jsm/objects/` (`GaussianSplat`, `Impostor`, `Sky`, `Water*`, `MarchingCubes`) | Addon | WebGL2 / WebGPU | Example-grade APIs; minimal stability guarantees | `GaussianSplatUtils.tests.js` | Stabilize Gaussian splatting & impostor utilities |
| Docs, Manual, TSL Playground & LLM Docs | `docs/`, `manual/`, `tsl/`, `docs/llms*.txt`, `utils/docs/`, `utils/llms/` | Tooling | N/A | Rapid `0.x` API churn causes docs/tutorials/LLM snippets across the web to drift quickly | `build-docs` | Versioned migration codemods + SemVer in `ather3d` |
| TypeScript Definitions | External `three-types/three-ts-types` (`@types/three@0.188.0`) | External | N/A | Separate repo/release step creates occasional sync lag and JSDoc↔`.d.ts` mismatches | External CI | First-party strict TypeScript source in `ather3d` |
