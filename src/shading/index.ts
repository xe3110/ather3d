import type { CameraAttachment, ClipPlane, DirectionalLightAttachment, LightShadowOptions, MaterialData, MeshAttachment, PointLightAttachment, SceneFog, SceneNode, SpotLightAttachment, TextureData, ToneMapping, UVSet } from '../core/index.ts';
import type { AABB, Frustum, Mat4, Vec3 } from '../math/index.ts';
export type { ToneMapping } from '../core/index.ts';
export { useFog, useClippingPlanes, useToneMapping, toneMapFunction } from './effects.ts';
export { useRectAreaLights, useRectAreaLightShadows } from './use-rect-lights.ts';
export { useLightCutoff } from './light-cutoff.ts';
export { useShadowCulling } from './shadow-culling.ts';
export { useLightCookies } from './light-cookies.ts';
export { useCubeMaps } from './cube-maps.ts';
export { useClusteredLighting } from './clustered-lights.ts';
export { skinShading } from './skin.ts';
import { instanceNormal } from './instance-normal.ts';
import type { ExtraMapCode, ExtraMapHelpers, createExtraMaps } from './extra-maps.ts';
import type { GPUTextureRef, GraphicsBackend, TextureDescriptor } from '../hal/index.ts';

export type ShaderDataType = 'f32' | 'i32' | 'u32' | 'bool' | 'vec2f' | 'vec3f' | 'vec4f' | 'mat4x4f';
export type VectorDataType = 'vec2f' | 'vec3f' | 'vec4f';

export type ShadingModel = 'unlit' | 'lambert' | 'phong' | 'toon' | 'matcap' | 'pbr' | 'physical' | 'skin' | 'custom';

export type BuiltinInputName =
	| 'uv'
	| 'worldPos'
	| 'worldNormal'
	| 'viewDir'
	| 'lightDir'
	| 'baseColor'
	| 'customParams';

export type ShaderNode<T extends ShaderDataType = ShaderDataType> =
	| { readonly op: 'const'; readonly type: T; readonly value: readonly number[] }
	| { readonly op: 'uniform'; readonly type: T; readonly name: string; readonly defaultValue: readonly number[] }
	| { readonly op: 'input'; readonly type: T; readonly name: BuiltinInputName }
	| { readonly op: 'add' | 'sub' | 'mul' | 'div'; readonly type: T; readonly left: ShaderNode<T>; readonly right: ShaderNode<T> }
	| { readonly op: 'scale'; readonly type: T; readonly value: ShaderNode<T>; readonly factor: ShaderNode<'f32'> }
	| { readonly op: 'clamp'; readonly type: T; readonly value: ShaderNode<T>; readonly min: number; readonly max: number }
	| { readonly op: 'sin' | 'cos' | 'abs' | 'normalize'; readonly type: T; readonly value: ShaderNode<T> }
	| { readonly op: 'pow'; readonly type: T; readonly base: ShaderNode<T>; readonly exp: ShaderNode<T> }
	| { readonly op: 'mix'; readonly type: T; readonly a: ShaderNode<T>; readonly b: ShaderNode<T>; readonly t: ShaderNode<'f32'> }
	| { readonly op: 'smoothstep'; readonly type: T; readonly edge0: ShaderNode<T>; readonly edge1: ShaderNode<T>; readonly x: ShaderNode<T> }
	| { readonly op: 'dot'; readonly type: T; readonly left: ShaderNode<VectorDataType>; readonly right: ShaderNode<VectorDataType> }
	| { readonly op: 'texture'; readonly type: T; readonly slot: 'baseColor' | 'alpha'; readonly value: ShaderNode<'vec2f' | 'vec3f'> }
	| { readonly op: 'swizzle'; readonly type: T; readonly value: ShaderNode<VectorDataType>; readonly components: string }
	| { readonly op: 'vec3'; readonly type: T; readonly x: ShaderNode<'f32'>; readonly y: ShaderNode<'f32'>; readonly z: ShaderNode<'f32'> }
	| { readonly op: 'vec4'; readonly type: T; readonly rgb: ShaderNode<'vec3f'>; readonly a: ShaderNode<'f32'> };

/**
 * Dual-backend custom shader specification.
 * - `kind: 'graph'`: write once using typed `ShaderNode<'vec4f'>` AST; compiles to both WGSL and GLSL 300 es.
 * - `kind: 'raw'`: supply explicit WGSL + GLSL 300 es source sharing the standard `FrameUniforms`, `ObjectUniforms`, and `MaterialUniforms` layout.
 */
export type CustomShaderSpec =
	| {
			readonly kind: 'graph';
			readonly key: string;
			readonly color: ShaderNode<'vec4f'>;
	  }
	| {
			readonly kind: 'raw';
			readonly key: string;
			readonly wgsl: string;
			readonly glslVertex: string;
			readonly glslFragment: string;
	  };

// ---- Typed Shader AST Constructors ----

export function f32(value: number): ShaderNode<'f32'> {
	return { op: 'const', type: 'f32', value: [value] };
}

export function vec2f(x: number, y: number): ShaderNode<'vec2f'> {
	return { op: 'const', type: 'vec2f', value: [x, y] };
}

export function vec3f(x: number, y: number, z: number): ShaderNode<'vec3f'> {
	return { op: 'const', type: 'vec3f', value: [x, y, z] };
}

export function vec4f(x: number, y: number, z: number, w: number): ShaderNode<'vec4f'> {
	return { op: 'const', type: 'vec4f', value: [x, y, z, w] };
}

export function uniform<T extends ShaderDataType>(
	name: string,
	type: T,
	defaultValue: readonly number[],
): ShaderNode<T> {
	return { op: 'uniform', type, name, defaultValue };
}

export function uv(): ShaderNode<'vec2f'> {
	return { op: 'input', type: 'vec2f', name: 'uv' };
}

export function worldPos(): ShaderNode<'vec3f'> {
	return { op: 'input', type: 'vec3f', name: 'worldPos' };
}

export function worldNormal(): ShaderNode<'vec3f'> {
	return { op: 'input', type: 'vec3f', name: 'worldNormal' };
}

export function viewDir(): ShaderNode<'vec3f'> {
	return { op: 'input', type: 'vec3f', name: 'viewDir' };
}

export function lightDir(): ShaderNode<'vec3f'> {
	return { op: 'input', type: 'vec3f', name: 'lightDir' };
}

export function baseColorInput(): ShaderNode<'vec4f'> {
	return { op: 'input', type: 'vec4f', name: 'baseColor' };
}

export function customParams(): ShaderNode<'vec4f'> {
	return { op: 'input', type: 'vec4f', name: 'customParams' };
}

export function add<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'add', type: left.type, left, right };
}

export function sub<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'sub', type: left.type, left, right };
}

export function mul<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'mul', type: left.type, left, right };
}

export function div<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'div', type: left.type, left, right };
}

export function scale<T extends VectorDataType>(value: ShaderNode<T>, factor: ShaderNode<'f32'>): ShaderNode<T> {
	return { op: 'scale', type: value.type, value, factor };
}

export function clamp<T extends ShaderDataType>(value: ShaderNode<T>, min: number, max: number): ShaderNode<T> {
	return { op: 'clamp', type: value.type, value, min, max };
}

export function sin<T extends 'f32' | VectorDataType>(value: ShaderNode<T>): ShaderNode<T> {
	return { op: 'sin', type: value.type, value };
}

export function cos<T extends 'f32' | VectorDataType>(value: ShaderNode<T>): ShaderNode<T> {
	return { op: 'cos', type: value.type, value };
}

export function abs<T extends 'f32' | VectorDataType>(value: ShaderNode<T>): ShaderNode<T> {
	return { op: 'abs', type: value.type, value };
}

export function normalize<T extends VectorDataType>(value: ShaderNode<T>): ShaderNode<T> {
	return { op: 'normalize', type: value.type, value };
}

export function pow<T extends 'f32' | VectorDataType>(base: ShaderNode<T>, exp: ShaderNode<T>): ShaderNode<T> {
	return { op: 'pow', type: base.type, base, exp };
}

export function mix<T extends 'f32' | VectorDataType>(
	a: ShaderNode<T>,
	b: ShaderNode<T>,
	t: ShaderNode<'f32'>,
): ShaderNode<T> {
	return { op: 'mix', type: a.type, a, b, t };
}

export function smoothstep<T extends 'f32' | VectorDataType>(
	edge0: ShaderNode<T>,
	edge1: ShaderNode<T>,
	x: ShaderNode<T>,
): ShaderNode<T> {
	return { op: 'smoothstep', type: x.type, edge0, edge1, x };
}

export function dot<T extends VectorDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<'f32'> {
	return { op: 'dot', type: 'f32', left, right };
}

export function swizzle1(value: ShaderNode<VectorDataType>, component: 'x' | 'y' | 'z' | 'w' | 'r' | 'g' | 'b' | 'a'): ShaderNode<'f32'> {
	return { op: 'swizzle', type: 'f32', value, components: component };
}

export function swizzle2(value: ShaderNode<VectorDataType>, components: 'xy' | 'rg' | 'zw' | 'ba'): ShaderNode<'vec2f'> {
	return { op: 'swizzle', type: 'vec2f', value, components };
}

export function swizzle3(value: ShaderNode<'vec3f' | 'vec4f'>, components: 'xyz' | 'rgb'): ShaderNode<'vec3f'> {
	return { op: 'swizzle', type: 'vec3f', value, components };
}

/**
 * Reads the custom material's `baseColorTexture` or `alphaTexture`, which the material must have: a 2D texture at a
 * UV (`vec2f`), a cube texture along a direction (`vec3f`, any length), or a 3D one (`createVolumeTexture()`) at a `vec3f` from 0 to 1.
 */
export function sampleTexture(slot: 'baseColor' | 'alpha', at: ShaderNode<'vec2f' | 'vec3f'>): ShaderNode<'vec4f'> {
	return { op: 'texture', type: 'vec4f', slot, value: at };
}

export function vec3FromScalars(x: ShaderNode<'f32'>, y: ShaderNode<'f32'>, z: ShaderNode<'f32'>): ShaderNode<'vec3f'> {
	return { op: 'vec3', type: 'vec3f', x, y, z };
}

export function vec4FromVec3(rgb: ShaderNode<'vec3f'>, a: ShaderNode<'f32'>): ShaderNode<'vec4f'> {
	return { op: 'vec4', type: 'vec4f', rgb, a };
}

// ---- Material Graph Contracts & Tree-Shakeable Builders ----

export type MaterialTextureSlot =
	| 'baseColor'
	| 'mr'
	| 'normal'
	| 'occlusion'
	| 'emissive'
	| 'clearcoat'
	| 'clearcoatRoughness'
	| 'clearcoatNormal'
	| 'sheenColor'
	| 'sheenRoughness'
	| 'transmission'
	| 'specular'
	| 'specularColor'
	| 'iridescence'
	| 'iridescenceThickness'
	| 'thickness'
	| 'anisotropy'
	| 'alpha'
	| 'lightMap'
	| 'bump'
	| 'displacement'
	| 'roughness'
	| 'metalness'
	| 'envMap'
	| 'gradient'
	| 'matcap';

export interface MaterialTextureSlotMeta {
	/** Canonical slot index: WGSL texture `@binding(1 + index * 2)` and sampler `@binding(2 + index * 2)`. */
	readonly index: number;
	/**
	 * Slot name. The WGSL texture is `${slot}Tex`, the GLSL sampler `u_${slot}Tex` and the
	 * `MaterialData` field `${slot}Texture` (`mr` reads `metallicRoughnessTexture`).
	 */
	readonly slot: MaterialTextureSlot;
	/** Texture bound when the slot is empty: a flat normal for normal maps, white otherwise. */
	readonly fallback?: 'normal';
}

/** The 12 shared texture slots built-in shading models may sample. Models list extra slots in `ShadingModelDef.textures`. */
export const MATERIAL_TEXTURE_SLOTS: readonly MaterialTextureSlotMeta[] = [
	{ index: 0, slot: 'baseColor' },
	{ index: 1, slot: 'mr' },
	{ index: 2, slot: 'normal', fallback: 'normal' },
	{ index: 3, slot: 'occlusion' },
	{ index: 4, slot: 'emissive' },
	{ index: 17, slot: 'alpha' },
	{ index: 18, slot: 'lightMap' },
	{ index: 19, slot: 'bump' },
	{ index: 20, slot: 'displacement' },
	{ index: 21, slot: 'roughness' },
	{ index: 22, slot: 'metalness' },
	{ index: 23, slot: 'envMap' },
];

/** Number of canonical texture slot indices (`0..25`) across all shading models. */
export const MATERIAL_TEXTURE_SLOT_COUNT = 26;

/** The texture slots a shading model may sample, in index order. */
export function textureSlotsOf(def: ShadingModelDef): readonly MaterialTextureSlotMeta[] {
	return def.textures ?? MATERIAL_TEXTURE_SLOTS;
}

/** The `MaterialData` field holding a slot's texture. */
export function materialTextureKey(slot: MaterialTextureSlot): string {
	// Kept: looking a material's field up by a string made anew each time is several times slower.
	return (_textureKeys[slot] ??= slot === 'mr' ? 'metallicRoughnessTexture' : `${slot}Texture`);
}
const _textureKeys: Partial<Record<MaterialTextureSlot, string>> = {};

export interface MaterialTextureBinding {
	readonly slot: MaterialTextureSlot;
	/** Reuse another active slot's bound GPU texture (for example packed ORM, clearcoat R+G, sheen RGB+A, specular RGB+A, iridescence R+G). */
	readonly sampleFrom?: MaterialTextureSlot;
	/** UV attribute set (`0` to `11` for `TEXCOORD_0` to `TEXCOORD_11`, default `0`). */
	readonly uvSet?: UVSet;
	/** Index into `u_uvTransforms` (`0 .. uvTransformCount - 1`), or `undefined` for identity UV. */
	readonly uvTransform?: number;
	/** The texture is a cube (`texture_cube` / `samplerCube`), sampled by direction: `envMap`'s, or a custom material's. Or it is a custom material's 3D one. */
	readonly cube?: boolean | '3d';
}

export interface MaterialGraph {
	readonly label: string;
	readonly shadingModel?: ShadingModel;
	readonly baseColor: ShaderNode<'vec4f'>;
	readonly metallic: ShaderNode<'f32'>;
	readonly roughness: ShaderNode<'f32'>;
	readonly receiveShadows: boolean;
	readonly hasBaseColorTexture?: boolean;
	readonly hasMetallicRoughnessTexture?: boolean;
	readonly hasNormalTexture?: boolean;
	readonly hasOcclusionTexture?: boolean;
	readonly hasEmissiveTexture?: boolean;
	/** Active texture bindings (including physical extension maps, shared packed textures, `TEXCOORD_1`, and `KHR_texture_transform` indices). */
	readonly textures?: readonly MaterialTextureBinding[];
	/** Number of `KHR_texture_transform` matrices uploaded in `u_uvTransforms` (2 `vec4f`s each). */
	readonly uvTransformCount?: number;
	readonly alphaMode?: 'opaque' | 'mask' | 'blend';
	readonly emissiveFactor?: readonly [number, number, number];
	readonly customColor?: ShaderNode<'vec4f'>;
	/** The normal map holds object-space normals (Three.js `ObjectSpaceNormalMap`) instead of tangent-space ones. */
	readonly objectSpaceNormals?: boolean;
	/** Lit models: add the scene's light probes (`FRAME_LAYOUT.probe`) to the ambient light. */
	readonly lightProbe?: boolean;
	/**
	 * With `lightProbe`: also blend, per pixel, every local probe that reaches the object. The renderer uploads them
	 * in a table (`probeTex` / `u_probeTex`, group 2 binding 1) and passes per draw where its list of them starts and
	 * how long it is, in `ObjectUniforms.probe` (`u_objProbe`).
	 */
	readonly localProbes?: boolean;
	/**
	 * Blend, per pixel, the reflection probes that reach the object into every environment lookup (`sampleEnv`), in
	 * place of the environment map where they reach. The renderer passes per draw where its list of them starts in
	 * the probe table (`ObjectUniforms.probe.zw`), and binds their captures (`reflTex`, group 2 bindings 2 and 3).
	 * Only shaders that look up an environment use it.
	 */
	readonly reflectionProbes?: boolean;
	/**
	 * Write linear HDR radiance, not tone-mapped and gamma-encoded color (and alpha 1 unless blended), for a target of
	 * this format: reflection-probe captures. `rgba8unorm` stores √(radiance ÷ 4), so it holds light up to 4.
	 */
	readonly hdrOutput?: 'rgba16float' | 'rgba8unorm' | 'srgb';
	/**
	 * Unlit, Lambert and Phong: blend the environment map into the shaded color the way Three.js's `combine` does
	 * (with `u_reflectivity` and the specular map's red channel), instead of lighting with it.
	 */
	readonly envCombine?: 'multiply' | 'mix' | 'add';
	/** With `envCombine`: look the environment up along the refracted view ray (`u_refractionRatio`), not the reflected one. */
	readonly envRefraction?: boolean;
	/** Both faces are drawn: back faces flip their normal (and normal, bump and clearcoat maps), as glTF and Three.js do. */
	readonly doubleSided?: boolean;
	/** Multiply the base color by the vertex colors (`@location(10)` / `a_color`, RGBA). */
	readonly vertexColors?: boolean;
	/**
	 * Draw camera-facing quads instead of the mesh's triangles: `'points'`, one quad per vertex (a `point-quads`
	 * pipeline), `u_pointSize` pixels wide; `'sprite'`, the geometry's quad turned to face the camera; `'lines'`, one
	 * quad per segment (a `segment-quads` pipeline), `|u_pointSize|` wide with round ends, in pixels when negative and
	 * in world units when positive. Needs the vertex code `usePrimitives()` (`ather3d/primitives`) registers.
	 */
	readonly primitive?: 'points' | 'sprite' | 'lines';
	/** @internal Vertex code of its own (GPU particles), instead of `primitive`'s or a mesh's. */
	readonly vertexCode?: PrimitiveVertexCode;
	/** Apply distance fog (`frame.fogColor` / `frame.fogParams`) when `useFog()` is enabled. */
	readonly fog?: boolean;
	/** Tone-mapping operator (default `'aces'`; modes other than `'aces'` need `useToneMapping()`). */
	readonly toneMapping?: ToneMapping;
	/** Number of active global clipping planes (`0..6`, in `frame.clipPlanes`). Needs `useClippingPlanes()`. */
	readonly globalClipCount?: number;
	/** Number of active per-material local clipping planes (`0..6`, in `u_localClipPlanes`). Needs `useClippingPlanes()`. */
	readonly localClipCount?: number;
	/** Discard only when clipped by ALL local planes instead of ANY. */
	readonly clipIntersection?: boolean;
	/** Shade the inside seen through a cut as a flat lid on the clipping plane (`clipCaps`). Needs `doubleSided`. */
	readonly clipCaps?: boolean;
	/**
	 * Add the frame's rect area lights (`useRectAreaLights()`): their diffuse light, or with `'specular'` their
	 * highlights too, which read the LTC table bound with the pipeline's lookup texture 0.
	 */
	readonly rectLights?: 'diffuse' | 'specular';
	/** Tint lights by their cookies (`useLightCookies()`): the layers of the texture array at lookup texture 1. */
	readonly cookies?: number;
	/** Add the bounced light of a grid of probes (`createLiveLight()`), at lookup texture 7. */
	readonly liveLight?: true;
	/** Shade only the lights of the pixel's cluster (`useClusteredLighting()`), from the light table. */
	readonly clustered?: boolean;
}

export interface MaterialGraphBaseOptions {
	readonly label?: string;
	readonly baseColor?: readonly [number, number, number, number];
	readonly receiveShadows?: boolean;
	readonly hasBaseColorTexture?: boolean;
	readonly hasNormalTexture?: boolean;
	readonly hasOcclusionTexture?: boolean;
	readonly hasEmissiveTexture?: boolean;
	readonly textures?: readonly MaterialTextureBinding[];
	readonly uvTransformCount?: number;
	readonly alphaMode?: 'opaque' | 'mask' | 'blend';
	readonly emissiveFactor?: readonly [number, number, number];
}

export interface StandardPBROptions extends MaterialGraphBaseOptions {
	readonly metallic?: number;
	readonly roughness?: number;
	readonly hasMetallicRoughnessTexture?: boolean;
}

function buildGraph(shadingModel: ShadingModel, defaultLabel: string, options: StandardPBROptions & { readonly customColor?: ShaderNode<'vec4f'> }): MaterialGraph {
	return {
		label: options.label ?? defaultLabel,
		shadingModel,
		baseColor: uniform('u_baseColor', 'vec4f', options.baseColor ?? [1, 1, 1, 1]),
		metallic: clamp(uniform('u_metallic', 'f32', [options.metallic ?? 0.2]), 0, 1),
		roughness: clamp(uniform('u_roughness', 'f32', [options.roughness ?? 0.45]), 0.04, 1),
		receiveShadows: options.receiveShadows ?? (shadingModel !== 'unlit'),
		...(options.hasBaseColorTexture !== undefined ? { hasBaseColorTexture: options.hasBaseColorTexture } : {}),
		...(options.hasMetallicRoughnessTexture !== undefined ? { hasMetallicRoughnessTexture: options.hasMetallicRoughnessTexture } : {}),
		...(options.hasNormalTexture !== undefined ? { hasNormalTexture: options.hasNormalTexture } : {}),
		...(options.hasOcclusionTexture !== undefined ? { hasOcclusionTexture: options.hasOcclusionTexture } : {}),
		...(options.hasEmissiveTexture !== undefined ? { hasEmissiveTexture: options.hasEmissiveTexture } : {}),
		...(options.textures !== undefined ? { textures: options.textures } : {}),
		...(options.uvTransformCount !== undefined ? { uvTransformCount: options.uvTransformCount } : {}),
		...(options.alphaMode !== undefined ? { alphaMode: options.alphaMode } : {}),
		...(options.emissiveFactor !== undefined ? { emissiveFactor: options.emissiveFactor } : {}),
		...(options.customColor !== undefined ? { customColor: options.customColor } : {}),
	};
}

export function createUnlitMaterial(options: MaterialGraphBaseOptions = {}): MaterialGraph {
	useShadingModel(unlitShading);
	return buildGraph('unlit', 'Unlit', { ...options, receiveShadows: false });
}

export function createLambertMaterial(options: MaterialGraphBaseOptions = {}): MaterialGraph {
	useShadingModel(lambertShading);
	return buildGraph('lambert', 'Lambert', options);
}

export function createPhongMaterial(options: MaterialGraphBaseOptions = {}): MaterialGraph {
	useShadingModel(phongShading);
	return buildGraph('phong', 'Phong', options);
}

export function createToonMaterial(options: MaterialGraphBaseOptions = {}): MaterialGraph {
	useShadingModel(toonShading);
	return buildGraph('toon', 'Toon', options);
}

export function createMatcapMaterial(options: MaterialGraphBaseOptions = {}): MaterialGraph {
	useShadingModel(matcapShading);
	return buildGraph('matcap', 'Matcap', { ...options, receiveShadows: false });
}

export function createStandardPBRMaterial(options: StandardPBROptions = {}): MaterialGraph {
	return buildGraph('pbr', 'StandardPBR', options);
}

export function createPhysicalMaterial(options: StandardPBROptions = {}): MaterialGraph {
	useShadingModel(physicalShading);
	return buildGraph('physical', 'PhysicalPBR', options);
}

export function createCustomMaterial(
	color: ShaderNode<'vec4f'>,
	options: MaterialGraphBaseOptions = {},
): MaterialGraph {
	useShadingModel(customShading);
	return buildGraph('custom', 'CustomShader', { ...options, customColor: color });
}

// ---- AST Expression Emitter (WGSL & GLSL 300 es) ----

/** Base float count of `MaterialUniforms` without UV transforms (60 floats = 240 bytes). */
export const MATERIAL_UNIFORM_FLOATS = 60;

/**
 * Every uniform a material graph may reference, with its type. They make up the fixed
 * 240-byte base `MaterialUniforms` block the renderer uploads for each draw. A graph that
 * references any other name is rejected at compile time, because nothing would upload it.
 * Pass per-material values to custom shaders through `customParams()` (`u_custom0`).
 */
export const MATERIAL_UNIFORMS: ReadonlyMap<string, ShaderDataType> = new Map<string, ShaderDataType>([
	['u_baseColor', 'vec4f'],
	['u_metallic', 'f32'],
	['u_roughness', 'f32'],
	['u_ior', 'f32'],
	['u_transmission', 'f32'],
	['u_emissive', 'vec3f'],
	['u_alphaCutoff', 'f32'],
	['u_specularColor', 'vec3f'],
	['u_shininess', 'f32'],
	['u_sheenColor', 'vec3f'],
	['u_sheen', 'f32'],
	['u_clearcoat', 'f32'],
	['u_clearcoatRoughness', 'f32'],
	['u_sheenRoughness', 'f32'],
	['u_iridescence', 'f32'],
	['u_toonSteps', 'f32'],
	['u_rimStrength', 'f32'],
	['u_iridescenceIOR', 'f32'],
	['u_normalScale', 'f32'],
	['u_custom0', 'vec4f'],
	['u_occlusionStrength', 'f32'],
	['u_normalSignY', 'f32'],
	['u_clearcoatNormalScale', 'f32'],
	['u_specularFactor', 'f32'],
	['u_attenuationColor', 'vec3f'],
	['u_invAttenuationDist', 'f32'],
	['u_thickness', 'f32'],
	['u_dispersion', 'f32'],
	['u_anisotropy', 'f32'],
	['u_anisotropyRotation', 'f32'],
	['u_iridescenceThicknessMin', 'f32'],
	['u_iridescenceThicknessMax', 'f32'],
	['u_lightMapIntensity', 'f32'],
	['u_bumpScale', 'f32'],
	['u_displacementScale', 'f32'],
	['u_displacementBias', 'f32'],
	['u_envMapIntensity', 'f32'],
	['u_envMapRotation', 'f32'],
	['u_reflectivity', 'f32'],
	['u_refractionRatio', 'f32'],
	['u_pointSize', 'f32'],
	['u_rotation', 'f32'],
	// Dashed lines: dash and gap lengths, the scale of the line's distances, and how far along the pattern starts.
	['u_dashSize', 'f32'],
	['u_gapSize', 'f32'],
	['u_dashScale', 'f32'],
	['u_dashOffset', 'f32'],
]);

function emitInput(name: BuiltinInputName, target: 'wgsl' | 'glsl'): string {
	const wgsl = target === 'wgsl';
	switch (name) {
		case 'uv': return wgsl ? 'in.uv' : 'v_uv';
		case 'worldPos': return wgsl ? 'in.worldPos' : 'v_worldPos';
		case 'worldNormal': return wgsl ? 'normalize(in.normal)' : 'normalize(v_normal)';
		case 'viewDir': return wgsl ? 'normalize(frame.cameraPos - in.worldPos)' : 'normalize(u_cameraPos - v_worldPos)';
		case 'lightDir': return wgsl ? 'primaryLightDir(in.worldPos)' : 'primaryLightDir(v_worldPos)';
		case 'baseColor': return 'albedo';
		case 'customParams': return wgsl ? 'mat.u_custom0' : 'u_custom0';
	}
}

function emitExpr(node: ShaderNode<ShaderDataType>, target: 'wgsl' | 'glsl'): string {
	switch (node.op) {
		case 'const': {
			if (node.type === 'f32') return node.value[0]!.toFixed(5);
			const prefix =
				target === 'wgsl'
					? node.type
					: node.type === 'vec2f'
						? 'vec2'
						: node.type === 'vec3f'
							? 'vec3'
							: 'vec4';
			return `${prefix}(${node.value.map((v) => v.toFixed(5)).join(', ')})`;
		}
		case 'uniform':
			return target === 'wgsl' ? `mat.${node.name}` : node.name;
		case 'input':
			return emitInput(node.name, target);
		case 'add':
			return `(${emitExpr(node.left, target)} + ${emitExpr(node.right, target)})`;
		case 'sub':
			return `(${emitExpr(node.left, target)} - ${emitExpr(node.right, target)})`;
		case 'mul':
			return `(${emitExpr(node.left, target)} * ${emitExpr(node.right, target)})`;
		case 'div':
			return `(${emitExpr(node.left, target)} / ${emitExpr(node.right, target)})`;
		case 'scale':
			return `(${emitExpr(node.value, target)} * ${emitExpr(node.factor, target)})`;
		case 'clamp':
			return `clamp(${emitExpr(node.value, target)}, ${node.min.toFixed(5)}, ${node.max.toFixed(5)})`;
		case 'sin':
		case 'cos':
		case 'abs':
		case 'normalize':
			return `${node.op}(${emitExpr(node.value, target)})`;
		case 'pow':
			return `pow(${emitExpr(node.base, target)}, ${emitExpr(node.exp, target)})`;
		case 'mix':
			return `mix(${emitExpr(node.a, target)}, ${emitExpr(node.b, target)}, ${emitExpr(node.t, target)})`;
		case 'smoothstep':
			return `smoothstep(${emitExpr(node.edge0, target)}, ${emitExpr(node.edge1, target)}, ${emitExpr(node.x, target)})`;
		case 'dot':
			return `dot(${emitExpr(node.left, target)}, ${emitExpr(node.right, target)})`;
		case 'swizzle':
			return `(${emitExpr(node.value, target)}).${node.components}`;
		case 'texture':
			return target === 'wgsl' ? `textureSample(${node.slot}Tex, ${node.slot}Sampler, ${emitExpr(node.value, target)})` : `texture(u_${node.slot}Tex, ${emitExpr(node.value, target)})`;
		case 'vec3': {
			const ctor = target === 'wgsl' ? 'vec3f' : 'vec3';
			return `${ctor}(${emitExpr(node.x, target)}, ${emitExpr(node.y, target)}, ${emitExpr(node.z, target)})`;
		}
		case 'vec4': {
			const ctor = target === 'wgsl' ? 'vec4f' : 'vec4';
			return `${ctor}(${emitExpr(node.rgb, target)}, ${emitExpr(node.a, target)})`;
		}
	}
}

function collectUniforms(node: ShaderNode<ShaderDataType> | undefined, out: Map<string, ShaderDataType>): void {
	if (!node) return;
	switch (node.op) {
		case 'uniform':
			out.set(node.name, node.type);
			break;
		case 'add':
		case 'sub':
		case 'mul':
		case 'div':
		case 'dot':
			collectUniforms(node.left, out);
			collectUniforms(node.right, out);
			break;
		case 'scale':
			collectUniforms(node.value, out);
			collectUniforms(node.factor, out);
			break;
		case 'clamp':
		case 'sin':
		case 'cos':
		case 'abs':
		case 'normalize':
		case 'swizzle':
		case 'texture':
			collectUniforms(node.value, out);
			break;
		case 'pow':
			collectUniforms(node.base, out);
			collectUniforms(node.exp, out);
			break;
		case 'mix':
			collectUniforms(node.a, out);
			collectUniforms(node.b, out);
			collectUniforms(node.t, out);
			break;
		case 'smoothstep':
			collectUniforms(node.edge0, out);
			collectUniforms(node.edge1, out);
			collectUniforms(node.x, out);
			break;
		case 'vec3':
			collectUniforms(node.x, out);
			collectUniforms(node.y, out);
			collectUniforms(node.z, out);
			break;
		case 'vec4':
			collectUniforms(node.rgb, out);
			collectUniforms(node.a, out);
			break;
		case 'const':
		case 'input':
			break;
	}
}

/** Throws if the graph references a uniform outside `MATERIAL_UNIFORMS` or with the wrong type. */
function assertMaterialUniforms(graph: MaterialGraph): void {
	const used = new Map<string, ShaderDataType>();
	collectUniforms(graph.baseColor, used);
	collectUniforms(graph.metallic, used);
	collectUniforms(graph.roughness, used);
	collectUniforms(graph.customColor, used);
	for (const [name, type] of used) {
		const expected = MATERIAL_UNIFORMS.get(name);
		if (expected === undefined) {
			throw new Error(
				`Material "${graph.label}" references uniform "${name}", which is not part of MaterialUniforms and would never be uploaded. Use customParams() (u_custom0) for custom values, or one of: ${[...MATERIAL_UNIFORMS.keys()].join(', ')}.`,
			);
		}
		if (expected !== type) throw new Error(`Material "${graph.label}" declares uniform "${name}" as ${type}, but MaterialUniforms defines it as ${expected}.`);
	}
}

// ---- Frame uniforms & lights ----

/** Most global (or per-material local) clipping planes evaluated per draw. */
export const MAX_CLIP_PLANES = 6;

/**
 * Float offsets into the frame uniform block (`FrameUniforms` in WGSL, `u_*` uniforms in GLSL). The frame's lights
 * and shadow tiles are not in it: they are in the light table (`setLightData()`), so there is no fixed cap on either.
 */
export const FRAME_LAYOUT = {
	viewProj: 0,
	lightViewProj: 16,
	cameraPos: 32,
	/** How many directional, point and spot lights the light table holds; rect area lights follow them. */
	lightCount: 35,
	ambientColor: 36,
	shadowBias: 39,
	skyColor: 40,
	shadowLight: 43,
	groundColor: 44,
	shadowFilter: 47,
	/**
	 * `[1 / atlasWidth, 1 / atlasHeight, 0, w]`. `w` is 0, except with VSM: light bleeding reduction in the main
	 * pass, the tile's 1 / far in the moment pass, 0 or 1 (blur direction) in the blur passes.
	 */
	shadowParams: 48,
	/** The camera's unit right vector (world space, `w` = 0). */
	cameraRight: 52,
	/** The camera's unit up vector (world space, `w` = 0). */
	cameraUp: 56,
	/**
	 * The scene's light probes, summed: 9 `vec4`s, each the RGB factor of one term of `[1, y, z, x, xy, yz, 3z² − 1, xz, x² − y²]`
	 * (the unit normal's components), so that the sum is the probes' irradiance ÷ π.
	 */
	probe: 60,
	/**
	 * `[width, height, projection, pixels a world unit]`: the size in pixels of what the pass draws into; 0 for an
	 * orthographic camera, 1 for a perspective one and 2 for a reverse-Z perspective one; and how many pixels a world
	 * unit spans at depth 1 (perspective) or anywhere (orthographic). Points and lines read it to size themselves,
	 * and their shadow casters, drawn with the camera's `viewProj` still in the block, to cast shadows of that size.
	 */
	viewport: 96,
	/** `[the light table's first shadow-tile texel, shadow tiles, the cluster grid's first texel or 0, how far behind an orthographic camera cameraPos is]`. */
	lightTable: 100,
	/**
	 * What `useFog()`, `useToneMapping()` and `useClippingPlanes()` fill in (`FrameUniforms.fx`, GLSL `u_fx`, 9 `vec4`s,
	 * declared once one of them is installed): `[fog r, g, b, mode]` (mode 0 off, 1 linear, 2 exp2),
	 * `[fog near, far, density, tone-mapping exposure]`, the 6 global clipping planes `[nx, ny, nz, constant]`, and
	 * `[their count, rect area lights, 0, 0]`.
	 */
	effects: 104,
	/** Total floats. */
	size: 140,
} as const;

/**
 * Texels to a row of the light table: rgba32float, read by `lightTexel(i)` in the shaders. Each light takes 4 texels
 * from `i * 4`: `[position.xyz, type]`, `[direction.xyz, range]`, `[color × intensity, decay]`, `[cosOuter, cosInner,
 * shadowStart, shadowCount (negative: cascades)]`, with type `0` directional, `1` point, `2` spot. `useRectAreaLights()` puts rect lights
 * after the others: `[center.xyz, 3]`, `[half width.xyz, half height.x]`, `[color × intensity, half height.y]`,
 * `[half height.z, shadow near, first of its 2 shadow tiles (-1 for none), 2]`. Shadow tile `t` takes 6 texels from
 * `lightTable.x + t * 6`: its view-projection (4 columns), its atlas rect `[uOffset, vOffset, uScale, vScale]` and
 * `[bias (VSM: blur radius in texels), normalBias, 1 / far (-1 / far when orthographic), intensity]`.
 */
export const LIGHT_TABLE_WIDTH = 1024;

const frameWGSL = (): string => `struct FrameUniforms {
  viewProj: mat4x4f,
  lightViewProj: mat4x4f,
  cameraPos: vec3f,
  lightCount: f32,
  ambientColor: vec3f,
  shadowBias: f32,
  skyColor: vec3f,
  shadowLight: f32,
  groundColor: vec3f,
  shadowFilter: f32,
  shadowParams: vec4f,
  cameraRight: vec4f,
  cameraUp: vec4f,
  probe: array<vec4f, 9>,
  viewport: vec4f,
  lightTable: vec4f,${effects.length ? '\n  fx: array<vec4f, 9>,' : ''}
}`;

/** The light table (`LIGHT_TABLE_WIDTH`) and its readers; a shader that declares it reads it. */
const LIGHT_TABLE_WGSL = `@group(0) @binding(3) var lightData: texture_2d<f32>;
fn lightTexel(i: u32) -> vec4f { return textureLoad(lightData, vec2u(i & 1023u, i >> 10u), 0); }
fn tileTexel(t: u32, k: u32) -> vec4f { return lightTexel(u32(frame.lightTable.x) + t * 6u + k); }
`;
const LIGHT_TABLE_GLSL = `uniform highp sampler2D u_lightData;
vec4 lightTexel(int i) { return texelFetch(u_lightData, ivec2(i & 1023, i >> 10), 0); }
vec4 tileTexel(int t, int k) { return lightTexel(int(u_lightTable.x) + t * 6 + k); }
`;

const LIGHT_HELPERS_WGSL = `// xyz: unit vector toward the light; w: distance falloff × spot cone.
fn lightSample(i: u32, p: vec3f) -> vec4f {
  let a = lightTexel(i * 4u);
  let b = lightTexel(i * 4u + 1u);
  if (a.w < 0.5) { return vec4f(-b.xyz, 1.0); }
  let toL = a.xyz - p;
  let d = max(length(toL), 0.0001);
  let L = toL / d;
  var att = 1.0 / max(pow(d, lightTexel(i * 4u + 2u).w), 0.01);
  if (b.w > 0.0) {
    let r = clamp(1.0 - pow(d / b.w, 4.0), 0.0, 1.0);
    att = att * r * r;
  }
  if (a.w > 1.5) {
    let c = lightTexel(i * 4u + 3u);
    att = att * smoothstep(c.x, c.y, dot(-L, b.xyz));
  }
  return vec4f(L, att);
}
fn ambientAt(N: vec3f) -> vec3f {
  return frame.ambientColor + mix(frame.groundColor, frame.skyColor, N.y * 0.5 + 0.5);
}
fn primaryLightDir(p: vec3f) -> vec3f {
  if (frame.lightCount < 0.5) { return vec3f(0.0, 1.0, 0.0); }
  return lightSample(0u, p).xyz;
}`;

/**
 * Shared start of `shadowFactor`: offsets the point along the normal, then picks the light's atlas tile
 * (for point lights, the cube face that offset point falls in) and its UV. A point light's 6 tiles share
 * one normal bias and far plane, so the offset is computed from its first tile.
 */
const SHADOW_HEAD_WGSL = `fn shadowFactor(li: u32, p: vec3f, N: vec3f) -> f32 {
  let lc = lightTexel(li * 4u + 3u);
  if (lc.z < 0.0) { return 1.0; }
  var ti = u32(lc.z);
  let firstMeta = tileTexel(ti, 5u);
  var offset = firstMeta.y;
  if (firstMeta.z > 0.0) { offset = offset * length(lightTexel(li * 4u).xyz - p); }
  let q = p + N * offset;
  if (lc.w > 1.5) {
    let d = q - lightTexel(li * 4u).xyz;
    let ad = abs(d);
    var face = 0u;
    if (ad.x >= ad.y && ad.x >= ad.z) {
      face = select(1u, 0u, d.x >= 0.0);
    } else if (ad.y >= ad.x && ad.y >= ad.z) {
      face = select(3u, 2u, d.y >= 0.0);
    } else {
      face = select(5u, 4u, d.z >= 0.0);
    }
    ti = ti + face;
  }
  let tileMeta = tileTexel(ti, 5u);
  let lp = mat4x4f(tileTexel(ti, 0u), tileTexel(ti, 1u), tileTexel(ti, 2u), tileTexel(ti, 3u)) * vec4f(q, 1.0);
  if (lp.w <= 0.0) { return 1.0; }
  let ndc = lp.xyz / lp.w;
  let local = vec3f(ndc.xy * vec2f(0.5, -0.5) + vec2f(0.5, 0.5), ndc.z);
  if (any(local < vec3f(0.0)) || any(local > vec3f(1.0))) { return 1.0; }
  let rect = tileTexel(ti, 4u);
  let texel = frame.shadowParams.xy;
  let uvMin = rect.xy + texel * 0.5;
  let uvMax = rect.xy + rect.zw - texel * 0.5;
  let baseUV = rect.xy + local.xy * rect.zw;
`;

const SHADOW_HELPER_WGSL = `${SHADOW_HEAD_WGSL}  let dref = local.z - tileMeta.x;
  let r = select(select(2, 1, frame.shadowFilter < 1.5), 0, frame.shadowFilter < 0.5);
  var sum = 0.0;
  var n = 0.0;
  for (var ox = -r; ox <= r; ox = ox + 1) {
    for (var oy = -r; oy <= r; oy = oy + 1) {
      let tapUV = clamp(baseUV + vec2f(f32(ox), f32(oy)) * texel, uvMin, uvMax);
      sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, tapUV, dref);
      n = n + 1.0;
    }
  }
  return mix(1.0 - tileMeta.w, 1.0, sum / n);
}`;

const frameGLSL = (): string => `uniform mat4 u_lightViewProj;
uniform vec3 u_cameraPos;
uniform float u_lightCount;
uniform vec3 u_ambientColor;
uniform float u_shadowBias;
uniform vec3 u_skyColor;
uniform float u_shadowLight;
uniform vec3 u_groundColor;
uniform float u_shadowFilter;
uniform vec4 u_shadowParams;
uniform vec4 u_cameraRight;
uniform vec4 u_cameraUp;
uniform vec4 u_viewport;
uniform vec4 u_lightTable;${effects.length ? '\nuniform vec4 u_fx[9];' : ''}`;

const LIGHT_HELPERS_GLSL = `vec4 lightSample(int i, vec3 p) {
  vec4 a = lightTexel(i * 4);
  vec4 b = lightTexel(i * 4 + 1);
  if (a.w < 0.5) return vec4(-b.xyz, 1.0);
  vec3 toL = a.xyz - p;
  float d = max(length(toL), 0.0001);
  vec3 L = toL / d;
  float att = 1.0 / max(pow(d, lightTexel(i * 4 + 2).w), 0.01);
  if (b.w > 0.0) {
    float r = clamp(1.0 - pow(d / b.w, 4.0), 0.0, 1.0);
    att *= r * r;
  }
  if (a.w > 1.5) {
    vec4 c = lightTexel(i * 4 + 3);
    att *= smoothstep(c.x, c.y, dot(-L, b.xyz));
  }
  return vec4(L, att);
}
vec3 ambientAt(vec3 N) {
  return u_ambientColor + mix(u_groundColor, u_skyColor, N.y * 0.5 + 0.5);
}
vec3 primaryLightDir(vec3 p) {
  return u_lightCount < 0.5 ? vec3(0.0, 1.0, 0.0) : lightSample(0, p).xyz;
}`;

const SHADOW_HEAD_GLSL = `float shadowFactor(int li, vec3 p, vec3 N) {
  vec4 lc = lightTexel(li * 4 + 3);
  if (lc.z < 0.0) return 1.0;
  int ti = int(lc.z);
  vec4 firstMeta = tileTexel(ti, 5);
  float offset = firstMeta.y;
  if (firstMeta.z > 0.0) offset *= length(lightTexel(li * 4).xyz - p);
  vec3 q = p + N * offset;
  if (lc.w > 1.5) {
    vec3 d = q - lightTexel(li * 4).xyz;
    vec3 ad = abs(d);
    int face = 0;
    if (ad.x >= ad.y && ad.x >= ad.z) {
      face = d.x >= 0.0 ? 0 : 1;
    } else if (ad.y >= ad.x && ad.y >= ad.z) {
      face = d.y >= 0.0 ? 2 : 3;
    } else {
      face = d.z >= 0.0 ? 4 : 5;
    }
    ti += face;
  }
  vec4 tileMeta = tileTexel(ti, 5);
  vec4 lp = mat4(tileTexel(ti, 0), tileTexel(ti, 1), tileTexel(ti, 2), tileTexel(ti, 3)) * vec4(q, 1.0);
  if (lp.w <= 0.0) return 1.0;
  vec3 local = lp.xyz / lp.w * 0.5 + 0.5;
  if (any(lessThan(local, vec3(0.0))) || any(greaterThan(local, vec3(1.0)))) return 1.0;
  vec4 rect = tileTexel(ti, 4);
  vec2 texel = u_shadowParams.xy;
  vec2 uvMin = rect.xy + texel * 0.5;
  vec2 uvMax = rect.xy + rect.zw - texel * 0.5;
  vec2 baseUV = rect.xy + local.xy * rect.zw;
`;

const SHADOW_HELPER_GLSL = `${SHADOW_HEAD_GLSL}  float dref = local.z - tileMeta.x;
  float r = u_shadowFilter < 0.5 ? 1.0 : (u_shadowFilter < 1.5 ? 2.0 : 3.0);
  float sum = 0.0;
  float n = 0.0;
  // iPhones may compare with the nearest texel only: there, each texel counts by how much of the filter covers it.
#ifdef NEAREST_DEPTH
  const int last = 3;
  vec2 f = fract(baseUV / texel - 0.5);
  baseUV -= f * texel;
#else
  const int last = 2;
  const vec2 f = vec2(0.0);
#endif
  for (int ox = -2; ox <= last; ox++) {
    for (int oy = -2; oy <= last; oy++) {
      vec2 o = vec2(float(ox), float(oy)), w = clamp(r - abs(o - f), 0.0, 1.0);
      float k = w.x * w.y;
      if (k <= 0.0) continue;
      sum += k * texture(u_shadowMap, vec3(clamp(baseUV + o * texel, uvMin, uvMax), dref));
      n += k;
    }
  }
  return mix(1.0 - tileMeta.w, 1.0, sum / n);
}`;

/** @internal For passes that light things themselves (../postprocessing/volumetric.ts): the frame block, `lightSample()`, `ambientAt()` and `shadowFactor()`. */
export const lightCode = (wgsl: boolean, vsm?: VSMShaders): string =>
	wgsl
		? `${frameWGSL()}\n@group(0) @binding(0) var<uniform> frame: FrameUniforms;\n${LIGHT_TABLE_WGSL}${LIGHT_HELPERS_WGSL}\n${vsm?.wgsl ?? `@group(0) @binding(1) var shadowMap: texture_depth_2d;\n@group(0) @binding(2) var shadowSampler: sampler_comparison;\n${SHADOW_HELPER_WGSL}`}\n`
		: `${frameGLSL()}\n${LIGHT_TABLE_GLSL}${LIGHT_HELPERS_GLSL}\n${vsm?.glsl ?? `uniform highp sampler2DShadow u_shadowMap;\n${SHADOW_HELPER_GLSL}`}\n`;

/** WGSL and GLSL 300 es sources of one shader program, as `GraphicsBackend.createShader` takes them. */
export interface ShaderSources {
	readonly wgsl: string;
	readonly glslVertex: string;
	readonly glslFragment: string;
}

/** Variance shadow map shaders, from `createVSMShaders` (the renderer's `useVSMShadows` registers them). */
export interface VSMShaders {
	/** Main-pass `shadowFactor` and its moment-atlas bindings (WGSL). */
	readonly wgsl: string;
	/** Main-pass `shadowFactor` and its moment-atlas sampler (GLSL 300 es). */
	readonly glsl: string;
	/** Moment pass: writes the depth (and 0, its variance) of every shadow caster into the moment atlas. */
	readonly depth: ShaderSources;
	/** One direction of the separable blur over the moment atlas, kept inside each tile. */
	readonly blur: ShaderSources;
}

const shadowPassHeadWGSL = (): string => `${frameWGSL()}
struct ObjectUniforms {
  modelMatrix: mat4x4f,
  normalMatrix: mat4x4f,
}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(2) @binding(0) var<uniform> obj: ObjectUniforms;
`;

const SHADOW_VS_GLSL = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 3) in vec4 a_inst0;
layout(location = 4) in vec4 a_inst1;
layout(location = 5) in vec4 a_inst2;
layout(location = 6) in vec4 a_inst3;
uniform mat4 u_lightViewProj;
uniform mat4 u_modelMatrix;
`;

/**
 * Variance shadow map shaders. Each shadow tile stores depth and its variance, which are
 * blurred, and the shadow is estimated from them with Chebyshev's inequality: wide, smooth penumbras
 * at a fixed cost. Pass the result to `compileToWGSL` / `compileToGLSL300` to sample them.
 */
export function createVSMShaders(): VSMShaders {
	// Each texel holds a depth and the variance around it, as the bits of 32-bit floats: every WebGL 2 device can draw
	// to integer textures, and to float ones only some. Averages are taken of differences from one of the depths, as
	// depth² - depth² would lose the variance of a deep map to rounding.
	const load = (w: boolean, at: string): string => (w ? `bitcast<vec2f>(textureLoad(shadowMap, ${at}, 0).xy)` : `uintBitsToFloat(texelFetch(u_shadowMap, ${at}, 0).xy)`);
	// The moments at an atlas uv, from the 4 texels around it. The variance's floor hides rounding up to about a quarter
	// unit of depth, whatever the map's depth past 60, `1 / |z|`.
	const helpers = (w: boolean): string => {
		const v2 = w ? 'vec2f' : 'vec2', v4 = w ? 'vec4f' : 'vec4', iv = w ? 'vec2i' : 'ivec2';
		const d = (type: string, name: string) => `  ${w ? 'let' : type} ${name} =`;
		return `${w ? 'fn moments(uv: vec2f) -> vec2f {\n  _ = shadowSampler;' : 'vec2 moments(vec2 uv) {'}
${d('vec2', 't')} uv / ${w ? 'frame.' : 'u_'}shadowParams.xy - 0.5;
${d('ivec2', 'i')} ${iv}(floor(t));
${d('vec2', 'f')} t - floor(t);
${['a', 'b', 'c', 'd'].map((n, k) => `${d('vec2', n)} ${load(w, `i + ${iv}(${k & 1}, ${k >> 1})`)};`).join('\n')}
${d('vec4', 'w')} ${v4}(1.0 - f.x, f.x, 1.0 - f.x, f.x) * ${v4}(1.0 - f.y, 1.0 - f.y, f.y, f.y);
${d('vec4', 'x')} ${v4}(a.x, b.x, c.x, d.x) - a.x;
${d('float', 'm')} dot(w, x);
  return ${v2}(a.x + m, dot(w, x * x + ${v4}(a.y, b.y, c.y, d.y)) - m * m);
}
${w ? 'fn momentVariance(m: vec2f, z: f32) -> f32' : 'float momentVariance(vec2 m, float z)'} { return max(m.y, min(0.072 * z * z, 0.00002)); }
`;
	};
	return {
		// Depth: ortho tiles store clip z, perspective tiles eye depth / far (`shadowMeta.z` = 1 / far).
		// Light bleeding reduction (`shadowParams.w` in the main pass) cuts off the low end of the estimate.
		wgsl: `@group(0) @binding(1) var shadowMap: texture_2d<u32>;
@group(0) @binding(2) var shadowSampler: sampler;
${helpers(true)}${SHADOW_HEAD_WGSL}  let m = moments(clamp(baseUV, uvMin, uvMax));
  let e = select(lp.z, lp.w * tileMeta.z, tileMeta.z > 0.0) - m.x;
  let v = momentVariance(m, tileMeta.z);
  let b = frame.shadowParams.w;
  let lit = select(clamp((v / (v + e * e) - b) / (1.0 - b), 0.0, 1.0), 1.0, e <= 0.0);
  return mix(1.0 - tileMeta.w, 1.0, lit);
}`,
		glsl: `uniform highp usampler2D u_shadowMap;
${helpers(false)}${SHADOW_HEAD_GLSL}  vec2 m = moments(clamp(baseUV, uvMin, uvMax));
  float e = (tileMeta.z > 0.0 ? lp.w * tileMeta.z : lp.z) - m.x;
  float v = momentVariance(m, tileMeta.z);
  float b = u_shadowParams.w;
  float lit = e <= 0.0 ? 1.0 : clamp((v / (v + e * e) - b) / (1.0 - b), 0.0, 1.0);
  return mix(1.0 - tileMeta.w, 1.0, lit);
}`,
		// `shadowParams.w` is the tile's 1 / far (0 for orthographic tiles) during the moment pass. Casters draw
		// their back faces (front-face culling), so a lit surface is always nearer than its own moments.
		depth: {
			wgsl: `${shadowPassHeadWGSL()}
struct VSIn {
  @location(0) pos: vec3f,
  @location(3) inst0: vec4f,
  @location(4) inst1: vec4f,
  @location(5) inst2: vec4f,
  @location(6) inst3: vec4f,
}
struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) d: f32,
}
@vertex
fn vs_shadow(in: VSIn) -> VSOut {
  let instMat = mat4x4f(in.inst0, in.inst1, in.inst2, in.inst3);
  let c = frame.lightViewProj * (obj.modelMatrix * (instMat * vec4f(in.pos, 1.0)));
  let k = frame.shadowParams.w;
  return VSOut(c, select(c.z, c.w * k, k > 0.0));
}
@fragment
fn fs_shadow(in: VSOut) -> @location(0) vec4u {
  return vec4u(bitcast<u32>(in.d), 0u, 0u, 1u);
}`,
			glslVertex: `${SHADOW_VS_GLSL}uniform vec4 u_shadowParams;
out float v_d;
void main() {
  mat4 instMat = mat4(a_inst0, a_inst1, a_inst2, a_inst3);
  vec4 c = u_lightViewProj * (u_modelMatrix * (instMat * vec4(a_pos, 1.0)));
  gl_Position = c;
  v_d = u_shadowParams.w > 0.0 ? c.w * u_shadowParams.w : c.z;
}`,
			glslFragment: `#version 300 es
precision highp float;
in float v_d;
out highp uvec4 fragColor;
void main() {
  fragColor = uvec4(floatBitsToUint(v_d), 0u, 0u, 1u);
}`,
		},
		// A fullscreen triangle through the (identity) model matrix. `shadowParams.w` is 0 for the
		// horizontal pass and 1 for the vertical one; each tile's blur radius in texels is `shadowMeta.x`.
		blur: {
			wgsl: `${shadowPassHeadWGSL()}@group(0) @binding(1) var shadowMap: texture_2d<u32>;
@group(0) @binding(2) var shadowSampler: sampler;
${LIGHT_TABLE_WGSL}@vertex
fn vs_shadow(@location(0) pos: vec3f) -> @builtin(position) vec4f {
  return obj.modelMatrix * vec4f(pos, 1.0);
}
@fragment
fn fs_shadow(@builtin(position) fc: vec4f) -> @location(0) vec4u {
  let texel = frame.shadowParams.xy;
  let uv = fc.xy * texel;
  // The tile this texel is in, whatever its size and place in the atlas.
  var lo = vec2f(0.0);
  var hi = vec2f(1.0);
  var radius = 0.0;
  for (var i = 0u; i < u32(frame.lightTable.y); i = i + 1u) {
    let r = tileTexel(i, 4u);
    if (all(uv >= r.xy) && all(uv < r.xy + r.zw)) {
      lo = r.xy / texel + 0.5;
      hi = (r.xy + r.zw) / texel - 0.5;
      radius = tileTexel(i, 5u).x;
    }
  }
  _ = shadowSampler;
  let dir = select(vec2f(1.0, 0.0), vec2f(0.0, 1.0), frame.shadowParams.w > 0.5);
  let mid = ${load(true, 'vec2i(fc.xy)')}.x;
  var m = vec2f(0.0);
  var w = 0.0;
  for (var i = -4; i <= 4; i = i + 1) {
    let k = exp(-f32(i * i) * 0.125);
    let q = ${load(true, 'vec2i(clamp(fc.xy + dir * round(f32(i) * radius * 0.25), lo, hi))')};
    let x = q.x - mid;
    m = m + k * vec2f(x, x * x + q.y);
    w = w + k;
  }
  m = m / w;
  return vec4u(bitcast<vec2u>(vec2f(mid + m.x, m.y - m.x * m.x)), 0u, 1u);
}`,
			glslVertex: `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
uniform mat4 u_modelMatrix;
void main() {
  gl_Position = u_modelMatrix * vec4(a_pos, 1.0);
}`,
			glslFragment: `#version 300 es
precision highp float;
${frameGLSL()}
uniform highp usampler2D u_shadowMap;
${LIGHT_TABLE_GLSL}out highp uvec4 fragColor;
void main() {
  vec2 texel = u_shadowParams.xy;
  vec2 uv = gl_FragCoord.xy * texel;
  vec2 lo = vec2(0.0);
  vec2 hi = vec2(1.0);
  float radius = 0.0;
  for (int i = 0; i < int(u_lightTable.y); i++) {
    vec4 r = tileTexel(i, 4);
    if (all(greaterThanEqual(uv, r.xy)) && all(lessThan(uv, r.xy + r.zw))) {
      lo = r.xy / texel + 0.5;
      hi = (r.xy + r.zw) / texel - 0.5;
      radius = tileTexel(i, 5).x;
    }
  }
  vec2 dir = u_shadowParams.w > 0.5 ? vec2(0.0, 1.0) : vec2(1.0, 0.0);
  float mid = ${load(false, 'ivec2(gl_FragCoord.xy)')}.x;
  vec2 m = vec2(0.0);
  float w = 0.0;
  for (int i = -4; i <= 4; i++) {
    float k = exp(-float(i * i) * 0.125);
    vec2 q = ${load(false, 'ivec2(clamp(gl_FragCoord.xy + dir * roundEven(float(i) * radius * 0.25), lo, hi))')};
    float x = q.x - mid;
    m += k * vec2(x, x * x + q.y);
    w += k;
  }
  m /= w;
  fragColor = uvec4(floatBitsToUint(vec2(mid + m.x, m.y - m.x * m.x)), 0u, 1u);
}`,
		},
	};
}

/**
 * Shaders for `prefilterEnvironment()` (ather3d/renderer): one fullscreen pass per cube face and mip level,
 * reading a radiance cube bound as the pass input. `shadowParams` holds `[face, roughness, source face size,
 * this level's size]`. Roughness 0 copies the radiance; above 0 it is the GGX-filtered radiance (64 Hammersley
 * samples, each from the source mip whose texel matches its solid angle); below 0 the level is diffuse
 * irradiance ÷ π from the 9 spherical-harmonic terms in `probe[0..8]` (premultiplied by the renderer); below
 * -1.5 it averages the (source size ÷ level size)² source texels under each texel, to make a mip chain.
 * `cameraRight.xy` offsets the face's first texel within the target (0 for a cube face; the reflection-probe atlas
 * draws each face into a cell, with a one-texel border of the neighboring faces). RGBA all through: alpha carries
 * where a reflection probe's capture saw something. `cameraRight.z` 1: source and target hold √(radiance ÷ 4) in
 * 8 bits (reflection probes without float render targets). The body is written once, in WGSL with typed `let`s, and turned into GLSL by `toGLSL`.
 */
export function createPrefilterShaders(): ShaderSources {
	const body = `fn faceDir(f: f32, uv: vec2f) -> vec3f {
  let c: vec2f = uv * 2.0 - 1.0;
  if (f < 0.5) { return vec3f(1.0, -c.y, -c.x); }
  if (f < 1.5) { return vec3f(-1.0, -c.y, c.x); }
  if (f < 2.5) { return vec3f(c.x, 1.0, c.y); }
  if (f < 3.5) { return vec3f(c.x, -1.0, -c.y); }
  if (f < 4.5) { return vec3f(c.x, -c.y, 1.0); }
  return vec3f(-c.x, -c.y, -1.0);
}
fn src(n: vec3f, lod: f32) -> vec4f {
  let s: vec4f = textureSampleLevel(shadowMap, shadowSampler, n, lod);
  if (frame.cameraRight.z > 0.5) { return vec4f(4.0 * s.rgb * s.rgb, s.a); }
  return s;
}
fn prefilter(n: vec3f, p: vec4f) -> vec4f {
  if (p.y < 0.0) {
    return vec4f(max(frame.probe[0].rgb + frame.probe[1].rgb * n.y + frame.probe[2].rgb * n.z + frame.probe[3].rgb * n.x
      + frame.probe[4].rgb * (n.x * n.y) + frame.probe[5].rgb * (n.y * n.z) + frame.probe[6].rgb * (3.0 * n.z * n.z - 1.0)
      + frame.probe[7].rgb * (n.x * n.z) + frame.probe[8].rgb * (n.x * n.x - n.y * n.y), vec3f(0.0)), 1.0);
  }
  if (p.y == 0.0) { return src(n, 0.0); }
  let a2: f32 = p.y * p.y * p.y * p.y;
  // Texel centers are never exactly ±Z, so cross(+Z, n) never vanishes.
  let tx: vec3f = normalize(cross(vec3f(0.0, 0.0, 1.0), n));
  let ty: vec3f = cross(n, tx);
  let texelSA: f32 = 12.566371 / (6.0 * p.z * p.z);
  var sum: vec4f = vec4f(0.0);
  var w: f32 = 0.0;
  for (var i: u32 = 0u; i < 64u; i = i + 1u) {
    let phi: f32 = 6.2831853 * f32(i) / 64.0;
    let xi: f32 = radicalInverse(i);
    let ct: f32 = sqrt((1.0 - xi) / (1.0 + (a2 - 1.0) * xi));
    let st: f32 = sqrt(1.0 - ct * ct);
    let h: vec3f = tx * (st * cos(phi)) + ty * (st * sin(phi)) + n * ct;
    let l: vec3f = 2.0 * ct * h - n;
    let nl: f32 = dot(n, l);
    if (nl > 0.0) {
      let d: f32 = ct * ct * (a2 - 1.0) + 1.0;
      let pdf: f32 = a2 / (12.566371 * d * d);
      let lod: f32 = max(0.5 * log2(1.0 / (64.0 * pdf * texelSA)) + 1.0, 0.0);
      sum = sum + src(l, lod) * nl;
      w = w + nl;
    }
  }
  return sum / max(w, 0.0001);
}
fn filteredRaw(fc: vec2f) -> vec4f {
  let p: vec4f = frame.shadowParams;
  let at: vec2f = fc - frame.cameraRight.xy;
  if (p.y > -1.5) { return prefilter(normalize(faceDir(p.x, at / p.w)), p); }
  let n: f32 = p.z / p.w;
  // The face's corner of this texel and its two sides, found before the loop: in it, an Adreno phone took +X for -X.
  let o: vec3f = faceDir(p.x, (at - 0.5) / p.w);
  let u: vec3f = faceDir(p.x, (at + vec2f(0.5, -0.5)) / p.w) - o;
  let v: vec3f = faceDir(p.x, (at + vec2f(-0.5, 0.5)) / p.w) - o;
  var sum: vec4f = vec4f(0.0);
  for (var j: f32 = 0.5; j < n; j = j + 1.0) {
    for (var i: f32 = 0.5; i < n; i = i + 1.0) {
      sum = sum + src(normalize(o + u * (i / n) + v * (j / n)), 0.0);
    }
  }
  return sum / (n * n);
}
fn filtered(fc: vec2f) -> vec4f {
  let c: vec4f = filteredRaw(fc);
  if (frame.cameraRight.z > 0.5) { return vec4f(sqrt(clamp(c.rgb * 0.25, vec3f(0.0), vec3f(1.0))), c.a); }
  return c;
}`;
	const T: Record<string, string> = { f32: 'float', u32: 'uint', vec2f: 'vec2', vec3f: 'vec3', vec4f: 'vec4' };
	const toGLSL = (src: string) =>
		src
			.replace(/fn (\w+)\(([^)]*)\) -> (\w+) \{/g, (_, name: string, params: string, ret: string) => `${T[ret]} ${name}(${params.replace(/(\w+): (\w+)/g, (_p, n: string, t: string) => `${T[t]} ${n}`)}) {`)
			.replace(/(?:let|var) (\w+): (\w+) =/g, (_, n: string, t: string) => `${T[t]} ${n} =`)
			.replace(/vec([234])f\(/g, 'vec$1(')
			.replaceAll('f32(', 'float(')
			.replaceAll('textureSampleLevel(shadowMap, shadowSampler, ', 'textureLod(u_shadowMap, ')
			.replaceAll('frame.', 'u_');
	return {
		wgsl: `${shadowPassHeadWGSL()}@group(0) @binding(1) var shadowMap: texture_cube<f32>;
@group(0) @binding(2) var shadowSampler: sampler;
@vertex
fn vs_shadow(@location(0) pos: vec3f) -> @builtin(position) vec4f {
  return obj.modelMatrix * vec4f(pos, 1.0);
}
fn radicalInverse(b: u32) -> f32 { return f32(reverseBits(b)) * 2.3283064e-10; }
${body}
@fragment
fn fs_shadow(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  return filtered(fc.xy);
}`,
		glslVertex: `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
uniform mat4 u_modelMatrix;
void main() {
  gl_Position = u_modelMatrix * vec4(a_pos, 1.0);
}`,
		glslFragment: `#version 300 es
precision highp float;
${frameGLSL()}
uniform vec4 u_probe[9];
uniform samplerCube u_shadowMap;
out vec4 fragColor;
float radicalInverse(uint b) {
  b = (b << 16u) | (b >> 16u);
  b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
  b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u);
  b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u);
  b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u);
  return float(b) * 2.3283064e-10;
}
${toGLSL(body)}
void main() {
  fragColor = filtered(gl_FragCoord.xy);
}`,
	};
}

// ---- Shading models (WGSL & GLSL 300 es) ----
//
// Each model is a standalone object, so a bundler keeps only the models an app uses.
// The material factories register their model when called. PBR is always available.

/** Fragment-shader code for one shading model. Register custom ones with `useShadingModel`. */
export interface ShadingModelDef {
	readonly name: ShadingModel;
	/** Samples the shadow map when the material receives shadows. */
	readonly lit: boolean;
	/** Unlit but shades with the normal `N`, so normal and bump maps apply (matcap). */
	readonly normals?: boolean;
	/** Can sample a metallic-roughness texture. */
	readonly metallicRoughness: boolean;
	readonly wgsl: (graph: MaterialGraph, shadowBlock: string) => string;
	readonly glsl: (graph: MaterialGraph, shadowBlock: string) => string;
	/** Every texture slot the model may sample (default `MATERIAL_TEXTURE_SLOTS`). */
	readonly textures?: readonly MaterialTextureSlotMeta[];
	/** Writes the `MaterialUniforms` fields that only this model reads. */
	readonly pack?: (material: MaterialData, out: Float32Array) => void;
}

/** @internal One texture slot a shader samples, resolved from a material's bindings. */
export interface ResolvedSlot {
	readonly slot: MaterialTextureSlot;
	readonly source: MaterialTextureSlotMeta;
	readonly uvSet: UVSet;
	readonly uvTransform: number | undefined;
	readonly cube: boolean;
}

/** @internal The texture slots a shader samples, as the shader compiler and `./extra-maps.ts` read them. */
export interface ResolvedTextures {
	readonly bySlot: ReadonlyMap<MaterialTextureSlot, ResolvedSlot>;
	readonly declared: readonly MaterialTextureSlotMeta[];
	/** Bit `k` set: some slot reads `TEXCOORD_k` (k = 1..3); bit 5: one past 3. */
	readonly uvSets: number;
	readonly uvTransformCount: number;
	/** The shader reads vertex colors. */
	readonly vertexColors: boolean;
}

/** Whether a model samples a slot it lists (normal and occlusion maps need lighting, `mr` a metallic-roughness model). */
export function slotAllowedForModel(slot: MaterialTextureSlot, def: ShadingModelDef): boolean {
	switch (slot) {
		case 'baseColor':
		case 'alpha':
			return true;
		case 'displacement':
		case 'envMap':
			return def.name !== 'custom' && extraMapsOn();
		case 'emissive':
			return def.name !== 'custom';
		case 'bump':
			return (def.lit || !!def.normals) && extraMapsOn();
		case 'lightMap':
			return def.lit && extraMapsOn();
		case 'normal':
			return def.lit || !!def.normals;
		case 'occlusion':
			return def.lit;
		case 'mr':
		case 'roughness':
		case 'metalness':
			return def.metallicRoughness;
		default:
			return true;
	}
}

function resolveGraphTextures(graph: MaterialGraph, def: ShadingModelDef): ResolvedTextures {
	const raw = new Map<MaterialTextureSlot, MaterialTextureBinding>();
	if (graph.hasBaseColorTexture) raw.set('baseColor', { slot: 'baseColor' });
	if (graph.hasMetallicRoughnessTexture) raw.set('mr', { slot: 'mr' });
	if (graph.hasNormalTexture) raw.set('normal', { slot: 'normal' });
	if (graph.hasOcclusionTexture) raw.set('occlusion', { slot: 'occlusion' });
	if (graph.hasEmissiveTexture) raw.set('emissive', { slot: 'emissive' });
	if (graph.textures) {
		for (const t of graph.textures) raw.set(t.slot, t);
	}

	const slots = textureSlotsOf(def);
	const filtered = new Map<MaterialTextureSlot, MaterialTextureBinding>();
	for (const meta of slots) {
		const b = raw.get(meta.slot);
		if (b && slotAllowedForModel(meta.slot, def)) filtered.set(meta.slot, b);
	}

	const bySlot = new Map<MaterialTextureSlot, ResolvedSlot>();
	const declared: MaterialTextureSlotMeta[] = [];
	let uvSets = 0;
	const uvCount = Math.max(0, graph.uvTransformCount ?? 0);

	for (const meta of slots) {
		const b = filtered.get(meta.slot);
		if (!b) continue;
		const leader =
			b.sampleFrom && b.sampleFrom !== meta.slot && filtered.has(b.sampleFrom)
				? slots.find((m) => m.slot === b.sampleFrom)!
				: meta;
		if (leader.slot === meta.slot) declared.push(meta);
		const uvSet = b.uvSet ?? 0;
		uvSets |= uvSetBit(uvSet);
		const uvTransform =
			b.uvTransform !== undefined && b.uvTransform >= 0 && b.uvTransform < uvCount ? b.uvTransform : undefined;
		bySlot.set(meta.slot, { slot: meta.slot, source: leader, uvSet, uvTransform, cube: !!b.cube });
	}

	return { bySlot, declared, uvSets, uvTransformCount: uvCount, vertexColors: !!graph.vertexColors };
}

function slotUV(tex: ResolvedTextures, slot: MaterialTextureSlot, target: 'wgsl' | 'glsl'): string {
	const s = tex.bySlot.get(slot);
	const wgsl = target === 'wgsl';
	const v = wgsl ? 'in.' : 'v_';
	if (s?.cube) return `${v}pos`;
	const set = s?.uvSet ?? 0, all = tex.uvSets & 64 ? 1 : 4;
	const base = `${v}uv${set >= all ? `m${(set - all) >> 1}.${(set - all) & 1 ? 'zw' : 'xy'}` : set || ''}`;
	if (s?.uvTransform !== undefined) {
		return wgsl ? `uvXform(${base}, ${s.uvTransform}u)` : `uvXform(${base}, ${s.uvTransform})`;
	}
	return base;
}

/**
 * Joins `line` for every extra UV set the material reads: `TEXCOORD_1..3`, then 4 to 11 as four `vec4`s of two sets, or
 * all of 1 to 16 as eight. With cube textures, also for the vertex's own position (no `input`: the vertex always has it).
 */
function uvLines(tex: ResolvedTextures, line: (name: string, size: number, input: number, output: number) => string): string {
	let out = '';
	if (cubesOf(tex)) out += line('pos', 3, 0, 9);
	if (tex.uvSets & 64) for (let k = 0; k < 8; k++) out += line(`uvm${k}`, 4, k + (k < 3 ? 7 : 8), k + (k < 3 ? 3 : 8));
	else {
		for (let k = 1; k < 4; k++) if (tex.uvSets & (1 << k)) out += line(`uv${k}`, 2, 6 + k, 2 + k);
		for (let k = 0; tex.uvSets & 32 && k < 4; k++) out += line(`uvm${k}`, 4, 11 + k, 11 + k);
	}
	return out;
}
/** @internal The `uvSets` bit of a UV set (`PipelineDescriptor.uvSets`). */
export const uvSetBit = (set: number): number => (set > 11 ? 64 : set > 3 ? 32 : set && 1 << set);

function sampleSlotAt(tex: ResolvedTextures, slot: MaterialTextureSlot, uvExpr: string, target: 'wgsl' | 'glsl'): string {
	const s = tex.bySlot.get(slot)!;
	return target === 'wgsl'
		? `textureSample(${s.source.slot}Tex, ${s.source.slot}Sampler, ${uvExpr})`
		: `texture(u_${s.source.slot}Tex, ${uvExpr})`;
}

function sampleSlot(tex: ResolvedTextures, slot: MaterialTextureSlot, target: 'wgsl' | 'glsl'): string {
	return sampleSlotAt(tex, slot, slotUV(tex, slot, target), target);
}

const UV_XFORM_WGSL = `fn uvXform(uv: vec2f, i: u32) -> vec2f {
  let a = mat.u_uvTransforms[i * 2u];
  let b = mat.u_uvTransforms[i * 2u + 1u];
  return vec2f(a.x * uv.x + a.z * uv.y + b.x, a.y * uv.x + a.w * uv.y + b.y);
}`;

const UV_XFORM_GLSL = `vec2 uvXform(vec2 uv, int i) {
  vec4 a = u_uvTransforms[i * 2];
  vec4 b = u_uvTransforms[i * 2 + 1];
  return vec2(a.x * uv.x + a.z * uv.y + b.x, a.y * uv.x + a.w * uv.y + b.y);
}`;

function mrWGSL(graph: MaterialGraph, def: ShadingModelDef = pbrShading): string {
	const tex = resolveGraphTextures(graph, def);
	return [
		`  var metallic = ${emitExpr(graph.metallic, 'wgsl')};`,
		`  var roughness = ${emitExpr(graph.roughness, 'wgsl')};`,
		tex.bySlot.has('mr')
			? `  let mrSample = ${sampleSlot(tex, 'mr', 'wgsl')};\n  roughness = roughness * mrSample.g;\n  metallic = metallic * mrSample.b;`
			: '',
		tex.bySlot.has('roughness') ? `  roughness = roughness * ${sampleSlot(tex, 'roughness', 'wgsl')}.g;` : '',
		tex.bySlot.has('metalness') ? `  metallic = metallic * ${sampleSlot(tex, 'metalness', 'wgsl')}.b;` : '',
		'  roughness = clamp(roughness, 0.04, 1.0);',
		'  metallic = clamp(metallic, 0.0, 1.0);',
	]
		.filter(Boolean)
		.join('\n');
}

function mrGLSL(graph: MaterialGraph, def: ShadingModelDef = pbrShading): string {
	const tex = resolveGraphTextures(graph, def);
	return [
		`  float metallic = ${emitExpr(graph.metallic, 'glsl')};`,
		`  float roughness = ${emitExpr(graph.roughness, 'glsl')};`,
		tex.bySlot.has('mr')
			? `  vec4 mrSample = ${sampleSlot(tex, 'mr', 'glsl')};\n  roughness *= mrSample.g;\n  metallic *= mrSample.b;`
			: '',
		tex.bySlot.has('roughness') ? `  roughness *= ${sampleSlot(tex, 'roughness', 'glsl')}.g;` : '',
		tex.bySlot.has('metalness') ? `  metallic *= ${sampleSlot(tex, 'metalness', 'glsl')}.b;` : '',
		'  roughness = clamp(roughness, 0.04, 1.0);',
		'  metallic = clamp(metallic, 0.0, 1.0);',
	]
		.filter(Boolean)
		.join('\n');
}

let extraMaps: ExtraMapCode | undefined;
let extraMapsLoad: Promise<void> | undefined;
let warnedExtraMaps = false;

/** The helpers `createExtraMaps()` builds on. */
const extraMapHelpers = (): ExtraMapHelpers => ({ slotUV, sampleSlot, sampleSlotAt, uvXformGLSL: UV_XFORM_GLSL });

/**
 * Whether the extra-map shader code is loaded. The first time a material needs it, this starts loading it
 * (`useExtraMaps()`); until it arrives those maps are left out, and the next frame after it arrives draws them.
 */
function extraMapsOn(): boolean {
	if (!extraMaps && !extraMapsLoad) {
		useExtraMaps().catch((e: unknown) => {
			if (warnedExtraMaps) return;
			warnedExtraMaps = true;
			console.warn(`ather3d: could not load the bump, displacement, light and environment map code, so those maps are ignored (${e})`);
		});
	}
	return !!extraMaps;
}

/** @internal Whether the extra-map shader code is loaded, starting its load the first time it isn't. */
export const extraMapsReady = (): boolean => extraMapsOn();
/** @internal The extra-map shader code, once loaded (the renderer blends local light probes with it). */
export const extraMapCode = (): ExtraMapCode | undefined => extraMaps;

/** @internal Installs the extra-map shader code at once. Called by the Three.js importer, which bundles it. */
export function registerExtraMaps(create: typeof createExtraMaps): void {
	extraMaps ??= create(extraMapHelpers());
}

/**
 * Loads the shader code for bump, displacement, light and environment maps (`bumpTexture`, `displacementTexture`,
 * `lightMapTexture`, `envMapTexture`, `scene.environment`) and `normalMapType: 'object'`. You don't need to call it:
 * the renderer starts the same load the first time a material uses one of these maps, and draws them from the next
 * frame after the code arrives. The code is its own chunk (a dynamic `import()`), so apps that never use these maps
 * never load it. Await it before the first frame when that frame must already show them, as in a one-off render
 * or a screenshot. Calling it again returns the same promise. `importThreeMaterial()` (and so `importThreeScene()`)
 * installs the code at once.
 */
export function useExtraMaps(): Promise<void> {
	return (extraMapsLoad ??= extraMaps
		? Promise.resolve()
		: import('./extra-maps.ts').then((m) => registerExtraMaps(m.createExtraMaps)));
}

// Screen-space derivative tangent frame (exact 2×2 UV Jacobian inverse, invariant to dpdy/dFdy sign).
// T = dP/du and B = dP/dv. Texel row 0 is sampled at v = 0, so "up" in the image is -v: a map's
// +Y (green) is applied along -B. signY = -1 flips green for DirectX-style maps.
const PERTURB_NORMAL_WGSL = `fn perturbNormal(Ng: vec3f, p: vec3f, uv: vec2f, mapN: vec3f, scale: f32, signY: f32) -> vec3f {
  let dp1 = dpdx(p);
  let dp2 = dpdy(p);
  let duv1 = dpdx(uv);
  let duv2 = dpdy(uv);
  let det = duv1.x * duv2.y - duv1.y * duv2.x;
  if (abs(det) < 1e-10) { return Ng; }
  let invDet = 1.0 / det;
  var T = (dp1 * duv2.y - dp2 * duv1.y) * invDet;
  var B = (-dp1 * duv2.x + dp2 * duv1.x) * invDet;
  T = T - Ng * dot(Ng, T);
  B = B - Ng * dot(Ng, B);
  let tLen = dot(T, T);
  let bLen = dot(B, B);
  if (tLen < 1e-10 || bLen < 1e-10) { return Ng; }
  T = T * inverseSqrt(tLen);
  B = B * inverseSqrt(bLen);
  return normalize(T * (mapN.x * scale) - B * (mapN.y * scale * signY) + Ng * mapN.z);
}`;

const PERTURB_NORMAL_GLSL = `vec3 perturbNormal(vec3 Ng, vec3 p, vec2 uv, vec3 mapN, float scale, float signY) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  float det = duv1.x * duv2.y - duv1.y * duv2.x;
  if (abs(det) < 1e-10) return Ng;
  float invDet = 1.0 / det;
  vec3 T = (dp1 * duv2.y - dp2 * duv1.y) * invDet;
  vec3 B = (-dp1 * duv2.x + dp2 * duv1.x) * invDet;
  T = T - Ng * dot(Ng, T);
  B = B - Ng * dot(Ng, B);
  float tLen = dot(T, T);
  float bLen = dot(B, B);
  if (tLen < 1e-10 || bLen < 1e-10) return Ng;
  T *= inversesqrt(tLen);
  B *= inversesqrt(bLen);
  return normalize(T * (mapN.x * scale) - B * (mapN.y * scale * signY) + Ng * mapN.z);
}`;

// Opens the per-light loop. Inside it: `L` (unit vector toward the light), `lightColor`
// (color × intensity), `atten` (distance falloff × spot cone × per-light shadow) and `radiance`.
const LOOP_W = `  for (var li = 0u; li < u32(frame.lightCount); li = li + 1u) {
    let ls = lightSample(li, in.worldPos);
    let L = ls.xyz;
    let lightColor = lightTexel(li * 4u + 2u).rgb;
    let atten = ls.w * shadowFactor(li, in.worldPos, Ng);
    let radiance = lightColor * atten;`;

const LOOP_G = `  for (int li = 0; li < int(u_lightCount); li++) {
    vec4 ls = lightSample(li, v_worldPos);
    vec3 L = ls.xyz;
    vec3 lightColor = lightTexel(li * 4 + 2).rgb;
    float atten = ls.w * shadowFactor(li, v_worldPos, Ng);
    vec3 radiance = lightColor * atten;`;

/** Three.js's `specularStrength`: the specular map's red channel, or 1. */
const specStrength = (tex: ResolvedTextures, wgsl: boolean): string => (tex.bySlot.has('specular') ? `${sampleSlot(tex, 'specular', wgsl ? 'wgsl' : 'glsl')}.r` : '1.0');

/** Cook-Torrance GGX metallic-roughness PBR. Always available. */
export const pbrShading: ShadingModelDef = {
	name: 'pbr',
	lit: true,
	metallicRoughness: true,
	wgsl: (graph, shadowBlock) => {
		const hasEnv = resolveGraphTextures(graph, pbrShading).bySlot.has('envMap');
		return `${mrWGSL(graph)}
  let V = normalize(frame.cameraPos - in.worldPos);
${shadowBlock}
  let ndv = max(dot(N, V), 0.001);
  let a = roughness * roughness;
  let a2 = max(a * a, 0.0001);
  let k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  let F0 = mix(vec3f(0.04, 0.04, 0.04), albedo.rgb, metallic);
  var direct = vec3f(0.0);
${LOOP_W}
    let H = normalize(V + L);
    let ndl = max(dot(N, L), 0.0);
    let ndh = max(dot(N, H), 0.0);
    let vdh = max(dot(V, H), 0.0);
    let denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let D = a2 / (3.14159265 * denom * denom);
    let G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
    let F = F0 + (vec3f(1.0) - F0) * pow(1.0 - vdh, 5.0);
    let kD = (vec3f(1.0) - F) * (1.0 - metallic);
    let spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
    direct = direct + (kD * albedo.rgb / 3.14159265 + spec) * radiance * ndl;
  }
  ${hasEnv ? extraMaps!.ibl(true) : ''}
  let hdr = albedo.rgb * indirect + direct${hasEnv ? ' + ibl' : ''} + emissive;
  return vec4f(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
	glsl: (graph, shadowBlock) => {
		const hasEnv = resolveGraphTextures(graph, pbrShading).bySlot.has('envMap');
		return `${mrGLSL(graph)}
  vec3 V = normalize(u_cameraPos - v_worldPos);
${shadowBlock}
  float ndv = max(dot(N, V), 0.001);
  float a = roughness * roughness;
  float a2 = max(a * a, 0.0001);
  float k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  vec3 F0 = mix(vec3(0.04), albedo.rgb, metallic);
  vec3 direct = vec3(0.0);
${LOOP_G}
    vec3 H = normalize(V + L);
    float ndl = max(dot(N, L), 0.0);
    float ndh = max(dot(N, H), 0.0);
    float vdh = max(dot(V, H), 0.0);
    float denom = ndh * ndh * (a2 - 1.0) + 1.0;
    float D = a2 / (3.14159265 * denom * denom);
    float G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
    vec3 F = F0 + (vec3(1.0) - F0) * pow(1.0 - vdh, 5.0);
    vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);
    vec3 spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
    direct += (kD * albedo.rgb / 3.14159265 + spec) * radiance * ndl;
  }
  ${hasEnv ? extraMaps!.ibl(false) : ''}
  vec3 hdr = albedo.rgb * indirect + direct${hasEnv ? ' + ibl' : ''} + emissive;
  fragColor = vec4(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
};

/** Unlit color: ignores every light. */
export const unlitShading: ShadingModelDef = {
	name: 'unlit',
	lit: false,
	metallicRoughness: false,
	// A literal, so bundlers can drop this model from apps that never use it.
	textures: [
		{ index: 0, slot: 'baseColor' },
		{ index: 4, slot: 'emissive' },
		{ index: 11, slot: 'specular' },
		{ index: 17, slot: 'alpha' },
		{ index: 20, slot: 'displacement' },
		{ index: 23, slot: 'envMap' },
	],
	wgsl: (graph) => {
		const tex = resolveGraphTextures(graph, unlitShading);
		const hasEnv = tex.bySlot.has('envMap');
		if (hasEnv && graph.envCombine) {
			return `  var hdr = albedo.rgb + emissive;
  ${extraMaps!.combine(graph, true, 'normalize(in.normal) * fd', specStrength(tex, true))}
  return vec4f(srgbOut(acesToneMap(hdr)), albedo.a);`;
		}
		return hasEnv
			? `  let envC = sampleEnv(reflect(-normalize(frame.cameraPos - in.worldPos), normalize(in.normal) * fd), 0.0);
  let hdr = albedo.rgb * mix(vec3f(1.0), envC, mat.u_envMapIntensity) + emissive;
  return vec4f(srgbOut(acesToneMap(hdr)), albedo.a);`
			: `  let hdr = albedo.rgb + emissive;
  return vec4f(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
	glsl: (graph) => {
		const tex = resolveGraphTextures(graph, unlitShading);
		const hasEnv = tex.bySlot.has('envMap');
		if (hasEnv && graph.envCombine) {
			return `  vec3 hdr = albedo.rgb + emissive;
  ${extraMaps!.combine(graph, false, 'normalize(v_normal) * fd', specStrength(tex, false))}
  fragColor = vec4(srgbOut(acesToneMap(hdr)), albedo.a);`;
		}
		return hasEnv
			? `  vec3 envC = sampleEnv(reflect(-normalize(u_cameraPos - v_worldPos), normalize(v_normal) * fd), 0.0);
  vec3 hdr = albedo.rgb * mix(vec3(1.0), envC, u_envMapIntensity) + emissive;
  fragColor = vec4(srgbOut(acesToneMap(hdr)), albedo.a);`
			: `  vec3 hdr = albedo.rgb + emissive;
  fragColor = vec4(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
};

/** Lambert: diffuse only. */
export const lambertShading: ShadingModelDef = {
	name: 'lambert',
	lit: true,
	metallicRoughness: false,
	// A literal, so bundlers can drop this model from apps that never use it.
	textures: [
		{ index: 0, slot: 'baseColor' },
		{ index: 2, slot: 'normal', fallback: 'normal' },
		{ index: 3, slot: 'occlusion' },
		{ index: 4, slot: 'emissive' },
		{ index: 11, slot: 'specular' },
		{ index: 17, slot: 'alpha' },
		{ index: 18, slot: 'lightMap' },
		{ index: 19, slot: 'bump' },
		{ index: 20, slot: 'displacement' },
		{ index: 23, slot: 'envMap' },
	],
	wgsl: (graph, shadowBlock) => {
		const tex = resolveGraphTextures(graph, lambertShading);
		const hasEnv = tex.bySlot.has('envMap');
		const cl = hasEnv && graph.envCombine ? extraMaps!.combine(graph, true, 'N', specStrength(tex, true)) : '';
		return `${shadowBlock}
  var direct = vec3f(0.0);
${LOOP_W}
    direct = direct + albedo.rgb / 3.14159265 * radiance * max(dot(N, L), 0.0);
  }
  ${cl ? 'var' : 'let'} hdr = albedo.rgb * (indirect${hasEnv && !cl ? ' + envDiffuse(N) * ao * mat.u_envMapIntensity' : ''}) + direct + emissive;
  ${cl}
  return vec4f(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
	glsl: (graph, shadowBlock) => {
		const tex = resolveGraphTextures(graph, lambertShading);
		const hasEnv = tex.bySlot.has('envMap');
		const cl = hasEnv && graph.envCombine ? extraMaps!.combine(graph, false, 'N', specStrength(tex, false)) : '';
		return `${shadowBlock}
  vec3 direct = vec3(0.0);
${LOOP_G}
    direct += albedo.rgb / 3.14159265 * radiance * max(dot(N, L), 0.0);
  }
  vec3 hdr = albedo.rgb * (indirect${hasEnv && !cl ? ' + envDiffuse(N) * ao * u_envMapIntensity' : ''}) + direct + emissive;
  ${cl}
  fragColor = vec4(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
};

/** Energy-normalized Blinn-Phong. */
export const phongShading: ShadingModelDef = {
	name: 'phong',
	lit: true,
	metallicRoughness: false,
	// A literal, so bundlers can drop this model from apps that never use it.
	textures: [
		{ index: 0, slot: 'baseColor' },
		{ index: 2, slot: 'normal', fallback: 'normal' },
		{ index: 3, slot: 'occlusion' },
		{ index: 4, slot: 'emissive' },
		{ index: 11, slot: 'specular' },
		{ index: 17, slot: 'alpha' },
		{ index: 18, slot: 'lightMap' },
		{ index: 19, slot: 'bump' },
		{ index: 20, slot: 'displacement' },
		{ index: 23, slot: 'envMap' },
	],
	wgsl: (graph, shadowBlock) => {
		const tex = resolveGraphTextures(graph, phongShading);
		const hasSpec = tex.bySlot.has('specular');
		const hasEnv = tex.bySlot.has('envMap');
		const cl = hasEnv && graph.envCombine ? extraMaps!.combine(graph, true, 'N', 'specMask') : '';
		const ibl = hasEnv && !cl;
		return `  let V = normalize(frame.cameraPos - in.worldPos);
${shadowBlock}
  let shininess = max(mat.u_shininess, 1.0);
  let normSpec = (shininess + 8.0) / 25.1327412;
  ${hasSpec ? `let specMask = ${sampleSlot(tex, 'specular', 'wgsl')}.r;` : 'let specMask = 1.0;'}
  var direct = vec3f(0.0);
${LOOP_W}
    let H = normalize(V + L);
    let ndl = max(dot(N, L), 0.0);
    let spec = mat.u_specularColor * (normSpec * specMask) * pow(max(dot(N, H), 0.0), shininess);
    direct = direct + (albedo.rgb / 3.14159265 + spec) * radiance * ndl;
  }
  ${ibl ? 'let phongRough = sqrt(clamp(2.0 / (shininess + 2.0), 0.0, 1.0));\n  let ibl = (albedo.rgb * envDiffuse(N) * ao + sampleEnv(reflect(-V, N), phongRough) * mat.u_specularColor * specMask) * mat.u_envMapIntensity;' : ''}
  ${cl ? 'var' : 'let'} hdr = albedo.rgb * indirect + direct${ibl ? ' + ibl' : ''} + emissive;
  ${cl}
  return vec4f(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
	glsl: (graph, shadowBlock) => {
		const tex = resolveGraphTextures(graph, phongShading);
		const hasSpec = tex.bySlot.has('specular');
		const hasEnv = tex.bySlot.has('envMap');
		const cl = hasEnv && graph.envCombine ? extraMaps!.combine(graph, false, 'N', 'specMask') : '';
		const ibl = hasEnv && !cl;
		return `  vec3 V = normalize(u_cameraPos - v_worldPos);
${shadowBlock}
  float shininess = max(u_shininess, 1.0);
  float normSpec = (shininess + 8.0) / 25.1327412;
  ${hasSpec ? `float specMask = ${sampleSlot(tex, 'specular', 'glsl')}.r;` : 'float specMask = 1.0;'}
  vec3 direct = vec3(0.0);
${LOOP_G}
    vec3 H = normalize(V + L);
    float ndl = max(dot(N, L), 0.0);
    vec3 spec = u_specularColor * (normSpec * specMask) * pow(max(dot(N, H), 0.0), shininess);
    direct += (albedo.rgb / 3.14159265 + spec) * radiance * ndl;
  }
  ${ibl ? 'float phongRough = sqrt(clamp(2.0 / (shininess + 2.0), 0.0, 1.0));\n  vec3 ibl = (albedo.rgb * envDiffuse(N) * ao + sampleEnv(reflect(-V, N), phongRough) * u_specularColor * specMask) * u_envMapIntensity;' : ''}
  vec3 hdr = albedo.rgb * indirect + direct${ibl ? ' + ibl' : ''} + emissive;
  ${cl}
  fragColor = vec4(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
};

/**
 * Cel shading: each light's diffuse term (including falloff and shadow) snaps to `toonSteps` bands, plus a
 * Fresnel rim. With a `gradientTexture`, the band is instead its red channel at `u = N·L × 0.5 + 0.5`
 * (as Three.js reads `gradientMap`), times the light's falloff and shadow.
 */
export const toonShading: ShadingModelDef = {
	name: 'toon',
	lit: true,
	metallicRoughness: false,
	// A literal, so bundlers can drop this model from apps that never use it.
	textures: [
		{ index: 0, slot: 'baseColor' },
		{ index: 2, slot: 'normal', fallback: 'normal' },
		{ index: 3, slot: 'occlusion' },
		{ index: 4, slot: 'emissive' },
		{ index: 17, slot: 'alpha' },
		{ index: 18, slot: 'lightMap' },
		{ index: 19, slot: 'bump' },
		{ index: 20, slot: 'displacement' },
		{ index: 23, slot: 'envMap' },
		{ index: 24, slot: 'gradient' },
	],
	wgsl: (graph, shadowBlock) => {
		const tex = resolveGraphTextures(graph, toonShading);
		const hasEnv = tex.bySlot.has('envMap');
		const grad = tex.bySlot.get('gradient')?.source.slot;
		return `  let V = normalize(frame.cameraPos - in.worldPos);
${shadowBlock}
  let steps = max(mat.u_toonSteps, 2.0);
  let rim = pow(1.0 - max(dot(N, V), 0.001), 3.0) * mat.u_rimStrength;
  var direct = vec3f(0.0);
${LOOP_W}
    let band = ${grad ? `textureSampleLevel(${grad}Tex, ${grad}Sampler, vec2f(dot(N, L) * 0.5 + 0.5, 0.5), 0.0).r * atten` : 'floor(max(dot(N, L), 0.0) * atten * steps + 0.5) / steps'};
    direct = direct + albedo.rgb * band * lightColor + mat.u_specularColor * rim * radiance;
  }
  let hdr = albedo.rgb * (indirect${hasEnv ? ' + envDiffuse(N) * ao * mat.u_envMapIntensity' : ''}) + direct + emissive;
  return vec4f(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
	glsl: (graph, shadowBlock) => {
		const tex = resolveGraphTextures(graph, toonShading);
		const hasEnv = tex.bySlot.has('envMap');
		const grad = tex.bySlot.get('gradient')?.source.slot;
		return `  vec3 V = normalize(u_cameraPos - v_worldPos);
${shadowBlock}
  float steps = max(u_toonSteps, 2.0);
  float rim = pow(1.0 - max(dot(N, V), 0.001), 3.0) * u_rimStrength;
  vec3 direct = vec3(0.0);
${LOOP_G}
    float band = ${grad ? `textureLod(u_${grad}Tex, vec2(dot(N, L) * 0.5 + 0.5, 0.5), 0.0).r * atten` : 'floor(max(dot(N, L), 0.0) * atten * steps + 0.5) / steps'};
    direct += albedo.rgb * band * lightColor + u_specularColor * rim * radiance;
  }
  vec3 hdr = albedo.rgb * (indirect${hasEnv ? ' + envDiffuse(N) * ao * u_envMapIntensity' : ''}) + direct + emissive;
  fragColor = vec4(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
};

/**
 * Matcap: ignores lights and reads the color from a matcap image by the view-space normal, as Three.js's
 * `MeshMatcapMaterial` does. `matcapTexture` is sRGB with its top row at the top of the sphere (`v = 0`);
 * without one it shades a vertical gray ramp. Normal and bump maps apply.
 */
export const matcapShading: ShadingModelDef = {
	name: 'matcap',
	lit: false,
	normals: true,
	metallicRoughness: false,
	// A literal, so bundlers can drop this model from apps that never use it.
	textures: [
		{ index: 0, slot: 'baseColor' },
		{ index: 2, slot: 'normal', fallback: 'normal' },
		{ index: 4, slot: 'emissive' },
		{ index: 17, slot: 'alpha' },
		{ index: 19, slot: 'bump' },
		{ index: 20, slot: 'displacement' },
		{ index: 25, slot: 'matcap' },
	],
	// The view direction and normal in camera space build the lookup frame (Three.js's `matcap_frag`).
	wgsl: (graph) => {
		const mc = resolveGraphTextures(graph, matcapShading).bySlot.get('matcap')?.source.slot;
		return `  let camR = frame.cameraRight.xyz;
  let camU = frame.cameraUp.xyz;
  let camB = cross(camR, camU);
  let Vw = normalize(frame.cameraPos - in.worldPos);
  let Vc = vec3f(dot(Vw, camR), dot(Vw, camU), dot(Vw, camB));
  let Nc = vec3f(dot(N, camR), dot(N, camU), dot(N, camB));
  let mx = normalize(vec3f(Vc.z, 0.0, -Vc.x));
  let my = cross(Vc, mx);
  let mcUV = vec2f(dot(mx, Nc), dot(my, Nc)) * 0.495 + 0.5;
  let mcColor = ${mc ? `textureSample(${mc}Tex, ${mc}Sampler, vec2f(mcUV.x, 1.0 - mcUV.y)).rgb` : 'vec3f(mix(0.2, 0.8, mcUV.y))'};
  let hdr = albedo.rgb * mcColor + emissive;
  return vec4f(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
	glsl: (graph) => {
		const mc = resolveGraphTextures(graph, matcapShading).bySlot.get('matcap')?.source.slot;
		return `  vec3 camR = u_cameraRight.xyz;
  vec3 camU = u_cameraUp.xyz;
  vec3 camB = cross(camR, camU);
  vec3 Vw = normalize(u_cameraPos - v_worldPos);
  vec3 Vc = vec3(dot(Vw, camR), dot(Vw, camU), dot(Vw, camB));
  vec3 Nc = vec3(dot(N, camR), dot(N, camU), dot(N, camB));
  vec3 mx = normalize(vec3(Vc.z, 0.0, -Vc.x));
  vec3 my = cross(Vc, mx);
  vec2 mcUV = vec2(dot(mx, Nc), dot(my, Nc)) * 0.495 + 0.5;
  vec3 mcColor = ${mc ? `texture(u_${mc}Tex, vec2(mcUV.x, 1.0 - mcUV.y)).rgb` : 'vec3(mix(0.2, 0.8, mcUV.y))'};
  vec3 hdr = albedo.rgb * mcColor + emissive;
  fragColor = vec4(srgbOut(acesToneMap(hdr)), albedo.a);`;
	},
};

/**
 * PBR plus clearcoat, sheen, IOR, dielectric specular (`KHR_materials_specular`), anisotropy
 * (`KHR_materials_anisotropy`), Beer-Lambert volume absorption (`KHR_materials_volume`),
 * RGB chromatic dispersion (`KHR_materials_dispersion`), transmission, and iridescence.
 */
export const physicalShading: ShadingModelDef = {
	name: 'physical',
	lit: true,
	metallicRoughness: true,
	// A literal, so bundlers can drop this model from apps that never use it.
	textures: [
		{ index: 0, slot: 'baseColor' },
		{ index: 1, slot: 'mr' },
		{ index: 2, slot: 'normal', fallback: 'normal' },
		{ index: 3, slot: 'occlusion' },
		{ index: 4, slot: 'emissive' },
		{ index: 5, slot: 'clearcoat' },
		{ index: 6, slot: 'clearcoatRoughness' },
		{ index: 7, slot: 'clearcoatNormal', fallback: 'normal' },
		{ index: 8, slot: 'sheenColor' },
		{ index: 9, slot: 'sheenRoughness' },
		{ index: 10, slot: 'transmission' },
		{ index: 11, slot: 'specular' },
		{ index: 12, slot: 'specularColor' },
		{ index: 13, slot: 'iridescence' },
		{ index: 14, slot: 'iridescenceThickness' },
		{ index: 15, slot: 'thickness' },
		{ index: 16, slot: 'anisotropy' },
		{ index: 17, slot: 'alpha' },
		{ index: 18, slot: 'lightMap' },
		{ index: 19, slot: 'bump' },
		{ index: 20, slot: 'displacement' },
		{ index: 21, slot: 'roughness' },
		{ index: 22, slot: 'metalness' },
		{ index: 23, slot: 'envMap' },
	],
	pack: (p, u) => {
		u[16] = p.sheenColor?.[0] ?? 1;
		u[17] = p.sheenColor?.[1] ?? 1;
		u[18] = p.sheenColor?.[2] ?? 1;
		u[19] = p.sheen ?? 0;
		u[20] = p.clearcoat ?? 0;
		u[21] = p.clearcoatRoughness ?? 0.1;
		u[22] = p.sheenRoughness ?? 0.5;
		u[23] = p.iridescence ?? 0;
		u[26] = p.iridescenceIOR ?? 1.3;
		u[34] = p.clearcoatNormalScale ?? 1;
		u[35] = p.specularFactor ?? 1;
		u[36] = p.attenuationColor?.[0] ?? 1;
		u[37] = p.attenuationColor?.[1] ?? 1;
		u[38] = p.attenuationColor?.[2] ?? 1;
		const d = p.attenuationDistance;
		u[39] = d !== undefined && d > 0 && Number.isFinite(d) ? 1 / d : 0;
		u[40] = p.thickness ?? 0;
		u[41] = p.dispersion ?? 0;
		u[42] = p.anisotropy ?? 0;
		u[43] = p.anisotropyRotation ?? 0;
		u[44] = p.iridescenceThicknessRange?.[0] ?? 100;
		u[45] = p.iridescenceThicknessRange?.[1] ?? 400;
	},
	wgsl: (graph, shadowBlock) => {
		const tex = resolveGraphTextures(graph, physicalShading);
		const has = (s: MaterialTextureSlot): boolean => tex.bySlot.has(s);
		const samp = (s: MaterialTextureSlot): string => sampleSlot(tex, s, 'wgsl');
		const anisoUV = has('anisotropy') ? slotUV(tex, 'anisotropy', 'wgsl') : has('normal') ? slotUV(tex, 'normal', 'wgsl') : 'in.uv';
		return `${mrWGSL(graph, physicalShading)}
  let V = normalize(frame.cameraPos - in.worldPos);
${shadowBlock}
  var clearcoat = mat.u_clearcoat;
  ${has('clearcoat') ? `clearcoat = clearcoat * ${samp('clearcoat')}.r;` : ''}
  var ccR = mat.u_clearcoatRoughness;
  ${has('clearcoatRoughness') ? `ccR = ccR * ${samp('clearcoatRoughness')}.g;` : ''}
  ccR = clamp(ccR, 0.04, 1.0);
  ${has('clearcoatNormal') ? `let Nc = perturbNormal(Ng, in.worldPos, ${slotUV(tex, 'clearcoatNormal', 'wgsl')}, ${samp('clearcoatNormal')}.xyz * 2.0 - vec3f(1.0), mat.u_clearcoatNormalScale * fd, mat.u_normalSignY);` : 'let Nc = Ng;'}
  var sheenColor = mat.u_sheenColor;
  ${has('sheenColor') ? `sheenColor = sheenColor * ${samp('sheenColor')}.rgb;` : ''}
  var sheenRough = mat.u_sheenRoughness;
  ${has('sheenRoughness') ? `sheenRough = sheenRough * ${samp('sheenRoughness')}.a;` : ''}
  var transmission = mat.u_transmission;
  ${has('transmission') ? `transmission = transmission * ${samp('transmission')}.r;` : ''}
  var specWeight = mat.u_specularFactor;
  ${has('specular') ? `specWeight = specWeight * ${samp('specular')}.a;` : ''}
  var iridescence = mat.u_iridescence;
  ${has('iridescence') ? `iridescence = iridescence * ${samp('iridescence')}.r;` : ''}
  ${has('iridescenceThickness') ? `let iriThickness = mix(mat.u_iridescenceThicknessMin, mat.u_iridescenceThicknessMax, ${samp('iridescenceThickness')}.g);` : 'let iriThickness = mat.u_iridescenceThicknessMax;'}
  var thickness = max(mat.u_thickness, 0.0);
  ${has('thickness') ? `thickness = thickness * ${samp('thickness')}.g;` : ''}
  var aniso = clamp(mat.u_anisotropy, 0.0, 1.0);
  let anisoC = cos(mat.u_anisotropyRotation);
  let anisoS = sin(mat.u_anisotropyRotation);
  var anisoDir = vec2f(anisoC, anisoS);
  ${
		has('anisotropy')
			? `let anisoSample = ${samp('anisotropy')}.rgb;
  let anisoRaw = anisoSample.rg * 2.0 - vec2f(1.0);
  let anisoLen = length(anisoRaw);
  let anisoUnit = select(vec2f(1.0, 0.0), anisoRaw / anisoLen, anisoLen > 1e-5);
  anisoDir = vec2f(anisoC * anisoUnit.x - anisoS * anisoUnit.y, anisoS * anisoUnit.x + anisoC * anisoUnit.y);
  aniso = aniso * anisoSample.b;`
			: ''
	}
  let adp1 = dpdx(in.worldPos);
  let adp2 = dpdy(in.worldPos);
  let aduv1 = dpdx(${anisoUV});
  let aduv2 = dpdy(${anisoUV});
  let adet = aduv1.x * aduv2.y - aduv1.y * aduv2.x;
  var baseT = select(vec3f(0.0), (adp1 * aduv2.y - adp2 * aduv1.y) * sign(adet), abs(adet) >= 1e-10);
  var baseB = select(vec3f(0.0), (-adp1 * aduv2.x + adp2 * aduv1.x) * sign(adet), abs(adet) >= 1e-10);
  baseT = baseT - N * dot(N, baseT);
  baseB = baseB - N * dot(N, baseB);
  if (dot(baseT, baseT) < 1e-10 || dot(baseB, baseB) < 1e-10) {
    let aUp = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(N.y) > 0.99);
    baseT = normalize(cross(aUp, N));
    baseB = normalize(cross(N, baseT));
  } else {
    baseT = normalize(baseT);
    baseB = normalize(baseB);
  }
  let anisoT = normalize(baseT * anisoDir.x + baseB * anisoDir.y);
  let anisoB = normalize(cross(N, anisoT));
  let tdv = dot(anisoT, V);
  let bdv = dot(anisoB, V);

  let ndv = max(dot(N, V), 0.001);
  let ccNdv = max(dot(Nc, V), 0.001);
  let a = roughness * roughness;
  let a2 = max(a * a, 0.0001);
  let at = max(mix(a, 1.0, aniso * aniso), 0.001);
  let ab = max(a, 0.001);
  let k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  let halfSpread = (mat.u_ior - 1.0) * 0.025 * max(mat.u_dispersion, 0.0);
  let iors = max(vec3f(mat.u_ior - halfSpread, mat.u_ior, mat.u_ior + halfSpread), vec3f(1.0));
  let iorRatio = (mat.u_ior - 1.0) / (mat.u_ior + 1.0);
  let iorRatios = (iors - vec3f(1.0)) / (iors + vec3f(1.0));
  var specTint = mat.u_specularColor;
  ${has('specularColor') ? `specTint = specTint * ${samp('specularColor')}.rgb;` : ''}
  var dielecF0 = min(vec3f(iorRatio * iorRatio) * mat.u_specularColor, vec3f(1.0));
  ${has('specularColor') ? 'dielecF0 = min(vec3f(iorRatio * iorRatio) * specTint, vec3f(1.0));' : ''}
  if (halfSpread > 0.0) { dielecF0 = min(iorRatios * iorRatios * specTint, vec3f(1.0)); }
  let F0 = mix(dielecF0 * specWeight, albedo.rgb, metallic);
  let F90 = vec3f(mix(specWeight, 1.0, metallic));
  let iriActive = iridescence * clamp(iriThickness * 0.02, 0.0, 1.0);
  let iriPhase = (1.0 - ndv) * 6.2831853 * mat.u_iridescenceIOR * (iriThickness * 0.0025);
  let iriTint = vec3f(0.5) + vec3f(0.5) * cos(vec3f(iriPhase, iriPhase + 2.094395, iriPhase + 4.18879));
  let transWeight = clamp(transmission, 0.0, 1.0) * (1.0 - metallic);
  var volAtten = vec3f(1.0);
  if (transWeight > 0.0 && thickness > 0.0 && mat.u_invAttenuationDist > 0.0) {
    let cosT = sqrt(max(1.0 - (1.0 - ndv * ndv) / max(mat.u_ior * mat.u_ior, 1.0), 0.04));
    let pathLen = (thickness * length(obj.modelMatrix[0].xyz)) / cosT;
    volAtten = pow(clamp(mat.u_attenuationColor, vec3f(0.0001), vec3f(1.0)), vec3f(pathLen * mat.u_invAttenuationDist));
  }
  let refrR = refract(-V, N, 1.0 / iors.r);
  let refrG = refract(-V, N, 1.0 / iors.g);
  let refrB = refract(-V, N, 1.0 / iors.b);
  let btdfExp = min(2.0 / max(a2, 0.002), 512.0);
  let ccA2 = max(ccR * ccR * ccR * ccR, 0.0001);
  let sheenLobe = mat.u_sheen * sheenColor * pow(1.0 - ndv, mix(5.0, 1.5, clamp(sheenRough, 0.0, 1.0)));
  let Fv = F0 + (F90 - F0) * pow(1.0 - ndv, 5.0);
  var direct = vec3f(0.0);
${LOOP_W}
    let H = normalize(V + L);
    let ndl = max(dot(N, L), 0.0);
    let ndh = max(dot(N, H), 0.0);
    let vdh = max(dot(V, H), 0.0);
    var F = F0 + (F90 - F0) * pow(1.0 - vdh, 5.0);
    F = mix(F, F * (vec3f(0.5) + iriTint), iriActive);
    let kD = (vec3f(1.0) - F) * (1.0 - metallic) * (1.0 - transWeight);
    var spec = vec3f(0.0);
    if (aniso > 1e-4) {
      let tdl = dot(anisoT, L);
      let bdl = dot(anisoB, L);
      let tdh = dot(anisoT, H);
      let bdh = dot(anisoB, H);
      let ab2 = at * ab;
      let af = vec3f(ab * tdh, at * bdh, ab2 * ndh);
      let aw2 = ab2 / max(dot(af, af), 1e-6);
      let aD = ab2 * aw2 * aw2 / 3.14159265;
      let ggxV = ndl * length(vec3f(at * tdv, ab * bdv, ndv));
      let ggxL = ndv * length(vec3f(at * tdl, ab * bdl, ndl));
      let aV = clamp(0.5 / max(ggxV + ggxL, 1e-4), 0.0, 1.0);
      spec = F * (aD * aV);
    } else {
      let denom = ndh * ndh * (a2 - 1.0) + 1.0;
      let D = a2 / (3.14159265 * denom * denom);
      let G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
      spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
    }
    let ccNdl = max(dot(Nc, L), 0.0);
    let ccNdh = max(dot(Nc, H), 0.0);
    let ccDenom = ccNdh * ccNdh * (ccA2 - 1.0) + 1.0;
    let ccD = ccA2 / (3.14159265 * ccDenom * ccDenom);
    let ccF = 0.04 + 0.96 * pow(1.0 - vdh, 5.0);
    let ccSpec = clearcoat * (ccD * ccF) / max(4.0 * ccNdv * max(ccNdl, 0.001), 0.05);
    let baseLayer = (kD * albedo.rgb / 3.14159265 + spec + sheenLobe / 3.14159265) * (1.0 - clearcoat * ccF) * ndl + vec3f(ccSpec) * ccNdl;
    direct = direct + baseLayer * radiance;
    if (transWeight > 0.0) {
      let rDots = max(vec3f(dot(refrR, L), dot(refrG, L), dot(refrB, L)), vec3f(0.0));
      let btdf = pow(rDots, vec3f(btdfExp)) * ((btdfExp + 2.0) * 0.15915494);
      direct = direct + transWeight * (vec3f(1.0) - Fv) * albedo.rgb * volAtten * btdf * (1.0 - clearcoat * ccF) * radiance;
    }
  }
  let absorb = select(0.0, clamp(1.0 - (volAtten.r + volAtten.g + volAtten.b) * 0.33333334, 0.0, 1.0), thickness > 0.0);
  ${
		has('envMap')
			? `let iblBent = cross(cross(anisoT, V), anisoT);
  let iblN = select(N, normalize(mix(N, normalize(iblBent + N * 1e-5), aniso * 0.5)), aniso > 1e-4);
  var envBrdf = envBRDF(F0, roughness, ndv);
  envBrdf = mix(envBrdf, envBrdf * (vec3f(0.5) + iriTint), iriActive);
  let envSpec = sampleEnv(reflect(-V, iblN), roughness) * envBrdf;
  let envDiff = envDiffuse(N) * albedo.rgb * (1.0 - metallic) * (1.0 - transWeight) * (vec3f(1.0) - Fv);
  let envRefr = select(vec3f(0.0), vec3f(sampleEnv(refrR, roughness).r, sampleEnv(refrG, roughness).g, sampleEnv(refrB, roughness).b) * albedo.rgb * volAtten * (vec3f(1.0) - Fv) * transWeight, transWeight > 0.0);
  let ccFv = 0.04 + 0.96 * pow(1.0 - ccNdv, 5.0);
  let envCC = clearcoat * ccFv * sampleEnv(reflect(-V, Nc), ccR);
  let envRefl = (envSpec * mix(1.0, ao, roughness) * (1.0 - clearcoat * ccFv) + envCC) * mat.u_envMapIntensity;
  let ibl = ((envDiff * ao + envRefr) * (1.0 - clearcoat * ccFv)) * mat.u_envMapIntensity + envRefl;`
			: ''
	}
  let hdr = albedo.rgb * mix(vec3f(1.0), volAtten, transWeight) * indirect * (1.0 - transWeight * 0.7 * (1.0 - absorb)) + direct${has('envMap') ? ' + ibl' : ''} + emissive;
  let fresnelA = max(max(Fv.r, max(Fv.g, Fv.b)), 0.1);
  let hlVec = direct + emissive${has('envMap') ? ' + envRefl' : ''};
  let hlAlpha = clamp(max(hlVec.r, max(hlVec.g, hlVec.b)), 0.0, 1.0);
  let outAlpha = albedo.a * mix(1.0, max(mix(fresnelA, 1.0, absorb), hlAlpha), transWeight);
  return vec4f(srgbOut(acesToneMap(hdr)), outAlpha);`;
	},
	glsl: (graph, shadowBlock) => {
		const tex = resolveGraphTextures(graph, physicalShading);
		const has = (s: MaterialTextureSlot): boolean => tex.bySlot.has(s);
		const samp = (s: MaterialTextureSlot): string => sampleSlot(tex, s, 'glsl');
		const anisoUV = has('anisotropy') ? slotUV(tex, 'anisotropy', 'glsl') : has('normal') ? slotUV(tex, 'normal', 'glsl') : 'v_uv';
		return `${mrGLSL(graph, physicalShading)}
  vec3 V = normalize(u_cameraPos - v_worldPos);
${shadowBlock}
  float clearcoat = u_clearcoat;
  ${has('clearcoat') ? `clearcoat *= ${samp('clearcoat')}.r;` : ''}
  float ccR = u_clearcoatRoughness;
  ${has('clearcoatRoughness') ? `ccR *= ${samp('clearcoatRoughness')}.g;` : ''}
  ccR = clamp(ccR, 0.04, 1.0);
  ${has('clearcoatNormal') ? `vec3 Nc = perturbNormal(Ng, v_worldPos, ${slotUV(tex, 'clearcoatNormal', 'glsl')}, ${samp('clearcoatNormal')}.xyz * 2.0 - vec3(1.0), u_clearcoatNormalScale * fd, u_normalSignY);` : 'vec3 Nc = Ng;'}
  vec3 sheenColor = u_sheenColor;
  ${has('sheenColor') ? `sheenColor *= ${samp('sheenColor')}.rgb;` : ''}
  float sheenRough = u_sheenRoughness;
  ${has('sheenRoughness') ? `sheenRough *= ${samp('sheenRoughness')}.a;` : ''}
  float transmission = u_transmission;
  ${has('transmission') ? `transmission *= ${samp('transmission')}.r;` : ''}
  float specWeight = u_specularFactor;
  ${has('specular') ? `specWeight *= ${samp('specular')}.a;` : ''}
  float iridescence = u_iridescence;
  ${has('iridescence') ? `iridescence *= ${samp('iridescence')}.r;` : ''}
  ${has('iridescenceThickness') ? `float iriThickness = mix(u_iridescenceThicknessMin, u_iridescenceThicknessMax, ${samp('iridescenceThickness')}.g);` : 'float iriThickness = u_iridescenceThicknessMax;'}
  float thickness = max(u_thickness, 0.0);
  ${has('thickness') ? `thickness *= ${samp('thickness')}.g;` : ''}
  float aniso = clamp(u_anisotropy, 0.0, 1.0);
  float anisoC = cos(u_anisotropyRotation);
  float anisoS = sin(u_anisotropyRotation);
  vec2 anisoDir = vec2(anisoC, anisoS);
  ${
		has('anisotropy')
			? `vec3 anisoSample = ${samp('anisotropy')}.rgb;
  vec2 anisoRaw = anisoSample.rg * 2.0 - vec2(1.0);
  float anisoLen = length(anisoRaw);
  vec2 anisoUnit = anisoLen > 1e-5 ? anisoRaw / anisoLen : vec2(1.0, 0.0);
  anisoDir = vec2(anisoC * anisoUnit.x - anisoS * anisoUnit.y, anisoS * anisoUnit.x + anisoC * anisoUnit.y);
  aniso *= anisoSample.b;`
			: ''
	}
  vec3 adp1 = dFdx(v_worldPos);
  vec3 adp2 = dFdy(v_worldPos);
  vec2 aduv1 = dFdx(${anisoUV});
  vec2 aduv2 = dFdy(${anisoUV});
  float adet = aduv1.x * aduv2.y - aduv1.y * aduv2.x;
  vec3 baseT = abs(adet) >= 1e-10 ? (adp1 * aduv2.y - adp2 * aduv1.y) * sign(adet) : vec3(0.0);
  vec3 baseB = abs(adet) >= 1e-10 ? (-adp1 * aduv2.x + adp2 * aduv1.x) * sign(adet) : vec3(0.0);
  baseT -= N * dot(N, baseT);
  baseB -= N * dot(N, baseB);
  if (dot(baseT, baseT) < 1e-10 || dot(baseB, baseB) < 1e-10) {
    vec3 aUp = abs(N.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    baseT = normalize(cross(aUp, N));
    baseB = normalize(cross(N, baseT));
  } else {
    baseT = normalize(baseT);
    baseB = normalize(baseB);
  }
  vec3 anisoT = normalize(baseT * anisoDir.x + baseB * anisoDir.y);
  vec3 anisoB = normalize(cross(N, anisoT));
  float tdv = dot(anisoT, V);
  float bdv = dot(anisoB, V);

  float ndv = max(dot(N, V), 0.001);
  float ccNdv = max(dot(Nc, V), 0.001);
  float a = roughness * roughness;
  float a2 = max(a * a, 0.0001);
  float at = max(mix(a, 1.0, aniso * aniso), 0.001);
  float ab = max(a, 0.001);
  float k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  float halfSpread = (u_ior - 1.0) * 0.025 * max(u_dispersion, 0.0);
  vec3 iors = max(vec3(u_ior - halfSpread, u_ior, u_ior + halfSpread), vec3(1.0));
  float iorRatio = (u_ior - 1.0) / (u_ior + 1.0);
  vec3 iorRatios = (iors - vec3(1.0)) / (iors + vec3(1.0));
  vec3 specTint = u_specularColor;
  ${has('specularColor') ? `specTint *= ${samp('specularColor')}.rgb;` : ''}
  vec3 dielecF0 = min(vec3(iorRatio * iorRatio) * u_specularColor, vec3(1.0));
  ${has('specularColor') ? 'dielecF0 = min(vec3(iorRatio * iorRatio) * specTint, vec3(1.0));' : ''}
  if (halfSpread > 0.0) dielecF0 = min(iorRatios * iorRatios * specTint, vec3(1.0));
  vec3 F0 = mix(dielecF0 * specWeight, albedo.rgb, metallic);
  vec3 F90 = vec3(mix(specWeight, 1.0, metallic));
  float iriActive = iridescence * clamp(iriThickness * 0.02, 0.0, 1.0);
  float iriPhase = (1.0 - ndv) * 6.2831853 * u_iridescenceIOR * (iriThickness * 0.0025);
  vec3 iriTint = vec3(0.5) + vec3(0.5) * cos(vec3(iriPhase, iriPhase + 2.094395, iriPhase + 4.18879));
  float transWeight = clamp(transmission, 0.0, 1.0) * (1.0 - metallic);
  vec3 volAtten = vec3(1.0);
  if (transWeight > 0.0 && thickness > 0.0 && u_invAttenuationDist > 0.0) {
    float cosT = sqrt(max(1.0 - (1.0 - ndv * ndv) / max(u_ior * u_ior, 1.0), 0.04));
    float pathLen = (thickness * length(u_modelMatrix[0].xyz)) / cosT;
    volAtten = pow(clamp(u_attenuationColor, vec3(0.0001), vec3(1.0)), vec3(pathLen * u_invAttenuationDist));
  }
  vec3 refrR = refract(-V, N, 1.0 / iors.r);
  vec3 refrG = refract(-V, N, 1.0 / iors.g);
  vec3 refrB = refract(-V, N, 1.0 / iors.b);
  float btdfExp = min(2.0 / max(a2, 0.002), 512.0);
  float ccA2 = max(ccR * ccR * ccR * ccR, 0.0001);
  vec3 sheenLobe = u_sheen * sheenColor * pow(1.0 - ndv, mix(5.0, 1.5, clamp(sheenRough, 0.0, 1.0)));
  vec3 Fv = F0 + (F90 - F0) * pow(1.0 - ndv, 5.0);
  vec3 direct = vec3(0.0);
${LOOP_G}
    vec3 H = normalize(V + L);
    float ndl = max(dot(N, L), 0.0);
    float ndh = max(dot(N, H), 0.0);
    float vdh = max(dot(V, H), 0.0);
    vec3 F = F0 + (F90 - F0) * pow(1.0 - vdh, 5.0);
    F = mix(F, F * (vec3(0.5) + iriTint), iriActive);
    vec3 kD = (vec3(1.0) - F) * (1.0 - metallic) * (1.0 - transWeight);
    vec3 spec = vec3(0.0);
    if (aniso > 1e-4) {
      float tdl = dot(anisoT, L);
      float bdl = dot(anisoB, L);
      float tdh = dot(anisoT, H);
      float bdh = dot(anisoB, H);
      float ab2 = at * ab;
      vec3 af = vec3(ab * tdh, at * bdh, ab2 * ndh);
      float aw2 = ab2 / max(dot(af, af), 1e-6);
      float aD = ab2 * aw2 * aw2 / 3.14159265;
      float ggxV = ndl * length(vec3(at * tdv, ab * bdv, ndv));
      float ggxL = ndv * length(vec3(at * tdl, ab * bdl, ndl));
      float aV = clamp(0.5 / max(ggxV + ggxL, 1e-4), 0.0, 1.0);
      spec = F * (aD * aV);
    } else {
      float denom = ndh * ndh * (a2 - 1.0) + 1.0;
      float D = a2 / (3.14159265 * denom * denom);
      float G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
      spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
    }
    float ccNdl = max(dot(Nc, L), 0.0);
    float ccNdh = max(dot(Nc, H), 0.0);
    float ccDenom = ccNdh * ccNdh * (ccA2 - 1.0) + 1.0;
    float ccD = ccA2 / (3.14159265 * ccDenom * ccDenom);
    float ccF = 0.04 + 0.96 * pow(1.0 - vdh, 5.0);
    float ccSpec = clearcoat * (ccD * ccF) / max(4.0 * ccNdv * max(ccNdl, 0.001), 0.05);
    vec3 baseLayer = (kD * albedo.rgb / 3.14159265 + spec + sheenLobe / 3.14159265) * (1.0 - clearcoat * ccF) * ndl + vec3(ccSpec) * ccNdl;
    direct += baseLayer * radiance;
    if (transWeight > 0.0) {
      vec3 rDots = max(vec3(dot(refrR, L), dot(refrG, L), dot(refrB, L)), vec3(0.0));
      vec3 btdf = pow(rDots, vec3(btdfExp)) * ((btdfExp + 2.0) * 0.15915494);
      direct += transWeight * (vec3(1.0) - Fv) * albedo.rgb * volAtten * btdf * (1.0 - clearcoat * ccF) * radiance;
    }
  }
  float absorb = thickness > 0.0 ? clamp(1.0 - (volAtten.r + volAtten.g + volAtten.b) * 0.33333334, 0.0, 1.0) : 0.0;
  ${
		has('envMap')
			? `vec3 iblBent = cross(cross(anisoT, V), anisoT);
  vec3 iblN = aniso > 1e-4 ? normalize(mix(N, normalize(iblBent + N * 1e-5), aniso * 0.5)) : N;
  vec3 envBrdf = envBRDF(F0, roughness, ndv);
  envBrdf = mix(envBrdf, envBrdf * (vec3(0.5) + iriTint), iriActive);
  vec3 envSpec = sampleEnv(reflect(-V, iblN), roughness) * envBrdf;
  vec3 envDiff = envDiffuse(N) * albedo.rgb * (1.0 - metallic) * (1.0 - transWeight) * (vec3(1.0) - Fv);
  vec3 envRefr = transWeight > 0.0 ? vec3(sampleEnv(refrR, roughness).r, sampleEnv(refrG, roughness).g, sampleEnv(refrB, roughness).b) * albedo.rgb * volAtten * (vec3(1.0) - Fv) * transWeight : vec3(0.0);
  float ccFv = 0.04 + 0.96 * pow(1.0 - ccNdv, 5.0);
  vec3 envCC = clearcoat * ccFv * sampleEnv(reflect(-V, Nc), ccR);
  vec3 envRefl = (envSpec * mix(1.0, ao, roughness) * (1.0 - clearcoat * ccFv) + envCC) * u_envMapIntensity;
  vec3 ibl = ((envDiff * ao + envRefr) * (1.0 - clearcoat * ccFv)) * u_envMapIntensity + envRefl;`
			: ''
	}
  vec3 hdr = albedo.rgb * mix(vec3(1.0), volAtten, transWeight) * indirect * (1.0 - transWeight * 0.7 * (1.0 - absorb)) + direct${has('envMap') ? ' + ibl' : ''} + emissive;
  float fresnelA = max(max(Fv.r, max(Fv.g, Fv.b)), 0.1);
  vec3 hlVec = direct + emissive${has('envMap') ? ' + envRefl' : ''};
  float hlAlpha = clamp(max(hlVec.r, max(hlVec.g, hlVec.b)), 0.0, 1.0);
  float outAlpha = albedo.a * mix(1.0, max(mix(fresnelA, 1.0, absorb), hlAlpha), transWeight);
  fragColor = vec4(srgbOut(acesToneMap(hdr)), outAlpha);`;
	},
};

export const customShading: ShadingModelDef = {
	name: 'custom',
	lit: false,
	metallicRoughness: false,
	wgsl: (graph, _shadowBlock) => {
		const expr = graph.customColor ? emitExpr(graph.customColor, 'wgsl') : 'albedo';
		return `  return ${expr};`;
	},
	glsl: (graph, _shadowBlock) => {
		const expr = graph.customColor ? emitExpr(graph.customColor, 'glsl') : 'albedo';
		return `  fragColor = ${expr};`;
	},
};

let shadingModels: Map<ShadingModel, ShadingModelDef> | undefined;

/** Makes a shading model available to the compiler and renderer. The material factories call this for you. */
export function useShadingModel(def: ShadingModelDef): void {
	(shadingModels ??= new Map()).set(def.name, def);
}

/** Returns the registered definition for a shading model, or throws if it was never loaded. */
export function getShadingModel(name: ShadingModel): ShadingModelDef {
	if (name === 'pbr') return pbrShading;
	const def = shadingModels?.get(name);
	if (def === undefined) {
		throw new Error(
			`ather3d: shading model "${name}" is not loaded. Create the material with its factory (for example ${name}Material() from ather3d/core), or call useShadingModel(${name}Shading) from ather3d/shading first.`,
		);
	}
	return def;
}

/**
 * Writes the model-specific `MaterialUniforms` fields for one material. Custom graphs may read the
 * physical fields, so they get the physical values whenever the physical model is loaded.
 */
export function packModelUniforms(def: ShadingModelDef, material: MaterialData, out: Float32Array): void {
	(def.pack ?? (def.name === 'custom' ? shadingModels?.get('physical')?.pack : undefined))?.(material, out);
}

/**
 * Compiles a typed `MaterialGraph` AST purely to WGSL for any shading model
 * (`unlit`, `lambert`, `phong`, `toon`, `matcap`, `pbr`, `physical`, or `custom` AST),
 * sharing one vertex shader, 240-byte base `MaterialUniforms`, PCF shadows, and ACES tone mapping.
 * With `vsm` (from `createVSMShaders`), shadow receivers sample variance shadow maps instead of PCF.
 */
/** Whether a material has cube textures beside its environment and `useCubeMaps()` is on: they are looked up along the vertex's own position. */
const cubesOf = (tex: ResolvedTextures): boolean => effects.some((e) => e.cubes) && [...tex.bySlot.values()].some((s) => s.cube && s.slot !== 'envMap');
/** Material uniform block, its binding and the material's texture bindings (WGSL group 1). */
function materialDeclsWGSL(tex: ResolvedTextures, localClipCount = 0): string {
	const uvCount = tex.uvTransformCount;
	return `struct MaterialUniforms {
${[...MATERIAL_UNIFORMS].map(([n, t]) => `  ${n}: ${t},`).join('\n')}${uvCount > 0 ? `\n  u_uvTransforms: array<vec4f, ${uvCount * 2}>,` : ''}${localClipCount > 0 ? `\n  u_localClipPlanes: array<vec4f, ${localClipCount}>,` : ''}
}
@group(1) @binding(0) var<uniform> mat: MaterialUniforms;
${tex.declared
	.map((m) => `@group(1) @binding(${1 + m.index * 2}) var ${m.slot}Tex: texture_${tex.bySlot.get(m.slot)?.cube ? 'cube' : '2d'}<f32>;\n@group(1) @binding(${2 + m.index * 2}) var ${m.slot}Sampler: sampler;`)
	.join('\n')}
${uvCount > 0 ? UV_XFORM_WGSL : ''}`;
}

/** Material uniforms and samplers (GLSL fragment stage). */
function materialDeclsGLSL(tex: ResolvedTextures, localClipCount = 0): string {
	// The local clipping planes follow the UV transforms in the one array the backend uploads past the named uniforms.
	const vec4s = tex.uvTransformCount * 2 + localClipCount;
	return `${[...MATERIAL_UNIFORMS].map(([n, t]) => `uniform ${t === 'f32' ? 'float' : t.slice(0, 4)} ${n};`).join('\n')}${vec4s > 0 ? `\nuniform vec4 u_uvTransforms[${vec4s}];` : ''}
${tex.declared.map((m) => `uniform sampler${tex.bySlot.get(m.slot)?.cube ? 'Cube' : '2D'} u_${m.slot}Tex;`).join('\n')}`;
}

/** The vertex inputs every material pipeline reads. */
const vsInWGSL = (tex: ResolvedTextures): string => `struct VSIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) inst0: vec4f,
  @location(4) inst1: vec4f,
  @location(5) inst2: vec4f,
  @location(6) inst3: vec4f,${uvLines(tex, (n, v, at) => (at ? `\n  @location(${at}) ${n}: vec${v}f,` : ''))}${tex.vertexColors ? '\n  @location(10) color: vec4f,' : ''}
}`;
const vsInGLSL = (tex: ResolvedTextures): string => `layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_inst0;
layout(location = 4) in vec4 a_inst1;
layout(location = 5) in vec4 a_inst2;
layout(location = 6) in vec4 a_inst3;${uvLines(tex, (n, v, at) => (at ? `\nlayout(location = ${at}) in vec${v} a_${n};` : ''))}${tex.vertexColors ? '\nlayout(location = 10) in vec4 a_color;' : ''}`;

/**
 * Vertex code for `MaterialGraph.primitive`: what `vs_main` adds to its parameters (WGSL) or the vertex shader to
 * its uniforms (GLSL), and the lines that set the outputs' world position, normal, UV and clip position.
 */
export interface PrimitiveShaderCode {
	/** WGSL: `vs_main`'s (or `vs_shadow`'s) extra parameters; GLSL: the vertex shader's extra declarations. */
	readonly decl: string;
	/** The lines setting the outputs from `worldMat`; in a shadow caster, the lines defining its light clip position `c`. */
	readonly body: string;
	/** Extra outputs: `VSOut` fields (WGSL) or `out` declarations (GLSL, which the fragment shader reads as `in`). */
	readonly varyings?: string;
	/** Lines starting the fragment shader. */
	readonly fragment?: string;
}
/**
 * Vertex code for one kind of `MaterialGraph.primitive` (`'lines'`: lines wider than a pixel), for the main pass or a
 * shadow caster (`shadow`), with or without vertex colors (`colors`).
 */
export type PrimitiveVertexCode = (wgsl: boolean, shadow: boolean, colors: boolean) => PrimitiveShaderCode;
const primitiveVertex: Partial<Record<'points' | 'sprite' | 'lines', PrimitiveVertexCode>> = {};
/** Registers vertex code for kinds of primitive (`usePrimitives()` and `useWideLines()` in `ather3d/primitives` call it). */
export function registerPrimitiveVertex(code: Partial<Record<'points' | 'sprite' | 'lines', PrimitiveVertexCode>>): void {
	Object.assign(primitiveVertex, code);
}
const primitiveCode = (graph: MaterialGraph, wgsl: boolean, tex: ResolvedTextures, shadow = false): PrimitiveShaderCode | undefined => {
	const code = graph.vertexCode ?? primitiveVertex[graph.primitive!];
	if (!code && !graph.primitive) return undefined;
	if (!code) throw new Error(`ather3d: ${graph.primitive} need ${graph.primitive === 'lines' ? 'useWideLines' : 'usePrimitives'}()`);
	return code(wgsl, shadow, tex.vertexColors);
};

/** Opt-in shader code from `useFog()`, `useClippingPlanes()` and `useToneMapping()` (./effects.ts). */
type FogShaderFn = (body: string, wgsl: boolean) => string;
/** The fragment lines that discard what `graph`'s planes clip at `worldPos` ('' for none); `localBase`: where the local planes start in GLSL's `u_uvTransforms`. */
type ClipShaderFn = (graph: MaterialGraph, wgsl: boolean, worldPos: string, localBase: number) => string;
type ToneMapShaderFn = (mode: ToneMapping, wgsl: boolean) => string;

/** @internal An opt-in effect's part in each frame and draw (`useFog()`, `useClippingPlanes()`, `useToneMapping()`). */
export interface RenderEffect {
	/** The fog shader code, clipping code or tone-mapping curves. */
	readonly fog?: FogShaderFn;
	readonly clip?: ClipShaderFn;
	readonly tone?: ToneMapShaderFn;
	/** With `clipCaps`: turns a compiled fragment shader's inside surface into the lid on the cut. */
	readonly caps?: (fragment: string, wgsl: boolean) => string;
	/** Adds to a compiled fragment shader of a graph that asks for it (rect area lights), before `caps`. */
	readonly post?: (fragment: string, wgsl: boolean, graph: MaterialGraph) => string;
	/** A table the shaders sample, once loaded: the backend's lookup texture 0 (`setLookupTexture`). */
	readonly lut?: () => TextureDescriptor | null;
	/** `useCubeMaps()`: whether a slot of the built-in materials can be a cube texture. */
	readonly cubes?: (slot: MaterialTextureSlot) => boolean;
	/** Marks `useLightCookies()`'s effect. */
	readonly cookies?: true;
	/**
	 * Fits a light's shadow cascades to the view (`useCascadedShadows()`), one for each tile (`[x, y, size]`), and hands
	 * each to `write` with its view-projection, its biases and its depth. `null` until its code has loaded. `again`: the frame's earlier view
	 * already drew them, so they stay as they were.
	 */
	readonly cascades?: null | ((light: DirectionalLightAttachment, dir: Vec3, up: Vec3, tiles: ReadonlyArray<readonly [number, number, number]>, camWorld: Mat4, proj: Mat4, cam: CameraAttachment, again: unknown, bias: number, write: (...cascade: ShadowCascade) => void) => void);
	/** The casters among `meshes` that a shadow pass's view can hold (`useShadowCulling()`), tested with `frustum`, which it sets. */
	cull?<T extends ShadowCaster>(viewProj: Mat4, meshes: readonly T[], frustum: Frustum, bounds: (mesh: T) => AABB): readonly T[];
	/** `useRectAreaLightShadows()` (`null` until its code has loaded): the shaders' `rectShadow()`, and the tiles of rect light `i` (the first one, or -1), at `p` with X, Y and forward axes `x`, `y` and `f`. */
	readonly rectShadows?: null | {
		shader(wgsl: boolean, vsm: boolean): string;
		tiles(lights: FrameLights, i: number, p: readonly number[], x: readonly number[], y: readonly number[], f: readonly number[], near: number, far: number, opts: LightShadowOptions | undefined): number;
	};
	/** Fills its values in the frame block (`FRAME_LAYOUT.effects`) for a frame of `scene`. */
	frame(fu: Float32Array, scene: { readonly fog: SceneFog | null }, settings: EffectSettings, lights: FrameLights): void;
	/**
	 * A draw of `mat` (a shadow caster, or linear HDR output): its part of the pipeline key, the graph fields it
	 * sets, and the lookup textures it samples (a bit for each index).
	 */
	draw(mat: MaterialData, caster: boolean, hdr: boolean): readonly [string, Partial<MaterialGraph>, number?] | null;
	/** Packs `mat`'s values after its UV transforms, from `end`; returns the new end. */
	pack?(mat: MaterialData, mu: Float32Array, end: number): number;
}

/**
 * @internal A shadow pass, into `viewport` of the atlas. `vp`: its own view-projection, when it draws only a part of its
 * tile; `both`: draw casters' front faces too, so the map holds their near side (rect lights' soft shadows measure it).
 */
export interface ShadowPass {
	readonly tile: number;
	readonly label: string;
	readonly viewport: readonly [number, number, number, number];
	readonly vp?: Float32Array;
	readonly both?: boolean;
}

/** @internal A mesh the renderer draws. */
export interface ShadowCaster {
	readonly attachment: MeshAttachment;
}

/** @internal */
export type ShadowCascade = readonly [k: number, viewProj: Mat4, bias: number, normalBias: number, depth: number];

/** @internal A frame's rect area lights, and its other lights: `lightCount` of `lights`, one to a light slot. */
export interface FrameLights {
	readonly rectLights: readonly SceneNode[];
	readonly lightCount: number;
	/** How many rect area lights the renderer keeps slots for, after the others (it may skip some, by `maxLights`). */
	readonly rectSlots: number;
	/** The light table (`LIGHT_TABLE_WIDTH`): light `i` from `i * 16`. */
	readonly table: Float32Array;
	/** Adds `texels` (zeroed) to the light table, from the start of a row: their first texel. `table` is then the new one. */
	readonly append: (texels: number) => number;
	/** Keeps `rows` more rows at the light table's end (WebGPU), which `fill` writes once the rest is uploaded. */
	readonly compute: (rows: number, fill: () => void) => void;
	readonly backend: GraphicsBackend;
	readonly lights: readonly { readonly node: SceneNode; readonly light: DirectionalLightAttachment | PointLightAttachment | SpotLightAttachment }[];
	/** The GPU texture `t` was uploaded to. */
	readonly texture: (t: TextureData) => GPUTextureRef | undefined;
	/** How many tiles a shadow-casting rect light takes: 3, 2 with VSM, 0 without `useRectAreaLightShadows()`. */
	readonly rectTiles: number;
	/** Takes one of the tiles planned for rect lights: its index, or -1 when none are left (`maxShadowTiles`). */
	readonly nextTile: () => number;
	/** A tile's size in texels. */
	readonly tileSize: (tile: number) => number;
	/** Writes a tile's texels of the light table, and adds the pass that draws all of it from `vp`. */
	readonly writeTile: (tile: number, label: string, bias: number, normalBias: number, invFar: number, opts: LightShadowOptions | undefined, vp: ArrayLike<number>) => void;
	/** The frame's shadow passes so far. */
	readonly tilePasses: ShadowPass[];
}

/** @internal The renderer's settings the effects read (`renderer.toneMapping`, `toneMappingExposure`, `clippingPlanes`). */
export interface EffectSettings {
	readonly toneMapping?: ToneMapping | undefined;
	readonly toneMappingExposure?: number | undefined;
	readonly clippingPlanes?: readonly ClipPlane[] | undefined;
}

/** @internal The installed effects, in the order installed. */
export const effects: RenderEffect[] = [];
const effect = <K extends 'fog' | 'clip' | 'tone'>(k: K): RenderEffect[K] | undefined => effects.find((e) => e[k])?.[k];

/**
 * @internal Render targets' output (`createRenderTarget()`): linear HDR before the extra-map code loads, or with `srgb`
 * tone-mapped linear color, which an sRGB target encodes.
 */
let hdrFallback: ((body: string, wgsl: boolean, toneMapped: boolean) => string) | undefined;
/** @internal */
export function registerHdrOutput(fn: (body: string, wgsl: boolean, toneMapped: boolean) => string): void {
	hdrFallback = fn;
}

/**
 * @internal The display encoding: the exact sRGB transfer curve (linear below 0.0031308, then a 1/2.4 power), as
 * sRGB textures and Three.js use, rather than a plain 2.2 gamma, which lifts the darkest tones.
 */
export const SRGB_OUT_WGSL = `fn srgbOut(x: vec3f) -> vec3f {
  let c = max(x, vec3f(0.0));
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}`;
/** @internal */
export const SRGB_OUT_GLSL = `vec3 srgbOut(vec3 x) {
  vec3 c = max(x, vec3(0.0));
  return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
}`;

const DEFAULT_TONEMAP_WGSL = `fn acesToneMap(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}`;
const DEFAULT_TONEMAP_GLSL = `vec3 acesToneMap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}`;

/** With `fog`: fogged. With `hdrOutput` (reflection-probe captures, HDR render targets): linear HDR output. */
const hdrBody = (body: string, graph: MaterialGraph, wgsl: boolean): string => {
	const fog = graph.fog && effect('fog');
	const out = fog ? fog(body, wgsl) : body;
	const h = graph.hdrOutput;
	return !h ? out : h === 'srgb' || !extraMaps ? hdrFallback!(out, wgsl, h === 'srgb') : extraMaps.hdr(out, graph.alphaMode === 'blend', h === 'rgba8unorm');
};

/** `albedo` from the base color, `baseColorTexture` and the alpha map's green channel. */
function albedoLines(graph: MaterialGraph, tex: ResolvedTextures, wgsl: boolean): string {
	const t = wgsl ? 'wgsl' : 'glsl';
	// A custom material samples its cube textures itself, along its own directions.
	const reads = (slot: MaterialTextureSlot): boolean => {
		const m = tex.bySlot.get(slot);
		return !!m && (!m.cube || (graph.shadingModel !== 'custom' && cubesOf(tex)));
	};
	return `  ${wgsl ? 'var' : 'vec4'} albedo = ${emitExpr(graph.baseColor, t)};
  ${reads('baseColor') ? `albedo = albedo * ${sampleSlot(tex, 'baseColor', t)};` : ''}${tex.vertexColors ? `\n  albedo = albedo * ${wgsl ? 'in.color' : 'v_color'};` : ''}
  ${reads('alpha') ? `albedo.a = albedo.a * ${sampleSlot(tex, 'alpha', t)}.g;` : ''}`;
}
const discardLine = (wgsl: boolean): string => (wgsl ? 'if (albedo.a < mat.u_alphaCutoff) { discard; }' : 'if (albedo.a < u_alphaCutoff) discard;');

export function compileToWGSL(graph: MaterialGraph, vsm?: VSMShaders): string {
	return finish(mainWGSL(graph, vsm), true, graph);
}
/** The effects' changes to a whole compiled fragment shader: rect lights, then cut caps. */
const finish = (src: string, wgsl: boolean, graph: MaterialGraph): string => {
	for (const e of effects) if (e.post) src = e.post(src, wgsl, graph);
	const caps = graph.clipCaps ? effects.find((e) => e.caps)?.caps : undefined;
	return caps ? caps(src, wgsl) : src;
};

function mainWGSL(graph: MaterialGraph, vsm?: VSMShaders): string {
	assertMaterialUniforms(graph);

	const def = getShadingModel(graph.shadingModel ?? 'pbr');
	const tex = resolveGraphTextures(graph, def);
	const hasBumpTex = tex.bySlot.has('bump');
	const hasNormalTex = tex.bySlot.has('normal');
	const hasCCNormalTex = tex.bySlot.has('clearcoatNormal');
	const hasOccTex = tex.bySlot.has('occlusion');
	const hasEmissiveTex = tex.bySlot.has('emissive');
	const alphaMask = graph.alphaMode === 'mask';
	const usesShadows = graph.receiveShadows && def.lit;
	const vsmShadows = usesShadows ? vsm : undefined;
	const uvCount = tex.uvTransformCount;

	const localPosW = extraMaps?.disp(tex, true, uvCount)?.[1] ?? 'in.pos';
	const prim = primitiveCode(graph, true, tex);

	const usesN = def.lit || !!def.normals;
	const osn = usesN && hasNormalTex && graph.objectSpaceNormals && extraMapsOn() ? extraMaps!.osn(tex, true) : undefined;
	const normalBlockW = !usesN
		? ''
		: hasBumpTex || hasNormalTex
			? [
					'var N = Ng;',
					extraMaps?.bump(tex, true),
					osn
						? osn[2]
						: hasNormalTex
						? `N = perturbNormal(N, in.worldPos, ${slotUV(tex, 'normal', 'wgsl')}, ${sampleSlot(tex, 'normal', 'wgsl')}.xyz * 2.0 - vec3f(1.0), mat.u_normalScale * fd, mat.u_normalSignY);`
						: '',
				]
					.filter(Boolean)
					.join('\n  ')
			: 'let N = Ng;';

	const rawBody = def.wgsl(graph, '');
	const body = hdrBody(usesShadows ? rawBody : rawBody.replaceAll('shadowFactor(li, in.worldPos, Ng)', '1.0'), graph, true);
	const plainHelpers = extraMaps?.helpers(tex, true, def.metallicRoughness) ?? '';
	const localTable = def.lit && !!graph.lightProbe && !!graph.localProbes;
	const reflected = graph.reflectionProbes ? extraMaps?.reflect(plainHelpers, body, true, !localTable) : undefined;
	const reflect = reflected !== undefined;
	const clipBlockW = effect('clip')?.(graph, true, 'in.worldPos', 0);
	const toneFnW = effect('tone')?.(graph.toneMapping ?? 'aces', true) ?? DEFAULT_TONEMAP_WGSL;

	return `${frameWGSL()}
struct ObjectUniforms {
  modelMatrix: mat4x4f,
  normalMatrix: mat4x4f,${graph.localProbes || reflect ? '\n  probe: vec4f,' : ''}
}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
${usesShadows && !vsmShadows ? '@group(0) @binding(1) var shadowMap: texture_depth_2d;\n@group(0) @binding(2) var shadowSampler: sampler_comparison;' : ''}
@group(2) @binding(0) var<uniform> obj: ObjectUniforms;
${materialDeclsWGSL(tex, graph.localClipCount)}
${vsInWGSL(tex)}
struct VSOut {
  @builtin(position) clipPos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,${uvLines(tex, (n, v, _, out) => `\n  @location(${out}) ${n}: vec${v}f,`)}${osn?.[0] ?? ''}${tex.vertexColors ? '\n  @location(10) color: vec4f,' : ''}${prim?.varyings ?? ''}
}

@vertex
fn vs_main(in: VSIn${prim?.decl ?? ''}) -> VSOut {
  var out: VSOut;
  let instMat = mat4x4f(in.inst0, in.inst1, in.inst2, in.inst3);
  let worldMat = obj.modelMatrix * instMat;${tex.vertexColors ? '\n  out.color = in.color;' : ''}
  ${prim?.body ?? `let worldP = worldMat * vec4f(${localPosW}, 1.0);
  out.worldPos = worldP.xyz;
  out.normal = normalize((obj.normalMatrix * (instMat * vec4f(${instanceNormal('in.normal', 'vec3f')}, 0.0))).xyz);
  out.uv = in.uv;
  out.clipPos = frame.viewProj * worldP;`}${uvLines(tex, (n) => `\n  out.${n} = in.${n};`)}${osn?.[1] ?? ''}
  return out;
}

${toneFnW}
${SRGB_OUT_WGSL}

${def.lit || body.includes('primaryLightDir(') ? LIGHT_TABLE_WGSL + LIGHT_HELPERS_WGSL : ''}
${vsmShadows?.wgsl ?? (usesShadows ? SHADOW_HELPER_WGSL : '')}
${(hasNormalTex && !osn) || hasCCNormalTex ? PERTURB_NORMAL_WGSL : ''}
${reflected?.[0] ?? plainHelpers}${def.lit && graph.lightProbe ? extraMaps?.probe(true, graph.localProbes)[0] ?? '' : ''}${reflected?.[1] ?? ''}

@fragment
fn fs_main(in: VSOut${graph.doubleSided ? ', @builtin(front_facing) ff: bool' : ''}) -> @location(0) vec4f {${clipBlockW ? `\n  ${clipBlockW}` : ''}
  let fd = ${graph.doubleSided ? 'select(-1.0, 1.0, ff)' : '1.0'};${reflect ? '\n  reflP = in.worldPos;' : ''}${prim?.fragment ?? ''}
${albedoLines(graph, tex, true)}
  ${usesN ? 'let Ng = normalize(in.normal) * fd;' : ''}
  ${normalBlockW}
  ${hasOccTex ? `let ao = mix(1.0, ${sampleSlot(tex, 'occlusion', 'wgsl')}.r, mat.u_occlusionStrength);` : def.lit ? 'let ao = 1.0;' : ''}
  ${def.lit ? `let indirect = (ambientAt(N)${extraMaps?.light(tex, true) ?? ''}${graph.lightProbe ? extraMaps?.probe(true, graph.localProbes)[1] ?? '' : ''}) * ao;` : ''}
  ${hasEmissiveTex ? `let emissive = mat.u_emissive * ${sampleSlot(tex, 'emissive', 'wgsl')}.rgb;` : def.name !== 'custom' ? 'let emissive = mat.u_emissive;' : ''}
  ${alphaMask ? discardLine(true) : ''}
${body}
}`;
}

/** Compiles the dedicated depth-only directional shadow pass shader to WGSL. */
export function compileShadowToWGSL(): string {
	return `${shadowPassHeadWGSL()}
struct VSIn {
  @location(0) pos: vec3f,
  @location(3) inst0: vec4f,
  @location(4) inst1: vec4f,
  @location(5) inst2: vec4f,
  @location(6) inst3: vec4f,
}

@vertex
fn vs_shadow(in: VSIn) -> @builtin(position) vec4f {
  let instMat = mat4x4f(in.inst0, in.inst1, in.inst2, in.inst3);
  return frame.lightViewProj * (obj.modelMatrix * (instMat * vec4f(in.pos, 1.0)));
}`;
}

/** Compiles the exact same typed `MaterialGraph` AST to GLSL 300 es for every shading model. */
export function compileToGLSL300(graph: MaterialGraph, vsm?: VSMShaders): { vertex: string; fragment: string } {
	const out = mainGLSL(graph, vsm);
	return { vertex: out.vertex, fragment: finish(out.fragment, false, graph) };
}

function mainGLSL(graph: MaterialGraph, vsm?: VSMShaders): { vertex: string; fragment: string } {
	assertMaterialUniforms(graph);

	const def = getShadingModel(graph.shadingModel ?? 'pbr');
	const tex = resolveGraphTextures(graph, def);
	const hasBumpTex = tex.bySlot.has('bump');
	const hasNormalTex = tex.bySlot.has('normal');
	const hasCCNormalTex = tex.bySlot.has('clearcoatNormal');
	const hasOccTex = tex.bySlot.has('occlusion');
	const hasEmissiveTex = tex.bySlot.has('emissive');
	const alphaMask = graph.alphaMode === 'mask';
	const usesShadows = graph.receiveShadows && def.lit;
	const vsmShadows = usesShadows ? vsm : undefined;
	const uvCount = tex.uvTransformCount;

	const [dispDecl, localPosG] = extraMaps?.disp(tex, false, uvCount) ?? ['', 'a_pos'];
	const prim = primitiveCode(graph, false, tex);
	const usesN = def.lit || !!def.normals;
	const osn = usesN && hasNormalTex && graph.objectSpaceNormals && extraMapsOn() ? extraMaps!.osn(tex, false) : undefined;

	const vertex = `#version 300 es
precision highp float;
${vsInGLSL(tex)}
uniform mat4 u_viewProj;
uniform mat4 u_modelMatrix;
uniform mat4 u_normalMatrix;${dispDecl}${prim?.decl ?? ''}
out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;${uvLines(tex, (n, v) => `\nout vec${v} v_${n};`)}${osn?.[0] ?? ''}${tex.vertexColors ? '\nout vec4 v_color;' : ''}${prim?.varyings ?? ''}
void main() {
  mat4 instMat = mat4(a_inst0, a_inst1, a_inst2, a_inst3);${tex.vertexColors ? '\n  v_color = a_color;' : ''}
  ${prim ? `mat4 worldMat = u_modelMatrix * instMat;\n  ${prim.body}` : `vec4 worldP = u_modelMatrix * (instMat * vec4(${localPosG}, 1.0));
  v_worldPos = worldP.xyz;
  v_normal = normalize((u_normalMatrix * (instMat * vec4(${instanceNormal('a_normal', 'vec3')}, 0.0))).xyz);
  v_uv = a_uv;
  gl_Position = u_viewProj * worldP;`}${uvLines(tex, (n) => `\n  v_${n} = a_${n};`)}${osn?.[1] ?? ''}
}`;

	const normalBlockG = !usesN
		? ''
		: hasBumpTex || hasNormalTex
			? [
					'vec3 N = Ng;',
					extraMaps?.bump(tex, false),
					osn
						? osn[2]
						: hasNormalTex
						? `N = perturbNormal(N, v_worldPos, ${slotUV(tex, 'normal', 'glsl')}, ${sampleSlot(tex, 'normal', 'glsl')}.xyz * 2.0 - vec3(1.0), u_normalScale * fd, u_normalSignY);`
						: '',
				]
					.filter(Boolean)
					.join('\n  ')
			: 'vec3 N = Ng;';

	const rawBody = def.glsl(graph, '');
	const body = hdrBody(usesShadows ? rawBody : rawBody.replaceAll('shadowFactor(li, v_worldPos, Ng)', '1.0'), graph, false);
	const plainHelpers = extraMaps?.helpers(tex, false, def.metallicRoughness) ?? '';
	const localTable = def.lit && !!graph.lightProbe && !!graph.localProbes;
	const reflected = graph.reflectionProbes ? extraMaps?.reflect(plainHelpers, body, false, !localTable) : undefined;
	const clipBlockG = effect('clip')?.(graph, false, 'v_worldPos', tex.uvTransformCount * 2);
	const toneFnG = effect('tone')?.(graph.toneMapping ?? 'aces', false) ?? DEFAULT_TONEMAP_GLSL;

	const fragment = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;${uvLines(tex, (n, v) => `\nin vec${v} v_${n};`)}${osn?.[0].replaceAll('out ', 'in ') ?? ''}${tex.vertexColors ? '\nin vec4 v_color;' : ''}${prim?.varyings?.replaceAll('out ', 'in ') ?? ''}
${frameGLSL()}
uniform mat4 u_modelMatrix;
${materialDeclsGLSL(tex, graph.localClipCount)}
${usesShadows && !vsmShadows ? 'uniform sampler2DShadow u_shadowMap;' : ''}
out vec4 fragColor;
${toneFnG}
${SRGB_OUT_GLSL}
${def.lit || body.includes('primaryLightDir(') ? LIGHT_TABLE_GLSL + LIGHT_HELPERS_GLSL : ''}
${vsmShadows?.glsl ?? (usesShadows ? SHADOW_HELPER_GLSL : '')}
${uvCount > 0 ? UV_XFORM_GLSL : ''}
${(hasNormalTex && !osn) || hasCCNormalTex ? PERTURB_NORMAL_GLSL : ''}
${reflected?.[0] ?? plainHelpers}${def.lit && graph.lightProbe ? extraMaps?.probe(false, graph.localProbes)[0] ?? '' : ''}${reflected?.[1] ?? ''}
void main() {${clipBlockG ? `\n  ${clipBlockG}` : ''}
  float fd = ${graph.doubleSided ? 'gl_FrontFacing ? 1.0 : -1.0' : '1.0'};${prim?.fragment ?? ''}
${albedoLines(graph, tex, false)}
  ${usesN ? 'vec3 Ng = normalize(v_normal) * fd;' : ''}
  ${normalBlockG}
  ${hasOccTex ? `float ao = mix(1.0, ${sampleSlot(tex, 'occlusion', 'glsl')}.r, u_occlusionStrength);` : def.lit ? 'float ao = 1.0;' : ''}
  ${def.lit ? `vec3 indirect = (ambientAt(N)${extraMaps?.light(tex, false) ?? ''}${graph.lightProbe ? extraMaps?.probe(false, graph.localProbes)[1] ?? '' : ''}) * ao;` : ''}
  ${hasEmissiveTex ? `vec3 emissive = u_emissive * ${sampleSlot(tex, 'emissive', 'glsl')}.rgb;` : def.name !== 'custom' ? 'vec3 emissive = u_emissive;' : ''}
  ${alphaMask ? discardLine(false) : ''}
${body}
}`;

	return { vertex, fragment };
}

/**
 * Shadow-pass shader for one material's shadow casters, for materials whose silhouette differs from their
 * mesh: `alphaMode: 'mask'` (base color, `baseColorTexture` alpha and `alphaTexture` green are tested against
 * `alphaCutoff`, as in the main pass) and displacement maps (applied in the vertex stage, as in the main pass).
 * `moments` writes VSM depth moments, as the VSM moment pass does. The graph lists only the textures the
 * shadow pass needs. Pipelines take `shadowPass: true, shadowMaterial: true`. Lines and points always have their
 * own caster (`graph.primitive` for points and wide lines); one that reads no material value still uses `mat`, so
 * WebGPU's automatic layout keeps the material group the backend binds.
 */
export function compileShadowCasterToWGSL(graph: MaterialGraph, moments: boolean): string {
	const tex = resolveGraphTextures(graph, getShadingModel(graph.shadingModel ?? 'pbr'));
	const mask = graph.alphaMode === 'mask';
	const prim = primitiveCode(graph, true, tex, true);
	// Casters clip with their material's own planes only (see useClippingPlanes()).
	const clipBlockW = effect('clip')?.(graph, true, 'in.worldPos', 0);
	const hasClip = !!clipBlockW;
	return `${shadowPassHeadWGSL()}${materialDeclsWGSL(tex, graph.localClipCount)}
${vsInWGSL(tex)}
struct VSOut {
  @builtin(position) clipPos: vec4f,
  @location(0) d: f32,
  @location(2) uv: vec2f,${uvLines(tex, (n, v, _, out) => `\n  @location(${out}) ${n}: vec${v}f,`)}${hasClip ? '\n  @location(1) worldPos: vec3f,' : ''}${prim?.varyings ?? ''}
}
@vertex
fn vs_shadow(in: VSIn${prim?.decl ?? ''}) -> VSOut {
  var out: VSOut;
  let instMat = mat4x4f(in.inst0, in.inst1, in.inst2, in.inst3);
  out.uv = in.uv;${uvLines(tex, (n) => `\n  out.${n} = in.${n};`)}
  ${prim ? `let worldMat = obj.modelMatrix * instMat;\n  ${prim.body}` : `let worldP = obj.modelMatrix * (instMat * vec4f(${extraMaps?.disp(tex, true, tex.uvTransformCount)?.[1] ?? 'in.pos'}, 1.0));\n  let c = frame.lightViewProj * worldP;`}
  ${hasClip ? `out.worldPos = ${prim ? '(worldMat * vec4f(in.pos, 1.0)).xyz' : 'worldP.xyz'};` : ''}
  out.clipPos = c;
  let k = frame.shadowParams.w;
  out.d = select(c.z, c.w * k, k > 0.0);
  return out;
}
@fragment
fn fs_shadow(in: VSOut)${moments ? ' -> @location(0) vec4u' : ''} {${clipBlockW ? `\n${clipBlockW}` : ''}${prim?.fragment ?? ''}${mask || prim || graph.localClipCount ? '' : '\n  _ = mat.u_baseColor;'}
${mask ? `${albedoLines(graph, tex, true)}\n  ${discardLine(true)}\n` : ''}${moments ? '  return vec4u(bitcast<u32>(in.d), 0u, 0u, 1u);\n' : ''}}`;
}

/** `compileShadowCasterToWGSL` for GLSL 300 es. */
export function compileShadowCasterToGLSL300(graph: MaterialGraph, moments: boolean): { vertex: string; fragment: string } {
	const tex = resolveGraphTextures(graph, getShadingModel(graph.shadingModel ?? 'pbr'));
	const [dispDecl, localPos] = extraMaps?.disp(tex, false, tex.uvTransformCount) ?? ['', 'a_pos'];
	const mask = graph.alphaMode === 'mask';
	const prim = primitiveCode(graph, false, tex, true);
	const clipBlockG = effect('clip')?.(graph, false, 'v_worldPos', tex.uvTransformCount * 2);
	const hasClip = !!clipBlockG;
	return {
		vertex: `#version 300 es
precision highp float;
${vsInGLSL(tex)}
uniform mat4 u_lightViewProj;
uniform mat4 u_modelMatrix;
uniform vec4 u_shadowParams;${dispDecl}${prim?.decl ?? ''}
out float v_d;
out vec2 v_uv;${uvLines(tex, (n, v) => `\nout vec${v} v_${n};`)}${hasClip ? '\nout vec3 v_worldPos;' : ''}${prim?.varyings ?? ''}
void main() {
  mat4 instMat = mat4(a_inst0, a_inst1, a_inst2, a_inst3);
  v_uv = a_uv;${uvLines(tex, (n) => `\n  v_${n} = a_${n};`)}
  ${prim ? `mat4 worldMat = u_modelMatrix * instMat;\n  ${prim.body}` : `vec4 worldP = u_modelMatrix * (instMat * vec4(${localPos}, 1.0));\n  vec4 c = u_lightViewProj * worldP;`}
  ${hasClip ? `v_worldPos = ${prim ? '(worldMat * vec4(a_pos, 1.0)).xyz' : 'worldP.xyz'};` : ''}
  gl_Position = c;
  v_d = u_shadowParams.w > 0.0 ? c.w * u_shadowParams.w : c.z;
}`,
		fragment: `#version 300 es
precision highp float;
in float v_d;
in vec2 v_uv;${uvLines(tex, (n, v) => `\nin vec${v} v_${n};`)}${hasClip ? '\nin vec3 v_worldPos;' : ''}${prim?.varyings?.replaceAll('out ', 'in ') ?? ''}
${materialDeclsGLSL(tex, graph.localClipCount)}
${tex.uvTransformCount > 0 ? UV_XFORM_GLSL : ''}
${moments ? 'out highp uvec4 fragColor;\n' : ''}void main() {${clipBlockG ? `\n${clipBlockG}` : ''}${prim?.fragment ?? ''}
${mask ? `${albedoLines(graph, tex, false)}\n  ${discardLine(false)}\n` : ''}${moments ? '  fragColor = uvec4(floatBitsToUint(v_d), 0u, 0u, 1u);\n' : ''}}`,
	};
}

/**
 * Shaders for `scene.background` textures (the renderer's `useBackgroundTextures` registers them): a fullscreen
 * triangle, drawn first with no depth test. `'sky'` (2D equirectangular) and `'cube'` look the texture up along the
 * view ray, from the object uniforms' model matrix (the inverse view-projection), turned by `u_envMapRotation` and
 * blurred by `u_roughness` like an environment map; `'screen'` stretches the base-color slot over the view. The
 * color is scaled by `u_envMapIntensity`, then tone mapped when `u_metallic` is 1 (HDR and linear textures). `u_ior`
 * says for what: 0 the canvas, 1 an sRGB texture, 2 a linear one, 3 the scene behind glass (alpha 0: not tone mapped).
 * `'sky'` and `'cube'` use the environment-map code, so they throw until `useExtraMaps()` has loaded it.
 */
export function createBackgroundShaders(mode: 'sky' | 'cube' | 'screen'): ShaderSources {
	const screen = mode === 'screen';
	const env = extraMaps;
	if (!screen && !env) throw new Error(`ather3d: ${mode} background shaders use the environment-map code; await useExtraMaps() first.`);
	const meta: MaterialTextureSlotMeta = screen ? { index: 0, slot: 'baseColor' } : { index: 23, slot: 'envMap' };
	const tex: ResolvedTextures = {
		bySlot: new Map([[meta.slot, { slot: meta.slot, source: meta, uvSet: 0, uvTransform: screen ? 0 : undefined, cube: mode === 'cube' }]]),
		declared: [meta],
		uvSets: 0,
		uvTransformCount: screen ? 1 : 0,
		vertexColors: false,
	};
	// Blur: the sky averaged over a cone (tangent radius u_roughness) of 32 golden-angle taps, at a matching mip level.
	const blur = (w: boolean): string => {
		const [v3, f, m, vec] = w ? ['let', 'let', 'mat.', 'vec3f'] : ['vec3', 'float', '', 'vec3'];
		return `${w ? 'fn bgSky(dir: vec3f) -> vec3f' : 'vec3 bgSky(vec3 dir)'} {
  ${f} b = ${m}u_roughness;
  if (b <= 0.0) { return sampleEnv(dir, 0.0); }
  ${v3} n = normalize(dir);
  ${f} p = step(0.9, abs(n.y));
  ${v3} t = normalize(cross(${vec}(p, 1.0 - p, 0.0), n));
  ${v3} s = cross(n, t);
  ${w ? 'var c = vec3f(0.0);' : 'vec3 c = vec3(0.0);'}
  for (${w ? 'var i = 0; i < 32; i++' : 'int i = 0; i < 32; i++'}) {
    ${f} k = ${w ? 'f32' : 'float'}(i);
    ${f} a = k * 2.39996;
    c += sampleEnv(n + (t * cos(a) + s * sin(a)) * (sqrt((k + 0.5) / 32.0) * b), b);
  }
  return c / 32.0;
}`;
	};
	// The view ray runs from the nearer to the farther of two points on it (so either depth convention works).
	const ray = (w: boolean): string => {
		const [v4, v3, m, p, n, cam] = w ? ['let', 'let', 'obj.modelMatrix', 'vec4f', 'in.ndc', 'frame.cameraPos'] : ['vec4', 'vec3', 'u_modelMatrix', 'vec4', 'v_ndc', 'u_cameraPos'];
		return `${v4} ra = ${m} * ${p}(${n}, 0.25, 1.0);
  ${v4} rb = ${m} * ${p}(${n}, 0.75, 1.0);
  ${v3} pa = ra.xyz / ra.w;
  ${v3} pb = rb.xyz / rb.w;
  ${v3} d = (pb - pa) * sign(dot(pb - pa, pa + pb - 2.0 * ${cam}));`;
	};
	const color = (w: boolean): string =>
		screen
			? // d * 0.0 keeps the frame and object uniforms in WebGPU's automatic layout.
				`${w ? 'let' : 'vec3'} c = ${sampleSlotAt(tex, 'baseColor', `uvXform(${w ? 'vec2f(in.ndc.x, -in.ndc.y)' : 'vec2(v_ndc.x, -v_ndc.y)'} * 0.5 + 0.5, 0${w ? 'u' : ''})`, w ? 'wgsl' : 'glsl')}.rgb * ${w ? 'mat.' : ''}u_envMapIntensity + d * 0.0;`
			: `${w ? 'let' : 'vec3'} c = bgSky(d) * ${w ? 'mat.' : ''}u_envMapIntensity;`;
	return {
		wgsl: `${frameWGSL()}
struct ObjectUniforms {
  modelMatrix: mat4x4f,
  normalMatrix: mat4x4f,
}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(2) @binding(0) var<uniform> obj: ObjectUniforms;
${materialDeclsWGSL(tex)}
${vsInWGSL(tex)}
struct VSOut {
  @builtin(position) clipPos: vec4f,
  @location(0) ndc: vec2f,
}
@vertex
fn vs_main(in: VSIn) -> VSOut {
  var out: VSOut;
  out.clipPos = vec4f(in.pos.xy, 0.0, 1.0);
  out.ndc = in.pos.xy;
  return out;
}
fn acesToneMap(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}
${SRGB_OUT_WGSL}
${screen ? '' : `${env!.envWGSL('envMap', false, mode === 'cube')}\n${blur(true)}`}
@fragment
fn fs_main(in: VSOut) -> @location(0) vec4f {
  ${ray(true)}
  ${color(true)}
  let t = select(c, acesToneMap(c), mat.u_metallic > 0.5);
  return vec4f(select(select(srgbOut(t), t, mat.u_ior > 0.5), c, mat.u_ior > 1.5), select(1.0, mat.u_metallic, mat.u_ior > 2.5));
}`,
		glslVertex: `#version 300 es
precision highp float;
${vsInGLSL(tex)}
out vec2 v_ndc;
void main() {
  v_ndc = a_pos.xy;
  gl_Position = vec4(a_pos.xy, 0.0, 1.0);
}`,
		glslFragment: `#version 300 es
precision highp float;
in vec2 v_ndc;
${frameGLSL()}
uniform mat4 u_modelMatrix;
${materialDeclsGLSL(tex)}
out vec4 fragColor;
vec3 acesToneMap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
${SRGB_OUT_GLSL}
${screen ? UV_XFORM_GLSL : `${env!.envGLSL('envMap', false, mode === 'cube')}\n${blur(false)}`}
void main() {
  ${ray(false)}
  ${color(false)}
  vec3 t = u_metallic > 0.5 ? acesToneMap(c) : c;
  fragColor = vec4(u_ior > 1.5 ? c : u_ior > 0.5 ? t : srgbOut(t), u_ior > 2.5 ? u_metallic : 1.0);
}`,
	};
}

/** Compiles the dedicated depth-only directional shadow pass shader to GLSL 300 es. */
export function compileShadowToGLSL300(): { vertex: string; fragment: string } {
	return {
		vertex: `${SHADOW_VS_GLSL}void main() {
  mat4 instMat = mat4(a_inst0, a_inst1, a_inst2, a_inst3);
  gl_Position = u_lightViewProj * (u_modelMatrix * (instMat * vec4(a_pos, 1.0)));
}`,
		fragment: `#version 300 es
precision highp float;
void main() {}`,
	};
}
