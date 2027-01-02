import {
	composeTRS,
	createMat4,
	multiplyMat4,
	type AABB,
	type Mat4,
	type Quat,
	type Vec3,
} from '../math/index.ts';
import {
	customShading,
	lambertShading,
	matcapShading,
	phongShading,
	physicalShading,
	skinShading,
	toonShading,
	unlitShading,
	useShadingModel,
	type CustomShaderSpec,
	type MaterialTextureSlot,
	type ShadingModel,
} from '../shading/index.ts';
import type { BlendState, CompressedTextureFormat } from '../hal/index.ts';
import type { StencilOptions } from '../renderer/stencil.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

const ASYNC_DISPOSE_SYMBOL: typeof Symbol.asyncDispose =
	typeof Symbol.asyncDispose === 'symbol'
		? Symbol.asyncDispose
		: (Symbol.for('Symbol.asyncDispose') as typeof Symbol.asyncDispose);

export interface ResourceBudgetEvent {
	readonly allocatedBytes: number;
	readonly budgetBytes: number;
	readonly label: string;
}

export interface ResourceRegistryOptions {
	readonly budgetBytes?: number;
	readonly onBudgetExceeded?: (event: ResourceBudgetEvent) => void;
	readonly onLeakWarning?: (label: string, byteLength: number) => void;
}

/**
 * Deterministic, reference-counted GPU/CPU resource handle implementing TC39
 * Explicit Resource Management (`using` / `Symbol.dispose`).
 */
export interface ResourceHandle<T> extends Disposable, AsyncDisposable {
	readonly id: number;
	readonly label: string;
	readonly byteLength: number;
	readonly refCount: number;
	readonly isDisposed: boolean;
	readonly value: T;
	retain(): ResourceHandle<T>;
	release(): void;
}

interface HandleRecord {
	readonly label: string;
	readonly byteLength: number;
	disposed: boolean;
}

export class ResourceRegistry {
	private _nextId = 1;
	private _allocatedBytes = 0;
	private readonly _budgetBytes: number;
	private readonly _liveHandles = new Set<number>();
	private readonly _onBudgetExceeded: ((event: ResourceBudgetEvent) => void) | undefined;
	private readonly _onLeakWarning: ((label: string, byteLength: number) => void) | undefined;
	private readonly _finalizer: FinalizationRegistry<HandleRecord> | null;

	constructor(options: ResourceRegistryOptions = {}) {
		this._budgetBytes = options.budgetBytes ?? Number.POSITIVE_INFINITY;
		this._onBudgetExceeded = options.onBudgetExceeded;
		this._onLeakWarning = options.onLeakWarning;
		this._finalizer =
			typeof FinalizationRegistry === 'function' && options.onLeakWarning
				? new FinalizationRegistry<HandleRecord>((record) => {
						if (!record.disposed && this._onLeakWarning) {
							this._onLeakWarning(record.label, record.byteLength);
						}
					})
				: null;
	}

	get allocatedBytes(): number {
		return this._allocatedBytes;
	}

	get liveCount(): number {
		return this._liveHandles.size;
	}

	create<T>(label: string, value: T, byteLength: number, destroy: (val: T) => void): ResourceHandle<T> {
		const id = this._nextId++;
		const record: HandleRecord = { label, byteLength, disposed: false };
		let refCount = 1;
		let disposed = false;

		this._allocatedBytes += byteLength;
		this._liveHandles.add(id);
		if (this._allocatedBytes > this._budgetBytes && this._onBudgetExceeded) {
			this._onBudgetExceeded({
				allocatedBytes: this._allocatedBytes,
				budgetBytes: this._budgetBytes,
				label,
			});
		}

		const release = (): void => {
			if (disposed) return;
			refCount -= 1;
			if (refCount <= 0) {
				disposed = true;
				record.disposed = true;
				this._allocatedBytes = Math.max(0, this._allocatedBytes - byteLength);
				this._liveHandles.delete(id);
				this._finalizer?.unregister(record);
				destroy(value);
			}
		};

		const handle: ResourceHandle<T> = {
			id,
			label,
			byteLength,
			get refCount(): number {
				return refCount;
			},
			get isDisposed(): boolean {
				return disposed;
			},
			get value(): T {
				if (disposed) {
					throw new Error(`ather3d: attempted to access disposed ResourceHandle "${label}" (id=${id})`);
				}
				return value;
			},
			retain(): ResourceHandle<T> {
				if (disposed) {
					throw new Error(`ather3d: attempted to retain disposed ResourceHandle "${label}" (id=${id})`);
				}
				refCount += 1;
				return handle;
			},
			release,
			[DISPOSE_SYMBOL](): void {
				release();
			},
			async [ASYNC_DISPOSE_SYMBOL](): Promise<void> {
				release();
			},
		};

		this._finalizer?.register(handle, record, record);
		return handle;
	}
}

export type TextureFilter = 'nearest' | 'linear';
export type TextureWrap = 'repeat' | 'clamp-to-edge' | 'mirrored-repeat';

export interface TextureData {
	readonly width: number;
	readonly height: number;
	/** A compressed format must be one `renderer.backend.compressedTextureFormats` lists, with sizes a multiple of 4. */
	readonly format: 'rgba8unorm' | 'rgba8unorm-srgb' | 'rgba16float' | CompressedTextureFormat;
	readonly data: Uint8Array | Uint16Array | Float32Array;
	/** Mip levels after `data` (level 0), each half the size of the one before, in `data`'s format. Compressed and cube textures can't generate their own. */
	readonly mipmaps?: readonly (Uint8Array | Uint16Array | Float32Array)[];
	/**
	 * Six square faces in `data` (and each mip level), one after another: +X, −X, +Y, −Y, +Z, −Z. Row 0 of
	 * each face is its top, in the usual cube-map orientation. `envMapTexture`, `scene.environment` and `scene.background` take
	 * cube textures (`prefilterEnvironment()` makes one with blurred reflections and diffuse light), and so do a custom
	 * material's `baseColorTexture` and `alphaTexture`, which its shader samples by direction (`sampleTexture()`). With `useCubeMaps()` (ather3d/shading), so do most maps of
	 * the built-in materials. `'3d'`: what `createVolumeTexture()` makes.
	 */
	readonly cube?: boolean | '3d';
	readonly magFilter?: TextureFilter;
	readonly minFilter?: TextureFilter;
	readonly wrapS?: TextureWrap;
	readonly wrapT?: TextureWrap;
	readonly generateMipmaps?: boolean;
	/**
	 * Anisotropic filtering samples (Three.js `texture.anisotropy`, default `1`: off): sharper textures seen at a
	 * glancing angle. Clamped to `renderer.backend.maxAnisotropy`; needs linear filtering and mipmaps.
	 */
	readonly anisotropy?: number;
}

/** Vertex delta for a single morph target (blend shape). */
export interface MorphTarget {
	/** The target's name (glTF `mesh.extras.targetNames`, Three.js `morphTargetDictionary`), by which clips find it. */
	readonly name?: string;
	readonly positions?: Float32Array;
	readonly normals?: Float32Array;
	/** Vertex color deltas, 4 `float32` (RGBA) per vertex, as `GeometryData.colors` (glTF `COLOR_0` targets, Three.js `morphAttributes.color`). */
	readonly colors?: Float32Array;
}

export interface GeometryData {
	readonly positions: Float32Array;
	readonly normals: Float32Array;
	readonly uvs?: Float32Array;
	/** Optional second UV set (`TEXCOORD_1`, 2 `float32` per vertex). */
	readonly uvs1?: Float32Array;
	/** Optional third UV set (`TEXCOORD_2`, 2 `float32` per vertex). */
	readonly uvs2?: Float32Array;
	/** Optional fourth UV set (`TEXCOORD_3`, 2 `float32` per vertex). */
	readonly uvs3?: Float32Array;
	/**
	 * Optional UV sets 4 to 11, for materials that read more than four: 16 `float32` per vertex, `TEXCOORD_4`'s `u` and
	 * `v`, then `TEXCOORD_5`'s, and so on to `TEXCOORD_11` (zeros for those there aren't). Wide lines ignore them.
	 */
	readonly moreUVs?: Float32Array;
	/**
	 * Every UV set but the first, for materials that read a set past 11 (they take all their other sets from here): 32
	 * `float32` per vertex, `TEXCOORD_1`'s `u` and `v` to `TEXCOORD_16`'s. Every texture map a glTF material can have then
	 * has a set of its own.
	 */
	readonly allUVs?: Float32Array;
	/**
	 * Optional vertex colors (`COLOR_0`), 4 `float32` per vertex: linear RGBA. Materials with `vertexColors: true`
	 * multiply their base color by them (alpha too); others ignore them.
	 */
	readonly colors?: Float32Array;
	/**
	 * Lines: each vertex's distance along the line, which dashes are laid out by (Three.js's `lineDistance`, from
	 * `computeLineDistances()`). Without it, dashed lines measure their segments in order, from 0.
	 */
	readonly lineDistances?: Float32Array;
	readonly indices: Uint16Array | Uint32Array;
	/**
	 * What `indices` list (default `'triangles'`, 3 a triangle). `'lines'`: 2 an index a segment, drawn
	 * `MaterialData.lineWidth` pixels wide (default 1). `'points'`: every vertex is a point, a quad facing the camera
	 * that is `MaterialData.pointSize` pixels wide; `indices` must then be `0, 1, …, n − 1`. `'sprite'`: the geometry
	 * is a quad in its XY plane that faces the camera, sized by the mesh's X and Y scale (`spriteGeometry()`).
	 * Points, sprites and lines wider than 1 pixel need `usePrimitives()` (`ather3d/primitives`). Lines and points
	 * cast shadows of the size they are drawn; sprites cast none, as in Three.js.
	 */
	readonly topology?: 'triangles' | 'lines' | 'points' | 'sprite';
	readonly bounds: AABB;
	/**
	 * Per-vertex joint indices for skinned meshes: 4 `uint16` per vertex (`JOINTS_0`), or 8, 12 or any multiple of 4
	 * (`JOINTS_0`, then `JOINTS_1`, ...) for rigs with more bones a vertex. The length sets which.
	 */
	readonly joints?: Uint16Array;
	/** Per-vertex joint weights, laid out like `joints` (`WEIGHTS_0`, then `WEIGHTS_1`, ...). */
	readonly weights?: Float32Array;
	/** Morph target (blend shape) position, normal and color deltas. */
	readonly morphTargets?: readonly MorphTarget[];
}

/** 2D affine UV transform (`KHR_texture_transform`: scale, then counter-clockwise rotation, then offset) and optional UV set. */
export interface TextureTransform {
	readonly offset?: readonly [number, number];
	/** Counter-clockwise UV rotation in radians around `(0, 0)` (default `0`). */
	readonly rotation?: number;
	readonly scale?: readonly [number, number];
	/**
	 * A general UV transform instead of `offset`, `rotation` and `scale` (which are then ignored):
	 * `[a, b, c, d, tx, ty]` maps `(u, v)` to `(a·u + c·v + tx, b·u + d·v + ty)`. The Three.js importer uses it,
	 * because a Three.js transform (repeat after rotation, around `center`) has no glTF-style equivalent.
	 */
	readonly matrix?: readonly [number, number, number, number, number, number];
	/** UV attribute set: `0` for `uvs` (`TEXCOORD_0`, the default), `1`, `2` or `3` for `uvs1`, `uvs2` or `uvs3`, `4` to `11` for those in `moreUVs`; a material that reads one of `12` to `16` takes sets 1 to 16 from `allUVs`. A mesh without that set reads `(0, 0)`. */
	readonly texCoord?: UVSet;
}

/** A UV set's number (`TEXCOORD_n`). */
export type UVSet = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16;

/**
 * World-space clipping plane `[nx, ny, nz, constant]`: keeps fragments where `dot(N, worldPos) + constant >= 0`
 * and discards fragments where `< 0` (matches Three.js `Plane`). Needs `useClippingPlanes()`.
 */
export type ClipPlane = readonly [number, number, number, number];

/** Distance fog applied to scene materials (Three.js `Fog` / `FogExp2`). Needs `useFog()`. */
export type SceneFog =
	| { readonly kind: 'linear'; readonly color: readonly [number, number, number]; readonly near: number; readonly far: number }
	| { readonly kind: 'exp2'; readonly color: readonly [number, number, number]; readonly density: number };

/** Tone-mapping operator applied to linear HDR radiance before gamma encoding. Needs `useToneMapping()` for modes other than `'aces'`. */
/**
 * Tone-mapping curve. `'aces'` (the default) is Narkowicz's ACES fit; `'aces-filmic'` is Three.js's
 * `ACESFilmicToneMapping`. `'linear'`, `'reinhard'`, `'cineon'`, `'agx'` and `'neutral'` match Three.js's curves.
 */
export type ToneMapping = 'none' | 'linear' | 'reinhard' | 'cineon' | 'aces' | 'aces-filmic' | 'agx' | 'neutral';

export interface MaterialData {
	readonly baseColor: [number, number, number, number];
	readonly metallic: number;
	readonly roughness: number;
	readonly castsShadow: boolean;
	/** Shading model. Defaults to `'pbr'`. All built-in models + AST custom shaders compile to both WGSL and GLSL 300 es. */
	readonly shading?: ShadingModel;
	readonly baseColorTexture?: ResourceHandle<TextureData>;
	readonly metallicRoughnessTexture?: ResourceHandle<TextureData>;
	readonly normalTexture?: ResourceHandle<TextureData>;
	/** Multiplier for normal map X/Y perturbation (glTF `normalTexture.scale`, default `1`). */
	readonly normalScale?: number;
	/** Normal map green-channel convention: `1` (default) when +Y points up in the image (OpenGL and glTF maps), `-1` for DirectX-style maps where +Y points down. */
	readonly normalSignY?: 1 | -1;
	/**
	 * `'object'` reads `normalTexture` as object-space normals (Three.js `ObjectSpaceNormalMap`): the map's RGB is the
	 * normal in the mesh's own space, turned into world space by the mesh (and instance) transform. `normalScale`
	 * and `normalSignY` don't apply. Default `'tangent'`.
	 */
	readonly normalMapType?: 'tangent' | 'object';
	/** Linear ambient-occlusion map (R channel; glTF `occlusionTexture`). Modulates ambient/hemisphere light. */
	readonly occlusionTexture?: ResourceHandle<TextureData>;
	/** Ambient-occlusion strength (`0..1`, glTF `occlusionTexture.strength`, default `1`). */
	readonly occlusionStrength?: number;
	/** sRGB emissive map multiplied by `emissiveFactor` (glTF `emissiveTexture`). */
	readonly emissiveTexture?: ResourceHandle<TextureData>;
	/** Linear color the material glows with (default white with an `emissiveTexture`, else black). */
	readonly emissiveFactor?: [number, number, number];
	/** Linear grayscale opacity map (G channel, Three.js `alphaMap`); multiplies `baseColor[3]` before `alphaCutoff` / blending. */
	readonly alphaTexture?: ResourceHandle<TextureData>;
	/** Baked indirect diffuse irradiance map (RGB, sRGB or HDR float; Three.js `lightMap`). */
	readonly lightMapTexture?: ResourceHandle<TextureData>;
	/** Multiplier for `lightMapTexture` irradiance (default `1`). */
	readonly lightMapIntensity?: number;
	/** Linear heightfield bump map (R channel, Three.js `bumpMap`); perturbs the shading normal via screen-space surface gradients. */
	readonly bumpTexture?: ResourceHandle<TextureData>;
	/** Height multiplier for `bumpTexture` normal perturbation (default `1`). */
	readonly bumpScale?: number;
	/** Linear vertex displacement heightmap (R channel, Three.js `displacementMap`); offsets vertices along their normal in the vertex shader. */
	readonly displacementTexture?: ResourceHandle<TextureData>;
	/** Multiplier applied to `displacementTexture` samples in mesh-local units (default `1`). */
	readonly displacementScale?: number;
	/** Constant offset added after `displacementTexture * displacementScale` in mesh-local units (default `0`). */
	readonly displacementBias?: number;
	/** Standalone linear roughness map (G channel, Three.js `roughnessMap`), multiplied with `roughness` (and `metallicRoughnessTexture` if both are set). */
	readonly roughnessTexture?: ResourceHandle<TextureData>;
	/** Standalone linear metalness map (B channel, Three.js `metalnessMap`), multiplied with `metallic` (and `metallicRoughnessTexture` if both are set). */
	readonly metalnessTexture?: ResourceHandle<TextureData>;
	/** Environment reflection & IBL map (overrides `scene.environment`): a 2:1 equirectangular image (sRGB or `rgba16float` HDR) or a cube texture, ideally from `prefilterEnvironment()`. */
	readonly envMapTexture?: ResourceHandle<TextureData>;
	/** Multiplier for environment reflections & IBL from `envMapTexture` or `scene.environment` (default `1`; `0` disables `scene.environment` on this material). */
	readonly envMapIntensity?: number;
	/** Horizontal azimuth rotation in radians for `envMapTexture` (default `0`). */
	readonly envMapRotation?: number;
	/**
	 * Unlit, Lambert and Phong (Three.js `combine`): blend the environment map into the shaded color instead of
	 * lighting with it. `'multiply'` tints it (`mix(c, c × env, k)`), `'mix'` fades to it (`mix(c, env, k)`) and `'add'`
	 * adds it (`c + env × k`), where `k` is `envMapReflectivity` times the specular map's red channel. The map is
	 * sampled sharp, and `envMapIntensity` doesn't apply. Without it (the default), these models light with the map.
	 */
	readonly envMapCombine?: 'multiply' | 'mix' | 'add';
	/** Weight of `envMapCombine` (Three.js `reflectivity`, `0..1`, default `1`). */
	readonly envMapReflectivity?: number;
	/**
	 * `'refraction'` looks the environment up along the view ray refracted through the surface (Three.js
	 * `CubeRefractionMapping` / `EquirectangularRefractionMapping`), with `envMapRefractionRatio`. Unlit, Lambert and
	 * Phong only; it implies `envMapCombine: 'multiply'` when that isn't set. Default `'reflection'`.
	 */
	readonly envMapMode?: 'reflection' | 'refraction';
	/** Ratio of refractive indices for `envMapMode: 'refraction'` (Three.js `refractionRatio`, default `0.98`). */
	readonly envMapRefractionRatio?: number;
	/** Optional per-slot UV transform or `texCoord` selection (`KHR_texture_transform`), keyed by slot (`'baseColor'`, `'normal'`, `'lightMap'`, …). */
	readonly textureTransforms?: Readonly<Partial<Record<MaterialTextureSlot, TextureTransform>>>;
	readonly doubleSided?: boolean;
	readonly alphaMode?: 'opaque' | 'mask' | 'blend';
	/**
	 * How a blended material combines with what is behind it: a mode of `ather3d/renderer` (`additiveBlend`,
	 * `multiplyBlend`, `screenBlend`, `subtractiveBlend`, `premultipliedBlend`, `maxBlend`) or factors of your own.
	 * It makes `alphaMode` default to `'blend'`. Default: over it, by alpha.
	 */
	readonly blend?: BlendState;
	readonly alphaCutoff?: number;
	/**
	 * `false` draws the mesh over everything, hidden by nothing (Three.js `material.depthTest`): for gizmos, labels
	 * and helpers. Such meshes draw after all others, farthest first. Default `true`.
	 */
	readonly depthTest?: boolean;
	/** Draws only where the stencil buffer lets it, and changes that: needs `useStencil()`. */
	readonly stencil?: StencilOptions;
	/** Whether the mesh hides what draws after it behind it (Three.js `material.depthWrite`). Default: `true`, or `false` for `alphaMode: 'blend'`. */
	readonly depthWrite?: boolean;
	/** `false` hides every mesh using the material, and its shadow (Three.js `material.visible`). Default `true`. */
	readonly visible?: boolean;
	/**
	 * Multiplies the base color by the mesh's vertex colors (`GeometryData.colors`, morphed when its morph targets
	 * have colors), as Three.js's `material.vertexColors` does. A mesh without colors draws as if they were white.
	 * `'instance'`: by its `instanceColors` instead, one for each instance (Three.js's `instanceColor`).
	 */
	readonly vertexColors?: boolean | 'instance';
	/** Points (`topology: 'points'`): their width in pixels of the target drawn into (Three.js `PointsMaterial.size`). Default `1`. */
	readonly pointSize?: number;
	/**
	 * Points and sprites: whether they shrink with distance (default `true`, with a perspective camera). An attenuated
	 * point is `pointSize × height ÷ 2 ÷ depth` pixels wide, as in Three.js; a sprite that isn't keeps its size on screen.
	 */
	readonly sizeAttenuation?: boolean;
	/** Sprites: their rotation in radians, counter-clockwise on screen (Three.js `SpriteMaterial.rotation`). */
	readonly rotation?: number;
	/**
	 * Lines (`topology: 'lines'`): their width, in pixels of the target drawn into, or in world units with
	 * `worldUnits` (Three.js `LineMaterial.linewidth`, and the `linewidth` its `LineBasicMaterial` ignores on most
	 * platforms). Default `1`. Wider lines are drawn as quads with round ends and need `usePrimitives()`.
	 */
	readonly lineWidth?: number;
	/** Lines: `lineWidth` is in world units, so the lines thin with distance (Three.js `LineMaterial.worldUnits`). */
	readonly worldUnits?: boolean;
	/**
	 * Lines: dashed, with dashes this long, measured along the line (in the geometry's units, times `dashScale`);
	 * Three.js `LineDashedMaterial.dashSize`, and `LineMaterial`'s with `dashed`. Dashed lines need `useWideLines()`.
	 */
	readonly dashSize?: number;
	/** Dashed lines: the gaps between dashes (default `1`, as Three.js's). */
	readonly gapSize?: number;
	/** Dashed lines: scales the distances along the line (Three.js `LineDashedMaterial.scale`, `LineMaterial.dashScale`). Default `1`. */
	readonly dashScale?: number;
	/** Dashed lines: how far into the pattern the line starts (Three.js `LineMaterial.dashOffset`). Default `0`. */
	readonly dashOffset?: number;
	readonly receiveShadows?: boolean;
	/** Whether `scene.fog` affects this material (default `true`; set `false` to opt out, matching Three.js `Material.fog`). */
	readonly fog?: boolean;
	/** Whether renderer tone mapping applies to this material (default `true`; set `false` for raw sRGB output, matching Three.js `Material.toneMapped`). */
	readonly toneMapped?: boolean;
	/** Per-material world-space clipping planes (up to 6; needs `useClippingPlanes()`). */
	readonly clippingPlanes?: readonly ClipPlane[];
	/** With `clippingPlanes`: discard only when clipped by ALL local planes instead of ANY (Three.js `Material.clipIntersection`, default `false`). */
	readonly clipIntersection?: boolean;
	/** Whether clipping planes also clip this material's shadow casters (Three.js `Material.clipShadows`, default `false`). */
	readonly clipShadows?: boolean;
	/**
	 * Cut caps (needs `useClippingPlanes()`): where clipping planes cut into this mesh, the inside that shows through
	 * is drawn as a flat lid on the plane, lit and shadowed as the material's surface there, so a closed mesh looks
	 * solid rather than hollow. The mesh draws both its sides. Not with `clipIntersection` (default `false`).
	 */
	readonly clipCaps?: boolean;
	/**
	 * Phong specular highlight color, Toon Fresnel rim tint, or (physical) a tint on the dielectric
	 * reflectance, default `[1, 1, 1]` (linear RGB; glTF `specularColorFactor`).
	 */
	readonly specularColor?: [number, number, number];
	/** Dielectric specular strength (`KHR_materials_specular`, default `1`, multiplied by `specularTexture.a`). */
	readonly specularFactor?: number;
	/**
	 * Dielectric specular strength map (A channel on `physical` per `KHR_materials_specular`). On `phong`, the R channel
	 * scales highlights and environment light (Three.js `specularMap`); on `unlit` and `lambert`, it weights `envMapCombine`.
	 */
	readonly specularTexture?: ResourceHandle<TextureData>;
	/** Dielectric specular F0 tint map (RGB, sRGB; `KHR_materials_specular`). */
	readonly specularColorTexture?: ResourceHandle<TextureData>;
	/** Phong specular exponent (default `32`). */
	readonly shininess?: number;
	/** Toon quantization band count (default `4`), used when there is no `gradientTexture`. */
	readonly toonSteps?: number;
	/**
	 * Toon lighting ramp (Three.js `gradientMap`): a linear 1-pixel-high strip whose red channel gives the
	 * light at `u = N·L × 0.5 + 0.5`. Use `'nearest'` filtering for hard bands. Replaces `toonSteps`.
	 */
	readonly gradientTexture?: ResourceHandle<TextureData>;
	/** Matcap image (sRGB; Three.js `matcap`): the lit sphere a `matcap` material reads its color from. */
	readonly matcapTexture?: ResourceHandle<TextureData>;
	/** Toon Fresnel rim light intensity (`0..1`, default `0`). */
	readonly rimStrength?: number;
	/** Physical clearcoat layer strength (`0..1`, default `0`). */
	readonly clearcoat?: number;
	/** Physical clearcoat strength map (R channel, linear; `KHR_materials_clearcoat`). */
	readonly clearcoatTexture?: ResourceHandle<TextureData>;
	/** Physical clearcoat roughness (`0.04..1`, default `0.1`). */
	readonly clearcoatRoughness?: number;
	/** Physical clearcoat roughness map (G channel, linear; `KHR_materials_clearcoat`). */
	readonly clearcoatRoughnessTexture?: ResourceHandle<TextureData>;
	/** Physical clearcoat normal map (RGB tangent normal, linear; `KHR_materials_clearcoat`). */
	readonly clearcoatNormalTexture?: ResourceHandle<TextureData>;
	/** Multiplier for `clearcoatNormalTexture` X/Y perturbation (default `1`). */
	readonly clearcoatNormalScale?: number;
	/** Physical fabric/velvet sheen strength (`0..1`, default `0`). */
	readonly sheen?: number;
	/** Physical sheen tint (linear RGB, default `[1, 1, 1]`). */
	readonly sheenColor?: [number, number, number];
	/** Skin: how far light spreads under the surface, per color channel, from 0 (none) to 1. Default `[0.28, 0.1, 0.06]`. */
	readonly scatterColor?: [number, number, number];
	/** Physical sheen color map (RGB, sRGB; `KHR_materials_sheen`). */
	readonly sheenColorTexture?: ResourceHandle<TextureData>;
	/** Physical sheen roughness (`0.04..1`, default `0.5`). */
	readonly sheenRoughness?: number;
	/** Physical sheen roughness map (A channel, linear; `KHR_materials_sheen`). */
	readonly sheenRoughnessTexture?: ResourceHandle<TextureData>;
	/** Physical dielectric index of refraction (default `1.5`, maps to exact F0 = ((ior-1)/(ior+1))^2). */
	readonly ior?: number;
	/** Physical glass/dielectric transmission (`0..1`, default `0`). Automatically enables transparent blending when > 0. */
	readonly transmission?: number;
	/** Physical transmission map (R channel, linear; `KHR_materials_transmission`). */
	readonly transmissionTexture?: ResourceHandle<TextureData>;
	/** Physical thin-film iridescence strength (`0..1`, default `0`). */
	readonly iridescence?: number;
	/** Physical iridescence strength map (R channel, linear; `KHR_materials_iridescence`). */
	readonly iridescenceTexture?: ResourceHandle<TextureData>;
	/** Physical thin-film iridescence index of refraction (default `1.3`). */
	readonly iridescenceIOR?: number;
	/** Physical thin-film thickness range `[minNm, maxNm]` in nanometers (default `[100, 400]`; `KHR_materials_iridescence`). */
	readonly iridescenceThicknessRange?: [number, number];
	/** Physical thin-film thickness map (G channel interpolates `iridescenceThicknessRange`, linear; `KHR_materials_iridescence`). */
	readonly iridescenceThicknessTexture?: ResourceHandle<TextureData>;
	/** Physical volume thickness beneath the surface in mesh-local units (`KHR_materials_volume`, default `0`). */
	readonly thickness?: number;
	/** Physical volume thickness map (G channel, linear; `KHR_materials_volume`). */
	readonly thicknessTexture?: ResourceHandle<TextureData>;
	/** World-space distance at which transmitted white light absorbs to `attenuationColor` (`KHR_materials_volume`, default `Infinity`). */
	readonly attenuationDistance?: number;
	/** Linear RGB Beer-Lambert absorption color at `attenuationDistance` (`KHR_materials_volume`, default `[1, 1, 1]`). */
	readonly attenuationColor?: [number, number, number];
	/** Physical anisotropic specular lobe strength (`0..1`, `KHR_materials_anisotropy`, default `0`). */
	readonly anisotropy?: number;
	/** Physical anisotropy direction rotation in tangent-bitangent space, in radians (`KHR_materials_anisotropy`, default `0`). */
	readonly anisotropyRotation?: number;
	/** Physical anisotropy map (RG = tangent-space direction, B = strength, linear; `KHR_materials_anisotropy`). */
	readonly anisotropyTexture?: ResourceHandle<TextureData>;
	/** Physical chromatic dispersion strength (`20 / Abbe`, `KHR_materials_dispersion`, default `0`). */
	readonly dispersion?: number;
	/** Custom shader definition (dual-backend AST graph or raw WGSL + GLSL 300 es). */
	readonly customShader?: CustomShaderSpec;
	/** User-supplied `vec4f` (`u_custom0`) uploaded to custom shaders. */
	readonly customParams?: [number, number, number, number];
}

export type BaseMaterialInput = Partial<
	Pick<
		MaterialData,
		| 'baseColor'
		| 'castsShadow'
		| 'stencil'
		| 'baseColorTexture'
		| 'normalTexture'
		| 'normalScale'
		| 'normalSignY'
		| 'normalMapType'
		| 'occlusionTexture'
		| 'occlusionStrength'
		| 'emissiveTexture'
		| 'emissiveFactor'
		| 'alphaTexture'
		| 'lightMapTexture'
		| 'lightMapIntensity'
		| 'bumpTexture'
		| 'bumpScale'
		| 'displacementTexture'
		| 'displacementScale'
		| 'displacementBias'
		| 'envMapTexture'
		| 'envMapIntensity'
		| 'envMapRotation'
		| 'textureTransforms'
		| 'doubleSided'
		| 'alphaMode'
		| 'blend'
	| 'depthTest'
	| 'depthWrite'
		| 'visible'
		| 'vertexColors'
		| 'pointSize'
		| 'sizeAttenuation'
		| 'rotation'
		| 'lineWidth'
		| 'worldUnits'
		| 'dashSize'
		| 'gapSize'
		| 'dashScale'
		| 'dashOffset'
		| 'alphaCutoff'
		| 'receiveShadows'
		| 'fog'
		| 'toneMapped'
		| 'clippingPlanes'
		| 'clipIntersection'
		| 'clipShadows'
		| 'clipCaps'
	>
>;

/** The Three.js-style environment blending options of unlit, Lambert and Phong materials. */
export type ClassicEnvInput = Partial<Pick<MaterialData, 'envMapCombine' | 'envMapReflectivity' | 'envMapMode' | 'envMapRefractionRatio' | 'specularTexture'>>;

/** Creates an unlit (basic) material. */
export function unlitMaterial(options: BaseMaterialInput & ClassicEnvInput = {}): MaterialData {
	useShadingModel(unlitShading);
	return {
		...options,
		shading: 'unlit',
		baseColor: options.baseColor ?? [1, 1, 1, 1],
		metallic: 0,
		roughness: 1,
		castsShadow: options.castsShadow ?? false,
		receiveShadows: options.receiveShadows ?? false,
	};
}

/** Creates an energy-conserving Lambert diffuse material. */
export function lambertMaterial(options: BaseMaterialInput & ClassicEnvInput = {}): MaterialData {
	useShadingModel(lambertShading);
	return {
		...options,
		shading: 'lambert',
		baseColor: options.baseColor ?? [1, 1, 1, 1],
		metallic: 0,
		roughness: 1,
		castsShadow: options.castsShadow ?? true,
	};
}

/** Creates an energy-conserving Blinn-Phong material. */
export function phongMaterial(
	options: BaseMaterialInput & ClassicEnvInput & Partial<Pick<MaterialData, 'specularColor' | 'shininess'>> = {},
): MaterialData {
	useShadingModel(phongShading);
	return {
		...options,
		shading: 'phong',
		baseColor: options.baseColor ?? [1, 1, 1, 1],
		metallic: 0,
		roughness: 0.5,
		castsShadow: options.castsShadow ?? true,
		specularColor: options.specularColor ?? [1, 1, 1],
		shininess: options.shininess ?? 32,
	};
}

/** Creates a quantized cel-shaded Toon material with optional Fresnel rim lighting. */
export function toonMaterial(
	options: BaseMaterialInput & Partial<Pick<MaterialData, 'toonSteps' | 'gradientTexture' | 'rimStrength' | 'specularColor'>> = {},
): MaterialData {
	useShadingModel(toonShading);
	return {
		...options,
		shading: 'toon',
		baseColor: options.baseColor ?? [1, 1, 1, 1],
		metallic: 0,
		roughness: 1,
		castsShadow: options.castsShadow ?? true,
		toonSteps: options.toonSteps ?? 4,
		rimStrength: options.rimStrength ?? 0,
		specularColor: options.specularColor ?? [1, 1, 1],
	};
}

/** Creates a matcap material: no lights, color from `matcapTexture` by the view-space normal (Three.js `MeshMatcapMaterial`). */
export function matcapMaterial(options: BaseMaterialInput & Partial<Pick<MaterialData, 'matcapTexture'>> = {}): MaterialData {
	useShadingModel(matcapShading);
	return {
		...options,
		shading: 'matcap',
		baseColor: options.baseColor ?? [1, 1, 1, 1],
		metallic: 0,
		roughness: 1,
		castsShadow: options.castsShadow ?? true,
		receiveShadows: false,
	};
}

/** Creates a metallic-roughness Cook-Torrance GGX PBR material. */
export function pbrMaterial(
	options: BaseMaterialInput &
		Partial<
			Pick<
				MaterialData,
				'metallic' | 'roughness' | 'metallicRoughnessTexture' | 'roughnessTexture' | 'metalnessTexture' | 'normalTexture'
			>
		> = {},
): MaterialData {
	return {
		...options,
		shading: 'pbr',
		baseColor: options.baseColor ?? [1, 1, 1, 1],
		metallic: options.metallic ?? 0,
		roughness: options.roughness ?? 0.5,
		castsShadow: options.castsShadow ?? true,
	};
}

/**
 * Creates a skin material: PBR whose direct light softens and reddens where it fades, as it does in skin. In a
 * `metallicRoughnessTexture`, red says how much of the surface is skin (1) or something else, such as hair or cloth (0).
 */
export function skinMaterial(
	options: BaseMaterialInput &
		Partial<Pick<MaterialData, 'metallic' | 'roughness' | 'metallicRoughnessTexture' | 'roughnessTexture' | 'metalnessTexture' | 'normalTexture' | 'scatterColor'>> = {},
): MaterialData {
	useShadingModel(skinShading);
	return { ...pbrMaterial(options), shading: 'skin' };
}

/** Creates a Physical PBR material supporting clearcoat, sheen, dielectric IOR, specular, iridescence, transmission, volume, anisotropy, and dispersion. */
export function physicalMaterial(
	options: BaseMaterialInput &
		Partial<
			Pick<
				MaterialData,
				| 'metallic'
				| 'roughness'
				| 'metallicRoughnessTexture'
				| 'roughnessTexture'
				| 'metalnessTexture'
				| 'normalTexture'
				| 'clearcoat'
				| 'clearcoatTexture'
				| 'clearcoatRoughness'
				| 'clearcoatRoughnessTexture'
				| 'clearcoatNormalTexture'
				| 'clearcoatNormalScale'
				| 'sheen'
				| 'sheenColor'
				| 'sheenColorTexture'
				| 'sheenRoughness'
				| 'sheenRoughnessTexture'
				| 'ior'
				| 'transmission'
				| 'transmissionTexture'
				| 'iridescence'
				| 'iridescenceTexture'
				| 'iridescenceIOR'
				| 'iridescenceThicknessRange'
				| 'iridescenceThicknessTexture'
				| 'specularColor'
				| 'specularFactor'
				| 'specularTexture'
				| 'specularColorTexture'
				| 'thickness'
				| 'thicknessTexture'
				| 'attenuationDistance'
				| 'attenuationColor'
				| 'anisotropy'
				| 'anisotropyRotation'
				| 'anisotropyTexture'
				| 'dispersion'
			>
		> = {},
): MaterialData {
	useShadingModel(physicalShading);
	return {
		...options,
		shading: 'physical',
		baseColor: options.baseColor ?? [1, 1, 1, 1],
		metallic: options.metallic ?? 0,
		roughness: options.roughness ?? 0.25,
		castsShadow: options.castsShadow ?? true,
		ior: options.ior ?? 1.5,
		clearcoat: options.clearcoat ?? 0,
		clearcoatRoughness: options.clearcoatRoughness ?? 0.1,
		sheen: options.sheen ?? 0,
		sheenColor: options.sheenColor ?? [1, 1, 1],
		sheenRoughness: options.sheenRoughness ?? 0.5,
		transmission: options.transmission ?? 0,
		iridescence: options.iridescence ?? 0,
		iridescenceIOR: options.iridescenceIOR ?? 1.3,
	};
}

/** Creates a dual-backend custom shader material (typed AST graph or explicit WGSL + GLSL 300 es). */
export function customMaterial(
	customShader: CustomShaderSpec,
	options: BaseMaterialInput & Partial<Pick<MaterialData, 'customParams'>> = {},
): MaterialData {
	useShadingModel(customShading);
	return {
		...options,
		shading: 'custom',
		baseColor: options.baseColor ?? [1, 1, 1, 1],
		metallic: 0,
		roughness: 1,
		castsShadow: options.castsShadow ?? true,
		customShader,
	};
}

/** Skeleton binding a skinned mesh to its joint `SceneNode`s and inverse bind matrices. */
export interface SkeletonData {
	readonly joints: readonly SceneNode[];
	/** Packed column-major `mat4` per joint (16 floats each). Identity matrices are used if omitted. */
	readonly inverseBindMatrices?: Float32Array;
	readonly skeletonRoot?: SceneNode;
	/**
	 * A fixed bind matrix, column-major (Three.js `bindMode: 'detached'`): the skin is taken relative to it instead of
	 * the mesh's world matrix, so moving the mesh moves the deformed shape with it, however the joints move. Default:
	 * none, the glTF rule (the mesh's world matrix, Three.js `'attached'`).
	 */
	readonly bindMatrix?: ArrayLike<number>;
}

export interface MeshAttachment {
	readonly kind: 'mesh';
	readonly geometry: ResourceHandle<GeometryData>;
	readonly material: ResourceHandle<MaterialData>;
	readonly castShadow: boolean;
	readonly receiveShadow: boolean;
	/** Lower ones are drawn first (default 0), among the solid meshes, the transparent ones, and those without a depth test. */
	readonly order?: number;
	/**
	 * Optional GPU instancing: column-major node-local `mat4` per instance (16 floats each).
	 * One draw call renders every instance (`drawIndexed(indexCount, instanceCount)`).
	 */
	readonly instances?: Float32Array;
	/** With `instances`: a box around them all, in the node's space. Without it, the renderer works it out from every instance each frame. */
	readonly instanceBounds?: AABB;
	/** With `instances`: a color for each, linear RGBA (4 floats), for materials with `vertexColors: 'instance'`. */
	readonly instanceColors?: Float32Array;
	/**
	 * How many of the `instances` to draw, from the first: in the main pass, and in shadow passes. (Of a mesh that isn't
	 * instanced, how many of its indices.) Default: all.
	 */
	readonly drawRange?: readonly [main: number, shadow: number];
	/** @internal Where the instances are now, for rays and exports, when `instances` holds something else that only its own shader reads (`createGPUParticles()`). */
	readonly placed?: () => Float32Array;
	/** @internal Where the instances were a frame ago, in the same order, or `null` if none has moved: for motion vectors. */
	readonly lastInstances?: () => Float32Array | null;
	/** Optional skeleton for skinned mesh deformation (linear blend skinning). */
	readonly skin?: SkeletonData;
	/** Optional mutable morph target weights (one float per target in `geometry.morphTargets`). */
	readonly morphWeights?: Float32Array;
}

/** Shadow-map settings for a shadow-casting light. */
export interface LightShadowOptions {
	/** Depth bias. Defaults to the renderer's `shadowBias` (directional) or `0.0001` (spot and rect area). */
	readonly bias?: number;
	/** Offset along the surface normal before the shadow lookup, in shadow-map texels (default `1`). Reduces acne on slopes. */
	readonly normalBias?: number;
	/** How dark shadowed areas get, `0..1` (default `0.75`). `1` removes all direct light. */
	readonly intensity?: number;
	/**
	 * Directional only: how many shadow maps follow the camera (cascaded shadow maps; 2 to 4 suit most scenes), sharp
	 * near it and wider farther off, for shadows over a large scene. Needs `useCascadedShadows()` from
	 * `ather3d/renderer`; without it the light has one map, set by `extent`, `near` and `far`. With it, `extent` and
	 * `near` are unused, `far` is how far beyond the view, toward the light, casters count (default: `distance`, at
	 * least `60`), and `bias` is relative to each map's width.
	 */
	readonly cascades?: number;
	/** With `cascades`: how far from the camera shadows reach, in world units (default `100`, at most the camera's `far`, which is an orthographic camera's default). */
	readonly distance?: number;
	/** Directional only: half-size of the square shadow box around `target`, in world units (default `12`). */
	readonly extent?: number;
	/** Shadow camera near plane (default `0.1`). */
	readonly near?: number;
	/** Shadow camera far plane (default `60`, or the spot light's `range` when set). */
	readonly far?: number;
	/** `shadowType: 'vsm'` only: blur radius in shadow-map texels (default `8`). Larger is softer; `0` gives hard edges. */
	readonly radius?: number;
	/**
	 * The shadow map's size in texels, each side (Three.js's `shadow.mapSize`; for a point light, each cube face's).
	 * Needs `useShadowMapSizes()` from `ather3d/renderer`; without it every tile takes the default size: the
	 * renderer's `shadowMapSize`, or half that when the frame has more than one shadow tile. The
	 * frame's tiles share one atlas, so sizes are rounded to the smallest one times a power of two, and the largest
	 * are halved when they would not fit the GPU's biggest texture.
	 */
	readonly mapSize?: number;
}

/** Parallel light shining from the node's world position toward `target`, like the sun. */
export interface DirectionalLightAttachment {
	readonly kind: 'directional-light';
	readonly color: Vec3;
	readonly intensity: number;
	readonly castShadow: boolean;
	/** World-space point the light shines toward (default origin). */
	readonly target?: Vec3;
	/**
	 * Direction the light shines in the node's own space, such as `[0, 0, -1]` (glTF lights). When set,
	 * the node's rotation aims the light, `target` is ignored, and the shadow box is centered on the node.
	 */
	readonly direction?: Vec3;
	readonly shadow?: LightShadowOptions;
	/**
	 * A cookie, as the shadows of clouds, leaves or a window: a picture that tints the light, repeated over the scene
	 * across its direction, upright with `up` +Y, one copy centered on the light's axis. Needs `useLightCookies()`
	 * (ather3d/shading). Any 2D texture.
	 */
	readonly map?: ResourceHandle<TextureData>;
	/** Half the size of one copy of `map`, in world units (default `shadow.extent`, or `12`). */
	readonly mapExtent?: number;
}

/** Light radiating in all directions from the node's world position, like a bulb. */
export interface PointLightAttachment {
	readonly kind: 'point-light';
	readonly color: Vec3;
	/** Luminous intensity; falls off as `1 / distance^decay`. */
	readonly intensity: number;
	/** Distance at which the light fades to zero (default `0`: no cutoff). */
	readonly range?: number;
	/** Falloff exponent (default `2`, physically correct inverse-square). */
	readonly decay?: number;
	/** Cast omnidirectional shadows via 6 cube-face atlas tiles (default `false`). */
	readonly castShadow?: boolean;
	readonly shadow?: LightShadowOptions;
	/**
	 * A cookie, as a pierced lampshade or a disco ball: a picture that tints the light all around, laid out as an
	 * equirectangular environment map (twice as wide as high, +Y at the top) and turned with the node. Needs
	 * `useLightCookies()` (ather3d/shading). Any 2D texture.
	 */
	readonly map?: ResourceHandle<TextureData>;
}

/** Cone of light from the node's world position toward `target`, like a flashlight. */
export interface SpotLightAttachment {
	readonly kind: 'spot-light';
	readonly color: Vec3;
	readonly intensity: number;
	readonly castShadow: boolean;
	/** World-space point the cone aims at (default origin). */
	readonly target?: Vec3;
	/** Direction the cone points in the node's own space (see `DirectionalLightAttachment.direction`); overrides `target`. */
	readonly direction?: Vec3;
	/** Half-angle of the cone in radians (default `π / 6`, max just under `π / 2`). */
	readonly angle?: number;
	/** Fraction of the cone that fades out at its edge, `0..1` (default `0`: hard edge). */
	readonly penumbra?: number;
	readonly range?: number;
	readonly decay?: number;
	readonly shadow?: LightShadowOptions;
	/**
	 * A cookie (Three.js's `SpotLight.map`): a picture the light projects, tinting its color, as a slide projector or
	 * a window's shadow pattern does. It fills the square around the cone, upright as seen from the light (with
	 * `up` +Y). Works with or without `castShadow`. Needs `useLightCookies()` (ather3d/shading). Any 2D
	 * texture: compressed ones, videos and render targets too.
	 */
	readonly map?: ResourceHandle<TextureData>;
}

/**
 * Light from a glowing rectangle (Three.js's `RectAreaLight`), such as a window, a softbox or a screen: soft
 * shading and stretched highlights that match the rectangle's shape. It is `width` × `height`, centered on the
 * node, along the node's X and Y axes, and shines from its -Z side only (as Three.js's), so the node's rotation, or
 * `target`, aims it. Lit materials take its diffuse light, and PBR, physical and Phong materials its specular
 * highlight too. Needs `useRectAreaLights()` (ather3d/shading). It counts toward the renderer's `maxLights` budget, if it sets one.
 *
 * With `castShadow`, once the app calls `useRectAreaLightShadows()` too, its shadows are soft as an area light's are: sharp where an object meets the surface it
 * stands on, and blurrier farther from it, stretched to the rectangle's shape. They cover everything in front of
 * it, from 2 shadow-map tiles looking out from its center, and 1 more of the back faces of what casts them, which the
 * renderer's `maxShadowTiles` budget doesn't count (`shadowType: 'vsm'` leaves them out).
 */
export interface RectAreaLightAttachment {
	readonly kind: 'rect-area-light';
	readonly color: Vec3;
	/** Luminance (Three.js's `intensity`: the light leaving each point of the rectangle, in nits for physical units). */
	readonly intensity: number;
	readonly width: number;
	readonly height: number;
	/**
	 * Distance from the rectangle at which the light fades to zero (default `0`: no cutoff), which Three.js's doesn't
	 * have. With `useClusteredLighting()` a light with a range costs only the pixels near it.
	 */
	readonly range?: number;
	/** World-space point the light faces; overrides the node's rotation, keeping its Y axis up (as `lookAt` does). */
	readonly target?: Vec3;
	/** Cast soft shadows (default `false`). */
	readonly castShadow?: boolean;
	/** `extent` does not apply; `far` defaults to `60`, or as far as `range` reaches. */
	readonly shadow?: LightShadowOptions;
}

/** Uniform light added to every surface. */
export interface AmbientLightAttachment {
	readonly kind: 'ambient-light';
	readonly color: Vec3;
	readonly intensity: number;
}

/** Ambient light that blends from `groundColor` (surfaces facing down) to `skyColor` (facing up). */
export interface HemisphereLightAttachment {
	readonly kind: 'hemisphere-light';
	readonly skyColor: Vec3;
	readonly groundColor: Vec3;
	readonly intensity: number;
}

/**
 * Diffuse light from all around, stored as 9 spherical-harmonic terms (Three.js's `LightProbe`). It lights only the
 * diffuse part of lit materials, and ignores the node's rotation. Make one from an environment image with
 * `lightProbeFromEnvironment()` (ather3d/renderer).
 *
 * Without `radius` it lights the whole scene, as in Three.js. With `radius` it is a local probe at the node's world
 * position, blended per pixel, which takes the place of the scene-wide probes as far as it reaches. Every local
 * probe that reaches a draw's world bounds is blended into it, with no limit.
 */
export interface LightProbeAttachment {
	readonly kind: 'light-probe';
	/**
	 * 27 numbers: the RGB of 9 coefficients of radiance, in the order and scale of Three.js's
	 * `SphericalHarmonics3` (L00, L1-1, L10, L11, L2-2, L2-1, L20, L21, L22), so Three.js probes copy over as they are.
	 */
	readonly sh: ArrayLike<number>;
	readonly intensity: number;
	/**
	 * Makes the probe local: it fully lights surfaces within half this distance of the node, and fades out to none
	 * at this distance. Where local probes overlap, their weights are normalized. Default: none.
	 */
	readonly radius?: number;
}

/**
 * Local reflections (Unity's and Unreal's reflection probes, which Three.js doesn't have): a capture of the scene
 * around the node's world position that shiny surfaces inside its box reflect, in place of `scene.environment`.
 * `bakeReflectionProbes()` (ather3d/renderer) captures every reflection probe of a scene, and
 * `updateReflectionProbes()` captures them again; until the first bake a probe does nothing, and after it a probe
 * added to the scene is captured after the first frame that draws it. Reflections are
 * box-projected: a surface reflects the capture as if the scene sat on the box's walls, so a room's floor reflects
 * its walls where they stand. The box turns and scales with its node. Where the capture saw nothing (the sky),
 * surfaces reflect `scene.environment` instead. Each capture sees the other probes' reflections (and its own, from
 * the capture before). Every probe that reaches a draw is blended into it per pixel, with no limit. Materials that
 * sample an environment (metallic-roughness and physical materials, Phong's specular and Three.js env blending) use them.
 */
export interface ReflectionProbeAttachment {
	readonly kind: 'reflection-probe';
	/** The box's size in its node's units, centered on the node: the room the probe sees, and where it applies. */
	readonly size: Vec3;
	/** Past the box, the reflection fades out to none over this distance, in world units (default `1`). Where probes overlap, their weights are normalized. */
	readonly blend?: number;
	/** Scales the captured light (default `1`). */
	readonly intensity?: number;
	/**
	 * Capture the probe again after every frame that draws it, so its reflections follow the scene (six more scene
	 * renders and its filter passes a frame: use it for few probes, at a small `size`). Default: only when baked or updated.
	 */
	readonly live?: boolean;
}

export type LightAttachment =
	| DirectionalLightAttachment
	| PointLightAttachment
	| SpotLightAttachment
	| RectAreaLightAttachment
	| AmbientLightAttachment
	| HemisphereLightAttachment
	| LightProbeAttachment
	| ReflectionProbeAttachment;

/**
 * What an orthographic camera sees, in its own space: `left`/`right`/`top`/`bottom` as Three.js's
 * `OrthographicCamera` takes them (fixed, whatever the canvas's shape; `zoom` shrinks the box about its center), or
 * `halfHeight`, half the view's height, with the width following the canvas's aspect ratio.
 */
export type OrthographicView =
	| { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number; readonly zoom?: number }
	| { readonly halfHeight: number };

export interface CameraAttachment {
	readonly kind: 'camera';
	/** Vertical field of view of a perspective camera. An orthographic camera (`ortho`) ignores it. */
	readonly fovRad: number;
	readonly near: number;
	readonly far: number;
	readonly reverseZ: boolean;
	/** Makes the camera orthographic: parallel projection of this box (Three.js `OrthographicCamera`). */
	readonly ortho?: OrthographicView;
}

export type NodeAttachment = MeshAttachment | LightAttachment | CameraAttachment;

export interface SceneNodeOptions {
	readonly name?: string;
	readonly layerMask?: bigint;
	readonly visible?: boolean;
	readonly position?: Vec3;
	readonly quaternion?: Quat;
	readonly scale?: Vec3;
	readonly attachment?: NodeAttachment;
}

/** The resources an attachment keeps alive while attached: a mesh's geometry and material, a light's cookie. */
const heldBy = (a: NodeAttachment | null): readonly { retain(): void; release(): void }[] =>
	a?.kind === 'mesh' ? [a.geometry, a.material] : a && 'map' in a && a.map ? [a.map] : [];

/**
 * Dirty-epoch hierarchical scene node with 64-bit `bigint` layer masks and
 * automatic ref-count release on `Symbol.dispose`.
 */
export class SceneNode implements Disposable {
	name: string;
	readonly children: SceneNode[] = [];
	readonly localMatrix: Mat4 = createMat4();
	readonly worldMatrix: Mat4 = createMat4();

	parent: SceneNode | null = null;
	layerMask: bigint;
	/** Whatever else the app knows about it. glTF files keep it (`extras`), so it should be plain JSON. */
	declare extras?: Record<string, unknown>;
	visible: boolean;
	attachment: NodeAttachment | null = null;

	private _position: Vec3;
	private _quaternion: Quat;
	private _scale: Vec3;
	private _localDirty = true;
	private _worldDirty = true;
	private _dirtySubtree = true;
	private _worldEpoch = 0;
	private _disposed = false;

	constructor(options: SceneNodeOptions = {}) {
		this.name = options.name ?? '';
		this.layerMask = options.layerMask ?? 1n;
		this.visible = options.visible ?? true;
		this._position = options.position ? [...options.position] : [0, 0, 0];
		this._quaternion = options.quaternion ? [...options.quaternion] : [0, 0, 0, 1];
		this._scale = options.scale ? [...options.scale] : [1, 1, 1];
		if (options.attachment) {
			this.attach(options.attachment);
		}
		this._bubbleDirty();
	}

	get position(): readonly [number, number, number] {
		return this._position;
	}

	get quaternion(): readonly [number, number, number, number] {
		return this._quaternion;
	}

	get scale(): readonly [number, number, number] {
		return this._scale;
	}

	get worldEpoch(): number {
		return this._worldEpoch;
	}

	get isDirtySubtree(): boolean {
		return this._dirtySubtree;
	}

	setPosition(x: number, y: number, z: number): this {
		this._position[0] = x;
		this._position[1] = y;
		this._position[2] = z;
		this._markDirty();
		return this;
	}

	setQuaternion(x: number, y: number, z: number, w: number): this {
		this._quaternion[0] = x;
		this._quaternion[1] = y;
		this._quaternion[2] = z;
		this._quaternion[3] = w;
		this._markDirty();
		return this;
	}

	setScale(x: number, y: number, z: number): this {
		this._scale[0] = x;
		this._scale[1] = y;
		this._scale[2] = z;
		this._markDirty();
		return this;
	}

	/** Gives the node `attachment` instead of what it has (`null`: nothing). */
	attach(attachment: NodeAttachment | null): this {
		this._releaseAttachment();
		for (const h of heldBy(attachment)) h.retain();
		this.attachment = attachment;
		return this;
	}

	add(child: SceneNode): this {
		if (child === this) {
			throw new Error('ather3d: cannot add SceneNode as a child of itself');
		}
		if (child.parent !== null) {
			child.parent.remove(child);
		}
		child.parent = this;
		this.children.push(child);
		child._worldDirty = true;
		child._dirtySubtree = true;
		this._bubbleDirty();
		return this;
	}

	remove(child: SceneNode): boolean {
		const idx = this.children.indexOf(child);
		if (idx === -1) return false;
		this.children.splice(idx, 1);
		child.parent = null;
		return true;
	}

	private _markDirty(): void {
		this._localDirty = true;
		this._worldDirty = true;
		this._bubbleDirty();
	}

	private _bubbleDirty(): void {
		let cur: SceneNode | null = this;
		while (cur !== null && !cur._dirtySubtree) {
			cur._dirtySubtree = true;
			cur = cur.parent;
		}
		if (cur === this) {
			this._dirtySubtree = true;
		}
	}

	/**
	 * Visits **only** dirty chains in O(dirty nodes), skipping clean subtrees in O(1).
	 * Returns the exact number of nodes visited (useful for diagnostics & tests).
	 */
	updateWorldMatrices(forceParentDirty = false): number {
		if (!this._dirtySubtree && !forceParentDirty) {
			return 0;
		}

		let visited = 1;
		if (this._localDirty) {
			composeTRS(this.localMatrix, this._position, this._quaternion, this._scale);
			this._localDirty = false;
			this._worldDirty = true;
		}

		const propagated = this._worldDirty || forceParentDirty;
		if (propagated) {
			if (this.parent === null) {
				this.worldMatrix.set(this.localMatrix);
			} else {
				multiplyMat4(this.worldMatrix, this.parent.worldMatrix, this.localMatrix);
			}
			this._worldDirty = false;
			this._worldEpoch += 1;
		}

		this._dirtySubtree = false;
		const children = this.children;
		for (let i = 0; i < children.length; i++) {
			visited += children[i]!.updateWorldMatrices(propagated);
		}
		return visited;
	}

	private _releaseAttachment(): void {
		for (const h of heldBy(this.attachment)) h.release();
		this.attachment = null;
	}

	dispose(): void {
		if (this._disposed) return;
		this._disposed = true;
		for (let i = this.children.length - 1; i >= 0; i--) {
			this.children[i]!.dispose();
		}
		this.children.length = 0;
		this.parent?.remove(this);
		this._releaseAttachment();
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}

/** `scene.background`: nothing (the renderer's default), a linear RGB color, or a texture. */
export type SceneBackground = readonly [number, number, number] | ResourceHandle<TextureData> | null;

export class SceneGraph implements Disposable {
	readonly root = new SceneNode({ name: 'root' });
	readonly registry: ResourceRegistry;
	private _environment: ResourceHandle<TextureData> | null = null;
	/** Intensity multiplier for `scene.environment` IBL across lit materials without their own `envMapTexture` (default `1`). */
	environmentIntensity = 1;
	/** Horizontal azimuth rotation in radians for `scene.environment` (default `0`). */
	environmentRotation = 0;
	private _background: SceneBackground = null;
	/** Brightness multiplier for a `background` texture (Three.js `backgroundIntensity`, default `1`). */
	backgroundIntensity = 1;
	/**
	 * Blur of a sky `background` texture, `0..1` (Three.js `backgroundBlurriness`, default `0`): it averages the sky
	 * over a cone up to 45° wide, from blurrier mip levels when the texture has them (as `prefilterEnvironment()` makes).
	 */
	backgroundBlurriness = 0;
	/** Horizontal azimuth rotation in radians for a sky `background` (Three.js `backgroundRotation.y`, default `0`). */
	backgroundRotation = 0;
	/**
	 * How a 2D `background` texture is drawn: `'sky'` (default) as an equirectangular panorama around the camera,
	 * like `scene.environment`; `'screen'` stretched over the whole view, row 0 at the top. Cube textures are always skies.
	 */
	backgroundMapping: 'sky' | 'screen' = 'sky';
	/**
	 * UV transform of a `'screen'` `background` (offset, scale, rotation or `matrix`, as on material textures; default
	 * none). The screen's UVs run from `(0, 0)` at its top left to `(1, 1)` at its bottom right.
	 */
	backgroundTransform: TextureTransform | null = null;
	/** Distance fog (`linear` or `exp2`, linear RGB color; needs `useFog()` from `ather3d/shading`). */
	fog: SceneFog | null = null;

	constructor(registry: ResourceRegistry = new ResourceRegistry()) {
		this.registry = registry;
	}

	/**
	 * Scene-wide equirectangular 2D environment map (sRGB or `rgba16float` HDR) providing reflections
	 * and diffuse IBL to all lit materials that don't set their own `envMapTexture`. Retained while
	 * assigned and released when replaced or when `scene.dispose()` runs.
	 */
	get environment(): ResourceHandle<TextureData> | null {
		return this._environment;
	}

	set environment(env: ResourceHandle<TextureData> | null) {
		if (this._environment === env) return;
		const next = env ? env.retain() : null;
		this._environment?.release();
		this._environment = next;
	}

	/**
	 * What the renderer draws behind the scene (Three.js `scene.background`): `null` for its default dark blue,
	 * a linear RGB color, or a texture (an equirectangular 2D image or a cube, sRGB or `rgba16float` HDR; textures
	 * need `useBackgroundTextures()` from `ather3d/renderer`). HDR and linear textures are tone mapped like the scene;
	 * sRGB textures and colors are shown as they are. A texture is retained while assigned.
	 */
	get background(): SceneBackground {
		return this._background;
	}

	set background(bg: SceneBackground) {
		if (this._background === bg) return;
		const next = bg && 'retain' in bg ? bg.retain() : bg;
		const prev = this._background;
		if (prev && 'release' in prev) prev.release();
		this._background = next;
	}

	add(node: SceneNode): this {
		this.root.add(node);
		return this;
	}

	update(): number {
		return this.root.updateWorldMatrices(false);
	}

	dispose(): void {
		this.environment = null;
		this.background = null;
		this.root.dispose();
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}
