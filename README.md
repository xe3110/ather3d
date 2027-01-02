<img src="assets/logo.svg" alt="ather3d logo" width="88" />

# ather3d

A strictly typed 3D engine for the web, written in TypeScript and built for WebGPU first, with WebGL 2. It has **zero runtime dependencies**, and **you ship only what you use**: a page with a shadowed PBR cube downloads 35 KB gzipped with WebGL 2, or 36 KB with WebGPU, and every other feature is tree-shaken out until your app uses it.

**[Live demo](https://xe3110.github.io/ather3d/)** · [All features in detail](FEATURES.md) · [Compared with its peers](PEER_COMPARISON.md) · **[Coming from Three.js](COMING_FROM_THREEJS.md)**

| | |
| :---: | :---: |
| [<img src="assets/hero/studio.webp" alt="Spheres of metal, skin, lacquer, glass and other materials on tiles, under an HDR sky" width="400" />](https://xe3110.github.io/ather3d/)<br />PBR materials and image-based light | [<img src="assets/hero/cad.webp" alt="A flange with five bolts, read from a STEP file" width="400" />](https://xe3110.github.io/ather3d/file-formats/)<br />A STEP file, opened in the page |
| [<img src="assets/hero/splats.webp" alt="A blossoming tree on grass, drawn as Gaussian splats" width="400" />](https://xe3110.github.io/ather3d/splats/)<br />73,152 Gaussian splats | [<img src="assets/hero/physics.webp" alt="A ball breaking through a wall of boxes" width="400" />](https://xe3110.github.io/ather3d/world/)<br />Physics, with no WebAssembly |

Each picture was drawn by ather3d and links to its demo.

## Size

All the JavaScript a page downloads to draw the same scene, minified and gzipped:

| | ather3d | Babylon.js | PlayCanvas | Three.js |
| --- | ---: | ---: | ---: | ---: |
| Shadowed PBR cube with an orbit camera, WebGL 2 | 35 KB | 405 KB | 278 KB | 139 KB |
| The same, WebGPU | 36 KB | 473 KB | 286 KB | 261 KB |
| A glTF viewer, WebGL 2 | 60 KB | 500 KB | 304 KB | 160 KB |

The engines' feature sets differ. [PEER_COMPARISON.md](PEER_COMPARISON.md) has the versions, how this was measured, drawing times and features.

## Quick start

```bash
npm install ather3d
```

With `<canvas width="960" height="540"></canvas>` in the page:

```ts
import { OrbitController } from 'ather3d/controls';
import { SceneGraph, SceneNode } from 'ather3d/core';
import { WebGL2Backend } from 'ather3d/hal'; // or WebGPUBackend
import { Renderer, createBoxGeometry, registerMaterial, uploadGeometry } from 'ather3d/renderer';

const canvas = document.querySelector('canvas')!;
const renderer = new Renderer({ backend: new WebGL2Backend(canvas) });
await renderer.init();
const scene = new SceneGraph();
const geometry = uploadGeometry(scene, renderer, 'Cube', createBoxGeometry(1.5));
const material = registerMaterial(scene, 'Blue', { baseColor: [0.22, 0.56, 0.96, 1], metallic: 0.25, roughness: 0.4, castsShadow: true });
const camera = new SceneNode({ attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
scene.add(new SceneNode({ attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true } }));
scene.add(new SceneNode({ position: [5, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true } }));
scene.add(camera);
const orbit = new OrbitController(camera, canvas, { radius: 5 });
const frame = () => {
	orbit.update();
	renderer.render(scene, camera, canvas.width / canvas.height);
	requestAnimationFrame(frame);
};
frame();
```

When you are done, stop the loop and free everything:

```ts
orbit.dispose();
material.release();
geometry.release();
scene.dispose();
renderer.dispose();
```

- **Tip:** declare them with `using` instead of `const` (TypeScript 5.2 or later), and they are freed when their scope ends.
- Sharp on dense screens, WebGPU where there is one, and lost devices: [Rendering in a browser](FEATURES.md#rendering-in-a-browser).
- In Node, `new HeadlessMockBackend()` runs the same renderer without a GPU, for tests.

### Coming from Three.js?

`importThreeScene()` from `ather3d/interop-three` brings a Three.js scene over, with its materials, skins and animations, and doesn't depend on `three`. **[COMING_FROM_THREEJS.md](COMING_FROM_THREEJS.md)** has the names side by side and what behaves differently.

> Early `0.x`: the API may still change between releases.

## Features

- **[Backends](FEATURES.md#rendering-in-a-browser):** WebGPU, WebGL 2, and a headless backend that runs the same renderer in Node. You pick one; there are no silent fallbacks. Both GPU backends recover from a lost device or context.
- **[Materials](FEATURES.md#materials):** Unlit, Lambert, Phong, Toon, Matcap, PBR, Skin and Physical (clearcoat, sheen, transmission, iridescence and more), plus [typed shader graphs](FEATURES.md#shader-graphs). All of them compile to both WGSL and GLSL.
- **[Lights and shadows](FEATURES.md#lights-and-shadows):** directional, point, spot, rect area, ambient and hemisphere lights, light and reflection probes, and image-based lighting with `.hdr` and OpenEXR decoders. Shadows are PCF, soft PCF or VSM, with cascades for large scenes, plus soft area shadows from rect lights. Spot, directional and point lights project cookies, and opt-in clustered and deferred lighting keep scenes with hundreds of lights fast.
- **[Animation](FEATURES.md#animation):** skinning, morph targets, keyframe clips with blending, clip tools, and motion that differs from body to body.
- **[glTF 2.0](FEATURES.md#loading-gltf):** `.glb` and `.gltf`, with lights, material extensions and compressed meshes. [OBJ and STL](FEATURES.md#loading-obj-and-stl) have small loaders of their own.
- **[Other formats](FEATURES.md#loading-other-formats):** FBX, USD and USDZ, Collada, STEP, IGES, IFC, Rhino, LightWave, 3MF, PLY, 3DS, VRML and X3D, LDraw, VTK, SVG, MaterialX, point clouds, motion capture and more, each only in apps that name it. Scenes save as [GLB](FEATURES.md#saving-as-glb), [USDZ with animation, OBJ, STL and PLY](FEATURES.md#saving-in-other-formats).
- **[Gaussian splats](FEATURES.md#gaussian-splats):** SPZ, PLY, SPLAT and KSPLAT captures, on WebGPU and WebGL 2.
- **[Large scenes](FEATURES.md#large-scenes):** batching draws thousands of separate objects in a few draw calls, and levels of detail, which it can make by itself, follow their size on screen.
- **[Basic shapes](FEATURES.md#basic-shapes) and [controls](FEATURES.md#controls):** planes, cylinders, tori, polyhedra, turned profiles and more; orbit, pan and pinch, fly, walk, drag objects, and move, turn and scale them with handles.
- **[Lines, points and sprites](FEATURES.md#lines-points-and-sprites):** wide and dashed lines, and instanced point clouds, with shadows and picking.
- **[Rendering](FEATURES.md#fog-clipping-planes-tone-mapping-render-targets-post-processing-and-webxr):** fog, clipping planes with capped cuts, stencil buffers, 3D textures, eight tone-mapping curves, render targets, post-processing (volumetric light/fog, lens flares, ambient occlusion, screen-space reflections, depth of field, motion blur, bloom, outlines, temporal antialiasing, SMAA, FXAA, color grading) and WebXR.
- **[Particles](FEATURES.md#particles) (with collisions, or by the hundred thousand on the GPU), [text, solid letters and labels](FEATURES.md#text-and-labels), in-scene UI (`ather3d/ui` panels, buttons and text boxes), [blend modes](FEATURES.md#blend-modes):** each a small module of its own.
- **[Physics](FEATURES.md#physics) with cars, cloth and soft bodies, in a worker if you like, [paths and crowds](FEATURES.md#navigation-meshes), [inverse kinematics](FEATURES.md#inverse-kinematics) and [positional audio](FEATURES.md#positional-audio):** what games need, each a module of its own, with no WebAssembly.
- **[Baked](FEATURES.md#baked-light) and [live](FEATURES.md#live-light) bouncing light, [order-independent transparency](FEATURES.md#order-independent-transparency), [occlusion culling](FEATURES.md#occlusion-culling) and [compute shaders](FEATURES.md#compute-shaders)** of your own.
- **[Joining and cutting solids](FEATURES.md#joining-and-cutting-solids):** closed meshes in, one closed mesh out.
- **[Visual editor](FEATURES.md#visual-editor):** a scene tree, handles, values and undo over your running scene, saved as `.glb`, with scripts to play, a timeline, solids and textures as tools. Several people can [work on one scene](FEATURES.md#together-and-online), on a server of your own.
- **[Saving as GLB](FEATURES.md#saving-as-glb):** scenes, materials, textures, skins and clips, in browsers and in Node.
- **[Raycasting](FEATURES.md#raycasting):** a built-in BVH, at about 0.9 µs per ray on a 100k-triangle mesh.
- **[Instancing](FEATURES.md#instancing):** one draw call for many copies of a mesh.
- **Resources and scene updates:** reference-counted GPU resources that work with `using`, so nothing leaks, and scene updates that cost only what changed.
- **[Three.js import](FEATURES.md#importing-a-threejs-scene):** scenes, materials and animations, without depending on `three`.

See [Tree-shaking](FEATURES.md#tree-shaking) for what each feature adds to a bundle, and [Not supported yet](FEATURES.md#not-supported-yet) for what is missing.

## Agent devtools

The companion packages `@ather3d/mcp`, `@ather3d/codemode` and `@ather3d/devtools-bridge` let AI agents inspect, profile and edit a live scene. They never add bytes to `ather3d` itself. See [DEVTOOLS_MCP_CODEMODE.md](DEVTOOLS_MCP_CODEMODE.md).

[![ather3d MCP server on Glama](https://glama.ai/mcp/servers/xe3110/ather3d/badges/score.svg)](https://glama.ai/mcp/servers/xe3110/ather3d)

The server is [listed on Glama](https://glama.ai/mcp/servers/xe3110/ather3d).

For agents that write code with ather3d, [llms.txt](llms.txt) is a short guide with links, and [llms-full.txt](llms-full.txt) holds all the documentation in one file.

## Developing

```bash
npm install
npm run typecheck   # strict TS for core (no Node types) + companion packages
npm test            # core + companion tests, dependency and isolation guards
npm run check:gpu   # compile every shader and check rendered pixels on a real GPU (WebGPU + WebGL 2)
npm run check:gpu:software  # the same checks on Chrome's software renderer, as on a machine without a GPU
npm run build       # src/ → dist/lib (what npm publishes)
npm run build:demo  # examples/demo-site.ts → dist/browser-demo.js
```

See [Testing and the local demo](FEATURES.md#testing-and-the-local-demo) for what the GPU checks cover and how to run the demo site locally.

## License

[MIT](LICENSE). The demo site's people, animals, plants and photographs are not in the npm package and have [their own licenses](assets/CREDITS.md).
