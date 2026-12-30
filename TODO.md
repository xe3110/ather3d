# To do

## Test on phones and Windows

The device test page (`/device-test/`) passes in desktop Chrome, Safari and Firefox on a Mac, and in Chrome 159 on an Android phone (Adreno 750), on WebGPU and WebGL 2. Still open:

- [ ] **Real iPhone or iPad.** One full report so far (Safari 27.3.1): WebGPU 343 of 344, then the "cascaded shadows" stage broke off (`popErrorScope failed`) and every WebGL 2 shader failed with an empty log. That is what Safari shows once its GPU process has died (killing that process on a Mac gives the same WebGL 2 failure). Likely cause, not confirmed: memory, from the check's own 256 MB comparison shadow map, now 64 MB; the page also waits 3 seconds after such a failure, so that WebGL 2 gets a new process. So WebGL 2 on an iPhone is still untested. The report's "Validation failure." lines were splats sorting for scenes they weren't in, on devices already disposed (fixed). Needed: a new report from the new page. The iOS 26.3 simulator (Xcode 27.2, macOS 27.2) can't replace a device:
  - Safari crashes at a different point each run, inside its own JavaScript engine or while the process starts. Run by stage, WebGL 2 passes every check of post-processing, clustered and deferred lighting, and the live video textures. "Lights and materials" never got to its end.
  - Depth comparison (`sampler2DShadow`) always answers "in shadow" there, for every depth format, also on a page without ather3d. So shadows other than VSM come out dark and their checks fail.
  - It has no WebGPU.
- [ ] **Android emulator.** WebGL 2 with `-gpu swangle` and Chrome's `--disable-gpu-watchdog`, by stage: "lights and materials" passes but for one mesh-particle check (4 of 169 points differ, 3 allowed), "deferred lighting" passes. The whole suite in one go crashed Chrome's GPU process there.
- [ ] **Windows.** Needs a Windows PC or a virtual machine; there are no results yet.

## Post-processing

- [ ] **Reflections on see-through materials that write no depth.** Glass without `useRefraction()`, and blended materials without `depthWrite: true`, mirror only the environment and the reflection probes, not what is on screen.
- [ ] **More kinds of maps in the passes that draw meshes** (reflections, outlines, motion blur, temporal antialiasing). They skip maps on a second or later UV set, cube textures and object-space normal maps.
- [ ] **SMAA at 45°.** Edge pixels are off by 0.15 on average, against 0.22 without it; 0.12 is the least a filter that sees only the picture can reach. A search for diagonal patterns, as in the original, would close part of that gap. It should be a module of its own, so that `smaaPass()` stays at 0.8 KB.
- [ ] **Vertex motion with two `PostProcessor`s on one renderer.** They share last frame's vertices, so in that case skinned and morphed meshes move with their node only.
- [ ] **Clip caps in depth.** A `clipCaps` lid keeps the depth of the hollow behind it, so ambient occlusion slightly darkens a cut. Writing the plane's depth would make the lid cover later parts of the same solid, so this needs another way.
- [ ] **Devices that can't draw into float textures.** Reflections do nothing there, and meshes count as still for motion blur and temporal antialiasing. Packing the values into 8-bit textures would fix both.
- [ ] **Effects Three.js has and ather3d doesn't:** GTAO, screen-space global illumination, god rays, lens flares, film grain, glitch, halftone and pixelation. One module each.
