# ather3d and its peers

ather3d, Babylon.js, PlayCanvas and Three.js side by side: sizes, timings and features. The engines are listed alphabetically.

Measured on 29 and 30 December 2026, in Chrome on a Mac, with Babylon.js 9.40.0, PlayCanvas 2.25.0 and Three.js 0.188.0. ather3d's drawing code is that of 0.13.0; its features are those of the version after it, which adds volumetric light, lens flares, 3D textures, stencils, polyhedra, soft bodies and panels.

## At a glance

| | ather3d | Babylon.js | PlayCanvas | Three.js |
| --- | --- | --- | --- | --- |
| Version | 0.13.0 | 9.40.0 | 2.25.0 | 0.188.0 |
| License | MIT | Apache 2.0 | MIT | MIT |
| First published on npm under this name | December 2026 | January 2019 | September 2019 | December 2012 |
| Package on npm, unpacked | 11.0 MB | 75.7 MB (`@babylonjs/core`) | 54.6 MB | 19.2 MB |
| TypeScript typings | In the package | In the package | In the package | Apart, `@types/three` |

## Download

All JavaScript that the browser loads to draw the page, minified and gzipped (level 9), shaders that come later included. Each page shows the same scene; the engines' feature sets differ:

| | ather3d | Babylon.js | PlayCanvas | Three.js |
| --- | ---: | ---: | ---: | ---: |
| Shadowed PBR cube with an orbit camera, WebGL 2 | 35 KB | 405 KB | 278 KB | 139 KB |
| The same, WebGPU | 36 KB | 473 KB | 286 KB | 261 KB |
| A glTF viewer, WebGL 2 | 60 KB | 500 KB | 304 KB | 160 KB |
| The same, WebGPU | 61 KB | 569 KB | 311 KB | 280 KB |

## Drawing

Main-thread milliseconds a frame for 5,000 separate boxes that all turn, without batching or instancing. Each number is the mean of two runs' medians over 250 frames; less is faster:

| | ather3d | Babylon.js | PlayCanvas | Three.js |
| --- | ---: | ---: | ---: | ---: |
| 50 materials, WebGL 2 | 4.0 | 9.9 | 4.2 | 4.7 |
| 50 materials, WebGL 2, with shadows | 4.4 | 17.5 | 5.0 | 5.9 |
| 50 materials, WebGPU | 3.2 | 18.6 | 3.3 | 9.6 |
| 50 materials, WebGPU, with shadows | 4.8 | 39.9 | 3.7 | 17.7 |
| A material for each box, WebGL 2 | 4.9 | 11.9 | 6.8 | 7.2 |
| A material for each box, WebGL 2, with shadows | 5.9 | 21.3 | 14.5 | 9.1 |
| A material for each box, WebGPU | 5.1 | 20.4 | 5.8 | 10.3 |
| A material for each box, WebGPU, with shadows | 6.9 | 41.4 | 8.3 | 18.9 |

- All ran with their default settings, each engine's own loop timed the same way, and all drew nearly the same number of meshes (Babylon.js culled up to 4% of them, Three.js about 1,000 of the 5,000 shadow casters). Differences of a few tenths of a millisecond are within the noise. PlayCanvas's 14.5 ms varied most between runs (12.6 and 16.5).
- Babylon.js has faster modes that an app can turn on, such as frozen materials, `compatibilityMode = false` and snapshot rendering on WebGPU. They were not used, and neither were render bundles in Three.js or `batchMeshes()` in ather3d.
- Babylon.js was imported file by file, as its guide says. Its newer `pure` modules left out parts that this page needs; they would save about 15% at best.
- This is time on the main thread, not on the GPU, on one machine, with small scenes. It says nothing about phones.

## Features

Yes: in the engine's own packages. Add-on: the engine ships it, apart from its core. No: not found in them.

### Rendering

| | ather3d | Babylon.js | PlayCanvas | Three.js |
| --- | --- | --- | --- | --- |
| WebGPU and WebGL 2 | Yes | Yes | Yes | Yes, two renderers |
| Compute shaders of your own | Yes, WebGPU | Yes, WebGPU | Yes, WebGPU | Yes, WebGPU |
| Clustered lights | Yes | Yes | Yes | Add-on, WebGPU |
| Global illumination or light baking | Yes: live bounces, and baking in the page | Yes | Lightmapper, probe volumes | Add-on |
| Order-independent transparency | Yes, WebGPU and WebGL 2 | Yes | No | Add-on, WebGPU |
| Occlusion culling | Yes, WebGPU and WebGL 2 | Yes | No | WebGPU queries |
| Screen-space reflections, motion blur | Yes | Yes | No | Add-on |
| Volumetric light or fog | Yes (`volumetricPass`) | Yes | Yes | Add-on |
| Lens flares | Yes (`lensFlarePass`) | Yes | Yes | Add-on |
| 3D textures | Yes (`createVolumeTexture`) | Yes | Yes | Yes |
| Stencil buffer | Yes (`useStencil`) | Yes | Yes | Yes |
| WebXR | Yes | Yes | Yes | Yes |

### Models and scenes

| | ather3d | Babylon.js | PlayCanvas | Three.js |
| --- | --- | --- | --- | --- |
| File formats beyond glTF | About 25: OBJ, STL, FBX, USD, Collada, 3DM, STEP, IFC and others | OBJ, STL, FBX, USD, splats | OBJ, splats | Dozens, as add-ons |
| Draco and Basis decoding with no files to serve | Yes | From a CDN by default | No | No |
| Gaussian splats | Yes | Yes | Yes | Add-on, `WebGPURenderer` only |
| Batching of separate meshes | Yes | Instances, merging | Yes | `BatchedMesh` |
| Levels of detail for meshes | Yes, made by itself | Yes, made by itself | No | Yes |
| Solids cut or joined (CSG) | Yes | Yes | No | No |
| Polyhedra as ready-made shapes | Yes (tetra-, octa-, dodeca-, icosahedron and general convex) | Yes | No | Yes |
| Joined and stacked scripts in letters made of geometry | Yes, about 100 scripts | No | No | No |
| Particles | Yes, CPU and GPU | Yes, with an editor | Yes, CPU and GPU | No (examples only) |

### Behavior

| | ather3d | Babylon.js | PlayCanvas | Three.js |
| --- | --- | --- | --- | --- |
| Physics | Yes, its own; about 1,000 moving bodies on the page, 2,000 in a worker | Yes, Havok | Yes, Ammo | Add-on for Rapier, Jolt, Ammo |
| Cars, cloth | Yes, both | Cloth, with Ammo | Cars, as a script for Ammo | No helpers of its own |
| Soft bodies other than cloth | Yes (`createSoftBody`) | Yes, with Ammo | No | No |
| Inverse kinematics | Yes | Yes | No | Add-on |
| Navigation meshes and crowds | Yes | Yes, Recast | No | No |
| Raycasts through a BVH | Yes | No (octrees) | No (picks by drawing) | No (`three-mesh-bvh`) |
| Positional audio | Yes | Yes | Yes | Yes |

### Tools

| | ather3d | Babylon.js | PlayCanvas | Three.js |
| --- | --- | --- | --- | --- |
| Visual editor | Yes, for scenes, scripts and keyframes; for teams on a server of your own | Yes | Yes, online, for teams, hosted | Yes |
| Buttons, panels and text boxes drawn in the scene | Yes (`ather3d/ui`) | Yes, `@babylonjs/gui` | Yes | Add-on, from HTML |

## AI agents

What each project offers AI assistants, mostly over the Model Context Protocol (MCP). Looked up on 31 December 2026 in the projects' own pages, forums and package listings; the peers' tools were not tried:

| | What there is | What it works on |
| --- | --- | --- |
| ather3d | Official: [`@ather3d/mcp`](packages/mcp/README.md), 17 tools with scripts turned on | Your running app: edits that undo in one step, questions about edits not yet made, sandboxed scripts, and the engine's typings and examples |
| Babylon.js | Official: [MCP servers](https://forum.babylonjs.com/t/babylon-js-mcp-servers-are-out/63591) and an experimental [Inspector command line](https://forum.babylonjs.com/t/inspector-cli-for-ai-agents/63243) | The servers: Babylon.js's own tools. The command line: your running app |
| PlayCanvas | Official: an [MCP server for its editor](https://developer.playcanvas.com/user-manual/editor/mcp-server/); [one listing](https://glama.ai/mcp/servers/@playcanvas/editor-mcp-server) counts 125 tools | Projects open in the online editor |
| Three.js | No official one found. A community server, [threejs-devtools-mcp](https://lobehub.com/mcp/dmitriygolub-threejs-devtools-mcp), lists 52 tools | Your running app |

## Tested devices

ather3d has been tested on these devices so far: a Mac, a Windows laptop (Intel UHD Graphics 620), an Android phone (Adreno 750) and an iPhone. Every check of 0.12.1 passes on all four, on WebGPU and WebGL 2; those of baked and live light, order-independent transparency, occlusion culling, compute shaders and the editor, which came later, have run on the Mac (Chrome, Edge and Safari's engine on both, Firefox on WebGL 2) and on an Android emulator (WebGL 2), but not yet on the phones and the laptop.
