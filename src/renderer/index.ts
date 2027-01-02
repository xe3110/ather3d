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
	LightShadowOptions,
	PointLightAttachment,
	RectAreaLightAttachment,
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
	UVSet,
} from '../core/index.ts';
import type { Mat4 } from '../math/index.ts';
import type { CameraAttachment } from '../core/index.ts';
import type { ProbeDraw } from '../shading/extra-maps.ts';
import type { deformGeometry } from '../animation/index.ts';
import type { BlendState, GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend, PipelineDescriptor, PipelineTextureSlot, RenderPassDescriptor, TextureDescriptor } from '../hal/index.ts';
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
	registerHdrOutput,
	uvSetBit,
	MATERIAL_UNIFORM_FLOATS,
	materialTextureKey,
	packModelUniforms,
	registerPrimitiveVertex,
	slotAllowedForModel,
	textureSlotsOf,
	MAX_CLIP_PLANES,
	type FrameLights, type ShadowPass,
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
 * maps) needs `useVSMShadows()`; without it it falls back to `'pcf-soft'`.
 */
export type ShadowType = 'basic' | 'pcf' | 'pcf-soft' | 'vsm';

/** VSM light bleeding reduction: the part of the Chebyshev estimate cut off as fully shadowed. */
const VSM_BLEED = 0.3;

interface VSMResources {
	/** Moment atlas the moment pass draws into and the main pass samples. */
	readonly moments: GPUTextureRef;
	readonly shaders: VSMShaders;
	/** Pipelines of the moment pass: back faces only, and both faces (for double-sided meshes). */
	readonly depth: readonly [GPUPipelineRef, GPUPipelineRef, GPUPipelineRef];
	/** Blurs the moment atlas: horizontally into a temp atlas, then vertically back. `fu` is the frame uniforms. */
	blur(fu: Float32Array): void;
	dispose(): void;
}

let shadowPacker: typeof packShadowTiles | undefined;

/**
 * Lets each light's `shadow.mapSize` set its own shadow-map tile size, packed with the others in one atlas
 * (`packShadowTiles`). Without it every tile has the same size and `mapSize` is ignored, with a warning.
 */
export function useShadowMapSizes(): void {
	shadowPacker = packShadowTiles;
}

let vsmSupport: { readonly shaders: VSMShaders; create(b: GraphicsBackend, w: number, h: number): VSMResources } | undefined;

/**
 * Enables `shadowType: 'vsm'` (variance shadow maps): blurred, smooth shadow edges at a fixed cost per
 * frame. Call once before rendering; apps that never call it leave VSM out of their bundle.
 */
export function useVSMShadows(): void {
	let shaders: VSMShaders | undefined;
	vsmSupport ??= {
		// Made on first use: a shader fixes the frame layout, which a Renderer made after this call may still set.
		get shaders() {
			return (shaders ??= createVSMShaders());
		},
		create(b, width, height) {
			const { shaders } = this, { depth, blur } = shaders;
			const identity = createMat4();
			const moments = (label: string): GPUTextureRef => b.createTexture({ label, width, height, format: 'rg32uint', usage: 'render-target', magFilter: 'nearest', minFilter: 'nearest' });
			const pipeline = (label: string, shaderId: number, isBlur: boolean, cullMode: 'none' | 'front' | 'back' = 'none'): GPUPipelineRef =>
				b.createPipeline({
					label,
					shaderId,
					cullMode,
					depthWrite: !isBlur,
					shadowPass: true,
					colorTarget: 'rg32uint',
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
				shaders,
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
	draw(scene: SceneGraph, viewProj: Mat4, mu: Float32Array, format?: PipelineDescriptor['colorTarget'], behind?: boolean): void;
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

/** @internal Another version of a material's shader (see ./deferred.ts), with its part of the pipeline key. */
export interface PlanRewrite {
	readonly key: string;
	/** Drawn into the G-buffer, with only the clipping planes of the installed effects; `false`: with all the others. */
	readonly geometry?: boolean;
	/** Rewrites each compiled shader: WGSL, then the GLSL vertex and fragment shaders. */
	readonly code: (src: string, wgsl: boolean) => string;
	/** Not blended, unless the material asks for it: its alpha says something else. */
	readonly solid?: boolean;
	/** The textures it samples, after the material's. */
	readonly textures?: readonly PipelineTextureSlot[];
	/** Blended this way, whatever the material says; then only what isn't see-through writes depth. */
	readonly blend?: BlendState;
}
/** @internal What `useDeferredLighting()` installs: a frame's (or view's) deferred lighting. */
export type DeferredSupport = (backend: GraphicsBackend, reverseZ: boolean, pass: Partial<RenderPassDescriptor> | undefined, size: { readonly width: number; readonly height: number } | undefined) => {
	/** The versions of a mesh's shader to draw it with, the G-buffer's first (`undefined`: as it is); none to draw it forward. */
	mesh(mat: MaterialData, shadows: boolean, topology: string | undefined): ReadonlyArray<PlanRewrite | undefined> | undefined;
	/** Runs the G-buffer pass, `draw`ing its meshes, and returns its textures by slot. */
	fill(draw: () => void): NonNullable<MaterialDrawPlan['packed']>;
	/** Lights it, in the main pass; `bind` binds a material's pipeline, rewritten. */
	light(viewProj: Mat4, bind: (mat: MaterialData, rewrite: PlanRewrite) => void): void;
};
let deferredSupport: DeferredSupport | undefined;
/** @internal */
export function setDeferredSupport(s: DeferredSupport | undefined): void {
	deferredSupport = s;
}

/** @internal What `useRefraction()` installs (see ./refraction.ts). */
export interface RefractionSupport {
	/** Draws what is behind the scene's glass, if it has any, into textures, and tells how to draw each mesh over that. */
	(renderer: Renderer, scene: SceneGraph, camWorld: Mat4, cam: CameraAttachment, aspect: number): readonly [See, FrameStats] | undefined;
}
/** How a pass draws a mesh: as it is (`undefined`), not at all (`null`), or showing what is behind it (its texture, by slot, and the shader that reads it). */
export type See = (node: SceneNode, mat: MaterialData) => { readonly seen: ReadonlyArray<readonly [number, GPUTextureRef]>; readonly rewrite: PlanRewrite } | null | undefined;
/** `null`: turned off by the app. */
let refractionSupport: RefractionSupport | null | undefined;
/**
 * Shows what is behind a `physical` material with `transmission`, bent by its `ior` and `thickness`, split by
 * `dispersion` and blurred by `roughness` (Three.js's transmission pass). Without it such materials let the background
 * through by blending, straight. While one is in view the scene is drawn twice, once without them. They also show
 * through one another, `layers` deep (default 4; `1`: not at all, as in Three.js): where they overlap on screen, each
 * layer more takes a screen-sized texture and its blurring, but draws no other mesh again. The code loads on demand:
 * glass bends from the first frame after the promise resolves. `loadGLB()`, `loadGLTF()` and `importThreeScene()` call
 * it for models that need it, unless you turned it off with `useRefraction(false)`.
 */
export async function useRefraction(on = true, layers = 4): Promise<void> {
	refractionSupport = on ? refractionSupport ?? undefined : null;
	if (!on) return;
	const { createRefraction } = await import('./refraction.ts');
	registerHdrOutput(linearOutput);
	if (refractionSupport !== null) refractionSupport = createRefraction(MATERIAL_TEXTURE_SLOT_COUNT + 3, FRAME_LAYOUT, layers);
}
/** What tells how to draw each mesh of a pass, once the passes before it (their counts added up) are drawn. */
export type Behind = ReturnType<RefractionSupport>;
/** @internal What `useOIT()` installs (see ./oit.ts): draws its pass after refraction's (`behind`), and tells what is left to draw. */
export type OITSupport = (behind: Behind, renderer: Renderer, scene: SceneGraph, camWorld: Mat4, cam: CameraAttachment, aspect: number) => Behind;
let oitSupport: OITSupport | undefined;
/** @internal */
export function setOITSupport(s: OITSupport | undefined): void {
	oitSupport = s;
}
/** @internal What `useOcclusionCulling()` installs (see ./occlusion.ts): for a pass, which meshes of those in view it `hides`, and the `test` that ends it and asks about the next frames. */
export type OcclusionSupport = (renderer: Renderer, cam: CameraAttachment, camWorld: Mat4, reverseZ: boolean) => { hides(node: SceneNode, box: AABB): boolean; test(viewProj: Mat4, end: () => void): void } | undefined;
let occlusionSupport: OcclusionSupport | undefined;
/** @internal */
export function setOcclusionSupport(s: OcclusionSupport | undefined): void {
	occlusionSupport = s;
}
/** @internal Whether glass shows what is behind it by itself, and so is drawn solid, into the depth too. */
export const refracting = (): boolean => !!refractionSupport;
/** @internal Installs refraction for a loaded model, unless the app chose already. */
export async function loadRefraction(): Promise<void> {
	if (refractionSupport !== undefined) return;
	try {
		await useRefraction();
	} catch (e) {
		console.warn(`ather3d: could not load the refraction code, so glass is see-through without bending (${e})`);
	}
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
			draw(scene, viewProj, mu, format, behind) {
				const data = (scene.background as ResourceHandle<TextureData>).value;
				const tex = _uploadedTextures.get(data);
				if (!tex) return;
				const mode = data.cube ? 'cube' : scene.backgroundMapping === 'screen' ? 'screen' : 'sky';
				const slot = mode === 'screen' ? 0 : 23;
				const key = mode + (format ?? '');
				let p = pipes.get(key);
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
						...(format ? { colorTarget: format } : {}),
						materialTextures: [{ slot, glslName: slot ? 'u_envMapTex' : 'u_baseColorTex', fallback: 'white', ...(mode === 'cube' ? { cube: true } : {}) }],
					});
					pipes.set(key, p);
				}
				b.bindPipeline(p);
				mu.fill(0, 0, MATERIAL_UNIFORM_FLOATS);
				mu[4] = data.format.endsWith('srgb') ? 0 : 1;
				mu[5] = scene.backgroundBlurriness;
				mu[6] = !format ? 0 : format === 'rgba8unorm-srgb' ? 1 : behind ? 3 : 2;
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
export function packUVTransform(mu: Float32Array, o: number, t: TextureTransform): void {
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
	/**
	 * Each shadow's size in texels (default `1024`), when one light casts the frame's only shadow; with more, each
	 * takes half that (at least 256). A light's `shadow.mapSize` sets its own, after `useShadowMapSizes()`.
	 */
	readonly shadowMapSize?: number;
	/**
	 * Optional budget: most directional, point, spot and rect area lights this renderer shades a frame (default: all
	 * of them). Past it the extra ones are skipped, shadow-casting ones last. Each light costs every lit pixel a
	 * little, so this caps the cost of scenes you don't control; it changes no shader.
	 */
	readonly maxLights?: number;
	/**
	 * Optional budget: most shadow-map tiles this renderer draws a frame (default: all of them). A directional or
	 * spot light takes 1, a point light 6 (one per cube face) and a rect area light 2 (its 1 more of back faces isn't counted).
	 * Shadow-casting lights past it draw unshadowed.
	 */
	readonly maxShadowTiles?: number;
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
	/** `TEXCOORD_1..3`, `COLOR_0`, `TEXCOORD_4..11` and `TEXCOORD_1..16` buffers (null when the mesh lacks one). */
	readonly uvBuffers: readonly (GPUBufferRef | null)[];
	/** Zeros, bound for a UV set a material reads but the mesh lacks. */
	zeroUvBuffer: GPUBufferRef | null;
	zeroMoreUvBuffer?: GPUBufferRef;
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

/** Whether `b` draws with the plan of `a`: they differ in nothing but numbers that go into uniforms, whatever those are. */
const alike = (a: MaterialData, b: MaterialData): boolean => {
	for (const k in a) if (a[k as keyof MaterialData] !== b[k as keyof MaterialData] && k !== 'baseColor' && k !== 'roughness' && k !== 'metallic' && k !== 'emissiveFactor') return false;
	return true;
};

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
	/** The texture of each slot it samples, by the slot's index. */
	readonly textures: ReadonlyArray<readonly [number, TextureData]>;
	/** Slots that sample a merged texture (to fit the device's texture units): their index and its GPU texture. */
	readonly packed?: ReadonlyArray<readonly [number, GPUTextureRef]>;
	/** Bit k: reads `TEXCOORD_k` (k = 1..3); bit 5: one past 3. */
	readonly uvSets: number;
	readonly def: ShadingModelDef;
	/** The shader blends local light probes, so each draw passes the ones near it in the object uniforms. */
	readonly localProbes?: boolean;
	/** The shader blends reflection probes into its environment lookups: each draw passes the ones near it too. */
	readonly reflections?: boolean;
	/** Its place among the frame's plans, which draws with one pipeline are grouped by: a material is set once. */
	order?: number;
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
	readonly colorTarget?: 'rgba16float' | 'rgba8unorm' | 'rgba8unorm-srgb' | 'rgba32uint' | undefined;
	/** Deferred lighting's version of the shader. */
	readonly rewrite?: PlanRewrite | undefined;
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
	vertexBuffer: GPUBufferRef;
	/** Its vertices in the frame a post-processor drew before (`[buffer, frame]`), kept for their motion. */
	previous?: [GPUBufferRef, number];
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
/** The texture packer (`./texture-pack.ts`), loaded the first time a material has more textures than fit. */
let _packer: typeof import('./texture-pack.ts') | Promise<unknown> | undefined;
/** Warns once when something is `on` that the effect `fx` draws, and it isn't installed: what `needs` which call. */
function needsEffect(on: unknown, fx: 'fog' | 'clip' | 'tone' | 'lut' | 'cookies' | 'cascades' | 'mapSize', needs: string, from = 'shading'): void {
	if (on && !_warnedEffects.has(fx) && (fx === 'mapSize' || !effects.some((e) => e[fx] !== undefined))) _warnedEffects.add(fx), console.warn(`ather3d: ${needs}() from 'ather3d/${from}'`);
}

/**
 * Places square shadow tiles of `sizes` texels in an atlas: each is snapped to the smallest times a power of two,
 * and they go largest first along a Z-order curve, which packs such squares without gaps. While the atlas would
 * be over `maxDim` on a side, the largest tiles are halved. Returns each tile's `[x, y, size]` and the atlas size.
 */
export function packShadowTiles(sizes: readonly number[], maxDim: number): { at: Array<readonly [number, number, number]>; w: number; h: number } {
	if (!sizes.length) return { at: [], w: 0, h: 0 };
	let unit = Math.min(...sizes);
	const k = sizes.map((s) => Math.max(0, Math.round(Math.log2(s / unit))));
	for (;;) {
		const at: Array<readonly [number, number, number]> = [];
		let c = 0, w = 1, h = 1;
		for (const i of k.map((_, i) => i).sort((a, b) => k[b]! - k[a]!)) {
			// The curve's index: its even bits are x, its odd bits y.
			let x = 0, y = 0;
			for (let b = 0; c >> (2 * b); b++) (x |= ((c >> (2 * b)) & 1) << b), (y |= ((c >> (2 * b + 1)) & 1) << b);
			at[i] = [x * unit, y * unit, unit << k[i]!];
			c += 4 ** k[i]!;
		}
		while (w * h < c) w === h ? (w *= 2) : (h *= 2);
		const top = Math.max(...k);
		if (Math.max(w, h) * unit <= maxDim || (!top && unit <= 16)) return { at, w: w * unit, h: h * unit };
		if (top) k.forEach((v, i) => v === top && (k[i] = v - 1));
		else unit >>= 1;
	}
}

/** Equal tiles of `size` in a grid as wide as it is tall, or twice as wide, shrunk to fit `maxDim`. */
function gridShadowTiles(n: number, size: number, maxDim: number): ReturnType<typeof packShadowTiles> {
	let w = n && 1, h = w;
	while (w * h < n) w === h ? (w *= 2) : (h *= 2);
	while (w * size > maxDim && size > 16) size >>= 1;
	return { at: Array.from({ length: n }, (_, i) => [(i % w) * size, Math.floor(i / w) * size, size] as const), w: w * size, h: h * size };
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
	private _lut: object | null = null;
	private readonly _pipelineCache = new Map<string, GPUPipelineRef>();
	private readonly _shaderCache = new Map<string, number>();
	private readonly _instanceBuffers = new Map<Float32Array, { ref: GPUBufferRef; frame: number }>();
	/** @internal */
	readonly _deformedBuffers = new Map<SceneNode, DeformedBufferEntry>();
	private _frameNumber = 0;
	/** @internal */
	_disposed = false;
	private readonly _shadowMapSize: number;
	private _shadowAtlasW: number;
	private _shadowAtlasH: number;
	private readonly _maxLights: number;
	private readonly _maxTiles: number;
	private readonly _ambientIntensity: number;
	private readonly _shadowBias: number;

	/** @internal The last frame's projection. */
	readonly _proj = createMat4();
	private readonly _view = createMat4();
	/** @internal */
	readonly _viewProj = createMat4();
	private readonly _lightProj = createMat4();
	private readonly _lightView = createMat4();
	private readonly _lightVP = createMat4();
	private readonly _normalMat = createMat4();
	private readonly _frameUniforms = new Float32Array(FRAME_LAYOUT.size);
	/** The light table (`LIGHT_TABLE_WIDTH` in ather3d/shading), grown 4096 floats (a row) at a time. */
	private _lightData = new Float32Array(4096);
	private readonly _matUniforms = new Float32Array(MATERIAL_UNIFORM_FLOATS + MATERIAL_TEXTURE_SLOT_COUNT * 8 + MAX_CLIP_PLANES * 4);
	private readonly _matTexRefs: Array<GPUTextureRef | null> = new Array(MATERIAL_TEXTURE_SLOT_COUNT).fill(null);
	/** Textures merged to fit the device's texture units (`./texture-pack.ts`) on the GPU, with what they were made from. */
	private readonly _packed = new Map<TextureData, readonly [readonly TextureData[], GPUTextureRef]>();
	private readonly _customKeyBySpec = new WeakMap<CustomShaderSpec, string>();
	private readonly _customIdBySource = new Map<string, number>();
	private readonly _frustum = new Frustum();
	/** @internal */
	readonly _worldAABB: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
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
				/** Changes the projection before it is used. */
				adjust?(projection: Mat4): void;
				/** `rgba8unorm-srgb`: a render target's tone-mapped color, which the texture encodes; otherwise linear HDR. */
				readonly format?: 'rgba16float' | 'rgba8unorm' | 'rgba8unorm-srgb';
				/** Draw `scene.background` texture into this target when set (false for reflection-probe captures). */
				readonly keepBg?: boolean;
				/** Optional custom projection matrix (for WebXR eye views). */
				readonly projection?: Mat4;
				/** Another view of the frame just drawn (an XR eye): its deformed meshes and shadow maps are reused. */
				readonly again?: boolean;
				/** What shows through transmissive meshes (./refraction.ts): which meshes this pass draws. */
				readonly behind?: See;
				/** The pass whose colors this one's are to be like (`undefined`: the canvas's), whatever its format (./oit.ts). */
				readonly like?: Renderer['_target'];
		  }
		| undefined;

	constructor(options: RendererOptions) {
		this.backend = options.backend;
		this._shadowMapSize = options.shadowMapSize ?? 1024;
		this._shadowAtlasW = this._shadowMapSize;
		this._shadowAtlasH = this._shadowMapSize;
		this._maxLights = Math.max(Math.round(options.maxLights ?? Infinity), 0);
		this._maxTiles = Math.max(Math.round(options.maxShadowTiles ?? Infinity), 0);
		this._ambientIntensity = options.ambientIntensity ?? 0.14;
		this._shadowBias = options.shadowBias ?? 0.0025;
		this.shadowType = options.shadowType ?? 'pcf';
		this.meshDeformation = options.meshDeformation ?? 'gpu';
	}

	/** Grows the shadow atlas to at least `w` × `h` (it never shrinks, so frames don't remake it back and forth). */
	private _ensureShadowAtlas(w: number, h: number): void {
		if (w <= this._shadowAtlasW && h <= this._shadowAtlasH) return;
		w = Math.max(w, this._shadowAtlasW);
		h = Math.max(h, this._shadowAtlasH);
		if (this._shadowMap) this.backend.destroyTexture(this._shadowMap);
		this._disposeVSM();
		this._shadowMap = this.backend.createTexture({
			label: 'ShadowAtlas',
			width: w,
			height: h,
			format: 'depth32float',
			usage: 'shadow-map',
		});
		this._shadowAtlasW = w;
		this._shadowAtlasH = h;
	}

	/** Creates the VSM resources at the atlas size, or returns `false` (warning once) when VSM can't run. */
	private _ensureVSM(): boolean {
		if (!this._vsm && vsmSupport) {
			this._vsm = vsmSupport.create(this.backend, this._shadowAtlasW, this._shadowAtlasH);
		}
		if (!this._vsm && !this._warnedVSM) {
			this._warnedVSM = true;
			console.warn("ather3d: 'vsm' shadows need useVSMShadows(); using 'pcf-soft'.");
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
			label: 'ShadowAtlas',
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

	/** @internal */
	_effectiveAlphaMode(mat: MaterialData): 'opaque' | 'mask' | 'blend' {
		if (mat.alphaMode !== undefined) return mat.alphaMode;
		if (mat.blend || ((mat.shading ?? 'pbr') === 'physical' && (mat.transmission ?? 0) > 0)) return 'blend';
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
		{ probe = false, localProbes = false, reflections = false, hdr, colorTarget, topology, corners: cornerOption = false, rewrite }: PlanOptions = {},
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
		const alphaMode = rewrite?.solid ? mat.alphaMode ?? 'opaque' : this._effectiveAlphaMode(mat);
		const usesShadows = receiveShadows && def.lit;
		const envCombine = shading === 'unlit' || shading === 'lambert' || shading === 'phong' ? mat.envMapCombine ?? (mat.envMapMode === 'refraction' ? 'multiply' : undefined) : undefined;
		const envRefraction = !!envCombine && mat.envMapMode === 'refraction';
		const objectSpaceNormals = mat.normalMapType === 'object';
		const lightProbe = probe && def.lit && !caster && customSpec?.kind !== 'raw';
		// Vertex colors tint the base color in the main pass (shadows, as in Three.js, ignore them).
		const vertexColors = !!mat.vertexColors && !caster && customSpec?.kind !== 'raw';
		const local = lightProbe && localProbes;
		// Fog, clipping planes, tone mapping, rect lights and cookies, when installed: their part of the key and the graph.
		let fxKey = '';
		let lookups = 0;
		const fxGraph: Partial<MaterialGraph> = {};
		const output = caster ? undefined : hdr;
		needsEffect(mat.clippingPlanes?.length, 'clip', 'clipping planes need useClippingPlanes');
		needsEffect(mat.toneMapped === false, 'tone', 'tone mapping options need useToneMapping');
		if (customSpec?.kind !== 'raw') for (const e of effects) {
			if (rewrite?.geometry === !e.clip) continue;
			const d = e.draw(mat, !!caster, !!output && output !== 'srgb');
			if (d) (fxKey += d[0]), Object.assign(fxGraph, d[1]), (lookups |= d[2] ?? 0);
		}

		// The slots it samples, each texture once.
		const entries: Array<{ readonly meta: (typeof def.textures & {})[number]; readonly texData: TextureData; readonly uvSet: UVSet; readonly xf: TextureTransform | undefined; readonly cube: TextureData['cube'] }> = [];
		for (const meta of textureSlotsOf(def)) {
			// A shadow caster samples only what shapes its silhouette.
			if (caster && meta.slot !== 'displacement' && !(alphaMode === 'mask' && (meta.slot === 'baseColor' || meta.slot === 'alpha'))) continue;
			// Unlit and Lambert read a specular map only as the environment's weight.
			if (meta.slot === 'specular' && !envCombine && (shading === 'unlit' || shading === 'lambert')) continue;
			const handle = slotTexture(mat, meta.slot, def, sceneEnv);
			if (!handle || !slotAllowedForModel(meta.slot, def)) continue;
			const texData = handle.value;
			// Environment maps, custom materials (not their shadows) and, with useCubeMaps(), other maps can be cube textures.
			const { cube } = texData;
			if (cube && meta.slot !== 'envMap' && (customSpec ? caster : !effects.some((e) => e.cubes?.(meta.slot)))) continue;
			const xf = mat.textureTransforms?.[meta.slot];
			const tc = xf?.texCoord ?? 0;
			entries.push({ meta, texData, uvSet: tc > 3 && wide ? 0 : tc, xf, cube });
		}
		// The device's texture units, less those the renderer binds itself: the shadow map, the light table, the probe
		// tables, the lookup textures and (WebGL 2, rect light soft shadows) the shadow map's raw depths.
		const env = reflections && !caster && entries.some((e) => e.meta.slot === 'envMap');
		const units = [...new Set(entries.map((e) => e.texData))];
		const budget = (this.backend.maxFragmentTextures ?? 16) - (caster ? 0 : +usesShadows + +(def.lit || shading === 'custom') + +(local || env) + +env + (lookups & 1 && usesShadows && !vsm ? 1 : 0) + [...lookups.toString(2)].filter((b) => b === '1').length) - (rewrite?.textures?.length ?? 0);
		const packed: Array<readonly [number, GPUTextureRef]> = [];
		/** What each texture is sampled from: itself, or the texture it was merged into (none: left out). */
		let sampled: ReadonlyMap<TextureData, TextureData> | undefined;
		if (units.length > budget) {
			// Until the packer has loaded, the first that fit.
			if (_packer && 'fitTextures' in _packer) {
				sampled = _packer.fitTextures(entries.map((e) => ({ slot: e.meta.slot, texture: e.texData, uv: `${e.uvSet}${e.xf ? JSON.stringify(e.xf) : ''}` })), budget, shading, this.backend.maxFragmentTextures ?? 16, rewrite && rewrite.geometry === undefined ? 1 : 0);
				// Drawn after the G-buffer pass (./deferred.ts), it needed the unit its hidden pixels are found with.
				if (new Set(sampled.values()).size > budget) rewrite = undefined;
			} else {
				_packer ??= import('./texture-pack.ts').then((m) => (_packer = m));
				sampled = new Map(units.slice(0, Math.max(budget, 0)).map((t) => [t, t]));
			}
		}

		const bindings: MaterialTextureBinding[] = [];
		const declaredSlots: PipelineTextureSlot[] = [];
		const leaderByTexture = new Map<TextureData, { slot: MaterialTextureSlot; index: number }>();
		const transforms: TextureTransform[] = [];
		const transformIndexByKey = new Map<string, number>();
		const slotKeyParts: string[] = [];
		let uvSets = 0;
		for (const { meta, texData: original, uvSet, xf, cube } of entries) {
			const texData = sampled ? sampled.get(original) : original;
			if (!texData) continue;
			const existingLeader = leaderByTexture.get(texData);
			if (!existingLeader) {
				leaderByTexture.set(texData, { slot: meta.slot, index: meta.index });
				declaredSlots.push({ slot: meta.index, glslName: `u_${meta.slot}Tex`, fallback: meta.fallback ?? 'white', ...(cube ? { cube } : {}) });
				if (texData !== original) packed.push([meta.index, this._packedTexture(texData, entries.filter((e) => sampled!.get(e.texData) === texData).map((e) => e.texData))]);
			}
			uvSets |= uvSetBit(uvSet);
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
			slotKeyParts.push(`${meta.index}:${existingLeader ? existingLeader.index : ''}:${uvSet}:${uvTransform ?? ''}${cube || ''}`);
		}

		// Reflection probes wrap the environment lookup, so only materials with an environment can blend them.
		const reflect = reflections && !caster && customSpec?.kind !== 'raw' && bindings.some((b) => b.slot === 'envMap');
		const pipeColorTarget = caster ? (caster === 'moments' ? ('rg32uint' as const) : undefined) : colorTarget;
		const each = vertexColors && mat.vertexColors === 'instance';
		if (vertexColors) uvSets |= each ? 528 : 16;
		const key = `${topology ? `${topology}${wide ? 'w' : ''}${corners ? 'c' : ''}|` : ''}${vertexColors ? (each ? 'ic|' : 'vc|') : ''}${caster ? `caster:${caster}|` : ''}${shading}|${customKey}|${doubleSided ? 'ds' : 'ccw'}|${alphaMode}|${usesShadows ? (vsm ? 'vsm' : 'sh') : 'ns'}|${reverseZ ? 'rz' : 'sz'}|u${transforms.length}|${envCombine ?? ''}${envRefraction ? 'r' : ''}${objectSpaceNormals ? 'os' : ''}${lightProbe ? (local ? 'lpl' : 'lp') : ''}${reflect ? 'rp' : ''}${output ? `hdr${output}` : ''}${fxKey}${mat.depthTest === false ? 'nd' : ''}${mat.depthWrite === undefined ? '' : mat.depthWrite ? 'dw' : 'nw'}${rewrite?.key ?? ''}|${slotKeyParts.join(',')}`;
		const blend = !caster && (rewrite?.blend ?? (alphaMode === 'blend' && mat.blend));
		const pipeKey = key + (mirrored ? '|m' : '') + (blend ? JSON.stringify(blend) : '');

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
				const code = rewrite?.code ?? ((s: string) => s);
				const wgsl = code(compileToWGSL(graph, vsm), true);
				// The model may not look the environment up at all (Lambert): then it has no reflections to blend.
				if (wgsl.includes('var reflTex')) this._reflectShaders.add(key);
				shaderId = this.backend.createShader({
					label: `${shading}:${key}`,
					wgsl,
					glslVertex: code(glsl.vertex, false),
					glslFragment: code(glsl.fragment, false),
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
				...(caster === 'moments' ? { colorTarget: 'rg32uint' as const } : {}),
			} : {
				label: `Pipeline:${pipeKey}`,
				shaderId,
				...winding,
				// Quads always face the camera, whatever the mesh's winding.
				cullMode: doubleSided || primitive ? 'none' : 'back',
				...assembly,
				depthWrite: rewrite?.blend ? alphaMode !== 'blend' : mat.depthWrite ?? (alphaMode !== 'blend' || !!rewrite),
				...(mat.depthTest === false ? { depthTest: false } : {}),
				shadowPass: false,
				alphaBlend: alphaMode === 'blend' || !!rewrite?.blend,
				...(blend ? { blend } : {}),
				reverseZ,
				materialTextures: [...declaredSlots, ...(rewrite?.textures ?? [])],
				uvSets,
				receiveShadows: usesShadows,
				...(local ? { localProbes: true } : {}),
				...(this._reflectShaders.has(key) ? { reflectionProbes: true } : {}),
				...(lookups ? { lookupTextures: lookups } : {}),
				...(pipeColorTarget ? { colorTarget: pipeColorTarget } : {}),
			});
			this._pipelineCache.set(pipeKey, pipeline);
		}
		return {
			pipeline,
			transforms,
			textures: entries.map((e) => [e.meta.index, e.texData] as const),
			...(packed.length ? { packed } : {}),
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

	/** The GPU texture of `t`, merged from `from`: made the first time, and freed once one of them is. */
	private _packedTexture(t: TextureData, from: readonly TextureData[]): GPUTextureRef {
		let p = this._packed.get(t);
		if (!p) this._packed.set(t, (p = [from, this.backend.createTexture(textureDescriptor('ather3d:packed', t))]));
		return p[1];
	}

	/** Uploads a material's uniforms and textures, as its plan has them, and `more` textures, for the next draws. */
	private _setMaterial(scene: SceneGraph, mat: MaterialData, { def, transforms, textures, packed = [] }: MaterialDrawPlan, sceneEnv: ResourceHandle<TextureData> | null, lines = false, more: NonNullable<MaterialDrawPlan['packed']> = []): void {
		const mu = this._matUniforms;
		mu[0] = mat.baseColor[0];
		mu[1] = mat.baseColor[1];
		mu[2] = mat.baseColor[2];
		mu[3] = mat.baseColor[3];
		mu[4] = mat.metallic;
		mu[5] = mat.roughness;
		mu[6] = mat.ior ?? 1.5;
		mu[7] = mat.transmission ?? 0;
		// An emissive map alone glows as it is.
		for (let i = 0; i < 3; i++) mu[8 + i] = mat.emissiveFactor?.[i] ?? +!!mat.emissiveTexture;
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
		for (const [i, t] of textures) texRefs[i] = _uploadedTextures.get(t) ?? null;
		for (const [i, g] of [...packed, ...more]) texRefs[i] = g;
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
	 * @internal Binds a mesh's geometry for `plan` (none: the shared shadow pipeline, which reads only positions, or `noExtras`)
	 * and draws it: its indices once an instance; points and segments a quad's 6 indices once each, or, with their
	 * quads' corners as vertices (instanced meshes), all their quads once an instance. `bound`: the last draw bound it already.
	 */
	_drawGeometry(node: SceneNode, attachment: MeshAttachment, plan: MaterialDrawPlan | null, instanceCount: number, deformed: ReadonlyMap<SceneNode, DeformedBufferEntry>, buffers: (GPUBufferRef | null)[] = [], bound = false, shadow: 0 | 1 = 0): void {
		const geom = this._drawn(attachment);
		const uploaded = _uploadedGeometries.get(geom);
		if (uploaded && !bound) {
			const instBuf = attachment.instances ? this._getOrCreateInstanceBuffer(attachment.instances) : null;
			const d = deformed.get(node);
			const vBuf = d?.vertexBuffer ?? uploaded.vertexBuffer;
			const extras: (GPUBufferRef | null)[] = !plan ? buffers : this._uvBuffersFor(uploaded, geom, plan.uvSets, plan.uvSets & 512 ? this._instanceColors(attachment) : d?.colors?.buffer);
			if (plan?.segments) extras[4] = uploaded.distBuffer ?? null;
			this.backend.bindGeometry(vBuf, uploaded.indexBuffer, uploaded.indexFormat, instBuf, ...extras);
		}
		if (plan?.corners) this.backend.drawIndexed(geom.indices.length, instanceCount);
		else if (plan?.segments) this.backend.drawIndexed(6, geom.positions.length / 6);
		else if (geom.topology === 'points') this.backend.drawIndexed(6, geom.indices.length);
		else this.backend.drawIndexed(indexCountOf(attachment, geom, shadow), instanceCount);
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
			const size = k > 3 ? 32 : 2;
			return (uploaded[k > 3 ? 'zeroMoreUvBuffer' : 'zeroUvBuffer'] ??= this.backend.createBuffer({
				label: 'ather3d:zeroUV',
				byteLength: vc * 4 * size,
				usage: 'vertex',
				initialData: new Float32Array(vc * size),
			}));
		});
	}

	private _instanceColors({ instanceColors }: MeshAttachment): GPUBufferRef {
		if (!instanceColors) throw new Error("ather3d: vertexColors: 'instance' needs a mesh with instanceColors");
		return this._getOrCreateInstanceBuffer(instanceColors);
	}

	/** @internal */
	/** `keep`: from now on, drawn or not (compute shaders write it); `false`: no longer. */
	_getOrCreateInstanceBuffer(instances: Float32Array, keep?: boolean): GPUBufferRef {
		let b = this._instanceBuffers.get(instances);
		if (!b) this._instanceBuffers.set(instances, (b = { ref: this.backend.createBuffer({ label: 'ather3d:instances', byteLength: instances.byteLength, usage: 'vertex', initialData: instances }), frame: 0 }));
		b.frame = keep ? Infinity : keep === false ? this._frameNumber : Math.max(b.frame, this._frameNumber);
		return b.ref;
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
		if (entry.previous) this.backend.destroyBuffer(entry.previous[0]);
		this._deformedBuffers.delete(node);
	}

	/** Sets `_worldAABB` to a mesh's world bounds, as deformed this frame. */
	/** @internal */
	_bounds(node: SceneNode, { geometry, material, instances, instanceBounds }: MeshAttachment): void {
		const geom = geometry.value, mat = material.value;
		let bounds = this._deformedBuffers.get(node)?.bounds ?? geom.bounds;
		// A sprite turns to face the camera.
		if (geom.topology === 'sprite') bounds = _spriteBounds!(bounds, node.worldMatrix);
		if (instances && !instanceBounds) instancedBoundsAABB(this._worldAABB, bounds, node.worldMatrix, instances);
		else transformAABB(this._worldAABB, instanceBounds ?? bounds, node.worldMatrix);
		// Lines as wide as world units reach half that past their positions.
		if (geom.topology === 'lines' && mat.worldUnits) {
			const r = (mat.lineWidth ?? 1) / 2;
			for (let k = 0; k < 3; k++) (this._worldAABB.min[k]! -= r), (this._worldAABB.max[k]! += r);
		}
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
		let behind = target?.behind ? undefined : refractionSupport?.(this, scene, camWorld, cam, aspect);
		if (oitSupport && !target?.behind) behind = oitSupport(behind, this, scene, camWorld, cam, aspect);
		const see = target?.behind ?? behind?.[0];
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
		target?.adjust?.(this._proj);
		invertMat4(this._view, camWorld);
		multiplyMat4(this._viewProj, this._proj, this._view);

		const meshes: Array<{ node: SceneNode; attachment: MeshAttachment }> = [];
		const direct: Array<{ node: SceneNode; light: DirectLight }> = [];
		let ambientR = 0, ambientG = 0, ambientB = 0;
		let skyR = 0, skyG = 0, skyB = 0, groundR = 0, groundG = 0, groundB = 0;
		let hasAmbientLight = false;
		// Scene-wide and local (with a radius) light probes.
		const probes: SceneNode[] = [];
		const locals: SceneNode[] = [];
		const reflectors: SceneNode[] = [];
		const rects: SceneNode[] = [];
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
			} else if (a?.kind === 'rect-area-light') {
				rects.push(n);
			}
			for (let i = 0; i < n.children.length; i++) collect(n.children[i]!);
		};
		collect(scene.root);
		// Merged textures go with the first of their textures to go.
		for (const [t, [from, g]] of this._packed) if (from.some((f) => !_uploadedTextures.has(f))) this.backend.destroyTexture(g), this._packed.delete(t);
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

		// Keep lights in scene order within maxLights, promoting any shadow-casting lights past the cap into the front.
		const maxLights = this._maxLights;
		const maxTiles = this._maxTiles;
		const promoted: typeof direct = [];
		const kept: typeof direct = [];
		for (let i = 0; i < direct.length; i++) {
			const d = direct[i]!;
			if (i >= maxLights && d.light.castShadow) promoted.push(d);
			else kept.push(d);
		}
		const ordered = promoted.length > 0 ? [...promoted, ...kept] : direct;
		const lightCount = Math.min(ordered.length, maxLights);
		const rectSlots = Math.min(rects.length, maxLights - lightCount);

		// Plan the frame's shadow tiles (1 per directional/spot, 6 per point, 2 per rect light, up to maxTiles, and 1 more for a rect light's back faces), in the
		// order the lights take them, and each one's size; then pack them into the atlas.
		const cascades = effects.find((e) => e.cascades);
		/** The tiles `l` takes after the first `used`: cascades, as many as the budget still holds. */
		const tilesOf = (l: DirectLight, used: number): number =>
			l.kind === 'point-light' ? 6 : (needsEffect(l.shadow?.cascades, 'cascades', 'shadow.cascades needs useCascadedShadows', 'renderer'), (cascades && l.kind === 'directional-light' && Math.min(~~l.shadow?.cascades!, maxTiles - used)) || 1);
		const planned: Array<readonly [number, LightShadowOptions | undefined]> = [];
		let plannedTiles = 0, spent = 0;
		/** `extra`: tiles the budget doesn't count. */
		const plan = (need: number, opts: LightShadowOptions | undefined, extra = 0): void => {
			if (spent + need <= maxTiles) planned.push([need + extra, opts]), (spent += need), (plannedTiles += need + extra);
		};
		for (let i = 0; i < lightCount; i++) {
			const l = ordered[i]!.light;
			if (l.castShadow) plan(tilesOf(l, plannedTiles), l.shadow);
		}
		const lightTiles = plannedTiles;
		// A rect light's front, sides, and back faces, which VSM doesn't use.
		const rectTiles = effects.some((e) => e.rectShadows) ? (this.shadowType === 'vsm' && vsmSupport ? 2 : 3) : 0;
		for (let i = 0; i < rectSlots; i++) {
			const a = rects[i]!.attachment as RectAreaLightAttachment;
			if (a.castShadow && rectTiles) plan(2, a.shadow, rectTiles - 2);
		}
		const S = this._shadowMapSize;
		const fallback = plannedTiles > 1 ? Math.max(256, Math.floor(S / 2)) : S;
		const sizes: number[] = [];
		const maxDim = this.backend.maxTextureSize ?? 8192;
		for (const [need, opts] of planned) for (let k = 0; k < need; k++) needsEffect(!shadowPacker && opts?.mapSize, 'mapSize', 'shadow.mapSize needs useShadowMapSizes', 'renderer'), sizes.push(Math.max(16, (shadowPacker && opts?.mapSize) || fallback));
		const packed = shadowPacker ? shadowPacker(sizes, maxDim) : gridShadowTiles(sizes.length, fallback, maxDim);
		this._ensureShadowAtlas(packed.w, packed.h);
		const vsm = this.shadowType === 'vsm' && plannedTiles > 0 && this._ensureVSM() ? this._vsm : null;
		const atlasW = this._shadowAtlasW, atlasH = this._shadowAtlasH;
		/** A tile's size in texels. */
		const tileSize = (tile: number): number => packed.at[tile]![2];

		const fu = this._frameUniforms;
		fu.fill(0);
		const probeCode = probe ? extraMapCode()! : undefined;
		probeCode?.sumProbes(probes, fu, FRAME_LAYOUT.probe, 4);
		// The light table: the lights, then the rect lights, then the shadow tiles, 6 texels each.
		const tileBase = (lightCount + rectSlots) * 4;
		let need = Math.ceil(((tileBase + plannedTiles * 6) * 4) / 4096) * 4096 || 4096;
		if (this._lightData.length < need) this._lightData = new Float32Array(need);
		let ld = this._lightData;
		ld.fill(0);
		/** Where tile `t`'s 24 floats start. */
		const tileAt = (t: number): number => (tileBase + t * 6) * 4;
		let nextTile = 0;
		let firstShadowLight = -1;
		let firstShadowBias = this._shadowBias;
		const tilePasses: ShadowPass[] = [];
		const writeTile = (tile: number, label: string, bias: number, nBias: number, z: number, opts: LightShadowOptions | undefined, vp: ArrayLike<number> = this._lightVP): void => {
			const [x, y, size] = packed.at[tile]!;
			const at = tileAt(tile);
			ld.set(vp, at);
			ld.set([x / atlasW, y / atlasH, size / atlasW, size / atlasH, vsm ? Math.max(opts?.radius ?? 8, 0) : bias, nBias, z, Math.min(Math.max(opts?.intensity ?? 0.75, 0), 1)], at + 16);
			if (tile === 0) firstShadowBias = bias;
			tilePasses.push({ tile, label, viewport: [x, y, size, size] });
		};

		for (let i = 0; i < lightCount; i++) {
			const { node, light } = ordered[i]!;
			const o = i * 16;
			const m = node.worldMatrix;
			let px = m[12]!, py = m[13]!, pz = m[14]!;
			const aim = light.kind === 'point-light' ? undefined : light.direction;
			if (light.kind === 'directional-light' && Math.hypot(px, py, pz) < 1e-4 && light.target === undefined && !aim) {
				// Legacy default for a directional light left at the origin.
				px = 5; py = 10; pz = 5;
			}
			ld[o] = px;
			ld[o + 1] = py;
			ld[o + 2] = pz;
			ld[o + 3] = light.kind === 'directional-light' ? 0 : light.kind === 'point-light' ? 1 : 2;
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
				ld[o + 4] = dx;
				ld[o + 5] = dy;
				ld[o + 6] = dz;
			}
			if (light.kind !== 'directional-light') {
				ld[o + 7] = Math.max(light.range ?? 0, 0);
				ld[o + 11] = light.decay ?? 2;
			}
			ld[o + 8] = light.color[0] * light.intensity;
			ld[o + 9] = light.color[1] * light.intensity;
			ld[o + 10] = light.color[2] * light.intensity;
			if (light.kind === 'spot-light') {
				const angle = Math.min(Math.max(light.angle ?? Math.PI / 6, 1e-3), Math.PI / 2 - 1e-3);
				const penumbra = Math.min(Math.max(light.penumbra ?? 0, 0), 1);
				const cosOuter = Math.cos(angle);
				ld[o + 12] = cosOuter;
				ld[o + 13] = Math.max(Math.cos(angle * (1 - penumbra)), cosOuter + 1e-4);
			}

			// Default: light does not cast shadows
			ld[o + 14] = -1;
			ld[o + 15] = 0;

			if (!light.castShadow) continue;
			const need = tilesOf(light, nextTile);
			if (nextTile + need > lightTiles) continue;

			const startTile = nextTile;
			ld[o + 14] = startTile;
			ld[o + 15] = need;
			if (firstShadowLight < 0) firstShadowLight = i;

			const eye: Vec3 = [px, py, pz];
			const opts = light.shadow;
			const near = opts?.near ?? 0.1;
			const texels = opts?.normalBias ?? 1;

			if (light.kind === 'point-light') {
				const far = opts?.far ?? (light.range && light.range > 0 ? light.range : 60);
				const bias = opts?.bias ?? 0.0002;
				const nBias = (texels * 2) / tileSize(startTile);
				perspectiveZeroToOne(this._lightProj, Math.PI / 2, 1, near, far, false);
				for (let f = 0; f < 6; f++) {
					const face = POINT_SHADOW_FACES[f]!;
					lookAtMat4(this._lightView, eye, [eye[0] + face.dir[0], eye[1] + face.dir[1], eye[2] + face.dir[2]], face.up);
					multiplyMat4(this._lightVP, this._lightProj, this._lightView);
					writeTile(startTile + f, `PointShadowPass:${f}`, bias, nBias, 1 / far, opts);
				}
			} else if (light.kind === 'spot-light') {
				const dir: Vec3 = [ld[o + 4]!, ld[o + 5]!, ld[o + 6]!];
				const up: Vec3 = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
				const far = opts?.far ?? (light.range && light.range > 0 ? light.range : 60);
				const angle = Math.acos(ld[o + 12]!);
				perspectiveZeroToOne(this._lightProj, Math.min(angle * 2 + 0.05, Math.PI - 0.01), 1, near, far, false);
				lookAtMat4(this._lightView, eye, [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]], up);
				multiplyMat4(this._lightVP, this._lightProj, this._lightView);
				const nBias = (texels * 2 * Math.tan(angle + 0.025)) / tileSize(startTile);
				const bias = opts?.bias ?? 0.0001;
				writeTile(startTile, 'SpotShadowPass', bias, nBias, 1 / far, opts);
			} else {
				const dir: Vec3 = [ld[o + 4]!, ld[o + 5]!, ld[o + 6]!];
				const up: Vec3 = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
				if (opts?.cascades && cascades) {
					ld[o + 15] = -need;
					cascades.cascades!(light, dir, up, packed.at.slice(startTile, startTile + need), camWorld, this._proj, cam, target?.again, this._shadowBias, (k, vp, bias, nBias, depth) => {
						this._lightVP.set(vp);
						writeTile(startTile + k, `CascadeShadowPass:${k}`, bias, nBias, -1 / depth, opts);
					});
					nextTile += need;
					continue;
				}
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
				const nBias = (texels * 2 * extent) / tileSize(startTile);
				const bias = opts?.bias ?? this._shadowBias;
				writeTile(startTile, 'DirectionalShadowPass', bias, nBias, -1 / far, opts);
			}
			nextTile += need;
		}

		fu.set(this._viewProj, FRAME_LAYOUT.viewProj);
		// The shaders' view direction runs to cameraPos. An orthographic camera views along one direction everywhere,
		// so its cameraPos is put far behind it, where those directions are all the same to float precision.
		const far = ortho ? Math.max(cam.far, 1) * 1e3 : 0;
		const back = far / (Math.hypot(camWorld[8]!, camWorld[9]!, camWorld[10]!) || 1);
		fu[FRAME_LAYOUT.lightTable + 3] = far;
		fu[FRAME_LAYOUT.cameraPos] = camWorld[12]! + camWorld[8]! * back;
		fu[FRAME_LAYOUT.cameraPos + 1] = camWorld[13]! + camWorld[9]! * back;
		fu[FRAME_LAYOUT.cameraPos + 2] = camWorld[14]! + camWorld[10]! * back;
		for (let c = 0; c < 2; c++) {
			const x = camWorld[c * 4]!, y = camWorld[c * 4 + 1]!, z = camWorld[c * 4 + 2]!;
			const inv = 1 / (Math.hypot(x, y, z) || 1);
			fu.set([x * inv, y * inv, z * inv, 0], c ? FRAME_LAYOUT.cameraUp : FRAME_LAYOUT.cameraRight);
		}
		// What the main pass draws into.
		const into = target?.pass.colorTexture?.descriptor ?? (this.backend as { readonly canvas?: { readonly width: number; readonly height: number } }).canvas;
		if (_spriteBounds || _segmentGeometry || effects.length) {
			// Points, lines and splats size themselves in pixels of what the pass draws into, and shrink with distance under a
			// perspective camera; lines in world units, and the shadows of both, need the pixels a world unit spans.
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
		const sw = FRAME_LAYOUT.shadowParams + 3;

		// Fog, exposure and clipping planes, once installed; without them, a warning.
		let extra = 0, after: (() => void) | undefined;
		const frameLights: FrameLights = {
			rectLights: rects,
			lightCount,
			rectSlots,
			get table() {
				return ld;
			},
			append: (texels) => {
				const at = need, end = Math.ceil((at + texels * 4) / 4096) * 4096;
				if (ld.length < end) (this._lightData = new Float32Array(end)).set(ld), (ld = this._lightData);
				ld.fill(0, at, end);
				need = end;
				return at / 4;
			},
			compute: (rows, fill) => void ((extra = rows), (after = fill)),
			backend: this.backend,
			lights: ordered,
			texture: uploadedTexture,
			rectTiles,
			nextTile: () => (nextTile < plannedTiles ? nextTile++ : -1),
			tileSize,
			writeTile,
			tilePasses,
		};
		for (const e of effects) e.frame(fu, scene, this, frameLights);
		fu[FRAME_LAYOUT.lightTable] = tileBase;
		fu[FRAME_LAYOUT.lightTable + 1] = nextTile;
		this.backend.setLightData(ld.subarray(0, need), extra);
		after?.();
		needsEffect(scene.fog, 'fog', 'scene.fog needs useFog');
		needsEffect(rects.length, 'lut', 'rect area lights need useRectAreaLights');
		needsEffect(ordered.some((d) => d.light.map), 'cookies', 'light maps need useLightCookies');
		// Rect area lights' table, uploaded once it has loaded.
		for (const e of effects) {
			const t = e.lut?.();
			if (t && t !== this._lut) {
				this._lut = t;
				this.backend.setLookupTexture(this.backend.createTexture(t));
			}
		}
		needsEffect(this.clippingPlanes?.length, 'clip', 'clipping planes need useClippingPlanes');
		needsEffect((this.toneMapping ?? 'aces') !== 'aces' || (this.toneMappingExposure ?? 1) !== 1, 'tone', 'tone mapping options need useToneMapping');

		// Deform skinned / morphed meshes once, before the shadow and main passes. A second view of the same frame (an
		// XR eye) reuses the first one's deformed meshes and shadow maps (they don't depend on the camera).
		const again = !!target?.again || !!behind;
		const frame = again ? this._frameNumber : ++this._frameNumber;
		if (!again) {
			this._gpuDeformed = 0;
			this._cpuDeformed = 0;
			for (let i = 0; i < meshes.length; i++) this._updateDeformedMesh(meshes[i]!.node, meshes[i]!.attachment);
			if (this._gpuDeformed > 0) this._gpuDeformer?.flush();
		}
		// Free the instances no mesh has drawn for a while: an app that moves them hands over a new array each time.
		for (const [k, b] of this._instanceBuffers) if (b.frame < frame - 9) this.backend.destroyBuffer(b.ref), this._instanceBuffers.delete(k);
		// Free the vertex buffers of deformed meshes that left the scene, were hidden or stopped deforming.
		if (this._deformedBuffers.size > 0) {
			for (const [node, d] of this._deformedBuffers) {
				if (d.frame !== frame) this._releaseDeformed(node, d);
			}
		}
		const deformed = this._deformedBuffers;

		// Meshes of one material draw alike, so its plan is made once a frame: [main, shadow] pass, by what else shapes it.
		const plans = new Map<MaterialData, (MaterialDrawPlan | null)[]>();
		let planCount = 0;
		const made: [MaterialData, MaterialDrawPlan][] = [];
		const planOf = (mat: MaterialData, at: number, make: () => MaterialDrawPlan | null): MaterialDrawPlan | null => {
			let list = plans.get(mat);
			if (!list) plans.set(mat, (list = []));
			let p = list[at];
			if (p === undefined) {
				const last = made[at];
				p = list[at] = last && alike(last[0], mat) && alike(mat, last[0]) ? { ...last[1] } : make();
				if (p) (p.order = ++planCount), (made[at] = [mat, p]);
			}
			return p;
		};
		/** The geometry the last draw bound, if another draw can go on with it: shared and undeformed, not instanced. */
		let boundGeometry: GeometryData | null = null;
		const isBound = ({ node, attachment }: { node: SceneNode; attachment: MeshAttachment }, fresh: boolean): boolean => {
			const geom = attachment.geometry.value, last = fresh ? null : boundGeometry;
			boundGeometry = attachment.instances || geom.topology === 'lines' || deformed.has(node) ? null : geom;
			return boundGeometry !== null && boundGeometry === last;
		};

		let shadowDrawCalls = behind?.[1].shadowDrawCalls ?? 0;
		const hasShadowLight = tilePasses.length > 0;
		if (hasShadowLight && this._shadowPipelines !== null) {
			const cull = effects.find((e) => e.cull)?.cull;
			for (let p = 0; p < (again ? 0 : tilePasses.length); p++) {
				const tp = tilePasses[p]!;
				const at = tileAt(tp.tile);
				const vp = tp.vp ?? ld.slice(at, at + 16);
				const casters = cull?.(vp as Mat4, meshes, this._frustum, (m) => (this._bounds(m.node, m.attachment), this._worldAABB)) ?? meshes;
				// The first pass clears the atlas; another that no caster is in is left out.
				if (p && !casters.length) continue;
				fu.set(vp, FRAME_LAYOUT.lightViewProj);
				fu[sw] = vsm ? ld[at + 22]! : 0;
				this.backend.setFrameUniforms(fu, this._shadowMap);
				this.backend.beginPass({
					label: tp.label,
					kind: 'shadow',
					// The bits of 1.0, the far end, for VSM's integer maps.
					clearColor: [0x3f800000, 0, 0, 1],
					depthTexture: this._shadowMap,
					colorTexture: vsm?.moments ?? null,
					viewport: tp.viewport,
					clearDepth: p === 0,
				});
				const shared = vsm?.depth ?? this._shadowPipelines;
				let bound: GPUPipelineRef | null = null;
				let set: MaterialDrawPlan | null = null;
				for (let i = 0; i < casters.length; i++) {
					const entry = casters[i]!;
					if (!entry.attachment.castShadow) continue;
					const geom = entry.attachment.geometry.value;
					const topo = geom.topology === 'triangles' ? undefined : geom.topology;
					// Sprites cast no shadows (nor do Three.js's); points need usePrimitives(), as they do to draw.
					if (topo === 'sprite' || (topo === 'points' && !_spriteBounds)) continue;
					const instanceCount = instanceCountOf(entry.attachment, 1);
					if (instanceCount === 0) continue;

					const mat = entry.attachment.material.value;
					const mirrored = isMirrored(entry.node.worldMatrix);
					const plan = (): MaterialDrawPlan | null => this._casterPlan(mat, !!vsm, sceneEnv, mirrored, topo, cornersOf(entry.attachment));
					const caster = topo ? plan() : planOf(mat, mirrored ? 5 : 4, plan);
					// The shadow pass draws back faces; double-sided meshes draw both, as Three.js's shadowSide does.
					const pipe = caster?.pipeline ?? shared[mat.doubleSided || tp.both ? 1 : mirrored ? 2 : 0];
					const fresh = pipe !== bound;
					if (fresh) this.backend.bindPipeline((bound = pipe));
					if (caster && (fresh || caster !== set)) this._setMaterial(scene, mat, caster, sceneEnv, topo === 'lines');
					set = caster;
					normalMatrixFromMat4(this._normalMat, entry.node.worldMatrix);
					this.backend.setObjectUniforms(entry.node.worldMatrix, this._normalMat);
					this._drawGeometry(entry.node, entry.attachment, caster, instanceCount, deformed, undefined, isBound(entry, fresh), 1);
					shadowDrawCalls += 1;
				}
				this.backend.endPass();
			}
			if (!again) vsm?.blur(fu);
			// Restore tile 0 matrix in lightViewProj for backward-compatible readers and upload final main-pass frame uniforms.
			fu.set(ld.subarray(tileAt(0), tileAt(0) + 16), FRAME_LAYOUT.lightViewProj);
		}
		fu[sw] = vsm ? VSM_BLEED : 0;
		this.backend.setFrameUniforms(fu, vsm?.moments ?? this._shadowMap);

		this._frustum.setFromViewProjection(this._viewProj, useReverseZ);
		// Cull visible meshes and split into opaque (pipeline-sorted) vs transparent (back-to-front)
		interface DrawItem {
			readonly node: SceneNode;
			readonly attachment: MeshAttachment;
			readonly plan: MaterialDrawPlan;
			readonly instanceCount: number;
			readonly viewDepth: number;
			/** Where the draw's lists of local light probes and reflection probes start in the probe table, and their lengths (`ObjectUniforms.probe`). */
			probes?: Float32Array;
			readonly glass?: ReturnType<See>;
		}
		const opaqueList: DrawItem[] = [];
		const transparentList: DrawItem[] = [];
		const overlayList: DrawItem[] = [];
		const deferredList: DrawItem[] = [];
		const deferred = deferredSupport?.(this.backend, useReverseZ, target?.pass, into);
		let gbuffer: NonNullable<MaterialDrawPlan['packed']> = [];
		const vsmShaders = vsm ? vsmSupport!.shaders : undefined;
		const like = target && 'like' in target ? target.like : target;
		const output = { hdr: like && (like.format === 'rgba8unorm-srgb' ? 'srgb' as const : like.behind ? 'rgba16float' as const : like.format), colorTarget: target?.format };
		// Draws that blend local light probes or reflection probes, and their world bounds, which choose the probes.
		const probeDraws: DrawItem[] = [];
		const probeBounds: ProbeDraw[] = [];
		let culledNodes = 0;
		const occlusion = occlusionSupport?.(this, cam, camWorld, useReverseZ);

		for (let i = 0; i < meshes.length; i++) {
			const entry = meshes[i]!;
			const geom = entry.attachment.geometry.value;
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
			this._bounds(entry.node, entry.attachment);
			if (!this._frustum.intersectsAABB(this._worldAABB) || occlusion?.hides(entry.node, this._worldAABB)) {
				culledNodes += 1;
				continue;
			}
			const receiveSh = entry.attachment.receiveShadow && mat.receiveShadows !== false && hasShadowLight;
			const blend = this._effectiveAlphaMode(mat) === 'blend';
			const glass = see?.(entry.node, mat);
			if (glass === null) continue;
			for (const rewrite of (glass && [glass.rewrite]) || (!blend && !entry.attachment.placed && deferred?.mesh(mat, receiveSh, topology)) || [undefined]) {
				const geometry = rewrite?.geometry;
				const mirrored = isMirrored(entry.node.worldMatrix) !== !!target?.flip;
				const make = (): MaterialDrawPlan => this._buildMaterialPlan(mat, receiveSh && !geometry, useReverseZ, geometry ? undefined : vsmShaders, sceneEnv, undefined, mirrored, {
					probe,
					localProbes,
					reflections: !!refl,
					...(geometry ? { colorTarget: 'rgba32uint' } : output),
					rewrite,
					topology,
					corners: cornersOf(entry.attachment),
				});
				const plan = rewrite || topology ? make() : planOf(mat, +receiveSh + 2 * +mirrored, make)!;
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
					glass,
				};
				if (plan.localProbes || plan.reflections) {
					probeDraws.push(item);
					probeBounds.push({ bounds: { min: [...min], max: [...max] }, light: !!plan.localProbes, reflect: !!plan.reflections });
				}
				if (geometry) deferredList.push(item);
				else if (mat.depthTest === false) overlayList.push(item);
				else if (blend || (glass && !glass.rewrite.blend)) transparentList.push(item);
				else opaqueList.push(item);
			}
		}

		if (probeDraws.length) {
			const [table, ranges] = extraMapCode()!.probeTable(locals, refl?.records ?? [], probeBounds);
			probeDraws.forEach((d, i) => (d.probes = ranges[i]!));
			this.backend.setLightProbes(table, refl?.atlas);
		}

		// Minimize GPU pipeline and material switches for opaque; back-to-front for transparent
		const turn = (a: DrawItem, b: DrawItem): number => (a.attachment.order ?? 0) - (b.attachment.order ?? 0);
		for (const l of [opaqueList, deferredList]) l.sort((a, b) => turn(a, b) || a.plan.pipeline.id - b.plan.pipeline.id || (a.plan.order ?? 0) - (b.plan.order ?? 0));
		for (const l of [transparentList, overlayList]) l.sort((a, b) => turn(a, b) || a.viewDepth - b.viewDepth);

		let drawCalls = behind?.[1].drawCalls ?? 0;
		let triangles = behind?.[1].triangles ?? 0;
		let lastPipelineId = -1;

		const drawList = (list: readonly DrawItem[]): void => {
			let set: MaterialDrawPlan | undefined;
			boundGeometry = null;
			for (let i = 0; i < list.length; i++) {
				const item = list[i]!;
				const { pipeline } = item.plan;
				const fresh = pipeline.id !== lastPipelineId;
				if (fresh) {
					this.backend.bindPipeline(pipeline);
					lastPipelineId = pipeline.id;
				}
				const geom = item.attachment.geometry.value;
				if (fresh || item.plan !== set || item.glass) this._setMaterial(scene, item.attachment.material.value, item.plan, sceneEnv, geom.topology === 'lines', [...gbuffer, ...(item.glass?.seen ?? [])]);
				set = item.glass ? undefined : item.plan;

				normalMatrixFromMat4(this._normalMat, item.node.worldMatrix);
				this.backend.setObjectUniforms(item.node.worldMatrix, this._normalMat, item.probes);
				this._drawGeometry(item.node, item.attachment, item.plan, item.instanceCount, deformed, undefined, isBound(item, fresh));
				drawCalls += 1;
				if (!geom.topology || geom.topology === 'triangles') triangles += (indexCountOf(item.attachment, geom, 0) / 3) * item.instanceCount;
			}
		};

		if (deferredList.length) {
			gbuffer = deferred!.fill(() => drawList(deferredList));
			this.backend.setFrameUniforms(fu, vsm?.moments ?? this._shadowMap);
		}

		// scene.background: a color is the clear color (linear, sRGB-encoded as the shaders do; render targets take it
		// linear); a texture is drawn first.
		const bg = scene.background;
		const enc = (c: number): number => (target?.format ? c : c <= 0.0031308 ? 12.92 * Math.max(0, c) : Math.min(1, 1.055 * c ** (1 / 2.4) - 0.055));
		this.backend.beginPass({
			label: 'MainPBRPass',
			kind: 'main',
			clearColor: Array.isArray(bg) ? [enc(bg[0]), enc(bg[1]), enc(bg[2]), +!target?.behind] : target?.format ? [0.0049, 0.0072, 0.0116, +!target.behind] : [0.06, 0.08, 0.11, 1],
			reverseZ: useReverseZ,
			...target?.pass,
		});
		if (bg && !Array.isArray(bg) && (!target || target.keepBg)) {
			if (backgroundSupport) (this._background ??= backgroundSupport(this.backend)).draw(scene, this._viewProj, this._matUniforms, target?.format, !!target?.behind);
			else if (!this._warnedBackground) {
				this._warnedBackground = true;
				console.warn('ather3d: scene.background textures need useBackgroundTextures().');
			}
		}

		if (deferredList.length) {
			deferred!.light(this._viewProj, (mat, rewrite) => {
				const plan = this._buildMaterialPlan(mat, hasShadowLight, useReverseZ, vsmShaders, null, undefined, false, { ...output, rewrite });
				this.backend.bindPipeline(plan.pipeline);
				lastPipelineId = plan.pipeline.id;
				this._setMaterial(scene, mat, plan, null, false, gbuffer);
			});
			drawCalls++;
		}
		drawList(opaqueList);
		drawList(transparentList);
		drawList(overlayList);
		if (occlusion) occlusion.test(this._viewProj, () => this.backend.endPass());
		else this.backend.endPass();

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
		for (const l of this._packed.values()) this.backend.destroyTexture(l[1]);
		this._shadowPipelines?.forEach((q) => this.backend.destroyPipeline(q));
		this._disposeVSM();
		this._background?.dispose();
		this._background = null;
		for (const p of this._pipelineCache.values()) this.backend.destroyPipeline(p);
		for (const b of this._instanceBuffers.values()) this.backend.destroyBuffer(b.ref);
		for (const [node, d] of this._deformedBuffers) this._releaseDeformed(node, d);
		this._gpuDeformer?.dispose();
		this._gpuDeformer = null;
		this._pipelineCache.clear();
		this._shaderCache.clear();
		this._instanceBuffers.clear();
		this._shadowMap = null;
		this._shadowPipelines = null;
		this.backend.dispose();
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}

/** Number of instances a mesh attachment draws (1 when not instanced), in the main pass or (`1`) in shadow passes. */
export function instanceCountOf({ instances, drawRange }: MeshAttachment, shadow: 0 | 1 = 0): number {
	return instances ? (drawRange?.[shadow] ?? Math.floor(instances.length / 16)) : +(drawRange?.[shadow] !== 0);
}
const indexCountOf = ({ instances, drawRange }: MeshAttachment, geom: GeometryData, shadow: 0 | 1): number => (!instances && drawRange?.[shadow]) || geom.indices.length;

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
 * Sends a geometry's vertices to the GPU again after its `positions`, `normals` or `uvs` were changed in place, and fits
 * its bounds to them. Rays test the shape it had when one first did.
 */
export function updateGeometry(renderer: Renderer, { value }: ResourceHandle<GeometryData>): void {
	const up = _uploadedGeometries.get(value), { min, max } = computeAABBFromPositions(value.positions);
	if (up) renderer.backend.writeBuffer(up.vertexBuffer, interleaveVertices(value));
	for (let k = 0; k < 3; k++) (value.bounds.min[k] = min[k]!), (value.bounds.max[k] = max[k]!);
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
	const uvBuffers = [geometry.uvs1, geometry.uvs2, geometry.uvs3, geometry.colors, geometry.moreUVs, geometry.allUVs].map((a, k) => (a ? buffer(k === 3 ? 'colors' : `uv${k + 1}`, a) : null));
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
			for (const b of [vertexBuffer, indexBuffer, distBuffer, ...uvBuffers, record.zeroUvBuffer, record.zeroMoreUvBuffer, record.whiteBuffer]) if (b) backend.destroyBuffer(b);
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

/** @internal The GPU buffers `geometry` was uploaded to, until it is released. */
export const uploadedGeometry = (geometry: GeometryData): Pick<UploadedGeometry, 'vertexBuffer' | 'indexBuffer'> | undefined => _uploadedGeometries.get(geometry);

/** @internal The GPU texture `texture` was uploaded to, until it is released. */
export const uploadedTexture = (texture: TextureData): GPUTextureRef | undefined => _uploadedTextures.get(texture);

/** @internal Points an adopted texture at another GPU texture (a resized render target) and destroys the old one. */
export function readoptTexture(renderer: Renderer, texture: TextureData, gpuTex: GPUTextureRef): void {
	const old = _uploadedTextures.get(texture);
	_uploadedTextures.set(texture, gpuTex);
	const restorer = old && _restorers.get(old);
	if (restorer) _restorers.delete(old), _restorers.set(gpuTex, restorer);
	if (old && old !== gpuTex) renderer.backend.destroyTexture(old);
}

/** GPU-made textures (`adoptTexture`'s `restore`) to draw again after a device loss, which leaves them empty. */
const _restorers = new Map<GPUTextureRef, { readonly backend: GraphicsBackend; readonly restore: () => void }>();

/** What `texture` uploads as. */
function textureDescriptor(label: string, texture: TextureData): TextureDescriptor {
	return {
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
	};
}

export function uploadTexture(
	scene: SceneGraph,
	renderer: Renderer,
	label: string,
	texture: TextureData,
): ResourceHandle<TextureData> {
	const gpuTex = renderer.backend.createTexture(textureDescriptor(label, texture));
	let bytes = texture.data.byteLength;
	for (const m of texture.mipmaps ?? []) bytes += m.byteLength;
	return adoptTexture(scene, renderer, label, texture, gpuTex, bytes);
}

export { lightProbeFromEnvironment, prefilterEnvironment, type PrefilterOptions } from './pmrem.ts';
export { bakeReflectionProbes, updateReflectionProbes, type BakeReflectionOptions } from './reflection.ts';
export { useCascadedShadows } from './use-cascades.ts';
export { useOcclusionCulling } from './occlusion.ts';
export { useOIT } from './oit.ts';
export { useDeferredLighting } from './deferred.ts';
import { linearOutput } from './render-target.ts';
export { createRenderTarget, renderToTarget, type RenderTarget, type RenderTargetOptions } from './render-target.ts';
export { createAnimatedAVIF, type AnimatedAVIF, type AnimatedAVIFOptions } from './animated-avif.ts';
export { useStencil, type StencilOp, type StencilOptions } from './stencil.ts';
export { createVolumeTexture, type VolumeTexture, type VolumeTextureOptions } from './volume-texture.ts';
export { createLiveTexture, type LiveTexture, type LiveTextureOptions, type LiveTextureSource } from './live-texture.ts';
export { additiveBlend, maxBlend, multiplyBlend, premultipliedBlend, screenBlend, subtractiveBlend } from './blend-modes.ts';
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
