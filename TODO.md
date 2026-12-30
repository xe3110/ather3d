# To do

## Test on phones and Windows

The device test page (`/device-test/`) passes in desktop Chrome, Safari and Firefox on a Mac. Still open:

- [ ] **Real iPhone or iPad.** Safari in the iOS 26.3 simulator (Xcode 27.2, macOS 27.2) crashes partway through, at a different point each run, inside its own JavaScript engine. A page with no WebGL and no ather3d also restarted partway through and never finished there, so the simulator is the likely cause. A newer iOS simulator runtime may work. WebGPU isn't available in that simulator.
- [ ] **Reflection probes on Adreno WebGL 2.** An Adreno 750 (Chrome 159) passes all 348 checks on WebGPU and 346 of 350 on WebGL 2. The 4 are reflection probes: the smaller copies of a capture, which blurred reflections read, show -X's picture on +X and -Z's on +Z. Likely the branches inside the averaging loop of `createPrefilterShaders()`, now moved out of it; to be confirmed on the phone. If it still fails, the check reports which other change mends it (`probeLab` in tests/gpu/check.ts; remove it once solved, with the VSM experiments in `cascadeChecks`).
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
