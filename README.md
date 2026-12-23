<img src="assets/logo.svg" alt="ather3d logo" width="88" />

# ather3d

**[Live demo](https://xe3110.github.io/ather3d/)**: WebGPU in your browser, with a one-click switch to WebGL 2.

A strictly typed, tree-shakeable 3D engine for the web, written in TypeScript and designed for WebGPU first. It has **zero runtime dependencies**, and a shadowed PBR cube bundles to **51.8 KB minified, 16.5 KB gzipped**. Shading models you never create are left out of your bundle.

```bash
npm install ather3d
```

> **Status: early `0.x` engine.** It renders in the browser with WebGPU or WebGL 2: seven material models, five kinds of light with shadows, skinned and morphed meshes with keyframe animation, textures with mipmaps, instancing, and automatic recovery from GPU device or context loss. It also loads glTF 2.0 scenes (`.glb` and `.gltf`). A headless backend runs the same renderer in Node for tests, SSR and tooling. The API may still change between `0.x` releases.

## Why ather3d

- **No leaked GPU memory.** Every geometry, material and buffer is a reference-counted `ResourceHandle` that supports `using` / `Symbol.dispose`. Shared assets survive until their last user lets go, and you can set byte budgets and get leak warnings.
- **Fast scene updates.** Changes mark only the path from the edited node up to the root. Updating the scene costs time proportional to what changed, not to the size of the scene.
- **64-bit layer masks.** Layers are `bigint` values, so they don't wrap around at bit 32.
- **Fast raycasting built in.** A flat-array SAH BVH gives sub-millisecond raycasts against 100k-triangle meshes, and it is instance-aware.
- **One material & shader system, two outputs.** Unlit, Lambert, Blinn-Phong, Toon (with built-in quantized steps and Fresnel rim), PBR, Physical (clearcoat, sheen, IOR, iridescence, transmission), and typed custom shader graphs all compile to both WGSL and GLSL 300 es. There is no WebGL-only `ShaderMaterial` / `onBeforeCompile` split. Custom graphs take per-material values through one `vec4` (`customParams()`). Physical transmission and iridescence are cheap approximations: transmission lowers opacity and blends, with no refraction or background sampling, and iridescence is an angle-dependent color tint, not a thin-film model.
- **Five kinds of light.** Directional, point, spot, ambient and hemisphere lights, with up to 8 directional, point and spot lights per frame. Directional, spot and point lights can all cast shadows, several at once, with `basic`, `pcf` or `pcf-soft` filtering.
- **GPU instancing.** One draw call per pass renders N copies of a mesh.
- **Skinning, morph targets and animation.** glTF skins, morph targets and animation clips load and play through an `AnimationMixer` with step, linear and cubic-spline keyframes. Apps that never animate don't bundle any of it.
- **Explicit backends.** You choose `webgpu`, `webgl2` or `headless`. There are no silent fallbacks. Both GPU backends rebuild their resources automatically after a device or context loss.
- **glTF 2.0 loading.** `loadGLB` / `loadGLTF` build a ref-counted scene with PBR materials and textures, and can be cancelled with an `AbortSignal`.
- **Import only what you use.** Every subsystem is its own ES module subpath, and the package sets `"sideEffects": false`.

## Quick start

```ts
import { SceneGraph, SceneNode } from 'ather3d/core';
import { HeadlessMockBackend } from 'ather3d/hal';
import { Renderer, createBoxGeometry, registerMaterial, uploadGeometry } from 'ather3d/renderer';

using renderer = new Renderer({ backend: new HeadlessMockBackend() });
await renderer.init();

using scene = new SceneGraph();
using geometry = uploadGeometry(scene, renderer, 'Cube', createBoxGeometry(1));
using material = registerMaterial(scene, 'CubePBR', {
	baseColor: [0.22, 0.56, 0.96, 1], // linear RGBA
	metallic: 0.25,
	roughness: 0.4,
	castsShadow: true,
});

scene.add(new SceneNode({ name: 'Cube', attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true } }));
scene.add(new SceneNode({ name: 'Sun', position: [5, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true } }));

const camera = new SceneNode({
	name: 'Camera',
	position: [0, 2, 6],
	attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true },
});
scene.add(camera);

const stats = renderer.render(scene, camera, 16 / 9);
console.log(stats.drawCalls, stats.shadowDrawCalls, stats.triangles); // 1 1 12
// Leaving the scope disposes material, geometry, scene and renderer in reverse order.
```

`using` needs TypeScript ≥ 5.2, or any bundler that supports explicit resource management. Without it, call `.dispose()` / `.release()` yourself.

### Rendering in a browser

Pick a backend explicitly, then render from a `requestAnimationFrame` loop. Size the canvas in device pixels before rendering.

```ts
import { WebGL2Backend, WebGPUBackend } from 'ather3d/hal';
import { OrbitController } from 'ather3d/controls';

const canvas = document.querySelector('canvas')!;
canvas.width = Math.floor(canvas.clientWidth * devicePixelRatio);
canvas.height = Math.floor(canvas.clientHeight * devicePixelRatio);

const backend = 'gpu' in navigator ? new WebGPUBackend(canvas) : new WebGL2Backend(canvas);
using renderer = new Renderer({ backend });
await renderer.init();
// ...build the scene as in Quick start...

const orbit = new OrbitController(camera, canvas, { radius: 6 });
const frame = () => {
	orbit.update();
	renderer.render(scene, camera, canvas.width / canvas.height);
	requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
```

If the GPU device is lost (a driver reset, for example), `WebGPUBackend` requests a new device and rebuilds every buffer, texture, shader and pipeline. `WebGL2Backend` does the same when the browser restores the context. Pass `autoRecover: false` to `WebGPUBackend` to handle recovery yourself with `onDeviceLost()` and `recoverFromDeviceLoss()`.

### Loading glTF

```ts
import { loadGLB, loadGLTF } from 'ather3d/gltf';

// Binary .glb: textures are embedded.
const glb = await (await fetch('/models/helmet.glb')).arrayBuffer();
using helmet = await loadGLB(glb, scene, renderer, { signal: AbortSignal.timeout(10_000) });

// Text .gltf: you supply the buffers; baseUri resolves relative image paths.
const url = new URL('/models/box/scene.gltf', location.href);
const json = await (await fetch(url)).json();
const bin = new Uint8Array(await (await fetch(new URL(json.buffers[0].uri, url))).arrayBuffer());
using box = await loadGLTF(json, [bin], scene, renderer, { baseUri: url });
```

The loaded root node is added to `scene`, and disposing the result releases its geometries, materials and textures. Skins, morph targets and animation clips load too (`loaded.skins`, `loaded.animations`); see [Animation](#animation). Base-color textures are sampled as sRGB, and metallic-roughness textures as linear data. Images can be embedded, data URIs or external files.

### Instancing

```ts
import { composeInstanceMatrices } from 'ather3d/math';

const grid = composeInstanceMatrices(
	Array.from({ length: 100 }, (_, i) => ({ position: [(i % 10) * 1.5, 0, Math.floor(i / 10) * 1.5] as [number, number, number] })),
);
scene.add(new SceneNode({ name: 'Grid', attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true, instances: grid } }));
// 100 cubes → 1 main-pass draw call + 1 shadow draw call
```

### Materials

Each factory returns material data for `registerMaterial`. Only the shading models you call are bundled.

```ts
import { customMaterial, lambertMaterial, phongMaterial, physicalMaterial, toonMaterial } from 'ather3d/core';
import { customParams, f32, swizzle1, uv, vec3FromScalars, vec4FromVec3 } from 'ather3d/shading';

registerMaterial(scene, 'Matte', lambertMaterial({ baseColor: [0.8, 0.3, 0.2, 1] }));
registerMaterial(scene, 'Glossy', phongMaterial({ baseColor: [0.1, 0.6, 0.4, 1], shininess: 96 }));
registerMaterial(scene, 'Cel', toonMaterial({ baseColor: [1, 0.5, 0.4, 1], toonSteps: 4, rimStrength: 0.5 }));
registerMaterial(scene, 'Glass', physicalMaterial({ roughness: 0.05, transmission: 0.9, clearcoat: 1 }));

// A custom shader graph compiles to both WGSL and GLSL. customParams() reads the material's 4 values.
const wave = vec4FromVec3(vec3FromScalars(swizzle1(uv(), 'x'), swizzle1(customParams(), 'x'), f32(0.5)), f32(1));
registerMaterial(scene, 'Wave', customMaterial({ kind: 'graph', key: 'wave', color: wave }, { customParams: [0.8, 0, 0, 0] }));
```

`unlitMaterial` and `pbrMaterial` work the same way. A custom shader can also be raw source, `{ kind: 'raw', key, wgsl, glslVertex, glslFragment }`. Raw shaders must declare the engine's uniform layout: the frame block is described by `FRAME_LAYOUT` in `ather3d/shading`, and it changes when the lighting model changes.

### Lights and shadows

```ts
scene.add(new SceneNode({ name: 'Lamp', position: [2, 3, 0], attachment: { kind: 'point-light', color: [1, 0.8, 0.6], intensity: 40, range: 15, castShadow: true } }));
scene.add(new SceneNode({
	name: 'Spot',
	position: [0, 8, 4],
	attachment: { kind: 'spot-light', color: [1, 1, 1], intensity: 80, castShadow: true, target: [0, 0, 0], angle: 0.5, penumbra: 0.3 },
}));
scene.add(new SceneNode({ name: 'Sky', attachment: { kind: 'hemisphere-light', skyColor: [0.6, 0.7, 1], groundColor: [0.3, 0.25, 0.2], intensity: 0.4 } }));

const renderer = new Renderer({ backend, shadowType: 'pcf-soft' }); // 'basic' | 'pcf' (default) | 'pcf-soft'
```

- **Directional** and **spot** lights shine from the node's world position toward `target` (default: the origin).
- **Point** and **spot** light falls off as `1 / distance^decay` (default `decay: 2`). It fades to zero at `range` when one is set.
- **Ambient** and **hemisphere** lights add up. The renderer's `ambientIntensity` is used only when the scene has neither.
- **Shadows:** directional, spot and point lights can all set `castShadow: true`. A directional or spot light takes one shadow-map tile and a point light takes six (one per cube face). Up to 8 tiles fit per frame, for example 8 directional or spot casters, or 1 point light plus 2 others; casters past that render unshadowed. With one caster it gets the full `shadowMapSize`. With more, they share a 4×2 atlas of tiles at half that size. Tune each light with `shadow: { bias, normalBias, intensity, extent, near, far }`.
- **Light limit:** past 8 directional, point and spot lights, the extra ones are skipped. Shadow-casting lights are kept first.

### Animation

```ts
import { AnimationMixer } from 'ather3d/animation';

using character = await loadGLB(glb, scene, renderer);
const mixer = new AnimationMixer();
const walk = mixer.clipAction(character.animations[0]!).play();
walk.loop = 'repeat'; // 'repeat' | 'once' | 'pingpong'

let last = performance.now();
const frame = (now: number) => {
	mixer.update((now - last) / 1000); // seconds
	last = now;
	renderer.render(scene, camera, canvas.width / canvas.height);
	requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
```

- **Blending:** each action has a `weight` and `timeScale`. Actions animating the same property are averaged by weight. A total weight below 1 blends toward the pose the node had before the mixer touched it, and a property no action drives returns to that pose, as in Three.js. To crossfade, change two actions' weights over time.
- **Skinning runs on the CPU.** Each frame the renderer deforms every skinned or morphed mesh that isn't hidden, including off-screen ones, and uploads its vertices. Budget roughly 2 ms per frame for a 50,000-vertex mesh with 60 joints. Each vertex follows at most 4 joints.
- **Morph targets** can be any number per mesh. Set `morphWeights` on the mesh attachment yourself, or animate them with a `weights` track.
- **Your own meshes:** you can set `skin` or `morphWeights` on a mesh attachment by hand. If you do that without an `AnimationMixer` or the glTF loader, call `useMeshDeformation()` from `ather3d/animation` once, or the mesh renders undeformed (with a console warning).

### Raycasting

```ts
import { Raycaster, type RaycastHit } from 'ather3d/spatial';

const raycaster = new Raycaster();
const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
scene.update();
if (raycaster.raycastNodeFirst(scene.root, { origin: [0, 10, 0], direction: [0, -1, 0] }, hit)) {
	console.log(hit.node?.name, hit.distance, hit.point, hit.instanceIndex);
}
```

### Shader graphs

```ts
import { compileToGLSL300, compileToWGSL, createStandardPBRMaterial } from 'ather3d/shading';

const graph = createStandardPBRMaterial({ label: 'Hero', baseColor: [1, 0.4, 0.2, 1], roughness: 0.3 });
const wgsl = compileToWGSL(graph); // WebGPU
const { vertex, fragment } = compileToGLSL300(graph); // WebGL 2
```

## Modules

Import from a subpath to pull in only that subsystem, or from the root `ather3d` for all of them.

| Import | Contents |
| --- | --- |
| `ather3d` | Everything below except `interop-three` |
| `ather3d/math` | `Vec3`/`Quat`/`Mat4`, `[0, 1]` and reverse-Z projections, AABB, frustum, `composeInstanceMatrices` |
| `ather3d/core` | `ResourceRegistry`, `ResourceHandle`, `SceneNode`, `SceneGraph`, light attachments, material factories (`lambertMaterial`, `phongMaterial`, `toonMaterial`, `physicalMaterial`, `customMaterial`, …) |
| `ather3d/hal` | `GraphicsBackend` contract, `WebGPUBackend`, `WebGL2Backend`, `HeadlessMockBackend` |
| `ather3d/shading` | Typed `MaterialGraph` AST and custom-graph ops, the Unlit / Lambert / Phong / Toon / PBR / Physical shading models, `compileToWGSL`, `compileToGLSL300`, `FRAME_LAYOUT` |
| `ather3d/spatial` | `MeshBVH`, `Raycaster` |
| `ather3d/renderer` | `Renderer` (shadow-atlas passes + main pass, up to 8 lights, `shadowType`), box/sphere geometry, `uploadGeometry`, `uploadTexture`, `registerMaterial` |
| `ather3d/controls` | `OrbitController` (damping, `prefers-reduced-motion`) |
| `ather3d/animation` | `AnimationMixer`, `AnimationAction`, `AnimationClip`, `KeyframeTrack` (`STEP`, `LINEAR` with quaternion slerp, `CUBICSPLINE`), `useMeshDeformation`, and the CPU `computeSkinMatrices` / `deformGeometry` |
| `ather3d/gltf` | `loadGLB` / `loadGLTF` scene loaders (including skins, morph targets, and animations) and the low-level `parseGLB` container parser (all `AbortSignal`-aware) |
| `ather3d/interop-three` | Opt-in, zero-copy import of any object *shaped like* a Three.js scene: meshes, the Basic / Lambert / Phong / Toon / Standard / Physical materials, and the five light kinds. It uses structural typing only and never imports `three`. |

The package ships ES2024 JavaScript and `.d.ts` typings with source maps, and works with any ESM bundler or with Node ≥ 20.

## Size and speed

Compared with Three.js r188:

| | Three.js r188 | ather3d |
| --- | ---: | ---: |
| Shadowed PBR cube bundle, minified *(vs. `WebGLRenderer`)* | 522.5 KB | **51.8 KB** |
| Same bundle, gzip level 9 | 125.6 KB | **16.5 KB** |
| Raycast on a 100k-triangle mesh, per ray *(vs. `three-mesh-bvh`; both SAH BVHs)* | ~1.3 µs | **~1.0 µs** |
| BVH build for a 100k-triangle mesh *(vs. `three-mesh-bvh`)* | ~61 ms | **~46 ms** |
| Raycast on a 100k-triangle mesh, per ray *(vs. the core `Raycaster`, which has no BVH)* | ~4.9 ms | **~1.0 µs** |
| Update a 10,001-node scene with 10 moved nodes *(vs. `updateMatrixWorld`)* | ~0.3 ms | **~0.004 ms** |

How to read these numbers:
- **Bundle size:** ather3d is smaller largely because it does less (see below). The comparison is the same scene, not the same feature set.
- **Raycasting:** against `three-mesh-bvh`, which is what most production Three.js apps use, ather3d is about 1.1–1.7× faster per ray and about 1.3× faster to build. Both report the same nearest hit on all 1,001 test rays. The core `Raycaster` row is included because it is Three.js's default, but it scans every triangle.
- **Scene updates:** ather3d only visits the path from each moved node to the root (12 nodes here). `updateMatrixWorld()` visits all 10,001 by design.
- **Variance:** timings are medians from `npm run audit:bench-vs-three` and vary by roughly ±20% between runs. Run `npm run audit:setup` once to fetch Three.js r188 and `three-mesh-bvh` into the gitignored `upstream/` folder. Methodology is in [`ATHER3D_ARCHITECTURE.md`](ATHER3D_ARCHITECTURE.md) and [`IMPLEMENTATION_REPORT.md`](IMPLEMENTATION_REPORT.md).

## Not supported yet

- glTF extensions such as `KHR_draco_mesh_compression`, `KHR_texture_basisu`, `KHR_materials_*` and `KHR_lights_punctual` (lights in glTF files are not loaded)
- Normal, occlusion and emissive texture maps (emissive color works)
- GPU skinning (skinning runs on the CPU), more than 4 joints per vertex (`JOINTS_1` / `WEIGHTS_1`), and animation events or built-in crossfade helpers
- VSM shadows, cascaded shadow maps, more than 8 shadow-map tiles per frame, and a shadow resolution per light (one `shadowMapSize` applies to all)
- More than 8 directional, point and spot lights per frame (extra lights are skipped)
- Light probes, area (rect) lights and light cookies
- Post-processing, environment maps and image-based lighting
- Clustered or deferred lighting (planned for v0.5)

## Agent devtools (MCP + CodeMode)

This repository also contains companion packages that let AI agents inspect, profile and edit a live scene through the Model Context Protocol:
- **`@ather3d/mcp`**: an MCP server (stdio and HTTP).
- **`@ather3d/codemode`**: sandboxed script execution.
- **`@ather3d/devtools-bridge`**: a dev-only scene bridge.

They are separate packages, not yet published, and never add bytes to `ather3d` itself. See [`DEVTOOLS_MCP_CODEMODE.md`](DEVTOOLS_MCP_CODEMODE.md).

## Developing

```bash
npm install
npm run typecheck   # strict TS for core (no Node types) + companion packages
npm test            # core + companion tests, Three.js-independence and isolation guards
npm run check:gpu   # compile every shader and check rendered pixels on a real GPU (WebGPU + WebGL 2)
npm run build       # src/ → dist/lib (what npm publishes)
npm run build:demo  # examples/browser-demo.ts → dist/browser-demo.js
npm run audit:setup # once: fetch Three.js r188 + three-mesh-bvh into upstream/ (gitignored)
npm run audit:bench-vs-three  # bundle size and benchmarks vs. Three.js
```

`npm test` runs on a mock backend that never compiles shaders. Run `npm run check:gpu` after changing shaders, lighting or the backends: it opens headless Chrome with WebGPU enabled, compiles every shader variant on both backends, renders light and shadow test scenes and checks their pixels. It needs Chrome or Chromium (set `CHROME_PATH` to choose one) and a GPU, so it is not part of `npm test`.

To see the browser demo locally, run `npm run build:demo`, serve the repository root over HTTP (for example `python3 -m http.server`), and open `/examples/browser-demo.html`. Add `?backend=webgl2` to force WebGL 2. `npm run build:site` builds the same demo as a static site in `dist/site/`; the GitHub Pages workflow deploys it on every push to `main`.

## License

[MIT](LICENSE)
