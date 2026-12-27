# ather3d compared with its peers

This file collects how ather3d compares with other engines, mostly Three.js r188: benchmarks, Three.js names for ather3d's APIs, and the places where the two behave differently. The [README](README.md) and [FEATURES.md](FEATURES.md) describe ather3d on its own.

## Size and speed

| | Three.js r188 | ather3d |
| --- | ---: | ---: |
| Shadowed PBR cube bundle, minified *(vs. `WebGLRenderer`)* | 522.5 KB | **78.5 KB** |
| Same bundle, gzip level 9 | 125.6 KB | **26.1 KB** |
| Raycast on a 100k-triangle mesh, per ray *(vs. `three-mesh-bvh`; both SAH BVHs)* | ~1.1 µs | **~0.9 µs** |
| BVH build for a 100k-triangle mesh *(vs. `three-mesh-bvh`)* | ~57 ms | **~43 ms** |
| Raycast on a 100k-triangle mesh, per ray *(vs. the core `Raycaster`, which has no BVH)* | ~4.5 ms | **~0.9 µs** |
| Update a 10,001-node scene with 10 moved nodes *(vs. `updateMatrixWorld`)* | ~0.26 ms | **~0.004 ms** |

How to read these numbers:
- **Bundle size:** ather3d is smaller largely because it does less (see [Not supported yet](FEATURES.md#not-supported-yet)). The comparison is the same scene, not the same feature set.
- **Raycasting:** against `three-mesh-bvh`, which is what most production Three.js apps use, ather3d is about 1.2–2.1× faster per ray and about 1.3× faster to build. Both report the same nearest hit on all 1,001 test rays. The core `Raycaster` row is included because it is Three.js's default, but it scans every triangle.
- **Picking lines and points:** ather3d picks them through the same BVH as triangles, in O(log n) per ray. Three.js tests every segment or point of each object whose bounding sphere the ray meets, so each ray that reaches a 100,000-point cloud there tests all 100,000 points.
- **Scene updates:** ather3d only visits the path from each moved node to the root (12 nodes here). `updateMatrixWorld()` visits all 10,001 by design.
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
- glTF `POINTS` draw as one-pixel points, as Three.js's loader draws them.

## Environments and image files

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
- As in Three.js, alpha-blended materials cast the mesh's full shape, and casters draw their back faces into the shadow map.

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
