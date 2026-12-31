# ather3d compared with its peers

This file collects how ather3d compares with other engines: first Three.js, Babylon.js and PlayCanvas side by side, then Three.js r188 in detail: benchmarks, Three.js names for ather3d's APIs, and the places where the two behave differently. The [README](README.md) and [FEATURES.md](FEATURES.md) describe ather3d on its own.

## Three.js, Babylon.js and PlayCanvas

Measured on 29 and 30 December 2026 with Three.js 0.188.0, Babylon.js 9.40.0 and PlayCanvas 2.25.0, in Chrome on a Mac.

### Download

All JavaScript that the browser loads to draw the page, minified and gzipped (level 9), shaders that come later included:

| | ather3d | Three.js | Babylon.js | PlayCanvas |
| --- | ---: | ---: | ---: | ---: |
| Shadowed PBR cube with an orbit camera, WebGL 2 | **35 KB** | 139 KB | 405 KB | 278 KB |
| The same, WebGPU | **36 KB** | 261 KB | 473 KB | 286 KB |
| A glTF viewer, WebGL 2 | **60 KB** | 160 KB | 500 KB | 304 KB |
| The same, WebGPU | **61 KB** | 280 KB | 569 KB | 311 KB |

### Drawing

Main-thread milliseconds a frame for 5,000 separate boxes that all turn, without batching or instancing. Each number is the mean of two runs' medians over 250 frames; less is better:

| | ather3d | Three.js | Babylon.js | PlayCanvas |
| --- | ---: | ---: | ---: | ---: |
| 50 materials, WebGL 2 | **4.0** | 4.7 | 9.9 | 4.2 |
| 50 materials, WebGL 2, with shadows | **4.4** | 5.9 | 17.5 | 5.0 |
| 50 materials, WebGPU | **3.2** | 9.6 | 18.6 | 3.3 |
| 50 materials, WebGPU, with shadows | 4.8 | 17.7 | 39.9 | **3.7** |
| A material for each box, WebGL 2 | **4.9** | 7.2 | 11.9 | 6.8 |
| A material for each box, WebGL 2, with shadows | **5.9** | 9.1 | 21.3 | 14.5 |
| A material for each box, WebGPU | **5.1** | 10.3 | 20.4 | 5.8 |
| A material for each box, WebGPU, with shadows | **6.9** | 18.9 | 41.4 | 8.3 |

- All ran with their default settings, each engine's own loop timed the same way, and all drew nearly the same number of meshes (Babylon.js culled up to 4% of them, Three.js about 1,000 of the 5,000 shadow casters). With 50 materials and no shadows, ather3d and PlayCanvas are within the noise of each other. PlayCanvas's 14.5 ms varied most between runs (12.6 and 16.5).
- Babylon.js has faster modes that an app can turn on, such as frozen materials, `compatibilityMode = false` and snapshot rendering on WebGPU. They were not used, and neither were render bundles in Three.js or `batchMeshes()` in ather3d.
- Babylon.js was imported file by file, as its guide says. Its newer `pure` modules left out parts that this page needs; they would save about 15% at best.
- This is time on the main thread, not on the GPU, on one machine, with small scenes. It says nothing about phones.

### Features

Yes: in the engine's own packages. Add-on: the engine ships it, apart from its core. No: not found in them.

| | ather3d | Three.js | Babylon.js | PlayCanvas |
| --- | --- | --- | --- | --- |
| WebGPU and WebGL 2 | Yes | Yes, two renderers | Yes | Yes |
| Clustered lights | Yes | Add-on, WebGPU | Yes | Yes |
| Draco and Basis decoding with no files to serve | Yes | No | From a CDN by default | No |
| Joined and stacked scripts in letters made of geometry | Yes, about 100 scripts | No | No | No |
| Raycasts through a BVH | Yes | No (`three-mesh-bvh`) | No (octrees) | No (picks by drawing) |
| Particles | Yes, CPU and GPU | No (examples only) | Yes, with an editor | Yes, CPU and GPU |
| Batching of separate meshes | Yes | `BatchedMesh` | Instances, merging | Yes |
| Levels of detail for meshes | Yes, made by itself | Yes | Yes, made by itself | No |
| Screen-space reflections, motion blur | Yes | Add-on | Yes | No |
| File formats beyond glTF | OBJ, STL, FBX, USD, Collada, 3DM, STEP, IFC and about 20 more | Dozens, as add-ons | OBJ, STL, FBX, USD, splats | OBJ, splats |
| Gaussian splats | Yes | Add-on, `WebGPURenderer` only | Yes | Yes |
| Physics | Yes, its own (about 1,000 moving bodies on the page, 2,000 in a worker) | Add-on for Rapier, Jolt, Ammo | Yes, Havok | Yes, Ammo |
| Cars, cloth | Yes, both | No helpers of its own | Cloth, with Ammo | Cars, as a script for Ammo |
| Positional audio | Yes | Yes | Yes | Yes |
| Inverse kinematics | Yes | Add-on | Yes | No |
| Global illumination or light baking | Both: light from moving lamps bounces live; baking in the page | Add-on | Yes | Lightmapper, probe volumes |
| Order-independent transparency | Yes, WebGPU and WebGL 2 | Add-on, WebGPU | Yes | No |
| Occlusion culling | Yes, WebGPU and WebGL 2 | WebGPU queries | Yes | No |
| Solids cut or joined (CSG) | Yes | No | Yes | No |
| Navigation meshes and crowds | Yes | No | Yes, Recast | No |
| Compute shaders of your own | Yes, WebGPU | Yes, WebGPU | Yes, WebGPU | Yes, WebGPU |
| Visual editor | Yes, for scenes, scripts and keyframes; for teams on a server of your own | Yes | Yes | Yes, its main strength: online, for teams, hosted |

### Which to pick

- **ather3d** where the download matters and one library should do: product pages, embeds, data views, small games.
- **Three.js** for the biggest community, the most examples and file formats, and React Three Fiber.
- **Babylon.js** for a whole game or simulation engine in one package: Havok physics for thousands of moving bodies, node editors and an inspector.
- **PlayCanvas** for teams who build games in an online editor that someone else hosts, with accounts and versions, and for its tools around Gaussian splats, such as SuperSplat.

ather3d is also much younger than the other three: version 0.13, and tested on few devices so far: a Mac, a Windows laptop (Intel UHD Graphics 620), an Android phone (Adreno 750) and an iPhone. Every check of 0.12.1 passes on all four, on WebGPU and WebGL 2; those of baked and live light, order-independent transparency, occlusion culling, compute shaders and the editor, which came later, have run on the Mac (Chrome, Edge and Safari's engine on both, Firefox on WebGL 2) and on an Android emulator (WebGL 2), but not yet on the phones and the laptop.

## Size and speed against Three.js

| | Three.js r188 | ather3d |
| --- | ---: | ---: |
| Raycast on a 100k-triangle mesh, per ray *(vs. `three-mesh-bvh`; both SAH BVHs)* | ~1.1 µs | **~0.9 µs** |
| BVH build for a 100k-triangle mesh *(vs. `three-mesh-bvh`)* | ~57 ms | **~43 ms** |
| Raycast on a 100k-triangle mesh, per ray *(vs. the core `Raycaster`, which has no BVH)* | ~4.5 ms | **~0.9 µs** |
| Update a 10,001-node scene with 10 moved nodes *(vs. `updateMatrixWorld`)* | ~0.26 ms | **~0.004 ms** |

Drawing 5,000 separate boxes that all turn, main-thread milliseconds per frame (Chrome on a Mac, 1280×720, one directional light, 5,000 draw calls):

| | Three.js, WebGL 2 | ather3d, WebGL 2 | Three.js, WebGPU | ather3d, WebGPU |
| --- | ---: | ---: | ---: | ---: |
| 50 materials | 2.4 | **2.1** | 9.9 | **2.3** |
| 50 materials, with shadows | 4.5 | **2.7** | 11.7 | **3.7** |

With a material for each box, see [Drawing](#drawing) above.

How to read these numbers:
- **Bundle size:** (the tables at the top) ather3d is smaller largely because it does less (see [Not supported yet](FEATURES.md#not-supported-yet)). The comparison is the same scene, not the same feature set.
- **Raycasting:** against `three-mesh-bvh`, which is what most production Three.js apps use, ather3d is about 1.2–2.1× faster per ray and about 1.3× faster to build. Both report the same nearest hit on all 1,001 test rays. The core `Raycaster` row is included because it is Three.js's default, but it scans every triangle.
- **Picking lines and points:** ather3d picks them through the same BVH as triangles, in O(log n) per ray. Three.js tests every segment or point of each object whose bounding sphere the ray meets, so each ray that reaches a 100,000-point cloud there tests all 100,000 points.
- **Scene updates:** ather3d only visits the path from each moved node to the root (12 nodes here). `updateMatrixWorld()` visits all 10,001 by design.
- **Drawing:** Three.js uses `WebGLRenderer` and `WebGPURenderer`. These two rows are not part of `audit:bench-vs-three`.
- **Variance:** timings are medians and vary by roughly ±20% between runs.

To reproduce them:

```bash
npm run audit:setup           # once: fetch Three.js r188 + three-mesh-bvh into upstream/ (gitignored)
npm run audit:bench-vs-three  # bundle size and benchmarks vs. Three.js
```

Methodology is in [`ATHER3D_ARCHITECTURE.md`](ATHER3D_ARCHITECTURE.md) and [`IMPLEMENTATION_REPORT.md`](IMPLEMENTATION_REPORT.md).

## Shaders and materials

- One material system compiles to both WGSL and GLSL 300 es. There is no WebGL-only `ShaderMaterial` / `onBeforeCompile` split.
- Back faces of `doubleSided` materials flip their normal, as glTF and Three.js require. Mirrored meshes keep their front faces and shadows, as in Three.js.
- **Three.js names for ather3d's material options:**

  | ather3d | Three.js |
  | --- | --- |
  | `toonMaterial({ gradientTexture })` | `gradientMap` |
  | `matcapMaterial()` | `MeshMatcapMaterial` |
  | `vertexColors: true` | `material.vertexColors` |
  | `normalMapType: 'object'` | `ObjectSpaceNormalMap` |
  | `alphaTexture` (green channel) | `alphaMap` |
  | `depthTest`, `depthWrite` | `material.depthTest`, `material.depthWrite` |
  | `roughnessTexture` (G), `metalnessTexture` (B) | `roughnessMap`, `metalnessMap` |
  | `envMapCombine` | `combine` |
  | `envMapReflectivity` | `reflectivity` |
  | `envMapMode: 'refraction'` | `CubeRefractionMapping` / `EquirectangularRefractionMapping` |
  | texture `anisotropy` | `texture.anisotropy` |
  | `scene.background`, `backgroundIntensity`, `backgroundBlurriness`, `backgroundRotation` | the same names |
  | `prefilterEnvironment()` | `PMREMGenerator` |
  | `ortho: { left, right, top, bottom, zoom }` | `OrthographicCamera` |

- As in Three.js, shadows and raw custom shaders ignore vertex colors (as its depth materials do), and refraction-mapped environments are sampled sharp and ignore `envMapIntensity`.
- Refraction works as Three.js's transmission pass does (the scene behind, blurred by roughness, looked up where the refracted ray leaves the volume), but glass shows through glass, up to four deep by default, where Three.js leaves other transmissive meshes out. It is code an app loads only when it has glass. `useRefraction()` turns it on for materials you make yourself.
- `createAnimatedAVIF()` plays animated AVIF files, with transparency and any frame on demand. Three.js's texture loader uploads a single picture.
- `createLiveTexture()` is Three.js's `VideoTexture` and `CanvasTexture`; `importThreeScene()` keeps a `VideoTexture` playing.
- Skins take any number of joints per vertex; Three.js reads 4.
- glTF `POINTS` draw as one-pixel points, as Three.js's loader draws them.

## Environments and image files

- Draco meshes and KTX2 / Basis textures load with no setup: ather3d has its own decoders, 6.7 KB and 10.5 KB gzipped, fetched when a file needs them. Three.js's `DRACOLoader` and `KTX2Loader` need WebAssembly decoder files served by the app. The differences:
  - On 15 of Three.js's sample files (1.75 million triangles) the Draco decoder's meshes are identical to Google's, and it takes 1 to 3 times as long. The Basis transcoder's RGBA output is identical to Binomial's; its BC7 from ETC1S is within about 2 dB.
  - `createDracoDecoder()` and `createBasisTranscoder()` decode in a pool of Web Workers, as Three.js's loaders do. With `path` they use the same WebAssembly files and folder as `DRACOLoader.setDecoderPath()` and `KTX2Loader.setTranscoderPath()`.
  - A page that refuses `blob:` workers decodes on the page instead of failing.
- glTF files and Three.js scenes load in Node with their PNG, JPEG, WebP and AVIF textures. Three.js's loaders need a browser's image decoder.
- After a device loss, a GPU-prefiltered environment cube is filtered again by itself, and a CPU-made one is restored like any texture. Three.js rebuilds neither.
- `decodeEXR()` covers what Three.js reads with its `EXRLoader` add-on, and more:
  - DWA files of version 1 and DWA channels stored with zlib: Three.js refuses them. Several RLE channels in one file: Three.js misreads them.
  - Luminance-chroma images (`Y`, `RY`, `BY`): Three.js misreads these.
  - ather3d returns the display window; Three.js returns the data window, so an image whose two windows differ moves or comes out the wrong size.
  - A tiled image's levels become the GPU's mip chain; Three.js reads level 0 only.

## Lights and shadows

- Light probes light diffuse surfaces as Three.js's `LightProbe` does. Their 9 coefficients are in the order and scale of Three.js's `SphericalHarmonics3`, so a Three.js probe's coefficients work as they are, and `lightProbeFromEnvironment()` works as `LightProbeGenerator` does. A probe without a `radius` lights the whole scene, as in Three.js.
- Local light probes (with a `radius`) have no Three.js counterpart. Unlike Three.js, the probes' sum is clamped at zero, so the ringing of 9 terms never subtracts light.
- Reflection probes have no Three.js counterpart: it has only `CubeCamera`, whose cube you wire up by hand, without blending or box projection.
- Rect area lights match Three.js's `RectAreaLight`: the same luminance `intensity`, the same one-sided rectangle on the node's X and Y axes shining toward -Z, and the same LTC method for highlights. The differences:
  - Three.js lights only `MeshStandardMaterial` and `MeshPhysicalMaterial` with them. ather3d also gives Lambert and Toon materials their diffuse light, and Phong materials their highlight.
  - Three.js needs `RectAreaLightUniformsLib.init()` and ships its 64 × 64 tables in that import. ather3d fits its own 32 × 32 table (`scripts/fit-ltc.mjs`; 64 × 64 changes the light by under 2%), stores it compactly, and loads it on demand (6.9 KB gzipped).
  - Three.js's cast no shadows. ather3d's cast soft ones with `castShadow`, after one `useRectAreaLightShadows()` call (2.8 KB, loaded on demand): contact-hardening, shaped like the rectangle, and checked against the exact share of light that gets past a blocker.
  - Three.js's always reach everywhere. ather3d's can have a `range`, or get one from `useLightCutoff()`, and clustered lighting then shades only the pixels near them.
- Spot light cookies match Three.js's `SpotLight.map`: the same projection (the square around the cone, from the light, with up +Y), the same tint of the light's color, on the same materials, with or without shadows. The differences:
  - The code is opt-in (`useLightCookies()`, 3.0 KB); Three.js always ships it.
  - In Three.js only spot lights have a `map`. In ather3d directional lights (repeated over the scene) and point lights (all around) have one too.
  - Three.js widens or narrows the projection with `shadow.focus`; ather3d always uses the cone's own angle (Three.js's default, `focus: 1`).
  - Three.js gives each cookie its own texture unit, so with shadows, maps and many lights a shader can run out of units; ather3d puts every cookie in one texture array, so any number take one unit.
- Light count: neither has a fixed cap. Three.js grows every shader with each light it adds and recompiles them, and each shadow is its own texture, so the GPU's texture units stop it at about 10–16 shadowed lights. ather3d reads the lights and shadow tiles from one table texture and its shadows share one atlas, so it shades and shadows any number of lights with the same shaders, recompiling nothing as lights come and go. Its optional `maxLights` and `maxShadowTiles` budgets are per renderer. Both have opt-in clustered lighting, where each pixel shades only the lights whose range reaches it: `useClusteredLighting()` in ather3d (2.4 KB, and 2.1 KB of WebGPU compute code on demand), on both backends, and the `ClusteredLighting` add-on for Three.js's `WebGPURenderer` (its `WebGLRenderer` has none). Three.js's takes up to 1024 lights and 64 a cell unless told otherwise, and leaves shadow-casting lights out of the clusters; ather3d's has no cap on either, and clusters shadowed, cookie and rect area lights too.
- Deferred lighting: one call in ather3d, `useDeferredLighting()` (3.7 KB gzipped), on WebGPU and WebGL 2, drawing the same scene and materials as before. Three.js has no switch for it: its `webgpu_deferred` example builds one by hand for `WebGPURenderer`, from multiple render targets, a resolve material and layers that say which lights to defer. ather3d's takes every lit shading model, WebXR views and WebGL 2's antialiased canvas; blended materials are drawn forward in both.
- Shadow resolution per light, as Three.js's `shadow.mapSize`: ather3d's `shadow.mapSize`, packed into the shared atlas, after one `useShadowMapSizes()` call (0.26 KB gzipped).
- Cascaded shadow maps: `shadow.cascades` on a directional light in ather3d, after one `useCascadedShadows()` call (0.2 KB gzipped, and 1.3 KB on demand), on both backends. Three.js has them as add-ons: `CSM` for `WebGLRenderer` and `CSMShadowNode` for `WebGPURenderer`.
  - `CSM` replaces the light with one light per cascade, must be given every material that receives its shadows (`setupMaterial`), and is updated by the app each frame. ather3d's is an option of the light and needs none of that.
  - ather3d always blends the maps into one another; `CSM` does so with its `fade` option.
- Post-processing: both have ambient occlusion, screen-space reflections, depth of field, motion blur, bloom, outlines, temporal antialiasing, SMAA, FXAA, tone mapping and your own passes.
  - ather3d's are part of the library, one module each, and run on WebGPU and WebGL 2 from the same shader source. Three.js's are add-ons, in two sets: `EffectComposer` passes for `WebGLRenderer`, and TSL nodes for `WebGPURenderer`.
  - Temporal antialiasing in ather3d follows moving meshes, their skinned and morphed vertices, and instances, on both backends. For `WebGLRenderer`, Three.js's `TAARenderPass` accumulates still pictures only; its `TRAANode`, for `WebGPURenderer`, follows motion.
  - ather3d's SMAA works its coverage out in the shader; Three.js's `SMAAPass` ships two lookup images, and also searches for 45° patterns, which ather3d's smooths less than other edges.
  - Three.js has more: GTAO, global illumination, god rays, lens flares, film grain, glitch, halftone, pixelation and others. ather3d has none of those built in; `shaderPass()` covers the simple ones.
- As in Three.js, alpha-blended materials cast the mesh's full shape, and casters draw their back faces into the shadow map (rect area lights also draw both faces into maps of their own: their filter measures where blockers begin and end).

## Animation

- **Matching behaviour:** blending toward the rest pose under a total weight below 1; additive clips making additive actions; `syncWith`, `warp` and `halt`; `mixer.setTime(t)` rewinding and advancing; `mixer.timeScale`.
- **Differences:**
  - `clampWhenFinished` defaults to `true`; in Three.js it defaults to `false`.
  - `mixer.setTime(t)` poses the scene at `t` seconds at any time scale; Three.js scales that too, so there `setTime(2)` at half speed shows the pose at 1 s.
  - `mixer.clipAction(name)` finds a clip the mixer already has; Three.js looks names up in the root's `animations` (use `findClip()` for that).
  - `fadeIn()` on an action that is still playing ramps up from its current weight instead of jumping to 0 first.
  - True/false and text tracks blend as Three.js blends its bool and string tracks, except under additive actions: Three.js's additive blending resets them to rest whenever the additive weight is under ½.
  - Custom interpolation is a plain `Interpolant` object; Three.js subclasses `Interpolant` and overrides the factory on each track.
- **Three.js names for the action and mixer methods:** `setEffectiveWeight`, `setEffectiveTimeScale`, `getEffectiveWeight`, `getEffectiveTimeScale`, `setDuration`, `stopWarping`, `isRunning`, `isScheduled`, `getClip`, `existingAction`, and `uncacheAction` (an alias of `uncacheClip`) have their Three.js names.
- **Clip tools against Three.js:**

  | ather3d | Three.js | Difference |
  | --- | --- | --- |
  | `subclip()` | `AnimationUtils.subclip` | Seconds instead of frames. Three.js keeps only the keys inside the range, so a cut between keys starts and ends at the wrong pose and its curves change shape; ather3d keys both ends. |
  | `smoothTrack()` | `InterpolateSmooth` | The same curve between keys. Three.js changes the ends as a clip plays (flat for one pass, wrapping while it loops), and its zero-slope end leaves half the last interval's slope. Three.js can't smooth rotations. |
  | `groupClip()` | `AnimationObjectGroup` | |
  | `optimizeClip()` | `KeyframeTrack.optimize()` | Three.js removes only keys equal to both their neighbours, with no tolerance, so a 60 fps bake keeps nearly every key. |
  | `trimClip()` | `trim()` | Three.js only drops the keys outside; ather3d also puts exact keys at the ends. |
  | `resetDuration()`, `validateClip()`, `findClip()` | `resetDuration()`, `validate()`, `AnimationClip.findByName()` | `validateClip()` returns the problems instead of logging them. |
  | `createMorphSequenceClip()`, `createMorphSequenceClips()` | `CreateFromMorphTargetSequence()`, `CreateClipsFromMorphTargetSequences()` | Keyed exactly as Three.js keys them. |
  | `shiftClip()`, `scaleClip()` | `KeyframeTrack.shift()`, `scale()` | Scaling divides a cubic spline's tangents by the factor; Three.js leaves them, so a scaled glTF cubic track overshoots or flattens. |
  | `bezierInterpolant()` | r188 `InterpolateBezier` | |
  | `clipJSONFromLegacy()` | `AnimationClip.parseAnimation()` (removed) | Three.js's own code for morph keys threw (it read past the last key) and named its tracks `morphTargetInfluence`, which binds to nothing. |
  | `createSkeletonHelper()` | `SkeletonHelper` | Bones have thickness, which shows their direction; Three.js draws lines. |

## Basic shapes and controls

- **Names:** `ather3d/shapes` has Three.js's `Plane`, `Cylinder`, `Cone`, `Torus`, `Capsule` and `Lathe` geometries, with the same sizes and axes; `createDiscGeometry()` is `CircleGeometry` and `RingGeometry`. `createExtrudeGeometry()`, `createTubeGeometry()` and `createTextGeometry()` (in `ather3d/text`) are `ExtrudeGeometry`, `TubeGeometry` and `TextGeometry`. It has no polyhedron geometries.
- **Images:** V runs down, as in glTF, so a texture shows upright without `flipY`. Three.js's V runs up.
- **Turned profiles:** `createLatheGeometry()` keeps sharp corners sharp, and faces outward whichever way the profile is listed. Three.js's smooths every corner, and turns inside out when it is listed downward.
- **Controls:** `OrbitController` with `panZoom()` covers `OrbitControls` and `MapControls`; `FlyController` covers `FlyControls`, `FirstPersonControls` and `PointerLockControls`; `dragNodes()` is `DragControls`; `TransformGizmo` is `TransformControls`. There is no `TrackballControls` or `ArcballControls`, no arrow-key panning, and orthographic cameras don't zoom.

## Large scenes

- **Names:** `LODs` is `LOD`, `batchMeshes()` covers what `BatchedMesh` and `mergeGeometries()` do, `instanceColors` is `instanceColor`, and `simplifyGeometry()` is `SimplifyModifier`, which runs meshoptimizer in WebAssembly.
- **Batching:** `batchMeshes()` takes a scene as it is and finds what can go together, and its nodes stay nodes that move, hide and can be picked. `BatchedMesh` is an object that you fill yourself with geometries and matrices, all with one material. Both can draw only the objects in view.
- **Speed:** main-thread milliseconds per frame for 5,000 boxes, each its own color, measured like the drawing table above:

  | | Three.js, WebGL 2 | ather3d, WebGL 2 | Three.js, WebGPU | ather3d, WebGPU |
  | --- | ---: | ---: | ---: | ---: |
  | All turning, each a scene object | 0.9 | **0.8** | 1.3 | **0.8** |
  | All turning, matrices given to `BatchedMesh` directly | **0.5** | 0.8 | 0.7–0.8 | 0.8 |
  | All still | **0.2** | 0.3 | 0.5 | **0.3** |

  With the GPU's work, the turning boxes take 1.1 ms a frame against 2.2 to 2.5 in WebGL 2, and in WebGPU 0.9 against 1.3 (scene objects) or 0.8 to 0.9 (matrices given directly).
- **Levels of detail:** `LODs` goes by size on screen, so it takes the object's scale and the camera's field of view into account. `LOD` goes by distance (divided by `camera.zoom`), so you set those distances for each object and lens. `addAutoLOD()` makes the simpler models and sets their sizes by itself. `LOD` can fade from one level to the next, which `LODs` can't.

## OBJ and STL

- **Names:** `ather3d/obj` is `OBJLoader` with `MTLLoader`, and `ather3d/stl` is `STLLoader`.
- **Polygons:** `parseOBJ()` cuts hollow polygons properly. `OBJLoader` fans every polygon out from its first corner, which covers the hollows.
- **Materials:** MTL materials become PBR ones here, and `MeshPhongMaterial` in Three.js.

## Other file formats

What each adds to an app, gzipped. Three.js's figures are its loader alone, without what it uses of Three.js itself; `ather3d`'s come on top of 2.8 KB for `loadModel()`, which all share.

| Format | ather3d | Three.js |
| --- | ---: | ---: |
| FBX | 8.3 KB, and 1.2 to 5.0 KB on demand | 16.9 KB |
| USD and USDZ | 9.5 KB, and 1.7 to 14.0 KB on demand | 23.6 KB |
| Collada | 7.8 KB | 15.0 KB |
| VRML 2 | 7.3 KB | 46.9 KB |
| SVG | 9.2 KB, and 0.7 to 4.6 KB on demand for gradients, text, patterns, filters and masks (in Node up to 17.9 KB more, as no browser paints them) | 9.0 KB, with gradients in fills but not in lines, and none of the others |
| Rhino (3DM) | 5.5 KB, and 2.6 to 13.6 KB on demand for SubDs and solids without render meshes | 20.8 KB, and `rhino3dm`'s WebAssembly |
| VTK | 5.2 KB | 5.8 KB |
| LDraw | 4.3 KB | 6.8 KB |
| LightWave | 5.0 KB, and 0.6 to 14.5 KB on demand for pictures without UVs, subdivision, and version 2018 with its nodes, patterns and mixed materials | 7.7 KB, with pictures by UVs only |
| 3MF | 4.2 KB | 9.6 KB |
| AMF | 3.5 KB | 4.9 KB |
| VOX | 3.0 KB | 4.0 KB |
| PLY | 2.7 KB | 3.2 KB |
| 3DS | 3.1 KB, and 3.2 KB on demand for motion | 2.7 KB, without motion |
| NRRD | 2.7 KB, as a surface, and 1.0 KB on demand for bzip2 | 6.4 KB, as numbers and slices |
| STEP | 16.3 KB, and 3.7 to 5.0 KB on demand for dimensions and notes | None |
| IGES | 14.2 KB, and 1.8 to 11.3 KB on demand for drawing sheets, notes and solids made of blocks | None |
| IFC | 13.8 KB, and 1.2 to 7.5 KB on demand | None of its own |
| PDB | 2.8 KB, balls and sticks included | 1.8 KB, atoms and bonds only |
| MD2 | 2.5 KB | 2.0 KB |
| G-code | 1.0 KB | 1.2 KB |
| BVH | 1.1 KB | 1.4 KB |
| PCD | 1.1 KB | 2.2 KB |

- **Checked against it:** 36 of Three.js's own sample files come out with the same triangles, sizes and poses, but for three. `Head_69.fbx` has 4 more triangles of 71,981 here; `skin_and_morph.dae` bends by all its bones, not four; and the rods of `pyramid.3mf` have fewer sides.
- **More than four bones a vertex:** `FBXLoader` and `ColladaLoader` keep the four strongest; here a vertex follows up to eight.
- **Curves between keys** of FBX clips are followed here. `FBXLoader` goes straight from key to key.
- **Units:** here models are scaled to meters and stood Y up. `FBXLoader` leaves FBX files in centimeters, and `3MFLoader` and `AMFLoader` leave theirs in millimeters, lying down.
- **USD:** here hidden meshes stay hidden and `PointInstancer` is drawn; `USDLoader` does neither.
- **The newer ones, checked the same way:** 16 VRML, 10 LDraw, 2 MD2, 3 G-code and 6 PDB samples show the same shapes, and `house.wrl` moves here. 43 SVG samples were compared with Chrome's own drawing, and only filters, one shape that crosses itself and lines of a fixed width on the screen differ. Gradients, text (also along a path), patterns, filters and masks were checked the same way on drawings made for that. Rhino files were checked with McNeel's `rhino3dm`, for versions 4 to 8. LightWave 2018's demo file by Three.js comes out with the same triangles. LightWave pictures without UVs were checked on seven sample files, of which none has pictures on a box; those, 3DS meshes that turn into others, LightWave's in-between nodes, patterns and mixed materials, and its pictures thrown from the camera have only been tried on files made for the tests. What Node paints of SVG files was compared with Chrome's painting of the same 59 elements, and differs only slightly, mostly at edges. VTK, OFF, X3D, MDD and FBX 6 have only been tried on small files made for the tests.
- **CAD files, checked against other programs:** 24 STEP and 4 IGES samples have the same surface as in OpenCascade within 0.2%, and the same volume within 1%. In 10 IFC buildings, 1,530 of 1,540 parts agree with `web-ifc`; the other ten are paper holders, whose tiny arcs are finer here. An eleventh file is mostly structural analysis, which is left out here on purpose, so most of it differs. The dimensions and notes of 22 STEP samples by NIST and one more, and of IGES's own standard drawings, are drawn where they belong, checked by eye; IGES solids made of blocks were checked by their volume, on 20 made for that. Views in perspective on IGES sheets have only been tried on files made for the tests. Rhino solids match their exact size within 2%, and SubDs of Rhino 8 its own code's points. NRRD volumes hold the same numbers as in `NRRDLoader`. 3DS motion was checked against the poses that four sample files store.
- **What Three.js has and this doesn't:** Tilt Brush drawings and splats in glTF files.
- **Writing:** `exportUSDZ()`, `exportOBJ()`, `exportSTL()` and `exportPLY()` are `USDZExporter`, `OBJExporter`, `STLExporter` and `PLYExporter`. `exportOBJ()` also writes the materials and pictures, and `exportUSDZ()` skeletons, blend shapes and an animation. Six animated models passed Apple's `usdchecker` and look right in its `usdrecord`.

## Gaussian splats

- **Names:** `createSplats()` is `GaussianSplat`; `spz`, `splat`, `ksplat` and `splatPLY` are `SPZLoader`, `SPLATLoader`, `KSPLATLoader` and `GaussianSplatPLYLoader`.
- **WebGL 2** draws the same as WebGPU here. `GaussianSplat` needs `WebGPURenderer` (or its WebGL 2 fallback); `WebGLRenderer` can't draw it.
- **SuperSplat's packed PLY files** load here, and not with `GaussianSplatPLYLoader`.
- **Thin splats:** Three.js takes every file but SPZ for one trained with antialiasing, and fades thin splats; here that is `antialiased: true`. With the same setting both draw the same picture, to within 2 of 255 on average.
- **Sorting** is by worker here and by GPU there, so captures of many millions of splats should suit Three.js better. That hasn't been measured.

## Lines, points and sprites

- **Names:** `lineGeometry(…, 'strip' | 'loop' | 'segments')` is Three.js's `Line`, `LineLoop` and `LineSegments`; `topology: 'sprite'` is `Sprite`; `pointsMaterial()` and `spriteMaterial()` are `PointsMaterial` and `SpriteMaterial`; widths in world units are `LineMaterial`'s `worldUnits`; dashes are `LineDashedMaterial`'s (its `scale` is `dashScale`) and a dashed `LineMaterial`'s; `lineDistances` are what `computeLineDistances()` gives. Sizes, `sizeAttenuation` and point texture mapping follow Three.js.
- **Dashes:** a dashed line needs no extra call; Three.js draws it solid until `computeLineDistances()` is called. A loop's closing segment carries the pattern on; Three.js's runs it back from the last distance to 0 within that one segment.
- **Shadows:** in Three.js, points and lines cast shadows one shadow-map texel wide whatever their size (its depth shader sets no point size), and a `Line2` casts the shadow of its 2 × 3 template quad at the object's origin. ather3d casts them at the size the camera draws them. Sprites cast none in either.
- **Raycasting:** ather3d hits what it draws, nearest first, as Three.js's default raycaster does, and `raycaster.camera` is Three.js's too. The line threshold defaults to 1, as in Three.js.
  - Lines a number of pixels wide are hit as drawn. Three.js picks its `Line2` so, from `LineMaterial.resolution`, but a `Line` by the threshold alone.
  - Dashed lines are hit only on their dashes; Three.js picks them in their gaps too.
  - Thresholds are divided by the object's largest scale, as in Three.js.
  - `index` is the segment's first vertex, as Three.js reports for geometry without an index list (for an indexed one, Three.js reports where the segment starts in that list). `distanceToRay` is in world units; Three.js reports the object's own units.

## Fog, clipping, tone mapping and output

- Linear fog ramps with Three.js's smoothstep, and `exp2` is Three.js's `FogExp2`. One deliberate difference: ather3d's fog grows with the distance to the camera, not with view depth, so it doesn't shift when you turn your head.
- `renderer.clippingPlanes` never clips shadows, as in Three.js.
- `clipCaps: true` closes a cut with a lid. Three.js has no built-in caps; its clipping-stencil example draws each plane as an extra mesh, with two stencil passes per clipped object.
- `'aces-filmic'`, `'agx'`, `'neutral'`, `'reinhard'`, `'cineon'` and `'linear'` are Three.js r188's curves, constant for constant; `'aces-filmic'` is `ACESFilmicToneMapping`. A GPU check compares their pixels with Three.js's formulas on both backends, and they match Three.js's final 8-bit pixels exactly. The default `'aces'` (Narkowicz's fit) has no Three.js counterpart.
- The screen gets the exact sRGB curve, as Three.js does.

## Importing from Three.js

- **Where Three.js r188 gets it wrong, ather3d doesn't:** Three.js plays Euler `rotation` tracks with the wrong values and overwrites the rotation order (`Euler.fromArray()` ignores the offset the mixer passes it); ather3d turns as the keys say. A texture with `matrixAutoUpdate: false` keeps its fixed matrix in Three.js, so animating its offset there does nothing; in ather3d the animated values win.
- A `LineBasicMaterial`'s `linewidth` is drawn, which Three.js ignores on most platforms.
- **Checked against Three.js r188:** the deformed vertices of skinned and morphed meshes (detached ones included), every imported track's values (true/false and text ones under blending, Bezier ones and ones with their own interpolant), the texture matrices (a GPU check confirms texture transforms land on the texels real Three.js picks), camera fields of view, orthographic projection matrices (zoomed, and with reversed depth), `clipFromJSON()` of Three.js's JSON, Three.js's parse of `clipToJSON()` (resampled), `createMorphSequenceClip()` and `createMorphSequenceClips()`, `shiftClip()` / `scaleClip()` against `shift()` / `scale()` (linear and Bezier tracks), morphed vertex colors against Three.js's shader formula (whole-shape and offset, RGB and RGBA), and `mixer.timeScale` with `setDuration()` and fades match Three.js's within float precision.
- Cross-origin images need `crossOrigin = 'anonymous'` and CORS headers, as in Three.js.
