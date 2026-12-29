# ather3d features

Everything ather3d does, in detail. The [README](README.md) has the short version and a quick start.

- [Demos](#demos)
- [Highlights](#highlights)
- [Rendering in a browser](#rendering-in-a-browser) · [Cameras](#cameras)
- [Loading glTF](#loading-gltf) · [Loading OBJ and STL](#loading-obj-and-stl) · [Instancing](#instancing) · [Large scenes](#large-scenes) · [Materials](#materials) · [Lights and shadows](#lights-and-shadows) · [Animation](#animation) · [Basic shapes](#basic-shapes) · [Controls](#controls) · [Lines, points and sprites](#lines-points-and-sprites) · [Raycasting](#raycasting) · [Shader graphs](#shader-graphs)
- [Fog, clipping planes, tone mapping, render targets, post-processing and WebXR](#fog-clipping-planes-tone-mapping-render-targets-post-processing-and-webxr)
- [Importing a Three.js scene](#importing-a-threejs-scene)
- [Tree-shaking](#tree-shaking) · [Modules](#modules) · [Performance](#performance) · [Not supported yet](#not-supported-yet)
- [Agent devtools](#agent-devtools-mcp--codemode) · [Testing and the local demo](#testing-and-the-local-demo)

## Demos

The [live demo](https://xe3110.github.io/ather3d/) runs WebGPU in your browser, with a one-click switch to WebGL 2. [Nature](https://xe3110.github.io/ather3d/nature/) is a photographed meadow with thousands of plants moving in the wind, animals and a person. [Lines, points and sprites](https://xe3110.github.io/ather3d/primitives/) (wide, dashed and world-unit lines, instanced point clouds, sprites, their shadows, a morphing line, and click to pick) has a page, as do [basic shapes and controls](https://xe3110.github.io/ather3d/shapes/) (shapes to drag about or edit with handles, your own OBJ and STL files, and an orbiting, map or walking camera), [large scenes](https://xe3110.github.io/ather3d/large-scenes/) (a town of 10,000 objects, batched or one by one, with levels of detail), [fog, clipping, tone mapping & more](https://xe3110.github.io/ather3d/rendering/) (linear and exp² fog, global and local clipping planes, all eight tone-mapping curves and exposure, a render target on a screen, bloom, FXAA and vignette, and Enter VR where WebXR is available) has one, and so does each animation feature, with buttons to try it:
[Three.js import](https://xe3110.github.io/ather3d/animation/three-import/) (skins, morph targets, clips, textures, perspective and orthographic cameras, Euler rotations, true/false and text tracks, Bezier and custom interpolants) ·
[object group](https://xe3110.github.io/ather3d/animation/object-group/) ·
[subclip](https://xe3110.github.io/ather3d/animation/subclip/) ·
[skeleton helper](https://xe3110.github.io/ather3d/animation/skeleton-helper/) ·
[smooth curves](https://xe3110.github.io/ather3d/animation/smooth/) ·
[clip tools & JSON](https://xe3110.github.io/ather3d/animation/clip-tools/).

The people, animals, plants and places are in `assets/`, and load only on the pages that show them. None of them is in the npm package. Their sources and licenses are in [assets/CREDITS.md](assets/CREDITS.md).

## Highlights

- **Ship only what you use.** Features cost bytes only in apps that use them. A build check proves each opt-in tree-shakes out; see [Tree-shaking](#tree-shaking).
- **No leaked GPU memory.** Every geometry, material and buffer is a reference-counted `ResourceHandle` that supports `using` / `Symbol.dispose`. Shared assets survive until their last user lets go, and you can set byte budgets and get leak warnings.
- **Fast scene updates.** Changes mark only the path from the edited node up to the root. Updating the scene costs time proportional to what changed, not to the size of the scene.
- **64-bit layer masks.** Layers are `bigint` values, so they don't wrap around at bit 32.
- **Fast raycasting built in.** A flat-array SAH BVH gives sub-millisecond raycasts against 100k-triangle meshes, and it is instance-aware.
- **One material & shader system, two outputs.** Unlit, Lambert, Blinn-Phong, Toon (quantized steps or a gradient map, plus a Fresnel rim), Matcap, PBR, Physical (clearcoat, sheen, IOR, dielectric specular, iridescence, anisotropy, transmission, Beer-Lambert volume absorption, and chromatic dispersion, with all 12 extension texture maps), Skin (PBR whose direct light softens and reddens where it fades, with a mask for hair and cloth), and typed custom shader graphs all compile to both WGSL and GLSL 300 es. Custom graphs take per-material values through one `vec4` (`customParams()`). Transmissive materials show the scene behind them bent, tinted and blurred ([refraction](#refraction)); iridescence is an angle- and thickness-dependent color tint rather than a full thin-film matrix.
- **Eight kinds of light.** Directional, point, spot, rect area, ambient and hemisphere lights, light probes (scene-wide, or local ones blended per pixel by distance) and box-projected reflection probes, with no cap on how many directional, point, spot and rect area lights a frame shades or how many of them cast shadows. Directional, spot, point and rect area lights can all cast shadows, several at once, with `basic`, `pcf`, `pcf-soft` or `vsm` (variance shadow map) filtering. Spot, directional and point lights can project a picture (a cookie). With clustered lighting, each pixel shades only the lights that reach it, and with deferred lighting each pixel is lit once, not once for every surface drawn there.
- **Image-based lighting without a dependency.** Equirectangular or cube environments, prefiltered into GGX reflection mips and spherical-harmonic irradiance on the GPU (with a CPU fallback), light probes made from them, reflection probes captured from the scene itself, and built-in `.hdr` and OpenEXR (`.exr`) decoders.
- **GPU instancing.** One draw call per pass renders N copies of a mesh.
- **Shared draw setup.** Opaque meshes draw grouped by shader and material, so each material is set once a frame however many meshes use it. Share materials between meshes where you can.
- **Skinning, morph targets and animation.** glTF skins, morph targets (positions, normals and vertex colors) and animation clips load and play through an `AnimationMixer` with step, linear and cubic-spline keyframes. Apps that never animate don't bundle any of it.
- **Explicit backends.** You choose `webgpu`, `webgl2` or `headless`. There are no silent fallbacks. Both GPU backends rebuild their resources automatically after a device or context loss.
- **glTF 2.0 loading.** `loadGLB` / `loadGLTF` build a ref-counted scene with PBR materials and textures, and can be cancelled with an `AbortSignal`. They read lights, the common material extensions, quantized and meshopt-compressed meshes, and Draco meshes and KTX2 / Basis Universal textures, with built-in decoders that load on demand and can run in Web Workers. It works in Node too, PNG, JPEG, WebP and AVIF textures included.

## Cameras

For an orthographic camera, add `ortho` to the camera attachment: `ortho: { halfHeight: 5 }` shows 10 units top to bottom, and as wide as the canvas's aspect, so it never stretches; or `ortho: { left, right, top, bottom, zoom }`, a fixed box, which `zoom` shrinks about its center. `near` and `far` work as for a perspective camera, with reverse Z too. Lighting and reflections use the camera's one view direction everywhere, as an orthographic view should.

## Rendering in a browser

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
// ...build the scene as in the README's Quick start...

const orbit = new OrbitController(camera, canvas, { radius: 6 });
const frame = () => {
	orbit.update();
	renderer.render(scene, camera, canvas.width / canvas.height);
	requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
```

If the GPU device is lost (a driver reset, for example), `WebGPUBackend` requests a new device and rebuilds every buffer, texture, shader and pipeline. `WebGL2Backend` does the same when the browser restores the context. Pass `autoRecover: false` to `WebGPUBackend` to handle recovery yourself with `onDeviceLost()` and `recoverFromDeviceLoss()`.

## Loading glTF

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

The loaded root node is added to `scene`, and disposing the result releases its geometries, materials and textures. Skins, morph targets (with their names, from `mesh.extras.targetNames`), `COLOR_0` vertex colors, `TEXCOORD_n` UVs (up to 17 sets per material, whatever their numbers: one for every texture a material can have) and animation clips load too (`loaded.skins`, `loaded.animations`); see [Animation](#animation). Base-color, emissive, sheen-color and specular-color textures are sampled as sRGB; metallic-roughness, normal, occlusion and physical scalar/vector maps as linear data. Packed textures shared across slots (such as occlusion-roughness-metallic, clearcoat R+G, sheen RGB+A or specular RGB+A) are uploaded once. Images can be embedded, data URIs or external files. Where there is no `createImageBitmap` (Node), PNG, JPEG, WebP and AVIF images are decoded by ather3d's own decoders, loaded on demand (3.7 KB gzipped, and 8.0 KB more for WebP or 38.3 KB for AVIF, each only when a file has one); `options.decodeImage` replaces them. The AVIF decoder reads every still-picture feature of AV1: 8, 10 and 12 bits, all chroma formats, alpha, grids, crop, rotation, film grain and super-resolution. Of a layered (progressive) file the best layer loads, and of an animated one its still picture or first frame. HDR (PQ and HLG) and wide-gamut colors, and those of ICC profiles, become sRGB as Chrome shows them. Every primitive mode loads: triangle strips and fans are triangulated, line strips and loops become segments, and `POINTS` draw as one-pixel points (as glTF asks), unlit with the material's base color, texture and alpha; their code loads on demand, only for files that have points. Indexed points are put in index order, which drops their skin and morph targets, with a warning.

### glTF extensions

| Extension | What loads |
| --- | --- |
| `KHR_lights_punctual` | Directional, point and spot lights, in `loaded.lights`. The units match ather3d's (lux for directional, candela for point and spot), and the lights shine along their node's −Z axis, so they follow its rotation. Spot cones become `angle` and `penumbra`. glTF has no shadow setting, so they don't cast shadows; pass `lights: false` to skip them. |
| `KHR_materials_clearcoat`, `_sheen`, `_ior`, `_transmission`, `_specular`, `_iridescence`, `_volume`, `_anisotropy`, `_dispersion` | The material moves to the `physical` model (and transmission loads [refraction](#refraction)) with every extension's factors and texture maps (`clearcoatTexture`, `clearcoatRoughnessTexture`, `clearcoatNormalTexture`, `sheenColorTexture`, `sheenRoughnessTexture`, `transmissionTexture`, `specularTexture`, `specularColorTexture`, `iridescenceTexture`, `iridescenceThicknessTexture`, `thicknessTexture`, `anisotropyTexture`). |
| `KHR_materials_unlit`, `KHR_materials_emissive_strength` | The `unlit` model, and an emissive factor scaled by the strength. |
| `KHR_texture_transform` | Per-slot UV `offset`, `rotation`, `scale` and `texCoord` override on any core or extension texture. Identical transform matrices on a material share one uniform slot. |
| `KHR_mesh_quantization` | Positions, normals, UVs, weights and animation data stored as 8- or 16-bit integers. |
| `EXT_meshopt_compression`, `KHR_meshopt_compression` | Built in, with no dependency: meshoptimizer's vertex codecs (v0 and v1), index codecs (triangles and index sequences), and octahedral, quaternion, exponential and YCoCg `COLOR` filters, checked against the reference decoder. Its 2.8 KB gzipped are fetched on demand, only when a file uses it. |
| `KHR_draco_mesh_compression` | Built in, loaded on demand; `decodeDraco: createDracoDecoder()` decodes in Web Workers. See below. |
| `KHR_texture_basisu` (KTX2) | Built in, loaded on demand; `transcodeBasis: createBasisTranscoder()` transcodes in Web Workers. See below. Textures upload as BC7, ASTC or ETC2, whichever the device can sample, or as RGBA when it can sample none. |
| `EXT_mesh_gpu_instancing` | Loads as one [instanced](#instancing) draw per primitive, with each instance's translation, rotation and scale. |
| `EXT_texture_webp`, `EXT_texture_avif` | WebP and AVIF textures. If one can't be decoded, the texture's PNG or JPEG fallback loads instead, when the file has one. |

If a file requires an extension the loader can't read, loading fails with an error that names it. Optional extensions it doesn't read are skipped with a warning. Warnings go to `onWarning` (default `console.warn`) and are kept in `loaded.warnings`.

ather3d has its own Draco decoder and Basis Universal transcoder, written in TypeScript, so there are no decoder files to serve. The loader fetches each one the first time a file needs it: 6.7 KB gzipped for Draco, and 10.5 KB for KTX2 (with Zstandard).

By default they decode on the page's thread, all of a file's meshes and textures in turn. For big models, decode in Web Workers instead, with two helpers (2.3 KB gzipped, only in apps that use them):

```ts
import { createBasisTranscoder, createDracoDecoder, loadGLB } from 'ather3d/gltf';

using decodeDraco = createDracoDecoder();
using transcodeBasis = createBasisTranscoder();
using model = await loadGLB(glb, scene, renderer, { decodeDraco, transcodeBasis });
```

- **In Web Workers.** They decode in workers (one fewer than the CPU's cores, from 1 to 4; set `workers`), so the page doesn't stall, and the loader sends every Draco mesh of a file before waiting on any, so the workers decode them at once. `workers: 0` decodes on the page, as it does where workers can't start (such as a content security policy that refuses `blob:` workers).
- **Draco** meshes (Edgebreaker and sequential) and point clouds (sequential and k-d tree), every attribute type glTF allows, in bitstream 2.2, the one glTF uses, and 2.3 for k-d trees, the one Google's encoder writes.
- **Basis** textures (ETC1S, and UASTC with or without Zstandard) transcode, every mip level, to the best format the device samples: BC7, ASTC or ETC2. They become RGBA when it samples none, or when the size isn't a multiple of 4. KTX2 videos play with `createKTX2Video()` (below).
- **Google's and Binomial's WebAssembly decoders** work too: pass `path`, the folder your app serves their files from (`draco_wasm_wrapper.js` and `draco_decoder.wasm`; `basis_transcoder.js` and `basis_transcoder.wasm`), as for Three.js's `DRACOLoader` and `KTX2Loader`. For example, `createDracoDecoder({ path: 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/' })`. Other file names go in `files: { js, wasm }`. A missing file fails with an error naming it. An already-loaded module goes in `module` (such as `await draco3d.createDecoderModule()`) and decodes on the calling thread.
- `dispose()` (or `using`) stops the workers.

`decodeDraco` and `transcodeBasis` are plain functions, so you can also write your own: `decodeDraco(data, attributes)` returns `{ indices, attributes }`, each attribute as the array type asked for, and `transcodeBasis(ktx2, info, formats)` returns a `TextureData` in one of `formats` (best first) or `rgba8unorm`, with its `mipmaps`.

The loader picks the sRGB or linear form of the returned format for each use, as it does for PNG and JPEG textures. `info` gives the KTX2 file's size, mip levels, codec (ETC1S or UASTC), alpha and color space. The KTX2 reader is fetched on demand too (0.7 KB gzipped).

### KTX2 video

`createKTX2Video()` plays a KTX2 texture video (ETC1S or UASTC) as a texture that stays compressed on the GPU (0.9 KB gzipped, only in apps that use it):

```ts
import { createKTX2Video } from 'ather3d/gltf';

using video = await createKTX2Video(scene, renderer, new Uint8Array(await (await fetch('/fire.ktx2')).arrayBuffer()));
registerMaterial(scene, 'Fire', unlitMaterial({ baseColorTexture: video.texture }));
// Each frame, with the time in seconds:
video.update(time);
```

- `video.frames` and `video.duration` describe it. The frame rate comes from the file; `frameRate` overrides it, and `loop: false` stops on the last frame.
- `update()` uploads only when the frame changes, and can jump to any time. A video with P-frames decodes the frames in between.
- `mipmaps`: a file that holds mip levels uses them. For others, `mipmaps: true` makes them each frame, with the frames as uncompressed RGBA (4 times the GPU memory).
- `worker: true` decodes in a Web Worker, so the page doesn't stall; a frame then shows a moment after `update()` asks for it.

## Loading OBJ and STL

```ts
import { loadOBJ } from 'ather3d/obj';
import { loadSTL } from 'ather3d/stl';

using chair = await loadOBJ('chair.obj', scene, renderer); // with its MTL materials and textures; chair.root is in the scene
using part = uploadGeometry(scene, renderer, 'Part', await loadSTL('part.stl')); // an STL is geometry only: the material is yours
```

- **OBJ:** polygons of any shape (hollow ones too), lines, groups, smoothing groups, negative indices and vertex colors. Free-form curves and points are skipped. A missing MTL file or texture is a warning, and the model loads without it.
- **MTL** becomes PBR: shininess turns into roughness, and `Pr` and `Pm` are read as they are. It reads color, normal, bump, opacity, emissive, roughness and metalness maps with their scale and offset.
- **STL:** binary and text, with flat faces, and the colors that Magics stores. Many files are Z-up and in millimeters, so turn and scale the node to suit.
- **Files already in hand** (dropped on the page, say) go through `buildOBJ(text, base, scene, renderer)`, or `parseOBJ()`, `parseMTL()` and `parseSTL()`, which need no renderer.

## Instancing

```ts
import { composeInstanceMatrices } from 'ather3d/math';

const grid = composeInstanceMatrices(
	Array.from({ length: 100 }, (_, i) => ({ position: [(i % 10) * 1.5, 0, Math.floor(i / 10) * 1.5] as [number, number, number] })),
);
scene.add(new SceneNode({ name: 'Grid', attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true, instances: grid } }));
// 100 cubes → 1 main-pass draw call + 1 shadow draw call
```

- **Colors:** `instanceColors` (4 floats each, linear RGBA) gives every instance its own, for materials with `vertexColors: 'instance'`.
- **Fewer of them:** `drawRange: [main, shadow]` draws only the first so many instances, in the main pass and in shadow passes.
- **Bounds:** if you know a box around all the instances, pass it as `instanceBounds`. The renderer then doesn't work it out from every instance each frame.

## Large scenes

```ts
import { LODs, addAutoLOD, batchMeshes } from 'ather3d/optimize';

const lods = new LODs();
addAutoLOD(lods, statue, scene, renderer); // makes simpler versions of a mesh by itself, or, with your own:
lods.add([{ node: detailed, size: 0.2 }, { node: simple, size: 0.05 }, { node: rough, size: 0 }]); // shown from 20% and 5% of the view's height, and below
using batch = batchMeshes(scene, renderer, town); // everything under `town`; then, every frame:
lods.update(camera);
batch.update(camera, aspect);
renderer.render(scene, camera, aspect);
```

- **`batchMeshes()`** draws many separate meshes in few draw calls. Those that share geometry (16 or more, whose materials differ in nothing but color) become instances, each in its own color. Rarer shapes are merged while they stand still, and become instances once they move.
- **The nodes stay yours:** they still move, hide, change color and can be picked, and `batch.update()` follows them. Meshes that you add, or whose geometry or material you swap, need a new batch. Disposing of it gives the meshes back as they were.
- **Only what is in view** is drawn when you pass `update()` the camera and aspect, mesh by mesh, and meshes out of view still cast shadows into it. Before you draw the scene from another camera (a mirror, a probe), call it again with that one, or with none to draw everything.
- **What it leaves alone:** skinned, morphed, blended and already instanced meshes, ones with custom shader graphs, and big ones (over `mergeBelow`, 5,000 vertices) that share their shape with no other. Merged vertices take about 60 bytes each, up to `maxVertices`.
- **When it helps:** with many small meshes, most of all with many materials. In the demo's town of 10,000 objects, draw calls go from 3,633 to 8, and script time from about 7 to 3–4 ms a frame. Many different shapes that all move take a draw call for each shape.
- **Motion blur and temporal antialiasing** follow batched meshes as they do separate ones.
- **`LODs`** shows each object at the level that suits its height on screen, so it follows zoom as well as distance. It waits a little past each limit (`hysteresis`), so objects don't flicker between two. `quality` scales every limit at once, for slow devices. A last level above 0 hides the object when it is smaller.
- **`addAutoLOD()`** makes the simpler levels (40%, 15% and 5% of the triangles, or your `ratios`) and shows each only where it strays by less than about a pixel in 1,000 (`error`). Meshes that share geometry share the levels. The mesh moves to a child of its node. Use it on still meshes: skinned and morphed ones may bend less smoothly.
- **`simplifyGeometry(geometry, ratio, maxError)`** is what makes them, for your own use. It returns the simpler geometry and how far it strays, and keeps outlines, texture seams, vertex colors, skins and morph targets. A texture that slides counts as straying too. 200,000 triangles take a bit under a second, so do that while loading, or in a worker.


## Materials

Each factory returns material data for `registerMaterial`. Only the shading models you call are bundled.

```ts
import { customMaterial, lambertMaterial, matcapMaterial, phongMaterial, physicalMaterial, toonMaterial } from 'ather3d/core';
import { customParams, f32, swizzle1, uv, vec3FromScalars, vec4FromVec3 } from 'ather3d/shading';

registerMaterial(scene, 'Matte', lambertMaterial({ baseColor: [0.8, 0.3, 0.2, 1] }));
registerMaterial(scene, 'Glossy', phongMaterial({ baseColor: [0.1, 0.6, 0.4, 1], shininess: 96 }));
registerMaterial(scene, 'Cel', toonMaterial({ baseColor: [1, 0.5, 0.4, 1], toonSteps: 4, rimStrength: 0.5 }));
registerMaterial(scene, 'Clay', matcapMaterial({ matcapTexture: clayMatcap })); // no lights: color by view-space normal
registerMaterial(scene, 'Face', skinMaterial({ baseColorTexture: face, roughness: 0.5 })); // light spreads under the surface and reddens where it fades
registerMaterial(scene, 'Glass', physicalMaterial({ roughness: 0.05, transmission: 0.9, clearcoat: 1 }));

// A custom shader graph compiles to both WGSL and GLSL. customParams() reads the material's 4 values.
const wave = vec4FromVec3(vec3FromScalars(swizzle1(uv(), 'x'), swizzle1(customParams(), 'x'), f32(0.5)), f32(1));
registerMaterial(scene, 'Wave', customMaterial({ kind: 'graph', key: 'wave', color: wave }, { customParams: [0.8, 0, 0, 0] }));
```

`unlitMaterial` and `pbrMaterial` work the same way. With `doubleSided: true` both faces are drawn, and back faces flip their normal (with their normal, bump and clearcoat-normal maps), as glTF requires. Mirrored meshes (an odd number of negative scales in the world matrix) keep their front faces and shadows. Instead of `toonSteps`, `toonMaterial` takes a `gradientTexture`: its red channel along `u = N·L × 0.5 + 0.5` sets the light band, so use `nearest` filtering for hard steps. `matcapMaterial` reads `matcapTexture` (sRGB) by the view-space normal; normal, bump, displacement and alpha maps apply, and without a texture it shows a gray ramp.

**Vertex colors:** a geometry's `colors` (linear RGBA, 4 floats a vertex) multiply the base color in every model when the material has `vertexColors: true`. A mesh without colors draws as if they were white, so one material can serve meshes with and without them. Morph targets can carry `colors` offsets, which blend in with the weights (worked out on the CPU, only in frames whose weights changed). The glTF loader reads `COLOR_0` (RGB or RGBA, float or normalized integers) and morph targets' `COLOR_0`, and sets `vertexColors` on the materials those primitives use. Shadows and raw custom shaders ignore vertex colors.

Texture maps:
- **Normal and bump maps:** `normalTexture` (`normalScale`, `normalSignY: -1` for DirectX-style maps) and `bumpTexture` (`bumpScale`, world-space height-field gradient; composes with `normalTexture` when both are set) work in every lit model. Tangents are computed in the shader from screen-space derivatives, so meshes need no tangent attribute, and skinned or morphed meshes work too. `normalMapType: 'object'` reads the map as object-space normals, turned into world space by the mesh's and each instance's transform; `normalScale` and `normalSignY` don't apply to it.
- **Vertex displacement maps** (`displacementTexture`, `displacementScale`, `displacementBias`) offset vertices along their normal in the vertex shader (`pos + N * (R * scale + bias)`) on every non-custom model.
- **Alpha maps** (`alphaTexture`) multiply `baseColor` alpha by the texture's green channel before `alphaCutoff` masking or alpha blending.
- **Occlusion and light maps:** `occlusionTexture` (`occlusionStrength`, red channel) darkens indirect lighting, while `lightMapTexture` (`lightMapIntensity`) adds baked diffuse irradiance (commonly paired with `textureTransforms: { lightMap: { texCoord: 1 } }`).
- **Drawing on top:** `depthTest: false` draws a mesh over everything, hidden by nothing, for gizmos, labels and helpers. Such meshes draw after all others, farthest first. `depthWrite` sets whether a mesh hides what draws after it: by default opaque and masked meshes do and blended ones don't.
- **Emissive maps** (`emissiveTexture`) are multiplied by `emissiveFactor` (white unless you set it, so a map glows by itself; without a map, black), including on unlit materials. Imported glTF and Three.js materials keep those formats' default, black.
- **Metallic-roughness & Phong specular maps:** `pbrMaterial` and `physicalMaterial` accept the combined glTF `metallicRoughnessTexture` (G = roughness, B = metallic) as well as separate `roughnessTexture` (G) and `metalnessTexture` (B). `phongMaterial` accepts `specularTexture` (R channel scaling its Blinn-Phong highlight and specular environment reflection; on `unlitMaterial` and `lambertMaterial` it weights `envMapCombine`).
- **Environment maps & image-based lighting (IBL):** set `scene.environment` (`scene.environmentIntensity`, `scene.environmentRotation`) on `SceneGraph` or `envMapTexture` (`envMapIntensity`, `envMapRotation`) per material using an equirectangular 2D texture (8-bit sRGB or 16-bit float `rgba16float` HDR with automatic linear mipmaps) or a prefiltered cube from `prefilterEnvironment()` (see below). Lit models evaluate split-sum analytical `envBRDF` + roughness-driven mip reflections, diffuse sky irradiance, clearcoat reflections and transmissive environment refraction (with chromatic dispersion).
- **Environment blending:** on `unlitMaterial`, `lambertMaterial` and `phongMaterial`, `envMapCombine` blends the environment into the shaded color instead of lighting with it: `'multiply'` tints it, `'mix'` fades to it and `'add'` adds it, weighted by `envMapReflectivity` times the specular map's red channel. `envMapMode: 'refraction'` looks the environment up along the view ray refracted through the surface (ratio `envMapRefractionRatio`, default `0.98`). The map is sampled sharp, and `envMapIntensity` doesn't apply.
- **More textures than the GPU samples at once:** the renderer counts a material's textures, plus its own (shadow map, light table, probes, cookies), against the device's units: 16 on WebGL 2 and most WebGPU devices, and on WebGPU as many as the adapter allows. Past that, it merges one-channel maps that read different channels (occlusion, roughness, metalness, clearcoat, sheen roughness and so on, with the same UVs and filtering) into one texture, the first time with code loaded on demand (1.5 KB). What still doesn't fit is left out, least important first, with one warning, so a material never fails to compile.
- **Anisotropic filtering:** `anisotropy` on a texture (up to `renderer.backend.maxAnisotropy`: 16 on WebGPU, and on WebGL 2 with `EXT_texture_filter_anisotropic`) keeps it sharp at glancing angles. It needs linear filtering and mipmaps.
- **Physical extension maps & UV transforms:** `physicalMaterial` also accepts `clearcoatTexture`, `clearcoatRoughnessTexture`, `clearcoatNormalTexture` (`clearcoatNormalScale`), `sheenColorTexture`, `sheenRoughnessTexture`, `transmissionTexture`, `specularTexture` (`specularFactor`), `specularColorTexture`, `iridescenceTexture`, `iridescenceThicknessTexture` (`iridescenceThicknessRange`), `thicknessTexture` (`thickness`, `attenuationDistance`, `attenuationColor`), `anisotropyTexture` (`anisotropy`, `anisotropyRotation`), and `dispersion`. Any material can transform a slot's UVs or pick another of 12 UV sets for it via `textureTransforms: { baseColor: { offset, rotation, scale, texCoord: 1 } }`: sets 1 to 3 are `geometry.uvs1` to `uvs3`, and sets 4 to 11 share `geometry.moreUVs`, 16 numbers per vertex (u and v of set 4, then of set 5, and so on). A material that reads one of sets 12 to 16 takes sets 1 to 16 from `geometry.allUVs`, 32 numbers per vertex. Wide lines read the first four. A mesh without the set a material reads gets zero UVs for it.

All of these maps work with no setup call. The shader code for bump, displacement, light and environment maps (including `scene.environment` and `envMapCombine`) and object-space normal maps (and for light and reflection probes) is in its own chunk of about 4.9 KB gzipped, which the renderer loads on demand. Your bundler splits it out of your app because the renderer reaches it through a dynamic `import()`, the same way the glTF loader reaches its meshopt and KTX2 decoders. The renderer starts the load the first time a material (or `scene.environment`) uses one of these maps or a scene has a light probe, draws without them until the code arrives, and draws them from the next frame on. An app that never uses these maps never loads the chunk, and the other maps are part of the core. `importThreeMaterial()` and `importThreeScene()` install the code at once, so imported scenes show their maps from the first frame.

To show these maps on the very first frame, as in a one-off render or a screenshot, await `useExtraMaps()` from `ather3d/shading` before rendering. It starts the same load and resolves when the code is in. If you render only on demand rather than in a loop, await it before your first render too.

```ts
import { useExtraMaps } from 'ather3d/shading';

scene.environment = sky; // equirectangular, e.g. an rgba16float HDR texture with generateMipmaps
await useExtraMaps(); // optional: only so that the first frame already shows the environment
```

Code splitting is on by default in Vite, Rollup, webpack and Parcel. With esbuild, pass `--splitting --format=esm`. Without splitting, the bundler inlines the chunk into your bundle: everything still works, but the app carries those 4.9 KB whether it uses the maps or not.

For sharper reflections and correct diffuse light, prefilter the environment into a cube. `prefilterEnvironment()` takes a 2:1 equirectangular texture or a cube texture (`cube: true`, six faces +X, −X, +Y, −Y, +Z, −Z) and returns an `rgba16float` cube: its mips hold GGX reflections from mirror to fully rough, then the diffuse irradiance from 9 spherical-harmonic terms. The GGX blur runs on the GPU (64 importance samples per texel) and falls back to the same math on the CPU when the device can't render to float textures, on the headless backend, or with `cpu: true`. `decodeRGBE()` reads Radiance `.hdr` files: flat, old-style and new-style run-length-encoded scanlines, in any of the eight orientations, and XYZE files (turned into linear sRGB). `decodeEXR()` reads OpenEXR files (see below). All of them are built in with no dependency, and each one tree-shakes out of apps that don't call it: `prefilterEnvironment()` costs about 4.3 KB gzipped, `decodeRGBE()` 1.0 KB and `decodeEXR()` 10.6 KB.

```ts
import { decodeRGBE, prefilterEnvironment } from 'ather3d/renderer';

const hdr = decodeRGBE(new Uint8Array(await (await fetch('/sky.hdr')).arrayBuffer()));
scene.environment = prefilterEnvironment(scene, renderer, 'sky', hdr); // face size from the source's detail (64–256, or 64–128 on the CPU), or { size }
```

After a device loss, a GPU-made cube is filtered again by itself, before the next frame draws: it keeps its source cube on the CPU in half floats for that, about as much memory as the result takes on the GPU (1 MB for a 128 cube, 4.2 MB for a 256 one). A CPU-made cube is restored like any texture. Besides environment maps and backgrounds, [built-in materials](#cube-textures) and [custom ones](#shader-graphs) can sample cube textures.

`decodeEXR()` reads OpenEXR images. It is synchronous and has its own zlib inflater, so it needs neither a dependency nor `DecompressionStream`:

- **Compressions:** OpenEXR's ten established ones: none, RLE, ZIPS, ZIP, PIZ, PXR24, B44, B44A, DWAA and DWAB. DWA files of version 1 work too, and so do DWA channels stored with zlib and several RLE channels in one file.
- **The newest compressions,** each behind one call so that apps that don't read them don't carry them:
  - `useEXRZstd()` adds ZSTD, with its own Zstandard decoder (3.2 KB gzipped).
  - `useEXRHTJ2K()` adds HTJ2K256, HTJ2K32 and LJ2K, with its own High-Throughput JPEG 2000 decoder (9.0 KB gzipped). It reads LJ2K files from every OpenEXR version that wrote them, 3.5.1's too.
  - Before the call, such a file throws an error that names the call to make.
  - Lossless files decode exactly. Lossy LJ2K decodes to the very image a strict-math build of OpenEXR gives (the default on x86, and `-ffp-contract=off` elsewhere). An OpenEXR build that fuses multiply-adds, as clang does by default on Apple silicon, differs from that by one half-float step on about 0.2% of lossy samples.
- **Layouts:** scanline and tiled images, multi-part files (`{ part }`, by index or name), layers (`{ layer: 'left' }` for `left.R`, `left.G`, …), and half, float and uint channels.
- **Deep images:** each pixel's samples are sorted by depth and composited front to back.
- **Luminance-chroma images:** `Y`, `RY` and `BY`, usually at half resolution, are turned into RGB with the file's chromaticities, and their chroma is upsampled bilinearly. A lone `Y` becomes gray.
- **What it returns:** an `rgba16float` texture of the display window, row 0 at the top. Past the data window it is transparent black.
  - A tiled image's levels become the GPU's mip chain, as `mipmaps`. Mip levels rounded down are used as they are. Ripmap levels shrunk equally both ways serve each mip, and an axis past its last level keeps its last one. Mip levels rounded up are resampled to the GPU's sizes, which halve rounding down.
  - `{ level }` reads any one level as the file stores it: `level: 2` for mip level 2, or `level: [2, 0]` for the ripmap level shrunk twice across and not at all down.
  - A cube environment (`envmap` cube) becomes a cube texture, its faces turned to the GPU's layout so that it lights a scene exactly as its lat-long version does.
- **Errors:** a damaged or cut-short file throws a clear error, and so does one too large to decode: more than 2^27 pixels, or a deep image with more than 2^27 samples. That cap is checked before anything is inflated, because a few hundred KB of compressed deep data can expand to gigabytes.

```ts
import { decodeEXR, prefilterEnvironment } from 'ather3d/renderer';

const exr = decodeEXR(new Uint8Array(await (await fetch('/studio.exr')).arrayBuffer()));
scene.environment = prefilterEnvironment(scene, renderer, 'studio', exr);
```

`scene.background` sets what is drawn behind the scene: a linear RGB color, or a texture. A 2D texture is an equirectangular sky around the camera by default, or an image stretched over the view with `scene.backgroundMapping = 'screen'`; a cube texture is a sky. `backgroundIntensity`, `backgroundBlurriness` and `backgroundRotation` dim, blur and turn it. Blurriness (`0..1`) averages the sky over a cone up to 45° wide, so it works on any texture; a texture with mipmaps, such as one from `prefilterEnvironment()`, blurs more smoothly. A screen image takes `scene.backgroundTransform` (`offset`, `scale`, `rotation` or `matrix`, as on material textures; its UVs run from the top left). HDR and linear textures are tone mapped like the scene; sRGB ones and colors are shown as they are. Textures need one call to `useBackgroundTextures()` from `ather3d/renderer`; colors don't. Sky and cube backgrounds are sampled like environment maps, so they use the on-demand map code above: until it loads, the first frames show the clear color, unless you await `useExtraMaps()` first. Screen images don't wait for it. `importThreeScene()` reads all of these.

```ts
import { useBackgroundTextures } from 'ather3d/renderer';

useBackgroundTextures(); // once; apps that never call it leave the background pass (about 1.3 KB gzipped) out of their bundle
scene.background = prefilterEnvironment(scene, renderer, 'sky', hdr); // or [0.02, 0.02, 0.05]
scene.backgroundBlurriness = 0.3;
```

```ts
registerMaterial(scene, 'Brick', pbrMaterial({
	baseColorTexture: brickColor,
	normalTexture: brickNormal,
	normalScale: 1,
	occlusionTexture: brickAO,
	emissiveTexture: brickGlow,
}));
```

The material holds references to its textures, so you can release your own handles after `registerMaterial`. A custom shader can also be raw source, `{ kind: 'raw', key, wgsl, glslVertex, glslFragment }`. Raw shaders must declare the engine's uniform layout: the frame block is described by `FRAME_LAYOUT` in `ather3d/shading`, and it changes when the lighting model changes. New fields are appended at its end (most recently `cameraRight`, `cameraUp` and `probe`), so a shader that declares an older, shorter frame block still works.

### Refraction

`physicalMaterial({ transmission })` shows the scene behind it once `useRefraction()` has loaded:

```ts
import { useRefraction } from 'ather3d/renderer';

await useRefraction();
registerMaterial(scene, 'Glass', physicalMaterial({ transmission: 1, roughness: 0.05, ior: 1.5, thickness: 0.5 }));
```

- `ior` and `thickness` bend it, `roughness` blurs it, `dispersion` splits its colors, and `attenuationColor` and `attenuationDistance` tint it with depth.
- `loadGLB()`, `loadGLTF()` and `importThreeScene()` turn it on for models that need it. `useRefraction(false)` keeps it off. Without it, transmissive materials blend over the background, straight.
- While such a mesh is in view, the scene is drawn once more without it, and that picture is blurred into mip levels. Frames without one cost nothing extra.
- Glass shows through glass: where transmissive meshes overlap on screen, each one shows those behind it, up to four deep. `useRefraction(true, layers)` sets another depth. Each layer draws the scene once more, and only in frames where that many overlap; `useRefraction(true, 1)` never does.
- It works with post-processing, render targets and WebXR. Only what is on screen can be seen through glass.

### Cube textures

After `useCubeMaps()`, the built-in materials take a cube texture (`cube: true`) in every map but the toon gradient (which is a ramp, not a surface), looked up by the direction from the mesh's center, so it wraps any shape without UVs or seams:

```ts
import { useCubeMaps } from 'ather3d/shading';

useCubeMaps();
registerMaterial(scene, 'Planet', createStandardPBRMaterial({ baseColorTexture: planetCube }));
```

Normal, clearcoat normal and anisotropy cubes hold tangent-space directions, as 2D maps do, with tangents that follow each cube face. A matcap cube is looked up by the camera-space normal. Instances each look up from their own center, and cut-out shadows follow a cube's alpha too.

### Live textures

`createLiveTexture()` shows a playing `<video>` (a file, a camera or a stream), or a canvas, without reading pixels back:

```ts
import { createLiveTexture } from 'ather3d/renderer';

const screen = createLiveTexture(scene, renderer, video);
registerMaterial(scene, 'Screen', unlitMaterial({ baseColorTexture: screen.texture }));
```

A video updates by itself at each new frame. For a canvas or an image, call `screen.update()` after drawing; `await screen.ready` first if the very first frame matters, because the code that copies frames loads on demand. `dispose()` stops it. Live textures have no mipmaps, and a cross-origin video needs `crossOrigin = 'anonymous'` and CORS headers.

### Animated AVIF

`createAnimatedAVIF()` plays an animated AVIF file as a texture, with its transparency (0.9 KB gzipped, only in apps that use it):

```ts
import { createAnimatedAVIF } from 'ather3d/renderer';

using animation = await createAnimatedAVIF(scene, renderer, new Uint8Array(await (await fetch('/fire.avif')).arrayBuffer()));
registerMaterial(scene, 'Fire', unlitMaterial({ baseColorTexture: animation.texture }));
// Each frame, with the time in seconds:
void animation.update(time);
```

- `animation.frames` and `animation.duration` describe it. Each frame lasts as long as the file says, and it repeats as often as the file says; `loop` overrides that.
- `update()` decodes only when the frame changes, and can jump to any time. Frames appear when they are decoded: `await` it to be sure of the one you asked for.
- The browser's `ImageDecoder` decodes where there is one. Elsewhere (Node, or a file the browser refuses) ather3d's own decoder does, on the calling thread, at roughly 4 to 10 million pixels per second. `native: false` always uses it.
- These textures have no mipmaps.

## Lights and shadows

```ts
scene.add(new SceneNode({ name: 'Lamp', position: [2, 3, 0], attachment: { kind: 'point-light', color: [1, 0.8, 0.6], intensity: 40, range: 15, castShadow: true } }));
scene.add(new SceneNode({
	name: 'Spot',
	position: [0, 8, 4],
	attachment: { kind: 'spot-light', color: [1, 1, 1], intensity: 80, castShadow: true, target: [0, 0, 0], angle: 0.5, penumbra: 0.3 },
}));
scene.add(new SceneNode({ name: 'Sky', attachment: { kind: 'hemisphere-light', skyColor: [0.6, 0.7, 1], groundColor: [0.3, 0.25, 0.2], intensity: 0.4 } }));

const renderer = new Renderer({ backend, shadowType: 'pcf-soft' }); // 'basic' | 'pcf' (default) | 'pcf-soft' | 'vsm'
```

For wide, smooth shadow edges, use variance shadow maps:

```ts
import { Renderer, useVSMShadows } from 'ather3d/renderer';

useVSMShadows(); // once; apps that never call it leave VSM out of their bundle
const renderer = new Renderer({ backend, shadowType: 'vsm' });
scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { radius: 12 } } }));
```

- **Directional** and **spot** lights shine from the node's world position toward `target` (default: the origin). Set `direction` instead, such as `[0, 0, -1]`, to aim the light with the node's rotation (glTF lights do this). A directional light's shadow box is then centered on its node.
- **Point** and **spot** light falls off as `1 / distance^decay` (default `decay: 2`). It fades to zero at `range` when one is set.
- **Rect area lights** are glowing rectangles, such as windows, softboxes and screens: soft light shaped by the rectangle, and highlights that take its shape. One is `width` × `height`, centered on its node along the node's X and Y axes, and shines from its -Z side, so the node's rotation aims it (or `target` does, as for a spot light). `intensity` is its luminance, as Three.js's `RectAreaLight` takes it. Diffuse light is the rectangle's exact form factor; PBR, physical and Phong materials also get its GGX highlight, through a fitted table of linearly transformed cosines (Heitz et al., 2016). Lambert and Toon materials take its diffuse light. Call `await useRectAreaLights()` (`ather3d/shading`) once: their code (3.1 KB gzipped) and table (6.9 KB) load on demand, and the light draws once they have. As with directional, point and spot lights, a scene can have any number of them. A `range` (which Three.js's lacks) fades the light out to nothing at that distance from the rectangle, and lets clustered lighting shade only the pixels it reaches.
- **Clustered lighting:** call `useClusteredLighting()` (`ather3d/shading`) once, and each frame the view is cut into cells, 16 tiles across, 9 down and 24 depth slices. Each pixel is then shaded only with the lights that can reach its cell, so a point, spot or rect area light with a `range` costs only the pixels it can reach. A frame of 1024 small point lights draws about 13× faster in the GPU check, on WebGPU and WebGL 2, and the picture is exactly the same.
  - On WebGPU a compute pass makes the cells' lists, with code loaded on demand (2.1 KB); on WebGL 2, and until that code has loaded, the CPU makes the same lists. They go in the light table, so clustering takes no extra texture unit. Perspective and orthographic cameras both work.
  - The compute pass saves the page 0.1 to 0.6 ms a frame (1024 to 4096 lights, on the machine measured) and gives the GPU 0.1 to 0.4 ms more to do. If your app is held back by the GPU rather than by JavaScript, `useClusteredLighting({ compute: false })` keeps the lists on the CPU.
  - No light is ever dropped: a cell whose list doesn't fit shades every light instead.
  - Lights without a `range` (directional lights, and point, spot and rect area lights with `range` 0) reach every cell, unless you call `useLightCutoff()` (`ather3d/shading`, 0.3 KB): each point, spot and rect area light without a range then gets the distance at which it lights a white surface less than 0.002 (or the value you pass), and fades out to none there. It is opt-in because it dims those lights' far reaches slightly and shiny surfaces no longer mirror a rect area light from beyond it.
  - Frames with fewer than `minLights` lights (default 8) loop over all of them, as without clustering. `grid: [x, y, z]` sets the cells.
  - It works with shadows, cookies, every lit shading model, reflection probe captures and render targets. Until you call it, every pixel loops over every light, and its code (2.4 KB) is left out of your bundle.
- **Deferred lighting:** call `useDeferredLighting()` (`ather3d/renderer`) once, and opaque and alpha-tested lit meshes are drawn into a G-buffer first. Each pixel is then lit once, however many surfaces were drawn over one another there. It works on WebGPU and on every WebGL 2 device (it needs no float render targets), with every light, shadow type, cookie, environment, fog and tone-mapping option, and with clustered lighting, render targets, WebXR views and reflection-probe captures.
  - The default PBR shading is lit in one fullscreen draw. Lambert, Phong, toon and physical materials, lit lines, points and sprites, and materials with `fog: false` or `toneMapped: false` are lit by their own shader, only where they show.
  - It helps with many lights and many overlapping surfaces, on GPUs that would otherwise shade the hidden ones. In the GPU check (256 lights over 12 alpha-tested layers, WebGL 2 on an Apple GPU), a frame drops from about 12.8 to 1.5 ms with PBR materials and from 17.7 to 1.7 ms with physical ones. Where the GPU already skips hidden surfaces, as in the same check on WebGPU, it is slightly slower (up to 0.2 ms), so measure your scene both ways: `useDeferredLighting(false)` turns it off again.
  - Blended materials are drawn forward after it, because every layer of them shows and so has to be lit; clustered lighting is what makes those cheaper. Models without lights (unlit, matcap, custom shaders) have nothing to defer. Materials with `clipCaps` or with depth tests or writes off are drawn forward too.
  - On WebGL 2's antialiased canvas, pixels at edges are lit as in forward shading, so edges look the same. That takes a second draw of each mesh, because only drawing the triangles tells how much of a pixel each one covers (3.5 ms instead of 1.5 in the check above; 13.2 without deferred lighting). A canvas made with `antialias: false`, or a `PostProcessor` with `fxaaPass()`, avoids it.
  - The G-buffer takes 20 bytes a pixel. Its values are rounded, so a few pixels differ very slightly from forward shading. An antialiased WebGL 2 canvas adds 4 bytes a pixel.
  - On WebGL 2, finding the hidden pixels of a mesh drawn a second time takes one texture unit. A material whose maps need every unit keeps them all, and its second draw is then shaded as in forward shading.
- **Light cookies:** give a light a `map` (a texture) and it projects that picture: the light's color is multiplied by it, with or without `castShadow`. Call `useLightCookies()` (`ather3d/shading`) once; until then lights draw without their maps, with one console warning.
  - **Spot lights** project it like a slide projector: it fills the square around the cone and shows upright as seen from the light (its up is +Y, or for a light aimed straight up or down, ±Z, as in Three.js).
  - **Directional lights** repeat it over the whole scene, across the light's direction, as the shadows of leaves or clouds. `mapExtent` is half of one copy's size in world units (default: the shadow box's `extent`, or 12), and one copy is centered on the light's axis.
  - **Point lights** cast it all around, like a pierced lampshade: the picture is laid out as an equirectangular environment map is, twice as wide as high, and turns with the node.
  - Any 2D texture works, at its full size: compressed ones, playing videos and render targets too, and the light follows when their picture changes. The GPU copies every cookie into a layer of one texture array with mipmaps, so any number of them take one texture unit. The layers are as big as the biggest cookie; when they would take over 256 MB together, they are halved until they fit.
- **Rect area light shadows** (`castShadow: true`, once the app calls `useRectAreaLightShadows()` from `ather3d/shading`, whose 2.8 KB load on demand) are soft the way an area light's are: sharp where an object meets what it stands on, wider and blurrier farther away, and stretched to the rectangle's shape. They cover everything in front of the light, out to its own plane, from 2 of the frame's shadow-map tiles: one holds the 90° view straight ahead from its center, the other the front halves of the 4 side views, in strips. A third tile, which a `maxShadowTiles` budget doesn't count, holds the same 5 views of the casters' back faces, so the filter knows where each blocker begins and ends. That is up to 10 shadow passes, but a view with no caster in it takes none: casters that are all in front of the light take 2. It finds the depths at which something can hide part of the rectangle, then follows rays from the pixel to 25 points of the rectangle through them, in up to 4 steps each, with each ray weighted by the light it brings. A step inside a blocker stops it. A ray that stays behind a blocker all the way is followed on toward the light, to see whether it passes beside the blocker there. The filter compares against the receiving surface's own plane, so slopes don't shadow themselves. In the GPU check, the shadow of a post on the floor stays within 0.1 of the exact share of light that gets past it, from the umbra at its foot to the penumbra's edge, and a shelf's shadow 63–73° off a window light's axis within 0.06. A thick post standing right beside what it shadows, 56–69° off the axis, is within 0.15 at its foot. Behind a wall that ends just under the light it is within 0.1. The map sees only from the light's center, so what hides behind a blocker from there is a guess: in simulated scenes the worst single point is 0.16 off, and the average 0.02. Pixels that nothing shadows cost less, as they stop after the search, and pixels behind the light cost no filtering at all. In a test made to be slow, a 1536 × 1536 view of 100 posts under one light, the shadows take about 4.2 ms a frame on WebGPU and 5.2 ms on WebGL 2, on an Apple GPU. With `shadowType: 'vsm'` they take the moments of the same 5 views, without the soft-shadow filter. `shadow` takes the usual `bias`, `normalBias`, `intensity`, `near` and `far` (default 60, or as far as the light's `range` reaches).

  ```ts
  import { useRectAreaLights, useRectAreaLightShadows } from 'ather3d/shading';

  // The second only for castShadow. They load at the same time.
  await Promise.all([useRectAreaLights(), useRectAreaLightShadows()]);
  scene.add(new SceneNode({ name: 'Window', position: [0, 3, -4], attachment: { kind: 'rect-area-light', color: [1, 0.95, 0.9], intensity: 6, width: 3, height: 2, target: [0, 1, 0], castShadow: true } }));
  ```
- **Light probes** light the diffuse part of lit materials from all around: like ambient light whose color depends on which way the surface faces. `sh` holds 9 spherical-harmonic coefficients of RGB radiance (27 numbers). `lightProbeFromEnvironment()` (`ather3d/renderer`) makes them from a 2:1 equirectangular or cube texture on the CPU. A probe ignores its node's rotation, and ambient occlusion dims it as it dims ambient light. Without a `radius`, a probe lights the whole scene. With one, it is a **local probe** at its node's position. Local probes are blended per pixel: a probe has full weight within half its radius of the surface point and fades to none at its radius; where probes overlap, their weights are normalized, and local probes take the place of the scene-wide ones as far as they reach. So one long mesh, or the instances of one instanced mesh, can pass from one probe's light to another's. Every local probe that reaches a mesh's world bounds is blended into it, with no limit on their number. So a room can have its own light, blending into the outdoor sky at the door. The probes' sum is clamped at zero, so the ringing that 9 terms give a strongly one-sided probe never subtracts light. A scene-wide probe costs 9 uniforms and no texture. Local probes share one small float texture, uploaded each frame: 8 texels a probe, plus one for each probe a mesh lists. Each pixel's cost grows with the number of probes that reach its mesh. Either kind is a cheap stand-in for `scene.environment` when you need only diffuse light. Its shader code is in the same on-demand chunk as the environment-map code, and the renderer loads it the first time a scene has a probe.
- **Reflection probes** give shiny surfaces local reflections. A `reflection-probe` attachment marks a box of `size` centered on its node; `bakeReflectionProbes(scene, renderer)` (`ather3d/renderer`) draws the scene six times from each probe's position into an HDR cube and prefilters it on the GPU for roughness, as `prefilterEnvironment()` does. Inside the box, every environment lookup (metallic-roughness and physical reflections, Phong's specular, environment blending) takes the probe's capture in place of `scene.environment`; past the box, the probe fades out over `blend` (default `1`), and where probes overlap their weights are normalized per pixel. Every probe that reaches a mesh is blended into it, with no limit on their number. Reflections are **box-projected**: a surface reflects the capture as if the scene sat on the box's walls, so a room's floor reflects its walls where they stand, rather than as if they were infinitely far away. Where a capture saw nothing (an open sky), surfaces reflect `scene.environment` instead, so a room with a window reflects the sky through it. A color `scene.background` is captured as it is; a background texture isn't, so set the sky as `scene.environment` too. Without a `scene.environment`, lit materials reflect black outside their probes, and the renderer's fallback ambient light stays on. The box turns and scales with its node (the capture itself stays aligned with the world).
  - **Keeping captures current.** `updateReflectionProbes(scene, probes?)` captures the baked probes again, at once, when the scene around them has changed or a probe has moved. A probe with `live: true` is captured again after every frame that draws it, so its reflections follow moving objects one frame behind, at the cost of six more scene renders a frame (use few, at a small `size`). After a device loss, the next frame captures every probe again by itself. A probe added after the bake is captured after the first frame that draws it, and a removed one gives up its place in the atlas to the next new probe. Only when no place is free does the atlas grow, and then every probe is captured again.
  - **Interreflections.** Each capture sees the other probes' last captures, and its own, so mirrors reflect each other: `bounces: 2` (or a later update) shows a mirror reflecting another mirror's room, and each further bounce goes one reflection deeper. Live probes gain a bounce every frame.
  - **Memory.** A capture's six faces and its roughness levels pack into 3·size+6 by 3·size+8 texels: about 1.2 MB at the default `size` of 128 (which sets the sharpness), 0.3 MB at 64 and 4.8 MB at 256 (about what a cube with a full mip chain takes), and half that with `format: 'rgba8unorm'`, which keeps light up to 4 (brighter highlights clip) with gamma-encoded dark tones. Capturing also needs the capture cube, its mip chain and a depth buffer for the duration (about 1.9 MB at 128), kept between frames only while the scene has live probes.
  - **How many.** Captures pack side by side into the layers of one texture array, as many to a layer as fit the GPU's texture size (420 at size 128 on a GPU with 8192-texel textures, 1,640 at 64), times its layer limit (at least 256), so in practice there is no limit; a bake that wouldn't fit says how many would.
  - **Without float render targets** (WebGL 2 without `EXT_color_buffer_float`), probes are captured in `rgba8unorm`, which is otherwise opt-in.
  - The blending shader code is in the on-demand chunk, and `bakeReflectionProbes()` and `updateReflectionProbes()` (about 3.9 KB gzipped, or 2.2 KB next to `prefilterEnvironment()`) ship only with apps that call them.
- **Ambient**, **hemisphere**, **light probe** and **environment** (`scene.environment`) lighting add up. The renderer's fallback `ambientIntensity` is used only when the scene has none of them.
- **Shadows:** directional, spot and point lights can all set `castShadow: true`. A directional or spot light takes one shadow-map tile, a point light six (one per cube face, as in Three.js) and a rect area light three (two with `shadowType: 'vsm'`). There is no cap on tiles: every light gets its own. Each view is one shadow pass. Call `useShadowCulling()` (`ather3d/shading`, 0.2 KB) once, and each pass draws only the casters in its own view, and passes without any are left out; `useCascadedShadows()` and `useRectAreaLightShadows()` turn that on too. `new Renderer({ maxShadowTiles })` sets an optional budget, past which casters render unshadowed. With one tile it gets the full `shadowMapSize`; with more, each takes half that (at least 256), all in one atlas. A light can set its own size with `shadow.mapSize` (Three.js's `shadow.mapSize`), such as 2048 for a hero light and 256 for a small lamp, once the app calls `useShadowMapSizes()` from `ather3d/renderer` (about 0.26 KB gzipped; without it `mapSize` is ignored, with a warning). Then sizes are rounded to the smallest one times a power of two and packed without gaps (largest first, along a Z-order curve), the atlas grows to fit them, and when it would pass the GPU's biggest texture the largest tiles are halved (without `useShadowMapSizes()`, all of them). Normal bias stays one texel of each light's own tile. Tune each light with `shadow: { bias, normalBias, intensity, extent, near, far, radius, mapSize }`, and a directional light over a large scene with `cascades` and `distance`.
- **Cascaded shadows:** one shadow map over a large scene is blurry up close. Call `useCascadedShadows()` (`ather3d/renderer`) once and give a directional light `shadow: { cascades: 4 }` (2 to 4 suit most scenes), and it gets that many maps that follow the camera, sharp near it and wider farther off.
  - Shadows reach `shadow.distance` units from the camera (default `100`; the camera's `far` when it is orthographic) and fade out there. A shorter distance makes them sharper.
  - The maps blend into one another, so no line shows where one ends, and they move in whole texels, so shadow edges don't crawl as the camera moves or turns.
  - Each map is one shadow-map tile and one shadow pass, which skips casters out of its reach. Instanced meshes are always drawn.
  - Casters outside the view still count, up to `shadow.far` units toward the light (default: `distance`, at least `60`). `extent` and `near` are not used, and `bias` is relative to each map's width.
  - They work with every `shadowType`, lit material, clustered and deferred lighting, render targets and WebXR, where both eyes share one set of maps. When a `maxShadowTiles` budget has no room for all of a light's cascades, it gets as many as fit, still reaching as far.
  - It adds about 0.2 KB gzipped up front and loads 1.3 KB on demand; `await` the call to have the maps from the first frame. Without the call, the light uses one map, with a warning.
- **VSM shadows** (`shadowType: 'vsm'`): each tile stores depth and its variance at 32 bits each, blurred in two passes, and the shadow comes from Chebyshev's inequality. The edge width is set by `shadow.radius`, in shadow-map texels (default `8`; `0` is hard), and costs the same at any width. `bias` is not used. Meshes that receive VSM shadows should cast them too, such as the floor: otherwise the blur fades into empty map and the edge stays hard. Overlapping shadows are kept dark by a fixed light bleeding reduction. VSM needs `useVSMShadows()`; without it the renderer warns once and uses `pcf-soft`. It works on every WebGL 2 device, with or without float render targets. It costs two extra atlases (up to 32 MB at the default `shadowMapSize`) and two fullscreen blur passes per frame. A deep map (a large `shadow.far`) looks the same as a shallow one. Apps that call `useVSMShadows()` carry about 1.7 KB more gzipped.
- **Shadow shapes:** shadows follow what the main pass draws. Alpha-tested casters (`alphaMode: 'mask'`) test `baseColor`, `baseColorTexture` alpha and `alphaTexture` against `alphaCutoff`, and displacement maps move the caster's vertices, in every shadow type. Those meshes get their own shadow pipeline; all others share one depth pipeline. Alpha-blended materials cast the mesh's full shape, and casters draw their back faces into the shadow map, or both faces when the material is `doubleSided`; so a single-sided plane facing the light casts no shadow, and a double-sided one does. Custom shaders cast their mesh's shape.
- **No light limit:** the frame's lights and shadow tiles go in a float texture (the light table) that grows with the scene, not in fixed-size uniform arrays, so neither the light count nor the shadow count is capped, on WebGPU or WebGL 2, and adding or removing lights recompiles no shader. Each lit pixel loops over the frame's lights. To cap that cost for scenes you don't control, `new Renderer({ maxLights })` sets an optional budget per renderer: past it the extra lights are skipped, shadow-casting ones kept first. Budgets are per renderer and change no shader, so renderers on one page can each set their own.

To light a scene's diffuse surfaces from an environment image with a light probe:

```ts
import { decodeRGBE, lightProbeFromEnvironment } from 'ather3d/renderer';

const hdr = decodeRGBE(new Uint8Array(await (await fetch('/sky.hdr')).arrayBuffer()));
scene.add(new SceneNode({ name: 'Probe', attachment: { kind: 'light-probe', sh: lightProbeFromEnvironment(hdr), intensity: 1 } }));
// A local probe: surfaces within 3 units of it take the room's light instead of the sky's, fading out by 6.
scene.add(new SceneNode({ name: 'Room', position: [0, 1.5, -8], attachment: { kind: 'light-probe', sh: lightProbeFromEnvironment(roomHdr), intensity: 1, radius: 6 } }));
```

To give a room's shiny floor and fittings local reflections with a reflection probe:

```ts
import { bakeReflectionProbes, updateReflectionProbes } from 'ather3d/renderer';

// The box the probe sees and applies to: the room, 10 × 3 × 8 units around the probe's position.
scene.add(new SceneNode({ name: 'Hall', position: [0, 1.5, 0], attachment: { kind: 'reflection-probe', size: [10, 3, 8], blend: 0.5 } }));
await bakeReflectionProbes(scene, renderer, { bounces: 2 }); // again when probes are added or removed

// After the room changes (or a probe moves): capture it again, at once.
updateReflectionProbes(scene);
// Or let a probe follow the scene by itself, one frame behind (six more scene renders a frame).
scene.add(new SceneNode({ name: 'Lift', position: [6, 1.5, 0], attachment: { kind: 'reflection-probe', size: [2, 3, 2], live: true } }));
```

## Animation

```ts
import { AnimationMixer } from 'ather3d/animation';

using character = await loadGLB(glb, scene, renderer);
const mixer = new AnimationMixer();
const walk = mixer.clipAction(character.animations[0]!).play();
walk.loop = 'repeat'; // 'repeat' | 'once' | 'pingpong'

let last = performance.now();
const frame = (now: number) => {
	mixer.update((now - last) / 1000); // seconds
	last = now;
	renderer.render(scene, camera, canvas.width / canvas.height);
	requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
```

- **Blending:** each action has a `weight` and `timeScale`. Actions animating the same property are averaged by weight. A total weight below 1 blends toward the pose the node had before the mixer touched it, and a property no action drives returns to that pose.

Transitions, layers and events:

```ts
import { makeClipAdditive } from 'ather3d/animation';

const run = mixer.clipAction(character.animations[1]!);
walk.crossFadeTo(run, 0.3, true); // fade walk out and run in over 0.3 s; true matches their paces

// An additive layer adds its change from a reference pose on top of whatever is playing.
const nod = mixer.clipAction(makeClipAdditive(character.animations[2]!)); // reference: the clip at 0 s
nod.fadeIn(0.2); // additive clips make additive actions

const wave = mixer.clipAction(character.animations[3]!);
wave.loop = 'once';
wave.play().startAt(mixer.time + 1); // begins 1 s from now
const off = mixer.on('finished', (e) => {
	if (e.action === wave) wave.crossFadeTo(walk, 0.3);
});
// off() unsubscribes; mixer.on('loop', ...) fires each time a 'repeat' or 'pingpong' action wraps.
```

- **Fades:** `fadeIn(s)` ramps an action's weight up to 1 and `fadeOut(s)` ramps it to 0 and then stops it. `crossFadeTo` and `crossFadeFrom` do both at once. Reversing a crossfade midway continues from the current weights and times, without jumping.
- **Additive layers:** `makeClipAdditive(clip, referenceTime, referenceClip)` subtracts the pose at `referenceTime` seconds (default 0) of `referenceClip` (default the clip itself). The layer's weight scales the change, so weight 2 doubles it. The result's `blendMode` is `'additive'`, so its actions are too; a clip's `blendMode` only sets its actions' starting `blendMode`.
- **Events and scheduling:** listeners run after the frame's pose is written, so they can start the next transition. `startAt(t)` uses the mixer's clock, `mixer.time`.
- **Clips that play once** hold their last pose when they finish (`clampWhenFinished` is `true`). Set it to `false` to stop the action and return to the rest pose.
- **Skinning and morphing run on the GPU.** Each frame, before the shadow and main passes, every skinned or morphed mesh that isn't hidden (off-screen ones included) is deformed once into its own vertex buffer: by a compute shader on WebGPU, and by transform feedback on WebGL 2. Every shading model, shadows and custom shaders draw that buffer unchanged. Morphed vertex colors are blended on the CPU into a buffer of their own, only in frames whose weights changed.
- **Any number of joints per vertex,** in fours. `geometry.joints` and `geometry.weights` hold 4, 8, 12 or more values per vertex; the glTF loader fills them from `JOINTS_0`/`WEIGHTS_0`, `JOINTS_1`/`WEIGHTS_1` and so on. Sets that carry no weight are dropped, so 4-joint rigs cost nothing extra. Each further four joints take 32 more bytes of GPU input per vertex.
- **Cost:** for a 50,000-vertex mesh with 60 joints, measured by `npm run check:gpu` on an Apple GPU:

  | Where the mesh is deformed | Main-thread time per frame | Time until the GPU is done |
  | --- | --- | --- |
  | GPU (default) | about 0.05 ms | about 0.2–0.4 ms |
  | CPU | about 1.4–1.9 ms | about 1.5–1.9 ms |

  Without a hardware GPU, the browser renders in software (SwiftShader in Chrome). The GPU path still runs and gives the same image, and it still keeps the work off the main thread, but the whole frame takes about as long either way, because software rendering dominates. `npm run check:gpu:software` measures this.
- **The CPU path is the fallback, so a scene renders the same everywhere.** It's used in these cases:
  - with the headless backend (Node, SSR, tests);
  - with `new Renderer({ backend, meshDeformation: 'cpu' })`, or after setting `renderer.meshDeformation = 'cpu'`;
  - for a mesh past a GPU limit, such as a morph-target texture too large for WebGL 2;
  - for the first frame or two on WebGPU, while the compute pipeline builds in the background;
  - for good, if the GPU deformer fails to build or throws (with one console warning).

  After a lost WebGL context or WebGPU device, the GPU deformer rebuilds itself. `stats.gpuDeformedMeshes` and `stats.cpuDeformedMeshes`, returned by `renderer.render()`, show which path each mesh took.
- **Morph targets** can be any number per mesh. Set `morphWeights` on the mesh attachment yourself, or animate them with a `weights` track.
- **Your own meshes:** you can set `skin` or `morphWeights` on a mesh attachment by hand. If you do that without an `AnimationMixer` or the glTF loader, call `useMeshDeformation()` from `ather3d/animation` once, or the mesh renders undeformed (with a console warning).

Loop counts, playback control, property tracks and cleanup:

```ts
import { scalarProperty, vectorProperty, type AnimationClip } from 'ather3d/animation';
import type { PointLightAttachment } from 'ather3d/core';

walk.setLoop('repeat', 3); // play 3 times, then finish like a 'once' clip
run.syncWith(walk); // copy walk's time and timeScale, so their steps line up
wave.halt(0.5); // slow to a stop over 0.5 s, then pause; resume with wave.timeScale = 1; wave.play()
mixer.setTime(2); // replay every action from 0 to 2 s and pose the scene there

// Any numeric field can be animated: material colours, light intensity, camera FOV, your own objects.
const lampLight: PointLightAttachment = { kind: 'point-light', color: [1, 0.8, 0.6], intensity: 40, castShadow: false };
scene.add(new SceneNode({ name: 'Lamp', position: [2, 3, 0], attachment: lampLight }));
const flicker: AnimationClip = {
	name: 'Flicker',
	duration: 1,
	tracks: [
		{ target: scalarProperty(lampLight, 'intensity'), path: 'property', times: new Float32Array([0, 0.5, 1]), values: new Float32Array([40, 10, 40]), interpolation: 'LINEAR' },
		{ target: vectorProperty(lampLight, 'color', 3), path: 'property', times: new Float32Array([0, 1]), values: new Float32Array([1, 0.8, 0.6, 1, 0.5, 0.3]), interpolation: 'LINEAR' },
	],
};
mixer.clipAction(flicker).play();

// When a character leaves the scene, release what the mixer holds for it.
scene.root.remove(character.root);
mixer.uncacheRoot(character.root);
```

- **Loop counts:** `setLoop(mode, repetitions)` sets `loop` and `repetitions` together (default `Infinity`). For `'repeat'`, each play through the clip is one repetition. For `'pingpong'`, each direction is one, so `setLoop('pingpong', 2)` plays forward and back once. When the count runs out the action finishes like a `'once'` clip and `finished` fires. A long frame that crosses several loop boundaries reports all of them in its `loop` event.
- **`syncWith(other)`** copies `time` and `timeScale` and leaves `weight` and `enabled` alone. **`warp(from, to, s)`** ramps `timeScale`, and **`halt(s)`** warps to 0 and then pauses the action.
- **`mixer.setTime(t)`** rewinds every action to its start and advances the mixer by `t` seconds, so `loop` and `finished` events fire for that span. Fades and warps in progress keep going, and are not rewound.
- **`mixer.timeScale`** speeds up or slows down every action (default 1; 0 freezes them). `setTime(t)` poses the scene at `t` seconds at any time scale.
- **Action and mixer methods:** `setEffectiveWeight(w)` and `setEffectiveTimeScale(s)` set `weight` and `timeScale` and cancel a fade or warp in progress; `getEffectiveWeight()` and `getEffectiveTimeScale()` give the weight and speed the action plays with now (0 when stopped or paused); `setDuration(s)` sets `timeScale` so that one pass takes `s` seconds; `stopWarping()` keeps the speed a warp has reached; `isRunning()`, `isScheduled()` and `getClip()`. `mixer.existingAction(clipOrName)` returns the action without creating one, and `mixer.clipAction(name)` finds a clip the mixer already has by name (to find one in a list, use `findClip()` below). `fadeIn()` on an action that is still playing ramps up from its current weight instead of jumping to 0 first, so fading back in midway through a fade-out doesn't pop.
- **Property tracks** use `path: 'property'` and a target from `scalarProperty(owner, key)` or `vectorProperty(owner, key, size)`. They blend, fade and return to rest like transform tracks. The key is type-checked: `scalarProperty` takes only number fields and `vectorProperty` only fields holding numbers in an array, tuple or typed array. The renderer reads materials and lights every frame, so changes show up without re-registering. For a material, animate the object the handle holds (`handle.value`).
- **True/false and text properties:** `booleanProperty(owner, key)` and `textProperty(owner, key)` make targets for any boolean or string field (`node.visible`, a mesh's `castShadow`, a label, a state), type-checked like the others. True/false tracks hold 1 and 0; `textTrack(target, times, texts)` makes a text track from texts. They step, and the mixer never averages them: the action with the most weight sets them, and at a total weight of ½ or less they return to rest. Set `discrete: true` on a target of your own for the same blending. An additive action sets them as a normal one does.
- **Your own interpolation:** a track's `interpolation` can be an `Interpolant` object instead of `'STEP'`, `'LINEAR'` or `'CUBICSPLINE'`: `interpolate(track, i, time, out)` writes the value at `time`, from key `i` (the one at or before it). `valuesPerKey` lets a key hold more than its value, and `valueBlock` says which block is the value. Read keys from the `track` it is handed, and the clip tools keep working: `subclip()` moves the keys, `makeClipAdditive()` changes the values, `optimizeClip()` and `smoothTrack()` leave the track alone, and `clipToJSON()` writes the curve as linear keys. **`bezierInterpolant(times, values, inTangents, outTangents)`** is one: Bezier handles as `[time, value]` pairs, as animation tools export them. Its handles stay relative to their keys (their times as a share of the gap to the next or previous key), so cutting the clip, shifting or scaling its time, or making it additive keeps the curve's shape.
- **Cleanup:** a mixer keeps every clip you pass to `clipAction` and a binding to each property those clips animate. On a long-lived mixer, release them when they're no longer needed:
  - `uncacheClip(clip)` (or `uncacheAction(clip)`) removes one clip.
  - `uncacheRoot(node)` removes every clip that animates that node or anything below it.
  - `uncacheOwner(object)` does the same for a single node, material, light or other object. A clip that also animates other objects is removed as well, and those objects return to rest.
  - `dispose()` removes everything, including listeners.

  Whenever a property is no longer animated by any remaining clip, it returns to the value it had before the mixer first touched it. `cachedClipCount` and `bindingCount` show what the mixer still holds.

Cutting clips, smooth curves, crowds, the skeleton, and clip files:

```ts
import { clipFromJSON, clipJSONFromLegacy, clipToJSON, createMorphSequenceClip, createMorphSequenceClips, createSkeletonHelper, findClip, groupClip, optimizeClip, retargetClip, scaleClip, shiftClip, smoothTrack, subclip, validateClip } from 'ather3d/animation';

const jump = subclip(character.animations[0]!, 'Jump', 1.2, 2.0); // seconds; the cut starts at 0
// Copies of one character all play one clip, with one action.
const crowd = groupClip(character.animations[1]!, character.root, copies.map((c) => c.root));
mixer.clipAction(crowd).play();
const bones = createSkeletonHelper(scene, renderer, character.root); // draws over the character
bones.visible = false; // later: bones.dispose()

const idle = optimizeClip(findClip(character.animations, 'Idle')!, 0.001); // keys the curve doesn't need, gone
console.log(validateClip(idle)); // [] when the clip is sound; otherwise what is wrong, track by track
const talk = createMorphSequenceClip('Talk', face, 12); // each morph target in turn, 12 a second
const [walkCycle, runCycle] = createMorphSequenceClips(horse, 30); // targets walk_001, walk_002, … and run1, run2, …
const slowWalk = scaleClip(jump, 2); // twice as long; shiftClip(jump, 0.5) starts it half a second later

// Three.js's JSON (AnimationClip.toJSON() / AnimationClip.parse()), both ways, bound by node names.
const { json } = clipToJSON(idle, character.root);
const { clip: again, skipped } = clipFromJSON(JSON.parse(JSON.stringify(json)), otherCharacter.root);
// Three.js's old JSON model format: hierarchy entry h animates the model's bone h.
const { clip: old } = clipFromJSON(clipJSONFromLegacy(model.animation, model.bones), character.root);
```

- **`subclip(clip, name, start, end)`** (in seconds) gives each track a key at both ends of the cut that keeps its curve as it was, so the cut plays exactly the same motion.
- **`smoothTrack(track, ending)`** turns step or linear keys into a smooth curve, as a `CUBICSPLINE` track. At the ends, `'zero-slope'` (default) eases in and out, `'zero-curvature'` leaves at speed, and `'wrap'` runs through the loop point of a clip whose first and last keys match. Rotations can be smoothed too.
- **`retargetClip(clip, source, target)`** plays a clip on another copy of a hierarchy: each node track moves to the node at the same place under `target` (same child index and name, else the first node of that name below it). **`groupClip(clip, source, targets)`** does it for many copies at once, in one clip, so one action's time, weight and fades drive them all. Copies may differ: tracks of nodes a copy lacks are left out.
- **`optimizeClip(clip, tolerance)`** removes the keys the curve doesn't need: in a step track, keys that repeat the value before them; in a linear one, keys the line from the last kept key to the next one passes through. Every key it removes is checked against the line that replaces it, so the curve moves by at most `tolerance` anywhere (0, the default, allows only float rounding), and a rotation key equal to the last one with its sign flipped counts as the same rotation. Cubic-spline tracks are left as they are.
- **`trimClip(clip)`** cuts every track to `0`–`duration` and puts exact keys at the ends, so the motion up to the end stays as it was. **`resetDuration(clip)`** sets `duration` to the last key. **`validateClip(clip)`** returns a list of problems (keys out of order or not numbers, value counts that don't fit the keys, tracks without keys, a duration that isn't a time) instead of logging them. **`findClip(clips, name)`** takes a list or anything with `animations`.
- **`createMorphSequenceClip(name, node, fps, loop, targets)`** plays a mesh's morph targets one after another, `fps` a second, back to the first when `loop` (default `true`). `targets` (indices or names) picks which ones and in which order; the clip then animates only those and leaves the mesh's other weights alone. **`createMorphSequenceClips(node, fps, loop)`** makes one such clip per run of numbered targets: `walk_001`, `walk_002`, … become a clip `walk_`. Target names come from glTF `targetNames` and Three.js morph attribute names (`MorphTarget.name`); `clipFromJSON()` finds `morphTargetInfluences[name]` by them too.
- **`shiftClip(clip, seconds)`** and **`scaleClip(clip, factor)`** (for a whole clip; `shiftTrack()` and `scaleTrack()` for one track) move every key later or earlier, or stretch the clip in time (0.5 plays it twice as fast), with its duration. Scaling divides a cubic spline's tangents by the factor, because they are slopes per second, so the curve keeps its shape. Bezier handles stretch with their keys.
- **`clipJSONFromLegacy(animation, bones, { mesh })`** reads Three.js's old JSON model animations (`{ name, fps, length, hierarchy: [{ keys: [{ time, pos, rot, scl }] }] }`, what `AnimationClip.parseAnimation()` read before Three.js removed it) into the JSON `clipFromJSON()` reads. Hierarchy entry `h` animates `bones[h]` (names, or the model's `bones` list). Keys that list `morphTargets` (or one `morphTarget`) become a weight track per target, 1 at the keys that show it and 0 elsewhere, on the mesh named `mesh`.
- **`clipToJSON(clip, root)`** writes the JSON Three.js's `AnimationClip.toJSON()` writes and `AnimationClip.parse()` reads: tracks named by their node's name under `root` (`'Arm.position'`, `'.scale'` for the root itself), Three.js's interpolation codes and `blendMode`. Cubic-spline tracks are kept exactly, marked `'CUBICSPLINE'` (Three.js can't read them), or written as linear keys with `{ cubic: 'resample', fps }`, which it can. Nodes Three.js couldn't find by name (no name, a character track names reserve, or another node of that name found first) are left out and listed in `skipped`, as are property tracks unless `nameProperty` names them (a node's `visible`, `name` and one morph weight, and its mesh's `castShadow` and `receiveShadow`, are named for you). True/false and text tracks are written as Three.js writes them, and tracks with your own `Interpolant` as linear keys. **`clipFromJSON(json, root)`** reads it back, or reads Three.js's own JSON: node transforms, morph weights (all, or one by index), `visible`, `name`, a mesh's `castShadow` and `receiveShadow`, and bone tracks, with every interpolation (`smoothEnding` for smooth ones; Bezier ones with their handles). Material, light and texture tracks need what `importThreeAnimations()` knows about an imported scene, so they are listed in `skipped`.
- **`createSkeletonHelper(scene, renderer, source, { color, onTop })`** draws a tapered bone from each joint to each child joint, for a skin or for every skinned mesh under a node. The bones are nodes under the joints, so they follow every pose with no update call. They draw over the character unless `onTop: false`. They have thickness, which shows a bone's direction.

### Every body moves its own way

A clip played twice moves twice the same, and a crowd on one clip marches. `embody()` works over the pose the mixer set, and makes the motion that of one body: 2³² of them, by `seed`, each the same every time, and none repeating itself.

```ts
import { embody } from 'ather3d/animation';

const body = embody(person.root, {
	seed: 42, // who it is; weight, age and energy (each 0 to 1) follow from it unless given
	age: 0.8,
	legs: [[leftThigh, leftShin, leftFoot], [rightThigh, rightShin, rightFoot]],
	joints: skin.joints.filter((j) => !/Eye/.test(j.name)), // leave out what other code moves
});
// each frame
walk.timeScale = body.tempo; // its own pace, never quite even; move the root by the same factor
mixer.update(dt);
person.root.setPosition(x, 0, z);
body.update(dt);
```

- Weight, age and energy set the pace, how far limbs swing, how late they follow, the stoop and the breathing. Leg length sets the pace too, as it does for a pendulum.
- With `legs`, the ball of each foot stays where it lands while it carries weight, each step lands a little elsewhere, and a standing body shifts from one leg to the other.
- Without `legs` it suits any skeleton, or part of one: a horse's neck, ears and tail, say.
- It assumes that `root` stands along its +Y and faces +Z, on level ground.

## Basic shapes

```ts
import { createConeGeometry, createLatheGeometry, createPlaneGeometry } from 'ather3d/shapes';

using cone = uploadGeometry(scene, renderer, 'Cone', createConeGeometry(0.5, 2)); // radius, height
using picture = uploadGeometry(scene, renderer, 'Picture', createPlaneGeometry(1.6, 0.9)); // faces +Z
// A profile turned round the Y axis: [radius, height] pairs, listed in either direction.
using bowl = uploadGeometry(scene, renderer, 'Bowl', createLatheGeometry([[0, 0], [0.5, 0], [1, 0.8], [0.9, 0.8], [0.45, 0.1], [0, 0.1]]));
```

| Function | Arguments (with defaults) |
| --- | --- |
| `createPlaneGeometry` | `width = 1, height = 1, widthSegs = 1, heightSegs = 1` |
| `createDiscGeometry` | `radius = 1, innerRadius = 0, segs = 48` |
| `createCylinderGeometry` | `radiusTop = 1, radiusBottom = 1, height = 1, radialSegs = 32, heightSegs = 1, openEnded = false` |
| `createConeGeometry` | `radius = 1, height = 1, radialSegs = 32, heightSegs = 1, openEnded = false` |
| `createTorusGeometry` | `radius = 1, tube = 0.4, radialSegs = 16, tubularSegs = 64` |
| `createCapsuleGeometry` | `radius = 0.5, height = 1, capSegs = 8, radialSegs = 32` |
| `createLatheGeometry` | `points, segs = 48, arc = 2π, crease = π / 6` |

- **Boxes and spheres** are `createBoxGeometry(size)` and `createSphereGeometry(radius, widthSegs, heightSegs)` in `ather3d/renderer`.
- **Images** show upright on these shapes: UV `(0, 0)` is the top left, where a texture's first row is. The box and the sphere have V the other way up, as Three.js does; `textureTransforms: { baseColor: { offset: [0, 1], scale: [1, -1] } }` in the material sets an image on them upright.
- **Turned profiles** keep corners sharper than `crease` as hard edges and smooth gentler bends. Close the outline (repeat its first point) for a ring or a wheel.

## Controls

```ts
import { FlyController, OrbitController, TransformGizmo, dragNodes, panZoom, pointerRay } from 'ather3d/controls';

using orbit = new OrbitController(camera, canvas, { radius: 5 }); // call orbit.update() every frame
using drag = dragNodes(scene.root, camera, canvas, { ground: true }); // before panZoom(), so that a shape gets the pointer first
using pan = panZoom(orbit, canvas);
// Or, instead of an orbit: using walk = new FlyController(camera, canvas, { ground: true, lock: true }); // walk.update(seconds) every frame

// Handles, as in an editor. Also before panZoom(); call gizmo.update() every frame.
using gizmo = new TransformGizmo(scene, renderer, camera, canvas, { onEnd: (node, before) => undo.push({ node, before }) });
gizmo.target = node; // null for none
gizmo.mode = 'turn'; // or 'move', 'scale'
```

- **`panZoom(orbit, element, options)`** adds to an orbit: panning with the right or middle button, Shift and the left one, or two fingers; pinching; and a wheel that zooms toward the pointer, by a share of the distance. `{ ground: true, swap: true }` makes it a map: the left button or one finger slides the ground, and the right button turns the view. Orthographic cameras pan, but don't zoom.
- **`FlyController`** moves with W A S D or the arrow keys, E and Q to rise and sink, and Shift for three times the speed. Drag to look, or set `lock` to look without dragging. `ground` keeps it level, for walking. Its path is the same at any frame rate. `push` takes a direction from an on-screen stick or a gamepad. It doesn't stop at walls.
- **`dragNodes(root, camera, element, options)`** moves the mesh under the pointer, in the plane facing the camera or, with `ground`, along the floor. `pick` chooses what moves (a mesh's group, or `null` for nothing), and `onMove` can change the position, to snap or limit it.
- **`TransformGizmo`** puts handles on `target`: arrows and squares to move it along an axis or a plane, rings to turn it, and cubes to scale it. `local` lines them up with the object's own axes, and `moveStep`, `turnStep` and `scaleStep` snap. Esc or `cancel()` puts the object back in the middle of a drag. The handles keep their size on screen, and those that point at the viewer hide.
- **`pointerRay(camera, element, clientX, clientY)`** gives the ray under the pointer, to pick with a `Raycaster`.

## Lines, points and sprites

A geometry's `topology` says what it draws: `'triangles'` (the default), `'lines'` (index pairs, `lineWidth` pixels wide), `'points'` (each vertex a square facing the camera) or `'sprite'` (a quad that turns to face the camera). `ather3d/primitives` builds them:

```ts
import { lineGeometry, lineMaterial, pointsGeometry, pointsMaterial, spriteGeometry, spriteMaterial } from 'ather3d/primitives';

// 'strip', 'loop' or 'segments'. Colors are RGB or RGBA per vertex.
using path = uploadGeometry(scene, renderer, 'Path', lineGeometry([0, 0, 0, 1, 1, 0, 2, 0, 0], 'strip'));
using lineMat = registerMaterial(scene, 'Path', lineMaterial({ baseColor: [1, 0.8, 0.2, 1], lineWidth: 4 })); // 4 pixels wide, round ends
// lineMaterial({ lineWidth: 0.1, worldUnits: true }) is 0.1 world units wide, thinning with distance.
// lineMaterial({ dashSize: 0.2, gapSize: 0.1 }) is dashed: 0.2 on, 0.1 off, measured along the line.

using stars = uploadGeometry(scene, renderer, 'Stars', pointsGeometry(positions, { colors }));
using starMat = registerMaterial(scene, 'Stars', pointsMaterial({ pointSize: 0.05, vertexColors: true })); // shrinking with distance
// pointsMaterial({ pointSize: 4, sizeAttenuation: false }) keeps 4 pixels at any distance.

using quad = uploadGeometry(scene, renderer, 'Label', spriteGeometry()); // center [0.5, 0.5]; [0.5, 0] anchors the bottom edge
using labelMat = registerMaterial(scene, 'Label', spriteMaterial({ baseColorTexture: icon, rotation: Math.PI / 8 }));
scene.add(new SceneNode({ name: 'Label', position: [0, 2, 0], scale: [2, 1, 1], attachment: { kind: 'mesh', geometry: quad, material: labelMat } }));
```

- **Sizes:** a line is `lineWidth` pixels wide (default 1), or world units with `worldUnits: true`; wider lines are quads with round ends, so strips join without gaps. A sprite is as big as its node's X and Y scale, in world units, or in a fraction of the view's height when `sizeAttenuation: false`. A point's `pointSize` is in pixels, and shrinks with distance under a perspective camera unless `sizeAttenuation: false` (`size × height ÷ 2 ÷ depth` pixels).
- **Dashes:** `dashSize`, `gapSize`, `dashScale` and `dashOffset`, at any width. Dashes are laid out by `lineDistances` (each vertex's distance along the line; `lineGeometry(positions, mode, { lineDistances })`), or, without them, by the segments' lengths summed in order. So a dashed line needs no extra call, and a loop's closing segment carries the pattern on. Dashes are spaced evenly along the line under perspective, and their shadows are dashed too.
- **Materials:** any material draws them; `pointsMaterial()` and `spriteMaterial()` are unlit (sprites alpha-blend by default). A point's texture is mapped across its square, top to bottom.
- **Tree-shaking:** 1-pixel lines are a pipeline topology and cost 0.3 KB. The point and sprite code (2.1 KB) ships only with apps that call their helpers or `usePrimitives()`, and the wide-line code (3.1 KB with `lineMaterial()`, dashes included) only with apps that make wide or dashed lines, or call `useWideLines()`. Without them, the renderer warns once and leaves points and sprites out, and draws wide and dashed lines solid and 1 pixel wide.
- **Shadows:** lines and points cast shadows of the size the camera draws them: a point's square and a line's width, in world units at their distance from the camera, laid out facing the light. Sprites cast none.
- **Skins and morph targets** move lines of any width. Wide and dashed lines draw from a copy of their geometry with each segment's ends as its own two vertices (made once, joints, weights and morph targets included), so they deform as other meshes do, on the GPU unless `renderer.meshDeformation` is `'cpu'`. Their dashes keep their place on the line (the rest pose's distances). Their extra UV sets (`TEXCOORD_1` to `TEXCOORD_3`) take each segment's start.
- **Instancing:** instanced points and lines draw every instance in one draw call. Instanced points and wide lines draw from a copy of their geometry with each quad's four corners as vertices (made once, the first time they are instanced), so the instance matrix can step an instance.

## Raycasting

```ts
import { Raycaster, type RaycastHit } from 'ather3d/spatial';

const raycaster = new Raycaster();
raycaster.camera = camera; // sprites face the camera, so hitting them needs it
raycaster.params.line.threshold = 0.1; // world units (default 1)
raycaster.viewportHeight = canvas.height; // with the camera: lines a number of pixels wide are hit as drawn
const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
scene.update();
if (raycaster.raycastNodeFirst(scene.root, { origin: [0, 10, 0], direction: [0, -1, 0] }, hit)) {
	console.log(hit.node?.name, hit.primitive, hit.distance, hit.point, hit.instanceIndex);
}
```

The raycaster hits what the renderer draws: triangles, lines, points and sprites, nearest first.

- **Lines** are hit within `params.line.threshold` of the ray, plus half their width: as is for lines in world units, and for lines a number of pixels wide, half that many pixels at their depth once `raycaster.camera` and `raycaster.viewportHeight` (the canvas's `height`) say how they are drawn (perspective or orthographic). Dashed lines are hit only where the nearest point on the line falls on a dash, as their shader draws them. **Points** are hit within `params.points.threshold`. Both thresholds are in world units, so a scaled mesh is picked as it looks (the threshold is divided by the object's largest scale). `point` is the line's point nearest the ray, or the ray's point nearest the hit point; `distance` runs to the ray's point nearest the hit. `index` is the segment's first vertex, or the point's, and `distanceToRay` how far a point is from the ray (in world units).
- **Sprites** are hit on their quad as the renderer turns it to face `raycaster.camera` (rotation, center and `sizeAttenuation: false` included), and report the quad's UV in `u`, `v`. Without a camera they are skipped.
- **Fast picking:** lines and points are picked through the same BVH as triangles, built once per geometry, in O(log n) per ray.

## Shader graphs

```ts
import { compileToGLSL300, compileToWGSL, createStandardPBRMaterial } from 'ather3d/shading';

const graph = createStandardPBRMaterial({ label: 'Hero', baseColor: [1, 0.4, 0.2, 1], roughness: 0.3 });
const wgsl = compileToWGSL(graph); // WebGPU
const { vertex, fragment } = compileToGLSL300(graph); // WebGL 2
```

A custom graph reads its material's `baseColorTexture` or `alphaTexture` with `sampleTexture()`: a 2D texture at a `vec2f`, or a cube texture (`cube: true`) along a `vec3f` direction. Raw custom shaders get the same two textures.

```ts
import { sampleTexture, worldNormal } from 'ather3d/shading';

customMaterial({ kind: 'graph', key: 'cube', color: sampleTexture('baseColor', worldNormal()) }, { baseColorTexture: cube });
```

## Fog, clipping planes, tone mapping, render targets, post-processing and WebXR

Each of these is an opt-in call or its own subpath, so an app that doesn't use it carries none of its code. The core carries only the hooks they plug into (about 1.2 KB gzipped). Using a setting without its opt-in call (`scene.fog` without `useFog()`, say) draws without it and warns once.

- **Fog (`useFog()`, 0.4 KB):** `scene.fog = { kind: 'linear', color, near, far }` or `{ kind: 'exp2', color, density }`. Linear fog ramps by smoothstep from `near` to `far`, and exp2 fades as `1 − e^(−(density · d)²)`. Fog grows with the distance to the camera, not with view depth, so it doesn't shift when you turn your head. Under an orthographic camera, it grows with depth. `fog: false` on a material exempts it.
- **Clipping planes (`useClippingPlanes()`, 1.2 KB):** planes are `[nx, ny, nz, d]`, keeping the side where `dot(N, P) + d >= 0`, up to 6 each.
  - `renderer.clippingPlanes` clips every material, but never shadows.
  - A material's own `clippingPlanes` clip it. With `clipIntersection: true`, a point is cut only when it is outside all of them, and `clipShadows: true` clips the material's shadow too.
  - `clipCaps: true` closes a cut with a lid, so a solid stays solid instead of showing its hollow inside. The lid needs no stencil pass or extra draw: the material draws both faces, and an inside face seen through the cut shades and writes depth as the plane does there. It suits closed meshes; it is not supported with `clipIntersection`.
- **Tone mapping (`useToneMapping()`, 1.2 KB):**
  - `renderer.toneMapping` is `'none' | 'linear' | 'reinhard' | 'cineon' | 'aces' | 'aces-filmic' | 'agx' | 'neutral'`; `renderer.toneMappingExposure` defaults to `1`.
  - `toneMapped: false` on a material leaves it untouched.
  - The default `'aces'` is Narkowicz's fit, the core's built-in curve, which apps without `useToneMapping()` get. `'aces-filmic'` is the fuller ACES fit (input and output matrices around the RRT + ODT curve), and `'agx'` the AgX base curve with a Rec. 2020 conversion. A GPU check compares each curve's pixels with its formula on both backends.
  - The screen gets the exact sRGB curve (linear near black, then a 1/2.4 power), as sRGB textures use, not a plain 2.2 gamma, which lifts the darkest tones. A GPU check reads dark grays at their sRGB values.
- **Render targets (`createRenderTarget()`, 0.7 KB):**
  - Draw with `renderToTarget(renderer, scene, camera, target)`, then use `target.texture` like any color texture.
  - The default `'rgba8unorm'` target holds tone-mapped color in an sRGB texture, encoded once. `'rgba16float'` holds linear HDR.
  - `target.resize(w, h)` keeps the same `target.texture`, so materials that use it keep working. `using` and `dispose()` release it.
- **Post-processing (`ather3d/postprocessing`):**
  - `new PostProcessor(renderer, { width, height, hdr: true })` renders the scene into float targets and runs the passes you add, in order. Each pass is its own module, so an app ships only the ones it imports.

    | Pass | What it does | Adds | Time at 1920 × 1080 (WebGPU / WebGL 2) |
    | --- | --- | --- | --- |
    | `ssaoPass()` | Ambient occlusion: darkens creases, corners and where things touch | 1.5 KB | < 0.1 / 0.1 ms |
    | `ssrPass()` | Screen-space reflections on smooth surfaces | 3.2 KB * | 0.5 / 0.5 ms; 1.0 / 0.6 with an environment |
    | `taaPass()` | Temporal antialiasing, which follows what moves | 2.9 KB * | 0.1 / 0.2 ms |
    | `motionBlurPass()` | Motion blur from the motion of the camera, meshes, skinned and morphed vertices, and instances | 2.5 KB * | 0.1 / 0.1 ms |
    | `depthOfFieldPass()` | Depth of field, with a `focus` you can change at any time | 1.2 KB | 1.8 / 1.9 ms |
    | `bloomPass()` | A wide, soft glow around bright things, at any screen size | 0.5 KB | 0.4 / 0.1 ms |
    | `toneMapPass()` | Tone mapping, where you want it in the order | (included) | |
    | `smaaPass()` | SMAA: turns the steps along edges into slanted lines, and leaves textures sharp | 0.8 KB | < 0.1 / 0.2 ms |
    | `fxaaPass()` | FXAA, the smallest antialiasing | 0.4 KB | < 0.1 ms |
    | `outlinePass()` | An outline around `nodes`, in another color where they are hidden | 2.3 KB * | 0.1 / 0.2 ms |
    | `vignettePass()`, `colorGradePass()` | Darker corners; brightness, contrast, saturation and tint | 0.1, 0.2 KB | |

    `PostProcessor` itself is 4.1 KB, and with every pass 11.4 KB, because passes share their common parts. The passes marked * load 1.6 KB more on demand, once they draw a mesh with a displacement map (reflections: also with a color, roughness, metalness or normal map), and motion blur and temporal antialiasing 0.7 KB when something is skinned, morphed or instanced. Reflections load 0.9 KB in a scene with an environment or reflection probes, and draw the smooth meshes once more there. Times are what a pass adds to a frame of 100 boxes on an Apple M4 Max.
  - The order in the table is a good one: ambient occlusion and reflections first, temporal antialiasing (which also smooths their grain), then blur and bloom, tone mapping, and last SMAA or FXAA and outlines, which work on the final colors.
  - On a slightly turned white square, edge pixels differ from the share of them that is covered by 0.26 without antialiasing, 0.08 with FXAA, 0.06 with temporal antialiasing and 0.02 with SMAA (GPU check, both backends). SMAA smooths steeper edges less: 0.08 against 0.20 at 30°, 0.10 against 0.19 at 40°, and 0.15 against 0.22 at 45°, where a filter that sees only the picture can't get below 0.12.
  - Your own passes: `shaderPass({ key, code })` takes one shader for both backends, `vec4 run(vec2 uv) { … }` in the GLSL that WGSL shares, or a body for each with `wgslBody` and `glslBody`. Up to 16 numbers go in `params`, which it reads as `params[0..3]`; `params[4].xy` is the texel size. A pass object's `execute(ctx)` can also draw into scratch textures (`ctx.texture(name, scale)`), and read depth with `drawDepthQuad(ctx, { key, code })`, whose `code` has `depthAt(uv)`, `viewPos(uv)` and `toUV(p)`.
  - Without `hdr`, the targets are 8-bit sRGB. Reflections and the motion of single meshes use float textures of their own there. On a device that can't draw into float textures, reflections do nothing and meshes count as still; the camera's motion is still followed.
  - Limits:
    - Reflections show only what is on screen. Elsewhere a surface keeps what its material shows of `scene.environment`, its own `envMapTexture` or the reflection probes, and things on screen hide that where they are mirrored. For what is off screen, set an environment or place a reflection probe.
    - Glass mirrors what is on screen once `useRefraction()` is on, and blended materials with `depthWrite: true` do. Others that blend keep only their environment reflection, as they aren't in the depth that reflections are traced from.
    - In these passes, displacement and reflection maps count when they are 2D textures on the first UV set, and normal maps when they are in tangent space.
    - The motion of vertices needs one `PostProcessor` a renderer; with two in the same frame, a skinned or morphed mesh moves with its node.
    - A `clipCaps` lid keeps the depth of the hollow behind it, which passes that read depth see.

- **WebXR (`ather3d/xr`, 2.5 KB):**
  - `new WebXRManager(renderer)` runs `immersive-vr` and `immersive-ar` sessions on both backends. It draws both eyes with their own projections and keeps controller `SceneNode`s in step with their poses.
  - On WebGL 2 it presents through an `XRWebGLLayer`. On WebGPU it uses the WebXR/WebGPU binding (`XRGPUBinding`): the session asks for the `'webgpu'` feature, and each eye draws into its projection-layer texture, side by side or one array layer per eye. Create the backend with `new WebGPUBackend(canvas, { xrCompatible: true })`. In browsers without `XRGPUBinding`, `isSupported()` returns `false` on WebGPU; use the WebGL 2 backend there.
  - Each frame deforms meshes and draws shadow maps once, for both eyes.
  - GPU checks drive it on both backends with a scripted headset session: off-axis eye projections (WebGL's `[-1, 1]` and WebGPU's `[0, 1]` depth), eye poses, a split framebuffer on WebGL 2, and on WebGPU both a side-by-side texture and a two-layer texture array. They check each eye's image, the shared shadow pass, that objects 15 cm from the eye are drawn and ones inside the near plane are clipped, and that each frame starts cleared. It has not been tried on a real headset yet.

```ts
import { useClippingPlanes, useFog, useToneMapping } from 'ather3d/shading';
import { PostProcessor, bloomPass, fxaaPass, toneMapPass, vignettePass } from 'ather3d/postprocessing';

useFog();
useClippingPlanes();
useToneMapping();
renderer.clippingPlanes = [[0, -1, 0, 3]]; // keep y <= 3
renderer.toneMapping = 'agx';
renderer.toneMappingExposure = 1.1;
scene.fog = { kind: 'exp2', color: [0.08, 0.1, 0.14], density: 0.03 };

using pp = new PostProcessor(renderer, { width: canvas.width, height: canvas.height, hdr: true });
pp.addPass(bloomPass({ threshold: 1.0, strength: 0.6 }));
pp.addPass(toneMapPass({ toneMapping: 'agx', exposure: 1.1 }));
pp.addPass(fxaaPass());
pp.addPass(vignettePass({ offset: 0.6, darkness: 0.5 }));
pp.render(scene, camera, canvas.width / canvas.height);
```

## Importing a Three.js scene

`ather3d/interop-three` converts anything shaped like a Three.js scene (meshes, materials, textures, lights, perspective cameras, `environment` and `background`) without importing `three`. Textures can hold pixel data or images: `<img>`, `ImageBitmap`, canvas and `VideoFrame` textures are drawn on a 2D canvas and read back, and a `VideoTexture`'s `<video>` keeps playing on the GPU (see [live textures](#live-textures)). Where there is no canvas (Node), `whenThreeImagesReady()` loads PNG, JPEG and WebP images from their `src` (a URL, a data URI or the file's bytes) and decodes them. Wait for their images first, because an image that hasn't loaded is skipped with a warning:

```ts
import { importThreeScene, whenThreeImagesReady } from 'ather3d/interop-three';

await whenThreeImagesReady(threeScene); // decodes <img>s and waits for a <video> frame
const root = importThreeScene(threeScene, scene, { renderer });
```

Skinned meshes, morph targets and animation clips come across too:

```ts
import { importThreeAnimations } from 'ather3d/interop-three';
import { AnimationMixer } from 'ather3d/animation';

const { clips, skipped } = importThreeAnimations(root); // threeScene.animations by default
new AnimationMixer().clipAction(clips[0]!).play();
```

- **Skins:** a `SkinnedMesh` keeps its skeleton, bind pose, and 4 joints and weights a vertex (8- and 16-bit normalized weights included). Its bones must be inside the imported scene (if one isn't, the mesh imports unskinned, with a warning). A mesh with `bindMode: 'detached'` keeps its bind matrix (`skin.bindMatrix`), so it deforms as in Three.js wherever it moves afterwards.
- **Cameras:** a `PerspectiveCamera` becomes a camera node, its `fov` and `zoom` folded into one field of view (`threeFovRad(fov, zoom)`), with its `near` and `far`. An `OrthographicCamera` keeps its box (`left`, `right`, `top`, `bottom`) and `zoom`, as Three.js draws it.
- **Lines, points and sprites:** `Line`, `LineLoop`, `LineSegments`, `Points` and `Sprite` import with their geometry, `LineBasicMaterial` / `LineDashedMaterial` (`dashSize`, `gapSize`, `scale`, with the geometry's `lineDistance`), `PointsMaterial` (`size`, `sizeAttenuation`, its map flipped as Three.js samples it) and `SpriteMaterial` (`rotation`, `sizeAttenuation`, and the sprite's `center`), as unlit materials. A `LineBasicMaterial`'s `linewidth` is drawn. The wide-line addon's `Line2`, `LineSegments2` and `Wireframe` import too, from their `LineSegmentsGeometry` (`instanceStart` / `instanceEnd` and their colors), with their `LineMaterial` (`linewidth`, `worldUnits`, `color`, `vertexColors`, and `dashed` with `dashSize`, `gapSize`, `dashScale`, `dashOffset` and the segments' `instanceDistanceStart` / `instanceDistanceEnd`). Widths are in pixels of the canvas, where `LineMaterial` takes CSS pixels of its `resolution`: on a high-DPI screen, multiply by `devicePixelRatio` for the same look.
- **Morph targets:** offset targets (`morphTargetsRelative`, as glTF has) and whole-shape ones (Three.js's default) both work, normals and vertex colors (`morphAttributes.color`) included, with the mesh's `morphTargetInfluences` and the targets' names. Geometry `color` attributes (RGB or RGBA, float or normalized) import as vertex colors, and `material.vertexColors` with them.
- **Clips:** tracks name their targets as in Three.js (`'Arm.quaternion'`, `'.bones[Hip].position'`, `'Face.morphTargetInfluences[smile]'`, `'Lamp.material.emissiveIntensity'`, …) and bind to the same objects, relative to the imported root or to `{ root }`. Imported: node position, quaternion, Euler `rotation` (in the object's rotation order), scale and `visible`; morph weights, all at once or one by index or name; material colors, opacity, emissive color and intensity and the other numeric properties the importer reads; texture `offset`, `repeat`, `center` and `rotation` (`'Sign.map.offset'`), on every material that uses the texture; perspective camera `fov`, `zoom`, `near` and `far`, and orthographic camera `left`, `right`, `top`, `bottom`, `zoom`, `near` and `far`; light intensity, color, ground color, distance, angle, penumbra and decay; and one component of any of these (`'Arm.position[x]'`, `'Lamp.color[r]'`). True/false and text tracks too: `visible`, a mesh's `castShadow` and `receiveShadow`, a light's `castShadow`, a material's `visible`, `transparent`, `depthTest` and `depthWrite`, and a node's `name`, blended as Three.js blends them. Additive clips stay additive. Step, linear, glTF cubic-spline, smooth and Bezier (r188 `InterpolateBezier`) interpolation keep their exact curves (`smoothEnding` picks how smooth curves end; see `smoothTrack()` above), and a track with an interpolant of its own (its `createInterpolant`) is played through it, as Three.js plays it. The old multi-material target (`'Box.materials[1].opacity'`, the object's `material.materials`) binds as Three.js binds it; a material ather3d didn't import plays onto the Three.js material. Tracks of anything else the Three.js object has (a number, true/false, text, vector or color ather3d doesn't draw, such as `renderOrder` or a material's `wireframe`) play onto the Three.js object itself, as in Three.js, and are listed in `onThreeObjects`. Tracks with nothing to bind to are listed in `skipped`, with the reason.
- **Fog, clipping and tone mapping:** `scene.fog` (`Fog` and `FogExp2`) and materials' `clippingPlanes`, `clipIntersection`, `clipShadows`, `fog` and `toneMapped` import, and the importer installs their code. Three.js clips with a material's own planes only when `renderer.localClippingEnabled` is on, which is off by default; pass that value as `localClipping` (default `true`) to match. The renderer's own settings are on the `WebGLRenderer`, not the scene: `importThreeRendererSettings(threeRenderer, renderer)` copies `toneMapping`, `toneMappingExposure` and its global `clippingPlanes`. Three.js's `ACESFilmicToneMapping` becomes `'aces-filmic'`, the same curve; every Three.js tone mapping but `CustomToneMapping` has its match.
- **Euler rotations and fixed texture matrices:** Euler `rotation` tracks turn as their keys say, in the object's rotation order, and animated texture values win over a texture's `matrixAutoUpdate: false` matrix.

Cross-origin images need `crossOrigin = 'anonymous'` and CORS headers, or their pixels can't be read. A `<video>` plays when you pass a `renderer`, and otherwise imports as the frame it shows. For other sources, or to upload images your own way, pass `resolveTexture`.

## Tree-shaking

The core bundle, a lit, shadowed PBR scene with orbit controls, is 29.1 KB gzipped. Everything else is added only when your app uses it: some features by importing them, some by one opt-in call, and some by loading on demand the first time they are used. The core holds only what every lit scene needs, plus small correctness fixes such as back-face normals and mirrored meshes.

| Feature | How you get it | Adds (gzipped) |
| --- | --- | ---: |
| Unlit, Lambert, Phong, Toon or Matcap shading | Create that kind of material | 0.3–0.5 KB each |
| Skin shading | Call `skinMaterial()` | 0.5 KB |
| Physical shading (clearcoat, sheen, transmission, …) | `physicalMaterial()` | 3.7 KB |
| Custom shader graphs | `customMaterial()` | 0.1 KB plus your graph |
| Bump, displacement, light, environment and object-space normal maps, `scene.environment`, environment blending, light and reflection probes | Use one of those maps or add a probe (no call; the code loads on demand) | 4.9 KB, on demand |
| Refraction (transmissive materials show what is behind them) | `useRefraction()` | 0.1 KB, and 3.1 KB on demand |
| Cube textures in built-in materials | `useCubeMaps()` | 0.7 KB |
| Live textures (video, canvas) | `createLiveTexture()` | 0.4 KB, and 0.7 KB on demand |
| Animated AVIF | `createAnimatedAVIF()` | 0.9 KB, and on demand 2.3 KB; where the browser has no decoder for the file, the AVIF decoder below too |
| VSM shadows | `useVSMShadows()` | 1.7 KB |
| Per-light shadow map sizes | `useShadowMapSizes()` | 0.3 KB |
| Cascaded shadows | `useCascadedShadows()` | 0.2 KB, and 1.3 KB on demand |
| Shadow passes that draw only what they see | `useShadowCulling()` | 0.2 KB |
| Fog (`linear` and `exp2`) | `useFog()` | 0.4 KB |
| Rect area lights | `useRectAreaLights()` | 0.3 KB, and 3.1 KB and 6.9 KB (their table) on demand |
| Rect area light shadows | `useRectAreaLightShadows()` | under 0.1 KB next to rect area lights, and 2.8 KB on demand |
| A range for lights without one | `useLightCutoff()` | 0.3 KB |
| Light cookies (`map`) | `useLightCookies()` | 3.0 KB |
| Clustered lighting | `useClusteredLighting()` | 2.4 KB, and 2.1 KB (the WebGPU compute pass) on demand |
| Deferred lighting | `useDeferredLighting()` | 3.7 KB |
| Clipping planes (global, local, intersection, shadows, caps) | `useClippingPlanes()` | 1.2 KB |
| Selectable tone mapping (`none`, `linear`, `reinhard`, `cineon`, `aces`, `aces-filmic`, `agx`, `neutral`) | `useToneMapping()` | 1.2 KB |
| Offscreen render targets (`rgba8unorm`, `rgba16float`) | `createRenderTarget()`, `renderToTarget()` | 0.7 KB |
| Post-processing (`PostProcessor` with ambient occlusion, reflections, depth of field, motion blur, outlines, bloom, tone mapping, temporal antialiasing, SMAA, FXAA, vignette, color grading) | `ather3d/postprocessing` | 4.1 KB, and 0.1–3.2 KB a pass; 11.4 KB with all of them, and up to 3.2 KB on demand |
| WebXR on WebGL 2 and WebGPU (`WebXRManager`, stereo `renderXR`, controllers) | `ather3d/xr` | 2.5 KB |
| Background textures (sky, cube or screen image, blur, transform) | `useBackgroundTextures()` | 1.3 KB, and sky or cube backgrounds load the map code on demand |
| Prefiltered environments | `prefilterEnvironment()` | 4.3 KB |
| `.hdr` files | `decodeRGBE()` | 1.0 KB |
| OpenEXR (`.exr`) files | `decodeEXR()` | 10.6 KB |
| OpenEXR's ZSTD compression | `useEXRZstd()` | 3.2 KB |
| OpenEXR's HTJ2K compressions (HTJ2K256, HTJ2K32, LJ2K) | `useEXRHTJ2K()` | 9.0 KB |
| Light probes from an environment image | `lightProbeFromEnvironment()` | 1.4 KB, or 0.1 KB with `prefilterEnvironment()` |
| Reflection probes (capture, prefilter, updates, live and added probes) | `bakeReflectionProbes()` | 3.8 KB, or 2.2 KB with `prefilterEnvironment()`; the blending loads with the map code |
| Raycasting (triangles, lines, points and sprites) | `MeshBVH`, `Raycaster` | 4.5 KB |
| Basic shapes | `createPlaneGeometry()`, `createCylinderGeometry()` and the others in `ather3d/shapes` | 0.2 KB (plane) to 0.8 KB (turned profiles), 1.4 KB for all |
| Panning, pinching and zooming to the pointer | `panZoom()` | 0.9 KB |
| Flying and walking | `FlyController` | 1.0 KB |
| Dragging objects | `dragNodes()` | 5.5 KB, or 0.9 KB next to raycasting |
| Handles to move, turn and scale | `TransformGizmo` | 4.5 KB |
| Batching | `batchMeshes()` | 3.7 KB |
| Levels of detail | `LODs` | 0.9 KB |
| Levels of detail made automatically | `addAutoLOD()` | 3.3 KB, next to `LODs` |
| Mesh simplification | `simplifyGeometry()` | 2.9 KB |
| OBJ and MTL loading | `loadOBJ()` | 3.7 KB, or 1.4 KB for `parseOBJ()` alone |
| STL loading | `loadSTL()` | 0.8 KB |
| Lines | `lineGeometry()` (or `topology: 'lines'`) | 0.3 KB |
| Points and sprites (with points' shadows) | `pointsGeometry()`, `pointsMaterial()`, `spriteGeometry()`, `spriteMaterial()` (or `usePrimitives()`) | 2.1 KB |
| Wide and dashed lines (with their shadows) | `lineMaterial({ lineWidth })`, `lineMaterial({ dashSize })` (or `useWideLines()`) | 3.1 KB |
| Keyframe animation and skinned or morphed meshes | `AnimationMixer`, `useMeshDeformation()` | 10.6 KB |
| True/false and text properties, Bezier curves | `booleanProperty()`, `textProperty()`, `textTrack()`, `bezierInterpolant()` | 0.7 KB, next to animation |
| Clip tools | `subclip()`, `smoothTrack()`, `retargetClip()`, `groupClip()` | 1.4 KB, next to animation |
| Clip utilities | `optimizeClip()`, `trimClip()`, `validateClip()`, `resetDuration()`, `findClip()`, `createMorphSequenceClip()` | 1.9 KB, next to animation |
| Clip timing | `shiftClip()`, `scaleClip()` | 0.2 KB, next to animation |
| Clips from morph target names | `createMorphSequenceClips()` | 0.7 KB, next to animation |
| Clips as Three.js JSON | `clipToJSON()`, `clipFromJSON()` | 3.0 KB, next to animation |
| Three.js's old JSON animations | `clipJSONFromLegacy()` | 0.3 KB, next to `clipFromJSON()` |
| Motion of its own for every body | `embody()` | 2.5 KB, next to animation |
| Skeleton helper | `createSkeletonHelper()` | 1.1 KB, next to animation |
| glTF loading | `loadGLB()`, `loadGLTF()` (decoders and the code for points and refraction load on demand) | 24.5 KB, and on demand 6.7 KB (Draco), 10.5 KB (KTX2), 2.8 KB (meshopt), 3.1 KB (transmission), 1.7 KB (points), 3.7 KB (PNG and JPEG outside the browser), 8.0 KB (WebP outside the browser) and 38.3 KB (AVIF outside the browser, plus 11.7 KB for files with layers or without a still picture, 8.0 KB for quantizer matrices, 4.8 KB for film grain or super-resolution and 1.9 KB for HDR and wide-gamut colors) |
| KTX2 video | `createKTX2Video()` | 0.9 KB, next to glTF loading |
| Draco and KTX2 decoding in Web Workers | `createDracoDecoder()`, `createBasisTranscoder()` | 2.3 KB, next to glTF loading |
| Three.js scene import (including image-backed textures, cameras, skins, morph targets, lines, points and sprites) | `importThreeScene()` | 28.6 KB, and on demand 10.0 KB (rect area lights and their table), 3.1 KB (transmission) and 0.7 KB (video), including the map code, the point and wide-line code, and the fog, clipping and tone-mapping code it installs at once |
| Three.js animation clips | `importThreeAnimations()` | 5.3 KB, next to scene import and animation |

Until you opt in, the renderer warns once and leaves the feature out: VSM falls back to `pcf-soft`, and background textures aren't drawn. The importers opt in for you. Features that load on demand need no opt-in, and the renderer gives no warning while their code loads. Sizes are what an app loads up front, measured with esbuild with code splitting, as most bundlers do by default; on-demand chunks are listed separately. `npm run audit:sizes` measures each row: the cube app with the feature, minus the cube app alone. `npm test` builds example apps and checks that unused shading models, every `use…()` opt-in, prefiltering, animation, the clip tools, clip timing, morph-sequence clips, old-format JSON, Bezier curves and skeleton helper, and the Three.js clip importer are absent from bundles that don't use them. It also checks that the on-demand map code, the glTF decoders and glTF's point code are never loaded up front, that the point and sprite code, and the wide-line code, ship only with apps that draw them, and that the Three.js importer installs the map code synchronously.

## Modules

Import from a subpath to pull in only that subsystem, or from the root `ather3d` for all of them.

| Import | Contents |
| --- | --- |
| `ather3d` | Everything below except `interop-three` |
| `ather3d/math` | `Vec3`/`Quat`/`Mat4`, `[0, 1]` and reverse-Z projections, AABB, frustum, `composeInstanceMatrices` |
| `ather3d/core` | `ResourceRegistry`, `ResourceHandle`, `SceneNode`, `SceneGraph`, light attachments, material factories (`lambertMaterial`, `phongMaterial`, `toonMaterial`, `matcapMaterial`, `physicalMaterial`, `customMaterial`, …) |
| `ather3d/hal` | `GraphicsBackend` contract (including `compressedTextureFormats`), `WebGPUBackend`, `WebGL2Backend`, `HeadlessMockBackend` |
| `ather3d/shading` | Typed `MaterialGraph` AST and custom-graph ops, `sampleTexture`, the Unlit / Lambert / Phong / Toon / Matcap / PBR / Physical / Skin shading models, `compileToWGSL`, `compileToGLSL300`, `FRAME_LAYOUT`, `useFog`, `useClippingPlanes`, `useToneMapping`, `useRectAreaLights`, `useCubeMaps`, `useExtraMaps` (optional: awaits the on-demand map code) |
| `ather3d/spatial` | `MeshBVH`, `Raycaster` (triangles, lines, points and sprites), `raycastSprite` |
| `ather3d/shapes` | `createPlaneGeometry`, `createDiscGeometry`, `createCylinderGeometry`, `createConeGeometry`, `createTorusGeometry`, `createCapsuleGeometry`, `createLatheGeometry` (`createBoxGeometry` and `createSphereGeometry` are in `ather3d/renderer`) |
| `ather3d/primitives` | `lineGeometry`, `lineIndices`, `pointsGeometry`, `spriteGeometry`, `lineMaterial`, `pointsMaterial`, `spriteMaterial`, `usePrimitives`, `useWideLines` |
| `ather3d/renderer` | `Renderer` (shadow-atlas passes + main pass, any number of lights and shadows (optional `maxLights` and `maxShadowTiles` budgets), `shadowType`, `meshDeformation`; `toneMapping`, `toneMappingExposure` and `clippingPlanes` properties), `createRenderTarget`, `renderToTarget`, `useVSMShadows`, `useShadowMapSizes` (per-light `shadow.mapSize`, with `packShadowTiles`), `useCascadedShadows` (`shadow.cascades`), `useDeferredLighting`, `useBackgroundTextures`, `useRefraction`, `createLiveTexture`, `createAnimatedAVIF`, box/sphere geometry, `uploadGeometry`, `uploadTexture`, `registerMaterial`, `prefilterEnvironment` (PMREM-style cube environments), `lightProbeFromEnvironment` (light-probe coefficients), `bakeReflectionProbes` and `updateReflectionProbes` (reflection-probe captures), `decodeRGBE` (`.hdr` images), `decodeEXR` (OpenEXR images), `useEXRZstd`, `useEXRHTJ2K` |
| `ather3d/postprocessing` | `PostProcessor` (HDR/LDR ping-pong pipeline) and tree-shakeable passes: `ssaoPass`, `ssrPass`, `depthOfFieldPass`, `motionBlurPass`, `taaPass`, `outlinePass`, `bloomPass`, `toneMapPass`, `smaaPass`, `fxaaPass`, `vignettePass`, `colorGradePass`, `shaderPass`; `drawDepthQuad` for your own |
| `ather3d/xr` | `WebXRManager` (stereo multi-view `renderXR`, session & input events, controller `SceneNode` pose sync), `xrProjectionToClipSpace` |
| `ather3d/controls` | `OrbitController` (damping, `prefers-reduced-motion`), `panZoom`, `FlyController`, `dragNodes`, `TransformGizmo`, `pointerRay` |
| `ather3d/optimize` | `batchMeshes`, `LODs`, `addAutoLOD`, `simplifyGeometry` |
| `ather3d/obj` | `loadOBJ`, `buildOBJ`, `parseOBJ`, `parseMTL` |
| `ather3d/stl` | `loadSTL`, `parseSTL` |
| `ather3d/animation` | `AnimationMixer` (fades, crossfades, additive blending, `repetitions`, `setTime`, `uncacheClip`/`uncacheRoot`, `loop`/`finished` events, `mixer.timeScale`, `existingAction`), `AnimationAction` (`syncWith`, `halt`, `warp`, `setDuration`, effective weight and time scale), `scalarProperty`/`vectorProperty` arbitrary property tracks, `booleanProperty`/`textProperty`/`textTrack` true/false and text tracks, `Interpolant` (your own interpolation) and `bezierInterpolant`, `makeClipAdditive`, `subclip`, `smoothTrack` (smooth curves), `retargetClip` / `groupClip` (one clip on many copies), `embody` (a body's own way of moving), `optimizeClip` / `trimClip` / `validateClip` / `resetDuration` / `findClip` / `createMorphSequenceClip` / `createMorphSequenceClips`, `shiftClip` / `scaleClip` / `shiftTrack` / `scaleTrack`, `clipToJSON` / `clipFromJSON` (Three.js's clip JSON) and `clipJSONFromLegacy` (its old model format), `morphColors`, `createSkeletonHelper`, `useMeshDeformation` (GPU deformation with a CPU fallback), and `computeSkinMatrices` / `deformGeometry` |
| `ather3d/gltf` | `loadGLB` / `loadGLTF` scene loaders (skins, morph targets, vertex colors, animations, lights and the extensions above, with `decodeDraco` / `transcodeBasis` hooks and the `createDracoDecoder` / `createBasisTranscoder` helpers that fill them), `createKTX2Video` and the low-level `parseGLB` container parser (all `AbortSignal`-aware) |
| `ather3d/interop-three` | Opt-in, zero-copy import of any object *shaped like* a Three.js scene: meshes (`uv` to `uv3`), textures and `CubeTexture`s, from pixel data or from images (`<img>`, `ImageBitmap`, canvas or `VideoFrame`, read back through a 2D canvas, and playing `<video>`s; `await whenThreeImagesReady(scene)` first so they have loaded), honoring `flipY` and `anisotropy` (`importThreeTexture`; a custom `resolveTexture` returns images as decoded and the importer flips their UVs for `flipY`), the Basic / Lambert / Phong / Toon / Matcap / Standard / Physical materials (including `alphaMap`, `lightMap`, `bumpMap`, `displacementMap`, separate `roughnessMap`/`metalnessMap`, `specularMap`, `specularIntensityMap`/`specularColorMap`, `gradientMap`, `matcap`, `envMap`, physical maps, UV transforms (`offset`, `repeat`, `rotation`, `center`, or the explicit `matrix` Three.js's glTF loader sets) and `channel`s, `normalMapType`, and Basic / Lambert / Phong `combine`, `reflectivity`, `refractionRatio` and refraction-mapped `envMap`s; it installs the map shader code at once, so imported maps show from the first frame), `Scene.environment`, `Scene.background` (a color, a texture or a cube texture, with `backgroundIntensity`, `backgroundBlurriness`, `backgroundRotation`, and a screen image's UV transform and orientation), the five light kinds, a `SpotLight`'s `map` (`importThreeScene()`, installing `useLightCookies()`), `RectAreaLight`s (installing `useRectAreaLights()`), `LightProbe`s, perspective and orthographic cameras, vertex colors, skinned meshes (attached or detached) and morph targets (whole-shape or offset, with vertex colors and names), `Scene.fog` and materials' clipping and tone-mapping settings, and, through `importThreeAnimations()`, animation clips; `importThreeRendererSettings()` copies a `WebGLRenderer`'s tone mapping, exposure and clipping planes. It uses structural typing only and never imports `three`. |

The package ships ES2024 JavaScript and `.d.ts` typings with source maps, and works with any ESM bundler or with Node ≥ 20.

## Performance

| | ather3d |
| --- | ---: |
| Shadowed PBR cube bundle | 86.6 KB minified, 29.1 KB gzipped |
| Draw 5,000 separate moving meshes with 50 materials, main-thread time per frame | ~2.1 ms (WebGL 2), ~2.3 ms (WebGPU) |
| The same with `batchMeshes()`, each mesh its own color | ~0.8 ms |
| Raycast on a 100k-triangle mesh (SAH BVH), per ray | ~0.9 µs |
| BVH build for a 100k-triangle mesh | ~43 ms |
| Update a 10,001-node scene with 10 moved nodes (12 nodes visited) | ~0.004 ms |

Timings are medians and vary by roughly ±20% between runs. For how these compare with Three.js, see [PEER_COMPARISON.md](PEER_COMPARISON.md).

## Not supported yet

- FBX, USD, Collada, PLY and other formats, and exporters of any kind
- Trackball and arcball cameras
- Positional audio, 3D textures, and compute shaders of your own
- Global illumination, god rays, lens flares and film grain as ready-made effects
- Extruded outlines, tubes along a path, text and polyhedra as ready-made shapes
- Outside the browser, AVIF images with an ICC profile made of lookup tables, or for gray only, are read as sRGB (profiles of curves and a matrix, the usual kind, are converted)

## Agent devtools (MCP + CodeMode)

This repository also contains companion packages that let AI agents inspect, profile and edit a live scene through the Model Context Protocol:
- **`@ather3d/mcp`**: an MCP server (stdio and HTTP).
- **`@ather3d/codemode`**: sandboxed script execution.
- **`@ather3d/devtools-bridge`**: a dev-only scene bridge.

They are separate packages on npm, so they never add bytes or dependencies to `ather3d` itself. Install them as dev dependencies:

```bash
npm install --save-dev @ather3d/mcp @ather3d/devtools-bridge @ather3d/codemode
```

See [`DEVTOOLS_MCP_CODEMODE.md`](DEVTOOLS_MCP_CODEMODE.md) for setup, and [`packages/mcp/README.md`](packages/mcp/README.md) for registering the server with an MCP client.

## Testing and the local demo

`npm test` runs on a mock backend that never compiles shaders. Run `npm run check:gpu` after changing shaders, lighting or the backends: it opens headless Chrome with WebGPU enabled, compiles every shader variant on both backends, renders light and shadow test scenes and checks their pixels. It also checks that GPU mesh deformation matches the CPU path pixel for pixel (with 4, 8 and 12 joints per vertex), survives a lost WebGL context, and costs less main-thread time, and it prints the timings. Glass must show exactly what is behind it when thin, bend it when thick and blur it when rough, and panes must show through one another as deep as asked; canvases, playing videos and Three.js `VideoTexture`s must show their latest frame the right way up; and the built-in Draco, Basis and JPEG decoders must match their references in Web Workers. KTX2 videos and animated AVIF files must show the right frame at each time, WebP and AVIF textures must load from glTF files, and built-in materials must take each cube face's color and cut-out. It draws BC7, ETC2 and ASTC textures, whichever the device supports, and checks them against the same color uncompressed. Each physical-material texture map is drawn against a texel that switches its feature off, so a map the shader ignores fails. VSM shadows are checked for edge width against the blur radius, for light bleeding where shadows overlap, for a blocker that moved, and for every light kind in the atlas. Point-light shadows (PCF and VSM) are checked across the seams between cube faces. Bump, displacement, light, alpha, roughness, metalness and specular maps each get a scene in which the map must change the pixels, alpha-tested and displaced casters must cast their silhouette (with PCF and VSM shadows, and through `TEXCOORD_1`), a double-sided plane facing the light must cast a shadow and a single-sided one must not (mirrored or not), back faces of double-sided meshes must flip their normal, normal map and bump, mirrored meshes must keep their front faces, object-space normal maps must turn with their mesh and its instances, `envMapCombine` must multiply, mix and add by its weight and refract into what lies behind, a texture seen edge-on must stay sharp with anisotropy and blur without it, and color, sky, cube and screen backgrounds must face, turn, dim, move and blur as set (with or without mipmaps), imported texture transforms must land on the right texels, and environment maps are checked for mirror and rough reflections, rotation, diffuse light on non-metals and unlit reflections. Light probes made from an environment are checked for taking the sky's color rather than the ground's, on Lambert and PBR surfaces, and an even probe must light like ambient light of its color. Local probes must light the tiles near them in place of the scene-wide probe and leave a tile outside them to it, light one long mesh red at one end, blue at the other and gray between, fading per pixel, and average where they overlap. Reflection probes must show a mirror floor the ceiling they captured (then hid), the right way round on both axes and box-projected to where it was, fade out past their box, blur on a rough floor, show `scene.environment` where the capture saw nothing, and normalize where two overlap; a one-sided shell around the probe checks that captures wind their faces right. They must also reflect the same from 8-bit captures, turn and scale with their node, read their own cell whether captures share a layer or not, show a mirror ceiling's reflection of the floor after a second bounce or an update (and not before), follow a changed scene when live, show up when added after the bake, and capture themselves again after a lost WebGL context. `TEXCOORD_2` to `TEXCOORD_11`, toon gradient maps and matcaps (one color per view-space quadrant) each get a scene too. Cube textures are checked face by face, and `prefilterEnvironment()` is checked on the GPU and the CPU for mirror, rotated, rough-metal, dielectric and Lambert lighting against the expected colors, and for agreement between the two paths; a GPU-made cube must come back after a lost WebGL context. It needs Chrome or Chromium (set `CHROME_PATH` to choose one) and a GPU, so it is not part of `npm test`.

The same checks run in any browser on the demo site's **[device test](https://xe3110.github.io/ather3d/device-test/)** page (`/device-test/`): open it on a phone, tablet or another computer to see what passes there, with a report to copy or open as a GitHub issue. Nothing is sent by itself. `?run=both`, `?run=webgpu` or `?run=webgl2` starts right away. If a run is cut short (a phone can close a tab that uses too much memory), the page says at which check. Without a GPU, `npm run check:gpu:software` runs the check on Chrome's software renderer, which takes several minutes.

To see the browser demo locally, run `npm run build:site` and serve `dist/site/` over HTTP (for example `python3 -m http.server -d dist/site`). The showcase is at `/`, the meadow at `/nature/`, lines, points and sprites at `/primitives/`, basic shapes and controls at `/shapes/`, batching and levels of detail at `/large-scenes/`, fog, clipping, tone mapping, render targets, post-processing and WebXR at `/rendering/`, the device test at `/device-test/`, and each animation demo at `/animation/<id>/`: `three-import`, `object-group`, `subclip`, `skeleton-helper`, `smooth` and `clip-tools` (the ids are in `examples/routes.ts`). Add `?backend=webgl2` to force WebGL 2. The site has a page at each route, and a `404.html` that names an unknown demo. The GitHub Pages workflow deploys the site on every push to `main`. Alternatively, run `npm run build:demo`, serve the repository root, and open `/examples/browser-demo.html`. That page has no route paths, so pick a demo with `?demo=<id>`.
