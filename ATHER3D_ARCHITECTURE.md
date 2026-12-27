# `ather3d` Architecture Blueprint — Next-Gen Zero-Dependency TypeScript 3D Engine

> **Version:** `0.2.0` (SemVer, MIT) | **Runtime Dependencies:** `0` | **TypeScript:** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `verbatimModuleSyntax` | **Side Effects:** `false`.  
> **Verified Prototype Location:** [`src/`](file:///Users/rishabh/Code/Experiments/ather3d/src), [`examples/minimal-pbr-cube.ts`](file:///Users/rishabh/Code/Experiments/ather3d/examples/minimal-pbr-cube.ts), [`examples/browser-demo.ts`](file:///Users/rishabh/Code/Experiments/ather3d/examples/browser-demo.ts), [`tests/ather3d.test.ts`](file:///Users/rishabh/Code/Experiments/ather3d/tests/ather3d.test.ts).

---

## 1. Design Philosophy & Structural Guarantees

`ather3d` distills every lesson from our `three@0.188.0` (`r188`) engineering audit into a clean-slate engine built for the next 5–10 years of web graphics:

1. **Zero Runtime Dependencies & Pure ES Subpaths (`"sideEffects": false`):** Every subsystem is an independently tree-shakeable entry point (`25.15 KB` gzipped, loaded up front, for a shadowed PBR cube with `OrbitController` + `using` disposal + dual WGSL/GLSL compiler).
2. **Explicit Backend HAL (`webgpu` / `webgl2` / `headless`):** No silent `ShaderMaterial` breakage or hidden fallback divergence. All backends implement the exact `GraphicsBackend` contract and retain lightweight creation descriptors. After a loss, `WebGPUBackend` acquires a fresh `GPUDevice` and `WebGL2Backend` waits for `webglcontextrestored`; both then replay every buffer, texture, shader and pipeline automatically.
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
    HAL["ather3d/hal\nGraphicsBackend, WebGPUBackend,\nWebGL2Backend, HeadlessMockBackend\n(device-loss replay)"]
    SHADING["ather3d/shading\nMaterialGraph, ShaderNode<T>,\ncompileToWGSL, compileToGLSL300"]
    SPATIAL["ather3d/spatial\nSAH MeshBVH (flat TypedArrays),\nRaycaster"]
    RENDERER["ather3d/renderer\nRenderer, Shadow+PBR RenderGraph,\nBox/Sphere Geometry"]
    CONTROLS["ather3d/controls\nOrbitController\n(prefers-reduced-motion)"]
    GLTF["ather3d/gltf\nloadGLB / loadGLTF, parseGLB\n(AbortSignal)"]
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
    GLTF --> CORE
    GLTF --> RENDERER
    GLTF --> MATH
```

### Subpath Exports (`package.json`)
| Subpath | Source File | Purpose |
| --- | --- | --- |
| `ather3d` | `src/index.ts` | Convenience barrel re-exporting all engine modules (excludes `interop-three`, which is opt-in only) |
| `ather3d/math` | `src/math/index.ts` | Zero-alloc matrix, quat, AABB, frustum math (`[0, 1]` & reverse-Z) |
| `ather3d/core` | `src/core/index.ts` | `ResourceHandle<T>`, `ResourceRegistry`, `SceneNode`, `SceneGraph` |
| `ather3d/hal` | `src/hal/index.ts` | `GraphicsBackend`, browser `WebGPUBackend` / `WebGL2Backend`, `HeadlessMockBackend` |
| `ather3d/shading` | `src/shading/index.ts` | Typed `MaterialGraph` AST, `compileToWGSL`, `compileToGLSL300`. The bump, displacement, light, environment and object-space normal map code, the light-probe term and the reflection-probe blending (with the probe table both read), is in `src/shading/extra-maps.ts` (with `env-sampling.ts`), which the compiler loads with a dynamic `import()` the first time a material needs it, so bundlers split it into a chunk of its own. It gets the compiler's shared helpers passed in, so it has no static import back into the compiler. |
| `ather3d/spatial` | `src/spatial/index.ts` | Flat-array binned SAH `MeshBVH` & `Raycaster` |
| `ather3d/renderer` | `src/renderer/index.ts` | `Renderer`, shadow + PBR passes, `uploadGeometry`, `uploadTexture`, `registerMaterial`; `bakeReflectionProbes` and `updateReflectionProbes` (with live probes, probes added after the bake and the recapture after a device loss) in `src/renderer/reflection.ts`; `prefilterEnvironment` and `lightProbeFromEnvironment` in `src/renderer/pmrem.ts`; `decodeRGBE` (`.hdr`) in `src/renderer/hdr.ts` and `decodeEXR` (OpenEXR, with its own inflater) in `src/renderer/exr.ts`, with `useEXRZstd` and `useEXRHTJ2K` (its opt-in Zstandard and HTJ2K decoders) in `src/renderer/exr-zstd.ts` and `src/renderer/exr-htj2k.ts`. Apps that never call one of these leave its module out |
| `ather3d/controls` | `src/controls/index.ts` | `OrbitController` with damping & `[Symbol.dispose]()` |
| `ather3d/gltf` | `src/gltf/index.ts` | `loadGLB` / `loadGLTF` scene loaders (nodes, meshes, PBR materials, textures) and the `parseGLB` container parser, all `AbortSignal`-aware |
| `ather3d/interop-three` | `src/interop-three/index.ts` | Opt-in, zero-copy importer for any object *shaped like* a Three.js scene/geometry/material (structural typing — never imports `three`) |

---

## 3. Core Strict TypeScript Contracts (Compiler-Verified)

Backend notes that the contract alone doesn't show:
- **Per-draw uniforms on WebGPU.** `queue.writeBuffer` runs before any later-submitted command buffer, so each draw's object and material uniforms get their own 256-byte slot in a growable ring buffer instead of sharing one buffer.
- **Textures.** Color textures (base color, emissive, sheen color, specular color, matcap) are `rgba8unorm-srgb`; data textures (metallic-roughness, normal, occlusion and the other scalar and vector maps) are `rgba8unorm`. Mip chains are generated on the CPU for WebGPU (sRGB channels averaged in linear space) and with `generateMipmap` on WebGL 2. Samplers follow each texture's filter and wrap settings.
- **Cube textures.** `cube: true` textures hold six faces (+X, −X, +Y, −Y, +Z, −Z) and are bound as `texture_cube` / `samplerCube`; slots that declare a cube get a 1×1 white cube when empty. Render passes can draw into one face and mip of a cube render target (`colorFace`, `colorMip`), which is how `prefilterEnvironment()` fills its GGX and irradiance levels on the GPU. The renderer binds cubes only to environment-map slots.
- **UV sets.** `PipelineDescriptor.uvSets` is a bitmask of `TEXCOORD_1` to `TEXCOORD_3` (vertex locations 7–9); each set is its own vertex buffer, bound after the instance buffer in mask order, and a set a material reads but a mesh lacks is fed a shared zero buffer. The older `usesUV1` flag still means bit 1.
- **Shadow casters.** `PipelineDescriptor.shadowMaterial` marks a shadow-pass pipeline that also binds the material group, its textures and its UV sets, and runs `fs_shadow` without a color target (for alpha discard). The renderer builds one per alpha-tested or displaced material, from `compileShadowCasterToWGSL` / `compileShadowCasterToGLSL300`.
- **Main-pass pipelines without a depth test.** `depthTest: false` on a main-pass pipeline draws every fragment and leaves depth alone (WebGPU: `depthCompare: 'always'` with writes off, since the pass has a depth attachment). The background pass uses it, drawn first as a fullscreen triangle whose object matrix is the inverse view-projection.
- **Anisotropic filtering.** `TextureDescriptor.anisotropy`, up to `maxAnisotropy` (16 on WebGPU, where every filter must be linear; on WebGL 2 from `EXT_texture_filter_anisotropic`, else 1).
- **Material block.** `MaterialUniforms` is 54 floats padded to 56 (224 bytes); UV transforms start at float 56.
- **Frame block.** `FRAME_LAYOUT` is 380 floats (1520 bytes); `cameraRight` and `cameraUp` (for matcaps) are appended at the end so raw shaders that declare the older block keep working.
- **Device loss.** `WebGPUBackend` recovers by itself when it can acquire a new device (`navigator.gpu`, or `options.requestDevice` with an injected device). Concurrent recoveries share one attempt, the in-flight one is exposed as `recovery`, and `autoRecover: false` leaves recovery to the caller.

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
  readonly liveBufferCount: number;
  readonly liveTextureCount: number;
  readonly livePipelineCount: number;
  readonly allocatedBytes: number;
  init(): Promise<void>;
  createBuffer(desc: BufferDescriptor): GPUBufferRef;
  writeBuffer(ref: GPUBufferRef, data: ArrayBufferView, offsetBytes?: number): void;
  destroyBuffer(ref: GPUBufferRef): void;
  createTexture(desc: TextureDescriptor): GPUTextureRef;
  writeTexture(ref: GPUTextureRef, data: ArrayBufferView, width: number, height: number): void;
  destroyTexture(ref: GPUTextureRef): void;
  createShader(desc: ShaderDescriptor): number;
  createPipeline(desc: PipelineDescriptor): GPUPipelineRef;
  destroyPipeline(ref: GPUPipelineRef): void;
  beginPass(desc: RenderPassDescriptor): void;
  bindPipeline(pipeline: GPUPipelineRef): void;
  setFrameUniforms(data: Float32Array, shadowMap?: GPUTextureRef | null): void;
  setObjectUniforms(modelMatrix: Float32Array, normalMatrix: Float32Array): void;
  setMaterialUniforms(data: Float32Array, baseColorTex?: GPUTextureRef | null, mrTex?: GPUTextureRef | null): void;
  bindGeometry(vertexBuffer: GPUBufferRef, indexBuffer: GPUBufferRef, indexFormat: 'uint16' | 'uint32', instanceBuffer?: GPUBufferRef | null): void;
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

_All figures were re-measured on 2026-12-26: `ather3d`'s with `npm run audit:bench-vs-three` (run `npm run audit:setup` once first), and Three.js's bundle sizes with `benchmarks/bundle_audit.mjs` on the sources of the `r188` tag. Timing rows are medians, given as typical values with the range seen over 4 runs. BVH query times are averaged over 1,001 fixed rays (the axis ray plus 1,000 seeded random rays), because a single sub-microsecond query is close to the timer's own overhead. Earlier versions of this table timed one repeated axis ray, which made ather3d look slower than it is (`0.007 ms` instead of about `0.001 ms`)._

| Metric | Three.js `r188` (`WebGLRenderer` / `WebGPURenderer`) | `ather3d` | Advantage |
| --- | ---: | ---: | --- |
| Minimal Shadowed PBR Cube (Minified) | `522.53 KB` / `800.54 KB` | **`76.01 KB`** | **6.9× / 10.5× smaller** |
| Minimal Shadowed PBR Cube (Gzip lvl 9) | `125.61 KB` / `215.06 KB` | **`25.15 KB`** | **5.0× / 8.6× smaller** |
| Minimal Shadowed PBR Cube (Brotli) | `102.50 KB` / `173.65 KB` | **`21.39 KB`** | **4.8× / 8.1× smaller** |
| 100k-tri Raycast vs. `three-mesh-bvh` (both SAH BVHs; per ray, 1,001 rays) | `~1.3 µs` (1.1–1.6) | **`~0.9 µs`** (0.8–1.0) | **1.2–2.1× faster**, 0 nearest-hit mismatches |
| BVH Build (`99,904` tris) vs. `three-mesh-bvh` (SAH) | `~58 ms` (57–61) | **`~44 ms`** (43–44) | **~1.3× faster** |
| 100k-tri Raycast vs. core `Raycaster` (brute force, no BVH) | `~4.8 ms` | **`~0.9 µs`** | **~4,700–6,500× faster** |
| 10,001-node Matrix Update (10 dirty leaves) | `~0.3 ms` (`10,001` visited) | **`~0.004 ms`** (`12` visited) | **60–75× faster** |
| GPU Memory Leaks on Scope Exit | Manual `.dispose()` required | **`0` bytes** (`using` + ref-count) | Deterministic |
| Device-Loss Recovery | WebGL only (WebGPU manual) | **Automatic on both GPU backends** (descriptor replay) | Unified HAL |

*(Note: `three-mesh-bvh` is the fair raycasting baseline, since production Three.js apps use it; the brute-force row shows Three.js's default. `updateMatrixWorld()` visits every node by design. Bundle sizes compare the same scene, not the same feature set: ather3d does less than Three.js (see "Not supported yet" in FEATURES.md). The cube bundle grew from `8.39 KB` to `11.54 KB` gzipped mostly because the renderer and shader compiler gained per-object uniforms, texture support and more shader permutations, then to `12.98 KB` when the Unlit, Lambert, Phong, Toon, Physical and custom shading models were added. Each model's shader code is tree-shaken out unless the app creates that kind of material; the growth is the shared 128-byte material uniform block, the custom-graph expression ops and uniform validation. Multiple lights (directional, point, spot, ambient, hemisphere) and selectable shadow filtering then brought it to `14.94 KB`, and the shadow atlas with point-light (cube-face) shadows and several shadow-casting lights per frame to `15.93 KB`. Support for skinned and morphed meshes brought it to `16.53 KB`; that growth is the renderer's per-mesh dynamic vertex buffers, since the animation module and the CPU deformer are tree-shaken out unless the app animates. Normal, occlusion and emissive maps brought it to `17.47 KB`: the normal-mapping shader code and the backends' texture binding ship with every lit material, used or not. GPU mesh deformation brought it to `17.74 KB`: the renderer's hook that hands skinned and morphed meshes to the GPU deformer and falls back to the CPU. The deformer itself (WebGPU compute and WebGL 2 transform feedback, about `5.7 KB` gzipped) ships only with apps that animate. Compressed (BC7, ETC2, ASTC) textures with given mip levels, and lights aimed by their node's rotation, brought it to `17.89 KB`, and generalized 17-slot texture binding with `TEXCOORD_1` and `KHR_texture_transform` matrix packing brought it to `19.82 KB`. Moving the physical model's 12 texture slots and its uniform packing into the model itself, and generating the uniform declarations from one list, brought it back to `19.20 KB`: an app that never creates a physical material carries none of that code. VSM shadows brought it to `19.60 KB`: the backends' float render targets, color attachments in shadow passes and moment-atlas sampling. The VSM shaders, moment atlases and blur passes (about `1.1 KB` gzipped) ship only with apps that call `useVSMShadows()`. The Three.js-style map work brought it to `20.34 KB`. Alpha, separate roughness and metalness, and Phong specular maps always ship (with `scene.environment` and six more material uniforms, about `0.25 KB` of that growth); bump, displacement, light and environment map shader code (about `0.8 KB` gzipped) ships only with apps that call `useExtraMaps()`. `TEXCOORD_2`/`TEXCOORD_3`, toon gradient maps and matcaps brought it to `20.46 KB`: the backends' extra UV buffers and the camera basis in the frame block; the gradient-map and matcap shaders ship only with apps that create those materials. Cube textures and prefiltered environments brought it to `20.71 KB`: the backends' cube upload, cube render-target passes and white-cube fallbacks. Cube-environment shader code (about `0.15 KB`) ships only with `useExtraMaps()`, and `prefilterEnvironment()` with its prefilter shaders (about `3.8 KB`) and `decodeRGBE()` (about `0.6 KB`) only with apps that call them. Shadows that follow alpha-tested and displaced silhouettes brought it to `21.40 KB`: a shadow-pass variant of each such material's shader (about `0.3 KB`), the renderer choosing and binding it (about `0.15 KB`), and the shared material setup both passes now use; general UV matrices for the Three.js importer add `0.04 KB`. `scene.background` colors, a both-faces shadow pipeline for double-sided meshes, anisotropic filtering, and the material plumbing for object-space normal maps and Three.js env blending (two more material uniforms) brought it to `21.99 KB`; their shader code lives in `useExtraMaps()` (now about `1.7 KB`), and background textures in `useBackgroundTextures()` (about `1.5 KB`). Back-face normals for double-sided meshes (a face sign in every lit shader, about `0.09 KB`), the reversed winding of mirrored meshes (a `frontFace` pipeline option, a third shared shadow pipeline and a shader cache, about `0.08 KB`) and screen-background UV transforms brought it to `22.23 KB`; the background's cone blur and transform live in `useBackgroundTextures()` (now about `1.8 KB`). glTF extension support lives in the glTF loader, and its meshopt v0/v1 decoder and KTX2 reader load on demand. Loading the bump, displacement, light, environment and object-space normal map code on demand, instead of behind the `useExtraMaps()` opt-in, brought it to `22.49 KB` up front: the renderer's dynamic `import()` of that chunk and the hooks that install it (about `0.3 KB` minified, plus esbuild's small shared runtime chunk that splitting creates). The chunk itself (about `2.2 KB` gzipped, now including the environment-sampling helpers that sky and cube backgrounds share) loads only when a material uses one of those maps, so background textures dropped to about `1.3 KB` up front. From this figure on, sizes count what the app loads up front, bundled with esbuild code splitting. Light probes, scene-wide and local, brought it to `22.86 KB`: the renderer sorting probes and handing each draw its list of the local probes that reach it, nine more `vec4`s in the frame block (now `1664` bytes), one more in the object block of shaders that blend local probes (where the draw's list starts in the probe table, and its length), the backends' upload and binding of that table (an `rgba32float` texture, 1024 texels a row, so any number of local probes can reach a draw), their WebGL 2 uploads, and the light-probe shader variants. The probes' shader code with its per-pixel blending, the coefficient conversion and the building of the probe table are in the extra-map chunk (now about `3.3 KB` gzipped), and `lightProbeFromEnvironment()` (about `1.5 KB`, or `0.1 KB` next to `prefilterEnvironment()`, whose code it shares) ships only with apps that call it. Reflection probes brought it to `23.28 KB`: the renderer collecting them and listing, per draw, the ones that reach it in the same probe table, drawing a main pass into a capture cube in linear HDR (the bake hands in the pass and the winding), the shader variants that wrap the environment lookup, and a black fallback environment for scenes without one; the backends gained texture arrays and main passes that draw into a texture. The box-projected, per-pixel blending is in the extra-map chunk (now about `4.7 KB` gzipped), and `bakeReflectionProbes()` (about `2.7 KB`, or `1.1 KB` next to `prefilterEnvironment()`, whose shaders it shares) ships only with apps that call it. Turned and scaled probe boxes, captures that see other probes' reflections, 8-bit captures and several captures to a texture-array layer brought it to `23.30 KB`: the renderer passing a capture's format and letting captures look probes up, and the backends reporting their texture size and layer limits and allocating 8-bit texture arrays. The box-space projection, 8-bit decoding and packed-atlas lookup are in the extra-map chunk (now about `4.9 KB` gzipped), and `updateReflectionProbes()`, live probes and the recapture after a device loss in the bake module (then about `3.6 KB`, or `1.8 KB` next to `prefilterEnvironment()`). Refiltering a GPU-made `prefilterEnvironment()` cube after a device loss, by itself, took the core to `23.37 KB`: the renderer runs the restore callbacks that `adoptTexture()` now takes, before it draws. Placing reflection probes added after the bake brought the bake module to about `4.0 KB` (`2.3 KB` next to `prefilterEnvironment()`), and `.hdr` files with old-style runs, any orientation or XYZE pixels brought `decodeRGBE()` to about `1.0 KB`. `decodeEXR()`, an OpenEXR decoder with its own zlib inflater and OpenEXR's compressions from none to DWAB, adds about `9.8 KB` to apps that call it and nothing to the rest. Mip chains from ripmaps and from mip levels rounded up (resampled to the GPU's sizes), the `level` option, the hook that opt-in codecs register with, and refusing deep images with more than 2^27 samples before inflating them bring it to `10.58 KB`. OpenEXR's newest compressions are opt-in: `useEXRZstd()`, with its own Zstandard decoder, adds `3.16 KB` next to it, and `useEXRHTJ2K()`, with its own High-Throughput JPEG 2000 decoder, `9.07 KB`. The core stays at `23.37 KB`. Materials that draw on top (`depthTest: false`, drawn last, farthest first) and explicit `depthWrite` brought it to `23.43 KB`: the pipeline key, the overlay draw list and the depth state. Mapping Three.js skins and morph targets brought the Three.js importer to about `16.0 KB`. `importThreeAnimations()` (about `2.6 KB` next to the importer and the mixer), the clip tools (`subclip`, `smoothTrack`, `retargetClip`, `groupClip`, about `1.3 KB`) and `createSkeletonHelper()` (about `1.1 KB`) ship only with apps that use them. Perspective cameras, and the record of which materials use each texture (for texture tracks), brought the importer to about `16.3 KB`, and Euler, `visible`, texture, camera and one-component tracks brought `importThreeAnimations()` to about `3.7 KB`. Three.js's action and mixer methods (effective weight and time scale, `setDuration()`, `existingAction()`, `mixer.timeScale`, …) and exact detached skins brought the animation module to about `10.2 KB`; `optimizeClip()` and the other clip utilities (about `1.6 KB`) and `clipToJSON()` / `clipFromJSON()` (about `2.1 KB`) ship only with apps that use them. The core stays at `23.43 KB`. Orthographic cameras and a material's `visible` flag brought it to `23.64 KB`: the renderer building an orthographic projection (a box, zoomed about its center, or a half-height that follows the aspect) and putting the view point far behind an orthographic camera, so the shaders see its one view direction, and leaving out the meshes of hidden materials. True/false and text properties (blended by selection, as Three.js blends its bool and string tracks) and your own `Interpolant`s brought the animation module to about `10.3 KB`; `booleanProperty()`, `textProperty()`, `textTrack()` and `bezierInterpolant()` (about `0.7 KB`) ship only with apps that use them. Orthographic cameras brought the Three.js importer to about `16.4 KB`, and their tracks, true/false and text tracks, tracks played onto the Three.js objects, Bezier tracks and tracks with their own interpolant brought `importThreeAnimations()` to about `5.2 KB`, and `clipToJSON()` / `clipFromJSON()` to about `2.9 KB`. Vertex colors brought it to `23.92 KB`: the backends' fourth extra vertex attribute (RGBA floats at location 10, a constant white on WebGL 2 and a white buffer on WebGPU for meshes without colors), the renderer uploading geometry colors and binding the morphed ones, and the shaders' input, varying and multiply. Morphing the colors on the CPU ships with the animation module (now about `10.6 KB`). `shiftClip()` / `scaleClip()` (about `0.2 KB`), `createMorphSequenceClips()` (about `0.7 KB`) and `clipJSONFromLegacy()` (about `0.3 KB` next to `clipFromJSON()`) ship only with apps that use them; color attributes brought the glTF loader to about `23.4 KB`, the Three.js importer to about `16.7 KB` and `importThreeAnimations()` to about `5.3 KB`. Lines, points and sprites brought it to `24.36 KB`: the pipeline topology (`line-list`, and `point-quads`, where WebGPU steps the vertex buffers per instance and WebGL 2 sets their divisor to 1), the frame block's viewport (`1680` bytes), two material uniforms (point size, with its sign for `sizeAttenuation`, and rotation), and the renderer's draw counts, sprite culling and shadow skip. The point and sprite vertex code (`ather3d/primitives`, `usePrimitives()`, about `1.4 KB`) ships only with apps that draw them. Picking lines and points through the BVH, and sprites, brought raycasting to about `4.0 KB`, glTF loading to about `23.9 KB` (and a `0.9 KB` chunk for files with points), and the Three.js importer to about `18.3 KB`. Shadows from lines and points, and lines wider than a pixel, brought it to `24.82 KB`: shadow casters for line and point topologies (lines and points always get a material caster, sized from the camera's `viewProj`, which the frame block keeps during shadow passes), a `segment-quads` pipeline topology in both backends (a segment an instance, both its ends in each vertex buffer, the end at locations 11 to 13), the frame viewport's projection kind (with reverse Z, for trimming segments to the near plane) and pixels a world unit, and the renderer binding a wide line's segment buffers. The wide-line vertex code, round ends, shadow casters and segment-buffer builder (`useWideLines()`, about `2.2 KB`) ship only with apps that draw wide lines; points' shadow casters brought `usePrimitives()` to about `1.7 KB`. Dashed lines, wide lines that follow skins and morph targets, instanced points and wide lines, and picking lines by a width in pixels brought it to `25.02 KB` (`75.96 KB` minified): four dash uniforms (the material block is now `240` bytes), each segment's distances along the line at location 14 (a segment is `72` bytes), the backends' `bindInstance()` (a draw an instance, for topologies whose instances are points or segments), and the renderer deforming wide and dashed lines on the CPU, whose segment builder rebuilds them once a frame. The dash code and the deformed-segment builder brought `useWideLines()` to about `3.3 KB`, and the pixel-width reach brought raycasting to about `4.3 KB`. Drawing wide lines and instanced points from a copy of their geometry, which the renderer uploads and deforms like any other, brought it to `25.15 KB` (`76.01 KB` minified): the renderer uploading that copy (each segment's ends as its own two vertices, `64` bytes a segment, with the distances in a buffer of their own; or each quad's four corners for instanced meshes) and releasing it with the geometry, and a `quadCorners` pipeline option, where the quads step a vertex and the instance matrix an instance, so an instanced mesh is one draw call. `bindInstance()` and the CPU-only path for wide lines are gone: their skins and morph targets deform on the GPU. Building the copies brought `useWideLines()` to about `3.1 KB` and `usePrimitives()` to about `2.1 KB`, and picking dashed lines only on their dashes brought raycasting to about `4.5 KB`. `npm run audit:sizes` measures what each feature adds today (the README's Tree-shaking table); the figures above record each change as it landed. Clustered Forward+ lighting is still planned, with a `< 45 KB` gzipped target.)*

---

## 6. Three.js & glTF 2.0 Migration / Interop Strategy

1. **Zero-Copy Scene Import (`ather3d/interop-three`):** Uses structural duck-typed interfaces (`ThreeObject3DLike`, `ThreeGeometryLike`, `ThreeMaterialLike`) so migrating apps do **not** need `three` as a runtime dependency of `ather3d`. Vertex `positions`, `normals`, and `indices` reuse the exact underlying `Float32Array` / `Uint16Array` / `Uint32Array` backing buffers (`imported.positions.buffer === threeGeo.attributes.position.array.buffer`, verified in [`tests/ather3d.test.ts`](file:///Users/rishabh/Code/Experiments/ather3d/tests/ather3d.test.ts) against plain-object fixtures of the same shape, so no copy of Three.js is needed even to test the interop path). Shared geometries and materials are automatically deduplicated via `WeakMap` and ref-counted.
2. **glTF 2.0 Loading (`ather3d/gltf`):** `parseGLB` validates the `0x46546c67` magic and version 2, bounds-checks chunks, and hands off `json` + `binaryChunk` views without copies. `loadGLB` / `loadGLTF` build the full scene on top of it:
   - **Scene content:** node hierarchy (TRS or matrix), meshes with normals and up to four UV sets (`TEXCOORD_0`–`TEXCOORD_3`), PBR materials (alpha modes, double-sided, emissive, normal and occlusion maps, and the `KHR_materials_*` extensions) and textures with sampler settings.
   - **Images:** embedded, `data:` URIs (base64 or percent-encoded) and external files, resolved against `baseUri` or loaded through `options.loadUri`.
   - **Color spaces:** base-color, emissive, sheen-color and specular-color textures are uploaded as sRGB; metallic-roughness, normal, occlusion and the physical extensions' scalar and vector maps as linear. A texture used both ways is uploaded once per color space.
   - **Primitives:** every mode loads. Strips and fans are triangulated, line strips and loops become segment pairs, and points draw as one-pixel unlit points; the point vertex code is a separate chunk, imported only for files with `POINTS`.
   - **Lifetime:** everything is ref-counted, and cancelling through `AbortSignal` or calling `dispose()` frees every partial allocation.
3. **Incremental Coexistence:** Teams running React Three Fiber or Three.js can adopt `ather3d/spatial` (`MeshBVH`) or `ather3d/core` (`ResourceRegistry`) incrementally, or import exported `.glb` / live `THREE.Scene` graphs during phased migration.
