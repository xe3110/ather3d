# To do

## Test on phones and Windows

The device test page (`/device-test/`) passes in desktop Chrome, Safari and Firefox on a Mac. Still open:

- [ ] **Real iPhone or iPad.** Safari in the iOS 26.3 simulator (Xcode 27.2, macOS 27.2) crashes partway through, at a different point each run, inside its own JavaScript engine. A page with no WebGL and no ather3d also restarted partway through and never finished there, so the simulator is the likely cause. A newer iOS simulator runtime may work. WebGPU isn't available in that simulator.
- [ ] **Real Android phone.** The emulator (Android 14, Chrome 154) only covers part of this:
  - WebGL 2 with software graphics (`-gpu swangle`): 231 of 232 checks pass.
  - WebGL 2 with the Mac's GPU (`-gpu host`): Chrome's GPU process crashes, so most checks can't run. Cause not confirmed.
- [ ] **WebGPU on Android.** With `-gpu swangle` and Chrome's `--enable-unsafe-webgpu` flag, the emulator offers a WebGPU adapter. The checks haven't been run on it.
- [x] **Anisotropic filtering check.** The one failure above: the emulator's driver has no anisotropic filtering, and the check expected a sharper picture anyway. It now depends on what the device supports; not yet re-run on the emulator.
- [ ] **Windows.** Needs a Windows PC or a virtual machine; there are no results yet.

## Post-processing

- [x] **Reflections of what is off screen.** Where a ray finds nothing on screen, a surface shows the environment or the reflection probes, as its material does by itself. What was wrong was the opposite: they also showed through the things on screen that a surface mirrors. `ssrPass()` now takes them away there.
- [x] **Environment behind reflections in glass.** Things on screen now hide it in glass (with `useRefraction()`) and in blended materials that write depth.
- [ ] **Reflections on see-through materials that write no depth.** Glass without `useRefraction()`, and blended materials without `depthWrite: true`, mirror only the environment and the reflection probes, not what is on screen.
- [ ] **More kinds of maps in the passes that draw meshes** (reflections, outlines, motion blur, temporal antialiasing). They skip maps on a second or later UV set, cube textures and object-space normal maps.
- [ ] **SMAA at 45°.** Edge pixels are off by 0.15 on average, against 0.22 without it; 0.12 is the least a filter that sees only the picture can reach. A search for diagonal patterns, as in the original, would close part of that gap. It should be a module of its own, so that `smaaPass()` stays at 0.8 KB.
- [ ] **Vertex motion with two `PostProcessor`s on one renderer.** They share last frame's vertices, so in that case skinned and morphed meshes move with their node only.
- [ ] **Clip caps in depth.** A `clipCaps` lid keeps the depth of the hollow behind it, so ambient occlusion slightly darkens a cut. Writing the plane's depth would make the lid cover later parts of the same solid, so this needs another way.
- [ ] **Devices that can't draw into float textures.** Reflections do nothing there, and meshes count as still for motion blur and temporal antialiasing. Packing the values into 8-bit textures would fix both.
- [ ] **Effects Three.js has and ather3d doesn't:** GTAO, screen-space global illumination, god rays, lens flares, film grain, glitch, halftone and pixelation. One module each.
