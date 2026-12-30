# To do

## Test on phones and Windows

The device test page (`/device-test/`) passes in desktop Chrome, Safari and Firefox on a Mac. Still open:

- [ ] **Real iPhone or iPad.** Safari in the iOS 26.3 simulator (Xcode 27.2, macOS 27.2) crashes partway through, at a different point each run, inside its own JavaScript engine. A page with no WebGL and no ather3d also restarted partway through and never finished there, so the simulator is the likely cause. A newer iOS simulator runtime may work. WebGPU isn't available in that simulator.
- [ ] **Real Android phone: run it again.** Version 0.12.0 on an Adreno 750 (Chrome 159) passed 345 of 348 checks on WebGPU and 336 of 348 on WebGL 2. Fixed since, and to be confirmed there:
  - WebGL 2: shaders now ask for full precision for integers and textures (phones give 16 bits otherwise). Confirmed as the cause of the wrong blur in `prefilterEnvironment()`; likely for the single pixels that differed with deferred lighting.
  - WebGL 2: reflection probes had wrong colors in their blurred levels. Cause not confirmed. Besides the precision, capture cubes now get all their levels at once, and a new check reads every level back, to show where it goes wrong if it still does.
  - Traced letters came out up to 6% too bold: they are now drawn in grey. Confirmed in the emulator's Chrome.
  - Merged one-channel maps: the check waited only 50 ms for the texture packer to load.
- [ ] **Deferred lighting with cascaded VSM shadows on Adreno WebGPU.** The whole ground differs from forward shading there. Cause unknown; it passes on a Mac and on Chrome's software GPU, and each part passes on the phone without the others. The check now reports what each draws, and which simpler setups fail too.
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
