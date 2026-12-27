import {
	Frustum,
	computeAABBFromPositions,
	createMat4,
	instancedBoundsAABB,
	invertMat4,
	lookAtMat4,
	multiplyMat4,
	normalMatrixFromMat4,
	orthoZeroToOne,
	perspectiveZeroToOne,
	transformAABB,
	type AABB,
	type Vec3,
} from '../math/index.ts';
import type {
	ClipPlane,
	DirectionalLightAttachment,
	PointLightAttachment,
	SpotLightAttachment,
	GeometryData,
	MaterialData,
	MeshAttachment,
	ResourceHandle,
	SceneGraph,
	SceneNode,
	SkeletonData,
	TextureData,
	TextureTransform,
	ToneMapping,
} from '../core/index.ts';
import type { Mat4 } from '../math/index.ts';
import type { CameraAttachment } from '../core/index.ts';
import type { ProbeDraw } from '../shading/extra-maps.ts';
import type { deformGeometry } from '../animation/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend, PipelineTextureSlot, RenderPassDescriptor } from '../hal/index.ts';
import {
	compileShadowCasterToGLSL300,
	compileShadowCasterToWGSL,
	compileShadowToGLSL300,
	compileShadowToWGSL,
	compileToGLSL300,
	compileToWGSL,
	createBackgroundShaders,
	extraMapsReady,
	extraMapCode,
	createStandardPBRMaterial,
	FRAME_LAYOUT,
	getShadingModel,
	effects,
	createVSMShaders,
	MATERIAL_TEXTURE_SLOT_COUNT,
	MATERIAL_UNIFORM_FLOATS,
	materialTextureKey,
	packModelUniforms,
	registerPrimitiveVertex,
	slotAllowedForModel,
	textureSlotsOf,
	MAX_CLIP_PLANES,
	MAX_LIGHTS,
	MAX_SHADOW_TILES,
	type CustomShaderSpec,
	type MaterialGraph,
	type MaterialTextureBinding,
	type MaterialTextureSlot,
	type PrimitiveVertexCode,
	type ShadingModelDef,
	type VSMShaders,
} from '../shading/index.ts';

type DirectLight = DirectionalLightAttachment | PointLightAttachment | SpotLightAttachment;
const ZERO3: Vec3 = [0, 0, 0];

const POINT_SHADOW_FACES: ReadonlyArray<{ readonly dir: Vec3; readonly up: Vec3 }> = [
	{ dir: [1, 0, 0], up: [0, 1, 0] },
	{ dir: [-1, 0, 0], up: [0, 1, 0] },
	{ dir: [0, 1, 0], up: [0, 0, -1] },
	{ dir: [0, -1, 0], up: [0, 0, 1] },
	{ dir: [0, 0, 1], up: [0, 1, 0] },
	{ dir: [0, 0, -1], up: [0, 1, 0] },
];

/**
 * Shadow-map filtering, named after the matching Three.js shadow map types. `'vsm'` (variance shadow
 * maps) needs `useVSMShadows()` and 16-bit float render targets; without them it falls back to `'pcf-soft'`.
 */
export type ShadowType = 'basic' | 'pcf' | 'pcf-soft' | 'vsm';

/** VSM light bleeding reduction: the part of the Chebyshev estimate cut off as fully shadowed. */
const VSM_BLEED = 0.3;

interface VSMResources {
	/** Moment atlas the moment pass draws into and the main pass samples. */
	readonly moments: GPUTextureRef;
	/** Pipelines of the moment pass: back faces only, and both faces (for double-sided meshes). */
	readonly depth: readonly [GPUPipelineRef, GPUPipelineRef, GPUPipelineRef];
	/** Blurs the moment atlas: horizontally into a temp atlas, then vertically back. `fu` is the frame uniforms. */
	blur(fu: Float32Array): void;
	dispose(): void;
}

let vsmSupport: { readonly shaders: VSMShaders; create(b: GraphicsBackend, w: number, h: number): VSMResources } | undefined;

/**
 * Enables `shadowType: 'vsm'` (variance shadow maps): blurred, smooth shadow edges at a fixed cost per
 * frame. Call once before rendering; apps that never call it leave VSM out of their bundle.
 */
export function useVSMShadows(): void {
	vsmSupport ??= {
		shaders: createVSMShaders(),
		create(b, width, height) {
			const { depth, blur } = this.shaders;
			const identity = createMat4();
			const moments = (label: string): GPUTextureRef => b.createTexture({ label, width, height, format: 'rg16float', usage: 'render-target', wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge' });
			const pipeline = (label: string, shaderId: number, isBlur: boolean, cullMode: 'none' | 'front' | 'back' = 'none'): GPUPipelineRef =>
				b.createPipeline({
					label,
					shaderId,
					cullMode,
					depthWrite: !isBlur,
					shadowPass: true,
					colorTarget: 'rg16float',
					...(isBlur ? { depthTest: false } : {}),
				});
			const a = moments('VSMMoments');
			const t = moments('VSMBlurTemp');
			const depthShader = b.createShader({ label: 'VSMMomentPipeline', ...depth });
			const depthPipes = [pipeline('VSMMomentPipeline', depthShader, false, 'front'), pipeline('VSMMomentPipeline2', depthShader, false), pipeline('VSMMomentPipeline3', depthShader, false, 'back')] as const;
			const blurPipe = pipeline('VSMBlurPipeline', b.createShader({ label: 'VSMBlurPipeline', ...blur }), true);
			// A fullscreen triangle in the standard 32-byte vertex layout.
			const vb = b.createBuffer({ label: 'ather3d:fullscreenTri', byteLength: 96, usage: 'vertex', initialData: new Float32Array([-1, -1, 0, 0, 0, 0, 0, 0, 3, -1, 0, 0, 0, 0, 0, 0, -1, 3, 0, 0, 0, 0, 0, 0]) });
			const ib = b.createBuffer({ label: 'ather3d:fullscreenTriIdx', byteLength: 8, usage: 'index', initialData: new Uint16Array([0, 1, 2, 0]) });
			return {
				moments: a,
				depth: depthPipes,
				blur(fu) {
					for (let dir = 0; dir < 2; dir++) {
						fu[FRAME_LAYOUT.shadowParams + 3] = dir;
						b.setFrameUniforms(fu, dir ? t : a);
						b.beginPass({ label: dir ? 'VSMBlurV' : 'VSMBlurH', kind: 'shadow', clearColor: [1, 1, 1, 1], colorTexture: dir ? a : t });
						b.bindPipeline(blurPipe);
						b.setObjectUniforms(identity, identity);
						b.bindGeometry(vb, ib, 'uint16');
						b.drawIndexed(3);
						b.endPass();
					}
				},
				dispose() {
					b.destroyTexture(a);
					b.destroyTexture(t);
					b.destroyBuffer(vb);
					b.destroyBuffer(ib);
					depthPipes.forEach((q) => b.destroyPipeline(q));
					b.destroyPipeline(blurPipe);
				},
			};
		},
	};
}

/** Draws a `scene.background` texture over the whole view; made per renderer by `useBackgroundTextures()`. */
interface BackgroundResources {
	/** `mu` is scratch space for the material block (intensity, rotation, blurriness and the tone-map flag). */
	draw(scene: SceneGraph, viewProj: Mat4, mu: Float32Array): void;
	dispose(): void;
}

let backgroundSupport: ((b: GraphicsBackend) => BackgroundResources) | undefined;

/** A scene's baked reflection probes, as `bakeReflectionProbes()` (./reflection.ts) hands them to the renderer. */
export interface ReflectionProbeSet {
	/** The captures, packed into the layers of a 2D array. */
	readonly atlas: GPUTextureRef;
	/** Per probe drawn, its 6-texel probe-table record (see `ExtraMapCode.probeTable`). */
	readonly records: readonly Float32Array[];
	/** A black cube, the environment of lit materials where the scene has none, so they look reflections up. */
	readonly fallback: ResourceHandle<TextureData>;
}

let reflectionSupport: ((scene: SceneGraph, probes: readonly SceneNode[]) => ReflectionProbeSet | undefined) | undefined;

/** @internal Installed by `bakeReflectionProbes()`: the scene's baked probes among `probes`, if any. */
export function setReflectionSupport(fn: typeof reflectionSupport): void {
	reflectionSupport ??= fn;
}

/**
 * Lets `scene.background` be a texture: an equirectangular sky, a cube, or (with `scene.backgroundMapping =
 * 'screen'`) an image stretched over the view. Call once before rendering; colors work without it, and apps that
 * never call it leave the background shaders out of their bundle. `importThreeScene()` calls it for a texture background.
 * Sky and cube backgrounds sample like environment maps, with the code `useExtraMaps()` loads on demand: the first
 * frames show the clear color until it arrives, unless you await `useExtraMaps()` first.
 */
export function useBackgroundTextures(): void {
	backgroundSupport ??= (b) => {
		const pipes = new Map<string, GPUPipelineRef>();
		const identity = createMat4();
		const inv = createMat4();
		// A fullscreen triangle in the standard 32-byte vertex layout.
		const vb = b.createBuffer({ label: 'ather3d:backgroundTri', byteLength: 96, usage: 'vertex', initialData: new Float32Array([-1, -1, 0, 0, 0, 0, 0, 0, 3, -1, 0, 0, 0, 0, 0, 0, -1, 3, 0, 0, 0, 0, 0, 0]) });
		const ib = b.createBuffer({ label: 'ather3d:backgroundTriIdx', byteLength: 8, usage: 'index', initialData: new Uint16Array([0, 1, 2, 0]) });
		const refs: (GPUTextureRef | null)[] = new Array(MATERIAL_TEXTURE_SLOT_COUNT).fill(null);
		return {
			draw(scene, viewProj, mu) {
				const data = (scene.background as ResourceHandle<TextureData>).value;
				const tex = _uploadedTextures.get(data);
				if (!tex) return;
				const mode = data.cube ? 'cube' : scene.backgroundMapping === 'screen' ? 'screen' : 'sky';
				const slot = mode === 'screen' ? 0 : 23;
				let p = pipes.get(mode);
				if (!p) {
					// Sky and cube backgrounds sample like environment maps: until that code has loaded, the clear color shows.
					if (mode !== 'screen' && !extraMapsReady()) return;
					const label = `Background:${mode}`;
					p = b.createPipeline({
						label,
						shaderId: b.createShader({ label, ...createBackgroundShaders(mode) }),
						cullMode: 'none',
						depthWrite: false,
						depthTest: false,
						shadowPass: false,
						receiveShadows: false,
						materialTextures: [{ slot, glslName: slot ? 'u_envMapTex' : 'u_baseColorTex', fallback: 'white', ...(mode === 'cube' ? { cube: true } : {}) }],
					});
					pipes.set(mode, p);
				}
				b.bindPipeline(p);
				mu.fill(0, 0, MATERIAL_UNIFORM_FLOATS);
				mu[4] = data.format.endsWith('srgb') ? 0 : 1;
				mu[5] = scene.backgroundBlurriness;
				mu[50] = scene.backgroundIntensity;
				mu[51] = scene.backgroundRotation;
				packUVTransform(mu, MATERIAL_UNIFORM_FLOATS, scene.backgroundTransform ?? {});
				refs[slot] = tex;
				b.setMaterialUniforms(mu.subarray(0, MATERIAL_UNIFORM_FLOATS + (slot ? 0 : 8)), ...refs);
				refs[slot] = null;
				invertMat4(inv, viewProj);
				b.setObjectUniforms(inv, identity);
				b.bindGeometry(vb, ib, 'uint16');
				b.drawIndexed(3);
			},
			dispose() {
				for (const p of pipes.values()) b.destroyPipeline(p);
				b.destroyBuffer(vb);
				b.destroyBuffer(ib);
			},
		};
	};
}

/** Writes `t` at `mu[o]` as `u_uvTransforms`' 2 `vec4f`s: `[a, b, c, d]`, `[tx, ty, 0, 0]`. */
function packUVTransform(mu: Float32Array, o: number, t: TextureTransform): void {
	const r = t.rotation ?? 0;
	const c = Math.cos(r);
	const s = Math.sin(r);
	const sx = t.scale?.[0] ?? 1;
	const sy = t.scale?.[1] ?? 1;
	mu.set(t.matrix ?? [c * sx, s * sx, -s * sy, c * sy, t.offset?.[0] ?? 0, t.offset?.[1] ?? 0], o);
	mu[o + 6] = mu[o + 7] = 0;
}

/** Whether `m` mirrors what it draws (negative determinant), which reverses triangle winding. */
const isMirrored = (m: Mat4): boolean =>
	m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!) < 0;

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface FrameStats {
	readonly visitedNodes: number;
	readonly culledNodes: number;
	readonly shadowDrawCalls: number;
	readonly drawCalls: number;
	readonly triangles: number;
	readonly gpuBytes: number;
	/** Skinned or morphed meshes deformed on the GPU this frame. */
	readonly gpuDeformedMeshes: number;
	/** Skinned or morphed meshes deformed on the CPU this frame (headless backend, `meshDeformation: 'cpu'`, or past GPU limits). */
	readonly cpuDeformedMeshes: number;
}

export interface RendererOptions {
	readonly backend: GraphicsBackend;
	readonly shadowMapSize?: number;
	/** Ambient light used when the scene has no ambient or hemisphere lights (default `0.14`). */
	readonly ambientIntensity?: number;
	/** Default depth bias for directional-light shadows (default `0.0025`). */
	readonly shadowBias?: number;
	/**
	 * Shadow filtering: `basic` (1 tap), `pcf` (3×3, default), `pcf-soft` (5×5) or `vsm` (blurred variance
	 * shadow maps; call `useVSMShadows()` first). Can be changed later via `renderer.shadowType`.
	 */
	readonly shadowType?: ShadowType;
	/**
	 * Where skinned and morphed meshes are deformed: `'gpu'` (default) on the GPU when the backend
	 * supports it (WebGPU compute or WebGL 2 transform feedback), otherwise on the CPU; `'cpu'` always
	 * on the CPU. Can be changed later via `renderer.meshDeformation`.
	 */
	readonly meshDeformation?: 'gpu' | 'cpu';
}

interface UploadedGeometry {
	readonly vertexBuffer: GPUBufferRef;
	readonly indexBuffer: GPUBufferRef;
	readonly indexFormat: 'uint16' | 'uint32';
	/** `TEXCOORD_1..3` and `COLOR_0` buffers (null when the mesh lacks one). */
	readonly uvBuffers: readonly (GPUBufferRef | null)[];
	/** Zeros, bound for a UV set a material reads but the mesh lacks. */
	zeroUvBuffer: GPUBufferRef | null;
	/** White, bound for vertex colors a material reads but the mesh lacks. */
	whiteBuffer?: GPUBufferRef | null;
	/** Wide lines: each segment's ends' distances along the line (the fifth extra buffer of `segment-quads`). */
	readonly distBuffer?: GPUBufferRef | null;
	/** The geometries made from this one that have drawn (see `QuadGeometry`), released with it. */
	derived?: UploadedGeometry[];
	/** Destroys this geometry's buffers. */
	readonly destroy: () => void;
}

/**
 * @internal The geometry a mesh's points or wide lines draw from, made from its own (once, then kept): for wide and
 * dashed lines, each segment's ends as vertices of their own, with their distances; with `corners` (instanced
 * meshes), each point or segment once per quad corner. See ./primitives/wide-lines.ts and support.ts.
 */
export type QuadGeometry = (geom: GeometryData, corners: boolean) => GeometryData;
let _segmentGeometry: QuadGeometry | null = null;
let _pointCorners: ((geom: GeometryData) => GeometryData) | null = null;

/** Lines that draw as segment quads: wide or dashed ones (1-pixel solid lines draw as a line list). */
const wideLines = (mat: MaterialData): boolean => (mat.lineWidth ?? 1) !== 1 || mat.worldUnits === true || (mat.dashSize ?? 0) > 0;
/** What a mesh draws as quads: segments (wide and dashed lines) or points, once their code is registered. */
const quadsOf = (a: MeshAttachment): 'segments' | 'points' | null => {
	const t = a.geometry.value.topology;
	return t === 'lines' && _segmentGeometry && wideLines(a.material.value) ? 'segments' : t === 'points' && _pointCorners ? 'points' : null;
};
/** Whether a mesh's quads have their corners as vertices: an instanced mesh's points or segments, in one draw. */
const cornersOf = (a: MeshAttachment): boolean => quadsOf(a) !== null && instanceCountOf(a) > 1;

function slotTextureByKey(m: MaterialData, key: string): ResourceHandle<TextureData> | undefined {
	return (m as unknown as Record<string, ResourceHandle<TextureData> | undefined>)[key];
}

/** The texture a material holds in a slot, falling back to `sceneEnv` for `'envMap'` on lit materials. */
function slotTexture(
	m: MaterialData,
	slot: MaterialTextureSlot,
	def?: ShadingModelDef,
	sceneEnv?: ResourceHandle<TextureData> | null,
): ResourceHandle<TextureData> | undefined {
	const direct = slotTextureByKey(m, materialTextureKey(slot));
	if (direct || slot !== 'envMap' || !def?.lit || !sceneEnv || m.envMapIntensity === 0) return direct;
	return sceneEnv;
}

interface MaterialDrawPlan {
	readonly pipeline: GPUPipelineRef;
	readonly transforms: readonly TextureTransform[];
	/** Bit k: reads `TEXCOORD_k` (k = 1..3). */
	readonly uvSets: number;
	readonly def: ShadingModelDef;
	/** The shader blends local light probes, so each draw passes the ones near it in the object uniforms. */
	readonly localProbes?: boolean;
	/** The shader blends reflection probes into its environment lookups: each draw passes the ones near it too. */
	readonly reflections?: boolean;
	/** Lines drawn as a quad a segment (`segment-quads`), from their segment geometry (see `QuadGeometry`). */
	readonly segments?: boolean;
	/** Points or segments whose quads' corners are vertices: an instanced mesh in one draw. */
	readonly corners?: boolean;
}

/** How a material plan draws, past its material: the probes the scene has, and whether it draws into a capture. */
interface PlanOptions {
	readonly probe?: boolean;
	readonly localProbes?: boolean;
	readonly reflections?: boolean;
	/** Linear HDR output into a target of this format (a reflection-probe capture or HDR render target), or `srgb`: tone-mapped linear color for an 8-bit render target, which encodes it. */
	readonly hdr?: 'rgba16float' | 'rgba8unorm' | 'srgb' | undefined;
	/** Explicit color attachment format when rendering into an offscreen `RenderTarget`. */
	readonly colorTarget?: 'rgba16float' | 'rgba8unorm' | 'rgba8unorm-srgb' | undefined;
	/** The geometry's `topology`, past triangles. */
	readonly topology?: 'lines' | 'points' | 'sprite' | undefined;
	/** Points and segments with their quads' corners as vertices (instanced meshes, see `cornersOf`). */
	readonly corners?: boolean;
}

interface CpuDeformScratch {
	readonly positions: Float32Array;
	readonly normals: Float32Array;
	readonly interleaved: Float32Array;
}

interface DeformedBufferEntry {
	readonly geometry: GeometryData;
	readonly vertexBuffer: GPUBufferRef;
	/** Morphed vertex colors, for a mesh whose morph targets have colors: the buffer, and the weights it holds. */
	colors?: MorphedColors;
	/** Allocated the first time this mesh is deformed on the CPU. */
	cpu: CpuDeformScratch | null;
	jointMatrices: Float32Array;
	bounds: AABB;
	/** Last frame this mesh was drawn; entries not drawn in the current frame are freed. */
	frame: number;
}

/**
 * @internal GPU mesh deformer for one backend, made by the factory `useMeshDeformation()` registers.
 * It writes the same interleaved vertex layout (position, normal, uv) the CPU path uploads.
 */
export interface GpuMeshDeformer {
	/**
	 * Records the morph + skin deformation of `node`'s mesh from `base` (its uploaded vertex buffer)
	 * into `out`, and writes conservative local-space bounds of the result into `bounds`. Returns
	 * `false`, recording nothing, when this mesh has to be deformed on the CPU instead.
	 */
	deform(
		node: SceneNode,
		geometry: GeometryData,
		base: GPUBufferRef,
		morphWeights: Float32Array | undefined,
		skin: SkeletonData | undefined,
		meshWorldMatrix: Mat4,
		out: GPUBufferRef,
		bounds: AABB,
	): boolean;
	/** Submits the recorded work. Called once per frame after every `deform`, before any render pass. */
	flush(): void;
	/** Frees what `deform` allocated for `node`. */
	release(node: SceneNode): void;
	dispose(): void;
}

/** @internal Makes a GPU deformer for `backend`, or returns `null` when it can't deform on the GPU. */
export type GpuMeshDeformerFactory = (backend: GraphicsBackend) => GpuMeshDeformer | null;

/** Morph + skinning deformer. Registered by `useMeshDeformation()` in `ather3d/animation`, so apps without animation don't bundle it. */
let _meshDeformer: typeof deformGeometry | null = null;

/** Local bounds that hold a sprite's quad (`bounds`) however it turns to face the camera, under `world`. */
let _spriteBounds: ((bounds: AABB, world: Mat4) => AABB) | null = null;
/**
 * @internal Lets the renderer draw points and sprites: their vertex code, the bounds that hold a sprite's quad
 * turned to face the camera, and the geometry instanced points draw from (`usePrimitives()` in `ather3d/primitives`
 * passes them).
 */
export function registerPrimitives(
	vertex: { readonly points: PrimitiveVertexCode; readonly sprite: PrimitiveVertexCode },
	spriteBounds: (bounds: AABB, world: Mat4) => AABB,
	pointCorners: (geom: GeometryData) => GeometryData,
): void {
	registerPrimitiveVertex(vertex);
	_spriteBounds = spriteBounds;
	_pointCorners = pointCorners;
}
/** @internal Lets the renderer draw wide and dashed lines: their vertex code and segment geometry (`useWideLines()`). */
export function registerWideLines(vertex: PrimitiveVertexCode, segments: QuadGeometry): void {
	registerPrimitiveVertex({ lines: vertex });
	_segmentGeometry = segments;
}
let _gpuDeformerFactory: GpuMeshDeformerFactory | null = null;
/** @internal A mesh's morphed vertex colors: their GPU buffer, the floats in it, and the weights they are for. */
export interface MorphedColors {
	readonly buffer: GPUBufferRef;
	readonly data: Float32Array;
	weights: Float32Array;
}
/** @internal Brings a mesh's morphed vertex colors up to date in their own buffer (made on first use), when its weights changed. */
export type ColorMorpher = (backend: GraphicsBackend, entry: { colors?: MorphedColors }, geometry: GeometryData, weights: Float32Array) => void;
/** Registered with the deformer by `ather3d/animation`, so apps that never morph colors don't carry it. */
let _colorMorpher: ColorMorpher | null = null;
let _warnedNoDeformer = false;
const _warnedEffects = new Set<string>();
/** Warns once when something is `on` that the effect `fx` draws, and `use()` hasn't installed it. */
function needsEffect(on: unknown, fx: 'fog' | 'clip' | 'tone', use: string): void {
	if (on && !_warnedEffects.has(fx) && !effects.some((e) => e[fx])) _warnedEffects.add(fx), console.warn(`ather3d: ${fx === 'fog' ? 'scene.fog' : fx === 'clip' ? 'clipping planes' : 'tone mapping options'} need ${use}() from 'ather3d/shading'`);
}

/** @internal Called by `useMeshDeformation()` in `ather3d/animation`. */
export function registerMeshDeformer(deformer: typeof deformGeometry, gpu?: GpuMeshDeformerFactory, colors?: typeof _colorMorpher): void {
	_meshDeformer = deformer;
	if (gpu) _gpuDeformerFactory = gpu;
	if (colors) _colorMorpher = colors;
}

const _uploadedGeometries = new WeakMap<GeometryData, UploadedGeometry>();
const _uploadedTextures = new WeakMap<TextureData, GPUTextureRef>();

function packInterleaved(
	positions: Float32Array,
	normals: Float32Array,
	uvs: Float32Array | undefined,
	out: Float32Array,
): Float32Array {
	const vertCount = Math.floor(positions.length / 3);
	for (let i = 0; i < vertCount; i++) {
		const o = i * 8;
		const p = i * 3;
		out[o] = positions[p] ?? 0;
		out[o + 1] = positions[p + 1] ?? 0;
		out[o + 2] = positions[p + 2] ?? 0;
		out[o + 3] = normals[p] ?? 0;
		out[o + 4] = normals[p + 1] ?? 1;
		out[o + 5] = normals[p + 2] ?? 0;
		if (uvs) {
			const u = i * 2;
			out[o + 6] = uvs[u] ?? 0;
			out[o + 7] = uvs[u + 1] ?? 0;
		}
	}
	return out;
}

function interleaveVertices(geometry: GeometryData): Float32Array {
	const vertCount = Math.floor(geometry.positions.length / 3);
	return packInterleaved(geometry.positions, geometry.normals, geometry.uvs, new Float32Array(vertCount * 8));
}

export class Renderer implements Disposable {
	readonly backend: GraphicsBackend;
	/** Shadow filtering used from the next frame on. */
	shadowType: ShadowType;
	/** Where skinned and morphed meshes are deformed from the next frame on (see `RendererOptions.meshDeformation`). */
	meshDeformation: 'gpu' | 'cpu';
	/** The tone-mapping curve (default `'aces'`; the others need `useToneMapping()` from `ather3d/shading`). */
	declare toneMapping?: ToneMapping;
	/** Exposure, multiplied in before tone mapping (default `1`; needs `useToneMapping()`). */
	declare toneMappingExposure?: number;
	/** World-space clipping planes for every material, up to 6 (needs `useClippingPlanes()`); they don't clip shadows. */
	declare clippingPlanes?: readonly ClipPlane[];
	/** `undefined` until the first GPU deformation is attempted; `null` when the backend can't deform on the GPU. */
	private _gpuDeformer: GpuMeshDeformer | null | undefined = undefined;
	private _gpuDeformed = 0;
	private _cpuDeformed = 0;
	private _shadowMap: GPUTextureRef | null = null;
	/** Shared shadow depth pipelines: back faces only, and both faces (for double-sided meshes). */
	private _shadowPipelines: readonly [GPUPipelineRef, GPUPipelineRef, GPUPipelineRef] | null = null;
	private _vsm: VSMResources | null = null;
	private _background: BackgroundResources | null = null;
	private _warnedBackground = false;
	private _warnedPrimitives = false;
	private _warnedWideLines = false;
	private _warnedVSM = false;
	private readonly _pipelineCache = new Map<string, GPUPipelineRef>();
	private readonly _shaderCache = new Map<string, number>();
	private readonly _instanceBuffers = new Map<Float32Array, GPUBufferRef>();
	private readonly _deformedBuffers = new Map<SceneNode, DeformedBufferEntry>();
	private _frameNumber = 0;
	private _disposed = false;
	private readonly _shadowMapSize: number;
	private _shadowAtlasCols = 1;
	private _shadowAtlasRows = 1;
	private _shadowAtlasW: number;
	private _shadowAtlasH: number;
	private _shadowTileSize: number;
	private readonly _ambientIntensity: number;
	private readonly _shadowBias: number;

	private readonly _proj = createMat4();
	private readonly _view = createMat4();
	private readonly _viewProj = createMat4();
	private readonly _lightProj = createMat4();
	private readonly _lightView = createMat4();
	private readonly _lightVP = createMat4();
	private readonly _normalMat = createMat4();
	private readonly _frameUniforms = new Float32Array(FRAME_LAYOUT.size);
	private readonly _matUniforms = new Float32Array(MATERIAL_UNIFORM_FLOATS + MATERIAL_TEXTURE_SLOT_COUNT * 8 + MAX_CLIP_PLANES * 4);
	private readonly _matTexRefs: Array<GPUTextureRef | null> = new Array(MATERIAL_TEXTURE_SLOT_COUNT).fill(null);
	private _warnedTexLimit = false;
	private readonly _customKeyBySpec = new WeakMap<CustomShaderSpec, string>();
	private readonly _customIdBySource = new Map<string, number>();
	private readonly _frustum = new Frustum();
	private readonly _worldAABB: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
	/** Shader keys whose shader blends reflection probes. */
	private readonly _reflectShaders = new Set<string>();
	/** The backend's `recoveryCount` when GPU-made textures were last restored. */
	private _recoveries = 0;
	/**
	 * @internal While `bakeReflectionProbes()` captures a probe: the cube face drawn into instead of the canvas, in
	 * linear HDR with alpha 0 where nothing was drawn, leaving reflection probes and the background out; `flip`: the
	 * camera mirrors, so faces wind the other way.
	 */
	_target:
		| {
				readonly pass: Partial<RenderPassDescriptor>;
				readonly flip: boolean;
				readonly flipProjY?: boolean;
				/** `rgba8unorm-srgb`: a render target's tone-mapped color, which the texture encodes; otherwise linear HDR. */
				readonly format?: 'rgba16float' | 'rgba8unorm' | 'rgba8unorm-srgb';
				/** Draw `scene.background` texture into this target when set (false for reflection-probe captures). */
				readonly keepBg?: boolean;
				/** Optional custom projection matrix (for WebXR eye views). */
				readonly projection?: Mat4;
				/** Another view of the frame just drawn (an XR eye): its deformed meshes and shadow maps are reused. */
				readonly again?: boolean;
		  }
		| undefined;

	constructor(options: RendererOptions) {
		this.backend = options.backend;
		this._shadowMapSize = options.shadowMapSize ?? 1024;
		this._shadowAtlasW = this._shadowMapSize;
		this._shadowAtlasH = this._shadowMapSize;
		this._shadowTileSize = this._shadowMapSize;
		this._ambientIntensity = options.ambientIntensity ?? 0.14;
		this._shadowBias = options.shadowBias ?? 0.0025;
		this.shadowType = options.shadowType ?? 'pcf';
		this.meshDeformation = options.meshDeformation ?? 'gpu';
	}

	private _ensureShadowAtlas(neededTiles: number): void {
		if (neededTiles <= 1 || this._shadowAtlasCols > 1) return;
		const tile = Math.max(256, Math.floor(this._shadowMapSize / 2));
		const cols = 4;
		const rows = 2;
		const w = tile * cols;
		const h = tile * rows;
		if (this._shadowMap) this.backend.destroyTexture(this._shadowMap);
		this._disposeVSM();
		this._shadowMap = this.backend.createTexture({
			label: 'ShadowAtlas',
			width: w,
			height: h,
			format: 'depth32float',
			usage: 'shadow-map',
		});
		this._shadowAtlasCols = cols;
		this._shadowAtlasRows = rows;
		this._shadowTileSize = tile;
		this._shadowAtlasW = w;
		this._shadowAtlasH = h;
	}

	/** Creates the VSM resources at the atlas size, or returns `false` (warning once) when VSM can't run. */
	private _ensureVSM(): boolean {
		if (!this._vsm && vsmSupport && this.backend.floatRenderTargets !== false) {
			this._vsm = vsmSupport.create(this.backend, this._shadowAtlasW, this._shadowAtlasH);
		}
		if (!this._vsm && !this._warnedVSM) {
			this._warnedVSM = true;
			console.warn("ather3d: 'vsm' shadows need useVSMShadows() and EXT_color_buffer_float; using 'pcf-soft'.");
		}
		return this._vsm !== null;
	}

	private _disposeVSM(): void {
		this._vsm?.dispose();
		this._vsm = null;
	}

	get cachedPipelineCount(): number {
		return this._pipelineCache.size;
	}

	async init(): Promise<void> {
		await this.backend.init();
		const shadowGlsl = compileShadowToGLSL300();
		const shadowShaderId = this.backend.createShader({
			label: 'ShadowDepth',
			wgsl: compileShadowToWGSL(),
			glslVertex: shadowGlsl.vertex,
			glslFragment: shadowGlsl.fragment,
		});
		this._shadowMap = this.backend.createTexture({
			label: 'DirectionalShadowMap',
			width: this._shadowMapSize,
			height: this._shadowMapSize,
			format: 'depth32float',
			usage: 'shadow-map',
		});
		const shadowPipe = (cullMode: 'front' | 'none' | 'back'): GPUPipelineRef =>
			this.backend.createPipeline({ label: 'ShadowDepthPipeline', shaderId: shadowShaderId, cullMode, depthWrite: true, shadowPass: true });
		// Back faces; both faces (double-sided); back faces of a mirrored mesh, whose winding is reversed.
		this._shadowPipelines = [shadowPipe('front'), shadowPipe('none'), shadowPipe('back')];
		// Pre-warm default opaque PBR pipeline for fast first frame
		this._buildMaterialPlan(
			{ baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.5, castsShadow: true },
			true,
			true,
		);
	}

	private _effectiveAlphaMode(mat: MaterialData): 'opaque' | 'mask' | 'blend' {
		if (mat.alphaMode !== undefined) return mat.alphaMode;
		if ((mat.shading ?? 'pbr') === 'physical' && (mat.transmission ?? 0) > 0) return 'blend';
		return 'opaque';
	}

	/**
	 * Short cache key for a custom shader, derived from its source rather than its `key`
	 * label, so two different shaders that share a label never share a pipeline.
	 * Computed once per spec object.
	 */
	private _customShaderKey(spec: CustomShaderSpec): string {
		let key = this._customKeyBySpec.get(spec);
		if (key === undefined) {
			const source =
				spec.kind === 'raw' ? `raw\0${spec.wgsl}\0${spec.glslVertex}\0${spec.glslFragment}` : `graph\0${JSON.stringify(spec.color)}`;
			let id = this._customIdBySource.get(source);
			if (id === undefined) {
				id = this._customIdBySource.size;
				this._customIdBySource.set(source, id);
			}
			key = `c${id}`;
			this._customKeyBySpec.set(spec, key);
		}
		return key;
	}

	private _buildMaterialPlan(
		mat: MaterialData,
		receiveShadows: boolean,
		reverseZ: boolean,
		vsm?: VSMShaders,
		sceneEnv: ResourceHandle<TextureData> | null = null,
		caster?: 'depth' | 'moments',
		mirrored = false,
		{ probe = false, localProbes = false, reflections = false, hdr, colorTarget, topology, corners: cornerOption = false }: PlanOptions = {},
	): MaterialDrawPlan {
		const quad = topology === 'points' || topology === 'sprite' ? topology : undefined;
		// Wide lines need useWideLines(); without it they draw a pixel wide (the cull loop warns).
		const wide = topology === 'lines' && wideLines(mat) && !!_segmentGeometry;
		const primitive = quad ?? (wide ? 'lines' : undefined);
		const corners = cornerOption && (wide || topology === 'points');
		const shading = mat.shading ?? 'pbr';
		const def = getShadingModel(shading);
		const customSpec = shading === 'custom' ? mat.customShader : undefined;
		const customKey = customSpec ? this._customShaderKey(customSpec) : '';
		const doubleSided = mat.doubleSided === true || mat.clipCaps === true;
		const alphaMode = this._effectiveAlphaMode(mat);
		const usesShadows = receiveShadows && def.lit;
		const envCombine = shading === 'unlit' || shading === 'lambert' || shading === 'phong' ? mat.envMapCombine ?? (mat.envMapMode === 'refraction' ? 'multiply' : undefined) : undefined;
		const envRefraction = !!envCombine && mat.envMapMode === 'refraction';
		const objectSpaceNormals = mat.normalMapType === 'object';
		const lightProbe = probe && def.lit && !caster && customSpec?.kind !== 'raw';
		// Vertex colors tint the base color in the main pass (shadows, as in Three.js, ignore them).
		const vertexColors = mat.vertexColors === true && !caster && customSpec?.kind !== 'raw';
		const local = lightProbe && localProbes;
		// WebGPU and WebGL 2 guarantee 16 sampled textures per fragment stage (1 reserved for shadowMap when active).
		const maxDeclared = usesShadows ? 15 : 16;

		const bindings: MaterialTextureBinding[] = [];
		const declaredSlots: PipelineTextureSlot[] = [];
		const leaderByTexture = new Map<TextureData, { slot: MaterialTextureSlot; index: number }>();
		const transforms: TextureTransform[] = [];
		const transformIndexByKey = new Map<string, number>();
		const slotKeyParts: string[] = [];
		let uvSets = 0;

		for (const meta of textureSlotsOf(def)) {
			// A shadow caster samples only what shapes its silhouette.
			if (caster && meta.slot !== 'displacement' && !(alphaMode === 'mask' && (meta.slot === 'baseColor' || meta.slot === 'alpha'))) continue;
			// Unlit and Lambert read a specular map only as the environment's weight.
			if (meta.slot === 'specular' && !envCombine && (shading === 'unlit' || shading === 'lambert')) continue;
			const handle = slotTexture(mat, meta.slot, def, sceneEnv);
			if (!handle || !slotAllowedForModel(meta.slot, def)) continue;
			const texData = handle.value;
			// Only environment maps sample cube textures.
			const cube = !!texData.cube;
			if (cube && meta.slot !== 'envMap') continue;
			const existingLeader = leaderByTexture.get(texData);
			if (!existingLeader && declaredSlots.length >= maxDeclared) {
				if (!this._warnedTexLimit) {
					this._warnedTexLimit = true;
					console.warn(
						`ather3d: material exceeds the 16-texture fragment stage limit; skipping extra texture slot "${meta.slot}" and using its factor.`,
					);
				}
				continue;
			}
			if (!existingLeader) {
				leaderByTexture.set(texData, { slot: meta.slot, index: meta.index });
				declaredSlots.push({ slot: meta.index, glslName: `u_${meta.slot}Tex`, fallback: meta.fallback ?? 'white', ...(cube ? { cube } : {}) });
			}

			const xf = mat.textureTransforms?.[meta.slot];
			const tc = xf?.texCoord;
			const uvSet = tc === 1 || tc === 2 || tc === 3 ? tc : 0;
			uvSets |= (1 << uvSet) & 14;
			let uvTransform: number | undefined;
			if (xf && (xf.offset !== undefined || xf.rotation !== undefined || xf.scale !== undefined || xf.matrix !== undefined)) {
				const xfKey = xf.matrix ? `m${xf.matrix.join(',')}` : `${xf.offset?.[0] ?? 0},${xf.offset?.[1] ?? 0},${xf.rotation ?? 0},${xf.scale?.[0] ?? 1},${xf.scale?.[1] ?? 1}`;
				uvTransform = transformIndexByKey.get(xfKey);
				if (uvTransform === undefined) {
					uvTransform = transforms.length;
					transforms.push(xf);
					transformIndexByKey.set(xfKey, uvTransform);
				}
			}

			bindings.push({
				slot: meta.slot,
				...(existingLeader ? { sampleFrom: existingLeader.slot } : {}),
				...(uvSet ? { uvSet } : {}),
				...(uvTransform !== undefined ? { uvTransform } : {}),
				...(cube ? { cube } : {}),
			});
			slotKeyParts.push(`${meta.index}:${existingLeader ? existingLeader.index : ''}:${uvSet}:${uvTransform ?? ''}${cube ? 'c' : ''}`);
		}

		// Reflection probes wrap the environment lookup, so only materials with an environment can blend them.
		const reflect = reflections && !caster && customSpec?.kind !== 'raw' && bindings.some((b) => b.slot === 'envMap');
		const output = caster ? undefined : hdr;
		// Fog, clipping planes and tone mapping, when installed: their part of the key and the graph.
		let fxKey = '';
		const fxGraph: Partial<MaterialGraph> = {};
		needsEffect(mat.clippingPlanes?.length, 'clip', 'useClippingPlanes');
		needsEffect(mat.toneMapped === false, 'tone', 'useToneMapping');
		if (customSpec?.kind !== 'raw') for (const e of effects) {
			const d = e.draw(mat, !!caster, !!output && output !== 'srgb');
			if (d) (fxKey += d[0]), Object.assign(fxGraph, d[1]);
		}
		const pipeColorTarget = caster ? (caster === 'moments' ? ('rg16float' as const) : undefined) : colorTarget;
		if (vertexColors) uvSets |= 16;
		const key = `${topology ? `${topology}${wide ? 'w' : ''}${corners ? 'c' : ''}|` : ''}${vertexColors ? 'vc|' : ''}${caster ? `caster:${caster}|` : ''}${shading}|${customKey}|${doubleSided ? 'ds' : 'ccw'}|${alphaMode}|${usesShadows ? (vsm ? 'vsm' : 'sh') : 'ns'}|${reverseZ ? 'rz' : 'sz'}|u${transforms.length}|${envCombine ?? ''}${envRefraction ? 'r' : ''}${objectSpaceNormals ? 'os' : ''}${lightProbe ? (local ? 'lpl' : 'lp') : ''}${reflect ? 'rp' : ''}${output ? `hdr${output}` : ''}${fxKey}${mat.depthTest === false ? 'nd' : ''}${mat.depthWrite === undefined ? '' : mat.depthWrite ? 'dw' : 'nw'}|${slotKeyParts.join(',')}`;
		const pipeKey = mirrored ? `${key}|m` : key;

		let pipeline = this._pipelineCache.get(pipeKey);
		if (!pipeline) {
			let shaderId = this._shaderCache.get(key);
			if (shaderId !== undefined) {
				// A mirrored mesh's pipeline differs only in winding: reuse the shader.
			} else if (customSpec?.kind === 'raw') {
				shaderId = this.backend.createShader({
					label: `Custom:${customSpec.key}`,
					wgsl: customSpec.wgsl,
					glslVertex: customSpec.glslVertex,
					glslFragment: customSpec.glslFragment,
				});
			} else if (caster) {
				const graph: MaterialGraph = {
					...createStandardPBRMaterial({ label: `caster:${key}`, textures: bindings, uvTransformCount: transforms.length, alphaMode }),
					shadingModel: shading,
					...(primitive ? { primitive } : {}),
					...fxGraph,
				};
				const glsl = compileShadowCasterToGLSL300(graph, caster === 'moments');
				shaderId = this.backend.createShader({ label: `caster:${key}`, wgsl: compileShadowCasterToWGSL(graph, caster === 'moments'), glslVertex: glsl.vertex, glslFragment: glsl.fragment });
			} else {
				const baseGraph = createStandardPBRMaterial({
					label: `${shading}:${key}`,
					receiveShadows: usesShadows,
					textures: bindings,
					uvTransformCount: transforms.length,
					alphaMode,
				});
				const graph: MaterialGraph = {
					...baseGraph,
					shadingModel: shading,
					...(customSpec?.kind === 'graph' ? { customColor: customSpec.color } : {}),
					...(envCombine ? { envCombine, envRefraction } : {}),
					...(objectSpaceNormals ? { objectSpaceNormals } : {}),
					...(lightProbe ? { lightProbe, ...(local ? { localProbes: true } : {}) } : {}),
					...(reflect ? { reflectionProbes: true } : {}),
					...(output ? { hdrOutput: output } : {}),
					...fxGraph,
					...(doubleSided ? { doubleSided } : {}),
					...(vertexColors ? { vertexColors } : {}),
					...(primitive ? { primitive } : {}),
				};
				const glsl = compileToGLSL300(graph, vsm);
				const wgsl = compileToWGSL(graph, vsm);
				// The model may not look the environment up at all (Lambert): then it has no reflections to blend.
				if (wgsl.includes('var reflTex')) this._reflectShaders.add(key);
				shaderId = this.backend.createShader({
					label: `${shading}:${key}`,
					wgsl,
					glslVertex: glsl.vertex,
					glslFragment: glsl.fragment,
				});
			}
			this._shaderCache.set(key, shaderId);
			const winding = mirrored ? { frontFace: 'cw' as const } : {};
			const assembly = {
				...(topology === 'lines' ? { topology: wide ? ('segment-quads' as const) : ('line-list' as const) } : topology === 'points' ? { topology: 'point-quads' as const } : {}),
				...(corners ? { quadCorners: true } : {}),
			};

			pipeline = this.backend.createPipeline(caster ? {
				label: `Pipeline:${pipeKey}`,
				shaderId,
				...winding,
				// As the shadow pass draws back faces, double-sided casters draw both (Three.js's shadowSide). Quads face the light.
				cullMode: doubleSided || primitive ? 'none' : 'front',
				...assembly,
				depthWrite: true,
				shadowPass: true,
				shadowMaterial: true,
				materialTextures: declaredSlots,
				uvSets,
				...(caster === 'moments' ? { colorTarget: 'rg16float' as const } : {}),
			} : {
				label: `Pipeline:${pipeKey}`,
				shaderId,
				...winding,
				// Quads always face the camera, whatever the mesh's winding.
				cullMode: doubleSided || primitive ? 'none' : 'back',
				...assembly,
				depthWrite: mat.depthWrite ?? alphaMode !== 'blend',
				...(mat.depthTest === false ? { depthTest: false } : {}),
				shadowPass: false,
				alphaBlend: alphaMode === 'blend',
				reverseZ,
				materialTextures: declaredSlots,
				uvSets,
				receiveShadows: usesShadows,
				...(local ? { localProbes: true } : {}),
				...(this._reflectShaders.has(key) ? { reflectionProbes: true } : {}),
				...(pipeColorTarget ? { colorTarget: pipeColorTarget } : {}),
			});
			this._pipelineCache.set(pipeKey, pipeline);
		}
		return {
			pipeline,
			transforms,
			uvSets,
			def,
			...(local ? { localProbes: true } : {}),
			...(this._reflectShaders.has(key) ? { reflections: true } : {}),
			...(wide ? { segments: true } : {}),
			...(corners ? { corners: true } : {}),
		};
	}

	/**
	 * The shadow-pass plan for a mesh whose shadow differs from its mesh's shape: an alpha-tested (`mask`)
	 * material, or a displacement map (once the extra-map code has loaded). `null` for every other mesh, which the shared depth
	 * pipeline draws. Custom shaders keep the shared pipeline. Lines and points always have their own.
	 */
	private _casterPlan(mat: MaterialData, moments: boolean, sceneEnv: ResourceHandle<TextureData> | null, mirrored: boolean, topology?: 'lines' | 'points', corners = false): MaterialDrawPlan | null {
		if (topology) return this._buildMaterialPlan(mat, false, false, undefined, sceneEnv, moments ? 'moments' : 'depth', mirrored, { topology, corners });
		const shading = mat.shading ?? 'pbr';
		if (shading === 'custom') return null;
		const mask = this._effectiveAlphaMode(mat) === 'mask';
		if (!mask && !effects.some((e) => e.draw(mat, true, false)) && !(mat.displacementTexture && slotAllowedForModel('displacement', getShadingModel(shading)))) return null;
		return this._buildMaterialPlan(mat, false, false, undefined, sceneEnv, moments ? 'moments' : 'depth', mirrored);
	}

	/** Uploads a material's uniforms (with `transforms` as its UV-transform list) and textures for the next draws. */
	private _setMaterial(scene: SceneGraph, mat: MaterialData, def: ShadingModelDef, transforms: readonly TextureTransform[], sceneEnv: ResourceHandle<TextureData> | null, lines = false): void {
		const mu = this._matUniforms;
		mu[0] = mat.baseColor[0];
		mu[1] = mat.baseColor[1];
		mu[2] = mat.baseColor[2];
		mu[3] = mat.baseColor[3];
		mu[4] = mat.metallic;
		mu[5] = mat.roughness;
		mu[6] = mat.ior ?? 1.5;
		mu[7] = mat.transmission ?? 0;
		mu[8] = mat.emissiveFactor?.[0] ?? 0;
		mu[9] = mat.emissiveFactor?.[1] ?? 0;
		mu[10] = mat.emissiveFactor?.[2] ?? 0;
		mu[11] = mat.alphaCutoff ?? 0.5;
		mu[12] = mat.specularColor?.[0] ?? 1;
		mu[13] = mat.specularColor?.[1] ?? 1;
		mu[14] = mat.specularColor?.[2] ?? 1;
		mu[15] = mat.shininess ?? 32;
		mu[24] = mat.toonSteps ?? 4;
		mu[25] = mat.rimStrength ?? 0;
		mu[27] = mat.normalScale ?? 1;
		mu[28] = mat.customParams?.[0] ?? 0;
		mu[29] = mat.customParams?.[1] ?? 0;
		mu[30] = mat.customParams?.[2] ?? 0;
		mu[31] = mat.customParams?.[3] ?? 0;
		mu[32] = mat.occlusionStrength ?? 1;
		mu[33] = mat.normalSignY ?? 1;
		mu[46] = mat.lightMapIntensity ?? 1;
		mu[47] = mat.bumpScale ?? 1;
		mu[48] = mat.displacementScale ?? 1;
		mu[49] = mat.displacementBias ?? 0;
		const usesSceneEnv = !mat.envMapTexture && def.lit && sceneEnv !== null;
		mu[50] = (mat.envMapIntensity ?? 1) * (usesSceneEnv ? scene.environmentIntensity : 1);
		mu[51] = (mat.envMapRotation ?? 0) + (usesSceneEnv ? scene.environmentRotation : 0);
		mu[52] = mat.envMapReflectivity ?? 1;
		mu[53] = mat.envMapRefractionRatio ?? 0.98;
		// Points' size, its sign whether they (and sprites) shrink with distance; lines' width, positive in world units; sprites' rotation.
		mu[54] = lines ? (mat.lineWidth ?? 1) * (mat.worldUnits ? 1 : -1) : (mat.pointSize ?? 1) * (mat.sizeAttenuation === false ? -1 : 1);
		mu[55] = mat.rotation ?? 0;
		mu[56] = mat.dashSize ?? 0;
		mu[57] = mat.gapSize ?? 1;
		mu[58] = mat.dashScale ?? 1;
		mu[59] = mat.dashOffset ?? 0;
		packModelUniforms(def, mat, mu);

		for (let ti = 0; ti < transforms.length; ti++) packUVTransform(mu, MATERIAL_UNIFORM_FLOATS + ti * 8, transforms[ti]!);
		let end = MATERIAL_UNIFORM_FLOATS + transforms.length * 8;
		for (const e of effects) end = e.pack?.(mat, mu, end) ?? end;

		const texRefs = this._matTexRefs;
		texRefs.fill(null);
		for (const meta of textureSlotsOf(def)) {
			const h = slotTexture(mat, meta.slot, def, sceneEnv);
			if (h) texRefs[meta.index] = _uploadedTextures.get(h.value) ?? null;
		}
		this.backend.setMaterialUniforms(mu.subarray(0, end), ...texRefs);
	}

	/**
	 * The geometry a mesh draws from: its own, or one made from it (uploaded the first time, released with it) for
	 * wide and dashed lines and instanced points (see `QuadGeometry`). The deformer deforms that one.
	 */
	private _drawn(attachment: MeshAttachment): GeometryData {
		const geom = attachment.geometry.value;
		const quads = quadsOf(attachment);
		const corners = quads !== null && instanceCountOf(attachment) > 1;
		const drawn = quads === 'segments' ? _segmentGeometry!(geom, corners) : corners ? _pointCorners!(geom) : geom;
		if (drawn !== geom && !_uploadedGeometries.has(drawn)) {
			const owner = _uploadedGeometries.get(geom);
			if (!owner) return geom;
			(owner.derived ??= []).push(geometryBuffers(this.backend, 'ather3d:quads', drawn, true));
		}
		return drawn;
	}

	/**
	 * Binds a mesh's geometry for `plan` (none: the shared shadow pipeline, which reads only positions, or `noExtras`)
	 * and draws it: its indices once an instance; points and segments a quad's 6 indices once each, or, with their
	 * quads' corners as vertices (instanced meshes), all their quads once an instance.
	 */
	private _drawGeometry(node: SceneNode, attachment: MeshAttachment, plan: MaterialDrawPlan | null, instanceCount: number, deformed: ReadonlyMap<SceneNode, DeformedBufferEntry>, noExtras = false): void {
		const geom = this._drawn(attachment);
		const uploaded = _uploadedGeometries.get(geom);
		const instBuf = attachment.instances ? this._getOrCreateInstanceBuffer(attachment.instances) : null;
		const d = deformed.get(node);
		if (uploaded) {
			const vBuf = d?.vertexBuffer ?? uploaded.vertexBuffer;
			const extras: (GPUBufferRef | null)[] = noExtras || !plan ? [] : this._uvBuffersFor(uploaded, geom, plan.uvSets, d?.colors?.buffer);
			if (plan?.segments) extras[4] = uploaded.distBuffer ?? null;
			this.backend.bindGeometry(vBuf, uploaded.indexBuffer, uploaded.indexFormat, instBuf, ...extras);
		}
		if (plan?.corners) this.backend.drawIndexed(geom.indices.length, instanceCount);
		else if (plan?.segments) this.backend.drawIndexed(6, geom.positions.length / 6);
		else if (geom.topology === 'points') this.backend.drawIndexed(6, geom.indices.length);
		else this.backend.drawIndexed(geom.indices.length, instanceCount);
	}

	/**
	 * The mesh's extra UV and color buffers (its morphed colors, if any), with a zero buffer for a UV set and a
	 * white one for colors the pipeline reads but the mesh lacks.
	 */
	private _uvBuffersFor(uploaded: UploadedGeometry, geom: GeometryData, uvSets: number, colors?: GPUBufferRef): (GPUBufferRef | null)[] {
		return uploaded.uvBuffers.map((b, k) => {
			if (k === 3 && colors) return colors;
			if (b || !(uvSets & (2 << k))) return b;
			const vc = Math.max(1, Math.floor(geom.positions.length / 3));
			if (k === 3)
				return (uploaded.whiteBuffer ??= this.backend.createBuffer({ label: 'ather3d:whiteColors', byteLength: vc * 16, usage: 'vertex', initialData: new Float32Array(vc * 4).fill(1) }));
			return (uploaded.zeroUvBuffer ??= this.backend.createBuffer({
				label: 'ather3d:zeroUV',
				byteLength: vc * 8,
				usage: 'vertex',
				initialData: new Float32Array(vc * 2),
			}));
		});
	}

	private _getOrCreateInstanceBuffer(instances: Float32Array): GPUBufferRef {
		let ref = this._instanceBuffers.get(instances);
		if (!ref) {
			ref = this.backend.createBuffer({
				label: 'ather3d:instances',
				byteLength: instances.byteLength,
				usage: 'vertex',
				initialData: instances,
			});
			this._instanceBuffers.set(instances, ref);
		}
		return ref;
	}

	private _updateDeformedMesh(node: SceneNode, attachment: MeshAttachment): DeformedBufferEntry | null {
		// Wide lines and instanced points deform the geometry they draw from.
		const geom = this._drawn(attachment);
		const hasSkin = attachment.skin !== undefined && attachment.skin.joints.length > 0 && geom.joints !== undefined && geom.weights !== undefined;
		const hasMorph = geom.morphTargets !== undefined && geom.morphTargets.length > 0 && attachment.morphWeights !== undefined && attachment.morphWeights.length > 0;
		if (!hasSkin && !hasMorph) return null;
		const deform = _meshDeformer;
		if (!deform) {
			if (!_warnedNoDeformer) {
				_warnedNoDeformer = true;
				console.warn(
					`ather3d: mesh "${node.name}" has a skin or morph weights, but mesh deformation is off, so it renders undeformed. ` +
						"Call useMeshDeformation() from 'ather3d/animation' (AnimationMixer and the glTF loader do this for you).",
				);
			}
			return null;
		}

		let entry = this._deformedBuffers.get(node);
		const vertCount = Math.floor(geom.positions.length / 3);
		if (!entry || entry.geometry !== geom) {
			if (entry) this._releaseDeformed(node, entry);
			const vertexBuffer = this.backend.createBuffer({
				label: `ather3d:deformed:${node.name || 'mesh'}`,
				byteLength: vertCount * 32,
				usage: 'vertex-storage',
			});
			entry = {
				geometry: geom,
				vertexBuffer,
				cpu: null,
				jointMatrices: new Float32Array(hasSkin ? attachment.skin!.joints.length * 16 : 0),
				bounds: geom.bounds,
				frame: this._frameNumber,
			};
			this._deformedBuffers.set(node, entry);
		}
		entry.frame = this._frameNumber;
		const skin = hasSkin ? attachment.skin : undefined;
		const morphWeights = hasMorph ? attachment.morphWeights : undefined;
		if (morphWeights && _colorMorpher && geom.morphTargets!.some((t) => t.colors)) _colorMorpher(this.backend, entry, geom, morphWeights);

		if (this.meshDeformation === 'gpu') {
			if (this._gpuDeformer === undefined) this._gpuDeformer = _gpuDeformerFactory?.(this.backend) ?? null;
			const uploaded = _uploadedGeometries.get(geom);
			const bounds: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
			let onGpu = false;
			try {
				onGpu = !!this._gpuDeformer && !!uploaded && this._gpuDeformer.deform(node, geom, uploaded.vertexBuffer, morphWeights, skin, node.worldMatrix, entry.vertexBuffer, bounds);
			} catch (err) {
				// Never fail a frame over it: from now on this renderer deforms on the CPU.
				console.warn('ather3d: GPU mesh deformation failed, so meshes are deformed on the CPU from now on.', err);
				this._gpuDeformer = null;
			}
			if (onGpu) {
				entry.bounds = bounds;
				this._gpuDeformed += 1;
				return entry;
			}
		}

		if (hasSkin && entry.jointMatrices.length < attachment.skin!.joints.length * 16) {
			entry.jointMatrices = new Float32Array(attachment.skin!.joints.length * 16);
		}
		const cpu = (entry.cpu ??= {
			positions: new Float32Array(geom.positions.length),
			normals: new Float32Array(geom.normals.length),
			interleaved: new Float32Array(vertCount * 8),
		});
		deform(geom, morphWeights, skin, node.worldMatrix, cpu.positions, cpu.normals, entry.jointMatrices);
		entry.bounds = computeAABBFromPositions(cpu.positions);
		packInterleaved(cpu.positions, cpu.normals, geom.uvs, cpu.interleaved);
		this.backend.writeBuffer(entry.vertexBuffer, cpu.interleaved, 0);
		this._cpuDeformed += 1;
		return entry;
	}

	private _releaseDeformed(node: SceneNode, entry: DeformedBufferEntry): void {
		this._gpuDeformer?.release(node);
		this.backend.destroyBuffer(entry.vertexBuffer);
		if (entry.colors) this.backend.destroyBuffer(entry.colors.buffer);
		this._deformedBuffers.delete(node);
	}

	render(scene: SceneGraph, cameraNode: SceneNode, aspect: number): FrameStats {
		const cam = cameraNode.attachment;
		if (cam?.kind !== 'camera') {
			throw new Error('ather3d: cameraNode must have a camera attachment');
		}
		return this._render(scene, cameraNode.worldMatrix, cam, aspect);
	}

	/** @internal Renders from a camera at `camWorld`, into `_target` when set (see ./reflection.ts, ./render-target.ts, ../xr/index.ts). */
	_render(scene: SceneGraph, camWorld: Mat4, cam: CameraAttachment, aspect: number): FrameStats {
		const visitedNodes = scene.update();
		const target = this._target;
		if (this.backend.recoveryCount !== this._recoveries) {
			this._recoveries = this.backend.recoveryCount;
			for (const r of _restorers.values()) if (r.backend === this.backend) r.restore();
		}

		// WebGL2 uses standard [-1, 1] depth; WebGPU supports reverse-Z [1, 0] natively.
		const useReverseZ = cam.reverseZ && this.backend.kind !== 'webgl2';
		const ortho = cam.ortho;
		if (target?.projection) {
			this._proj.set(target.projection);
		} else if (ortho) {
			let l: number, r: number, t: number, b: number;
			if ('halfHeight' in ortho) {
				t = ortho.halfHeight;
				b = -t;
				r = t * aspect;
				l = -r;
			} else {
				// As Three.js's OrthographicCamera: zoom shrinks the box about its center.
				const z = ortho.zoom ?? 1, cx = (ortho.left + ortho.right) / 2, cy = (ortho.top + ortho.bottom) / 2;
				const dx = (ortho.right - ortho.left) / (2 * z), dy = (ortho.top - ortho.bottom) / (2 * z);
				[l, r, t, b] = [cx - dx, cx + dx, cy + dy, cy - dy];
			}
			orthoZeroToOne(this._proj, l, r, b, t, cam.near, cam.far, useReverseZ);
		} else perspectiveZeroToOne(this._proj, cam.fovRad, aspect, cam.near, cam.far, useReverseZ);
		if (target?.flipProjY) {
			this._proj[5] = -this._proj[5]!;
			this._proj[9] = -this._proj[9]!;
		}
		invertMat4(this._view, camWorld);
		multiplyMat4(this._viewProj, this._proj, this._view);
		this._frustum.setFromViewProjection(this._viewProj, useReverseZ);

		const meshes: Array<{ node: SceneNode; attachment: MeshAttachment }> = [];
		const direct: Array<{ node: SceneNode; light: DirectLight }> = [];
		let ambientR = 0, ambientG = 0, ambientB = 0;
		let skyR = 0, skyG = 0, skyB = 0, groundR = 0, groundG = 0, groundB = 0;
		let hasAmbientLight = false;
		// Scene-wide and local (with a radius) light probes.
		const probes: SceneNode[] = [];
		const locals: SceneNode[] = [];
		const reflectors: SceneNode[] = [];
		const collect = (n: SceneNode): void => {
			if (!n.visible) return;
			const a = n.attachment;
			if (a?.kind === 'mesh') {
				if (a.material.value.visible !== false) meshes.push({ node: n, attachment: a });
			} else if (a?.kind === 'directional-light' || a?.kind === 'point-light' || a?.kind === 'spot-light') {
				direct.push({ node: n, light: a });
			} else if (a?.kind === 'ambient-light') {
				hasAmbientLight = true;
				ambientR += a.color[0] * a.intensity;
				ambientG += a.color[1] * a.intensity;
				ambientB += a.color[2] * a.intensity;
			} else if (a?.kind === 'hemisphere-light') {
				hasAmbientLight = true;
				skyR += a.skyColor[0] * a.intensity;
				skyG += a.skyColor[1] * a.intensity;
				skyB += a.skyColor[2] * a.intensity;
				groundR += a.groundColor[0] * a.intensity;
				groundG += a.groundColor[1] * a.intensity;
				groundB += a.groundColor[2] * a.intensity;
			} else if (a?.kind === 'light-probe') {
				(a.radius! > 0 ? locals : probes).push(n);
			} else if (a?.kind === 'reflection-probe') {
				reflectors.push(n);
			}
			for (let i = 0; i < n.children.length; i++) collect(n.children[i]!);
		};
		collect(scene.root);
		// Baked reflection probes (a capture sees the others' last captures, and its own); their shader code is in the
		// extra-map chunk too.
		const refl = reflectors.length > 0 && extraMapsReady() ? reflectionSupport?.(scene, reflectors) : undefined;
		const sceneEnv = scene.environment ?? refl?.fallback ?? null;
		// Light probes draw once their shader code (in the extra-map chunk) has loaded; until then the fallback ambient stands in.
		const probe = probes.length + locals.length > 0 && extraMapsReady();
		const localProbes = probe && locals.length > 0;
		if (probe) hasAmbientLight = true;
		// The renderer's ambientIntensity is a fallback for scenes without ambient, hemisphere or environment IBL.
		if (!hasAmbientLight && !scene.environment) ambientR = ambientG = ambientB = this._ambientIntensity;

		// Keep lights in scene order within MAX_LIGHTS, promoting any shadow-casting lights past the cap into the front.
		const promoted: typeof direct = [];
		const kept: typeof direct = [];
		for (let i = 0; i < direct.length; i++) {
			const d = direct[i]!;
			if (i >= MAX_LIGHTS && d.light.castShadow) promoted.push(d);
			else kept.push(d);
		}
		const ordered = promoted.length > 0 ? [...promoted, ...kept] : direct;
		const lightCount = Math.min(ordered.length, MAX_LIGHTS);

		// Pre-count shadow atlas tiles needed this frame (1 per directional/spot, 6 per point, up to MAX_SHADOW_TILES).
		let plannedTiles = 0;
		for (let i = 0; i < lightCount; i++) {
			const l = ordered[i]!.light;
			if (!l.castShadow) continue;
			const need = l.kind === 'point-light' ? 6 : 1;
			if (plannedTiles + need <= MAX_SHADOW_TILES) plannedTiles += need;
		}
		this._ensureShadowAtlas(plannedTiles);
		const vsm = this.shadowType === 'vsm' && plannedTiles > 0 && this._ensureVSM() ? this._vsm : null;

		const tileSize = this._shadowTileSize;
		const cols = this._shadowAtlasCols;
		const rows = this._shadowAtlasRows;
		const invCols = 1 / cols;
		const invRows = 1 / rows;

		const fu = this._frameUniforms;
		fu.fill(0);
		const probeCode = probe ? extraMapCode()! : undefined;
		probeCode?.sumProbes(probes, fu, FRAME_LAYOUT.probe, 4);
		const L0 = FRAME_LAYOUT.lights;
		let nextTile = 0;
		let firstShadowLight = -1;
		let firstShadowBias = this._shadowBias;
		const tilePasses: Array<{ readonly tile: number; readonly label: string; readonly viewport: readonly [number, number, number, number] }> = [];

		for (let i = 0; i < lightCount; i++) {
			const { node, light } = ordered[i]!;
			const o = L0 + i * 16;
			const m = node.worldMatrix;
			let px = m[12]!, py = m[13]!, pz = m[14]!;
			const aim = light.kind === 'point-light' ? undefined : light.direction;
			if (light.kind === 'directional-light' && Math.hypot(px, py, pz) < 1e-4 && light.target === undefined && !aim) {
				// Legacy default for a directional light left at the origin.
				px = 5; py = 10; pz = 5;
			}
			fu[o] = px;
			fu[o + 1] = py;
			fu[o + 2] = pz;
			fu[o + 3] = light.kind === 'directional-light' ? 0 : light.kind === 'point-light' ? 1 : 2;
			if (light.kind !== 'point-light') {
				const t = light.target ?? ZERO3;
				let dx = t[0] - px, dy = t[1] - py, dz = t[2] - pz;
				if (aim) {
					dx = m[0]! * aim[0] + m[4]! * aim[1] + m[8]! * aim[2];
					dy = m[1]! * aim[0] + m[5]! * aim[1] + m[9]! * aim[2];
					dz = m[2]! * aim[0] + m[6]! * aim[1] + m[10]! * aim[2];
				}
				const len = Math.hypot(dx, dy, dz);
				if (len < 1e-6) { dx = 0; dy = -1; dz = 0; } else { dx /= len; dy /= len; dz /= len; }
				fu[o + 4] = dx;
				fu[o + 5] = dy;
				fu[o + 6] = dz;
			}
			if (light.kind !== 'directional-light') {
				fu[o + 7] = Math.max(light.range ?? 0, 0);
				fu[o + 11] = light.decay ?? 2;
			}
			fu[o + 8] = light.color[0] * light.intensity;
			fu[o + 9] = light.color[1] * light.intensity;
			fu[o + 10] = light.color[2] * light.intensity;
			if (light.kind === 'spot-light') {
				const angle = Math.min(Math.max(light.angle ?? Math.PI / 6, 1e-3), Math.PI / 2 - 1e-3);
				const penumbra = Math.min(Math.max(light.penumbra ?? 0, 0), 1);
				const cosOuter = Math.cos(angle);
				fu[o + 12] = cosOuter;
				fu[o + 13] = Math.max(Math.cos(angle * (1 - penumbra)), cosOuter + 1e-4);
			}

			// Default: light does not cast shadows
			fu[o + 14] = -1;
			fu[o + 15] = 0;

			if (!light.castShadow) continue;
			const need = light.kind === 'point-light' ? 6 : 1;
			if (nextTile + need > MAX_SHADOW_TILES) continue;

			const startTile = nextTile;
			fu[o + 14] = startTile;
			fu[o + 15] = need;
			if (firstShadowLight < 0) firstShadowLight = i;

			const eye: Vec3 = [px, py, pz];
			const opts = light.shadow;
			const near = opts?.near ?? 0.1;
			const texels = opts?.normalBias ?? 1;
			const strength = Math.min(Math.max(opts?.intensity ?? 0.75, 0), 1);

			const writeTile = (tile: number, label: string, bias: number, nBias: number, far: number, persp: boolean): void => {
				const col = tile % cols;
				const row = Math.floor(tile / cols);
				fu.set(this._lightVP, FRAME_LAYOUT.shadowMatrices + tile * 16);
				const ro = FRAME_LAYOUT.shadowRects + tile * 4;
				fu[ro] = col * invCols;
				fu[ro + 1] = row * invRows;
				fu[ro + 2] = invCols;
				fu[ro + 3] = invRows;
				const mo = FRAME_LAYOUT.shadowMeta + tile * 4;
				fu[mo] = vsm ? Math.max(opts?.radius ?? 8, 0) : bias;
				fu[mo + 1] = nBias;
				fu[mo + 2] = persp ? 1 / far : 0;
				fu[mo + 3] = strength;
				if (tile === 0) firstShadowBias = bias;
				tilePasses.push({ tile, label, viewport: [col * tileSize, row * tileSize, tileSize, tileSize] });
			};

			if (light.kind === 'point-light') {
				const far = opts?.far ?? (light.range && light.range > 0 ? light.range : 60);
				const bias = opts?.bias ?? 0.0002;
				const nBias = (texels * 2) / tileSize;
				perspectiveZeroToOne(this._lightProj, Math.PI / 2, 1, near, far, false);
				for (let f = 0; f < 6; f++) {
					const face = POINT_SHADOW_FACES[f]!;
					lookAtMat4(this._lightView, eye, [eye[0] + face.dir[0], eye[1] + face.dir[1], eye[2] + face.dir[2]], face.up);
					multiplyMat4(this._lightVP, this._lightProj, this._lightView);
					writeTile(startTile + f, `PointShadowPass:${f}`, bias, nBias, far, true);
				}
			} else if (light.kind === 'spot-light') {
				const dir: Vec3 = [fu[o + 4]!, fu[o + 5]!, fu[o + 6]!];
				const up: Vec3 = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
				const far = opts?.far ?? (light.range && light.range > 0 ? light.range : 60);
				const angle = Math.acos(fu[o + 12]!);
				perspectiveZeroToOne(this._lightProj, Math.min(angle * 2 + 0.05, Math.PI - 0.01), 1, near, far, false);
				lookAtMat4(this._lightView, eye, [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]], up);
				multiplyMat4(this._lightVP, this._lightProj, this._lightView);
				const nBias = (texels * 2 * Math.tan(angle + 0.025)) / tileSize;
				const bias = opts?.bias ?? 0.0001;
				writeTile(startTile, 'SpotShadowPass', bias, nBias, far, true);
			} else {
				const dir: Vec3 = [fu[o + 4]!, fu[o + 5]!, fu[o + 6]!];
				const up: Vec3 = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
				const extent = opts?.extent ?? 12;
				const far = opts?.far ?? 60;
				const t = light.target ?? ZERO3;
				const back = far * 0.5;
				const c = light.direction ? eye : t;
				const camPos: Vec3 =
					light.target === undefined && !light.direction ? eye : [c[0] - dir[0] * back, c[1] - dir[1] * back, c[2] - dir[2] * back];
				orthoZeroToOne(this._lightProj, -extent, extent, -extent, extent, near, far);
				lookAtMat4(this._lightView, camPos, [camPos[0] + dir[0], camPos[1] + dir[1], camPos[2] + dir[2]], up);
				multiplyMat4(this._lightVP, this._lightProj, this._lightView);
				const nBias = (texels * 2 * extent) / tileSize;
				const bias = opts?.bias ?? this._shadowBias;
				writeTile(startTile, 'DirectionalShadowPass', bias, nBias, far, false);
			}
			nextTile += need;
		}

		fu.set(this._viewProj, FRAME_LAYOUT.viewProj);
		// The shaders' view direction runs to cameraPos. An orthographic camera views along one direction everywhere,
		// so its cameraPos is put far behind it, where those directions are all the same to float precision.
		const back = ortho ? Math.max(cam.far, 1) * 1e3 / (Math.hypot(camWorld[8]!, camWorld[9]!, camWorld[10]!) || 1) : 0;
		fu[FRAME_LAYOUT.cameraPos] = camWorld[12]! + camWorld[8]! * back;
		fu[FRAME_LAYOUT.cameraPos + 1] = camWorld[13]! + camWorld[9]! * back;
		fu[FRAME_LAYOUT.cameraPos + 2] = camWorld[14]! + camWorld[10]! * back;
		for (let c = 0; c < 2; c++) {
			const x = camWorld[c * 4]!, y = camWorld[c * 4 + 1]!, z = camWorld[c * 4 + 2]!;
			const inv = 1 / (Math.hypot(x, y, z) || 1);
			fu.set([x * inv, y * inv, z * inv, 0], c ? FRAME_LAYOUT.cameraUp : FRAME_LAYOUT.cameraRight);
		}
		if (_spriteBounds || _segmentGeometry) {
			// Points and lines size themselves in pixels of what the pass draws into, and shrink with distance under a
			// perspective camera; lines in world units, and the shadows of both, need the pixels a world unit spans.
			const into = target?.pass.colorTexture?.descriptor ?? (this.backend as { readonly canvas?: { readonly width: number; readonly height: number } }).canvas;
			const mip = target?.pass.colorMip ?? 0;
			const h = Math.max(1, (into?.height ?? 1) >> mip);
			fu.set([Math.max(1, (into?.width ?? 1) >> mip), h, ortho ? 0 : useReverseZ ? 2 : 1, this._proj[5]! * h * 0.5], FRAME_LAYOUT.viewport);
		}
		fu[FRAME_LAYOUT.lightCount] = lightCount;
		fu[FRAME_LAYOUT.ambientColor] = ambientR;
		fu[FRAME_LAYOUT.ambientColor + 1] = ambientG;
		fu[FRAME_LAYOUT.ambientColor + 2] = ambientB;
		fu[FRAME_LAYOUT.shadowBias] = firstShadowBias;
		fu[FRAME_LAYOUT.skyColor] = skyR;
		fu[FRAME_LAYOUT.skyColor + 1] = skyG;
		fu[FRAME_LAYOUT.skyColor + 2] = skyB;
		fu[FRAME_LAYOUT.shadowLight] = firstShadowLight;
		fu[FRAME_LAYOUT.groundColor] = groundR;
		fu[FRAME_LAYOUT.groundColor + 1] = groundG;
		fu[FRAME_LAYOUT.groundColor + 2] = groundB;
		fu[FRAME_LAYOUT.shadowFilter] = vsm ? 3 : this.shadowType === 'basic' ? 0 : this.shadowType === 'pcf' ? 1 : 2;
		fu[FRAME_LAYOUT.shadowParams] = 1 / this._shadowAtlasW;
		fu[FRAME_LAYOUT.shadowParams + 1] = 1 / this._shadowAtlasH;
		fu[FRAME_LAYOUT.shadowParams + 2] = tilePasses.length;
		const sw = FRAME_LAYOUT.shadowParams + 3;

		// Fog, exposure and clipping planes, once installed; without them, a warning.
		for (const e of effects) e.frame(fu, scene, this);
		needsEffect(scene.fog, 'fog', 'useFog');
		needsEffect(this.clippingPlanes?.length, 'clip', 'useClippingPlanes');
		needsEffect((this.toneMapping ?? 'aces') !== 'aces' || (this.toneMappingExposure ?? 1) !== 1, 'tone', 'useToneMapping');

		// Deform skinned / morphed meshes once, before the shadow and main passes. A second view of the same frame (an
		// XR eye) reuses the first one's deformed meshes and shadow maps (they don't depend on the camera).
		const again = !!target?.again;
		const frame = again ? this._frameNumber : ++this._frameNumber;
		if (!again) {
			this._gpuDeformed = 0;
			this._cpuDeformed = 0;
			for (let i = 0; i < meshes.length; i++) this._updateDeformedMesh(meshes[i]!.node, meshes[i]!.attachment);
			if (this._gpuDeformed > 0) this._gpuDeformer?.flush();
		}
		// Free the vertex buffers of deformed meshes that left the scene, were hidden or stopped deforming.
		if (this._deformedBuffers.size > 0) {
			for (const [node, d] of this._deformedBuffers) {
				if (d.frame !== frame) this._releaseDeformed(node, d);
			}
		}
		const deformed = this._deformedBuffers;

		let shadowDrawCalls = 0;
		const hasShadowLight = tilePasses.length > 0;
		if (hasShadowLight && this._shadowPipelines !== null) {
			for (let p = 0; p < (again ? 0 : tilePasses.length); p++) {
				const tp = tilePasses[p]!;
				const matOff = FRAME_LAYOUT.shadowMatrices + tp.tile * 16;
				fu.set(fu.subarray(matOff, matOff + 16), FRAME_LAYOUT.lightViewProj);
				fu[sw] = vsm ? fu[FRAME_LAYOUT.shadowMeta + tp.tile * 4 + 2]! : 0;
				this.backend.setFrameUniforms(fu, this._shadowMap);
				this.backend.beginPass({
					label: tp.label,
					kind: 'shadow',
					clearColor: [1, 1, 1, 1],
					depthTexture: this._shadowMap,
					colorTexture: vsm?.moments ?? null,
					viewport: tp.viewport,
					clearDepth: p === 0,
				});
				const shared = vsm?.depth ?? this._shadowPipelines;
				let bound: GPUPipelineRef | null = null;
				for (let i = 0; i < meshes.length; i++) {
					const entry = meshes[i]!;
					if (!entry.attachment.castShadow) continue;
					const geom = entry.attachment.geometry.value;
					const topo = geom.topology === 'triangles' ? undefined : geom.topology;
					// Sprites cast no shadows (nor do Three.js's); points need usePrimitives(), as they do to draw.
					if (topo === 'sprite' || (topo === 'points' && !_spriteBounds)) continue;
					const instanceCount = instanceCountOf(entry.attachment);
					if (instanceCount === 0) continue;

					const mat = entry.attachment.material.value;
					const mirrored = isMirrored(entry.node.worldMatrix);
					const caster = this._casterPlan(mat, !!vsm, sceneEnv, mirrored, topo, cornersOf(entry.attachment));
					// The shadow pass draws back faces; double-sided meshes draw both, as Three.js's shadowSide does.
					const pipe = caster?.pipeline ?? shared[mat.doubleSided ? 1 : mirrored ? 2 : 0];
					if (pipe !== bound) this.backend.bindPipeline((bound = pipe));
					if (caster) this._setMaterial(scene, mat, caster.def, caster.transforms, sceneEnv, topo === 'lines');
					normalMatrixFromMat4(this._normalMat, entry.node.worldMatrix);
					this.backend.setObjectUniforms(entry.node.worldMatrix, this._normalMat);
					this._drawGeometry(entry.node, entry.attachment, caster, instanceCount, deformed, !caster);
					shadowDrawCalls += 1;
				}
				this.backend.endPass();
			}
			if (!again) vsm?.blur(fu);
			// Restore tile 0 matrix in lightViewProj for backward-compatible readers and upload final main-pass frame uniforms.
			fu.set(fu.subarray(FRAME_LAYOUT.shadowMatrices, FRAME_LAYOUT.shadowMatrices + 16), FRAME_LAYOUT.lightViewProj);
		}
		fu[sw] = vsm ? VSM_BLEED : 0;
		this.backend.setFrameUniforms(fu, vsm?.moments ?? this._shadowMap);

		// Cull visible meshes and split into opaque (pipeline-sorted) vs transparent (back-to-front)
		interface DrawItem {
			readonly node: SceneNode;
			readonly attachment: MeshAttachment;
			readonly plan: MaterialDrawPlan;
			readonly instanceCount: number;
			readonly viewDepth: number;
			/** Where the draw's lists of local light probes and reflection probes start in the probe table, and their lengths (`ObjectUniforms.probe`). */
			probes?: Float32Array;
		}
		const opaqueList: DrawItem[] = [];
		const transparentList: DrawItem[] = [];
		const overlayList: DrawItem[] = [];
		// Draws that blend local light probes or reflection probes, and their world bounds, which choose the probes.
		const probeDraws: DrawItem[] = [];
		const probeBounds: ProbeDraw[] = [];
		let culledNodes = 0;

		for (let i = 0; i < meshes.length; i++) {
			const entry = meshes[i]!;
			const geom = entry.attachment.geometry.value;
			const instances = entry.attachment.instances;
			const instanceCount = instanceCountOf(entry.attachment);
			if (instanceCount === 0) continue;
			const topology = geom.topology === 'triangles' ? undefined : geom.topology;
			if ((topology === 'points' || topology === 'sprite') && !_spriteBounds) {
				if (!this._warnedPrimitives) {
					this._warnedPrimitives = true;
					console.warn('ather3d: points and sprites need usePrimitives()');
				}
				continue;
			}
			const mat = entry.attachment.material.value;
			if (topology === 'lines' && !_segmentGeometry && !this._warnedWideLines && wideLines(mat)) {
				this._warnedWideLines = true;
				console.warn('ather3d: wide and dashed lines need useWideLines()');
			}
			let localBounds = deformed.get(entry.node)?.bounds ?? geom.bounds;
			// A sprite turns to face the camera.
			if (topology === 'sprite') localBounds = _spriteBounds!(localBounds, entry.node.worldMatrix);
			if (instances) instancedBoundsAABB(this._worldAABB, localBounds, entry.node.worldMatrix, instances);
			else transformAABB(this._worldAABB, localBounds, entry.node.worldMatrix);
			// Lines as wide as world units reach half that past their positions.
			if (topology === 'lines' && mat.worldUnits) {
				const r = (mat.lineWidth ?? 1) / 2;
				for (let k = 0; k < 3; k++) (this._worldAABB.min[k]! -= r), (this._worldAABB.max[k]! += r);
			}
			if (!this._frustum.intersectsAABB(this._worldAABB)) {
				culledNodes += 1;
				continue;
			}
			const receiveSh = entry.attachment.receiveShadow && mat.receiveShadows !== false && hasShadowLight;
			const plan = this._buildMaterialPlan(mat, receiveSh, useReverseZ, vsm ? vsmSupport!.shaders : undefined, sceneEnv, undefined, isMirrored(entry.node.worldMatrix) !== !!target?.flip, {
				probe,
				localProbes,
				reflections: !!refl,
				hdr: target && (target.format === 'rgba8unorm-srgb' ? 'srgb' : target.format),
				colorTarget: target?.format,
				topology,
				corners: cornersOf(entry.attachment),
			});
			const wx = entry.node.worldMatrix[12]!;
			const wy = entry.node.worldMatrix[13]!;
			const wz = entry.node.worldMatrix[14]!;
			// View-space Z (more negative = further away)
			const viewZ = this._view[2]! * wx + this._view[6]! * wy + this._view[10]! * wz + this._view[14]!;
			const { min, max } = this._worldAABB;
			const item: DrawItem = {
				node: entry.node,
				attachment: entry.attachment,
				plan,
				instanceCount,
				viewDepth: viewZ,
			};
			if (plan.localProbes || plan.reflections) {
				probeDraws.push(item);
				probeBounds.push({ bounds: { min: [...min], max: [...max] }, light: !!plan.localProbes, reflect: !!plan.reflections });
			}
			if (mat.depthTest === false) overlayList.push(item);
			else if (this._effectiveAlphaMode(mat) === 'blend') transparentList.push(item);
			else opaqueList.push(item);
		}

		if (probeDraws.length) {
			const [table, ranges] = extraMapCode()!.probeTable(locals, refl?.records ?? [], probeBounds);
			probeDraws.forEach((d, i) => (d.probes = ranges[i]!));
			this.backend.setLightProbes(table, refl?.atlas);
		}

		// Minimize GPU pipeline switches for opaque; back-to-front for transparent
		opaqueList.sort((a, b) => a.plan.pipeline.id - b.plan.pipeline.id);
		transparentList.sort((a, b) => a.viewDepth - b.viewDepth);
		overlayList.sort((a, b) => a.viewDepth - b.viewDepth);

		let drawCalls = 0;
		let triangles = 0;
		let lastPipelineId = -1;

		// scene.background: a color is the clear color (linear, sRGB-encoded as the shaders do); a texture is drawn first.
		const bg = scene.background;
		const enc = (c: number): number => (c <= 0.0031308 ? 12.92 * Math.max(0, c) : Math.min(1, 1.055 * c ** (1 / 2.4) - 0.055));
		this.backend.beginPass({
			label: 'MainPBRPass',
			kind: 'main',
			clearColor: Array.isArray(bg) ? [enc(bg[0]), enc(bg[1]), enc(bg[2]), 1] : [0.06, 0.08, 0.11, 1],
			reverseZ: useReverseZ,
			...target?.pass,
		});
		if (bg && !Array.isArray(bg) && (!target || target.keepBg)) {
			if (backgroundSupport) (this._background ??= backgroundSupport(this.backend)).draw(scene, this._viewProj, this._matUniforms);
			else if (!this._warnedBackground) {
				this._warnedBackground = true;
				console.warn('ather3d: scene.background textures need useBackgroundTextures().');
			}
		}

		const drawList = (list: readonly DrawItem[]): void => {
			for (let i = 0; i < list.length; i++) {
				const item = list[i]!;
				const { pipeline, transforms, def } = item.plan;
				if (pipeline.id !== lastPipelineId) {
					this.backend.bindPipeline(pipeline);
					lastPipelineId = pipeline.id;
				}
				const geom = item.attachment.geometry.value;
				this._setMaterial(scene, item.attachment.material.value, def, transforms, sceneEnv, geom.topology === 'lines');

				normalMatrixFromMat4(this._normalMat, item.node.worldMatrix);
				this.backend.setObjectUniforms(item.node.worldMatrix, this._normalMat, item.probes);
				this._drawGeometry(item.node, item.attachment, item.plan, item.instanceCount, deformed);
				drawCalls += 1;
				if (!geom.topology || geom.topology === 'triangles') triangles += (geom.indices.length / 3) * item.instanceCount;
			}
		};

		drawList(opaqueList);
		drawList(transparentList);
		drawList(overlayList);
		this.backend.endPass();

		return {
			visitedNodes,
			culledNodes,
			shadowDrawCalls,
			drawCalls,
			triangles,
			gpuBytes: this.backend.allocatedBytes + scene.registry.allocatedBytes,
			gpuDeformedMeshes: this._gpuDeformed,
			cpuDeformedMeshes: this._cpuDeformed,
		};
	}

	dispose(): void {
		if (this._disposed) return;
		this._disposed = true;
		if (this._shadowMap) this.backend.destroyTexture(this._shadowMap);
		this._shadowPipelines?.forEach((q) => this.backend.destroyPipeline(q));
		this._disposeVSM();
		this._background?.dispose();
		this._background = null;
		for (const p of this._pipelineCache.values()) this.backend.destroyPipeline(p);
		for (const b of this._instanceBuffers.values()) this.backend.destroyBuffer(b);
		for (const d of this._deformedBuffers.values()) {
			this.backend.destroyBuffer(d.vertexBuffer);
			if (d.colors) this.backend.destroyBuffer(d.colors.buffer);
		}
		this._gpuDeformer?.dispose();
		this._gpuDeformer = null;
		this._pipelineCache.clear();
		this._shaderCache.clear();
		this._instanceBuffers.clear();
		this._deformedBuffers.clear();
		this._shadowMap = null;
		this._shadowPipelines = null;
		this.backend.dispose();
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}

/** Number of instances a mesh attachment draws (1 when not instanced). */
export function instanceCountOf(attachment: MeshAttachment): number {
	return attachment.instances ? Math.floor(attachment.instances.length / 16) : 1;
}

export function createBoxGeometry(size = 1): GeometryData {
	const h = size * 0.5;
	const positions = new Float32Array([
		-h, -h,  h,  h, -h,  h,  h,  h,  h, -h,  h,  h, // +Z
		 h, -h, -h, -h, -h, -h, -h,  h, -h,  h,  h, -h, // -Z
		-h,  h,  h,  h,  h,  h,  h,  h, -h, -h,  h, -h, // +Y
		-h, -h, -h,  h, -h, -h,  h, -h,  h, -h, -h,  h, // -Y
		 h, -h,  h,  h, -h, -h,  h,  h, -h,  h,  h,  h, // +X
		-h, -h, -h, -h, -h,  h, -h,  h,  h, -h,  h, -h, // -X
	]);
	const normals = new Float32Array([
		 0,  0,  1,  0,  0,  1,  0,  0,  1,  0,  0,  1,
		 0,  0, -1,  0,  0, -1,  0,  0, -1,  0,  0, -1,
		 0,  1,  0,  0,  1,  0,  0,  1,  0,  0,  1,  0,
		 0, -1,  0,  0, -1,  0,  0, -1,  0,  0, -1,  0,
		 1,  0,  0,  1,  0,  0,  1,  0,  0,  1,  0,  0,
		-1,  0,  0, -1,  0,  0, -1,  0,  0, -1,  0,  0,
	]);
	const uvs = new Float32Array([
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
	]);
	const indices = new Uint16Array([
		0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11,
		12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23,
	]);
	return { positions, normals, uvs, indices, bounds: computeAABBFromPositions(positions) };
}

export function createSphereGeometry(radius = 1, widthSegs = 24, heightSegs = 16): GeometryData {
	const vertCount = (widthSegs + 1) * (heightSegs + 1);
	const positions = new Float32Array(vertCount * 3);
	const normals = new Float32Array(vertCount * 3);
	const uvs = new Float32Array(vertCount * 2);
	const indices = new Uint32Array(widthSegs * heightSegs * 6);

	let v = 0;
	for (let iy = 0; iy <= heightSegs; iy++) {
		const vCoord = iy / heightSegs;
		const theta = vCoord * Math.PI;
		const sinT = Math.sin(theta);
		const cosT = Math.cos(theta);
		for (let ix = 0; ix <= widthSegs; ix++) {
			const uCoord = ix / widthSegs;
			const phi = uCoord * Math.PI * 2;
			const nx = -Math.cos(phi) * sinT;
			const ny = cosT;
			const nz = Math.sin(phi) * sinT;
			normals[v * 3] = nx; normals[v * 3 + 1] = ny; normals[v * 3 + 2] = nz;
			positions[v * 3] = nx * radius; positions[v * 3 + 1] = ny * radius; positions[v * 3 + 2] = nz * radius;
			uvs[v * 2] = uCoord; uvs[v * 2 + 1] = 1 - vCoord;
			v++;
		}
	}

	let idx = 0;
	for (let iy = 0; iy < heightSegs; iy++) {
		for (let ix = 0; ix < widthSegs; ix++) {
			const a = iy * (widthSegs + 1) + ix;
			const b = a + widthSegs + 1;
			indices[idx++] = a; indices[idx++] = b; indices[idx++] = a + 1;
			indices[idx++] = b; indices[idx++] = b + 1; indices[idx++] = a + 1;
		}
	}

	return { positions, normals, uvs, indices, bounds: computeAABBFromPositions(positions) };
}

/** Creates a procedural RGBA checkerboard `TextureData` (useful for tests & demos). */
export function createCheckerTexture(
	size = 64,
	checks = 8,
	colorA: readonly [number, number, number, number] = [235, 240, 248, 255],
	colorB: readonly [number, number, number, number] = [52, 92, 168, 255],
): TextureData {
	const data = new Uint8Array(size * size * 4);
	const step = Math.max(1, Math.floor(size / checks));
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const c = ((Math.floor(x / step) + Math.floor(y / step)) & 1) === 0 ? colorA : colorB;
			const o = (y * size + x) * 4;
			data[o] = c[0];
			data[o + 1] = c[1];
			data[o + 2] = c[2];
			data[o + 3] = c[3];
		}
	}
	return {
		width: size,
		height: size,
		format: 'rgba8unorm-srgb',
		data,
		magFilter: 'linear',
		minFilter: 'linear',
		wrapS: 'repeat',
		wrapT: 'repeat',
		generateMipmaps: true,
	};
}

export function uploadGeometry(
	scene: SceneGraph,
	renderer: Renderer,
	label: string,
	geometry: GeometryData,
): ResourceHandle<GeometryData> {
	const record = geometryBuffers(renderer.backend, label, geometry);
	let totalBytes = record.vertexBuffer.descriptor.byteLength + record.indexBuffer.descriptor.byteLength;
	for (const b of record.uvBuffers) totalBytes += b?.descriptor.byteLength ?? 0;
	return scene.registry.create(label, geometry, totalBytes, () => record.destroy());
}

/**
 * Uploads `geometry` (kept in `_uploadedGeometries`): interleaved vertices, indices (a quad's 6 for points, unless
 * `asIs`) and the extra attributes, and the distances of segment geometry.
 */
function geometryBuffers(backend: GraphicsBackend, label: string, geometry: GeometryData, asIs = false): UploadedGeometry {
	const buffer = (name: string, data: ArrayBufferView, usage: 'vertex' | 'index' = 'vertex') =>
		backend.createBuffer({ label: `${label}:${name}`, byteLength: data.byteLength, usage, initialData: data });
	const vertexBuffer = buffer('vertices', interleaveVertices(geometry));
	// Points draw a quad a point: its 6 indices.
	const indices = geometry.topology === 'points' && !asIs ? new Uint16Array([0, 1, 2, 0, 2, 3]) : geometry.indices;
	const indexBuffer = buffer('indices', indices, 'index');
	const uvBuffers = [geometry.uvs1, geometry.uvs2, geometry.uvs3, geometry.colors].map((a, k) => (a ? buffer(k === 3 ? 'colors' : `uv${k + 1}`, a) : null));
	const distBuffer = asIs && geometry.lineDistances ? buffer('distances', geometry.lineDistances) : null;
	const record: UploadedGeometry = {
		vertexBuffer,
		indexBuffer,
		indexFormat: indices instanceof Uint32Array ? 'uint32' : 'uint16',
		uvBuffers,
		zeroUvBuffer: null,
		distBuffer,
		destroy: () => {
			if (_uploadedGeometries.get(geometry) === record) _uploadedGeometries.delete(geometry);
			for (const b of [vertexBuffer, indexBuffer, distBuffer, ...uvBuffers, record.zeroUvBuffer, record.whiteBuffer]) if (b) backend.destroyBuffer(b);
			for (const d of record.derived ?? []) d.destroy();
		},
	};
	_uploadedGeometries.set(geometry, record);
	return record;
}

/**
 * Registers a texture already made with `renderer.backend.createTexture` as `texture`, so materials and
 * `scene.environment` can bind it. Releasing the last reference destroys it. `bytes` is its GPU size.
 */
export function adoptTexture(
	scene: SceneGraph,
	renderer: Renderer,
	label: string,
	texture: TextureData,
	gpuTex: GPUTextureRef,
	bytes: number,
	restore?: () => void,
): ResourceHandle<TextureData> {
	_uploadedTextures.set(texture, gpuTex);
	if (restore) _restorers.set(gpuTex, { backend: renderer.backend, restore });
	return scene.registry.create(label, texture, bytes, () => {
		const current = _uploadedTextures.get(texture) ?? gpuTex;
		_uploadedTextures.delete(texture);
		_restorers.delete(current);
		renderer.backend.destroyTexture(current);
	});
}

/** @internal Points an adopted texture at another GPU texture (a resized render target) and destroys the old one. */
export function readoptTexture(renderer: Renderer, texture: TextureData, gpuTex: GPUTextureRef): void {
	const old = _uploadedTextures.get(texture);
	_uploadedTextures.set(texture, gpuTex);
	if (old && old !== gpuTex) renderer.backend.destroyTexture(old);
}

/** GPU-made textures (`adoptTexture`'s `restore`) to draw again after a device loss, which leaves them empty. */
const _restorers = new Map<GPUTextureRef, { readonly backend: GraphicsBackend; readonly restore: () => void }>();

export function uploadTexture(
	scene: SceneGraph,
	renderer: Renderer,
	label: string,
	texture: TextureData,
): ResourceHandle<TextureData> {
	const gpuTex = renderer.backend.createTexture({
		label,
		width: texture.width,
		height: texture.height,
		format: texture.format,
		usage: 'sampled',
		initialData: texture.data,
		...(texture.magFilter !== undefined ? { magFilter: texture.magFilter } : {}),
		...(texture.minFilter !== undefined ? { minFilter: texture.minFilter } : {}),
		...(texture.wrapS !== undefined ? { wrapS: texture.wrapS } : {}),
		...(texture.wrapT !== undefined ? { wrapT: texture.wrapT } : {}),
		...(texture.generateMipmaps !== undefined ? { generateMipmaps: texture.generateMipmaps } : {}),
		...(texture.mipmaps !== undefined ? { mipLevels: texture.mipmaps } : {}),
		...(texture.cube ? { cube: true } : {}),
		...(texture.anisotropy !== undefined ? { anisotropy: texture.anisotropy } : {}),
	});
	let bytes = texture.data.byteLength;
	for (const m of texture.mipmaps ?? []) bytes += m.byteLength;
	return adoptTexture(scene, renderer, label, texture, gpuTex, bytes);
}

export { lightProbeFromEnvironment, prefilterEnvironment, type PrefilterOptions } from './pmrem.ts';
export { bakeReflectionProbes, updateReflectionProbes, type BakeReflectionOptions } from './reflection.ts';
export { createRenderTarget, renderToTarget, type RenderTarget, type RenderTargetOptions } from './render-target.ts';
export { decodeRGBE } from './hdr.ts';
export { decodeEXR, type DecodeEXROptions } from './exr.ts';
export { useEXRZstd } from './exr-zstd.ts';
export { useEXRHTJ2K } from './exr-htj2k.ts';

export function registerMaterial(
	scene: SceneGraph,
	label: string,
	material: MaterialData,
): ResourceHandle<MaterialData> {
	// Every `*Texture` field of MaterialData is a texture handle; the material keeps each one alive.
	const textures = Object.keys(material).filter((k) => k.endsWith('Texture'));
	for (const k of textures) slotTextureByKey(material, k)?.retain();
	return scene.registry.create(label, material, 64, () => {
		for (const k of textures) slotTextureByKey(material, k)?.release();
	});
}
