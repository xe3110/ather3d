<img src="assets/logo.svg" alt="ather3d logo" width="88" />

# ather3d

**[Live demo](https://xe3110.github.io/ather3d/)**: WebGPU in your browser, with a one-click switch to WebGL 2.

A strictly typed, tree-shakeable 3D engine for the web, written in TypeScript and designed for WebGPU first. It has **zero runtime dependencies**, and a shadowed PBR cube bundles to **36.0 KB minified, 11.5 KB gzipped**.

```bash
npm install ather3d
```

> **Status: early `0.x` engine.** It renders in the browser with WebGPU or WebGL 2: shadowed PBR, textures with mipmaps, instancing, and automatic recovery from GPU device or context loss. It also loads glTF 2.0 scenes (`.glb` and `.gltf`). A headless backend runs the same renderer in Node for tests, SSR and tooling. The API may still change between `0.x` releases.

## Why ather3d

- **No leaked GPU memory.** Every geometry, material and buffer is a reference-counted `ResourceHandle` that supports `using` / `Symbol.dispose`. Shared assets survive until their last user lets go, and you can set byte budgets and get leak warnings.
- **Fast scene updates.** Changes mark only the path from the edited node up to the root. Updating the scene costs time proportional to what changed, not to the size of the scene.
- **64-bit layer masks.** Layers are `bigint` values, so they don't wrap around at bit 32.
- **Fast raycasting built in.** A flat-array SAH BVH gives sub-millisecond raycasts against 100k-triangle meshes, and it is instance-aware.
- **One shader graph, two outputs.** A typed shader-graph AST compiles to both WGSL and GLSL 300 es. There is no string patching.
- **GPU instancing.** One draw call per pass renders N copies of a mesh.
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

The loaded root node is added to `scene`, and disposing the result releases its geometries, materials and textures. Base-color textures are sampled as sRGB, and metallic-roughness textures as linear data. Images can be embedded, data URIs or external files.

### Instancing

```ts
import { composeInstanceMatrices } from 'ather3d/math';

const grid = composeInstanceMatrices(
	Array.from({ length: 100 }, (_, i) => ({ position: [(i % 10) * 1.5, 0, Math.floor(i / 10) * 1.5] as [number, number, number] })),
);
scene.add(new SceneNode({ name: 'Grid', attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true, instances: grid } }));
// 100 cubes → 1 main-pass draw call + 1 shadow draw call
```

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
| `ather3d/core` | `ResourceRegistry`, `ResourceHandle`, `SceneNode`, `SceneGraph` |
| `ather3d/hal` | `GraphicsBackend` contract, `WebGPUBackend`, `WebGL2Backend`, `HeadlessMockBackend` |
| `ather3d/shading` | Typed `MaterialGraph` AST, `compileToWGSL`, `compileToGLSL300` |
| `ather3d/spatial` | `MeshBVH`, `Raycaster` |
| `ather3d/renderer` | `Renderer` (shadow + PBR passes), box/sphere geometry, `uploadGeometry`, `uploadTexture`, `registerMaterial` |
| `ather3d/controls` | `OrbitController` (damping, `prefers-reduced-motion`) |
| `ather3d/gltf` | `loadGLB` / `loadGLTF` scene loaders and the low-level `parseGLB` container parser (all `AbortSignal`-aware) |
| `ather3d/interop-three` | Opt-in, zero-copy import of any object *shaped like* a Three.js scene. It uses structural typing only and never imports `three`. |

The package ships ES2024 JavaScript and `.d.ts` typings with source maps, and works with any ESM bundler or with Node ≥ 20.

## Size and speed

Compared with Three.js r188:

| | Three.js r188 | ather3d |
| --- | ---: | ---: |
| Shadowed PBR cube bundle, minified *(vs. `WebGLRenderer`)* | 522.5 KB | **36.0 KB** |
| Same bundle, gzip level 9 | 125.6 KB | **11.5 KB** |
| Raycast on a 100k-triangle mesh, per ray *(vs. `three-mesh-bvh`; both SAH BVHs)* | ~1.3 µs | **~1.0 µs** |
| BVH build for a 100k-triangle mesh *(vs. `three-mesh-bvh`)* | ~61 ms | **~46 ms** |
| Raycast on a 100k-triangle mesh, per ray *(vs. the core `Raycaster`, which has no BVH)* | ~4.9 ms | **~1.0 µs** |
| Update a 10,001-node scene with 10 moved nodes *(vs. `updateMatrixWorld`)* | ~0.3 ms | **~0.004 ms** |

How to read these numbers:
- **Bundle size:** ather3d is smaller partly because it does less (see below). The comparison is the same scene, not the same feature set.
- **Raycasting:** against `three-mesh-bvh`, which is what most production Three.js apps use, ather3d is about 1.1–1.7× faster per ray and about 1.3× faster to build. Both report the same nearest hit on all 1,001 test rays. The core `Raycaster` row is included because it is Three.js's default, but it scans every triangle.
- **Scene updates:** ather3d only visits the path from each moved node to the root (12 nodes here). `updateMatrixWorld()` visits all 10,001 by design.
- **Variance:** timings are medians from `npm run audit:bench-vs-three` and vary by roughly ±20% between runs. Run `npm run audit:setup` once to fetch Three.js r188 and `three-mesh-bvh` into the gitignored `upstream/` folder. Methodology is in [`ATHER3D_ARCHITECTURE.md`](ATHER3D_ARCHITECTURE.md) and [`IMPLEMENTATION_REPORT.md`](IMPLEMENTATION_REPORT.md).

## Not supported yet

- Skinned meshes, animation and morph targets (glTF files load without them)
- glTF extensions such as `KHR_draco_mesh_compression`, `KHR_texture_basisu` and `KHR_materials_*`
- Normal, occlusion and emissive texture maps (emissive color works)
- More than one light: each frame uses a single directional light (preferring one that casts shadows) plus a constant ambient term. There are no point or spot lights.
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
npm run build       # src/ → dist/lib (what npm publishes)
npm run build:demo  # examples/browser-demo.ts → dist/browser-demo.js
npm run audit:setup # once: fetch Three.js r188 + three-mesh-bvh into upstream/ (gitignored)
npm run audit:bench-vs-three  # bundle size and benchmarks vs. Three.js
```

To see the browser demo locally, run `npm run build:demo`, serve the repository root over HTTP (for example `python3 -m http.server`), and open `/examples/browser-demo.html`. Add `?backend=webgl2` to force WebGL 2. `npm run build:site` builds the same demo as a static site in `dist/site/`; the GitHub Pages workflow deploys it on every push to `main`.

## License

[MIT](LICENSE)
