<img src="assets/logo.svg" alt="ather3d logo" width="88" />

# ather3d

**[Live demo](https://xe3110.github.io/ather3d/)**: WebGPU in your browser, with a one-click switch to WebGL 2.

A strictly typed 3D engine for the web, written in TypeScript and designed for WebGPU first. **You ship only what you use:** every shading model, map type, shadow filter, loader and importer past a lit, shadowed cube is a separate import or a one-line opt-in, and everything you don't use is tree-shaken out of your bundle. It has **zero runtime dependencies**, and a shadowed PBR cube bundles to **68.6 KB minified, 22.2 KB gzipped**. See [Tree-shaking](#tree-shaking) for what each feature adds.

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
- **Five kinds of light.** Directional, point, spot, ambient and hemisphere lights, with up to 8 directional, point and spot lights per frame. Directional, spot and point lights can all cast shadows, several at once, with `basic`, `pcf`, `pcf-soft` or `vsm` (variance shadow map) filtering.
- **Image-based lighting without a dependency.** Equirectangular or cube environments, prefiltered into GGX reflection mips and spherical-harmonic irradiance on the GPU (with a CPU fallback), and a built-in `.hdr` decoder.
- **GPU instancing.** One draw call per pass renders N copies of a mesh.
- **Skinning, morph targets and animation.** glTF skins, morph targets and animation clips load and play through an `AnimationMixer` with step, linear and cubic-spline keyframes. Apps that never animate don't bundle any of it.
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

The loaded root node is added to `scene`, and disposing the result releases its geometries, materials and textures. Skins, morph targets, `TEXCOORD_0` to `TEXCOORD_3` UVs and animation clips load too (`loaded.skins`, `loaded.animations`); see [Animation](#animation). Base-color, emissive, sheen-color and specular-color textures are sampled as sRGB; metallic-roughness, normal, occlusion and physical scalar/vector maps as linear data. Packed textures shared across slots (such as occlusion-roughness-metallic, clearcoat R+G, sheen RGB+A or specular RGB+A) are uploaded once. Images can be embedded, data URIs or external files.

#### glTF extensions

| Extension | What loads |
| --- | --- |
| `KHR_lights_punctual` | Directional, point and spot lights, in `loaded.lights`. The units match ather3d's (lux for directional, candela for point and spot), and the lights shine along their node's −Z axis, so they follow its rotation. Spot cones become `angle` and `penumbra`. glTF has no shadow setting, so they don't cast shadows; pass `lights: false` to skip them. |
| `KHR_materials_clearcoat`, `_sheen`, `_ior`, `_transmission`, `_specular`, `_iridescence`, `_volume`, `_anisotropy`, `_dispersion` | The material moves to the `physical` model with every extension's factors and texture maps (`clearcoatTexture`, `clearcoatRoughnessTexture`, `clearcoatNormalTexture`, `sheenColorTexture`, `sheenRoughnessTexture`, `transmissionTexture`, `specularTexture`, `specularColorTexture`, `iridescenceTexture`, `iridescenceThicknessTexture`, `thicknessTexture`, `anisotropyTexture`). |
| `KHR_materials_unlit`, `KHR_materials_emissive_strength` | The `unlit` model, and an emissive factor scaled by the strength. |
| `KHR_texture_transform` | Per-slot UV `offset`, `rotation`, `scale` and `texCoord` override (`TEXCOORD_0` to `TEXCOORD_3`) on any core or extension texture. Identical transform matrices on a material share one uniform slot. |
| `KHR_mesh_quantization` | Positions, normals, UVs, weights and animation data stored as 8- or 16-bit integers. |
| `EXT_meshopt_compression`, `KHR_meshopt_compression` | Built in, with no dependency: meshoptimizer's vertex codecs (v0 and v1), index codecs (triangles and index sequences), and octahedral, quaternion, exponential and YCoCg `COLOR` filters, checked against the reference decoder. Its 2.7 KB gzipped are fetched on demand, only when a file uses it. |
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

Texture maps:
- **Normal and bump maps:** `normalTexture` (`normalScale`, `normalSignY: -1` for DirectX-style maps) and `bumpTexture` (`bumpScale`, world-space height-field gradient; composes with `normalTexture` when both are set) work in every lit model. Tangents are computed in the shader from screen-space derivatives, so meshes need no tangent attribute, and skinned or morphed meshes work too. `normalMapType: 'object'` reads the map as object-space normals (Three.js `ObjectSpaceNormalMap`), turned into world space by the mesh's and each instance's transform; `normalScale` and `normalSignY` don't apply to it.
- **Vertex displacement maps** (`displacementTexture`, `displacementScale`, `displacementBias`) offset vertices along their normal in the vertex shader (`pos + N * (R * scale + bias)`) on every non-custom model.
- **Alpha maps** (`alphaTexture`) multiply `baseColor` alpha by the texture's green channel (matching Three.js `alphaMap`) before `alphaCutoff` masking or alpha blending.
- **Occlusion and light maps:** `occlusionTexture` (`occlusionStrength`, red channel) darkens indirect lighting, while `lightMapTexture` (`lightMapIntensity`) adds baked diffuse irradiance (commonly paired with `textureTransforms: { lightMap: { texCoord: 1 } }`).
- **Emissive maps** (`emissiveTexture`) are multiplied by `emissiveFactor` (default black, so set a factor to see the map), including on unlit materials.
- **Metallic-roughness & Phong specular maps:** `pbrMaterial` and `physicalMaterial` accept the combined glTF `metallicRoughnessTexture` (G = roughness, B = metallic) as well as separate Three.js-style `roughnessTexture` (G) and `metalnessTexture` (B). `phongMaterial` accepts `specularTexture` (R channel scaling its Blinn-Phong highlight and specular environment reflection; on `unlitMaterial` and `lambertMaterial` it weights `envMapCombine`).
- **Environment maps & image-based lighting (IBL):** set `scene.environment` (`scene.environmentIntensity`, `scene.environmentRotation`) on `SceneGraph` or `envMapTexture` (`envMapIntensity`, `envMapRotation`) per material using an equirectangular 2D texture (8-bit sRGB or 16-bit float `rgba16float` HDR with automatic linear mipmaps) or a prefiltered cube from `prefilterEnvironment()` (see below). Lit models evaluate split-sum analytical `envBRDF` + roughness-driven mip reflections, diffuse sky irradiance, clearcoat reflections and transmissive environment refraction (with chromatic dispersion).
- **Three.js-style environment blending:** on `unlitMaterial`, `lambertMaterial` and `phongMaterial`, `envMapCombine` (Three.js `combine`) blends the environment into the shaded color instead of lighting with it: `'multiply'` tints it, `'mix'` fades to it and `'add'` adds it, weighted by `envMapReflectivity` (Three.js `reflectivity`) times the specular map's red channel. `envMapMode: 'refraction'` looks the environment up along the view ray refracted through the surface (Three.js `CubeRefractionMapping` / `EquirectangularRefractionMapping`, ratio `envMapRefractionRatio`, default `0.98`). The map is sampled sharp, and `envMapIntensity` doesn't apply, as in Three.js.
- **Anisotropic filtering:** `anisotropy` on a texture (Three.js `texture.anisotropy`, up to `renderer.backend.maxAnisotropy`: 16 on WebGPU, and on WebGL 2 with `EXT_texture_filter_anisotropic`) keeps it sharp at glancing angles. It needs linear filtering and mipmaps.
- **Physical extension maps & UV transforms:** `physicalMaterial` also accepts `clearcoatTexture`, `clearcoatRoughnessTexture`, `clearcoatNormalTexture` (`clearcoatNormalScale`), `sheenColorTexture`, `sheenRoughnessTexture`, `transmissionTexture`, `specularTexture` (`specularFactor`), `specularColorTexture`, `iridescenceTexture`, `iridescenceThicknessTexture` (`iridescenceThicknessRange`), `thicknessTexture` (`thickness`, `attenuationDistance`, `attenuationColor`), `anisotropyTexture` (`anisotropy`, `anisotropyRotation`), and `dispersion`. Any material can transform a slot's UVs or pick `TEXCOORD_1` to `TEXCOORD_3` (`geometry.uvs1` to `uvs3`) for it via `textureTransforms: { baseColor: { offset, rotation, scale, texCoord: 1 } }`. A mesh without the set a material reads gets zero UVs for it.

Bump, displacement, light and environment maps (including `scene.environment` and `envMapCombine`) and object-space normal maps need one call to `useExtraMaps()` from `ather3d/shading`. Until then the renderer warns once and ignores those maps. Apps that never call it leave that shader code out of their bundle; it costs about 1.7 KB gzipped. The other maps need no call. `importThreeMaterial()` and `importThreeScene()` call it for you.

```ts
import { useExtraMaps } from 'ather3d/shading';

useExtraMaps(); // once, before rendering
scene.environment = sky; // equirectangular, e.g. an rgba16float HDR texture with generateMipmaps
```

For sharper reflections and correct diffuse light, prefilter the environment into a cube, as Three.js's `PMREMGenerator` does. `prefilterEnvironment()` takes a 2:1 equirectangular texture or a cube texture (`cube: true`, six faces +X, −X, +Y, −Y, +Z, −Z) and returns an `rgba16float` cube: its mips hold GGX reflections from mirror to fully rough, then the diffuse irradiance from 9 spherical-harmonic terms. The GGX blur runs on the GPU (64 importance samples per texel) and falls back to the same math on the CPU when the device can't render to float textures, on the headless backend, or with `cpu: true`. `decodeRGBE()` reads Radiance `.hdr` files. Both are built in with no dependency, and both tree-shake out of apps that don't call them; together they cost about 4.4 KB gzipped.

```ts
import { decodeRGBE, prefilterEnvironment } from 'ather3d/renderer';

const hdr = decodeRGBE(new Uint8Array(await (await fetch('/sky.hdr')).arrayBuffer()));
scene.environment = prefilterEnvironment(scene, renderer, 'sky', hdr); // face size from the source's detail (64–256, or 64–128 on the CPU), or { size }
```

A GPU-made cube lives only on the GPU, so call `prefilterEnvironment()` again after a device loss. Cube textures are sampled only as environment maps and backgrounds.

`scene.background` sets what is drawn behind the scene (Three.js `scene.background`): a linear RGB color, or a texture. A 2D texture is an equirectangular sky around the camera by default, or an image stretched over the view with `scene.backgroundMapping = 'screen'`; a cube texture is a sky. `backgroundIntensity`, `backgroundBlurriness` and `backgroundRotation` work as in Three.js. Blurriness (`0..1`) averages the sky over a cone up to 45° wide, so it works on any texture; a texture with mipmaps, such as one from `prefilterEnvironment()`, blurs more smoothly. A screen image takes `scene.backgroundTransform` (`offset`, `scale`, `rotation` or `matrix`, as on material textures; its UVs run from the top left). HDR and linear textures are tone mapped like the scene; sRGB ones and colors are shown as they are. Textures need one call to `useBackgroundTextures()` from `ather3d/renderer`; colors don't. `importThreeScene()` reads all of these.

```ts
import { useBackgroundTextures } from 'ather3d/renderer';

useBackgroundTextures(); // once; apps that never call it leave the background pass (about 1.8 KB gzipped) out of their bundle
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

The material holds references to its textures, so you can release your own handles after `registerMaterial`. A custom shader can also be raw source, `{ kind: 'raw', key, wgsl, glslVertex, glslFragment }`. Raw shaders must declare the engine's uniform layout: the frame block is described by `FRAME_LAYOUT` in `ather3d/shading`, and it changes when the lighting model changes. New fields are appended at its end (most recently `cameraRight` and `cameraUp`), so a shader that declares an older, shorter frame block still works.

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
- **Ambient**, **hemisphere** and **environment** (`scene.environment`) lighting add up. The renderer's fallback `ambientIntensity` is used only when the scene has none of them.
- **Shadows:** directional, spot and point lights can all set `castShadow: true`. A directional or spot light takes one shadow-map tile and a point light takes six (one per cube face). Up to 8 tiles fit per frame, for example 8 directional or spot casters, or 1 point light plus 2 others; casters past that render unshadowed. With one caster it gets the full `shadowMapSize`. With more, they share a 4×2 atlas of tiles at half that size. Tune each light with `shadow: { bias, normalBias, intensity, extent, near, far, radius }`.
- **VSM shadows** (`shadowType: 'vsm'`): each tile stores depth and depth² in 16-bit floats, blurred in two passes, and the shadow comes from Chebyshev's inequality. The edge width is set by `shadow.radius`, in shadow-map texels (default `8`; `0` is hard), and costs the same at any width. `bias` is not used. Meshes that receive VSM shadows should cast them too, such as the floor: otherwise the blur fades into empty map and the edge stays hard. Overlapping shadows are kept dark by a fixed light bleeding reduction. VSM needs `useVSMShadows()` and, on WebGL 2, `EXT_color_buffer_float`; without them the renderer warns once and uses `pcf-soft`. It costs two extra 16-bit float atlases (up to 16 MB at the default `shadowMapSize`) and two fullscreen blur passes per frame. Apps that call `useVSMShadows()` carry about 1.1 KB more gzipped.
- **Shadow shapes:** shadows follow what the main pass draws. Alpha-tested casters (`alphaMode: 'mask'`) test `baseColor`, `baseColorTexture` alpha and `alphaTexture` against `alphaCutoff`, and displacement maps move the caster's vertices, in every shadow type. Those meshes get their own shadow pipeline; all others share one depth pipeline. As in Three.js, alpha-blended materials cast the mesh's full shape, and casters draw their back faces into the shadow map, or both faces when the material is `doubleSided`; so a single-sided plane facing the light casts no shadow, and a double-sided one does. Custom shaders cast their mesh's shape.
- **Light limit:** past 8 directional, point and spot lights, the extra ones are skipped. Shadow-casting lights are kept first.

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
nod.blendMode = 'additive';
nod.fadeIn(0.2);

const wave = mixer.clipAction(character.animations[3]!);
wave.loop = 'once';
wave.play().startAt(mixer.time + 1); // begins 1 s from now
const off = mixer.on('finished', (e) => {
	if (e.action === wave) wave.crossFadeTo(walk, 0.3);
});
// off() unsubscribes; mixer.on('loop', ...) fires each time a 'repeat' or 'pingpong' action wraps.
```

- **Fades:** `fadeIn(s)` ramps an action's weight up to 1 and `fadeOut(s)` ramps it to 0 and then stops it. `crossFadeTo` and `crossFadeFrom` do both at once. Reversing a crossfade midway continues from the current weights and times, without jumping.
- **Additive layers:** `makeClipAdditive(clip, referenceTime, referenceClip)` subtracts the pose at `referenceTime` seconds (default 0) of `referenceClip` (default the clip itself). The layer's weight scales the change, so weight 2 doubles it.
- **Events and scheduling:** listeners run after the frame's pose is written, so they can start the next transition. `startAt(t)` uses the mixer's clock, `mixer.time`.
- **Clips that play once** hold their last pose when they finish (`clampWhenFinished` is `true`; in Three.js it defaults to `false`). Set it to `false` to stop the action and return to the rest pose.
- **Skinning and morphing run on the GPU.** Each frame, before the shadow and main passes, every skinned or morphed mesh that isn't hidden (off-screen ones included) is deformed once into its own vertex buffer: by a compute shader on WebGPU, and by transform feedback on WebGL 2. Every shading model, shadows and custom shaders draw that buffer unchanged.
- **Up to 8 joints per vertex.** `geometry.joints` and `geometry.weights` hold 4 or 8 values per vertex; the glTF loader fills them from `JOINTS_0`/`WEIGHTS_0` and `JOINTS_1`/`WEIGHTS_1`. A second set that carries no weight is dropped, so 4-joint rigs cost nothing extra. Files with more than 8 joints per vertex keep each vertex's 8 strongest, renormalized, with a warning; the dropped ones carry very little weight in practice. An 8-joint vertex takes 32 more bytes of GPU input than a 4-joint one.
- **Cost:** for a 50,000-vertex mesh with 60 joints, measured by `npm run check:gpu` on an Apple GPU:

  | Where the mesh is deformed | Main-thread time per frame | Time until the GPU is done |
  | --- | --- | --- |
  | GPU (default) | about 0.05 ms | about 0.2 ms |
  | CPU | about 1.4–1.8 ms | about 1.5–1.8 ms |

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
- **Property tracks** use `path: 'property'` and a target from `scalarProperty(owner, key)` or `vectorProperty(owner, key, size)`. They blend, fade and return to rest like transform tracks. The key is type-checked: `scalarProperty` takes only number fields and `vectorProperty` only fields holding numbers in an array, tuple or typed array. The renderer reads materials and lights every frame, so changes show up without re-registering. For a material, animate the object the handle holds (`handle.value`).
- **Cleanup:** a mixer keeps every clip you pass to `clipAction` and a binding to each property those clips animate. On a long-lived mixer, release them when they're no longer needed:
  - `uncacheClip(clip)`, or its Three.js name `uncacheAction(clip)`, removes one clip.
  - `uncacheRoot(node)` removes every clip that animates that node or anything below it.
  - `uncacheOwner(object)` does the same for a single node, material, light or other object. A clip that also animates other objects is removed as well, and those objects return to rest.
  - `dispose()` removes everything, including listeners.

  Whenever a property is no longer animated by any remaining clip, it returns to the value it had before the mixer first touched it. `cachedClipCount` and `bindingCount` show what the mixer still holds.

### Raycasting

```ts
import { Raycaster, type RaycastHit } from 'ather3d/spatial';

const raycaster = new Raycaster();
const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
scene.update();
if (raycaster.raycastNodeFirst(scene.root, { origin: [0, 10, 0], direction: [0, -1, 0] }, hit)) {
	console.log(hit.node?.name, hit.distance, hit.point, hit.instanceIndex);
}
```

### Shader graphs

```ts
import { compileToGLSL300, compileToWGSL, createStandardPBRMaterial } from 'ather3d/shading';

const graph = createStandardPBRMaterial({ label: 'Hero', baseColor: [1, 0.4, 0.2, 1], roughness: 0.3 });
const wgsl = compileToWGSL(graph); // WebGPU
const { vertex, fragment } = compileToGLSL300(graph); // WebGL 2
```

### Importing a Three.js scene

`ather3d/interop-three` converts anything shaped like a Three.js scene (meshes, materials, textures, lights, `environment` and `background`) without importing `three`. Textures can hold pixel data or images: `<img>`, `ImageBitmap`, canvas and video-frame textures are drawn on a 2D canvas and read back. Wait for their images first, because an image that hasn't loaded is skipped with a warning:

```ts
import { importThreeScene, whenThreeImagesReady } from 'ather3d/interop-three';

await whenThreeImagesReady(threeScene); // decodes <img>s and waits for a <video> frame
const root = importThreeScene(threeScene, scene, { renderer });
```

Cross-origin images need `crossOrigin = 'anonymous'` and CORS headers, as in Three.js, or their pixels can't be read. A `<video>` imports as the frame it shows. For other sources, or to upload images your own way, pass `resolveTexture`.

## Tree-shaking

The core bundle, a lit, shadowed PBR scene with orbit controls, is 22.2 KB gzipped. Everything else is added only when your app uses it: some features by importing them, some by one opt-in call. The core holds only what every lit scene needs, plus small correctness fixes such as back-face normals and mirrored meshes.

| Feature | How you get it | Adds (gzipped) |
| --- | --- | ---: |
| Unlit, Lambert, Phong, Toon or Matcap shading | Create that kind of material | 0.2–0.4 KB each |
| Physical shading (clearcoat, sheen, transmission, …) | `physicalMaterial()` | 3.6 KB |
| Custom shader graphs | `customMaterial()` | 0.1 KB plus your graph |
| Bump, displacement, light, environment and object-space normal maps, `scene.environment`, Three.js env blending | `useExtraMaps()` | 1.7 KB |
| VSM shadows | `useVSMShadows()` | 1.1 KB |
| Background textures (sky, cube or screen image, blur, transform) | `useBackgroundTextures()` | 1.8 KB |
| Prefiltered environments and `.hdr` files | `prefilterEnvironment()`, `decodeRGBE()` | 4.4 KB |
| Raycasting | `MeshBVH`, `Raycaster` | 2.4 KB |
| Keyframe animation and skinned or morphed meshes | `AnimationMixer`, `useMeshDeformation()` | 9.8 KB |
| glTF loading | `loadGLB()`, `loadGLTF()` (the meshopt decoder and KTX2 reader load on demand) | 25.7 KB |
| Three.js scene import (including image-backed textures) | `importThreeScene()` | 11.9 KB |

Until you opt in, the renderer warns once and leaves the feature out: maps are ignored, VSM falls back to `pcf-soft`, and background textures aren't drawn. The importers opt in for you. `npm test` builds example apps and checks that unused shading models, every `use…()` opt-in, prefiltering and animation are absent from bundles that don't use them.

## Modules

Import from a subpath to pull in only that subsystem, or from the root `ather3d` for all of them.

| Import | Contents |
| --- | --- |
| `ather3d` | Everything below except `interop-three` |
| `ather3d/math` | `Vec3`/`Quat`/`Mat4`, `[0, 1]` and reverse-Z projections, AABB, frustum, `composeInstanceMatrices` |
| `ather3d/core` | `ResourceRegistry`, `ResourceHandle`, `SceneNode`, `SceneGraph`, light attachments, material factories (`lambertMaterial`, `phongMaterial`, `toonMaterial`, `matcapMaterial`, `physicalMaterial`, `customMaterial`, …) |
| `ather3d/hal` | `GraphicsBackend` contract (including `compressedTextureFormats`), `WebGPUBackend`, `WebGL2Backend`, `HeadlessMockBackend` |
| `ather3d/shading` | Typed `MaterialGraph` AST and custom-graph ops, the Unlit / Lambert / Phong / Toon / Matcap / PBR / Physical shading models, `compileToWGSL`, `compileToGLSL300`, `FRAME_LAYOUT`, `useExtraMaps` |
| `ather3d/spatial` | `MeshBVH`, `Raycaster` |
| `ather3d/renderer` | `Renderer` (shadow-atlas passes + main pass, up to 8 lights, `shadowType`, `meshDeformation`), `useVSMShadows`, `useBackgroundTextures`, box/sphere geometry, `uploadGeometry`, `uploadTexture`, `registerMaterial`, `prefilterEnvironment` (PMREM-style cube environments), `decodeRGBE` (`.hdr` images) |
| `ather3d/controls` | `OrbitController` (damping, `prefers-reduced-motion`) |
| `ather3d/animation` | `AnimationMixer` (fades, crossfades, additive blending, `repetitions`, `setTime`, `uncacheClip`/`uncacheRoot`, `loop`/`finished` events), `AnimationAction` (`syncWith`, `halt`, `warp`), `scalarProperty`/`vectorProperty` arbitrary property tracks, `makeClipAdditive`, `useMeshDeformation` (GPU deformation with a CPU fallback), and `computeSkinMatrices` / `deformGeometry` |
| `ather3d/gltf` | `loadGLB` / `loadGLTF` scene loaders (skins, morph targets, animations, lights and the extensions above, with `decodeDraco` / `transcodeBasis` hooks) and the low-level `parseGLB` container parser (all `AbortSignal`-aware) |
| `ather3d/interop-three` | Opt-in, zero-copy import of any object *shaped like* a Three.js scene: meshes (`uv` to `uv3`), textures and `CubeTexture`s, from pixel data or from images (`<img>`, `ImageBitmap`, canvas or video frame, read back through a 2D canvas; `await whenThreeImagesReady(scene)` first so they have loaded), honoring `flipY` and `anisotropy` (`importThreeTexture`; a custom `resolveTexture` returns images as decoded and the importer flips their UVs for `flipY`), the Basic / Lambert / Phong / Toon / Matcap / Standard / Physical materials (including `alphaMap`, `lightMap`, `bumpMap`, `displacementMap`, separate `roughnessMap`/`metalnessMap`, `specularMap`, `specularIntensityMap`/`specularColorMap`, `gradientMap`, `matcap`, `envMap`, physical maps, UV transforms (`offset`, `repeat`, `rotation`, `center`, or the explicit `matrix` Three.js's glTF loader sets) and `channel`s, `normalMapType`, and Basic / Lambert / Phong `combine`, `reflectivity`, `refractionRatio` and refraction-mapped `envMap`s; it calls `useExtraMaps()` for you), `Scene.environment`, `Scene.background` (a color, a texture or a cube texture, with `backgroundIntensity`, `backgroundBlurriness`, `backgroundRotation`, and a screen image's UV transform and orientation), and the five light kinds. It uses structural typing only and never imports `three`. |

The package ships ES2024 JavaScript and `.d.ts` typings with source maps, and works with any ESM bundler or with Node ≥ 20.

## Size and speed

Compared with Three.js r188:

| | Three.js r188 | ather3d |
| --- | ---: | ---: |
| Shadowed PBR cube bundle, minified *(vs. `WebGLRenderer`)* | 522.5 KB | **68.6 KB** |
| Same bundle, gzip level 9 | 125.6 KB | **22.2 KB** |
| Raycast on a 100k-triangle mesh, per ray *(vs. `three-mesh-bvh`; both SAH BVHs)* | ~1.3 µs | **~1.0 µs** |
| BVH build for a 100k-triangle mesh *(vs. `three-mesh-bvh`)* | ~61 ms | **~46 ms** |
| Raycast on a 100k-triangle mesh, per ray *(vs. the core `Raycaster`, which has no BVH)* | ~4.9 ms | **~1.0 µs** |
| Update a 10,001-node scene with 10 moved nodes *(vs. `updateMatrixWorld`)* | ~0.3 ms | **~0.004 ms** |

How to read these numbers:
- **Bundle size:** ather3d is smaller largely because it does less (see below). The comparison is the same scene, not the same feature set.
- **Raycasting:** against `three-mesh-bvh`, which is what most production Three.js apps use, ather3d is about 1.1–1.7× faster per ray and about 1.3× faster to build. Both report the same nearest hit on all 1,001 test rays. The core `Raycaster` row is included because it is Three.js's default, but it scans every triangle.
- **Scene updates:** ather3d only visits the path from each moved node to the root (12 nodes here). `updateMatrixWorld()` visits all 10,001 by design.
- **Variance:** timings are medians from `npm run audit:bench-vs-three` and vary by roughly ±20% between runs. Run `npm run audit:setup` once to fetch Three.js r188 and `three-mesh-bvh` into the gitignored `upstream/` folder. Methodology is in [`ATHER3D_ARCHITECTURE.md`](ATHER3D_ARCHITECTURE.md) and [`IMPLEMENTATION_REPORT.md`](IMPLEMENTATION_REPORT.md).

## Not supported yet

- UV sets past `TEXCOORD_3` (a `texCoord` of 4 or more falls back to `TEXCOORD_0`)
- Screen-space background refraction for transmissive meshes (transmission refracts direct lights with volume absorption and dispersion, and alpha-blends over the scene)
- A built-in Draco decoder or Basis transcoder (supply your own; see [glTF extensions](#gltf-extensions))
- More than 8 joints per vertex (each vertex keeps its 8 strongest)
- Cascaded shadow maps, more than 8 shadow-map tiles per frame, and a shadow resolution per light (one `shadowMapSize` applies to all)
- More than 8 directional, point and spot lights per frame (extra lights are skipped)
- Light probes, area (rect) lights and light cookies
- Post-processing, and cube textures outside environment maps and backgrounds
- Rebuilding a GPU-made `prefilterEnvironment()` cube after a device loss (call it again; a CPU-made one is restored like any texture)
- `.hdr` files with old-style run-length encoding or an orientation other than `-Y height +X width` (`decodeRGBE()` throws on them)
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
npm run build:demo  # examples/browser-demo.ts → dist/browser-demo.js
npm run audit:setup # once: fetch Three.js r188 + three-mesh-bvh into upstream/ (gitignored)
npm run audit:bench-vs-three  # bundle size and benchmarks vs. Three.js
```

`npm test` runs on a mock backend that never compiles shaders. Run `npm run check:gpu` after changing shaders, lighting or the backends: it opens headless Chrome with WebGPU enabled, compiles every shader variant on both backends, renders light and shadow test scenes and checks their pixels. It also checks that GPU mesh deformation matches the CPU path pixel for pixel (with 4 and 8 joints per vertex), survives a lost WebGL context, and costs less main-thread time, and it prints the timings. It draws BC7, ETC2 and ASTC textures, whichever the device supports, and checks them against the same color uncompressed. Each physical-material texture map is drawn against a texel that switches its feature off, so a map the shader ignores fails. VSM shadows are checked for edge width against the blur radius, for light bleeding where shadows overlap, for a blocker that moved, and for every light kind in the atlas. Point-light shadows (PCF and VSM) are checked across the seams between cube faces. Bump, displacement, light, alpha, roughness, metalness and specular maps each get a scene in which the map must change the pixels, alpha-tested and displaced casters must cast their silhouette (with PCF and VSM shadows, and through `TEXCOORD_1`), a double-sided plane facing the light must cast a shadow and a single-sided one must not (mirrored or not), back faces of double-sided meshes must flip their normal, normal map and bump, mirrored meshes must keep their front faces, object-space normal maps must turn with their mesh and its instances, `envMapCombine` must multiply, mix and add by its weight and refract into what lies behind, a texture seen edge-on must stay sharp with anisotropy and blur without it, and color, sky, cube and screen backgrounds must face, turn, dim, move and blur as set (with or without mipmaps), Three.js texture transforms must land on the texels real Three.js picks, and environment maps are checked for mirror and rough reflections, rotation, diffuse light on non-metals and unlit reflections. `TEXCOORD_2` and `TEXCOORD_3`, toon gradient maps and matcaps (one color per view-space quadrant) each get a scene too. Cube textures are checked face by face, and `prefilterEnvironment()` is checked on the GPU and the CPU for mirror, rotated, rough-metal, dielectric and Lambert lighting against the expected colors, and for agreement between the two paths. It needs Chrome or Chromium (set `CHROME_PATH` to choose one) and a GPU, so it is not part of `npm test`.

To see the browser demo locally, run `npm run build:demo`, serve the repository root over HTTP (for example `python3 -m http.server`), and open `/examples/browser-demo.html`. Add `?backend=webgl2` to force WebGL 2. `npm run build:site` builds the same demo as a static site in `dist/site/`; the GitHub Pages workflow deploys it on every push to `main`.

## License

[MIT](LICENSE)
