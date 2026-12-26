<img src="assets/logo.svg" alt="ather3d logo" width="88" />

# ather3d

**[Live demo](https://xe3110.github.io/ather3d/)**: WebGPU in your browser, with a one-click switch to WebGL 2. [Lines, points and sprites](https://xe3110.github.io/ather3d/primitives/) (wide, dashed and world-unit lines, instanced point clouds, sprites, their shadows, a morphing line, and click to pick) has a page, and so does each animation feature, with buttons to try it:
[Three.js import](https://xe3110.github.io/ather3d/animation/three-import/) (skins, morph targets, clips, textures, perspective and orthographic cameras, Euler rotations, true/false and text tracks, Bezier and custom interpolants) ·
[object group](https://xe3110.github.io/ather3d/animation/object-group/) ·
[subclip](https://xe3110.github.io/ather3d/animation/subclip/) ·
[skeleton helper](https://xe3110.github.io/ather3d/animation/skeleton-helper/) ·
[smooth curves](https://xe3110.github.io/ather3d/animation/smooth/) ·
[clip tools & JSON](https://xe3110.github.io/ather3d/animation/clip-tools/).

A strictly typed 3D engine for the web, written in TypeScript and designed for WebGPU first. **You ship only what you use:** every shading model, map type, shadow filter, loader and importer past a lit, shadowed cube is a separate import or a one-line opt-in, and everything you don't use is tree-shaken out of your bundle. It has **zero runtime dependencies**, and a shadowed PBR cube bundles to **75.5 KB minified, 24.8 KB gzipped**. See [Tree-shaking](#tree-shaking) for what each feature adds.

```bash
npm install ather3d
```

> **Status: early `0.x` engine.** It renders in the browser with WebGPU or WebGL 2: seven material models, five kinds of light with shadows, skinned and morphed meshes with keyframe animation, textures with mipmaps, instancing, and automatic recovery from GPU device or context loss. It also loads glTF 2.0 scenes (`.glb` and `.gltf`). A headless backend runs the same renderer in Node for tests, SSR and tooling. The API may still change between `0.x` releases.

## Why ather3d

- **Ship only what you use.** Features cost bytes only in apps that use them. A build check proves each opt-in tree-shakes out; see [Tree-shaking](#tree-shaking).
- **No leaked GPU memory.** Every geometry, material and buffer is a reference-counted `ResourceHandle` that supports `using` / `Symbol.dispose`. Shared assets survive until their last user lets go, and you can set byte budgets and get leak warnings.
- **Fast scene updates.** Changes mark only the path from the edited node up to the root. Updating the scene costs time proportional to what changed, not to the size of the scene.
- **64-bit layer masks.** Layers are `bigint` values, so they don't wrap around at bit 32.
- **Fast raycasting built in.** A flat-array SAH BVH gives sub-millisecond raycasts against 100k-triangle meshes, and it is instance-aware.
- **One material & shader system, two outputs.** Unlit, Lambert, Blinn-Phong, Toon (quantized steps or a gradient map, plus a Fresnel rim), Matcap, PBR, Physical (clearcoat, sheen, IOR, dielectric specular, iridescence, anisotropy, transmission, Beer-Lambert volume absorption, and chromatic dispersion, with all 12 extension texture maps), and typed custom shader graphs all compile to both WGSL and GLSL 300 es. There is no WebGL-only `ShaderMaterial` / `onBeforeCompile` split. Custom graphs take per-material values through one `vec4` (`customParams()`). Physical transmission refracts direct lights analytically (with volume attenuation and RGB dispersion) and alpha-blends over the scene rather than copying a background refraction buffer; iridescence is an angle- and thickness-dependent color tint rather than a full thin-film matrix.
- **Seven kinds of light.** Directional, point, spot, ambient and hemisphere lights, light probes (scene-wide, or local ones blended per pixel by distance) and box-projected reflection probes, with up to 8 directional, point and spot lights per frame. Directional, spot and point lights can all cast shadows, several at once, with `basic`, `pcf`, `pcf-soft` or `vsm` (variance shadow map) filtering.
- **Image-based lighting without a dependency.** Equirectangular or cube environments, prefiltered into GGX reflection mips and spherical-harmonic irradiance on the GPU (with a CPU fallback), light probes made from them, reflection probes captured from the scene itself, and built-in `.hdr` and OpenEXR (`.exr`) decoders.
- **GPU instancing.** One draw call per pass renders N copies of a mesh.
- **Skinning, morph targets and animation.** glTF skins, morph targets (positions, normals and vertex colors) and animation clips load and play through an `AnimationMixer` with step, linear and cubic-spline keyframes. Apps that never animate don't bundle any of it.
- **Explicit backends.** You choose `webgpu`, `webgl2` or `headless`. There are no silent fallbacks. Both GPU backends rebuild their resources automatically after a device or context loss.
- **glTF 2.0 loading.** `loadGLB` / `loadGLTF` build a ref-counted scene with PBR materials and textures, and can be cancelled with an `AbortSignal`. They read lights, the common material extensions, quantized and meshopt-compressed meshes, and, with a decoder you supply, Draco meshes and KTX2 / Basis Universal textures.

## Quick start

```ts
import { SceneGraph, SceneNode } from 'ather3d/core';
import { HeadlessMockBackend } from 'ather3d/hal';
import { Renderer, createBoxGeometry, registerMaterial, uploadGeometry } from 'ather3d/renderer';

using renderer = new Renderer({ backend: new HeadlessMockBackend() });
await renderer.init();

using scene = new SceneGraph();
using geometry = uploadGeometry(scene, renderer, 'Cube', createBoxGeometry(1));
using material = registerMaterial(scene, 'CubePBR', {
	baseColor: [0.22, 0.56, 0.96, 1], // linear RGBA
	metallic: 0.25,
	roughness: 0.4,
	castsShadow: true,
});

scene.add(new SceneNode({ name: 'Cube', attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true } }));
scene.add(new SceneNode({ name: 'Sun', position: [5, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true } }));

const camera = new SceneNode({
	name: 'Camera',
	position: [0, 2, 6],
	attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true },
});
scene.add(camera);

const stats = renderer.render(scene, camera, 16 / 9);
console.log(stats.drawCalls, stats.shadowDrawCalls, stats.triangles); // 1 1 12
// Leaving the scope disposes material, geometry, scene and renderer in reverse order.
```

`using` needs TypeScript ≥ 5.2, or any bundler that supports explicit resource management. Without it, call `.dispose()` / `.release()` yourself.

For an orthographic camera, add `ortho` to the camera attachment: `ortho: { halfHeight: 5 }` shows 10 units top to bottom, and as wide as the canvas's aspect, so it never stretches; or `ortho: { left, right, top, bottom, zoom }`, a fixed box as Three.js's `OrthographicCamera` has, which `zoom` shrinks about its center. `near` and `far` work as for a perspective camera, with reverse Z too. Lighting and reflections use the camera's one view direction everywhere, as an orthographic view should.

### Rendering in a browser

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
// ...build the scene as in Quick start...

const orbit = new OrbitController(camera, canvas, { radius: 6 });
const frame = () => {
	orbit.update();
	renderer.render(scene, camera, canvas.width / canvas.height);
	requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
```

If the GPU device is lost (a driver reset, for example), `WebGPUBackend` requests a new device and rebuilds every buffer, texture, shader and pipeline. `WebGL2Backend` does the same when the browser restores the context. Pass `autoRecover: false` to `WebGPUBackend` to handle recovery yourself with `onDeviceLost()` and `recoverFromDeviceLoss()`.

### Loading glTF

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

The loaded root node is added to `scene`, and disposing the result releases its geometries, materials and textures. Skins, morph targets (with their names, from `mesh.extras.targetNames`), `COLOR_0` vertex colors, `TEXCOORD_0` to `TEXCOORD_3` UVs and animation clips load too (`loaded.skins`, `loaded.animations`); see [Animation](#animation). Base-color, emissive, sheen-color and specular-color textures are sampled as sRGB; metallic-roughness, normal, occlusion and physical scalar/vector maps as linear data. Packed textures shared across slots (such as occlusion-roughness-metallic, clearcoat R+G, sheen RGB+A or specular RGB+A) are uploaded once. Images can be embedded, data URIs or external files. Every primitive mode loads: triangle strips and fans are triangulated, line strips and loops become segments, and `POINTS` draw as one-pixel points (as glTF asks, and as Three.js's loader draws them), unlit with the material's base color, texture and alpha; their code loads on demand, only for files that have points. Indexed points are put in index order, which drops their skin and morph targets, with a warning.

#### glTF extensions

| Extension | What loads |
| --- | --- |
| `KHR_lights_punctual` | Directional, point and spot lights, in `loaded.lights`. The units match ather3d's (lux for directional, candela for point and spot), and the lights shine along their node's −Z axis, so they follow its rotation. Spot cones become `angle` and `penumbra`. glTF has no shadow setting, so they don't cast shadows; pass `lights: false` to skip them. |
| `KHR_materials_clearcoat`, `_sheen`, `_ior`, `_transmission`, `_specular`, `_iridescence`, `_volume`, `_anisotropy`, `_dispersion` | The material moves to the `physical` model with every extension's factors and texture maps (`clearcoatTexture`, `clearcoatRoughnessTexture`, `clearcoatNormalTexture`, `sheenColorTexture`, `sheenRoughnessTexture`, `transmissionTexture`, `specularTexture`, `specularColorTexture`, `iridescenceTexture`, `iridescenceThicknessTexture`, `thicknessTexture`, `anisotropyTexture`). |
| `KHR_materials_unlit`, `KHR_materials_emissive_strength` | The `unlit` model, and an emissive factor scaled by the strength. |
| `KHR_texture_transform` | Per-slot UV `offset`, `rotation`, `scale` and `texCoord` override (`TEXCOORD_0` to `TEXCOORD_3`) on any core or extension texture. Identical transform matrices on a material share one uniform slot. |
| `KHR_mesh_quantization` | Positions, normals, UVs, weights and animation data stored as 8- or 16-bit integers. |
| `EXT_meshopt_compression`, `KHR_meshopt_compression` | Built in, with no dependency: meshoptimizer's vertex codecs (v0 and v1), index codecs (triangles and index sequences), and octahedral, quaternion, exponential and YCoCg `COLOR` filters, checked against the reference decoder. Its 2.8 KB gzipped are fetched on demand, only when a file uses it. |
| `KHR_draco_mesh_compression` | With your Draco decoder as `decodeDraco`; see below. |
| `KHR_texture_basisu` (KTX2) | With your Basis Universal transcoder as `transcodeBasis`; see below. Textures upload as BC7, ASTC or ETC2, whichever the device can sample, or as RGBA when it can sample none. |

If a file requires an extension the loader can't read, loading fails with an error that names it. Optional extensions it doesn't read are skipped with a warning, and a `texCoord` past `TEXCOORD_3` falls back to `TEXCOORD_0` with a warning. Warnings go to `onWarning` (default `console.warn`) and are kept in `loaded.warnings`.

ather3d bundles no Draco decoder or Basis transcoder, because they are large WebAssembly libraries. Pass your own and the loader calls it for each compressed mesh or texture. A file with an uncompressed fallback loads without one. Hooks for Google's Draco decoder (the `draco3d` package or its browser build) and for Binomial's Basis transcoder (`basis_transcoder.js` + `.wasm` from the `basis_universal` repository), with `draco` and `basis` as their initialized modules:

```ts
import { loadGLB, type DracoAttributeRequest, type DracoMeshData, type KTX2Info } from 'ather3d/gltf';
import type { CompressedTextureFormat, TextureData } from 'ather3d';

const ARRAYS = { Float32Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Uint32Array };
function decodeDraco(data: Uint8Array, attributes: Readonly<Record<string, DracoAttributeRequest>>): DracoMeshData {
	const DRACO_TYPES = { Float32Array: draco.DT_FLOAT32, Int8Array: draco.DT_INT8, Uint8Array: draco.DT_UINT8, Int16Array: draco.DT_INT16, Uint16Array: draco.DT_UINT16, Uint32Array: draco.DT_UINT32 };
	const decoder = new draco.Decoder();
	const mesh = new draco.Mesh();
	try {
		const status = decoder.DecodeArrayToMesh(data, data.byteLength, mesh);
		if (!status.ok()) throw new Error(status.error_msg());
		const out: Record<string, DracoMeshData['attributes'][string]> = {};
		for (const [name, { id, type, itemSize }] of Object.entries(attributes)) {
			const Arr = ARRAYS[type];
			const count = mesh.num_points() * itemSize;
			const ptr = draco._malloc(count * Arr.BYTES_PER_ELEMENT);
			decoder.GetAttributeDataArrayForAllPoints(mesh, decoder.GetAttributeByUniqueId(mesh, id), DRACO_TYPES[type], count * Arr.BYTES_PER_ELEMENT, ptr);
			out[name] = new Arr(draco.HEAPF32.buffer, ptr, count).slice();
			draco._free(ptr);
		}
		const n = mesh.num_faces() * 3;
		const ptr = draco._malloc(n * 4);
		decoder.GetTrianglesUInt32Array(mesh, n * 4, ptr);
		const indices = new Uint32Array(draco.HEAPF32.buffer, ptr, n).slice();
		draco._free(ptr);
		return { indices, attributes: out };
	} finally {
		draco.destroy(mesh);
		draco.destroy(decoder);
	}
}

const BASIS_FORMAT: Partial<Record<CompressedTextureFormat, number>> = { 'bc7-rgba-unorm': 6, 'astc-4x4-unorm': 10, 'etc2-rgba8unorm': 1 };
function transcodeBasis(ktx2: Uint8Array, info: KTX2Info, formats: readonly CompressedTextureFormat[]): TextureData {
	const file = new basis.KTX2File(ktx2);
	try {
		if (!file.isValid() || !file.startTranscoding()) throw new Error('invalid KTX2 file');
		const format = formats[0]; // best format the device can sample, if any
		const target = format ? BASIS_FORMAT[format]! : 13; // 13: RGBA32
		const levels: Uint8Array[] = [];
		for (let level = 0; level < info.levels; level++) {
			const dst = new Uint8Array(file.getImageTranscodedSizeInBytes(level, 0, 0, target));
			if (!file.transcodeImage(dst, level, 0, 0, target, 0, -1, -1)) throw new Error('transcoding failed');
			levels.push(dst);
		}
		return { width: info.width, height: info.height, format: format ?? 'rgba8unorm', data: levels[0]!, mipmaps: levels.slice(1) };
	} finally {
		file.close();
		file.delete();
	}
}

using model = await loadGLB(glb, scene, renderer, { decodeDraco, transcodeBasis });
```

The loader picks the sRGB or linear form of the returned format for each use, as it does for PNG and JPEG textures. `info` gives the KTX2 file's size, mip levels, codec (ETC1S or UASTC), alpha and color space. The KTX2 reader is fetched on demand too (0.5 KB gzipped).

### Instancing

```ts
import { composeInstanceMatrices } from 'ather3d/math';

const grid = composeInstanceMatrices(
	Array.from({ length: 100 }, (_, i) => ({ position: [(i % 10) * 1.5, 0, Math.floor(i / 10) * 1.5] as [number, number, number] })),
);
scene.add(new SceneNode({ name: 'Grid', attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true, instances: grid } }));
// 100 cubes → 1 main-pass draw call + 1 shadow draw call
```

### Materials

Each factory returns material data for `registerMaterial`. Only the shading models you call are bundled.

```ts
import { customMaterial, lambertMaterial, matcapMaterial, phongMaterial, physicalMaterial, toonMaterial } from 'ather3d/core';
import { customParams, f32, swizzle1, uv, vec3FromScalars, vec4FromVec3 } from 'ather3d/shading';

registerMaterial(scene, 'Matte', lambertMaterial({ baseColor: [0.8, 0.3, 0.2, 1] }));
registerMaterial(scene, 'Glossy', phongMaterial({ baseColor: [0.1, 0.6, 0.4, 1], shininess: 96 }));
registerMaterial(scene, 'Cel', toonMaterial({ baseColor: [1, 0.5, 0.4, 1], toonSteps: 4, rimStrength: 0.5 }));
registerMaterial(scene, 'Clay', matcapMaterial({ matcapTexture: clayMatcap })); // no lights: color by view-space normal
registerMaterial(scene, 'Glass', physicalMaterial({ roughness: 0.05, transmission: 0.9, clearcoat: 1 }));

// A custom shader graph compiles to both WGSL and GLSL. customParams() reads the material's 4 values.
const wave = vec4FromVec3(vec3FromScalars(swizzle1(uv(), 'x'), swizzle1(customParams(), 'x'), f32(0.5)), f32(1));
registerMaterial(scene, 'Wave', customMaterial({ kind: 'graph', key: 'wave', color: wave }, { customParams: [0.8, 0, 0, 0] }));
```

`unlitMaterial` and `pbrMaterial` work the same way. With `doubleSided: true` both faces are drawn, and back faces flip their normal (with their normal, bump and clearcoat-normal maps), as glTF and Three.js require. Mirrored meshes (an odd number of negative scales in the world matrix) keep their front faces and shadows, as in Three.js. Instead of `toonSteps`, `toonMaterial` takes a `gradientTexture` (Three.js `gradientMap`): its red channel along `u = N·L × 0.5 + 0.5` sets the light band, so use `nearest` filtering for hard steps. `matcapMaterial` reads `matcapTexture` (sRGB) by the view-space normal, like Three.js `MeshMatcapMaterial`; normal, bump, displacement and alpha maps apply, and without a texture it shows a gray ramp.

**Vertex colors:** a geometry's `colors` (linear RGBA, 4 floats a vertex) multiply the base color in every model when the material has `vertexColors: true`, as Three.js's `material.vertexColors` does. A mesh without colors draws as if they were white, so one material can serve meshes with and without them. Morph targets can carry `colors` offsets, which blend in with the weights (worked out on the CPU, only in frames whose weights changed). The glTF loader reads `COLOR_0` (RGB or RGBA, float or normalized integers) and morph targets' `COLOR_0`, and sets `vertexColors` on the materials those primitives use. Shadows and raw custom shaders ignore vertex colors, as Three.js's depth materials do.

Texture maps:
- **Normal and bump maps:** `normalTexture` (`normalScale`, `normalSignY: -1` for DirectX-style maps) and `bumpTexture` (`bumpScale`, world-space height-field gradient; composes with `normalTexture` when both are set) work in every lit model. Tangents are computed in the shader from screen-space derivatives, so meshes need no tangent attribute, and skinned or morphed meshes work too. `normalMapType: 'object'` reads the map as object-space normals (Three.js `ObjectSpaceNormalMap`), turned into world space by the mesh's and each instance's transform; `normalScale` and `normalSignY` don't apply to it.
- **Vertex displacement maps** (`displacementTexture`, `displacementScale`, `displacementBias`) offset vertices along their normal in the vertex shader (`pos + N * (R * scale + bias)`) on every non-custom model.
- **Alpha maps** (`alphaTexture`) multiply `baseColor` alpha by the texture's green channel (matching Three.js `alphaMap`) before `alphaCutoff` masking or alpha blending.
- **Occlusion and light maps:** `occlusionTexture` (`occlusionStrength`, red channel) darkens indirect lighting, while `lightMapTexture` (`lightMapIntensity`) adds baked diffuse irradiance (commonly paired with `textureTransforms: { lightMap: { texCoord: 1 } }`).
- **Drawing on top:** `depthTest: false` (Three.js `material.depthTest`) draws a mesh over everything, hidden by nothing, for gizmos, labels and helpers. Such meshes draw after all others, farthest first. `depthWrite` (Three.js `material.depthWrite`) sets whether a mesh hides what draws after it: by default opaque and masked meshes do and blended ones don't.
- **Emissive maps** (`emissiveTexture`) are multiplied by `emissiveFactor` (default black, so set a factor to see the map), including on unlit materials.
- **Metallic-roughness & Phong specular maps:** `pbrMaterial` and `physicalMaterial` accept the combined glTF `metallicRoughnessTexture` (G = roughness, B = metallic) as well as separate Three.js-style `roughnessTexture` (G) and `metalnessTexture` (B). `phongMaterial` accepts `specularTexture` (R channel scaling its Blinn-Phong highlight and specular environment reflection; on `unlitMaterial` and `lambertMaterial` it weights `envMapCombine`).
- **Environment maps & image-based lighting (IBL):** set `scene.environment` (`scene.environmentIntensity`, `scene.environmentRotation`) on `SceneGraph` or `envMapTexture` (`envMapIntensity`, `envMapRotation`) per material using an equirectangular 2D texture (8-bit sRGB or 16-bit float `rgba16float` HDR with automatic linear mipmaps) or a prefiltered cube from `prefilterEnvironment()` (see below). Lit models evaluate split-sum analytical `envBRDF` + roughness-driven mip reflections, diffuse sky irradiance, clearcoat reflections and transmissive environment refraction (with chromatic dispersion).
- **Three.js-style environment blending:** on `unlitMaterial`, `lambertMaterial` and `phongMaterial`, `envMapCombine` (Three.js `combine`) blends the environment into the shaded color instead of lighting with it: `'multiply'` tints it, `'mix'` fades to it and `'add'` adds it, weighted by `envMapReflectivity` (Three.js `reflectivity`) times the specular map's red channel. `envMapMode: 'refraction'` looks the environment up along the view ray refracted through the surface (Three.js `CubeRefractionMapping` / `EquirectangularRefractionMapping`, ratio `envMapRefractionRatio`, default `0.98`). The map is sampled sharp, and `envMapIntensity` doesn't apply, as in Three.js.
- **Anisotropic filtering:** `anisotropy` on a texture (Three.js `texture.anisotropy`, up to `renderer.backend.maxAnisotropy`: 16 on WebGPU, and on WebGL 2 with `EXT_texture_filter_anisotropic`) keeps it sharp at glancing angles. It needs linear filtering and mipmaps.
- **Physical extension maps & UV transforms:** `physicalMaterial` also accepts `clearcoatTexture`, `clearcoatRoughnessTexture`, `clearcoatNormalTexture` (`clearcoatNormalScale`), `sheenColorTexture`, `sheenRoughnessTexture`, `transmissionTexture`, `specularTexture` (`specularFactor`), `specularColorTexture`, `iridescenceTexture`, `iridescenceThicknessTexture` (`iridescenceThicknessRange`), `thicknessTexture` (`thickness`, `attenuationDistance`, `attenuationColor`), `anisotropyTexture` (`anisotropy`, `anisotropyRotation`), and `dispersion`. Any material can transform a slot's UVs or pick `TEXCOORD_1` to `TEXCOORD_3` (`geometry.uvs1` to `uvs3`) for it via `textureTransforms: { baseColor: { offset, rotation, scale, texCoord: 1 } }`. A mesh without the set a material reads gets zero UVs for it.

All of these maps work with no setup call. The shader code for bump, displacement, light and environment maps (including `scene.environment` and `envMapCombine`) and object-space normal maps (and for light and reflection probes) is in its own chunk of about 4.9 KB gzipped, which the renderer loads on demand. Your bundler splits it out of your app because the renderer reaches it through a dynamic `import()`, the same way the glTF loader reaches its meshopt and KTX2 decoders. The renderer starts the load the first time a material (or `scene.environment`) uses one of these maps or a scene has a light probe, draws without them until the code arrives, and draws them from the next frame on. An app that never uses these maps never loads the chunk, and the other maps are part of the core. `importThreeMaterial()` and `importThreeScene()` install the code at once, so imported scenes show their maps from the first frame.

To show these maps on the very first frame, as in a one-off render or a screenshot, await `useExtraMaps()` from `ather3d/shading` before rendering. It starts the same load and resolves when the code is in. If you render only on demand rather than in a loop, await it before your first render too.

```ts
import { useExtraMaps } from 'ather3d/shading';

scene.environment = sky; // equirectangular, e.g. an rgba16float HDR texture with generateMipmaps
await useExtraMaps(); // optional: only so that the first frame already shows the environment
```

Code splitting is on by default in Vite, Rollup, webpack and Parcel. With esbuild, pass `--splitting --format=esm`. Without splitting, the bundler inlines the chunk into your bundle: everything still works, but the app carries those 4.9 KB whether it uses the maps or not.

For sharper reflections and correct diffuse light, prefilter the environment into a cube, as Three.js's `PMREMGenerator` does. `prefilterEnvironment()` takes a 2:1 equirectangular texture or a cube texture (`cube: true`, six faces +X, −X, +Y, −Y, +Z, −Z) and returns an `rgba16float` cube: its mips hold GGX reflections from mirror to fully rough, then the diffuse irradiance from 9 spherical-harmonic terms. The GGX blur runs on the GPU (64 importance samples per texel) and falls back to the same math on the CPU when the device can't render to float textures, on the headless backend, or with `cpu: true`. `decodeRGBE()` reads Radiance `.hdr` files: flat, old-style and new-style run-length-encoded scanlines, in any of the eight orientations, and XYZE files (turned into linear sRGB). `decodeEXR()` reads OpenEXR files (see below). All of them are built in with no dependency, and each one tree-shakes out of apps that don't call it: `prefilterEnvironment()` costs about 4.3 KB gzipped, `decodeRGBE()` 1.0 KB and `decodeEXR()` 10.6 KB.

```ts
import { decodeRGBE, prefilterEnvironment } from 'ather3d/renderer';

const hdr = decodeRGBE(new Uint8Array(await (await fetch('/sky.hdr')).arrayBuffer()));
scene.environment = prefilterEnvironment(scene, renderer, 'sky', hdr); // face size from the source's detail (64–256, or 64–128 on the CPU), or { size }
```

After a device loss, a GPU-made cube is filtered again by itself, before the next frame draws: it keeps its source cube on the CPU in half floats for that, about as much memory as the result takes on the GPU (1 MB for a 128 cube, 4.2 MB for a 256 one). A CPU-made cube is restored like any texture. Three.js rebuilds neither. Cube textures are sampled only as environment maps and backgrounds.

`decodeEXR()` reads OpenEXR images, which Three.js reads with its `EXRLoader` add-on. It is synchronous and has its own zlib inflater, so it needs neither a dependency nor `DecompressionStream`:

- **Compressions:** OpenEXR's ten established ones: none, RLE, ZIPS, ZIP, PIZ, PXR24, B44, B44A, DWAA and DWAB. DWA files of version 1 work too, and so do DWA channels stored with zlib and several RLE channels in one file; Three.js refuses the first two and misreads the third.
- **The newest compressions,** each behind one call so that apps that don't read them don't carry them:
  - `useEXRZstd()` adds ZSTD, with its own Zstandard decoder (3.2 KB gzipped).
  - `useEXRHTJ2K()` adds HTJ2K256, HTJ2K32 and LJ2K, with its own High-Throughput JPEG 2000 decoder (9.0 KB gzipped). It reads LJ2K files from every OpenEXR version that wrote them, 3.5.1's too.
  - Before the call, such a file throws an error that names the call to make.
  - Lossless files decode exactly. Lossy LJ2K decodes to the very image a strict-math build of OpenEXR gives (the default on x86, and `-ffp-contract=off` elsewhere). An OpenEXR build that fuses multiply-adds, as clang does by default on Apple silicon, differs from that by one half-float step on about 0.2% of lossy samples.
- **Layouts:** scanline and tiled images, multi-part files (`{ part }`, by index or name), layers (`{ layer: 'left' }` for `left.R`, `left.G`, …), and half, float and uint channels.
- **Deep images:** each pixel's samples are sorted by depth and composited front to back.
- **Luminance-chroma images:** `Y`, `RY` and `BY`, usually at half resolution, are turned into RGB with the file's chromaticities, and their chroma is upsampled bilinearly. A lone `Y` becomes gray. Three.js misreads these.
- **What it returns:** an `rgba16float` texture of the display window, row 0 at the top. Past the data window it is transparent black (Three.js returns the data window, so an image whose two windows differ moves or comes out the wrong size).
  - A tiled image's levels become the GPU's mip chain, as `mipmaps`. Mip levels rounded down are used as they are. Ripmap levels shrunk equally both ways serve each mip, and an axis past its last level keeps its last one. Mip levels rounded up are resampled to the GPU's sizes, which halve rounding down. Three.js reads level 0 only.
  - `{ level }` reads any one level as the file stores it: `level: 2` for mip level 2, or `level: [2, 0]` for the ripmap level shrunk twice across and not at all down.
  - A cube environment (`envmap` cube) becomes a cube texture, its faces turned to the GPU's layout so that it lights a scene exactly as its lat-long version does.
- **Errors:** a damaged or cut-short file throws a clear error, and so does one too large to decode: more than 2^27 pixels, or a deep image with more than 2^27 samples. That cap is checked before anything is inflated, because a few hundred KB of compressed deep data can expand to gigabytes.

```ts
import { decodeEXR, prefilterEnvironment } from 'ather3d/renderer';

const exr = decodeEXR(new Uint8Array(await (await fetch('/studio.exr')).arrayBuffer()));
scene.environment = prefilterEnvironment(scene, renderer, 'studio', exr);
```

`scene.background` sets what is drawn behind the scene (Three.js `scene.background`): a linear RGB color, or a texture. A 2D texture is an equirectangular sky around the camera by default, or an image stretched over the view with `scene.backgroundMapping = 'screen'`; a cube texture is a sky. `backgroundIntensity`, `backgroundBlurriness` and `backgroundRotation` work as in Three.js. Blurriness (`0..1`) averages the sky over a cone up to 45° wide, so it works on any texture; a texture with mipmaps, such as one from `prefilterEnvironment()`, blurs more smoothly. A screen image takes `scene.backgroundTransform` (`offset`, `scale`, `rotation` or `matrix`, as on material textures; its UVs run from the top left). HDR and linear textures are tone mapped like the scene; sRGB ones and colors are shown as they are. Textures need one call to `useBackgroundTextures()` from `ather3d/renderer`; colors don't. Sky and cube backgrounds are sampled like environment maps, so they use the on-demand map code above: until it loads, the first frames show the clear color, unless you await `useExtraMaps()` first. Screen images don't wait for it. `importThreeScene()` reads all of these.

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
	emissiveFactor: [1, 1, 1],
}));
```

The material holds references to its textures, so you can release your own handles after `registerMaterial`. A custom shader can also be raw source, `{ kind: 'raw', key, wgsl, glslVertex, glslFragment }`. Raw shaders must declare the engine's uniform layout: the frame block is described by `FRAME_LAYOUT` in `ather3d/shading`, and it changes when the lighting model changes. New fields are appended at its end (most recently `cameraRight`, `cameraUp` and `probe`), so a shader that declares an older, shorter frame block still works.

### Lights and shadows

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
- **Light probes** light the diffuse part of lit materials from all around, as Three.js's `LightProbe` does: like ambient light whose color depends on which way the surface faces. `sh` holds 9 spherical-harmonic coefficients of RGB radiance (27 numbers, in the order and scale of Three.js's `SphericalHarmonics3`, so a Three.js probe's coefficients work as they are). `lightProbeFromEnvironment()` (`ather3d/renderer`) makes them from a 2:1 equirectangular or cube texture on the CPU, as Three.js's `LightProbeGenerator` does. A probe ignores its node's rotation, and ambient occlusion dims it as it dims ambient light. Without a `radius`, a probe lights the whole scene, as in Three.js. With one, it is a **local probe** at its node's position, which Three.js doesn't have. Local probes are blended per pixel: a probe has full weight within half its radius of the surface point and fades to none at its radius; where probes overlap, their weights are normalized, and local probes take the place of the scene-wide ones as far as they reach. So one long mesh, or the instances of one instanced mesh, can pass from one probe's light to another's. Every local probe that reaches a mesh's world bounds is blended into it, with no limit on their number. So a room can have its own light, blending into the outdoor sky at the door. Unlike Three.js, the probes' sum is clamped at zero, so the ringing that 9 terms give a strongly one-sided probe never subtracts light. A scene-wide probe costs 9 uniforms and no texture. Local probes share one small float texture, uploaded each frame: 8 texels a probe, plus one for each probe a mesh lists. Each pixel's cost grows with the number of probes that reach its mesh. Either kind is a cheap stand-in for `scene.environment` when you need only diffuse light. Its shader code is in the same on-demand chunk as the environment-map code, and the renderer loads it the first time a scene has a probe.
- **Reflection probes** give shiny surfaces local reflections, which Three.js doesn't have (it has only `CubeCamera`, whose cube you wire up by hand, without blending or box projection). A `reflection-probe` attachment marks a box of `size` centered on its node; `bakeReflectionProbes(scene, renderer)` (`ather3d/renderer`) draws the scene six times from each probe's position into an HDR cube and prefilters it on the GPU for roughness, as `prefilterEnvironment()` does. Inside the box, every environment lookup (metallic-roughness and physical reflections, Phong's specular, Three.js env blending) takes the probe's capture in place of `scene.environment`; past the box, the probe fades out over `blend` (default `1`), and where probes overlap their weights are normalized per pixel. Every probe that reaches a mesh is blended into it, with no limit on their number. Reflections are **box-projected**: a surface reflects the capture as if the scene sat on the box's walls, so a room's floor reflects its walls where they stand, rather than as if they were infinitely far away. Where a capture saw nothing (an open sky), surfaces reflect `scene.environment` instead, so a room with a window reflects the sky through it. A color `scene.background` is captured as it is; a background texture isn't, so set the sky as `scene.environment` too. Without a `scene.environment`, lit materials reflect black outside their probes, and the renderer's fallback ambient light stays on. The box turns and scales with its node (the capture itself stays aligned with the world).
  - **Keeping captures current.** `updateReflectionProbes(scene, probes?)` captures the baked probes again, at once, when the scene around them has changed or a probe has moved. A probe with `live: true` is captured again after every frame that draws it, so its reflections follow moving objects one frame behind, at the cost of six more scene renders a frame (use few, at a small `size`). After a device loss, the next frame captures every probe again by itself. A probe added after the bake is captured after the first frame that draws it, and a removed one gives up its place in the atlas to the next new probe. Only when no place is free does the atlas grow, and then every probe is captured again.
  - **Interreflections.** Each capture sees the other probes' last captures, and its own, so mirrors reflect each other: `bounces: 2` (or a later update) shows a mirror reflecting another mirror's room, and each further bounce goes one reflection deeper. Live probes gain a bounce every frame.
  - **Memory.** A capture's six faces and its roughness levels pack into 3·size+6 by 3·size+8 texels: about 1.2 MB at the default `size` of 128 (which sets the sharpness), 0.3 MB at 64 and 4.8 MB at 256 (about what a cube with a full mip chain takes), and half that with `format: 'rgba8unorm'`, which keeps light up to 4 (brighter highlights clip) with gamma-encoded dark tones. Capturing also needs the capture cube, its mip chain and a depth buffer for the duration (about 1.9 MB at 128), kept between frames only while the scene has live probes.
  - **How many.** Captures pack side by side into the layers of one texture array, as many to a layer as fit the GPU's texture size (420 at size 128 on a GPU with 8192-texel textures, 1,640 at 64), times its layer limit (at least 256), so in practice there is no limit; a bake that wouldn't fit says how many would.
  - **Without float render targets** (WebGL 2 without `EXT_color_buffer_float`), probes are captured in `rgba8unorm`, which is otherwise opt-in.
  - The blending shader code is in the on-demand chunk, and `bakeReflectionProbes()` and `updateReflectionProbes()` (about 3.9 KB gzipped, or 2.2 KB next to `prefilterEnvironment()`) ship only with apps that call them.
- **Ambient**, **hemisphere**, **light probe** and **environment** (`scene.environment`) lighting add up. The renderer's fallback `ambientIntensity` is used only when the scene has none of them.
- **Shadows:** directional, spot and point lights can all set `castShadow: true`. A directional or spot light takes one shadow-map tile and a point light takes six (one per cube face). Up to 8 tiles fit per frame, for example 8 directional or spot casters, or 1 point light plus 2 others; casters past that render unshadowed. With one caster it gets the full `shadowMapSize`. With more, they share a 4×2 atlas of tiles at half that size. Tune each light with `shadow: { bias, normalBias, intensity, extent, near, far, radius }`.
- **VSM shadows** (`shadowType: 'vsm'`): each tile stores depth and depth² in 16-bit floats, blurred in two passes, and the shadow comes from Chebyshev's inequality. The edge width is set by `shadow.radius`, in shadow-map texels (default `8`; `0` is hard), and costs the same at any width. `bias` is not used. Meshes that receive VSM shadows should cast them too, such as the floor: otherwise the blur fades into empty map and the edge stays hard. Overlapping shadows are kept dark by a fixed light bleeding reduction. VSM needs `useVSMShadows()` and, on WebGL 2, `EXT_color_buffer_float`; without them the renderer warns once and uses `pcf-soft`. It costs two extra 16-bit float atlases (up to 16 MB at the default `shadowMapSize`) and two fullscreen blur passes per frame. Apps that call `useVSMShadows()` carry about 1.2 KB more gzipped.
- **Shadow shapes:** shadows follow what the main pass draws. Alpha-tested casters (`alphaMode: 'mask'`) test `baseColor`, `baseColorTexture` alpha and `alphaTexture` against `alphaCutoff`, and displacement maps move the caster's vertices, in every shadow type. Those meshes get their own shadow pipeline; all others share one depth pipeline. As in Three.js, alpha-blended materials cast the mesh's full shape, and casters draw their back faces into the shadow map, or both faces when the material is `doubleSided`; so a single-sided plane facing the light casts no shadow, and a double-sided one does. Custom shaders cast their mesh's shape.
- **Light limit:** past 8 directional, point and spot lights, the extra ones are skipped. Shadow-casting lights are kept first.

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

### Animation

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

- **Blending:** each action has a `weight` and `timeScale`. Actions animating the same property are averaged by weight. A total weight below 1 blends toward the pose the node had before the mixer touched it, and a property no action drives returns to that pose, as in Three.js.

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
- **Additive layers:** `makeClipAdditive(clip, referenceTime, referenceClip)` subtracts the pose at `referenceTime` seconds (default 0) of `referenceClip` (default the clip itself). The layer's weight scales the change, so weight 2 doubles it. The result's `blendMode` is `'additive'`, so its actions are too, as in Three.js; a clip's `blendMode` only sets its actions' starting `blendMode`.
- **Events and scheduling:** listeners run after the frame's pose is written, so they can start the next transition. `startAt(t)` uses the mixer's clock, `mixer.time`.
- **Clips that play once** hold their last pose when they finish (`clampWhenFinished` is `true`; in Three.js it defaults to `false`). Set it to `false` to stop the action and return to the rest pose.
- **Skinning and morphing run on the GPU.** Each frame, before the shadow and main passes, every skinned or morphed mesh that isn't hidden (off-screen ones included) is deformed once into its own vertex buffer: by a compute shader on WebGPU, and by transform feedback on WebGL 2. Every shading model, shadows and custom shaders draw that buffer unchanged. Morphed vertex colors are blended on the CPU into a buffer of their own, only in frames whose weights changed.
- **Up to 8 joints per vertex.** `geometry.joints` and `geometry.weights` hold 4 or 8 values per vertex; the glTF loader fills them from `JOINTS_0`/`WEIGHTS_0` and `JOINTS_1`/`WEIGHTS_1`. A second set that carries no weight is dropped, so 4-joint rigs cost nothing extra. Files with more than 8 joints per vertex keep each vertex's 8 strongest, renormalized, with a warning; the dropped ones carry very little weight in practice. An 8-joint vertex takes 32 more bytes of GPU input than a 4-joint one.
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
- **`syncWith(other)`** copies `time` and `timeScale` and leaves `weight` and `enabled` alone. **`warp(from, to, s)`** ramps `timeScale`, and **`halt(s)`** warps to 0 and then pauses the action, as in Three.js.
- **`mixer.setTime(t)`** rewinds every action to its start and advances the mixer by `t` seconds, as Three.js does, so `loop` and `finished` events fire for that span. Fades and warps in progress keep going, and are not rewound.
- **`mixer.timeScale`** speeds up or slows down every action (default 1; 0 freezes them), as in Three.js. `setTime(t)` still poses the scene at `t` seconds; Three.js scales that too, so there `setTime(2)` at half speed shows the pose at 1 s.
- **Three.js's action and mixer methods:** `setEffectiveWeight(w)` and `setEffectiveTimeScale(s)` set `weight` and `timeScale` and cancel a fade or warp in progress; `getEffectiveWeight()` and `getEffectiveTimeScale()` give the weight and speed the action plays with now (0 when stopped or paused); `setDuration(s)` sets `timeScale` so that one pass takes `s` seconds; `stopWarping()` keeps the speed a warp has reached; `isRunning()`, `isScheduled()` and `getClip()`. `mixer.existingAction(clipOrName)` returns the action without creating one, and `mixer.clipAction(name)` finds a clip the mixer already has by name (Three.js looks names up in the root's `animations` instead; for that, use `findClip()` below). One difference: `fadeIn()` on an action that is still playing ramps up from its current weight instead of jumping to 0 first, so fading back in midway through a fade-out doesn't pop.
- **Property tracks** use `path: 'property'` and a target from `scalarProperty(owner, key)` or `vectorProperty(owner, key, size)`. They blend, fade and return to rest like transform tracks. The key is type-checked: `scalarProperty` takes only number fields and `vectorProperty` only fields holding numbers in an array, tuple or typed array. The renderer reads materials and lights every frame, so changes show up without re-registering. For a material, animate the object the handle holds (`handle.value`).
- **True/false and text properties:** `booleanProperty(owner, key)` and `textProperty(owner, key)` make targets for any boolean or string field (`node.visible`, a mesh's `castShadow`, a label, a state), type-checked like the others. True/false tracks hold 1 and 0; `textTrack(target, times, texts)` makes a text track from texts. They step, and the mixer never averages them: the action with the most weight sets them, and at a total weight of ½ or less they return to rest, as Three.js blends its bool and string tracks. Set `discrete: true` on a target of your own for the same blending. An additive action sets them as a normal one does; Three.js's additive blending instead resets them to rest whenever the additive weight is under ½.
- **Your own interpolation:** a track's `interpolation` can be an `Interpolant` object instead of `'STEP'`, `'LINEAR'` or `'CUBICSPLINE'`: `interpolate(track, i, time, out)` writes the value at `time`, from key `i` (the one at or before it). `valuesPerKey` lets a key hold more than its value, and `valueBlock` says which block is the value. Read keys from the `track` it is handed, and the clip tools keep working: `subclip()` moves the keys, `makeClipAdditive()` changes the values, `optimizeClip()` and `smoothTrack()` leave the track alone, and `clipToJSON()` writes the curve as linear keys. Three.js does this by subclassing `Interpolant` and overriding the factory on each track; here it is a plain object. **`bezierInterpolant(times, values, inTangents, outTangents)`** is one: Bezier handles as `[time, value]` pairs, as animation tools export them (Three.js r188 `InterpolateBezier`). Its handles stay relative to their keys (their times as a share of the gap to the next or previous key), so cutting the clip, shifting or scaling its time, or making it additive keeps the curve's shape.
- **Cleanup:** a mixer keeps every clip you pass to `clipAction` and a binding to each property those clips animate. On a long-lived mixer, release them when they're no longer needed:
  - `uncacheClip(clip)`, or its Three.js name `uncacheAction(clip)`, removes one clip.
  - `uncacheRoot(node)` removes every clip that animates that node or anything below it.
  - `uncacheOwner(object)` does the same for a single node, material, light or other object. A clip that also animates other objects is removed as well, and those objects return to rest.
  - `dispose()` removes everything, including listeners.

  Whenever a property is no longer animated by any remaining clip, it returns to the value it had before the mixer first touched it. `cachedClipCount` and `bindingCount` show what the mixer still holds.

Cutting clips, smooth curves, crowds, the skeleton, and clip files:

```ts
import { clipFromJSON, clipJSONFromLegacy, clipToJSON, createMorphSequenceClip, createMorphSequenceClips, createSkeletonHelper, findClip, groupClip, optimizeClip, retargetClip, scaleClip, shiftClip, smoothTrack, subclip, validateClip } from 'ather3d/animation';

const jump = subclip(character.animations[0]!, 'Jump', 1.2, 2.0); // seconds; the cut starts at 0
// Copies of one character all play one clip, with one action (Three.js AnimationObjectGroup).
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

- **`subclip(clip, name, start, end)`** (Three.js `AnimationUtils.subclip`, in seconds instead of frames) gives each track a key at both ends of the cut that keeps its curve as it was, so the cut plays exactly the same motion. Three.js keeps only the keys inside the range, so a cut between keys starts and ends at the wrong pose and its curves change shape.
- **`smoothTrack(track, ending)`** turns step or linear keys into Three.js's smooth curve (`InterpolateSmooth`), as a `CUBICSPLINE` track. Between keys it is Three.js's curve exactly. At the ends, `'zero-slope'` (default) eases in and out, `'zero-curvature'` leaves at speed, and `'wrap'` runs through the loop point of a clip whose first and last keys match. Three.js instead changes the ends as a clip plays (flat for one pass, wrapping while it loops), and its zero-slope end isn't flat: it leaves half the last interval's slope. Rotations can be smoothed too; Three.js can't smooth them.
- **`retargetClip(clip, source, target)`** plays a clip on another copy of a hierarchy: each node track moves to the node at the same place under `target` (same child index and name, else the first node of that name below it). **`groupClip(clip, source, targets)`** does it for many copies at once, in one clip, so one action's time, weight and fades drive them all. Copies may differ: tracks of nodes a copy lacks are left out.
- **`optimizeClip(clip, tolerance)`** (Three.js `KeyframeTrack.optimize()`) removes the keys the curve doesn't need: in a step track, keys that repeat the value before them; in a linear one, keys the line from the last kept key to the next one passes through. Every key it removes is checked against the line that replaces it, so the curve moves by at most `tolerance` anywhere (0, the default, allows only float rounding), and a rotation key equal to the last one with its sign flipped counts as the same rotation. Three.js removes only keys equal to both their neighbours, with no tolerance, so a 60 fps bake keeps nearly every key. Cubic-spline tracks are left as they are.
- **`trimClip(clip)`** (Three.js `trim()`) cuts every track to `0`–`duration`; Three.js only drops the keys outside, and this also puts exact keys at the ends, so the motion up to the end stays as it was. **`resetDuration(clip)`** sets `duration` to the last key, as Three.js's does. **`validateClip(clip)`** (Three.js `validate()`) returns a list of problems (keys out of order or not numbers, value counts that don't fit the keys, tracks without keys, a duration that isn't a time) instead of logging them. **`findClip(clips, name)`** (Three.js `AnimationClip.findByName()`) takes a list or anything with `animations`.
- **`createMorphSequenceClip(name, node, fps, loop, targets)`** (Three.js `CreateFromMorphTargetSequence()`) plays a mesh's morph targets one after another, `fps` a second, back to the first when `loop` (default `true`). `targets` (indices or names) picks which ones and in which order; the clip then animates only those, as Three.js's does, and leaves the mesh's other weights alone. **`createMorphSequenceClips(node, fps, loop)`** (Three.js `CreateClipsFromMorphTargetSequences()`) makes one such clip per run of numbered targets: `walk_001`, `walk_002`, … become a clip `walk_`, keyed exactly as Three.js keys them. Target names come from glTF `targetNames` and Three.js morph attribute names (`MorphTarget.name`); `clipFromJSON()` finds `morphTargetInfluences[name]` by them too.
- **`shiftClip(clip, seconds)`** and **`scaleClip(clip, factor)`** (Three.js `KeyframeTrack.shift()` and `scale()`, for a whole clip; `shiftTrack()` and `scaleTrack()` for one track) move every key later or earlier, or stretch the clip in time (0.5 plays it twice as fast), with its duration. Unlike Three.js, scaling divides a cubic spline's tangents by the factor, because they are slopes per second, so the curve keeps its shape; Three.js leaves them, so a scaled glTF cubic track overshoots or flattens. Bezier handles stretch with their keys.
- **`clipJSONFromLegacy(animation, bones, { mesh })`** reads Three.js's old JSON model animations (`{ name, fps, length, hierarchy: [{ keys: [{ time, pos, rot, scl }] }] }`, what `AnimationClip.parseAnimation()` read before Three.js removed it) into the JSON `clipFromJSON()` reads. Hierarchy entry `h` animates `bones[h]` (names, or the model's `bones` list). Keys that list `morphTargets` (or one `morphTarget`) become a weight track per target, 1 at the keys that show it and 0 elsewhere, on the mesh named `mesh`; Three.js's own code for those threw (it read past the last key) and named its tracks `morphTargetInfluence`, which binds to nothing.
- **`clipToJSON(clip, root)`** writes the JSON Three.js's `AnimationClip.toJSON()` writes and `AnimationClip.parse()` reads: tracks named by their node's name under `root` (`'Arm.position'`, `'.scale'` for the root itself), Three.js's interpolation codes and `blendMode`. Cubic-spline tracks are kept exactly, marked `'CUBICSPLINE'` (Three.js can't read them), or written as linear keys with `{ cubic: 'resample', fps }`, which it can. Nodes Three.js couldn't find by name (no name, a character track names reserve, or another node of that name found first) are left out and listed in `skipped`, as are property tracks unless `nameProperty` names them (a node's `visible`, `name` and one morph weight, and its mesh's `castShadow` and `receiveShadow`, are named for you). True/false and text tracks are written as Three.js writes them, and tracks with your own `Interpolant` as linear keys. **`clipFromJSON(json, root)`** reads it back, or reads Three.js's own JSON: node transforms, morph weights (all, or one by index), `visible`, `name`, a mesh's `castShadow` and `receiveShadow`, and bone tracks, with every interpolation (`smoothEnding` for smooth ones; Bezier ones with their handles). Material, light and texture tracks need what `importThreeAnimations()` knows about an imported scene, so they are listed in `skipped`.
- **`createSkeletonHelper(scene, renderer, source, { color, onTop })`** (Three.js `SkeletonHelper`) draws a tapered bone from each joint to each child joint, for a skin or for every skinned mesh under a node. The bones are nodes under the joints, so they follow every pose with no update call. They draw over the character unless `onTop: false`. Unlike Three.js's lines, they have thickness, which shows a bone's direction.

### Lines, points and sprites

A geometry's `topology` says what it draws: `'triangles'` (the default), `'lines'` (index pairs, `lineWidth` pixels wide), `'points'` (each vertex a square facing the camera) or `'sprite'` (a quad that turns to face the camera, as Three.js's `Sprite` does). `ather3d/primitives` builds them:

```ts
import { lineGeometry, lineMaterial, pointsGeometry, pointsMaterial, spriteGeometry, spriteMaterial } from 'ather3d/primitives';

// Three.js Line, LineLoop and LineSegments: 'strip', 'loop' and 'segments'. Colors are RGB or RGBA per vertex.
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

- **Sizes:** a line is `lineWidth` pixels wide (default 1), or world units with `worldUnits: true`, as Three.js's `LineMaterial` draws them; wider lines are quads with round ends, so strips join without gaps. A sprite is as big as its node's X and Y scale, in world units, or in a fraction of the view's height when `sizeAttenuation: false` (as Three.js). A point's `pointSize` is in pixels, and shrinks with distance under a perspective camera unless `sizeAttenuation: false` (`size × height ÷ 2 ÷ depth` pixels, as Three.js).
- **Dashes:** `dashSize`, `gapSize`, `dashScale` and `dashOffset`, as Three.js's `LineDashedMaterial` (its `scale`) and a dashed `LineMaterial` have them, at any width. Dashes are laid out by `lineDistances` (each vertex's distance along the line, as Three.js's `computeLineDistances()` gives; `lineGeometry(positions, mode, { lineDistances })`), or, without them, by the segments' lengths summed in order. So a dashed line needs no extra call, where Three.js draws it solid until `computeLineDistances()` is called, and a loop's closing segment carries the pattern on, where Three.js's runs it back from the last distance to 0 within that one segment. Dashes are spaced evenly along the line under perspective, and their shadows are dashed too.
- **Materials:** any material draws them; `pointsMaterial()` and `spriteMaterial()` are unlit (sprites alpha-blend by default), as Three.js's `PointsMaterial` and `SpriteMaterial` are. A point's texture is mapped across its square, top to bottom, as Three.js maps it.
- **Tree-shaking:** 1-pixel lines are a pipeline topology and cost 0.3 KB. The point and sprite code (2.1 KB) ships only with apps that call their helpers or `usePrimitives()`, and the wide-line code (3.1 KB with `lineMaterial()`, dashes included) only with apps that make wide or dashed lines, or call `useWideLines()`. Without them, the renderer warns once and leaves points and sprites out, and draws wide and dashed lines solid and 1 pixel wide.
- **Shadows:** lines and points cast shadows of the size the camera draws them: a point's square and a line's width, in world units at their distance from the camera, laid out facing the light. In Three.js, points and lines cast shadows one shadow-map texel wide whatever their size (its depth shader sets no point size), and a `Line2` casts the shadow of its 2 × 3 template quad at the object's origin, not of its lines (it is a `Mesh` drawn with the default depth material). Sprites cast none, as in Three.js.
- **Skins and morph targets** move lines of any width. Wide and dashed lines draw from a copy of their geometry with each segment's ends as its own two vertices (made once, joints, weights and morph targets included), so they deform as other meshes do, on the GPU unless `renderer.meshDeformation` is `'cpu'`. Their dashes keep their place on the line (the rest pose's distances). Their extra UV sets (`TEXCOORD_1` to `TEXCOORD_3`) take each segment's start.
- **Instancing:** instanced points and lines draw every instance in one draw call. Instanced points and wide lines draw from a copy of their geometry with each quad's four corners as vertices (made once, the first time they are instanced), so the instance matrix can step an instance.

### Raycasting

```ts
import { Raycaster, type RaycastHit } from 'ather3d/spatial';

const raycaster = new Raycaster();
raycaster.camera = camera; // sprites face the camera, so hitting them needs it (as Three.js's raycaster.camera)
raycaster.params.line.threshold = 0.1; // world units (Three.js's default is 1, too)
raycaster.viewportHeight = canvas.height; // with the camera: lines a number of pixels wide are hit as drawn
const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
scene.update();
if (raycaster.raycastNodeFirst(scene.root, { origin: [0, 10, 0], direction: [0, -1, 0] }, hit)) {
	console.log(hit.node?.name, hit.primitive, hit.distance, hit.point, hit.instanceIndex);
}
```

The raycaster hits what the renderer draws: triangles, lines, points and sprites, nearest first, as Three.js's default raycaster does.

- **Lines** are hit within `params.line.threshold` of the ray, plus half their width: as is for lines in world units, and for lines a number of pixels wide, half that many pixels at their depth once `raycaster.camera` and `raycaster.viewportHeight` (the canvas's `height`) say how they are drawn (perspective or orthographic). Three.js picks its `Line2` so, from `LineMaterial.resolution`, but a `Line` by the threshold alone. Dashed lines are hit only where the nearest point on the line falls on a dash, as their shader draws them (Three.js picks dashed lines in their gaps too). **Points** are hit within `params.points.threshold`. Both thresholds are in world units, so a scaled mesh is picked as it looks (Three.js divides the threshold by the object's largest scale, and so does this). `point` is the line's point nearest the ray, or the ray's point nearest the hit point; `distance` runs to the ray's point nearest the hit. `index` is the segment's first vertex, or the point's, as Three.js reports for geometry without an index list (for an indexed one, Three.js reports where the segment starts in that list), and `distanceToRay` how far a point is from the ray (in world units; Three.js reports the object's own units).
- **Sprites** are hit on their quad as the renderer turns it to face `raycaster.camera` (rotation, center and `sizeAttenuation: false` included), and report the quad's UV in `u`, `v`. Without a camera they are skipped.
- **Faster than Three.js:** lines and points are picked through the same BVH as triangles, built once per geometry, in O(log n) per ray. Three.js tests every segment or point of each object whose bounding sphere the ray meets, so each ray that reaches a 100,000-point cloud there tests all 100,000 points.

### Shader graphs

```ts
import { compileToGLSL300, compileToWGSL, createStandardPBRMaterial } from 'ather3d/shading';

const graph = createStandardPBRMaterial({ label: 'Hero', baseColor: [1, 0.4, 0.2, 1], roughness: 0.3 });
const wgsl = compileToWGSL(graph); // WebGPU
const { vertex, fragment } = compileToGLSL300(graph); // WebGL 2
```

### Importing a Three.js scene

`ather3d/interop-three` converts anything shaped like a Three.js scene (meshes, materials, textures, lights, perspective cameras, `environment` and `background`) without importing `three`. Textures can hold pixel data or images: `<img>`, `ImageBitmap`, canvas and video-frame textures are drawn on a 2D canvas and read back. Wait for their images first, because an image that hasn't loaded is skipped with a warning:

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
- **Lines, points and sprites:** `Line`, `LineLoop`, `LineSegments`, `Points` and `Sprite` import with their geometry, `LineBasicMaterial` / `LineDashedMaterial` (`dashSize`, `gapSize`, `scale`, with the geometry's `lineDistance`), `PointsMaterial` (`size`, `sizeAttenuation`, its map flipped as Three.js samples it) and `SpriteMaterial` (`rotation`, `sizeAttenuation`, and the sprite's `center`), as unlit materials. A `LineBasicMaterial`'s `linewidth` is drawn, which Three.js ignores on most platforms. The wide-line addon's `Line2`, `LineSegments2` and `Wireframe` import too, from their `LineSegmentsGeometry` (`instanceStart` / `instanceEnd` and their colors), with their `LineMaterial` (`linewidth`, `worldUnits`, `color`, `vertexColors`, and `dashed` with `dashSize`, `gapSize`, `dashScale`, `dashOffset` and the segments' `instanceDistanceStart` / `instanceDistanceEnd`). Widths are in pixels of the canvas, where `LineMaterial` takes CSS pixels of its `resolution`: on a high-DPI screen, multiply by `devicePixelRatio` for the same look.
- **Morph targets:** offset targets (`morphTargetsRelative`, as glTF has) and whole-shape ones (Three.js's default) both work, normals and vertex colors (`morphAttributes.color`) included, with the mesh's `morphTargetInfluences` and the targets' names. Geometry `color` attributes (RGB or RGBA, float or normalized) import as vertex colors, and `material.vertexColors` with them.
- **Clips:** tracks name their targets as in Three.js (`'Arm.quaternion'`, `'.bones[Hip].position'`, `'Face.morphTargetInfluences[smile]'`, `'Lamp.material.emissiveIntensity'`, …) and bind to the same objects, relative to the imported root or to `{ root }`. Imported: node position, quaternion, Euler `rotation` (in the object's rotation order), scale and `visible`; morph weights, all at once or one by index or name; material colors, opacity, emissive color and intensity and the other numeric properties the importer reads; texture `offset`, `repeat`, `center` and `rotation` (`'Sign.map.offset'`), on every material that uses the texture; perspective camera `fov`, `zoom`, `near` and `far`, and orthographic camera `left`, `right`, `top`, `bottom`, `zoom`, `near` and `far`; light intensity, color, ground color, distance, angle, penumbra and decay; and one component of any of these (`'Arm.position[x]'`, `'Lamp.color[r]'`). True/false and text tracks too: `visible`, a mesh's `castShadow` and `receiveShadow`, a light's `castShadow`, a material's `visible`, `transparent`, `depthTest` and `depthWrite`, and a node's `name`, blended as Three.js blends them. Additive clips stay additive. Step, linear, glTF cubic-spline, smooth and Bezier (r188 `InterpolateBezier`) interpolation keep their exact curves (`smoothEnding` picks how smooth curves end; see `smoothTrack()` above), and a track with an interpolant of its own (its `createInterpolant`) is played through it, as Three.js plays it. The old multi-material target (`'Box.materials[1].opacity'`, the object's `material.materials`) binds as Three.js binds it; a material ather3d didn't import plays onto the Three.js material. Tracks of anything else the Three.js object has (a number, true/false, text, vector or color ather3d doesn't draw, such as `renderOrder` or a material's `wireframe`) play onto the Three.js object itself, as in Three.js, and are listed in `onThreeObjects`. Tracks with nothing to bind to are listed in `skipped`, with the reason.
- **Where Three.js r188 gets it wrong, this doesn't:** Three.js plays Euler `rotation` tracks with the wrong values and overwrites the rotation order (`Euler.fromArray()` ignores the offset the mixer passes it); here they turn as their keys say. A texture with `matrixAutoUpdate: false` keeps its fixed matrix in Three.js, so animating its offset there does nothing; here the animated values win.
- **Checked against Three.js r188:** the deformed vertices of skinned and morphed meshes (detached ones included), every imported track's values (true/false and text ones under blending, Bezier ones and ones with their own interpolant), the texture matrices, camera fields of view, orthographic projection matrices (zoomed, and with reversed depth), `clipFromJSON()` of Three.js's JSON, Three.js's parse of `clipToJSON()` (resampled), `createMorphSequenceClip()` and `createMorphSequenceClips()`, `shiftClip()` / `scaleClip()` against `shift()` / `scale()` (linear and Bezier tracks), morphed vertex colors against Three.js's shader formula (whole-shape and offset, RGB and RGBA), and `mixer.timeScale` with `setDuration()` and fades match Three.js's within float precision.

Cross-origin images need `crossOrigin = 'anonymous'` and CORS headers, as in Three.js, or their pixels can't be read. A `<video>` imports as the frame it shows. For other sources, or to upload images your own way, pass `resolveTexture`.

## Tree-shaking

The core bundle, a lit, shadowed PBR scene with orbit controls, is 25.2 KB gzipped. Everything else is added only when your app uses it: some features by importing them, some by one opt-in call, and some by loading on demand the first time they are used. The core holds only what every lit scene needs, plus small correctness fixes such as back-face normals and mirrored meshes.

| Feature | How you get it | Adds (gzipped) |
| --- | --- | ---: |
| Unlit, Lambert, Phong, Toon or Matcap shading | Create that kind of material | 0.3–0.5 KB each |
| Physical shading (clearcoat, sheen, transmission, …) | `physicalMaterial()` | 3.7 KB |
| Custom shader graphs | `customMaterial()` | 0.1 KB plus your graph |
| Bump, displacement, light, environment and object-space normal maps, `scene.environment`, Three.js env blending, light and reflection probes | Use one of those maps or add a probe (no call; the code loads on demand) | 4.9 KB, on demand |
| VSM shadows | `useVSMShadows()` | 1.1 KB |
| Background textures (sky, cube or screen image, blur, transform) | `useBackgroundTextures()` | 1.3 KB, and sky or cube backgrounds load the map code on demand |
| Prefiltered environments | `prefilterEnvironment()` | 4.3 KB |
| `.hdr` files | `decodeRGBE()` | 1.0 KB |
| OpenEXR (`.exr`) files | `decodeEXR()` | 10.6 KB |
| OpenEXR's ZSTD compression | `useEXRZstd()` | 3.2 KB |
| OpenEXR's HTJ2K compressions (HTJ2K256, HTJ2K32, LJ2K) | `useEXRHTJ2K()` | 9.0 KB |
| Light probes from an environment image | `lightProbeFromEnvironment()` | 1.4 KB, or 0.1 KB with `prefilterEnvironment()` |
| Reflection probes (capture, prefilter, updates, live and added probes) | `bakeReflectionProbes()` | 3.8 KB, or 2.2 KB with `prefilterEnvironment()`; the blending loads with the map code |
| Raycasting (triangles, lines, points and sprites) | `MeshBVH`, `Raycaster` | 4.5 KB |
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
| Skeleton helper | `createSkeletonHelper()` | 1.1 KB, next to animation |
| glTF loading | `loadGLB()`, `loadGLTF()` (the meshopt decoder, KTX2 reader and point code load on demand) | 23.9 KB, and 2.8 KB (meshopt), 0.5 KB (KTX2) and 1.1 KB (files with points) on demand |
| Three.js scene import (including image-backed textures, cameras, skins, morph targets, lines, points and sprites) | `importThreeScene()` | 21.5 KB, including the map code and the point and wide-line code it installs at once |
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
| `ather3d/shading` | Typed `MaterialGraph` AST and custom-graph ops, the Unlit / Lambert / Phong / Toon / Matcap / PBR / Physical shading models, `compileToWGSL`, `compileToGLSL300`, `FRAME_LAYOUT`, `useExtraMaps` (optional: awaits the on-demand map code) |
| `ather3d/spatial` | `MeshBVH`, `Raycaster` (triangles, lines, points and sprites), `raycastSprite` |
| `ather3d/primitives` | `lineGeometry`, `lineIndices`, `pointsGeometry`, `spriteGeometry`, `lineMaterial`, `pointsMaterial`, `spriteMaterial`, `usePrimitives`, `useWideLines` |
| `ather3d/renderer` | `Renderer` (shadow-atlas passes + main pass, up to 8 lights, `shadowType`, `meshDeformation`), `useVSMShadows`, `useBackgroundTextures`, box/sphere geometry, `uploadGeometry`, `uploadTexture`, `registerMaterial`, `prefilterEnvironment` (PMREM-style cube environments), `lightProbeFromEnvironment` (light-probe coefficients), `bakeReflectionProbes` and `updateReflectionProbes` (reflection-probe captures), `decodeRGBE` (`.hdr` images), `decodeEXR` (OpenEXR images), `useEXRZstd`, `useEXRHTJ2K` |
| `ather3d/controls` | `OrbitController` (damping, `prefers-reduced-motion`) |
| `ather3d/animation` | `AnimationMixer` (fades, crossfades, additive blending, `repetitions`, `setTime`, `uncacheClip`/`uncacheRoot`, `loop`/`finished` events, `mixer.timeScale`, `existingAction`), `AnimationAction` (`syncWith`, `halt`, `warp`, `setDuration`, effective weight and time scale), `scalarProperty`/`vectorProperty` arbitrary property tracks, `booleanProperty`/`textProperty`/`textTrack` true/false and text tracks, `Interpolant` (your own interpolation) and `bezierInterpolant`, `makeClipAdditive`, `subclip`, `smoothTrack` (Three.js smooth curves), `retargetClip` / `groupClip` (one clip on many copies, like Three.js `AnimationObjectGroup`), `optimizeClip` / `trimClip` / `validateClip` / `resetDuration` / `findClip` / `createMorphSequenceClip` / `createMorphSequenceClips`, `shiftClip` / `scaleClip` / `shiftTrack` / `scaleTrack`, `clipToJSON` / `clipFromJSON` (Three.js's clip JSON) and `clipJSONFromLegacy` (its old model format), `morphColors`, `createSkeletonHelper`, `useMeshDeformation` (GPU deformation with a CPU fallback), and `computeSkinMatrices` / `deformGeometry` |
| `ather3d/gltf` | `loadGLB` / `loadGLTF` scene loaders (skins, morph targets, vertex colors, animations, lights and the extensions above, with `decodeDraco` / `transcodeBasis` hooks) and the low-level `parseGLB` container parser (all `AbortSignal`-aware) |
| `ather3d/interop-three` | Opt-in, zero-copy import of any object *shaped like* a Three.js scene: meshes (`uv` to `uv3`), textures and `CubeTexture`s, from pixel data or from images (`<img>`, `ImageBitmap`, canvas or video frame, read back through a 2D canvas; `await whenThreeImagesReady(scene)` first so they have loaded), honoring `flipY` and `anisotropy` (`importThreeTexture`; a custom `resolveTexture` returns images as decoded and the importer flips their UVs for `flipY`), the Basic / Lambert / Phong / Toon / Matcap / Standard / Physical materials (including `alphaMap`, `lightMap`, `bumpMap`, `displacementMap`, separate `roughnessMap`/`metalnessMap`, `specularMap`, `specularIntensityMap`/`specularColorMap`, `gradientMap`, `matcap`, `envMap`, physical maps, UV transforms (`offset`, `repeat`, `rotation`, `center`, or the explicit `matrix` Three.js's glTF loader sets) and `channel`s, `normalMapType`, and Basic / Lambert / Phong `combine`, `reflectivity`, `refractionRatio` and refraction-mapped `envMap`s; it installs the map shader code at once, so imported maps show from the first frame), `Scene.environment`, `Scene.background` (a color, a texture or a cube texture, with `backgroundIntensity`, `backgroundBlurriness`, `backgroundRotation`, and a screen image's UV transform and orientation), the five light kinds, `LightProbe`s, perspective and orthographic cameras, vertex colors, skinned meshes (attached or detached) and morph targets (whole-shape or offset, with vertex colors and names), and, through `importThreeAnimations()`, animation clips. It uses structural typing only and never imports `three`. |

The package ships ES2024 JavaScript and `.d.ts` typings with source maps, and works with any ESM bundler or with Node ≥ 20.

## Size and speed

Compared with Three.js r188:

| | Three.js r188 | ather3d |
| --- | ---: | ---: |
| Shadowed PBR cube bundle, minified *(vs. `WebGLRenderer`)* | 522.5 KB | **76.0 KB** |
| Same bundle, gzip level 9 | 125.6 KB | **25.2 KB** |
| Raycast on a 100k-triangle mesh, per ray *(vs. `three-mesh-bvh`; both SAH BVHs)* | ~1.3 µs | **~0.9 µs** |
| BVH build for a 100k-triangle mesh *(vs. `three-mesh-bvh`)* | ~58 ms | **~44 ms** |
| Raycast on a 100k-triangle mesh, per ray *(vs. the core `Raycaster`, which has no BVH)* | ~4.8 ms | **~0.9 µs** |
| Update a 10,001-node scene with 10 moved nodes *(vs. `updateMatrixWorld`)* | ~0.3 ms | **~0.004 ms** |

How to read these numbers:
- **Bundle size:** ather3d is smaller largely because it does less (see below). The comparison is the same scene, not the same feature set.
- **Raycasting:** against `three-mesh-bvh`, which is what most production Three.js apps use, ather3d is about 1.2–2.1× faster per ray and about 1.3× faster to build. Both report the same nearest hit on all 1,001 test rays. The core `Raycaster` row is included because it is Three.js's default, but it scans every triangle.
- **Scene updates:** ather3d only visits the path from each moved node to the root (12 nodes here). `updateMatrixWorld()` visits all 10,001 by design.
- **Variance:** timings are medians from `npm run audit:bench-vs-three` and vary by roughly ±20% between runs. Run `npm run audit:setup` once to fetch Three.js r188 and `three-mesh-bvh` into the gitignored `upstream/` folder. Methodology is in [`ATHER3D_ARCHITECTURE.md`](ATHER3D_ARCHITECTURE.md) and [`IMPLEMENTATION_REPORT.md`](IMPLEMENTATION_REPORT.md).

## Not supported yet

- UV sets past `TEXCOORD_3` (a `texCoord` of 4 or more falls back to `TEXCOORD_0`)
- Screen-space background refraction for transmissive meshes (transmission refracts direct lights with volume absorption and dispersion, and alpha-blends over the scene)
- A built-in Draco decoder or Basis transcoder (supply your own; see [glTF extensions](#gltf-extensions))
- More than 8 joints per vertex (each vertex keeps its 8 strongest)
- Cascaded shadow maps, more than 8 shadow-map tiles per frame, and a shadow resolution per light (one `shadowMapSize` applies to all)
- More than 8 directional, point and spot lights per frame (extra lights are skipped)
- Area (rect) lights and light cookies
- Post-processing, and cube textures outside environment maps and backgrounds
- Live video textures in the Three.js importer (a `<video>` imports as the frame it shows), and image-backed textures outside the browser (Node has no canvas to read them with; pass pixel data or a `resolveTexture`)
- Clustered or deferred lighting (planned)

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

## Developing

```bash
npm install
npm run typecheck   # strict TS for core (no Node types) + companion packages
npm test            # core + companion tests, Three.js-independence and isolation guards
npm run check:gpu   # compile every shader and check rendered pixels on a real GPU (WebGPU + WebGL 2)
npm run check:gpu:software  # the same checks on Chrome's software renderer, as on a machine without a GPU
npm run build       # src/ → dist/lib (what npm publishes)
npm run build:demo  # examples/demo-site.ts → dist/browser-demo.js
npm run audit:setup # once: fetch Three.js r188 + three-mesh-bvh into upstream/ (gitignored)
npm run audit:bench-vs-three  # bundle size and benchmarks vs. Three.js
```

`npm test` runs on a mock backend that never compiles shaders. Run `npm run check:gpu` after changing shaders, lighting or the backends: it opens headless Chrome with WebGPU enabled, compiles every shader variant on both backends, renders light and shadow test scenes and checks their pixels. It also checks that GPU mesh deformation matches the CPU path pixel for pixel (with 4 and 8 joints per vertex), survives a lost WebGL context, and costs less main-thread time, and it prints the timings. It draws BC7, ETC2 and ASTC textures, whichever the device supports, and checks them against the same color uncompressed. Each physical-material texture map is drawn against a texel that switches its feature off, so a map the shader ignores fails. VSM shadows are checked for edge width against the blur radius, for light bleeding where shadows overlap, for a blocker that moved, and for every light kind in the atlas. Point-light shadows (PCF and VSM) are checked across the seams between cube faces. Bump, displacement, light, alpha, roughness, metalness and specular maps each get a scene in which the map must change the pixels, alpha-tested and displaced casters must cast their silhouette (with PCF and VSM shadows, and through `TEXCOORD_1`), a double-sided plane facing the light must cast a shadow and a single-sided one must not (mirrored or not), back faces of double-sided meshes must flip their normal, normal map and bump, mirrored meshes must keep their front faces, object-space normal maps must turn with their mesh and its instances, `envMapCombine` must multiply, mix and add by its weight and refract into what lies behind, a texture seen edge-on must stay sharp with anisotropy and blur without it, and color, sky, cube and screen backgrounds must face, turn, dim, move and blur as set (with or without mipmaps), Three.js texture transforms must land on the texels real Three.js picks, and environment maps are checked for mirror and rough reflections, rotation, diffuse light on non-metals and unlit reflections. Light probes made from an environment are checked for taking the sky's color rather than the ground's, on Lambert and PBR surfaces, and an even probe must light like ambient light of its color. Local probes must light the tiles near them in place of the scene-wide probe and leave a tile outside them to it, light one long mesh red at one end, blue at the other and gray between, fading per pixel, and average where they overlap. Reflection probes must show a mirror floor the ceiling they captured (then hid), the right way round on both axes and box-projected to where it was, fade out past their box, blur on a rough floor, show `scene.environment` where the capture saw nothing, and normalize where two overlap; a one-sided shell around the probe checks that captures wind their faces right. They must also reflect the same from 8-bit captures, turn and scale with their node, read their own cell whether captures share a layer or not, show a mirror ceiling's reflection of the floor after a second bounce or an update (and not before), follow a changed scene when live, show up when added after the bake, and capture themselves again after a lost WebGL context. `TEXCOORD_2` and `TEXCOORD_3`, toon gradient maps and matcaps (one color per view-space quadrant) each get a scene too. Cube textures are checked face by face, and `prefilterEnvironment()` is checked on the GPU and the CPU for mirror, rotated, rough-metal, dielectric and Lambert lighting against the expected colors, and for agreement between the two paths; a GPU-made cube must come back after a lost WebGL context. It needs Chrome or Chromium (set `CHROME_PATH` to choose one) and a GPU, so it is not part of `npm test`.

To see the browser demo locally, run `npm run build:site` and serve `dist/site/` over HTTP (for example `python3 -m http.server -d dist/site`). The showcase is at `/`, lines, points and sprites at `/primitives/`, and each animation demo at `/animation/<id>/`: `three-import`, `object-group`, `subclip`, `skeleton-helper`, `smooth` and `clip-tools` (the ids are in `examples/animation-demos.ts`). Add `?backend=webgl2` to force WebGL 2. The site has a page at each route, and a `404.html` that names an unknown demo. The GitHub Pages workflow deploys the site on every push to `main`. Alternatively, run `npm run build:demo`, serve the repository root, and open `/examples/browser-demo.html`. That page has no route paths, so pick a demo with `?demo=<id>`.

## License

[MIT](LICENSE)
