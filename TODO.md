# To do

## Test on phones and Windows

The device test page (`/device-test/`) passes in desktop Chrome, Safari and Firefox on a Mac, and in Chrome 159 on an Android phone (Adreno 750), on WebGPU and WebGL 2. Still open:

- [x] **Real iPhone.** Every check passes (Safari 27.3.1, 2026-12-30): WebGPU 347 of 347, WebGL 2 349 of 349, with shadow maps blended in the shader (`NEAREST_DEPTH`). No iPad tried yet. The iOS 26.3 simulator (Xcode 27.2, macOS 27.2) can't replace a device:
  - Safari crashes at a different point each run, inside its own JavaScript engine or while the process starts. Run by stage, WebGL 2 passes every check of post-processing, clustered and deferred lighting, and the live video textures. "Lights and materials" never got to its end.
  - Depth comparison (`sampler2DShadow`) always answers "in shadow" there, for every depth format, also on a page without ather3d. So shadows other than VSM come out dark and their checks fail.
  - It has no WebGPU.
- [ ] **Android emulator.** WebGL 2 with `-gpu swangle` and Chrome's `--disable-gpu-watchdog`, by stage: "lights and materials" passes but for one mesh-particle check (4 of 169 points differ, 3 allowed), "deferred lighting" passes. The whole suite in one go crashed Chrome's GPU process there.
- [x] **Windows.** Every check passes in Chrome 159 with an Intel UHD Graphics 620 (2026-12-30): WebGPU 346 of 346, WebGL 2 (through Direct3D 11) 348 of 348, in 465 seconds. No NVIDIA or AMD card, and no Firefox on Windows, tried yet.

- [ ] **The checks added after 0.12.1** (order-independent transparency, occlusion culling, baked and live light, compute shaders, the editor and its tools) have passed on a Mac (Chrome, Edge and WebKit on both, Firefox on WebGL 2, which has no WebGPU without a window) and in Chrome on the Android emulator (WebGL 2, all 26). The iPhone simulator passed the first 14 and then crashed in its own JavaScript engine. Run the device test again on the Android phone, the iPhone and the Windows laptop.

- [ ] **The seven features after 0.13.0** (haze, lens flares, 3D textures, stencils, panels, polyhedra, soft bodies) pass on a Mac in Chrome, on WebGPU and WebGL 2. Not yet on phones or Windows; stencils and panels not yet in a headset, and typing into a panel not yet on a real phone's keyboard.

## Worlds

- [x] **Cloth that keeps out of itself**, and that lies on `mesh()` shapes.
- [x] **Physics off the main thread**, in a worker, for thousands of moving bodies.
- [x] **Live light that sees moving meshes**, and that thin walls and roofs hold back.
- [x] **Working together in the editor**, and a server for it.
- [ ] **More than one grid of live light** in a scene.
- [ ] **Physics as fast as Havok's.** A step is about four times slower.
- [ ] **Accounts and versions** on the editor's server.
- [ ] **Timeline curves** in the editor: `keyTool()` moves in straight lines between keys.
- [ ] **Baking on the GPU**, by a compute shader where there is WebGPU: minutes become seconds.

## Post-processing

- [ ] **Reflections on see-through materials that write no depth.** Glass without `useRefraction()`, and blended materials without `depthWrite: true`, mirror only the environment and the reflection probes, not what is on screen.
- [ ] **More kinds of maps in the passes that draw meshes** (reflections, outlines, motion blur, temporal antialiasing). They skip maps on a second or later UV set, cube textures and object-space normal maps.
- [ ] **SMAA at 45°.** Edge pixels are off by 0.15 on average, against 0.22 without it; 0.12 is the least a filter that sees only the picture can reach. A search for diagonal patterns, as in the original, would close part of that gap. It should be a module of its own, so that `smaaPass()` stays at 0.8 KB.
- [ ] **Vertex motion with two `PostProcessor`s on one renderer.** They share last frame's vertices, so in that case skinned and morphed meshes move with their node only.
- [ ] **Clip caps in depth.** A `clipCaps` lid keeps the depth of the hollow behind it, so ambient occlusion slightly darkens a cut. Writing the plane's depth would make the lid cover later parts of the same solid, so this needs another way.
- [ ] **Devices that can't draw into float textures.** Reflections do nothing there, and meshes count as still for motion blur and temporal antialiasing. Packing the values into 8-bit textures would fix both.
- [ ] **Effects Three.js has and ather3d doesn't:** GTAO, screen-space global illumination, film grain, glitch, halftone and pixelation. One module each.
