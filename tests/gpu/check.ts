// Real-GPU check, run by `npm run check:gpu` (scripts/check-gpu.mjs) in headless Chrome, and in any browser by the
// demo site's device test page (examples/device-test.ts).
// Compiles every shader variant on WebGPU and WebGL 2, then renders light and shadow scenes on
// both backends and checks pixel brightness. The unit tests use a mock backend that never
// compiles shaders, so this is the only check that catches WGSL/GLSL errors and wrong pixels.
import { SceneGraph, SceneNode, customMaterial, type ClipPlane, type GeometryData, type LightShadowOptions, lambertMaterial, matcapMaterial, pbrMaterial, skinMaterial, type BaseMaterialInput, phongMaterial, physicalMaterial, toonMaterial, unlitMaterial, type MaterialData, type MeshAttachment, type NodeAttachment, type OrthographicView, type RectAreaLightAttachment, type ResourceHandle, type SpotLightAttachment, type TextureData, type ToneMapping } from '../../src/core/index.ts';
import { WebXRManager } from '../../src/xr/index.ts';
import { HeadlessMockBackend, WebGL2Backend, WebGPUBackend, type CompressedTextureFormat, type GraphicsBackend } from '../../src/hal/index.ts';
import { createClusterBuilder } from '../../src/shading/cluster-compute.ts';
import { createBasisTranscoder, createDracoDecoder, createKTX2Video, loadGLTF, type DracoAttributeRequest } from '../../src/gltf/index.ts';
import { readKTX2 } from '../../src/gltf/ktx2.ts';
import { decodeImage } from '../../src/renderer/image.ts';
import { edgebreakerDraco, valenceDraco } from '../fixtures/draco.ts';
import { baselineJPEG, progressiveJPEG } from '../fixtures/jpeg.ts';
import { uastcKTX2, videoETC1S, videoMipmaps, videoUASTC } from '../fixtures/ktx2.ts';
import { losslessWebP, pictureAVIF } from '../fixtures/webp.ts';
import { animatedAVIF } from '../fixtures/avif.ts';
import { createSkeletonHelper, useMeshDeformation } from '../../src/animation/index.ts';
import { lineGeometry, lineMaterial, pointsGeometry, pointsMaterial, spriteGeometry, spriteMaterial } from '../../src/primitives/index.ts';
import { bounceAhead, bumpEachOther, createGPUParticles, createParticles, glowTexture, movingCollider, planeCollider, sphereCollider } from '../../src/particles/index.ts';
import { createSplats } from '../../src/splats/index.ts';
import { createText, traceTextGeometry } from '../../src/text/index.ts';
import { batchMeshes } from '../../src/optimize/index.ts';
import { createConeGeometry, createCylinderGeometry, createPlaneGeometry } from '../../src/shapes/index.ts';
import { composeTRS, createMat4, quatFromAxisAngle } from '../../src/math/index.ts';
import { importThreeMaterial, importThreeScene, importThreeTexture, whenThreeImagesReady, type ThreeObject3DLike, type ThreeTextureLike } from '../../src/interop-three/index.ts';
import { Renderer, additiveBlend, maxBlend, multiplyBlend, premultipliedBlend, screenBlend, subtractiveBlend, bakeReflectionProbes, createAnimatedAVIF, createLiveTexture, createRenderTarget, useRefraction, renderToTarget, updateReflectionProbes, createBoxGeometry, createSphereGeometry, lightProbeFromEnvironment, prefilterEnvironment, registerMaterial, uploadGeometry, uploadTexture, useBackgroundTextures, useCascadedShadows, useDeferredLighting, useShadowMapSizes, useVSMShadows, type FrameStats, type ShadowType } from '../../src/renderer/index.ts';
import { PostProcessor, bloomPass, colorGradePass, depthOfFieldPass, fxaaPass, motionBlurPass, outlinePass, smaaPass, ssaoPass, ssrPass, taaPass, toneMapPass, vignettePass, type PostPass } from '../../src/postprocessing/index.ts';
import {
	compileShadowToGLSL300, compileShadowToWGSL, compileToGLSL300, compileToWGSL, createBackgroundShaders, createVSMShaders, useClippingPlanes, useExtraMaps, useFog, useClusteredLighting, useCubeMaps, effects, FRAME_LAYOUT, useLightCookies, useLightCutoff, useRectAreaLights, useRectAreaLightShadows, useToneMapping,
	createCustomMaterial, createLambertMaterial, createMatcapMaterial, createPhongMaterial, createPhysicalMaterial, createStandardPBRMaterial, createToonMaterial, createUnlitMaterial,
	dot, f32, lightDir, sampleTexture, swizzle1, uv, vec3FromScalars, vec4FromVec3, worldNormal, type MaterialGraph, type ShaderSources,
} from '../../src/shading/index.ts';

export type Backend = 'webgpu' | 'webgl2';
export interface CheckResult {
	readonly ok: boolean;
	readonly detail: unknown;
}
type Vec3 = [number, number, number];
type Box = ReturnType<typeof uploadGeometry>;
type MatFn = (m: MaterialData) => ResourceHandle<MaterialData>;
type UploadFn = (name: string, geometry: GeometryData) => Box;
type TexFn = (name: string, texture: TextureData) => ResourceHandle<TextureData>;
type AddFn = (name: string, attachment: NodeAttachment, position?: Vec3) => void;
type PmremFn = (name: string, source: TextureData, options?: { cpu?: boolean; size?: number }) => ResourceHandle<TextureData>;
/** Luminance (0–255) at normalized screen coordinates, with `.rgb(x, y)` for per-channel inspection. */
type Probe = ((x: number, y: number) => number) & {
	readonly rgb: (x: number, y: number) => [number, number, number];
};

export interface Report {
	adapter: unknown;
	compiledVariants: number;
	results: Record<Backend, Record<string, CheckResult>>;
	/** Partly-shadowed pixels across one shadow edge, per filter: wider means softer. */
	edges: Record<string, number>;
	/** Milliseconds per frame deforming a 50,000-vertex, 60-joint mesh: main-thread time in `render()`, and until the GPU finished. */
	deformTiming: Record<string, { renderMs: number; untilIdleMs: number }>;
	/** ASCII brightness maps of scenes with a failed check (`#` dark … `.` bright). */
	maps: Record<string, string[]>;
	errors: string[];
}

const report: Report = { adapter: null, compiledVariants: 0, results: { webgpu: {}, webgl2: {} }, edges: {}, deformTiming: {}, maps: {}, errors: [] };
const errors = report.errors;
let timings = false;
const SIZE = 512;
/** The test camera sits at y = 14 looking straight down with a 60° FOV, so the view spans ±8.08 world units. */
const VIEW = 16.16;

/** Compiles every shader variant: the WGSL ones with a `device`, else the GLSL ones. */
async function compileCheck(device: GPUDevice | undefined): Promise<void> {
	const graphs: Array<[string, MaterialGraph]> = [];
	const makers = [['pbr', createStandardPBRMaterial], ['lambert', createLambertMaterial], ['phong', createPhongMaterial], ['toon', createToonMaterial], ['matcap', createMatcapMaterial], ['physical', createPhysicalMaterial], ['unlit', createUnlitMaterial]] as const;
	for (const [name, make] of makers) {
		for (const receiveShadows of [true, false]) {
			for (const tex of [false, true]) {
				const opts = {
					receiveShadows,
					hasBaseColorTexture: tex,
					hasMetallicRoughnessTexture: tex,
					hasNormalTexture: tex,
					hasOcclusionTexture: tex,
					hasEmissiveTexture: tex,
					alphaMode: tex ? 'mask' : 'opaque',
				};
				graphs.push([`${name}/shadows=${receiveShadows}/textures=${tex}`, (make as (o: object) => MaterialGraph)(opts)]);
			}
		}
	}
	graphs.push(['custom', createCustomMaterial(vec4FromVec3(vec3FromScalars(swizzle1(uv(), 'x'), dot(worldNormal(), lightDir()), f32(0.5)), f32(1)))]);
	// Physical extension maps, packed-texture aliasing (`sampleFrom`), `TEXCOORD_1` (`uvSet: 1`), and `KHR_texture_transform` (`uvTransformCount`).
	// Split across two variants so each stays well below WebGPU's 16-sampled-textures-per-stage hardware limit.
	graphs.push([
		'physical/ext-coat-sheen-trans-uv1',
		createPhysicalMaterial({
			receiveShadows: true,
			uvTransformCount: 2,
			textures: [
				{ slot: 'baseColor', uvSet: 1, uvTransform: 0 },
				{ slot: 'mr', uvTransform: 1 },
				{ slot: 'normal' },
				{ slot: 'clearcoat', uvTransform: 0 },
				{ slot: 'clearcoatRoughness', sampleFrom: 'clearcoat', uvTransform: 0 },
				{ slot: 'clearcoatNormal', uvSet: 1 },
				{ slot: 'sheenColor' },
				{ slot: 'sheenRoughness', sampleFrom: 'sheenColor' },
				{ slot: 'transmission' },
			],
		}),
	]);
	graphs.push([
		'physical/ext-spec-irid-vol-aniso',
		createPhysicalMaterial({
			receiveShadows: true,
			uvTransformCount: 1,
			textures: [
				{ slot: 'baseColor' },
				{ slot: 'occlusion' },
				{ slot: 'emissive' },
				{ slot: 'specularColor', uvTransform: 0 },
				{ slot: 'specular', sampleFrom: 'specularColor', uvTransform: 0 },
				{ slot: 'iridescence' },
				{ slot: 'iridescenceThickness', sampleFrom: 'iridescence' },
				{ slot: 'thickness' },
				{ slot: 'anisotropy', uvTransform: 0 },
			],
		}),
	]);
	graphs.push([
		'pbr/three-maps-disp-bump-env',
		createStandardPBRMaterial({
			receiveShadows: true,
			alphaMode: 'mask',
			uvTransformCount: 1,
			textures: [
				{ slot: 'baseColor' },
				{ slot: 'alpha' },
				{ slot: 'lightMap', uvSet: 1 },
				{ slot: 'bump', uvTransform: 0 },
				{ slot: 'normal' },
				{ slot: 'displacement', uvTransform: 0 },
				{ slot: 'roughness' },
				{ slot: 'metalness' },
				{ slot: 'envMap' },
			],
		}),
	]);
	graphs.push([
		'toon/gradient-uv1-uv2-uv3-disp',
		createToonMaterial({
			receiveShadows: true,
			uvTransformCount: 1,
			textures: [
				{ slot: 'baseColor', uvSet: 3 },
				{ slot: 'gradient' },
				{ slot: 'normal', uvSet: 2, uvTransform: 0 },
				{ slot: 'lightMap', uvSet: 1 },
				{ slot: 'displacement', uvSet: 2, uvTransform: 0 },
				{ slot: 'envMap' },
			],
		}),
	]);
	for (const [name, make] of [['pbr', createStandardPBRMaterial], ['physical', createPhysicalMaterial], ['lambert', createLambertMaterial], ['phong', createPhongMaterial], ['toon', createToonMaterial], ['unlit', createUnlitMaterial]] as const) {
		graphs.push([`${name}/env-cube`, (make as (o: object) => MaterialGraph)({ receiveShadows: true, textures: [{ slot: 'baseColor' }, { slot: 'envMap', cube: true }] })]);
	}
	graphs.push([
		'matcap/texture-normal-bump-disp-alpha',
		createMatcapMaterial({
			alphaMode: 'mask',
			uvTransformCount: 1,
			textures: [
				{ slot: 'baseColor' },
				{ slot: 'matcap' },
				{ slot: 'normal', uvTransform: 0 },
				{ slot: 'bump' },
				{ slot: 'displacement', uvSet: 1 },
				{ slot: 'alpha' },
				{ slot: 'emissive' },
			],
		}),
	]);
	graphs.push([
		'phong/specular-lightmap-env',
		createPhongMaterial({
			receiveShadows: true,
			textures: [
				{ slot: 'baseColor' },
				{ slot: 'specular' },
				{ slot: 'lightMap', uvSet: 1 },
				{ slot: 'bump' },
				{ slot: 'displacement' },
				{ slot: 'envMap' },
			],
		}),
	]);
	graphs.push([
		'physical/env-ibl-maps',
		createPhysicalMaterial({
			receiveShadows: true,
			textures: [
				{ slot: 'baseColor' },
				{ slot: 'roughness' },
				{ slot: 'metalness' },
				{ slot: 'alpha' },
				{ slot: 'lightMap' },
				{ slot: 'bump' },
				{ slot: 'displacement' },
				{ slot: 'clearcoat' },
				{ slot: 'transmission' },
				{ slot: 'envMap' },
			],
		}),
	]);
	graphs.push([
		'unlit/alpha-disp-env',
		createUnlitMaterial({
			alphaMode: 'mask',
			textures: [
				{ slot: 'baseColor' },
				{ slot: 'alpha' },
				{ slot: 'displacement' },
				{ slot: 'envMap' },
			],
		}),
	]);
	graphs.push(['pbr/fog+clip', { ...createStandardPBRMaterial(), fog: true, globalClipCount: 2, localClipCount: 2, clipIntersection: true }]);
	for (const tm of ['none', 'linear', 'reinhard', 'cineon', 'aces', 'aces-filmic', 'agx', 'neutral'] as const) {
		graphs.push([`pbr/tonemap-${tm}`, { ...createStandardPBRMaterial(), toneMapping: tm }]);
	}

	const gl = device ? null : document.createElement('canvas').getContext('webgl2');
	if (!device && !gl) throw new Error('no WebGL 2 context');
	const glCompile = (vs: string, fs: string, label: string): void => {
		if (!gl) return;
		const stage = (type: number, src: string): WebGLShader => {
			const s = gl.createShader(type)!;
			gl.shaderSource(s, src);
			gl.compileShader(s);
			if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) errors.push(`GLSL ${label} ${type === gl.VERTEX_SHADER ? 'vertex' : 'fragment'}: ${gl.getShaderInfoLog(s)}`);
			return s;
		};
		const p = gl.createProgram()!;
		gl.attachShader(p, stage(gl.VERTEX_SHADER, vs));
		gl.attachShader(p, stage(gl.FRAGMENT_SHADER, fs));
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS)) errors.push(`GLSL ${label} link: ${gl.getProgramInfoLog(p)}`);
	};
	const wgslCompile = async (code: string, label: string): Promise<void> => {
		if (!device) return;
		const info = await device.createShaderModule({ code }).getCompilationInfo();
		for (const m of info.messages) if (m.type === 'error') errors.push(`WGSL ${label} ${m.lineNum}:${m.linePos}: ${m.message}`);
	};

	const vsm = createVSMShaders();
	let vsmVariants = 0;
	// Object-space normal maps (with instancing and TEXCOORD_1) and Three.js env blending on Unlit, Lambert and Phong.
	for (const [name, make] of makers) {
		graphs.push([`${name}/object-normals`, { ...(make as (o: object) => MaterialGraph)({ receiveShadows: true, textures: [{ slot: 'normal', uvSet: 1 }, { slot: 'bump' }, { slot: 'clearcoatNormal' }] }), objectSpaceNormals: true }]);
		// Double-sided: back faces flip their normal (front_facing / gl_FrontFacing) and the normal, bump and clearcoat maps.
		graphs.push([`${name}/double-sided`, { ...(make as (o: object) => MaterialGraph)({ receiveShadows: true, textures: [{ slot: 'normal' }, { slot: 'bump' }, { slot: 'clearcoatNormal' }, { slot: 'envMap' }] }), doubleSided: true }]);
	}
	for (const [name, make] of [['unlit', createUnlitMaterial], ['lambert', createLambertMaterial], ['phong', createPhongMaterial]] as const) {
		for (const envCombine of ['multiply', 'mix', 'add'] as const) {
			for (const cube of [false, true]) {
				graphs.push([`${name}/combine-${envCombine}${cube ? '-cube' : ''}`, { ...make({ receiveShadows: true, textures: [{ slot: 'specular' }, { slot: 'envMap', ...(cube ? { cube } : {}) }] }), envCombine, envRefraction: envCombine === 'add' }]);
			}
		}
	}
	for (const [label, g] of graphs) {
		await wgslCompile(compileToWGSL(g), label);
		const glsl = compileToGLSL300(g);
		glCompile(glsl.vertex, glsl.fragment, label);
		if (!g.receiveShadows) continue;
		await wgslCompile(compileToWGSL(g, vsm), `${label}/vsm`);
		const vg = compileToGLSL300(g, vsm);
		glCompile(vg.vertex, vg.fragment, `${label}/vsm`);
		vsmVariants++;
	}
	await wgslCompile(compileShadowToWGSL(), 'shadow');
	const sg = compileShadowToGLSL300();
	glCompile(sg.vertex, sg.fragment, 'shadow');
	const extraShaders: [string, ShaderSources][] = [['vsm moments', vsm.depth], ['vsm blur', vsm.blur], ...(['sky', 'cube', 'screen'] as const).map((m): [string, ShaderSources] => [`background ${m}`, createBackgroundShaders(m)])];
	for (const [label, src] of extraShaders) {
		await wgslCompile(src.wgsl, label);
		glCompile(src.glslVertex, src.glslFragment, label);
	}
	report.compiledVariants = graphs.length + vsmVariants + 6;
}

interface SceneOptions {
	readonly meshDeformation?: 'gpu' | 'cpu';
	/** Look up from (0, -14, 0) instead of down from (0, 14, 0); screen x still follows world x, screen y now follows -z. */
	readonly fromBelow?: boolean;
	/** An orthographic camera instead of the 60° perspective one, looking the same way. */
	readonly ortho?: OrthographicView;
	/** Called after the scene is built, before the first frame (to bake reflection probes). */
	readonly bake?: (scene: SceneGraph, renderer: Renderer) => Promise<void>;
	/** Called after the first frame with a function that renders one more frame. */
	readonly more?: (frame: () => FrameStats, sync: () => Promise<void>, backend: GraphicsBackend) => Promise<void>;
	/** Optional renderer overrides (toneMapping, exposure, clippingPlanes). */
	readonly rendererOpts?: { toneMapping?: ToneMapping; toneMappingExposure?: number; clippingPlanes?: readonly ClipPlane[] };
	/** Replaces the default `renderer.render(scene, cam, 1)` call (e.g., for PostProcessor or renderToTarget). */
	readonly customRender?: (scene: SceneGraph, cam: SceneNode, renderer: Renderer) => void | Promise<void>;
	/** A WebGL 2 canvas without antialiasing. */
	readonly aliased?: boolean;
}
/** Renders frames until the GPU deformer is ready (its WebGPU pipeline builds asynchronously; meanwhile meshes deform on the CPU). */
const untilGpuDeforms = async (frame: () => FrameStats): Promise<void> => {
	for (let i = 0; i < 300 && frame().gpuDeformedMeshes === 0; i++) await new Promise((r) => setTimeout(r, 10));
};
/** Stats of the last frame `renderScene` rendered. */
let lastStats: FrameStats | null = null;
/** The scene `renderScene` is rendering. */
let lastScene: SceneGraph | null = null;
/** Compressed formats the backend `renderScene` is building for can sample. */
let deviceFormats: ReadonlySet<CompressedTextureFormat> = new Set();

async function renderScene(kind: Backend, build: (scene: SceneGraph, add: AddFn, mat: MatFn, box: Box, upload: UploadFn, tex: TexFn, pmrem: PmremFn) => void, shadowType?: ShadowType, opts: SceneOptions = {}): Promise<Probe> {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = SIZE;
	document.body.appendChild(canvas);
	let backend: GraphicsBackend;
	let device: GPUDevice | null = null;
	if (kind === 'webgpu') {
		const adapter = await navigator.gpu.requestAdapter();
		const requiredFeatures = (['texture-compression-bc', 'texture-compression-etc2', 'texture-compression-astc'] as GPUFeatureName[]).filter((f) => adapter!.features.has(f));
		device = await adapter!.requestDevice({ requiredFeatures });
		device.addEventListener('uncapturederror', (e) => errors.push(`WebGPU: ${(e as GPUUncapturedErrorEvent).error.message}`));
		const context = canvas.getContext('webgpu')!;
		const format = navigator.gpu.getPreferredCanvasFormat();
		context.configure({ device, format, alphaMode: 'opaque' });
		backend = new WebGPUBackend(canvas, { device: device as never, context: context as never, format });
	} else {
		if (opts.aliased) canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true });
		backend = new WebGL2Backend(canvas);
	}
	const renderer = new Renderer({
		backend,
		shadowMapSize: 1024,
		ambientIntensity: 0,
		...(shadowType ? { shadowType } : {}),
		...(opts.meshDeformation ? { meshDeformation: opts.meshDeformation } : {}),
	});
	Object.assign(renderer, opts.rendererOpts);
	await renderer.init();
	deviceFormats = backend.compressedTextureFormats;
	const scene = new SceneGraph();
	lastScene = scene;
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mat: MatFn = (m) => registerMaterial(scene, 'M', m);
	build(
		scene,
		(name, attachment, position) => scene.add(new SceneNode({ name, attachment, ...(position ? { position } : {}) })),
		mat,
		box,
		(name, g) => uploadGeometry(scene, renderer, name, g),
		(name, t) => uploadTexture(scene, renderer, name, t),
		(name, t, o) => prefilterEnvironment(scene, renderer, name, t, o),
	);
	const cam = new SceneNode({
		name: 'Camera',
		position: [0, opts.fromBelow ? -14 : 14, 0],
		quaternion: quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], opts.fromBelow ? Math.PI / 2 : -Math.PI / 2),
		attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true, ...(opts.ortho ? { ortho: opts.ortho } : {}) },
	});
	scene.add(cam);
	if (device) device.pushErrorScope('validation');
	await opts.bake?.(scene, renderer);
	if (opts.customRender) {
		await opts.customRender(scene, cam, renderer);
	} else {
		lastStats = renderer.render(scene, cam, 1);
	}
	if (opts.more) {
		const gl = kind === 'webgl2' ? (backend as unknown as { _gl: WebGL2RenderingContext })._gl : null;
		const px = new Uint8Array(4);
		await opts.more(
			() => (lastStats = renderer.render(scene, cam, 1)),
			async () => {
				if (device) await device.queue.onSubmittedWorkDone();
				else gl!.readPixels(0, 0, 1, 1, gl!.RGBA, gl!.UNSIGNED_BYTE, px);
			},
			backend,
		);
	}

	let pixels: Uint8ClampedArray | Uint8Array;
	if (kind === 'webgl2') {
		const gl = (backend as unknown as { _gl: WebGL2RenderingContext })._gl;
		const buf = new Uint8Array(SIZE * SIZE * 4);
		gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, buf);
		// GL rows are bottom-up; flip to top-down.
		pixels = new Uint8Array(buf.length);
		for (let y = 0; y < SIZE; y++) pixels.set(buf.subarray((SIZE - 1 - y) * SIZE * 4, (SIZE - y) * SIZE * 4), y * SIZE * 4);
	} else {
		const c2 = document.createElement('canvas');
		c2.width = c2.height = SIZE;
		const ctx = c2.getContext('2d')!;
		ctx.drawImage(canvas, 0, 0);
		pixels = ctx.getImageData(0, 0, SIZE, SIZE).data;
		const err = await device!.popErrorScope();
		if (err) errors.push(`WebGPU validation: ${err.message}`);
		await device!.queue.onSubmittedWorkDone();
	}
	canvas.remove();
	// Browsers keep few contexts, and phones little memory: free this one's now, not when it is collected.
	renderer.dispose();
	backend.dispose();
	device?.destroy();
	(backend as unknown as { _gl?: WebGL2RenderingContext | null })._gl?.getExtension('WEBGL_lose_context')?.loseContext();
	// Lets the page show progress.
	await new Promise((r) => setTimeout(r));
	const sampleIdx = (x: number, y: number): number =>
		(Math.min(SIZE - 1, Math.max(0, Math.floor(y * SIZE))) * SIZE + Math.min(SIZE - 1, Math.max(0, Math.floor(x * SIZE)))) * 4;
	const probe = ((x: number, y: number): number => {
		const i = sampleIdx(x, y);
		return Math.round(0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!);
	}) as Probe;
	(probe as { rgb: Probe['rgb'] }).rgb = (x, y) => {
		const i = sampleIdx(x, y);
		return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
	};
	return probe;
}

const asciiMap = (p: Probe): string[] => {
	const rows: string[] = [];
	for (let y = 0; y < 32; y++) {
		let row = '';
		for (let x = 0; x < 32; x++) {
			const v = p((x + 0.5) / 32, (y + 0.5) / 32);
			row += v < 15 ? '#' : v < 60 ? '+' : v < 150 ? '-' : '.';
		}
		rows.push(row);
	}
	return rows;
};

/** `castShadow`: VSM needs receivers in the shadow map too, or its penumbra blurs into empty (far) moments and stays hard. */
const floor = (scene: SceneGraph, mat: MatFn, box: Box, m: MaterialData = lambertMaterial({ baseColor: [1, 1, 1, 1] }), castShadow = false): void => {
	scene.add(new SceneNode({ name: 'Floor', scale: [30, 0.2, 30], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow, receiveShadow: true } }));
};
const blocker = (scene: SceneGraph, mat: MatFn, box: Box, name: string, position: Vec3, scale: Vec3): void => {
	scene.add(new SceneNode({ name, position, scale, attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [1, 0, 0, 1] })), castShadow: true, receiveShadow: true } }));
};

async function lightChecks(kind: Backend): Promise<void> {
	const results = report.results[kind];
	let p: Probe = Object.assign(() => 0, { rgb: (): [number, number, number] => [0, 0, 0] });
	let scene = '';
	/** Brightness of the floor at world (x, z): screen x follows world x, screen y follows world z. */
	const at = (x: number, z: number): number => p(0.5 + x / VIEW, 0.5 + z / VIEW);
	const rgbAt = (x: number, z: number): [number, number, number] => p.rgb(0.5 + x / VIEW, 0.5 + z / VIEW);
	const expect = (name: string, ok: boolean, detail: unknown): void => {
		results[name] = { ok, detail };
		if (ok) return;
		errors.push(`${kind}: ${name} failed: ${JSON.stringify(detail)}`);
		report.maps[`${kind}/${scene}`] ??= asciiMap(p);
	};
	const render = async (name: string, build: (scene: SceneGraph, add: AddFn, mat: MatFn, box: Box, upload: UploadFn, tex: TexFn, pmrem: PmremFn) => void, shadowType?: ShadowType, opts?: SceneOptions): Promise<void> => {
		scene = name;
		p = await renderScene(kind, build, shadowType, opts);
	};

	await render('point light', (s, add, mat, box) => {
		floor(s, mat, box);
		add('Bulb', { kind: 'point-light', color: [1, 1, 1], intensity: 40, range: 12 }, [5, 1.5, -5]);
	});
	expect('point light falls off with distance', at(5, -5) > 60 && at(-5, 5) < 10, { near: at(5, -5), far: at(-5, 5) });

	await render('spot light', (s, add, mat, box) => {
		floor(s, mat, box);
		add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 60, castShadow: false, angle: 0.35, penumbra: 0.2, target: [0, 0, 0] }, [0, 6, 0.001]);
	});
	expect('spot light lights only inside its cone', at(0, 0) > 60 && at(5, 0) < 5, { inCone: at(0, 0), outCone: at(5, 0) });

	for (const shadowType of ['basic', 'pcf', 'pcf-soft', 'vsm'] as const) {
		await render(`directional shadow ${shadowType}`, (s, add, mat, box) => {
			floor(s, mat, box, undefined, shadowType === 'vsm');
			blocker(s, mat, box, 'Blocker', [0, 3, 0], [3, 0.5, 3]);
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { intensity: 1 } }, [0, 10, 5]);
		}, shadowType);
		let partial = 0;
		for (let i = 0; i < SIZE; i++) {
			const v = p(0.5, ((i + 0.5) / SIZE) * 0.25 + 0.2);
			if (v > 15 && v < 210) partial++;
		}
		report.edges[`${kind}/${shadowType}`] = partial;
		// The light comes from +Z, so the shadow falls toward -Z, beyond the blocker.
		expect(`directional shadow (${shadowType})`, at(0, 6) > 80 && at(0, -2.6) < at(0, 6) * 0.35, { shadowed: at(0, -2.6), lit: at(0, 6) });
	}
	const e = report.edges;
	expect('softer filters widen the shadow edge', e[`${kind}/basic`]! < e[`${kind}/pcf`]! && e[`${kind}/pcf`]! < e[`${kind}/pcf-soft`]! && e[`${kind}/pcf-soft`]! <= e[`${kind}/vsm`]!, { basic: e[`${kind}/basic`], pcf: e[`${kind}/pcf`], pcfSoft: e[`${kind}/pcf-soft`], vsm: e[`${kind}/vsm`] });

	// VSM: the blur radius sets the penumbra width, and a shadow cast onto a shadow stays dark (light bleeding reduction).
	for (const radius of [0, 16]) {
		await render(`vsm radius ${radius}`, (s, add, mat, box) => {
			floor(s, mat, box, undefined, true);
			blocker(s, mat, box, 'Blocker', [0, 3, 0], [3, 0.5, 3]);
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { intensity: 1, radius } }, [0, 10, 5]);
		}, 'vsm');
		let partial = 0;
		for (let i = 0; i < SIZE; i++) {
			const v = p(0.5, ((i + 0.5) / SIZE) * 0.25 + 0.2);
			if (v > 15 && v < 210) partial++;
		}
		e[`${kind}/vsm${radius}`] = partial;
		expect(`vsm radius ${radius} still shadows`, at(0, 6) > 80 && at(0, -2.6) < at(0, 6) * 0.35, { shadowed: at(0, -2.6), lit: at(0, 6) });
	}
	expect('vsm: a larger radius widens the edge', e[`${kind}/vsm0`]! < e[`${kind}/vsm`]! && e[`${kind}/vsm`]! < e[`${kind}/vsm16`]!, { r0: e[`${kind}/vsm0`], r8: e[`${kind}/vsm`], r16: e[`${kind}/vsm16`] });
	// Light bleeding: a low blocker (x 1..2) sticks out from under a high one (x -1.5..1.5) in the light's view.
	// Near x = 1.5 the blurred moments mix both depths; the floor there, shadowed by both, must stay dark.
	await render('vsm overlap', (s, add, mat, box) => {
		floor(s, mat, box, undefined, true);
		blocker(s, mat, box, 'High', [0, 4, 0], [3, 0.3, 3]);
		blocker(s, mat, box, 'Low', [1.5, 1.5, -1.5], [1, 0.2, 1]);
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { intensity: 1 } }, [0, 10, 5]);
	}, 'vsm');
	let halo = 0;
	for (let x = 1.05; x <= 1.8; x += 0.02) halo = Math.max(halo, at(x, -2.45), at(x, -2.55));
	expect('vsm: no light bleeding where shadows overlap', at(0, 6) > 80 && halo < at(0, 6) * 0.1, { brightestInOverlap: halo, lit: at(0, 6) });

	// Point-light cube-face seams: each shadow falls 45° below the light, where the -Y face meets a side face.
	// The face must be picked from the same (normal-offset) point that is looked up, or the seam lights up;
	// with VSM the blur must also stay inside each face's tile, or a neighbouring tile's moments leak in.
	for (const seamType of ['pcf', 'vsm'] as const) {
		await render(`${seamType} cube seams`, (s, add, mat, box) => {
			floor(s, mat, box, undefined, true);
			for (const [x, z] of [[2, 0], [-2, 0], [0, 2], [0, -2]] as const) blocker(s, mat, box, `B${x}${z}`, [x, 2, z], [0.8, 0.8, 0.8]);
			add('Bulb', { kind: 'point-light', color: [1, 1, 1], intensity: 60, castShadow: true, shadow: { intensity: 1 } }, [0, 4, 0]);
		}, seamType);
		const seams = [0, 0, 0, 0];
		for (let d = 3.6; d <= 4.4; d += 0.02) [at(d, 0), at(-d, 0), at(0, d), at(0, -d)].forEach((v, i) => (seams[i] = Math.max(seams[i]!, v)));
		expect(`${seamType}: point shadows stay dark across cube-face seams`, at(3, 3) > 30 && Math.max(...seams) < at(3, 3) * 0.2, { seams, lit: at(3, 3) });
	}

	// Moving a blocker: the moment atlas is cleared every frame, so no shadow stays where it was (the floor casts nothing here).
	let movedFrom = 0;
	await render('vsm moved blocker', (s, add, mat, box) => {
		floor(s, mat, box);
		s.add(new SceneNode({ name: 'Mover', position: [0, 3, 0], scale: [3, 0.5, 3], attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [1, 0, 0, 1] })), castShadow: true, receiveShadow: true } }));
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { intensity: 1 } }, [0, 10, 5]);
	}, 'vsm', {
		more: async (frame, sync) => {
			await sync();
			movedFrom = 1;
			const node = lastScene!.root.children.find((n) => n.name === 'Mover')!;
			node.setPosition(6, 3, 0);
			frame();
		},
	});
	expect('vsm: a moved blocker leaves no shadow behind', movedFrom === 1 && at(0, -2.6) > 80 && at(6, -2.6) < at(0, -2.6) * 0.35, { oldSpot: at(0, -2.6), newSpot: at(6, -2.6) });

	await render('spot shadow', (s, add, mat, box) => {
		floor(s, mat, box);
		blocker(s, mat, box, 'Blocker', [0, 3, 0], [1.5, 0.3, 1.5]);
		add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 120, castShadow: true, angle: 0.7, penumbra: 0.1, target: [0, 0, 0], shadow: { intensity: 1 } }, [0, 7, 0.001]);
	});
	// The blocker hides the floor's center from the camera, so probe the visible ring of shadow around it.
	expect('spot shadow', at(3.2, 0) > 40 && at(1.15, 0) < at(3.2, 0) * 0.35, { shadowed: at(1.15, 0), lit: at(3.2, 0) });

	await render('point shadow', (s, add, mat, box) => {
		floor(s, mat, box);
		blocker(s, mat, box, 'Below', [1.5, 2, 0], [0.6, 0.6, 0.6]); // shadow near (3, 0, 0), on the -Y cube face
		blocker(s, mat, box, 'Behind', [0, 2, -2.5], [0.6, 0.6, 0.6]); // shadow near (0, 0, -5), on the -Z cube face
		add('Bulb', { kind: 'point-light', color: [1, 1, 1], intensity: 60, castShadow: true, shadow: { intensity: 1 } }, [0, 4, 0]);
	});
	expect('point shadow (-Y face)', at(-3, 0) > 40 && at(3, 0) < at(-3, 0) * 0.35, { shadowed: at(3, 0), lit: at(-3, 0) });
	expect('point shadow (-Z face)', at(0, 5) > 20 && at(0, -5) < at(0, 5) * 0.35, { shadowed: at(0, -5), lit: at(0, 5) });

	// All 8 atlas tiles: a point light (6 tiles), a spot light and a directional light, each with its own blocker.
	// Lights add up, so a spot shadowed from the point or spot light still gets the sun: it should match sun-only floor.
	await render('shadow atlas', (s, add, mat, box) => {
		floor(s, mat, box);
		blocker(s, mat, box, 'ForPoint', [-4, 1.5, -3], [0.6, 0.6, 0.6]); // shadow near (-4, 0, -2)
		blocker(s, mat, box, 'ForSpot', [4, 3, 4], [1.5, 0.3, 1.5]); // shadow around (4, 0, 4)
		blocker(s, mat, box, 'ForSun', [4, 4, -4], [1.5, 0.3, 1.5]); // shadow near (4, 0, -6)
		add('Bulb', { kind: 'point-light', color: [1, 1, 1], intensity: 8, range: 9, castShadow: true, shadow: { intensity: 1 } }, [-4, 3, -4]);
		add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 25, castShadow: true, angle: 0.6, target: [4, 0, 4], shadow: { intensity: 1 } }, [4, 6, 4.001]);
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 0.5, castShadow: true, target: [0, 0, 0], shadow: { intensity: 1 } }, [0, 10, 5]);
	}, 'pcf');
	const sunOnly = at(2, -6);
	expect('atlas: point shadow', Math.abs(at(-4, -2) - sunOnly) < 12 && at(-4, -6) - at(-4, -2) > 30, { shadowed: at(-4, -2), lit: at(-4, -6), sunOnly });
	expect('atlas: spot shadow', Math.abs(at(3, 3) - sunOnly) < 12 && at(3, 1.9) - at(3, 3) > 30, { shadowed: at(3, 3), lit: at(3, 1.9), sunOnly });
	expect('atlas: directional shadow', at(4, -6) < sunOnly * 0.6, { shadowed: at(4, -6), lit: sunOnly });

	// The same atlas with VSM: perspective tiles (spot, point cube faces) store eye depth / far, and the blur stays inside each tile.
	await render('vsm shadow atlas', (s, add, mat, box) => {
		floor(s, mat, box, undefined, true);
		blocker(s, mat, box, 'ForPoint', [-4, 1.5, -3], [0.6, 0.6, 0.6]);
		blocker(s, mat, box, 'ForSpot', [4, 3, 4], [1.5, 0.3, 1.5]);
		blocker(s, mat, box, 'ForSun', [4, 4, -4], [1.5, 0.3, 1.5]);
		add('Bulb', { kind: 'point-light', color: [1, 1, 1], intensity: 8, range: 9, castShadow: true, shadow: { intensity: 1 } }, [-4, 3, -4]);
		add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 25, castShadow: true, angle: 0.6, target: [4, 0, 4], shadow: { intensity: 1 } }, [4, 6, 4.001]);
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 0.5, castShadow: true, target: [0, 0, 0], shadow: { intensity: 1 } }, [0, 10, 5]);
	}, 'vsm');
	const vSunOnly = at(2, -6);
	expect('vsm atlas: point shadow', Math.abs(at(-4, -2) - vSunOnly) < 12 && at(-4, -6) - at(-4, -2) > 30, { shadowed: at(-4, -2), lit: at(-4, -6), sunOnly: vSunOnly });
	expect('vsm atlas: spot shadow', Math.abs(at(3, 3) - vSunOnly) < 12 && at(3, 1.9) - at(3, 3) > 30, { shadowed: at(3, 3), lit: at(3, 1.9), sunOnly: vSunOnly });
	expect('vsm atlas: directional shadow', at(4, -6) < vSunOnly * 0.6, { shadowed: at(4, -6), lit: vSunOnly });
	expect('vsm atlas: lit floor matches pcf', Math.abs(vSunOnly - sunOnly) < 6, { vsm: vSunOnly, pcf: sunOnly });

	// The same 8 tiles at three sizes (shadow.mapSize): 6 point faces of 256, a 2048 spot and a 512 sun, packed in one
	// atlas, with each filter (VSM's blur finds each texel's tile by its rect).
	for (const type of ['pcf', 'vsm'] as const) {
		await render(`mixed-size shadow atlas (${type})`, (s, add, mat, box) => {
			floor(s, mat, box, undefined, type === 'vsm');
			blocker(s, mat, box, 'ForPoint', [-4, 1.5, -3], [0.6, 0.6, 0.6]);
			blocker(s, mat, box, 'ForSpot', [4, 3, 4], [1.5, 0.3, 1.5]);
			blocker(s, mat, box, 'ForSun', [4, 4, -4], [1.5, 0.3, 1.5]);
			add('Bulb', { kind: 'point-light', color: [1, 1, 1], intensity: 8, range: 9, castShadow: true, shadow: { intensity: 1, mapSize: 256 } }, [-4, 3, -4]);
			add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 25, castShadow: true, angle: 0.6, target: [4, 0, 4], shadow: { intensity: 1, mapSize: 2048 } }, [4, 6, 4.001]);
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 0.5, castShadow: true, target: [0, 0, 0], shadow: { intensity: 1, mapSize: 512 } }, [0, 10, 5]);
		}, type);
		const lit = at(2, -6);
		expect(`mixed-size atlas (${type}): point shadow`, Math.abs(at(-4, -2) - lit) < 12 && at(-4, -6) - at(-4, -2) > 30, { shadowed: at(-4, -2), lit: at(-4, -6), sunOnly: lit });
		expect(`mixed-size atlas (${type}): spot shadow`, Math.abs(at(3, 3) - lit) < 12 && at(3, 1.9) - at(3, 3) > 30, { shadowed: at(3, 3), lit: at(3, 1.9), sunOnly: lit });
		expect(`mixed-size atlas (${type}): directional shadow`, at(4, -6) < lit * 0.6, { shadowed: at(4, -6), lit });
		expect(`mixed-size atlas (${type}): lit floor as with equal tiles`, Math.abs(lit - sunOnly) < 6, { lit, equalTiles: sunOnly });
	}

	// Deformation: a morph target and a one-joint skin each move a box 4 units along +X on the CPU.
	// The box must be drawn (and shadowed) where it ended up, not where its geometry started.
	useMeshDeformation();
	for (const mode of ['morph', 'skin'] as const) {
		await render(`${mode} deformation`, (s, add, mat, _box, upload) => {
			floor(s, mat, upload('Floor', createBoxGeometry(1)));
			const g = createBoxGeometry(1.5);
			const n = g.positions.length / 3;
			const geometry: GeometryData =
				mode === 'morph'
					? { ...g, morphTargets: [{ positions: new Float32Array(n * 3).map((_, i) => (i % 3 === 0 ? 4 : 0)) }] }
					: { ...g, joints: new Uint16Array(n * 4), weights: new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)) };
			const joint = new SceneNode({ name: 'Joint', position: [4, 1, 0] });
			s.add(joint);
			const deform = mode === 'morph' ? { morphWeights: new Float32Array([1]) } : { skin: { joints: [joint] } };
			s.add(new SceneNode({ name: 'Deformed', position: [0, 1, 0], attachment: { kind: 'mesh', geometry: upload('Deform', geometry), material: mat(unlitMaterial({ baseColor: [1, 1, 1, 1] })), castShadow: true, receiveShadow: false, ...deform } }));
			// A light straight above the origin: the moved box throws a thin shadow just beyond it, at x ≈ 5.8.
			add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 60, castShadow: true, angle: 1.2, target: [0, 0, 0], shadow: { intensity: 1 } }, [0, 9, 0.001]);
		});
		expect(`${mode}: drawn at the deformed position`, at(4, 0) > 200 && at(0, 0) < 200, { moved: at(4, 0), original: at(0, 0) });
		expect(`${mode}: shadow follows the deformed mesh`, at(5.8, 0) < at(-5.8, 0) * 0.5 && at(-5.8, 0) > 30, { shadowed: at(5.8, 0), mirrored: at(-5.8, 0) });
	}

	// GPU deformation must match the CPU path. Two ribbons share one geometry, each bent by its own
	// 3-joint skin and bulged by morph targets with normal deltas (lit from the side, so normals show).
	const ribbon = (seg: number, rows: number, length: number, width: number): GeometryData => {
		const n = (seg + 1) * (rows + 1);
		const positions = new Float32Array(n * 3);
		const normals = new Float32Array(n * 3);
		const uvs = new Float32Array(n * 2);
		const joints = new Uint16Array(n * 4);
		const weights = new Float32Array(n * 4);
		const bump = new Float32Array(n * 3);
		const bumpN = new Float32Array(n * 3);
		const unused = new Float32Array(n * 3).fill(5);
		const centers = [-length / 3, 0, length / 3];
		for (let r = 0, v = 0; r <= rows; r++) {
			for (let i = 0; i <= seg; i++, v++) {
				const x = -length / 2 + (length * i) / seg;
				const z = -width / 2 + (width * r) / rows;
				positions.set([x, 0, z], v * 3);
				normals.set([0, 1, 0], v * 3);
				uvs.set([i / seg, r / rows], v * 2);
				let k = 0;
				centers.forEach((c, j) => {
					const w = Math.max(0, 1 - Math.abs(x - c) / (length / 3));
					if (w > 0 && k < 4) {
						joints[v * 4 + k] = j;
						weights[v * 4 + k] = w; // not normalized past the end joints: the shader must normalize
						k++;
					}
				});
				bump.set([0, 0, 0.8 * Math.sin((Math.PI * x) / (length / 2))], v * 3);
				bumpN.set([0.6 * Math.cos((Math.PI * x) / (length / 2)), 0, 0], v * 3);
			}
		}
		const indices = new Uint32Array(seg * rows * 6);
		for (let r = 0, o = 0; r < rows; r++) {
			for (let i = 0; i < seg; i++) {
				const a = r * (seg + 1) + i;
				const b = a + seg + 1;
				indices.set([a, b, a + 1, a + 1, b, b + 1], o);
				o += 6;
			}
		}
		return {
			positions, normals, uvs, indices, joints, weights,
			bounds: { min: [-length / 2, 0, -width / 2], max: [length / 2, 0, width / 2] },
			morphTargets: [{ positions: bump, normals: bumpN }, { positions: unused }, { positions: bump }],
		};
	};
	// The same skin spread over 8 bones a vertex: each vertex's first bone in the first set, its other
	// bones in the second (in its last slots), so the shape only stays the same if both sets are read.
	const eightBones = (g: GeometryData): GeometryData => {
		const n = g.positions.length / 3;
		const joints = new Uint16Array(n * 8);
		const weights = new Float32Array(n * 8);
		for (let v = 0; v < n; v++) {
			joints[v * 8] = g.joints![v * 4]!;
			weights[v * 8] = g.weights![v * 4]!;
			for (let k = 1; k < 4; k++) {
				joints[v * 8 + 4 + k] = g.joints![v * 4 + k]!;
				weights[v * 8 + 4 + k] = g.weights![v * 4 + k]!;
			}
		}
		return { ...g, joints, weights };
	};
	const ribbonScene = (bends: [number, number][], bones: 4 | 8 = 4) => (s: SceneGraph, add: AddFn, mat: MatFn, _box: Box, upload: UploadFn): void => {
		const base = ribbon(96, 6, 12, 1.6);
		const geometry = upload('Ribbon', bones === 8 ? eightBones(base) : base);
		const material = mat(lambertMaterial({ baseColor: [1, 1, 1, 1] }));
		bends.forEach(([b1, b2], i) => {
			const z = i === 0 ? 3 : -3;
			const j0 = new SceneNode({ name: `J0-${i}`, position: [-4, 0, z] });
			const j1 = new SceneNode({ name: `J1-${i}`, position: [4, 0, 0], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], b1) });
			const j2 = new SceneNode({ name: `J2-${i}`, position: [4, 0, 0], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], b2) });
			j0.add(j1);
			j1.add(j2);
			s.add(j0);
			// Bind pose: joints at x = -4, 0, 4 on the ribbon's own row.
			const inverseBindMatrices = new Float32Array(48);
			[4, 0, -4].forEach((tx, k) => inverseBindMatrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tx, 0, -z, 1], k * 16));
			s.add(new SceneNode({
				name: `Ribbon${i}`,
				position: [0, 1, 0],
				attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false, skin: { joints: [j0, j1, j2], inverseBindMatrices }, morphWeights: new Float32Array([0.7, 0, -0.4]) },
			}));
		});
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: false, target: [0, 0, 0] }, [6, 4, 0]);
		add('Ambient', { kind: 'ambient-light', color: [1, 1, 1], intensity: 0.15 });
	};
	const bends: [number, number][] = [[0.45, 0.5], [-0.3, 0.6]];
	await render('ribbons on the CPU', ribbonScene(bends), undefined, { meshDeformation: 'cpu' });
	const cpuProbe = p;
	const cpuStats = lastStats!;
	await render('ribbons on the GPU', ribbonScene(bends), undefined, { meshDeformation: 'gpu', more: (frame) => untilGpuDeforms(frame) });
	const gpuStats = lastStats!;
	const compare = (): { covered: number; differing: number; maxDiff: number } => {
		let covered = 0;
		let differing = 0;
		let maxDiff = 0;
		for (let y = 0; y < SIZE; y++) {
			for (let x = 0; x < SIZE; x++) {
				const a = cpuProbe((x + 0.5) / SIZE, (y + 0.5) / SIZE);
				const b = p((x + 0.5) / SIZE, (y + 0.5) / SIZE);
				if (a > 20) covered++;
				const d = Math.abs(a - b);
				if (d > 8) differing++;
				if (d > maxDiff) maxDiff = d;
			}
		}
		return { covered, differing, maxDiff };
	};
	// Only rasterization at triangle edges may differ (float rounding), never shading or shape.
	const matches = (c: { covered: number; differing: number }): boolean => c.covered > 8000 && c.differing < c.covered * 0.003;
	const same = compare();
	expect('GPU deformation is used, and the CPU path when asked', gpuStats.gpuDeformedMeshes === 2 && gpuStats.cpuDeformedMeshes === 0 && cpuStats.cpuDeformedMeshes === 2 && cpuStats.gpuDeformedMeshes === 0, { gpu: [gpuStats.gpuDeformedMeshes, gpuStats.cpuDeformedMeshes], cpu: [cpuStats.gpuDeformedMeshes, cpuStats.cpuDeformedMeshes] });
	expect('GPU deformation matches the CPU (skin + morph + normals)', matches(same), same);

	if (kind === 'webgl2') {
		// Mobile GPUs drop WebGL contexts: after a restore the deformer must rebuild and still match.
		await render('ribbons on the GPU after a lost context', ribbonScene(bends), undefined, {
			meshDeformation: 'gpu',
			more: async (frame, _sync, backend) => {
				const gl = (backend as unknown as { _gl: WebGL2RenderingContext })._gl;
				const ext = gl.getExtension('WEBGL_lose_context')!;
				const recovered = backend.recoveryCount + 1;
				ext.loseContext();
				await new Promise((r) => setTimeout(r, 50));
				ext.restoreContext();
				for (let i = 0; i < 200 && backend.recoveryCount < recovered; i++) await new Promise((r) => setTimeout(r, 10));
				lastStats = frame();
			},
		});
		const after = compare();
		expect('GPU deformation recovers from a lost WebGL context', lastStats!.gpuDeformedMeshes === 2 && matches(after), { ...after, gpuDeformed: lastStats!.gpuDeformedMeshes });
	}

	await render('ribbons with 8 bones a vertex on the GPU', ribbonScene(bends, 8), undefined, { meshDeformation: 'gpu', more: (frame) => untilGpuDeforms(frame) });
	const eightGpu = compare();
	const eightGpuStats = lastStats!;
	await render('ribbons with 8 bones a vertex on the CPU', ribbonScene(bends, 8), undefined, { meshDeformation: 'cpu' });
	const eightCpu = compare();
	expect('8 bones a vertex match 4 on the GPU and on the CPU', eightGpuStats.gpuDeformedMeshes === 2 && matches(eightGpu) && matches(eightCpu), { gpu: eightGpu, cpu: eightCpu });

	// Timing: a 50,000-vertex mesh with 60 joints, posed differently every frame.
	for (const where of ['cpu', 'gpu'] as const) {
		await render(`timing ${where}`, (s, _add, mat, _box, upload) => {
			const seg = 249;
			const rows = 199;
			const n = (seg + 1) * (rows + 1);
			const positions = new Float32Array(n * 3);
			const normals = new Float32Array(n * 3);
			const joints = new Uint16Array(n * 4);
			const weights = new Float32Array(n * 4);
			for (let r = 0, v = 0; r <= rows; r++) {
				for (let i = 0; i <= seg; i++, v++) {
					positions.set([-6 + (12 * i) / seg, 0, -5 + (10 * r) / rows], v * 3);
					normals.set([0, 1, 0], v * 3);
					const j = Math.min(58, Math.floor((i / seg) * 59));
					joints.set([j, j + 1, 0, 0], v * 4);
					weights.set([0.6, 0.4, 0, 0], v * 4);
				}
			}
			const indices = new Uint32Array(seg * rows * 6);
			for (let r = 0, o = 0; r < rows; r++) for (let i = 0; i < seg; i++, o += 6) {
				const a = r * (seg + 1) + i;
				indices.set([a, a + seg + 1, a + 1, a + 1, a + seg + 1, a + seg + 2], o);
			}
			const jointNodes = Array.from({ length: 60 }, (_, k) => new SceneNode({ name: `T${k}`, position: [0, 0, 0] }));
			jointNodes.forEach((j) => s.add(j));
			const geometry = upload('Big', { positions, normals, indices, joints, weights, bounds: { min: [-6, 0, -5], max: [6, 0, 5] } });
			s.add(new SceneNode({ name: 'Big', attachment: { kind: 'mesh', geometry, material: mat(unlitMaterial({ baseColor: [1, 1, 1, 1] })), castShadow: false, receiveShadow: false, skin: { joints: jointNodes } } }));
			(globalThis as { __joints?: SceneNode[] }).__joints = jointNodes;
		}, undefined, {
			meshDeformation: where,
			more: async (frame, sync) => {
				const jointNodes = (globalThis as { __joints?: SceneNode[] }).__joints!;
				const frames = 30;
				let renderMs = 0;
				if (where === 'gpu') await untilGpuDeforms(frame);
				frame(); // warm-up: allocations and first uploads happen here
				await sync();
				const start = performance.now();
				for (let f = 0; f < frames; f++) {
					jointNodes.forEach((j, k) => j.setPosition(0, 0.2 * Math.sin(f * 0.3 + k * 0.2), 0));
					const t = performance.now();
					frame();
					renderMs += performance.now() - t;
				}
				await sync();
				report.deformTiming[`${kind}/${where}`] = { renderMs: renderMs / frames, untilIdleMs: (performance.now() - start) / frames };
			},
		});
	}
	const timing = report.deformTiming;
	expect('GPU deformation takes less main-thread time than the CPU path', timing[`${kind}/gpu`]!.renderMs < timing[`${kind}/cpu`]!.renderMs, { gpu: timing[`${kind}/gpu`], cpu: timing[`${kind}/cpu`] });

	await render('hemisphere sky', (s, add, mat, box) => {
		floor(s, mat, box);
		add('Hemi', { kind: 'hemisphere-light', skyColor: [1, 1, 1], groundColor: [0, 0, 0], intensity: 1 });
	});
	const sky = at(0, 0);
	await render('hemisphere ground', (s, add, mat, box) => {
		floor(s, mat, box);
		add('Hemi', { kind: 'hemisphere-light', skyColor: [0, 0, 0], groundColor: [1, 1, 1], intensity: 1 });
	});
	expect('hemisphere: an up-facing floor takes the sky color', sky > 120 && at(0, 0) < 10, { sky, ground: at(0, 0) });

	// Light probes from a 2:1 environment that is one color above the horizon and another below.
	const halves = (up: Vec3, down: Vec3): TextureData => ({
		width: 32,
		height: 16,
		format: 'rgba16float',
		data: new Float32Array(32 * 16 * 4).map((_, i) => (i % 4 === 3 ? 1 : ((i >> 2) < 256 ? up : down)[i % 4]!)),
	});
	const probeSH = { redSky: lightProbeFromEnvironment(halves([1, 0, 0], [0, 0, 1])), blueSky: lightProbeFromEnvironment(halves([0, 0, 1], [1, 0, 0])), gray: lightProbeFromEnvironment(halves([0.5, 0.5, 0.5], [0.5, 0.5, 0.5])) };
	const probeRGB: Record<string, [number, number, number]> = {};
	for (const [name, sh] of Object.entries(probeSH)) {
		for (const [model, m] of [['lambert', lambertMaterial({ baseColor: [1, 1, 1, 1] })], ['pbr', pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 0, roughness: 1 })]] as const) {
			await render(`light probe ${name} ${model}`, (s, add, mat, box) => {
				floor(s, mat, box, m);
				add('Probe', { kind: 'light-probe', sh, intensity: 1 });
			});
			probeRGB[`${name}/${model}`] = rgbAt(0, 0);
		}
	}
	await render('ambient gray', (s, add, mat, box) => {
		floor(s, mat, box);
		add('Fill', { kind: 'ambient-light', color: [1, 1, 1], intensity: 0.5 });
	});
	const ambientGray = rgbAt(0, 0);
	for (const model of ['lambert', 'pbr']) {
		const [r, , b] = probeRGB[`redSky/${model}`]!, [r2, , b2] = probeRGB[`blueSky/${model}`]!;
		expect(`light probe (${model}): an up-facing floor takes the sky's color, not the ground's`, r > 120 && b < 10 && b2 > 120 && r2 < 10, probeRGB);
	}
	// Local probes: two tiles, each under its own probe, with a white scene-wide probe that a third, distant tile keeps.
	const evenSH = (c: Vec3): Float32Array => Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? c[i]! * 2 * Math.sqrt(Math.PI) : 0));
	for (const [name, m] of [['lambert', lambertMaterial({ baseColor: [1, 1, 1, 1] })], ['pbr', pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 0, roughness: 1 })]] as const) {
		await render(`local light probes ${name}`, (s, add, mat, box) => {
			const material = mat(m);
			for (const x of [-5, 0, 5]) s.add(new SceneNode({ name: `Tile${x}`, scale: [4, 0.2, 4], position: [x, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material, castShadow: false, receiveShadow: false } }));
			add('Sky', { kind: 'light-probe', sh: evenSH([0.5, 0.5, 0.5]), intensity: 1 });
			s.add(new SceneNode({ name: 'RedProbe', position: [-5, 1, 0], attachment: { kind: 'light-probe', sh: evenSH([1, 0, 0]), intensity: 1, radius: 3 } }));
			s.add(new SceneNode({ name: 'BlueProbe', position: [5, 1, 0], attachment: { kind: 'light-probe', sh: evenSH([0, 0, 1]), intensity: 1, radius: 3 } }));
		});
		const left = rgbAt(-5, 0), right = rgbAt(5, 0), middle = rgbAt(0, 0);
		expect(`local light probes (${name}): each tile takes its own probe in place of the scene-wide one, and a tile outside both keeps it`, left[0] > 200 && left[1] < 10 && left[2] < 10 && right[2] > 200 && right[0] < 10 && right[1] < 10 && Math.abs(middle[0] - ambientGray[0]) <= 2 && Math.abs(middle[2] - ambientGray[2]) <= 2, { left, right, middle, ambientGray });
	}
	// One long mesh across both probes' areas: blended per pixel, its ends take the probes and its middle the scene-wide one.
	for (const [name, m] of [['lambert', lambertMaterial({ baseColor: [1, 1, 1, 1] })], ['pbr', pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 0, roughness: 1 })]] as const) {
		await render(`local light probes on one mesh ${name}`, (s, add, mat, box) => {
			s.add(new SceneNode({ name: 'Strip', scale: [14, 0.2, 4], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } }));
			add('Sky', { kind: 'light-probe', sh: evenSH([0.5, 0.5, 0.5]), intensity: 1 });
			s.add(new SceneNode({ name: 'RedProbe', position: [-5, 1, 0], attachment: { kind: 'light-probe', sh: evenSH([1, 0, 0]), intensity: 1, radius: 3 } }));
			s.add(new SceneNode({ name: 'BlueProbe', position: [5, 1, 0], attachment: { kind: 'light-probe', sh: evenSH([0, 0, 1]), intensity: 1, radius: 3 } }));
		});
		const left = rgbAt(-5, 0), fade = rgbAt(-2.6, 0), middle = rgbAt(0, 0), right = rgbAt(5, 0);
		expect(
			`local light probes (${name}): one mesh is lit per pixel, red and blue at its ends, the scene-wide gray between, fading from one to the other`,
			left[0] > 200 && left[2] < 10 && right[2] > 200 && right[0] < 10 && Math.abs(middle[1] - ambientGray[1]) <= 2 && fade[0] > middle[0] + 5 && fade[0] < left[0] - 5 && fade[2] < middle[2] - 5,
			{ left, fade, middle, right, ambientGray },
		);
	}
	// Six probes along one mesh (past the old limit of 4 a draw): each spot under one takes its color.
	await render('local light probes, six on one mesh', (s, add, mat, box) => {
		s.add(new SceneNode({ name: 'Strip', scale: [14, 0.2, 4], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [1, 1, 1, 1] })), castShadow: false, receiveShadow: false } }));
		add('Sky', { kind: 'light-probe', sh: evenSH([0.5, 0.5, 0.5]), intensity: 1 });
		[-5, -3, -1, 1, 3, 5].forEach((x, i) => s.add(new SceneNode({ name: `Probe${x}`, position: [x, 0.2, 0], attachment: { kind: 'light-probe', sh: evenSH([0, 1, 2].map((c) => (c === i % 3 ? 1 : 0)) as Vec3), intensity: 1, radius: 1.6 } })));
	});
	const six = [-5, -3, -1, 1, 3, 5].map((x) => rgbAt(x, 0));
	expect('local light probes: a mesh that six probes reach blends all six (no limit of 4)', six.every((p, i) => p.every((c, k) => (k === i % 3 ? c > 200 : c < 10))), { six });
	// Two probes at one spot: per pixel their weights are normalized to an average, not added.
	await render('local light probes overlap', (s, _add, mat, box) => {
		floor(s, mat, box);
		s.add(new SceneNode({ name: 'RedProbe', position: [0, 1, 0], attachment: { kind: 'light-probe', sh: evenSH([1, 0, 0]), intensity: 1, radius: 6 } }));
		s.add(new SceneNode({ name: 'GreenProbe', position: [0, 1, 0], attachment: { kind: 'light-probe', sh: evenSH([0, 1, 0]), intensity: 1, radius: 6 } }));
	});
	const both = rgbAt(0, 0);
	expect('local light probes: overlapping probes average per pixel instead of adding up', Math.abs(both[0] - both[1]) <= 2 && Math.abs(both[0] - ambientGray[0]) <= 2 && both[2] < 10, { both, half: ambientGray });
	// Reflection probes: tiles on a room's ceiling are captured, then hidden, so a mirror floor shows them only
	// through the probe: red over x < -1.1, blue over x > 1.1, green over 1.5 < z < 5.5 near x = 0.
	const room = (roughness: number, env?: boolean) => async (s: SceneGraph, mat: MatFn, box: Box, pmrem?: PmremFn): Promise<void> => {
		s.add(new SceneNode({ name: 'Floor', scale: [30, 0.2, 30], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'Room', position: [0, 2, 0], attachment: { kind: 'reflection-probe', size: [12, 8, 12], blend: 1 } }));
		if (env) s.environment = pmrem!('Green', halves([0, 1, 0], [0, 1, 0]), { size: 64 });
	};
	const tiles = (s: SceneGraph, mat: MatFn, box: Box): SceneNode[] =>
		([[[-3.3, 0], [4.4, 11], [1, 0, 0]], [[3.3, 0], [4.4, 11], [0, 0, 1]], [[0, 3.5], [1.8, 4], [0, 1, 0]]] as const).map(([[x, z], [w, d], c]) => {
			const n = new SceneNode({ name: `Tile${x},${z}`, position: [x, 5.8, z], scale: [w, 0.1, d], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [...c, 1] })), castShadow: false, receiveShadow: false } });
			s.add(n);
			return n;
		}).concat((() => {
			// A one-sided shell around the probe: from inside, a capture that winds its faces right culls it.
			const shell = new SceneNode({ name: 'Shell', position: [0, 2, 0], scale: [11.5, 7.5, 11.5], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [0, 1, 0, 1] })), castShadow: false, receiveShadow: false } });
			s.add(shell);
			return [shell];
		})());
	const reflection: Record<string, Record<string, [number, number, number]>> = {};
	for (const [name, roughness, env] of [['mirror', 0, false], ['rough', 0.7, false], ['sky', 0, true], ['mirror8', 0, false]] as const) {
		let hidden: SceneNode[] = [];
		await render(`reflection probe ${name}`, (s, _add, mat, box, _u, _t, pmrem) => {
			void room(roughness, env)(s, mat, box, pmrem);
			hidden = tiles(s, mat, box);
		}, undefined, { bake: async (s, r) => {
			await bakeReflectionProbes(s, r, name === 'mirror8' ? { format: 'rgba8unorm' } : {});
			for (const t of hidden) t.visible = false;
		} });
		reflection[name] = { left: rgbAt(-3, 0), right: rgbAt(3, 0), edge: rgbAt(-0.95, 0), gap: rgbAt(0, 0), back: rgbAt(0, 3), outside: rgbAt(7.6, 0) };
	}
	if (kind === 'webgl2') {
		// The capture itself, level by level, as bytes: its mip chain, then the atlas. Each upward face has the red tile to
		// its left, the blue one to its right and the green one behind; the smallest levels blend them.
		const levels: Record<string, number[][]> = {};
		await render('reflection probe levels', (s, _add, mat, box) => {
			void room(0)(s, mat, box);
			tiles(s, mat, box);
			[...s.root.children].find((n) => n.name === 'Room')!.attachment = { kind: 'reflection-probe', size: [12, 8, 12], blend: 1, live: true };
		}, undefined, { bake: async (s, r) => {
			await bakeReflectionProbes(s, r, { format: 'rgba8unorm' });
			const b = r.backend as unknown as { _gl: WebGL2RenderingContext; _textures: Map<number, { label: string }>; _glTextures: Map<number, WebGLTexture> }, gl = b._gl;
			const find = (label: string): WebGLTexture => b._glTextures.get([...b._textures].find(([, t]) => t.label === label)![0])!;
			const chain = find('ather3d:reflectionMips'), atlas = find('ather3d:reflectionProbes'), fbo = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
			// Left, right and back on the upward face, `n` texels wide, from `x`, `y`.
			const read = (n: number, x: number, y: number): number[][] => [[0.21, 0.5], [0.79, 0.5], [0.5, 0.9]].map(([u, v]) => {
				const p = new Uint8Array(4);
				gl.readPixels(x + Math.floor(u! * n), y + Math.floor(v! * n), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
				return [...p.subarray(0, 3)];
			});
			for (let k = 0; k < 5; k++) {
				gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_Y, chain, k);
				levels[`mip${k}`] = read(128 >> k, 0, 0);
			}
			gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, atlas, 0, 0);
			for (let k = 0; k < 2; k++) levels[`atlas${k}`] = read(128 >> k, 2 * ((128 >> k) + 2) + 1, k ? 2 * 130 + 1 : 1);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.deleteFramebuffer(fbo);
		} });
		expect('reflection probe: every level of a capture has the colors where they were', Object.values(levels).every(([l, r, b]) => l![0]! > 90 && l![2]! < 40 && r![2]! > 90 && r![0]! < 40 && b![1]! > 60 && b![0]! < 60), levels);
	}
	const { mirror, rough, sky: open, mirror8 } = reflection as Record<string, Record<string, [number, number, number]>>;
	expect(
		'reflection probe: 8-bit captures (without float render targets) reflect as the float ones do',
		(['left', 'right', 'back', 'gap', 'edge'] as const).every((k) => mirror8![k]!.every((c, i) => Math.abs(c - mirror![k]![i]!) < 16)),
		{ mirror8, mirror },
	);
	const mirrorOk = mirror!.left![0] > 150 && mirror!.left![2] < 20 && mirror!.right![2] > 150 && mirror!.right![0] < 20 && mirror!.back![1] > 150 && mirror!.back![0] < 40 && mirror!.gap!.every((c) => c < 40);
	// Where it fails on WebGL 2: what the capture holds, and which change to its shaders or its drawing mends it.
	const probeLab = async (): Promise<Record<string, unknown>> => {
		const G = WebGL2RenderingContext.prototype, { shaderSource, drawElementsInstanced, deleteTexture, framebufferTexture2D, clear } = G, out: Record<string, unknown> = {};
		const spots = [0.07, 0.21, 0.36, 0.5, 0.64, 0.79, 0.93];
		type Lab = { patch?: ReadonlyArray<readonly [from: string | RegExp, to: string]>; keep?: boolean; mips?: boolean };
		const faces: Lab['patch'] = [[/vec3 faceDir\(float f, vec2 uv\) \{[^]*?\n\}/, `vec3 faceDir(float f, vec2 uv) {
  vec2 c = uv * 2.0 - 1.0;
  float k = floor(f * 0.5 + 0.01), s = 1.0 - 2.0 * (f - 2.0 * k);
  return k < 0.5 ? vec3(s, -c.y, -s * c.x) : k < 1.5 ? vec3(c.x, s, s * c.y) : vec3(s * c.x, -c.y, s);
}`]];
		/** The floor's left, right, back and gap at four roughnesses, one for each level; `read`: also the capture's texels. */
		const run = async (name: string, { patch = [], keep, mips }: Lab, read = false): Promise<void> => {
			const hits = patch.map(() => 0), seen: number[][][] = [];
			G.shaderSource = function (sh, src) {
				patch.forEach(([from, to], i) => {
					const next = src.replace(from, to);
					if (next !== src) hits[i]!++;
					src = next;
				});
				shaderSource.call(this, sh, src);
			};
			if (keep) G.deleteTexture = () => {};
			for (const roughness of read ? [0] : [0, 1 / 3, 2 / 3, 1]) {
				let hidden: SceneNode[] = [];
				await render(`probe lab: ${name}`, (s, _add, mat, box) => {
					void room(roughness)(s, mat, box);
					hidden = tiles(s, mat, box);
					if (read && keep) hidden[0]!.parent!.children.find((n) => n.name === 'Room')!.attachment = { kind: 'reflection-probe', size: [12, 8, 12], blend: 1, live: true };
				}, undefined, { bake: async (s, r) => {
					let skip = false, made = 0;
					if (mips) {
						// Once the first level is whole, the driver makes the others, and what would draw them is left out.
						G.framebufferTexture2D = function (...a: Parameters<typeof framebufferTexture2D>) {
							if ((skip = a[4] > 0) && a[4] === 1 && a[2] === this.TEXTURE_CUBE_MAP_POSITIVE_X) made++, this.bindTexture(this.TEXTURE_CUBE_MAP, a[3]), this.generateMipmap(this.TEXTURE_CUBE_MAP);
							framebufferTexture2D.apply(this, a);
						};
						G.drawElementsInstanced = function (...a) { if (!skip) drawElementsInstanced.apply(this, a); };
						// The pass clears the level first.
						G.clear = function (m) { if (!skip) clear.call(this, m); };
					}
					await bakeReflectionProbes(s, r, read ? { format: 'rgba8unorm' } : {});
					Object.assign(G, { drawElementsInstanced, framebufferTexture2D, clear });
					if (mips && !made) out[`${name}: driver`] = 'never asked';
					const b = r.backend as unknown as { _gl: WebGL2RenderingContext; _textures: Map<number, { label: string }>; _glTextures: Map<number, WebGLTexture> }, gl = b._gl;
					if (read) {
						const find = (label: string): WebGLTexture | undefined => b._glTextures.get([...b._textures].find(([, t]) => t.label === label)?.[0] ?? -1);
						const fbo = gl.createFramebuffer(), chain = find('ather3d:reflectionMips'), px = new Uint8Array(4);
						gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
						// Across the upward face, then down it: red, green and blue of each place, as hexadecimal digits.
						const lines = (n: number, x: number, y: number): string => [0, 1].map((down) => spots.map((u) => {
							const a = Math.floor(u * n), m = n >> 1;
							gl.readPixels(x + (down ? m : a), y + (down ? a : m), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
							return [...px.subarray(0, 3)].map((v) => (v >> 4).toString(16)).join('');
						}).join(' ')).join(' | ');
						const rows: Record<string, string> = {};
						for (let k = 0; chain && k < 8; k++) {
							gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_Y, chain, k);
							rows[`mip${k}`] = lines(128 >> k, 0, 0);
						}
						// The top and the middle of each face, at a level drawn as a copy, one just below, and two the blur reads.
						for (const k of chain ? [0, 1, 3, 5] : []) rows[`faces, mip${k}`] = [0, 1, 2, 3, 4, 5].map((f) => {
							gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, chain!, k);
							return [0, 64 >> k].map((y) => {
								gl.readPixels(64 >> k, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
								return [...px.subarray(0, 3)].map((v) => (v >> 4).toString(16)).join('');
							}).join(' ');
						}).join(' | ');
						gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, find('ather3d:reflectionProbes')!, 0, 0);
						for (let k = 0; k < 4; k++) rows[`atlas${k}`] = lines(128 >> k, (k ? 384 * (1 - 2 ** (1 - k)) + 6 * (k - 1) : 0) + 2 * ((128 >> k) + 2) + 1, k ? 261 : 1);
						gl.bindFramebuffer(gl.FRAMEBUFFER, null);
						gl.deleteFramebuffer(fbo);
						out[name] = rows;
					}
					for (const t of hidden) t.visible = false;
				} });
				seen.push([rgbAt(-3, 0), rgbAt(3, 0), rgbAt(0, 3), rgbAt(0, 0)]);
			}
			G.shaderSource = shaderSource;
			G.deleteTexture = deleteTexture;
			if (!read) out[name] = seen.map((r) => r.map((c) => c.join()).join(' ')).join(' | ') + (hits.some((h) => !h) ? ' (not applied)' : '');
		};
		try {
			await run('texels, mips kept', { keep: true }, true);
			await run('texels', {}, true);
			await run('as it is', {});
			await run('blur from level 0 only', { patch: [['src(l, lod)', 'src(l, 0.0)']] });
			await run('smaller copies made by the driver', { mips: true });
			await run('faces by sign', { patch: faces });
			await run('faces by sign, copies by the driver', { patch: faces, mips: true });
			await run('blur from whole levels', { patch: [['src(l, lod)', 'src(l, floor(lod + 0.5))']] });
			await run('blur never past an edge', { patch: [['src(l, lod)', 'src(l, min(lod, 2.0))']] });
		} finally {
			Object.assign(G, { shaderSource, drawElementsInstanced, deleteTexture, framebufferTexture2D, clear });
		}
		return out;
	};
	const lab = (globalThis as { lab?: boolean }).lab;
	expect('reflection probe: a mirror floor reflects the captured ceiling, the right way round on both axes', mirrorOk, kind === 'webgl2' && (!mirrorOk || lab) ? { ...mirror, lab: await probeLab() } : mirror);
	expect('reflection probe: box projection puts the reflection where the ceiling is, not as if it were infinitely far', mirror!.edge![0] > 150, { edge: mirror!.edge });
	expect('reflection probe: past its box and blend distance, a probe reflects nothing', mirror!.outside!.every((c) => c < 10), { outside: mirror!.outside });
	expect('reflection probe: a rough floor blurs the reflection (the gap between the tiles takes their color)', rough!.gap![0] > 20 && rough!.gap![2] > 20 && rough!.left![0] < mirror!.left![0] && rough!.left![0] > rough!.left![2] + 60 && rough!.right![2] > rough!.right![0] + 60, rough);
	expect('reflection probe: where the capture saw nothing, the floor reflects scene.environment', open!.gap![1] > 150 && open!.gap![0] < 40 && open!.left![0] > 150 && open!.left![1] < 60, open);
	// Two probes under one red ceiling, the east one at intensity 0: alone, each gives full red or black; where both
	// boxes reach, their weights are normalized, so the floor there takes half the red, not all of it.
	let ceiling: SceneNode | undefined;
	await render('reflection probes overlap', (s, _add, mat, box) => {
		s.add(new SceneNode({ name: 'Floor', scale: [30, 0.2, 30], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 0 })), castShadow: false, receiveShadow: false } }));
		ceiling = new SceneNode({ name: 'Ceiling', position: [0, 5.8, 0], scale: [16, 0.1, 12], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1] })), castShadow: false, receiveShadow: false } });
		s.add(ceiling);
		s.add(new SceneNode({ name: 'West', position: [-4, 2, 0], attachment: { kind: 'reflection-probe', size: [8, 8, 12], blend: 4 } }));
		s.add(new SceneNode({ name: 'East', position: [4, 2, 0], attachment: { kind: 'reflection-probe', size: [8, 8, 12], blend: 4, intensity: 0 } }));
	}, undefined, { bake: async (s, r) => {
		await bakeReflectionProbes(s, r);
		ceiling!.visible = false;
	} });
	// Floor points whose reflections stay inside their probes' boxes.
	const west = rgbAt(-4, 0), east = rgbAt(4, 0), mid = rgbAt(0, 0);
	expect('reflection probes: each reflects in its own box (with its intensity), and where they overlap their weights are normalized', west[0] > 200 && east[0] < 20 && mid[0] > 150 && mid[0] < west[0] - 12, { west, mid, east });
	// Two rooms, a red ceiling over the west one and a blue one over the east: each probe's capture in its own cell,
	// side by side in one layer, or one to a layer where the GPU's textures are too small for two.
	for (const layered of [false, true]) {
		let hidden: SceneNode[] = [];
		await render(`reflection probes ${layered ? 'in two layers' : 'in one layer'}`, (s, _add, mat, box) => {
			s.add(new SceneNode({ name: 'Floor', scale: [30, 0.2, 30], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 0 })), castShadow: false, receiveShadow: false } }));
			hidden = ([[-6, [1, 0, 0]], [6, [0, 0, 1]]] as const).map(([x, c]) => new SceneNode({ name: `Ceiling${x}`, position: [x, 5.8, 0], scale: [7.8, 0.1, 8], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [...c, 1] })), castShadow: false, receiveShadow: false } }));
			for (const n of hidden) s.add(n);
			for (const x of [-6, 6]) s.add(new SceneNode({ name: `Room${x}`, position: [x, 2, 0], attachment: { kind: 'reflection-probe', size: [8, 8, 8], blend: 0.5 } }));
		}, undefined, { bake: async (s, r) => {
			if (layered) (r.backend as { maxTextureSize: number }).maxTextureSize = 3 * (128 + 2) + 1;
			await bakeReflectionProbes(s, r);
			for (const t of hidden) t.visible = false;
		} });
		const west = rgbAt(-6, 0), east = rgbAt(6, 0);
		expect(`reflection probes: each reads its own capture ${layered ? 'from its own layer' : 'from its cell of a shared layer'}`, west[0] > 150 && west[2] < 30 && east[2] > 150 && east[0] < 30, { west, east });
	}
	// A probe box 6 × 8 × 4, scaled by 2 along its X and turned 90° about Y: in the world 4 wide (X) and 12 deep (Z).
	{
		let hidden: SceneNode[] = [];
		await render('reflection probe turned', (s, _add, mat, box) => {
			s.add(new SceneNode({ name: 'Floor', scale: [30, 0.2, 30], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 0 })), castShadow: false, receiveShadow: false } }));
			s.add(new SceneNode({ name: 'Room', position: [0, 2, 0], scale: [2, 1, 1], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], Math.PI / 2), attachment: { kind: 'reflection-probe', size: [6, 8, 4], blend: 0.5 } }));
			hidden = tiles(s, mat, box);
		}, undefined, { bake: async (s, r) => {
			await bakeReflectionProbes(s, r);
			for (const t of hidden) t.visible = false;
		} });
		const left = rgbAt(-3, 0), back = rgbAt(0, 3);
		expect('reflection probe: the box turns and scales with its node', left.every((c) => c < 10) && back[1] > 150 && back[0] < 40, { left, back });
	}
	// Interreflection: a mirror ceiling over a mirror floor, a red tile on the floor's west half. Each capture sees the
	// last one: the first only the tile; the second also the ceiling reflecting it, which the floor then shows.
	const mirrors: Record<string, [number, number, number][]> = {};
	for (const [name, bounces, update] of [['one bounce', 1, false], ['two bounces', 2, false], ['updated', 1, true]] as const) {
		let hidden: SceneNode[] = [];
		await render(`reflection probes, ${name}`, (s, _add, mat, box) => {
			const glass = mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 0 }));
			s.add(new SceneNode({ name: 'Floor', scale: [44, 0.2, 44], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: glass, castShadow: false, receiveShadow: false } }));
			hidden = [
				new SceneNode({ name: 'Ceiling', scale: [44, 0.1, 44], position: [0, 5.85, 0], attachment: { kind: 'mesh', geometry: box, material: glass, castShadow: false, receiveShadow: false } }),
				new SceneNode({ name: 'Tile', scale: [16.5, 0.1, 8], position: [-9.75, 0.05, 0], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1] })), castShadow: false, receiveShadow: false } }),
			];
			for (const n of hidden) s.add(n);
			s.add(new SceneNode({ name: 'Room', position: [0, 2.9, 0], attachment: { kind: 'reflection-probe', size: [40, 6, 40], blend: 1 } }));
		}, undefined, { bake: async (s, r) => {
			await bakeReflectionProbes(s, r, { bounces });
			if (update) updateReflectionProbes(s);
			for (const t of hidden) t.visible = false;
		} });
		mirrors[name] = [rgbAt(-3, 0), rgbAt(3, 0)];
	}
	expect(
		'reflection probes: with a second bounce, captures see reflections (here a mirror ceiling reflecting the floor), as after an update',
		mirrors['one bounce']![0]!.every((c) => c < 30) && mirrors['two bounces']![0]![0] > 120 && mirrors['two bounces']![1]!.every((c) => c < 30) && mirrors['updated']![0]![0] > 120,
		mirrors,
	);
	// A live probe is captured again after each frame: the hidden tiles leave its reflection by the next one.
	{
		let hidden: SceneNode[] = [];
		let probe: SceneNode | undefined;
		await render('reflection probe live', (s, _add, mat, box, _u, _t, pmrem) => {
			void room(0)(s, mat, box, pmrem);
			probe = [...s.root.children].find((n) => n.name === 'Room')!;
			probe.attachment = { kind: 'reflection-probe', size: [12, 8, 12], blend: 1, live: true };
			hidden = tiles(s, mat, box);
		}, undefined, { bake: async (s, r) => {
			await bakeReflectionProbes(s, r, { size: 32 });
			for (const t of hidden) t.visible = false;
		}, more: async (frame, sync) => {
			await sync();
			await new Promise((r) => setTimeout(r, 0));
			// Not live for the last frame, so no capture follows it before the pixels are read.
			probe!.attachment = { kind: 'reflection-probe', size: [12, 8, 12], blend: 1 };
			frame();
		} });
		const left = rgbAt(-3, 0);
		expect('reflection probe: a live probe follows the scene, a frame behind', left.every((c) => c < 20), { left, baked: mirror!.left });
	}
	// A probe added after the bake (here, a bake with no probes) is captured by itself after its first frame.
	{
		let hidden: SceneNode[] = [];
		let scene0: SceneGraph | undefined;
		await render('reflection probe added after the bake', (s, _add, mat, box) => {
			scene0 = s;
			s.add(new SceneNode({ name: 'Floor', scale: [30, 0.2, 30], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 0 })), castShadow: false, receiveShadow: false } }));
			hidden = tiles(s, mat, box);
		}, undefined, { bake: async (s, r) => void (await bakeReflectionProbes(s, r)), more: async (frame) => {
			scene0!.add(new SceneNode({ name: 'Room', position: [0, 2, 0], attachment: { kind: 'reflection-probe', size: [12, 8, 12], blend: 1 } }));
			frame();
			await new Promise((r) => setTimeout(r, 0));
			for (const t of hidden) t.visible = false;
			frame();
		} });
		const left = rgbAt(-3, 0), right = rgbAt(3, 0);
		expect('reflection probe: one added after the bake is captured by itself', left[0] > 150 && left[2] < 20 && right[2] > 150 && right[0] < 20, { left, right });
	}
	if (kind === 'webgl2') {
		// After a lost context, the captures are empty until the next frame captures them again, by itself.
		await render('reflection probe after a lost context', (s, _add, mat, box, upload) => {
			void room(0)(s, mat, box);
			// A down-facing tile: the probe sees it; the camera above culls it.
			const q = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5];
			const down = upload('Down', { positions: new Float32Array(q), normals: new Float32Array([0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]), uvs: new Float32Array(8), indices: new Uint16Array([0, 1, 2, 0, 2, 3]), bounds: { min: [-0.5, 0, -0.5], max: [0.5, 0, 0.5] } });
			s.add(new SceneNode({ name: 'RedTile', position: [-3.3, 5.8, 0], scale: [4.4, 1, 11], attachment: { kind: 'mesh', geometry: down, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1] })), castShadow: false, receiveShadow: false } }));
		}, undefined, { bake: (s, r) => bakeReflectionProbes(s, r).then(() => undefined), more: async (frame, _sync, backend) => {
			const gl = (backend as unknown as { _gl: WebGL2RenderingContext })._gl;
			const ext = gl.getExtension('WEBGL_lose_context')!;
			const recovered = backend.recoveryCount + 1;
			ext.loseContext();
			await new Promise((r) => setTimeout(r, 50));
			ext.restoreContext();
			for (let i = 0; i < 200 && backend.recoveryCount < recovered; i++) await new Promise((r) => setTimeout(r, 10));
			frame();
			await new Promise((r) => setTimeout(r, 0));
			frame();
		} });
		const left = rgbAt(-3, 0);
		expect('reflection probe: captured again by itself after a lost WebGL context', left[0] > 150 && left[2] < 20, { left });
	}
	const gray = probeRGB['gray/lambert']!;
	expect('light probe: an even probe lights like ambient light of its color', gray.every((c, i) => Math.abs(c - ambientGray[i]!) <= 2 && c > 60), { gray, ambientGray });

	// Normal map: light from +X at a grazing angle; left tile's normal tilts toward +X (bright), right tilts toward -X (dark).
	const solidTex = (rgba: [number, number, number, number], format: TextureData['format']): TextureData => ({
		width: 2,
		height: 2,
		format,
		data: new Uint8Array([...rgba, ...rgba, ...rgba, ...rgba]),
		magFilter: 'nearest',
		minFilter: 'nearest',
	});
	await render('normal map', (s, add, mat, box, _upload, tex) => {
		const nPlusX = tex('N+X', solidTex([230, 128, 180, 255], 'rgba8unorm'));
		const nMinusX = tex('N-X', solidTex([25, 128, 180, 255], 'rgba8unorm'));
		s.add(new SceneNode({ name: 'Left', position: [-3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.9, normalTexture: nPlusX })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'Right', position: [3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.9, normalTexture: nMinusX })), castShadow: false, receiveShadow: false } }));
		add('GrazingSun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: false }, [10, 2, 0]);
	});
	expect('normal map tilts shading normal via screen-space cotangent frame', at(-3, 0) > at(3, 0) + 50, { facingLight: at(-3, 0), awayFromLight: at(3, 0) });

	// Normal map green channel, with the default normalSignY. On the box's top face the image's top row
	// (texel row 0, v = 0) lies on the +Z edge, so a standard map's +Y ("up" in the image) must tilt
	// the normal toward +Z. Light grazes from +Z: the high-green tile is lit, the low-green tile is not.
	await render('normal map green', (s, add, mat, box, _upload, tex) => {
		const up = tex('NUp', solidTex([128, 230, 180, 255], 'rgba8unorm'));
		const down = tex('NDown', solidTex([128, 25, 180, 255], 'rgba8unorm'));
		s.add(new SceneNode({ name: 'Up', position: [-3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.9, normalTexture: up })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'Down', position: [3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.9, normalTexture: down })), castShadow: false, receiveShadow: false } }));
		add('GrazingSun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: false }, [0, 2, 10]);
	});
	expect('normal map green (+Y up in the image) tilts toward the image top', at(-3, 0) > at(3, 0) + 50, { greenUp: at(-3, 0), greenDown: at(3, 0) });

	// Occlusion map: pure ambient light; left tile has 10% AO, right tile has 100% AO.
	await render('occlusion map', (s, add, mat, box, _upload, tex) => {
		const aoDark = tex('AODark', solidTex([26, 255, 255, 255], 'rgba8unorm')); // R channel only
		const aoBright = tex('AOBright', solidTex([255, 0, 0, 255], 'rgba8unorm'));
		s.add(new SceneNode({ name: 'Occluded', position: [-3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], occlusionTexture: aoDark, occlusionStrength: 1 })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'Unoccluded', position: [3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], occlusionTexture: aoBright, occlusionStrength: 1 })), castShadow: false, receiveShadow: false } }));
		add('Ambient', { kind: 'ambient-light', color: [1, 1, 1], intensity: 1 });
	});
	expect('occlusion map modulates ambient light via R channel', at(3, 0) > 120 && at(-3, 0) < at(3, 0) * 0.55, { occluded: at(-3, 0), unoccluded: at(3, 0) });

	// Emissive map: zero lights, black albedo; left half of texture is white, right half is black.
	await render('emissive map', (s, _add, mat, box, _upload, tex) => {
		const emTex = tex('EmissiveSplit', {
			width: 2,
			height: 2,
			format: 'rgba8unorm-srgb',
			data: new Uint8Array([
				255, 255, 255, 255,   0, 0, 0, 255,
				255, 255, 255, 255,   0, 0, 0, 255,
			]),
			magFilter: 'nearest',
			minFilter: 'nearest',
		});
		s.add(new SceneNode({ name: 'EmissiveQuad', position: [0, 0, 0], scale: [8, 0.2, 8], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [0, 0, 0, 1], emissiveTexture: emTex })), castShadow: false, receiveShadow: false } }));
	});
	expect('emissive map glows with zero lights', at(-2, 0) > 150 && at(2, 0) < 5, { glowingHalf: at(-2, 0), darkHalf: at(2, 0) });

	// Draws share what they can: neighbors of other materials, textures, shapes and instances must not take each other's.
	{
		const seen = new Map<string, number[]>();
		await render('shared draw setup', (s, _add, mat, box, upload, tex) => {
			const ball = upload('SharedBall', createSphereGeometry(0.5));
			const colors: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
			const mats = [
				...colors.map((c) => mat(unlitMaterial({ baseColor: [...c, 1] }))),
				...colors.map((c, i) => mat(unlitMaterial({ baseColor: [1, 1, 1, 1], baseColorTexture: tex(`Shared${i}`, solidTex([...c.map((v) => v * 255), 255] as [number, number, number, number], 'rgba8unorm')) }))),
			];
			for (let i = 0; i < 36; i++) {
				const at: Vec3 = [(i % 6) * 2 - 5, 0, Math.floor(i / 6) * 2 - 5];
				const instances = i % 5 === 0 ? new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) : undefined;
				s.add(new SceneNode({ position: at, scale: i % 7 === 0 ? [-1, 1, 1] : [1, 1, 1], attachment: { kind: 'mesh', geometry: i % 4 < 2 ? box : ball, material: mats[(i * 5 + Math.floor(i / 6)) % 6]!, ...(instances ? { instances } : {}), castShadow: i % 2 === 0, receiveShadow: false } }));
				seen.set(at.join(), colors[((i * 5 + Math.floor(i / 6)) % 6) % 3]!);
			}
			s.add(new SceneNode({ position: [3, 10, 3], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));
		});
		const wrong = [...seen].filter(([k, c]) => { const [x, , z] = k.split(',').map(Number); return rgbAt(x!, z!).some((v, i) => (c[i] ? v < 150 : v > 100)); }).map(([k]) => k);
		expect('draws that share setup keep their own materials, textures, shapes and instances', wrong.length === 0, { wrong });
	}

	// Batches: the same picture as the meshes on their own, before and after they move, change color and hide.
	{
		const shots: Record<string, number[][]> = {};
		for (const [batched, later, released] of [[false, false], [false, true], [true, false], [true, true], [true, true, true]] as [boolean, boolean, boolean?][]) {
				const nodes: SceneNode[] = [], paints: MaterialData[] = [];
				await render(`batch ${batched} ${later} ${!!released}`, (s, add, mat, box, upload, tex) => {
					add('Lamp', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true }, [4, 9, 6]);
					const checks = tex('Checks', { width: 2, height: 2, format: 'rgba8unorm-srgb', data: new Uint8Array([255, 60, 60, 255, 60, 255, 60, 255, 60, 60, 255, 255, 255, 255, 60, 255]), magFilter: 'nearest', minFilter: 'nearest' });
					const shapes = [upload('Cone', createConeGeometry(0.6, 1, 24)), upload('Tube', createCylinderGeometry(0.5, 0.5, 1, 24)), upload('Sheet', { ...createPlaneGeometry(1, 1), uvs1: new Float32Array(8) })];
					const plain = mat(pbrMaterial({ roughness: 0.6 })), printed = mat(lambertMaterial({ baseColorTexture: checks }));
					for (let i = 0; i < 49; i++) {
						const x = ((i % 7) - 3) * 1.3, z = (Math.floor(i / 7) - 3) * 1.3;
						const kind = i % 5, tint = mat(pbrMaterial({ roughness: 0.6, baseColor: [(i % 4) / 3, (i % 3) / 2, (i % 7) / 6, 1] }));
						const node = new SceneNode({
							name: `M${i}`,
							position: [x, 0, z],
							quaternion: kind === 2 ? [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] : [0, Math.sin(i), 0, Math.cos(i)],
							scale: [kind === 2 && i % 2 ? -0.9 : 0.9, 0.5 + (i % 3) * 0.4, 0.9],
							attachment: { kind: 'mesh', geometry: kind < 3 ? shapes[kind]! : box, material: kind === 2 ? printed : kind === 3 ? plain : tint, castShadow: true, receiveShadow: true },
						});
						nodes.push(node);
						paints.push(tint.value);
						s.add(node);
					}
					s.add(new SceneNode({ name: 'Ground', position: [0, -0.8, 0], scale: [12, 0.2, 12], attachment: { kind: 'mesh', geometry: box, material: plain, castShadow: false, receiveShadow: true } }));
				}, undefined, { customRender: (s, camera, renderer) => {
					const batch = batched ? batchMeshes(s, renderer, s.root, { instanceFrom: 5 }) : null;
					if (batched && (!batch!.meshes || batch!.draws > 16)) errors.push(`batch: ${batch!.meshes} meshes in ${batch!.draws} draws`);
					if (later) {
						renderer.render(s, camera, 1);
						nodes.forEach((n, i) => {
							if (i % 6 === 0) n.visible = false;
							else if (i % 4 === 0) n.setPosition(n.position[0] + 0.3, 0.2, n.position[2] - 0.2);
							if (i % 5 === 4) paints[i]!.baseColor.splice(0, 3, 1, 0.3, 0.1);
						});
						batch?.update(camera, 1);
					}
					// Released after drawing: its vertex colors' buffers are gone, and the meshes draw on their own again.
					if (released) renderer.render(s, camera, 1), batch!.dispose();
					renderer.render(s, camera, 1);
				} });
				const out: number[][] = [];
				for (let x = -4.5; x <= 4.5; x += 0.15) for (let z = -4.5; z <= 4.5; z += 0.15) out.push([...rgbAt(x, z)]);
				shots[released ? 'released' : `${batched} ${later}`] = out;
			}
		const off = (a: number[][], b: number[][]) => a.filter((c, i) => c.some((v, k) => Math.abs(v - b[i]![k]!) > 3)).length / a.length;
		const still = off(shots['false false']!, shots['true false']!), moved = off(shots['false true']!, shots['true true']!), released = off(shots['false true']!, shots['released']!), control = off(shots['false false']!, shots['false true']!);
		expect('batched meshes draw as they do on their own, moved, recolored and hidden ones too', still < 0.004 && moved < 0.004 && control > 0.05, { still, moved, control });
		expect('meshes draw on their own again once their batch is released', released < 0.004, { released });
	}

	// Skin: where light only grazes it, it is brighter and redder than PBR, unless its texture says that it isn't skin.
	{
		const seen: number[][] = [];
		for (const material of [
			() => pbrMaterial({ baseColor: [0.6, 0.6, 0.6, 1], roughness: 1 }),
			(tex: (n: string, d: TextureData) => ResourceHandle<TextureData>) => skinMaterial({ baseColor: [0.6, 0.6, 0.6, 1], roughness: 1, metallicRoughnessTexture: tex('IsSkin', solidTex([255, 255, 0, 255], 'rgba8unorm')) }),
			(tex: (n: string, d: TextureData) => ResourceHandle<TextureData>) => skinMaterial({ baseColor: [0.6, 0.6, 0.6, 1], roughness: 1, metallicRoughnessTexture: tex('IsCloth', solidTex([0, 255, 0, 255], 'rgba8unorm')) }),
		]) {
			await render('skin', (s, _add, mat, box, _upload, tex) => {
				s.add(new SceneNode({ name: 'Cheek', scale: [8, 0.2, 8], attachment: { kind: 'mesh', geometry: box, material: mat(material(tex)), castShadow: false, receiveShadow: false } }));
				s.add(new SceneNode({ name: 'Grazing', position: [-20, 1.5, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 6, castShadow: false } }));
			});
			seen.push(rgbAt(0, 0));
		}
		const [plain, skin, cloth] = seen as [number[], number[], number[]];
		expect('skin scatters grazing light, red the most, and only where its texture says so', skin[0]! > skin[1]! + 15 && skin[1]! > skin[2]! && skin[2]! > plain[2]! && cloth.every((v, i) => Math.abs(v - plain[i]!) < 2), { plain, skin, cloth });
	}

	// Physical extension maps: clearcoatTexture (R channel) gates mirror clearcoat reflection, and sheenColorTexture tints grazing sheen.
	await render('physical extension maps', (s, add, mat, box, _upload, tex) => {
		const ccOn = tex('CCOn', solidTex([255, 0, 0, 255], 'rgba8unorm'));
		const ccOff = tex('CCOff', solidTex([0, 255, 255, 255], 'rgba8unorm')); // R=0 disables clearcoat even when G/B=255
		const darkBase = { baseColor: [0, 0, 0, 1] as [number, number, number, number], metallic: 0, roughness: 1, specularFactor: 0, clearcoat: 1, clearcoatRoughness: 0.08 };
		s.add(new SceneNode({ name: 'Coated', position: [-2, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(physicalMaterial({ ...darkBase, clearcoatTexture: ccOn })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'Uncoated', position: [2, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(physicalMaterial({ ...darkBase, clearcoatTexture: ccOff })), castShadow: false, receiveShadow: false } }));
		// Mirror angle for (-2,0,0) and (+2,0,0) with camera at (0,14,0): lights at (-4,14,0) and (+4,14,0) give H = (0,1,0) = N.
		add('MirrorL', { kind: 'point-light', color: [1, 1, 1], intensity: 300 }, [-4, 14, 0]);
		add('MirrorR', { kind: 'point-light', color: [1, 1, 1], intensity: 300 }, [4, 14, 0]);

		const sheenSplit = tex('SheenSplit', {
			width: 2,
			height: 2,
			format: 'rgba8unorm-srgb',
			data: new Uint8Array([
				0, 255, 0, 255,   0, 0, 255, 255,
				0, 255, 0, 255,   0, 0, 255, 255,
			]),
			magFilter: 'nearest',
			minFilter: 'nearest',
		});
		// Tilt -54° around +X at z = -4.5 so camera sees grazing angle (ndv ≈ 0.30, wide 4-unit depth) while light hits face-on.
		s.add(new SceneNode({
			name: 'SheenVelvet',
			position: [0, 0, -4.5],
			quaternion: quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -0.95),
			scale: [6, 0.2, 4],
			attachment: {
				kind: 'mesh',
				geometry: box,
				material: mat(physicalMaterial({ baseColor: [0, 0, 0, 1], metallic: 0, roughness: 1, specularFactor: 0, sheen: 1, sheenColor: [1, 1, 1], sheenRoughness: 0.5, sheenColorTexture: sheenSplit })),
				castShadow: false,
				receiveShadow: false,
			},
		}));
		add('SheenSun', { kind: 'directional-light', color: [1, 1, 1], intensity: 8, castShadow: false, target: [0, 0, -4.5] }, [0, 8, -14]);
	});
	const sheenLeft = rgbAt(-1.5, -4.5);
	const sheenRight = rgbAt(1.5, -4.5);
	expect('clearcoatTexture R channel gates physical clearcoat highlight', at(-2, 0) > 120 && at(2, 0) < 25, { coated: at(-2, 0), uncoated: at(2, 0) });
	expect('sheenColorTexture tints grazing velvet sheen per texel', sheenLeft[1] > sheenLeft[2] + 50 && sheenRight[2] > sheenRight[1] + 50, { sheenLeft, sheenRight });

	// The other extension maps, each as a pair of tiles at x = -2 ("on") and x = +2 ("off"): the same material
	// with a texel that keeps the feature and one that removes it. Lights at (±4, 14, 0) are at the mirror
	// angle for each tile, so a glossy tile shows its highlight straight up at the camera.
	const pair = (name: string, make: (tex: TexFn) => [MaterialData, MaterialData], lights: (add: AddFn) => void = (add) => {
		add('MirrorL', { kind: 'point-light', color: [1, 1, 1], intensity: 300 }, [-4, 14, 0]);
		add('MirrorR', { kind: 'point-light', color: [1, 1, 1], intensity: 300 }, [4, 14, 0]);
	}) =>
		render(name, (s, add, mat, box, _upload, tex) => {
			const [on, off] = make(tex);
			s.add(new SceneNode({ name: 'On', position: [-2, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(on), castShadow: false, receiveShadow: false } }));
			s.add(new SceneNode({ name: 'Off', position: [2, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(off), castShadow: false, receiveShadow: false } }));
			lights(add);
		});
	const blackGloss = { baseColor: [0, 0, 0, 1] as [number, number, number, number], metallic: 0, roughness: 0.08 };

	// specularTexture: A scales the dielectric reflection.
	await pair('specularTexture', (tex) => [
		physicalMaterial({ ...blackGloss, specularTexture: tex('SpecKeep', solidTex([0, 0, 0, 255], 'rgba8unorm')) }),
		physicalMaterial({ ...blackGloss, specularTexture: tex('SpecDrop', solidTex([255, 255, 255, 0], 'rgba8unorm')) }),
	]);
	expect('specularTexture A channel scales the dielectric highlight', at(-2, 0) > 120 && at(2, 0) < 25, { alpha255: at(-2, 0), alpha0: at(2, 0) });

	// clearcoatNormalTexture: a flat coat normal keeps the mirror highlight; a coat normal tilted ~45° sends it away.
	await pair('clearcoatNormalTexture', (tex) => [
		physicalMaterial({ ...blackGloss, roughness: 1, specularFactor: 0, clearcoat: 1, clearcoatRoughness: 0.08, clearcoatNormalTexture: tex('CoatFlat', solidTex([128, 128, 255, 255], 'rgba8unorm')) }),
		physicalMaterial({ ...blackGloss, roughness: 1, specularFactor: 0, clearcoat: 1, clearcoatRoughness: 0.08, clearcoatNormalTexture: tex('CoatTilted', solidTex([218, 128, 218, 255], 'rgba8unorm')) }),
	]);
	expect('clearcoatNormalTexture tilts the clearcoat highlight', at(-2, 0) > 120 && at(2, 0) < 25, { flat: at(-2, 0), tilted: at(2, 0) });

	// transmissionTexture: R = 255 lets light through (dark over the black background); R = 0 leaves a lit white tile.
	await pair(
		'transmissionTexture',
		(tex) => [
			physicalMaterial({ baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.6, transmission: 1, transmissionTexture: tex('TransOn', solidTex([255, 0, 0, 255], 'rgba8unorm')) }),
			physicalMaterial({ baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.6, transmission: 1, transmissionTexture: tex('TransOff', solidTex([0, 255, 255, 255], 'rgba8unorm')) }),
		],
		(add) => add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: false, target: [0, 0, 0] }, [0, 10, 3]),
	);
	expect('transmissionTexture R channel scales transmission', at(2, 0) > 100 && at(-2, 0) < at(2, 0) * 0.5, { transmitted: at(-2, 0), opaque: at(2, 0) });

	// sheenRoughnessTexture: A scales sheen roughness; at a grazing view a rough sheen is much brighter than a sharp one.
	await render('sheenRoughnessTexture', (s, add, mat, box, _upload, tex) => {
		const split = tex('SheenRoughSplit', {
			width: 2,
			height: 2,
			format: 'rgba8unorm',
			data: new Uint8Array([
				255, 255, 255, 255,   255, 255, 255, 8,
				255, 255, 255, 255,   255, 255, 255, 8,
			]),
			magFilter: 'nearest',
			minFilter: 'nearest',
		});
		s.add(new SceneNode({
			name: 'Velvet',
			position: [0, 0, -4.5],
			quaternion: quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -0.95),
			scale: [6, 0.2, 4],
			attachment: { kind: 'mesh', geometry: box, material: mat(physicalMaterial({ baseColor: [0, 0, 0, 1], metallic: 0, roughness: 1, specularFactor: 0, sheen: 1, sheenColor: [1, 1, 1], sheenRoughness: 1, sheenRoughnessTexture: split })), castShadow: false, receiveShadow: false },
		}));
		add('SheenSun', { kind: 'directional-light', color: [1, 1, 1], intensity: 8, castShadow: false, target: [0, 0, -4.5] }, [0, 8, -14]);
	});
	expect('sheenRoughnessTexture A channel scales sheen roughness', at(-1.5, -4.5) > at(1.5, -4.5) + 30, { rough: at(-1.5, -4.5), sharp: at(1.5, -4.5) });

	// iridescenceThicknessTexture: G picks a thickness between the range's ends. G = 0 gives the minimum, 0 nm,
	// where the film vanishes and the tile matches one without iridescence; G = 255 gives 400 nm and a tinted highlight.
	await render('iridescenceThicknessTexture', (s, add, mat, box, _upload, tex) => {
		const film = { ...blackGloss, roughness: 0.15, iridescence: 1, iridescenceIOR: 1.8, iridescenceThicknessRange: [0, 400] as [number, number] };
		const tiles: [string, number, MaterialData][] = [
			['Thin', -4, physicalMaterial({ ...film, iridescenceThicknessTexture: tex('FilmThin', solidTex([0, 0, 0, 255], 'rgba8unorm')) })],
			['Thick', 0, physicalMaterial({ ...film, iridescenceThicknessTexture: tex('FilmThick', solidTex([0, 255, 0, 255], 'rgba8unorm')) })],
			['NoFilm', 4, physicalMaterial({ ...blackGloss, roughness: 0.15 })],
		];
		for (const [name, x, m] of tiles) {
			s.add(new SceneNode({ name, position: [x, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } }));
			add(`Mirror${name}`, { kind: 'point-light', color: [1, 1, 1], intensity: 15 }, [2 * x, 14, 0]);
		}
	});
	{
		const thin = rgbAt(-4, 0), thick = rgbAt(0, 0), plain = rgbAt(4, 0);
		const diff = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));
		expect('iridescenceThicknessTexture G channel spans the thickness range', diff(thin, plain) <= 6 && diff(thick, plain) >= 15, { thin0nm: thin, thick400nm: thick, noFilm: plain });
	}

	// KHR_materials_volume + thicknessTexture (G channel): back-lit transmissive glass slab absorbs green/blue on its thick half.
	await render('volume absorption', (s, add, mat, box, _upload, tex) => {
		const thickSplit = tex('ThickSplit', {
			width: 2,
			height: 2,
			format: 'rgba8unorm',
			data: new Uint8Array([
				255, 0, 255, 255,     0, 255, 0, 255, // left G=0 (thin), right G=255 (thick)
				255, 0, 255, 255,     0, 255, 0, 255,
			]),
			magFilter: 'nearest',
			minFilter: 'nearest',
		});
		s.add(new SceneNode({
			name: 'RubySlab',
			position: [0, 0, 0],
			scale: [6, 0.2, 6],
			attachment: {
				kind: 'mesh',
				geometry: box,
				material: mat(physicalMaterial({
					baseColor: [1, 1, 1, 1],
					metallic: 0,
					roughness: 0.4,
					ior: 1.5,
					transmission: 0.95,
					thickness: 0.6,
					thicknessTexture: thickSplit,
					attenuationDistance: 1.0,
					attenuationColor: [1, 0.02, 0.02],
				})),
				castShadow: false,
				receiveShadow: false,
			},
		}));
		// Back-light from -Y so light transmits through the slab without front-face diffuse/specular reflection.
		add('BackLight', { kind: 'directional-light', color: [1, 1, 1], intensity: 4, castShadow: false, target: [0, 0, 0] }, [0, -10, 0]);
	});
	const volThin = rgbAt(-1.5, 0);
	const volThick = rgbAt(1.5, 0);
	expect('KHR_materials_volume Beer-Lambert absorption + thicknessTexture G channel', volThin[0] > 140 && volThin[1] > 140 && volThick[0] > 140 && volThick[1] < 45 && volThick[2] < 45, { thin: volThin, thick: volThick });

	// KHR_materials_anisotropy: overhead co-located light stretches the brushed-metal GGX lobe along X at rotation=0 and along Z at rotation=π/2.
	const renderAniso = async (rotation: number): Promise<{ alongX: number; alongZ: number }> => {
		await render(`anisotropy rot=${rotation.toFixed(2)}`, (s, add, mat, box) => {
			s.add(new SceneNode({
				name: 'BrushedPlate',
				position: [0, 0, 0],
				scale: [10, 0.2, 10],
				attachment: {
					kind: 'mesh',
					geometry: box,
					material: mat(physicalMaterial({ baseColor: [0.9, 0.9, 0.9, 1], metallic: 1, roughness: 0.15, anisotropy: 0.95, anisotropyRotation: rotation })),
					castShadow: false,
					receiveShadow: false,
				},
			}));
			add('Overhead', { kind: 'point-light', color: [1, 1, 1], intensity: 450 }, [0, 14, 0]);
		});
		return { alongX: at(3, 0), alongZ: at(0, -3) };
	};
	const aniso0 = await renderAniso(0);
	const aniso90 = await renderAniso(Math.PI / 2);
	expect('KHR_materials_anisotropy stretches specular lobe and rotates it by 90°', aniso0.alongX > aniso0.alongZ + 60 && aniso90.alongZ > aniso90.alongX + 60, { rot0: aniso0, rot90: aniso90 });

	// KHR_materials_dispersion: a 45°-tilted glass prism back-lit along its red refracted ray splits R from B when dispersion > 0, and stays neutral when dispersion = 0.
	const renderPrism = async (dispersion: number): Promise<[number, number, number]> => {
		await render(`dispersion=${dispersion}`, (s, add, mat, box) => {
			s.add(new SceneNode({
				name: 'Prism',
				position: [0, 0, 0],
				quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 0, 1], Math.PI / 4),
				scale: [4, 0.2, 4],
				attachment: {
					kind: 'mesh',
					geometry: box,
					material: mat(physicalMaterial({ baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.12, ior: 2.2, transmission: 1, specularFactor: 0, dispersion })),
					castShadow: false,
					receiveShadow: false,
				},
			}));
			// Align back-light with the red refracted ray (+0.381, -0.925, 0) for ior_R = 1.84 at 45° incidence.
			// Moderate intensity so the sharp BTDF peak (normalization ~82) stays below ACES saturation.
			add('CollimatedBack', { kind: 'directional-light', color: [1, 1, 1], intensity: 0.035, castShadow: false, target: [0, 0, 0] }, [3.81, -9.25, 0]);
		});
		return rgbAt(0, 0);
	};
	const prismDisp = await renderPrism(12);
	const prismPlain = await renderPrism(0);
	expect('KHR_materials_dispersion separates RGB refraction vs neutral dispersion=0', prismDisp[0] > prismDisp[2] + 100 && Math.abs(prismPlain[0] - prismPlain[2]) <= 6 && prismPlain[0] > 100, { dispersive: prismDisp, neutral: prismPlain });

	// KHR_texture_transform + TEXCOORD_1 (uvs1): 2x2 quadrant atlas sampled via untouched UV0, offset UV0, and rotated+offset UV1.
	await render('texture transform + uv1', (s, _add, mat, _box, upload, tex) => {
		const quad = tex('Quadrants', {
			width: 2,
			height: 2,
			format: 'rgba8unorm-srgb',
			data: new Uint8Array([
				255, 0, 0, 255,     0, 255, 0, 255,     // top-left Red, top-right Green
				0, 0, 255, 255,     255, 255, 255, 255, // bottom-left Blue, bottom-right White
			]),
			magFilter: 'nearest',
			minFilter: 'nearest',
		});
		const base = createBoxGeometry(1);
		const vc = base.positions.length / 3;
		const uvs = new Float32Array(vc * 2);
		const uvs1 = new Float32Array(vc * 2);
		for (let i = 0; i < vc; i++) {
			uvs[i * 2] = 0.1; uvs[i * 2 + 1] = 0.1;   // UV0 sits in top-left (Red)
			uvs1[i * 2] = 0.1; uvs1[i * 2 + 1] = 0.8; // UV1 sits in bottom-left (Blue)
		}
		const dualBox = upload('DualUVBox', { ...base, uvs, uvs1 });
		s.add(new SceneNode({ name: 'UV0Raw', position: [-4, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: dualBox, material: mat(unlitMaterial({ baseColorTexture: quad })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'UV0Offset', position: [0, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: dualBox, material: mat(unlitMaterial({ baseColorTexture: quad, textureTransforms: { baseColor: { offset: [0.6, 0] } } })), castShadow: false, receiveShadow: false } }));
		// Rotate UV1 (0.1, 0.8) by -90° + offset [0, 1] -> (0.8, 0.9) = bottom-right (White).
		s.add(new SceneNode({ name: 'UV1Rotated', position: [4, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: dualBox, material: mat(unlitMaterial({ baseColorTexture: quad, textureTransforms: { baseColor: { texCoord: 1, rotation: -Math.PI / 2, offset: [0, 1] } } })), castShadow: false, receiveShadow: false } }));
	});
	const xfRaw = rgbAt(-4, 0);
	const xfOff = rgbAt(0, 0);
	const xfUv1 = rgbAt(4, 0);
	expect('KHR_texture_transform offset/rotation and TEXCOORD_1 sample expected quadrants', xfRaw[0] > 200 && xfRaw[1] < 25 && xfOff[1] > 200 && xfOff[0] < 25 && xfUv1[0] > 200 && xfUv1[1] > 200 && xfUv1[2] > 200, { uv0Raw: xfRaw, uv0Offset: xfOff, uv1Rotated: xfUv1 });

	// Three.js UV transforms through importThreeMaterial: every mesh UV is (0.2, 0.3) and the quadrant texture is
	// red / green (top), blue / white (bottom). The expected texels come from real Three.js (Texture.updateMatrix):
	// rotation π/2 → (0.3, -0.2) blue; the same about center (0.4, 0) → (0.7, 0.2) green; repeat (2, 0.5) with
	// rotation π/4 → (0.707, 0.035) green; and a texture with matrixAutoUpdate false and its own matrix (Three.js's
	// glTF loader sets one) mapping to (0.8, 0.8) white. Copying rotation and repeat as glTF fields gives green,
	// green, red and blue instead, and ignoring the center gives blue for the second.
	await render('Three.js texture transforms', (s, _add, mat, _box, upload, tex) => {
		const quad = tex('ThreeQuadrants', { width: 2, height: 2, format: 'rgba8unorm-srgb', data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]), magFilter: 'nearest', minFilter: 'nearest', generateMipmaps: false });
		const base = createBoxGeometry(1);
		const uvs = new Float32Array((base.positions.length / 3) * 2);
		for (let i = 0; i < uvs.length; i += 2) (uvs[i] = 0.2), (uvs[i + 1] = 0.3);
		const box = upload('ThreeXfBox', { ...base, uvs });
		const maps: [string, Vec3, ThreeTextureLike][] = [
			['Rot', [-6, 0, 0], { rotation: Math.PI / 2 }],
			['Center', [-2, 0, 0], { rotation: Math.PI / 2, center: { x: 0.4, y: 0 } }],
			['RepeatRot', [2, 0, 0], { rotation: Math.PI / 4, repeat: { x: 2, y: 0.5 } }],
			// Three.js's glTF loader for rotation π/2, offset (0.5, 1): rows (0, 1, 0.5) and (-1, 0, 1), column-major.
			['Matrix', [6, 0, 0], { rotation: Math.PI / 2, matrixAutoUpdate: false, matrix: { elements: [0, -1, 0, 1, 0, 0, 0.5, 1, 1] } }],
		];
		for (const [name, position, map] of maps) {
			const m = mat(importThreeMaterial({ type: 'MeshBasicMaterial', map }, { resolveTexture: () => quad.retain() }));
			s.add(new SceneNode({ name, position, scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: m, castShadow: false, receiveShadow: false } }));
		}
	});
	{
		const hi = (c: Vec3, want: Vec3) => c.every((v, i) => (want[i] ? v > 200 : v < 30));
		const got = { rot: rgbAt(-6, 0), center: rgbAt(-2, 0), repeatRot: rgbAt(2, 0), matrix: rgbAt(6, 0) };
		expect('Three.js texture transforms (rotation, center, repeat after rotation, explicit matrix) land where Three.js puts them', hi(got.rot, [0, 0, 1]) && hi(got.center, [0, 1, 0]) && hi(got.repeatRot, [0, 1, 0]) && hi(got.matrix, [1, 1, 1]), got);
	}

	// TEXCOORD_2 and TEXCOORD_3 (uvs2, uvs3) on the same quadrant atlas. UV0 sits on White, UV1 on Red, UV2 on Green,
	// UV3 on Blue. The middle plate reads UV3 for its base color and UV1 for a 0.2× emissive (blue + dim red): it would
	// come out red + dim blue if the WebGPU vertex-buffer slots of the two sets were swapped. A mesh without
	// uvs3 reads (0, 0), the Red texel.
	await render('TEXCOORD_2 and TEXCOORD_3', (s, _add, mat, _box, upload, tex) => {
		const quad = tex('Quadrants', {
			width: 2,
			height: 2,
			format: 'rgba8unorm-srgb',
			data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]),
			magFilter: 'nearest',
			minFilter: 'nearest',
		});
		const base = createBoxGeometry(1);
		const vc = base.positions.length / 3;
		const fill = (u: number, v: number) => Float32Array.from({ length: vc * 2 }, (_, i) => (i % 2 ? v : u));
		const all = upload('FourUVBox', { ...base, uvs: fill(0.8, 0.8), uvs1: fill(0.1, 0.1), uvs2: fill(0.8, 0.1), uvs3: fill(0.1, 0.8) });
		const noUV3 = upload('NoUV3Box', { ...base, uvs: fill(0.8, 0.8) });
		s.add(new SceneNode({ name: 'UV2', position: [-4, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: all, material: mat(unlitMaterial({ baseColorTexture: quad, textureTransforms: { baseColor: { texCoord: 2 } } })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'UV3PlusUV1', position: [0, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: all, material: mat(unlitMaterial({ baseColorTexture: quad, emissiveTexture: quad, emissiveFactor: [0.2, 0.2, 0.2], textureTransforms: { baseColor: { texCoord: 3 }, emissive: { texCoord: 1 } } })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'MissingUV3', position: [4, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: noUV3, material: mat(unlitMaterial({ baseColorTexture: quad, textureTransforms: { baseColor: { texCoord: 3 } } })), castShadow: false, receiveShadow: false } }));
	});
	const uv2 = rgbAt(-4, 0);
	const uv31 = rgbAt(0, 0);
	const uvMissing = rgbAt(4, 0);
	expect('TEXCOORD_2 samples its own UV set', uv2[1] > 200 && uv2[0] < 30 && uv2[2] < 30, { uv2 });
	expect('TEXCOORD_3 and TEXCOORD_1 together each read their own buffer', uv31[2] > 200 && uv31[0] > 100 && uv31[0] < 190 && uv31[1] < 30, { uv3PlusDimUv1: uv31 });
	expect('a mesh without TEXCOORD_3 reads (0, 0)', uvMissing[0] > 200 && uvMissing[1] < 30 && uvMissing[2] < 30, { missing: uvMissing });

	// Toon gradientTexture: the sun's N·L is 0.6, so the ramp is read at u = 0.8, its last texel (R = 40):
	// dark (≈ 130). toonSteps 4 bands it at 0.5 (≈ 205), and reading u = N·L (0.6) would land on a white texel.
	await render('toon gradientMap', (s, add, mat, box, _upload, tex) => {
		const ramp = tex('ToonRamp', { width: 4, height: 1, format: 'rgba8unorm', data: new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 40, 0, 0, 255]), magFilter: 'nearest', minFilter: 'nearest', wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge', generateMipmaps: false });
		s.add(new SceneNode({ name: 'GradientToon', position: [-3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(toonMaterial({ gradientTexture: ramp })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'StepToon', position: [3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(toonMaterial()), castShadow: false, receiveShadow: false } }));
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: false }, [8, 6, 0]);
	});
	expect('toon gradientTexture sets the band from N·L × 0.5 + 0.5', at(-3, 0) > 90 && at(-3, 0) < 175 && at(3, 0) > 185, { gradient: at(-3, 0), steps: at(3, 0) });

	// A cube texture as given (no prefiltering), on unlit plates that mirror it. Flat plates at (±3, ±3) reflect
	// up and a little outward, into the four quadrants of the +Y face (s follows +X, t follows +Z). Plates at
	// (±6, 0) and (0, ±6), tilted 33° outward, reflect the centers of the ±X and ±Z faces.
	await render('cube texture faces', (s, _add, mat, box, _upload, tex) => {
		const w = 4;
		const faces: Vec3[][] = [[[255, 0, 0]], [[0, 255, 0]], [[255, 255, 0], [0, 255, 255], [255, 0, 255], [255, 255, 255]], [[0, 0, 0]], [[0, 0, 255]], [[255, 128, 0]]];
		const data = new Uint8Array(6 * w * w * 4);
		faces.forEach((q, f) => {
			for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) data.set([...q[q.length === 4 ? (y >= w / 2 ? 2 : 0) + (x >= w / 2 ? 1 : 0) : 0]!, 255], ((f * w + y) * w + x) * 4);
		});
		const cube = tex('Faces', { width: w, height: w, format: 'rgba8unorm-srgb', data, cube: true, magFilter: 'nearest', minFilter: 'nearest' });
		const m = mat(unlitMaterial({ envMapTexture: cube }));
		const plate = (name: string, position: Vec3, axis?: Vec3, angle = 0) =>
			s.add(new SceneNode({ name, position, ...(axis ? { quaternion: quatFromAxisAngle([0, 0, 0, 1], axis, angle) } : {}), scale: [2.4, 0.2, 2.4], attachment: { kind: 'mesh', geometry: box, material: m, castShadow: false, receiveShadow: false } }));
		for (const [x, z] of [[-3, -3], [3, -3], [-3, 3], [3, 3]] as const) plate(`Up${x}${z}`, [x, 0, z]);
		plate('PosX', [6, 0, 0], [0, 0, 1], -0.576);
		plate('NegX', [-6, 0, 0], [0, 0, 1], 0.576);
		plate('PosZ', [0, 0, 6], [1, 0, 0], 0.576);
		plate('NegZ', [0, 0, -6], [1, 0, 0], -0.576);
	});
	{
		const near = (c: Vec3, want: Vec3) => c.every((v, i) => Math.abs(v - want[i]!) < 40);
		const hi = 231;
		const probes: Record<string, [Vec3, Vec3]> = {
			'+Y, -X -Z quadrant (yellow)': [rgbAt(-3, -3), [hi, hi, 0]],
			'+Y, +X -Z quadrant (cyan)': [rgbAt(3, -3), [0, hi, hi]],
			'+Y, -X +Z quadrant (magenta)': [rgbAt(-3, 3), [hi, 0, hi]],
			'+Y, +X +Z quadrant (white)': [rgbAt(3, 3), [hi, hi, hi]],
			'+X face (red)': [rgbAt(6, 0), [hi, 0, 0]],
			'-X face (green)': [rgbAt(-6, 0), [0, hi, 0]],
			'+Z face (blue)': [rgbAt(0, 6), [0, 0, hi]],
			'-Z face (orange)': [rgbAt(0, -6), [hi, 168, 0]],
		};
		expect('a cube texture reflects each face, and the +Y face the right way round', Object.values(probes).every(([c, w]) => near(c, w)), Object.fromEntries(Object.entries(probes).map(([k, [c]]) => [k, c])));
	}

	// prefilterEnvironment: the 8×4 HDR environment of the envMap scenes (upper half: -Z red ×4, +Z blue ×4;
	// lower half black) as a 128-texel PMREM (4 roughness levels, as a real environment gets). A mirror reflects red, turned by π blue. A rough metal's GGX blur takes in
	// both halves. Diffuse light now comes from the irradiance level: with N up, half red and half blue sky
	// gives irradiance ÷ π = [2, 0, 2], so a white Lambert plate at envMapIntensity 0.25 shows ACES(0.5) ≈ 204
	// (the equirectangular map's 1×1 mip, which averages in the black lower half, gives ≈ 163).
	const pmremScene = (cpu: boolean) => (s: SceneGraph, _add: AddFn, mat: MatFn, box: Box, _upload: UploadFn, _tex: TexFn, pmrem: PmremFn) => {
		const w = 8, h = 4;
		const hdr = new Float32Array(w * h * 4);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) hdr.set(y < h / 2 ? (x < w / 2 ? [4, 0, 0, 1] : [0, 0, 4, 1]) : [0, 0, 0, 1], (y * w + x) * 4);
		s.environment = pmrem('PMREM', { width: w, height: h, format: 'rgba16float', data: hdr }, { cpu, size: 128 });
		const tilt = quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -0.35);
		const plate = (name: string, x: number, m: MaterialData, tilted: boolean) =>
			s.add(new SceneNode({ name, position: [x, 0, 0], ...(tilted ? { quaternion: tilt } : {}), scale: [2.4, 0.2, 2.4], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } }));
		plate('Mirror', -6, pbrMaterial({ metallic: 1, roughness: 0.04 }), true);
		plate('MirrorTurned', -3, pbrMaterial({ metallic: 1, roughness: 0.04, envMapRotation: Math.PI }), true);
		plate('RoughMetal', 0, pbrMaterial({ metallic: 1, roughness: 1, envMapIntensity: 0.5 }), true);
		plate('Dielectric', 3, pbrMaterial({ metallic: 0, roughness: 1, envMapIntensity: 0.25 }), false);
		plate('Lambert', 6, lambertMaterial({ envMapIntensity: 0.25 }), false);
		// A mirror at (-3, 0, 4) aimed to reflect toward (-1, 0.45, -0.7): well inside the -X face, on its -Z (red)
		// side. A -X face drawn mirrored on the GPU would show blue here.
		const pos: Vec3 = [-3, 0, 4], eye: Vec3 = [0, 14, 0];
		const v = eye.map((e, i) => e - pos[i]!), vl = Math.hypot(...v);
		const r = [-1, 0.45, -0.7], rl = Math.hypot(...r);
		const half = v.map((c, i) => c / vl + r[i]! / rl), hl = Math.hypot(...half);
		const n = half.map((c) => c / hl) as Vec3;
		const axis: Vec3 = [n[2], 0, -n[0]], al = Math.hypot(...axis);
		s.add(new SceneNode({ name: 'MirrorNegX', position: pos, quaternion: quatFromAxisAngle([0, 0, 0, 1], [axis[0] / al, 0, axis[2] / al], Math.acos(n[1])), scale: [1.6, 0.2, 1.6], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ metallic: 1, roughness: 0.04 })), castShadow: false, receiveShadow: false } }));
	};
	const pmremProbes = () => ({ mirror: rgbAt(-6, 0), turned: rgbAt(-3, 0), rough: rgbAt(0, 0), dielectric: rgbAt(3, 0), lambert: rgbAt(6, 0), negX: rgbAt(-3, 4) });
	await render('PMREM on the GPU', pmremScene(false));
	const pg = pmremProbes();
	await render('PMREM on the CPU', pmremScene(true));
	const pc = pmremProbes();
	for (const [where, pr] of [['GPU', pg], ['CPU', pc]] as const) {
		expect(`PMREM (${where}): a mirror reflects red, and blue turned by π`, pr.mirror[0] > 200 && pr.mirror[2] < 30 && pr.turned[2] > 200 && pr.turned[0] < 30, pr);
		expect(`PMREM (${where}): a mirror into the -X face sees its -Z (red) side`, pr.negX[0] > 200 && pr.negX[2] < 60, pr);
		expect(`PMREM (${where}): Lambert diffuse light is the sky's irradiance`, pr.lambert[0] > 190 && pr.lambert[0] < 218 && Math.abs(pr.lambert[0] - pr.lambert[2]) < 12 && pr.lambert[1] < 10, pr);
		expect(`PMREM (${where}): a rough metal's blur takes in both halves of the sky`, pr.rough[0] > 60 && pr.rough[2] > 30 && pr.rough[1] < 20, pr);
		expect(`PMREM (${where}): a rough dielectric gets the irradiance too`, pr.dielectric[0] > 175 && Math.abs(pr.dielectric[0] - pr.dielectric[2]) < 15, pr);
	}
	const gap = Math.max(...(Object.keys(pg) as (keyof typeof pg)[]).flatMap((k) => pg[k].map((v, i) => Math.abs(v - pc[k][i]!))));
	expect('PMREM: the GPU and CPU blurs agree', gap <= 10, { maxChannelGap: gap, gpu: pg, cpu: pc });
	if (kind === 'webgl2') {
		// A lost context empties the GPU-made cube: the renderer filters it again by itself before the next frame.
		await render('PMREM on the GPU after a lost context', pmremScene(false), undefined, { more: async (frame, _sync, backend) => {
			const gl = (backend as unknown as { _gl: WebGL2RenderingContext })._gl;
			const ext = gl.getExtension('WEBGL_lose_context')!;
			const recovered = backend.recoveryCount + 1;
			ext.loseContext();
			await new Promise((r) => setTimeout(r, 50));
			ext.restoreContext();
			for (let i = 0; i < 200 && backend.recoveryCount < recovered; i++) await new Promise((r) => setTimeout(r, 10));
			frame();
		} });
		const pl = pmremProbes();
		const lostGap = Math.max(...(Object.keys(pg) as (keyof typeof pg)[]).flatMap((k) => pg[k].map((v, i) => Math.abs(v - pl[k][i]!))));
		expect('PMREM: a GPU-made cube is filtered again after a lost WebGL context', lostGap <= 2, { maxChannelGap: lostGap, before: pg, after: pl });
	}

	// Every face of the GPU-made cube: a mirror sphere seen from above reflects nearly every direction (its rim
	// the lower hemisphere), under a sky whose color is its own direction (0.1 + 0.8 × (dir + 1) / 2). A face the
	// prefilter shader draws turned or mirrored changes the GPU's image but not the CPU's.
	const dirSphere = (cpu: boolean) => (s: SceneGraph, _add: AddFn, mat: MatFn, _box: Box, upload: UploadFn, _tex: TexFn, pmrem: PmremFn) => {
		const w = 64, h = 32;
		const sky = new Float32Array(w * h * 4);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const th = ((y + 0.5) / h) * Math.PI, ph = ((x + 0.5) / w - 0.5) * 2 * Math.PI;
				const d = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
				sky.set([...d.map((c) => 0.1 + 0.4 * (c + 1)), 1], (y * w + x) * 4);
			}
		}
		s.environment = pmrem('DirSky', { width: w, height: h, format: 'rgba16float', data: sky }, { cpu, size: 64 });
		s.add(new SceneNode({ name: 'MirrorBall', attachment: { kind: 'mesh', geometry: upload('MirrorBall', createSphereGeometry(5, 96, 64)), material: mat(pbrMaterial({ metallic: 1, roughness: 0 })), castShadow: false, receiveShadow: false } }));
	};
	const ballSamples = () => {
		const out: [number, number, number][] = [];
		for (let r = 0.6; r < 5.25; r += 0.4) for (let k = 0; k < 24; k++) out.push(rgbAt(r * Math.cos((k / 24) * 2 * Math.PI), r * Math.sin((k / 24) * 2 * Math.PI)));
		return out;
	};
	// From above the ball shows the upper sky and the horizon; from below, the lower sky (the -Y face).
	await render('PMREM mirror ball on the GPU', dirSphere(false));
	const bg = ballSamples();
	{
		// Orthographic: 8 wide; a box at the floor and one 10 higher, near the camera, show at the same size, and a
		// glossy floor lit from straight above shines the same everywhere (one view direction, not a point of view).
		const o = (x: number, y: number) => p(0.5 + x / 8, 0.5 + y / 8);
		await render('orthographic camera', (s, add, mat, box) => {
			floor(s, mat, box, phongMaterial({ baseColor: [0.1, 0.1, 0.1, 1], specularColor: [0.35, 0.35, 0.35], shininess: 60 }));
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: false, direction: [0, -1, 0] } as NodeAttachment, [0, 10, 0]);
			s.add(new SceneNode({ name: 'Low', position: [-2, 0.5, 0], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [0, 0, 1, 1] })), castShadow: false, receiveShadow: false } }));
			s.add(new SceneNode({ name: 'High', position: [2, 10, 0], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [0, 0, 1, 1] })), castShadow: false, receiveShadow: false } }));
		}, undefined, { ortho: { halfHeight: 4 } });
		const blue = (x: number, y: number) => { const [r, g, b] = p.rgb(0.5 + x / 8, 0.5 + y / 8); return b > 200 && r < 40 && g < 40; };
		const edges = [blue(-2.4, 0), blue(-1.6, 0), blue(-2.6, 0), blue(1.6, 0), blue(2.4, 0), blue(2.6, 0), blue(1.4, 0)];
		const shine = [o(-3.5, -3.5), o(3.5, 3.5), o(0, -3), o(-3.5, 3.5)];
		expect('orthographic camera: no shrinking with distance', edges.join() === 'true,true,false,true,true,false,false', { edges });
		expect('orthographic camera: one view direction for highlights', Math.max(...shine) - Math.min(...shine) <= 3 && Math.min(...shine) > 60, { shine });
	}

	await render('PMREM mirror ball on the GPU, from below', dirSphere(false), undefined, { fromBelow: true });
	bg.push(...ballSamples());
	await render('PMREM mirror ball on the CPU', dirSphere(true));
	const bc = ballSamples();
	await render('PMREM mirror ball on the CPU, from below', dirSphere(true), undefined, { fromBelow: true });
	bc.push(...ballSamples());
	const diffs = bg.map((c, i) => Math.max(...c.map((v, j) => Math.abs(v - bc[i]![j]!))));
	const ballGap = Math.max(...diffs), over = diffs.filter((d) => d > 12).length;
	const spread = [0, 1, 2].map((j) => Math.max(...bc.map((c) => c[j]!)) - Math.min(...bc.map((c) => c[j]!)));
	expect('PMREM: all six GPU-made faces match the CPU (mirror ball under a direction-coded sky, from above and below)', over <= 2 && spread.every((v) => v > 80), { maxChannelGap: ballGap, samplesOver12: over, samples: diffs.length, colorSpread: spread });

	// Matcap: a sphere under the downward camera (right = +X, up = -Z) with a quadrant matcap (top-left Red,
	// top-right Green, bottom-left Blue, bottom-right White). Each quarter of the sphere must show the matching
	// quadrant: that checks the camera basis, its signs, and that the image's top row is the sphere's top.
	// No lights: matcap ignores them.
	await render('matcap', (s, _add, mat, _box, upload, tex) => {
		const quad = tex('MatcapQuadrants', {
			width: 2,
			height: 2,
			format: 'rgba8unorm-srgb',
			data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]),
			magFilter: 'nearest',
			minFilter: 'nearest',
			generateMipmaps: false,
		});
		s.add(new SceneNode({ name: 'MatcapSphere', attachment: { kind: 'mesh', geometry: upload('Sphere', createSphereGeometry(4, 48, 32)), material: mat(matcapMaterial({ matcapTexture: quad })), castShadow: false, receiveShadow: true } }));
	});
	const mcTL = rgbAt(-2, -2), mcTR = rgbAt(2, -2), mcBL = rgbAt(-2, 2), mcBR = rgbAt(2, 2);
	expect(
		'matcap maps each quarter of the sphere to its quadrant of the image',
		mcTL[0] > 200 && mcTL[1] < 30 && mcTR[1] > 200 && mcTR[0] < 30 && mcBL[2] > 200 && mcBL[0] < 30 && Math.min(...mcBR) > 200,
		{ topLeft: mcTL, topRight: mcTR, bottomLeft: mcBL, bottomRight: mcBR },
	);

	// envMap + scene.environment (rgba16float HDR equirectangular IBL, roughness mip filtering, and envMapRotation):
	// Upper hemisphere (v < 0.5): -Z half (u < 0.5) = HDR Red [4,0,0], +Z half (u >= 0.5) = HDR Blue [0,0,4]; lower hemisphere = black.
	// Mip 3 (1x1) averages to [1, 0, 1] (magenta). Tilting tiles -0.35 rad around +X aims reflect(-V, N) into (+Y, -Z).
	await render('envMap + scene.environment HDR IBL', (s, _add, mat, box, _upload, tex) => {
		const w = 8, h = 4;
		const hdr = new Float32Array(w * h * 4);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const o = (y * w + x) * 4;
				if (y < h / 2) {
					hdr[o] = x < w / 2 ? 4 : 0;
					hdr[o + 1] = 0;
					hdr[o + 2] = x < w / 2 ? 0 : 4;
				}
				hdr[o + 3] = 1;
			}
		}
		s.environment = tex('HDREnv', { width: w, height: h, format: 'rgba16float', data: hdr, generateMipmaps: true, wrapS: 'repeat', wrapT: 'clamp-to-edge' });
		const tilt = quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -0.35);
		s.add(new SceneNode({ name: 'MirrorRed', position: [-4, 0, 0], quaternion: tilt, scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 0.04 })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'RotatedBlue', position: [0, 0, 0], quaternion: tilt, scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 0.04, envMapRotation: Math.PI })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'RoughMagenta', position: [4, 0, 0], quaternion: tilt, scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 1.0 })), castShadow: false, receiveShadow: false } }));
	});
	const envMirror = rgbAt(-4, 0);
	const envRot = rgbAt(0, 0);
	const envRough = rgbAt(4, 0);
	expect('scene.environment HDR IBL reflects mirror, rotates by π, and blurs across mips at roughness=1', envMirror[0] > 200 && envMirror[2] < 30 && envRot[2] > 200 && envRot[0] < 30 && envRough[0] > 110 && envRough[2] > 110 && Math.abs(envRough[0] - envRough[2]) < 25 && envRough[1] < 25, { mirror: envMirror, rotated: envRot, rough: envRough });

	// Same environment: diffuse IBL on a rough dielectric, the split-sum envBRDF on a dimmed rough metal, and an unlit reflection.
	// Rough metal at intensity 0.25: envBRDF(F0 = 1, rough 1) ≈ 0.53, so hdr ≈ 0.13 (≈ 117/255); with F0 alone it would be 0.25 (≈ 163).
	// Rough white dielectric: ≈ 0.96 diffuse irradiance + 0.1 specular (≈ 233); without diffuse IBL ≈ 97. Unlit mirror reflects the red half.
	await render('envMap diffuse IBL, envBRDF, unlit', (s, _add, mat, box, _upload, tex) => {
		const w = 8, h = 4;
		const hdr = new Float32Array(w * h * 4);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const o = (y * w + x) * 4;
				if (y < h / 2) {
					hdr[o] = x < w / 2 ? 4 : 0;
					hdr[o + 2] = x < w / 2 ? 0 : 4;
				}
				hdr[o + 3] = 1;
			}
		}
		const env = tex('HDREnv', { width: w, height: h, format: 'rgba16float', data: hdr, generateMipmaps: true, wrapS: 'repeat', wrapT: 'clamp-to-edge' });
		s.environment = env;
		const tilt = quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -0.35);
		const plate = (name: string, x: number, m: Parameters<MatFn>[0]) => s.add(new SceneNode({ name, position: [x, 0, 0], quaternion: tilt, scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } }));
		plate('RoughMetalDim', -4, pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 1, envMapIntensity: 0.25 }));
		plate('RoughDielectric', 0, pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 0, roughness: 1 }));
		plate('UnlitMirror', 4, unlitMaterial({ baseColor: [1, 1, 1, 1], envMapTexture: env }));
	});
	const envDim = rgbAt(-4, 0);
	const envDiel = rgbAt(0, 0);
	const envUnlit = rgbAt(4, 0);
	expect('envBRDF darkens a rough metal\'s reflection to about half', envDim[0] > 95 && envDim[0] < 140 && Math.abs(envDim[0] - envDim[2]) < 20 && envDim[1] < 20, { roughMetalDim: envDim });
	expect('a rough dielectric gets diffuse light from the environment', envDiel[0] > 185 && envDiel[2] > 185 && envDiel[1] < 40, { roughDielectric: envDiel });
	expect('an unlit material with envMapTexture reflects the environment', envUnlit[0] > 200 && envUnlit[1] < 40 && envUnlit[2] < 40, { unlitMirror: envUnlit });

	// lightMapTexture + lightMapIntensity on TEXCOORD_1 with zero direct/ambient lights:
	await render('lightMap on uv1', (s, _add, mat, _box, upload, tex) => {
		const lm = tex('BakedLM', {
			width: 2,
			height: 2,
			format: 'rgba8unorm-srgb',
			data: new Uint8Array([
				0, 0, 0, 255,   0, 0, 0, 255,
				0, 0, 0, 255,   0, 200, 0, 255, // bottom-right = baked green light
			]),
			magFilter: 'nearest',
			minFilter: 'nearest',
		});
		const base = createBoxGeometry(1);
		const vc = base.positions.length / 3;
		const uvs0 = new Float32Array(vc * 2); // all (0, 0) -> black if UV0 were sampled by mistake
		const uvs1 = new Float32Array(base.uvs!.length);
		for (let i = 0; i < vc; i++) {
			uvs1[i * 2] = base.uvs![i * 2]!;
			uvs1[i * 2 + 1] = 0.8; // bottom row: left half (u1 < 0.5) black, right half (u1 > 0.5) green
		}
		const lmBox = upload('LMBox', { ...base, uvs: uvs0, uvs1 });
		s.add(new SceneNode({
			name: 'BakedFloor',
			position: [0, 0, 0],
			scale: [8, 0.2, 8],
			attachment: { kind: 'mesh', geometry: lmBox, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], lightMapTexture: lm, lightMapIntensity: 2.0, textureTransforms: { lightMap: { texCoord: 1 } } })), castShadow: false, receiveShadow: false },
		}));
	});
	const lmDark = rgbAt(-2, 0);
	const lmLit = rgbAt(2, 0);
	expect('lightMapTexture + lightMapIntensity lights surface on UV1 with zero direct lights', lmDark[1] < 5 && lmLit[1] > 170 && lmLit[0] < 20 && lmLit[2] < 20, { darkHalf: lmDark, bakedGreenHalf: lmLit });

	// bumpTexture + bumpScale: linear height ramps along X under grazing +X directional light.
	// Left tile slopes down toward +X (H: 255 -> 0, outward normal tilts toward +X light = bright); right tile slopes up (H: 0 -> 255, tilts away = dark).
	// Shadows follow the silhouette, not the mesh. Plates 2 wide at height 6 are opaque only in their middle
	// 2×2 of 4×4 texels (alphaMode 'mask'), one through alphaTexture (x = -4), one through baseColorTexture alpha
	// (x = 0), and one through an alphaTexture on TEXCOORD_1 (at (4, 6, -3)). A sphere of radius 1 at (4, 4, 4) is displaced by 1 along its normals. The sun at (0, 10, 5) moves
	// shadows by -height / 2 in z, away from where the camera sees the casters. Each shadow must have its
	// silhouette's size: the plates' 1-wide middle, not 2; the sphere's radius 2, not 1.
	for (const shadowType of [undefined, 'vsm'] as const) {
		await render(`alpha-tested and displaced shadows${shadowType ? ` (${shadowType})` : ''}`, (s, add, mat, box, upload, tex) => {
			floor(s, mat, box, undefined, shadowType === 'vsm');
			const pattern = (alphaIn: 'a' | 'g') => {
				const d = new Uint8Array(4 * 4 * 4);
				for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
					const v = x > 0 && x < 3 && y > 0 && y < 3 ? 255 : 0;
					d.set(alphaIn === 'a' ? [200, 200, 200, v] : [v, v, v, 255], (y * 4 + x) * 4);
				}
				return tex(`Cutout-${alphaIn}`, { width: 4, height: 4, format: 'rgba8unorm', data: d, magFilter: 'nearest', minFilter: 'nearest', generateMipmaps: false });
			};
			const plate = (name: string, x: number, m: MaterialData) =>
				s.add(new SceneNode({ name, position: [x, 6, 3.5], scale: [2, 0.05, 2], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: true, receiveShadow: false } }));
			plate('AlphaMapPlate', -4, lambertMaterial({ alphaMode: 'mask', alphaCutoff: 0.5, alphaTexture: pattern('g') }));
			plate('BaseAlphaPlate', 0, lambertMaterial({ alphaMode: 'mask', alphaCutoff: 0.5, baseColorTexture: pattern('a') }));
			// The same cutout read through TEXCOORD_1, so the shadow pass must bind the mesh's second UV set.
			const base = createBoxGeometry(1);
			s.add(new SceneNode({ name: 'Uv1Plate', position: [4, 6, -3], scale: [2, 0.05, 2], attachment: { kind: 'mesh', geometry: upload('Uv1Box', { ...base, uvs1: base.uvs!.slice() }), material: mat(lambertMaterial({ alphaMode: 'mask', alphaCutoff: 0.5, alphaTexture: pattern('g'), textureTransforms: { alpha: { texCoord: 1 } } })), castShadow: true, receiveShadow: false } }));
			const lift = tex('LiftByOne', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([255, 255, 255, 255]), generateMipmaps: false });
			s.add(new SceneNode({ name: 'DisplacedBall', position: [4, 4, 4], attachment: { kind: 'mesh', geometry: upload('ShadowBall', createSphereGeometry(1, 48, 32)), material: mat(lambertMaterial({ displacementTexture: lift, displacementScale: 1 })), castShadow: true, receiveShadow: false } }));
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { intensity: 1 } }, [0, 10, 5]);
		}, shadowType);
		const tag = shadowType ? ` (${shadowType})` : '';
		const open = at(-7, -5);
		// Plate shadows: middle at (x, 0.5), its 1-wide opaque part from x - 0.5 to x + 0.5.
		const plates = { alphaMapMiddle: at(-4, 0.5), alphaMapBorder: at(-4.8, 0.5), baseAlphaMiddle: at(0, 0.5), baseAlphaBorder: at(0.8, 0.5), uv1Middle: at(4, -6), uv1Border: at(4.8, -6) };
		// Ball shadow: centered at (4, 2), radius 2 (1 without displacement); x ± 1.5 lies between the two.
		const ball = { middle: at(4, 2), at1_5: at(2.5, 2), at2_6: at(1.4, 2) };
		expect(`alpha-tested casters shadow only their opaque texels${tag}`, open > 80 && plates.alphaMapMiddle < open * 0.4 && plates.baseAlphaMiddle < open * 0.4 && plates.alphaMapBorder > open * 0.8 && plates.baseAlphaBorder > open * 0.8 && plates.uv1Middle < open * 0.4 && plates.uv1Border > open * 0.8, { open, ...plates });
		expect(`a displaced caster shadows its displaced shape${tag}`, ball.middle < open * 0.4 && ball.at1_5 < open * 0.4 && ball.at2_6 > open * 0.8, { open, ...ball });
	}

	// A lone plane facing the light: the shadow pass draws back faces, so a single-sided plane (x = 4) casts no
	// shadow (as in Three.js), while a double-sided one (x = -4) casts its full square. Same sun and geometry as above.
	const quad: GeometryData = {
		positions: new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]),
		normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
		uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
		indices: new Uint16Array([0, 3, 2, 0, 2, 1]),
		bounds: { min: [-1, 0, -1], max: [1, 0, 1] },
	};
	for (const shadowType of [undefined, 'vsm'] as const) {
		await render(`double-sided plane shadows${shadowType ? ` (${shadowType})` : ''}`, (s, add, mat, box, upload) => {
			floor(s, mat, box, undefined, shadowType === 'vsm');
			const plane = upload('Quad', quad);
			s.add(new SceneNode({ name: 'TwoSided', position: [-4, 6, 3.5], attachment: { kind: 'mesh', geometry: plane, material: mat(lambertMaterial({ doubleSided: true })), castShadow: true, receiveShadow: false } }));
			s.add(new SceneNode({ name: 'OneSided', position: [4, 6, 3.5], attachment: { kind: 'mesh', geometry: plane, material: mat(lambertMaterial()), castShadow: true, receiveShadow: false } }));
			// Mirrored (scale -1 in x): its winding is reversed, but it still faces the light, so it casts no shadow either.
			s.add(new SceneNode({ name: 'Mirrored', position: [0, 6, 3.5], scale: [-1, 1, 1], attachment: { kind: 'mesh', geometry: plane, material: mat(lambertMaterial()), castShadow: true, receiveShadow: false } }));
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { intensity: 1 } }, [0, 10, 5]);
		}, shadowType);
		const tag = shadowType ? ` (${shadowType})` : '';
		const open = at(-7, -5), twoSided = at(-4, 0.5), oneSided = at(4, 0.5), mirrored = at(0, 0.5);
		expect(`a double-sided plane facing the light casts a shadow; a single-sided one doesn't, mirrored or not${tag}`, open > 80 && twoSided < open * 0.4 && oneSided > open * 0.8 && mirrored > open * 0.8, { open, twoSided, oneSided, mirrored });
	}

	// Back faces of double-sided meshes, seen from below and lit from below-left (-x): they flip their normal.
	// Plain (x = -5): -Y faces the light (lit; unflipped, +Y is dark). Normal map (x = 0) tilted toward the tangent (+x
	// on the front): flipped whole, it tilts toward -x and the light (bright); flipping only the base normal tilts it
	// away (dark). Bump ramp (x = 5) falling toward +x tilts the front's normal to +x, the back's to -x: brighter than plain.
	await render('double-sided back faces', (s, add, mat, _box, upload, tex) => {
		const plane = upload('Quad', quad);
		const tilt = tex('Tilt', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([230, 128, 204, 255]), generateMipmaps: false });
		const w = 64, ramp = new Uint8Array(w * 2 * 4);
		for (let y = 0; y < 2; y++) for (let x = 0; x < w; x++) ramp.set([Math.round(255 * (1 - x / (w - 1))), 0, 0, 255], (y * w + x) * 4);
		const bump = tex('Ramp', { width: w, height: 2, format: 'rgba8unorm', data: ramp, wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge' });
		const plate = (name: string, x: number, m: MaterialData) => s.add(new SceneNode({ name, position: [x, 0, 0], scale: [2, 1, 2], attachment: { kind: 'mesh', geometry: plane, material: mat(m), castShadow: false, receiveShadow: false } }));
		plate('Plain', -5, lambertMaterial({ doubleSided: true }));
		plate('NormalMapped', 0, lambertMaterial({ doubleSided: true, normalTexture: tilt }));
		plate('Bumped', 5, lambertMaterial({ doubleSided: true, bumpTexture: bump, bumpScale: 1.5 }));
		add('LowSun', { kind: 'directional-light', color: [1, 1, 1], intensity: 1.5, castShadow: false }, [-9, -3, 0]);
	}, undefined, { fromBelow: true });
	const back = { plain: at(-5, 0), normalMapped: at(0, 0), bumped: at(5, 0) };
	expect('back faces of double-sided meshes flip their normal, normal map and bump', back.plain > 60 && back.normalMapped > back.plain + 40 && back.bumped > back.plain + 15, back);

	// Mirrored meshes (scale -1 in x), from above, lit from above. A single-sided box shows its top, not the inside
	// of its bottom (dark); a double-sided plate's visible face is its front (lit), not a back face with a flipped normal.
	await render('mirrored meshes', (s, add, mat, box, upload) => {
		const plane = upload('Quad', quad);
		s.add(new SceneNode({ name: 'MirroredBox', position: [-4, 0, 0], scale: [-4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial()), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'MirroredTwoSided', position: [4, 0, 0], scale: [-2, 1, 2], attachment: { kind: 'mesh', geometry: plane, material: mat(lambertMaterial({ doubleSided: true })), castShadow: false, receiveShadow: false } }));
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: false }, [0, 10, 0]);
	});
	const mirroredMeshes = { box: at(-4, 0), twoSided: at(4, 0) };
	expect('mirrored meshes keep their front faces', mirroredMeshes.box > 150 && mirroredMeshes.twoSided > 150, mirroredMeshes);

	// Image-backed Three.js textures: an <img> (not decoded yet, so whenThreeImagesReady must wait for it), an
	// ImageBitmap and a canvas. The importer draws them on a 2D canvas and reads the pixels back. The image's top row is
	// red / green, its bottom row blue / white. With flipY (Three.js's default for images) the top row sits at v = 1,
	// which this quad puts at the screen bottom (z > 0), as in Three.js; a DataTexture of the same pixels must match.
	const imgPixels = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255];
	const srcCanvas = document.createElement('canvas');
	srcCanvas.width = srcCanvas.height = 2;
	const srcCtx = srcCanvas.getContext('2d')!;
	const srcData = srcCtx.createImageData(2, 2);
	srcData.data.set(imgPixels);
	srcCtx.putImageData(srcData, 0, 0);
	const imgEl = new Image();
	imgEl.src = URL.createObjectURL(await new Promise<Blob>((done) => srcCanvas.toBlob((b) => done(b!))));
	const bitmap = await createImageBitmap(srcCanvas);
	const threeTex = (image: NonNullable<ThreeTextureLike['image']>): ThreeTextureLike => ({ image, flipY: true, magFilter: 1003, minFilter: 1003, generateMipmaps: false });
	const holder = (o: Partial<ThreeObject3DLike>): ThreeObject3DLike => ({ position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, children: [], ...o });
	const imgTex = threeTex(imgEl);
	const imgWasLoaded = imgEl.complete && imgEl.naturalWidth > 0;
	await whenThreeImagesReady(holder({ children: [holder({ material: { type: 'MeshBasicMaterial', map: imgTex } })] }));
	const sources: [string, number, ThreeTextureLike][] = [['Img', -6, imgTex], ['Bitmap', -2, threeTex(bitmap)], ['Canvas', 2, threeTex(srcCanvas)], ['DataTexture', 6, threeTex({ width: 2, height: 2, data: new Uint8Array(imgPixels) })]];
	await render('image-backed Three.js textures', (s, _add, mat, _box, upload, tex) => {
		const plane = upload('Quad', quad);
		for (const [name, x, t] of sources) {
			const m = mat(importThreeMaterial({ type: 'MeshBasicMaterial', map: t }, { resolveTexture: (tt, srgb) => tex(name, importThreeTexture(tt, srgb)!) }));
			s.add(new SceneNode({ name, position: [x, 0, 0], scale: [1.5, 1, 1.5], attachment: { kind: 'mesh', geometry: plane, material: m, castShadow: false, receiveShadow: false } }));
		}
	});
	const quadrantsAt = (x: number, z: number) => ({ topRowLeft: rgbAt(x - 0.75, z + 0.75), topRowRight: rgbAt(x + 0.75, z + 0.75), bottomRowLeft: rgbAt(x - 0.75, z - 0.75), bottomRowRight: rgbAt(x + 0.75, z - 0.75) });
	const isImage = (q: ReturnType<typeof quadrantsAt>) => {
		const hi = (c: Vec3, want: Vec3) => c.every((v, i) => (want[i] ? v > 200 : v < 30));
		return hi(q.topRowLeft, [1, 0, 0]) && hi(q.topRowRight, [0, 1, 0]) && hi(q.bottomRowLeft, [0, 0, 1]) && hi(q.bottomRowRight, [1, 1, 1]);
	};
	const imageBacked = Object.fromEntries(sources.map(([name, x]) => [name, quadrantsAt(x, 0)]));
	expect('image-backed Three.js textures (<img>, ImageBitmap, canvas) import like a DataTexture, flipped as Three.js flips them', !imgWasLoaded && Object.values(imageBacked).every(isImage), { imgWasLoaded, ...imageBacked });
	// The same <img> as a screen background through importThreeScene: upright, as Three.js shows it.
	await render('image-backed Three.js background', (s, _add, _mat, _box, _upload, tex) => {
		importThreeScene(holder({ background: imgTex }), s, { resolveTexture: (t, srgb) => tex('Bg', importThreeTexture(t, srgb)!) });
	});
	const bgImage = { topLeft: rgbAt(-4, -4), topRight: rgbAt(4, -4), bottomLeft: rgbAt(-4, 4), bottomRight: rgbAt(4, 4) };
	expect('an image-backed Three.js background shows upright', bgImage.topLeft[0] > 200 && bgImage.topLeft[1] < 30 && bgImage.topRight[1] > 200 && bgImage.topRight[0] < 30 && bgImage.bottomLeft[2] > 200 && bgImage.bottomLeft[0] < 30 && bgImage.bottomRight.every((c) => c > 200), bgImage);

	// Object-space normal maps: the map holds +Z in the mesh's own space (128, 128, 255). The light comes from
	// +X, low. Turned 90° about Y (by its node at x = -4, by its instance matrix at x = 0) that normal faces +X:
	// bright. Unturned (x = 4) it faces +Z: dark. Read as a tangent-space map (x = 7) it is the plain +Y normal: dim.
	await render('object-space normal maps', (s, add, mat, box, _upload, tex) => {
		const zMap = tex('ObjectZ', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([128, 128, 255, 255]), generateMipmaps: false });
		const turn = quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], Math.PI / 2);
		const os = mat(lambertMaterial({ normalTexture: zMap, normalMapType: 'object' }));
		const plate = (name: string, x: number, m: ResourceHandle<MaterialData>, turned: boolean) =>
			s.add(new SceneNode({ name, position: [x, 0, 0], ...(turned ? { quaternion: turn } : {}), scale: [2.5, 0.2, 2.5], attachment: { kind: 'mesh', geometry: box, material: m, castShadow: false, receiveShadow: false } }));
		plate('NodeTurned', -4.5, os, true);
		const inst = composeTRS(createMat4(), [0, 0, 0], turn, [2.5, 0.2, 2.5]);
		s.add(new SceneNode({ name: 'InstanceTurned', position: [-1.5, 0, 0], attachment: { kind: 'mesh', geometry: box, material: os, castShadow: false, receiveShadow: false, instances: new Float32Array(inst) } }));
		plate('Unturned', 1.5, os, false);
		plate('TangentRead', 4.5, mat(lambertMaterial({ normalTexture: zMap })), true);
		add('LowSun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: false }, [10, 1, 0]);
	});
	const osn = { nodeTurned: at(-4.5, 0), instanceTurned: at(-1.5, 0), unturned: at(1.5, 0), tangentRead: at(4.5, 0) };
	expect('object-space normal maps turn with the mesh and its instances', osn.nodeTurned > 150 && osn.instanceTurned > 150 && Math.abs(osn.nodeTurned - osn.instanceTurned) < 12 && osn.unturned < 20 && osn.tangentRead > 25 && osn.tangentRead < osn.nodeTurned * 0.6, osn);

	// Two balls flattened the same way, one by its node and one by its instance matrix, turned a little: lit alike on both slopes.
	await render('stretched instances', (s, add, mat, _box, upload) => {
		const geometry = upload('Ball', createSphereGeometry(1, 48, 32)), material = mat(lambertMaterial()), turn = quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], 0.3), flat: [number, number, number] = [2.5, 0.4, 1.5];
		s.add(new SceneNode({ name: 'ByNode', position: [-3, 0, 0], quaternion: turn, scale: flat, attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'ByInstance', position: [3, 0, 0], attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false, instances: new Float32Array(composeTRS(createMat4(), [0, 0, 0], turn, flat)) } }));
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: false }, [10, 10, 0]);
	});
	const slopes = [-1.6, 0, 1.6].map((x) => [at(x - 3, 0), at(x + 3, 0)] as const);
	expect('normals of an instance scaled unevenly match those of a mesh scaled so', slopes.every(([n, i]) => n > 60 && Math.abs(n - i) < 6), slopes);

	// envMapCombine (Three.js combine) on Unlit, Lambert and Phong, with no lights. The sky's upper half is red toward
	// -Z and blue toward +Z, its lower half green; tilted plates reflect the red part and refract into the green.
	const comboSky = (): TextureData => {
		const w = 8, h = 4, d = new Float32Array(w * h * 4);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(y >= h / 2 ? [0, 4, 0, 1] : x < w / 2 ? [4, 0, 0, 1] : [0, 0, 4, 1], (y * w + x) * 4);
		return { width: w, height: h, format: 'rgba16float', data: d, generateMipmaps: true, wrapS: 'repeat', wrapT: 'clamp-to-edge' };
	};
	const tiltX = quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -0.35);
	await render('envMapCombine', (s, _add, mat, box, _upload, tex) => {
		const env = tex('ComboSky', comboSky());
		const plate = (name: string, x: number, m: MaterialData) => s.add(new SceneNode({ name, position: [x, 0, 0], quaternion: tiltX, scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } }));
		// mix(white, white × red 4, 0.5) = (2.5, 0.5, 0.5): pink. Lighting with the map (the default) would give pure red.
		plate('UnlitMultiply', -6, unlitMaterial({ envMapTexture: env, envMapCombine: 'multiply', envMapReflectivity: 0.5 }));
		// mix(green, red 4, 0.5) = (2, 0.5, 0): orange. The default would multiply the green away.
		plate('UnlitMix', -2, unlitMaterial({ baseColor: [0, 1, 0, 1], envMapTexture: env, envMapCombine: 'mix', envMapReflectivity: 0.5 }));
		// Unlit black + red: red. Lambert lighting with the map would add its blurred, mostly green diffuse light.
		plate('LambertAdd', 2, lambertMaterial({ envMapTexture: env, envMapCombine: 'add' }));
		// Refracted, the view ray goes on down into the green; reflected, it would go up into the red.
		plate('PhongRefract', 6, phongMaterial({ envMapTexture: env, envMapCombine: 'add', envMapMode: 'refraction', envMapRefractionRatio: 0.9 }));
	});
	const combo = { unlitMultiply: rgbAt(-6, 0), unlitMix: rgbAt(-2, 0), lambertAdd: rgbAt(2, 0), phongRefract: rgbAt(6, 0) };
	expect('envMapCombine multiply and mix blend the environment by envMapReflectivity', combo.unlitMultiply[0] > 220 && combo.unlitMultiply[1] > 100 && Math.abs(combo.unlitMultiply[1] - combo.unlitMultiply[2]) < 15 && combo.unlitMix[0] > 220 && combo.unlitMix[1] > 100 && combo.unlitMix[2] < 20, combo);
	expect('envMapCombine add replaces Lambert\'s environment lighting; refraction looks through the surface', combo.lambertAdd[0] > 220 && combo.lambertAdd[1] < 25 && combo.lambertAdd[2] < 25 && combo.phongRefract[1] > 220 && combo.phongRefract[0] < 25 && combo.phongRefract[2] < 25, combo);
	// The specular map's red channel weights the blend (Three.js specularStrength): 0 keeps the base green.
	await render('envMapCombine specular weight', (s, _add, mat, box, _upload, tex) => {
		const env = tex('ComboSky', comboSky());
		const level = (v: number) => tex(`Spec${v}`, { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([v, v, v, 255]), generateMipmaps: false });
		const plate = (name: string, x: number, m: MaterialData) => s.add(new SceneNode({ name, position: [x, 0, 0], quaternion: tiltX, scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } }));
		plate('NoWeight', -4, unlitMaterial({ baseColor: [0, 1, 0, 1], envMapTexture: env, envMapCombine: 'mix', specularTexture: level(0) }));
		plate('FullWeight', 4, lambertMaterial({ baseColor: [0, 1, 0, 1], envMapTexture: env, envMapCombine: 'mix', specularTexture: level(255) }));
	});
	const spec = { noWeight: rgbAt(-4, 0), fullWeight: rgbAt(4, 0) };
	expect('the specular map weights envMapCombine', spec.noWeight[1] > 200 && spec.noWeight[0] < 20 && spec.fullWeight[0] > 220 && spec.fullWeight[1] < 25, spec);
	// The refraction ratio bends the ray: under a plate tilted 1 rad, the view ray refracted at 0.98 runs almost
	// straight down (the bottom row of this sky, magenta, v > 0.9); at 0.5 it bends to v ≈ 0.82 (green).
	await render('envMapRefractionRatio', (s, _add, mat, box, _upload, tex) => {
		const w = 8, h = 10, d = new Float32Array(w * h * 4);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(y === h - 1 ? [4, 0, 4, 1] : y >= h / 2 ? [0, 4, 0, 1] : [0, 0, 0, 1], (y * w + x) * 4);
		const env = tex('PoleSky', { width: w, height: h, format: 'rgba16float', data: d, wrapS: 'repeat', wrapT: 'clamp-to-edge', magFilter: 'nearest', minFilter: 'nearest', generateMipmaps: false });
		const steep = quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -1);
		for (const [name, x, ratio] of [['Bent', -4, 0.5], ['Straight', 4, undefined]] as const) {
			s.add(new SceneNode({ name, position: [x, 0, 0], quaternion: steep, scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ envMapTexture: env, envMapMode: 'refraction', ...(ratio ? { envMapRefractionRatio: ratio } : {}) })), castShadow: false, receiveShadow: false } }));
		}
	});
	const ratio = { bent: rgbAt(-4, 0), straight: rgbAt(4, 0) };
	expect('envMapRefractionRatio sets how far the refracted ray bends', ratio.bent[1] > 200 && ratio.bent[0] < 30 && ratio.straight[0] > 200 && ratio.straight[2] > 200 && ratio.straight[1] < 30, ratio);

	// Anisotropic filtering: a plate seen nearly edge-on, its texture white in mip levels 0 and 1 and black below.
	// Squeezed about 8:1, a plain trilinear lookup picks level 3 (black); with 16× anisotropy, level 0 or 1 (white).
	// A WebGL 2 device without EXT_texture_filter_anisotropic must report 1, and draws both plates alike.
	let maxAniso = 1;
	await render('anisotropic filtering', (s, _add, mat, box, _upload, tex) => {
		const level = (n: number, v: number) => new Uint8Array(n * n * 4).fill(v);
		const mipmaps = [128, 64, 32, 16, 8, 4, 2, 1].map((n, i) => level(n, i === 0 ? 255 : 0));
		const edgeOn = quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], (82.8 * Math.PI) / 180);
		for (const [name, x, anisotropy] of [['Aniso16', -4, 16], ['Trilinear', 4, 1]] as const) {
			const t = tex(name, { width: 256, height: 256, format: 'rgba8unorm', data: level(256, 255), mipmaps, anisotropy });
			s.add(new SceneNode({ name, position: [x, 0, 0], quaternion: edgeOn, scale: [7, 0.02, 8], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColorTexture: t })), castShadow: false, receiveShadow: false } }));
		}
	}, undefined, { more: async (_f, _s, b) => { maxAniso = b.maxAnisotropy ?? 1; } });
	const supported = kind === 'webgpu' || !!document.createElement('canvas').getContext('webgl2')?.getExtension('EXT_texture_filter_anisotropic');
	const aniso = { supported, maxAnisotropy: maxAniso, aniso16: at(-4, 0.1), trilinear: at(4, 0.1) };
	expect('anisotropic filtering keeps a texture sharp at a glancing angle', maxAniso >= 2 === supported && (supported ? aniso.aniso16 > 150 : aniso.aniso16 < 60) && aniso.trilinear < 60, aniso);

	// Vertex colors (unlit white shows as `none[0]`, a half as `none[1]`): green vertices; red ones morphed halfway to blue (a color-only morph target, on the CPU); a
	// material with vertexColors on a mesh with no colors (white, so just its base color); a lit (Lambert) box.
	await render('vertex colors and color morphs', (s, add, mat, _box, upload) => {
		const g = createBoxGeometry(1);
		const n = g.positions.length / 3;
		const rgba = (r: number, gr: number, b: number, a: number) => new Float32Array(n * 4).map((_, i) => [r, gr, b, a][i % 4]!);
		const mesh = (name: string, x: number, geometry: ResourceHandle<GeometryData>, m: MaterialData, more: object = {}) =>
			s.add(new SceneNode({ name, position: [x, 0, 0], scale: [2.6, 0.2, 2.6], attachment: { kind: 'mesh', geometry, material: mat(m), castShadow: false, receiveShadow: false, ...more } as NodeAttachment }));
		mesh('Green', -5, upload('VcGreen', { ...g, colors: rgba(0, 1, 0, 1) }), { ...unlitMaterial({ baseColor: [1, 1, 1, 1] }), vertexColors: true });
		mesh('Morphed', -1.7, upload('VcMorph', { ...g, colors: rgba(1, 0, 0, 1), morphTargets: [{ colors: rgba(-1, 0, 1, 0) }] }), { ...unlitMaterial({ baseColor: [1, 1, 1, 1] }), vertexColors: true }, { morphWeights: new Float32Array([0.5]) });
		mesh('NoColors', 1.7, upload('VcNone', g), { ...unlitMaterial({ baseColor: [1, 0.5, 0, 1] }), vertexColors: true });
		mesh('LitGreen', 5, upload('VcLit', { ...g, colors: rgba(0, 1, 0, 1) }), { ...lambertMaterial({ baseColor: [1, 1, 1, 1] }), vertexColors: true });
		add('VcBulb', { kind: 'point-light', color: [1, 1, 1], intensity: 40, range: 12 }, [5, 1.5, 0]);
	});
	const vc = { green: rgbAt(-5, 0), morphed: rgbAt(-1.7, 0), none: rgbAt(1.7, 0), lit: rgbAt(5, 0) };
	expect(
		'vertex colors multiply the base color; color morph targets blend them; no colors read as white',
		vc.none[0] > 200 && vc.none[1] > 0.6 * vc.none[0] && vc.none[1] < 0.95 * vc.none[0] && vc.none[2] < 10 &&
			Math.abs(vc.green[1] - vc.none[0]) < 4 && vc.green[0] < 10 && vc.green[2] < 10 &&
			Math.abs(vc.morphed[0] - vc.none[1]) < 4 && Math.abs(vc.morphed[2] - vc.none[1]) < 4 && vc.morphed[1] < 10 &&
			vc.lit[1] > 20 && vc.lit[0] < 0.2 * vc.lit[1] && vc.lit[2] < 0.2 * vc.lit[1],
		vc,
	);

	// Blend modes: a box of one color over another, each mode in a column of its own.
	const modes = [['add', additiveBlend], ['multiply', multiplyBlend], ['screen', screenBlend], ['subtract', subtractiveBlend], ['premultiplied', premultipliedBlend], ['max', maxBlend], ['over', undefined]] as const;
	const linear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
	const behindC = [0.6, 0.4, 0.2], frontC = [0.2, 0.5, 0.8], frontA = 0.5;
	await render('blend modes', (s, _add, mat, box) => {
		const plate = (name: string, m: MaterialData, x: number, y: number, z: number, size: number): void => {
			s.add(new SceneNode({ name, position: [x, y, z], scale: [size, 0.1, size], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } }));
		};
		modes.forEach(([name, blend], i) => {
			const x = -6 + 2 * i;
			plate(`${name} behind`, unlitMaterial({ baseColor: [...behindC.map(linear), 1] as [number, number, number, number] }), x, 0, 0, 1.6);
			plate(`${name} front`, unlitMaterial({ baseColor: [...frontC.map(linear), 1] as [number, number, number, number] }), x, 1, 3, 0.8);
			plate(name, unlitMaterial({ baseColor: [...frontC.map(linear), frontA] as [number, number, number, number], ...(blend ? { blend } : { alphaMode: 'blend' as const }) }), x, 1, 0, 0.8);
		});
	});
	const blended: Record<string, { got: number[]; want: number[] }> = {};
	const formula: Record<(typeof modes)[number][0], (s: number, d: number) => number> = {
		add: (s, d) => s * frontA + d, multiply: (s, d) => s * d, screen: (s, d) => s + d * (1 - s), subtract: (s, d) => d - s * frontA,
		premultiplied: (s, d) => s + d * (1 - frontA), max: Math.max, over: (s, d) => s * frontA + d * (1 - frontA),
	};
	// Measured in the same picture, after tone mapping: the color behind, beside each box, and the front one, opaque.
	// The boxes' tops, 1.05 up, show 14 / 12.95 as far out.
	const out = 14 / 12.95;
	modes.forEach(([name], i) => {
		const x = -6 + 2 * i;
		const back = rgbAt(x - Math.sign(x || 1) * 0.6, 0), front = rgbAt(x * out, 3 * out);
		blended[name] = { got: rgbAt(x * out, 0), want: back.map((d, k) => Math.round(255 * Math.min(1, Math.max(0, formula[name](front[k]! / 255, d / 255))))) };
	});
	expect('blend modes combine with what is behind as their formulas say', Object.values(blended).every(({ got, want }) => got.every((v, k) => Math.abs(v - want[k]!) <= 3)), blended);

	// Particles: three standing still, their size and color halfway through their lives, moved by the node.
	await render('particles', () => {}, undefined, {
		customRender: async (s, cam, renderer) => {
			const glow = uploadTexture(s, renderer, 'Glow', glowTexture());
			const make = (x: number, material: BaseMaterialInput): void => {
				const parts = createParticles(s, renderer, { rate: 0, life: 2, speed: 0, sizes: [1, 3], colors: [[1, 0, 0, 1], [0, 1, 0, 1]], material });
				parts.node.setPosition(x, 0, 0);
				parts.emit(1);
				parts.update(1);
			};
			make(-4, {});
			make(4, { baseColorTexture: glow, blend: additiveBlend });
			lastStats = renderer.render(s, cam, 1);
		},
	});
	const parts = { middle: rgbAt(-4, 0), inside: rgbAt(-4.9, 0.9), outside: rgbAt(-5.1, 0), glow: rgbAt(4, 0), glowEdge: rgbAt(4.8, 0), glowCorner: rgbAt(4.9, 0.9), bare: rgbAt(0, 5), draws: lastStats?.drawCalls };
	expect(
		'particles draw at their size and color for their age, square or as soft spots of light',
		parts.middle[0] > 120 && Math.abs(parts.middle[0] - parts.middle[1]) < 12 && parts.inside.every((v, k) => Math.abs(v - parts.middle[k]!) < 3) && parts.outside.every((v, k) => Math.abs(v - parts.bare[k]!) < 3) &&
			parts.glow[0] > parts.glowEdge[0] + 40 && parts.glowEdge[0] > parts.bare[0] && parts.glowCorner.every((v, k) => Math.abs(v - parts.bare[k]!) < 3) && parts.draws === 2,
		parts,
	);

	// Turning: a sprite's corners go where its sides were. And the same flights, worked out by the CPU (left) and by the GPU (right).
	await render('turning and GPU particles', () => {}, undefined, {
		customRender: async (s, cam, renderer) => {
			const turned = createParticles(s, renderer, { rate: 0, life: 2, speed: 0, sizes: [2], colors: [[1, 1, 1, 1]], angle: Math.PI / 8, spin: Math.PI / 8 });
			turned.node.setPosition(0, 0, 5);
			turned.emit(1), turned.update(1);
			for (const [x, make] of [[-6, createParticles], [2, createGPUParticles]] as const) {
				const p = make(s, renderer, { rate: 0, life: 4, spread: 0, direction: [1, 0, 0], speed: 3, gravity: [0, 0, -2], drag: 0.5, sizes: [0.4, 1.6], colors: [[1, 0, 0, 1], [0, 0, 1, 1]], angle: Math.PI / 4, origin: [0, 0, 3] });
				p.node.setPosition(x, 0, 0);
				// Born at three different times, and drawn once before the last step.
				p.emit(1), p.update(1);
				p.emit(1), p.update(1);
				renderer.render(s, cam, 1);
				p.emit(1), p.update(0.5);
			}
			lastStats = renderer.render(s, cam, 1);
		},
	});
	const none = rgbAt(0, -7), differs = (c: number[]): boolean => c.some((v, k) => Math.abs(v - none[k]!) > 20);
	const flown = [0.5, 1.5, 2.5].map((age) => {
		const run = (1 - Math.exp(-0.5 * age)) / 0.5, x = 3 * run, z = 3 - (2 * (age - run)) / 0.5, half = (0.4 + 0.3 * age) * Math.SQRT1_2;
		// Its middle, inside its right corner, and outside where a corner would be if it hadn't turned.
		return [[x, z], [x + half * 0.8, z], [x + half * 0.7, z + half * 0.7]].map(([a, b]) => [rgbAt(a! - 6, b!), rgbAt(a! + 2, b!)] as const);
	});
	const turnedAt = { corner: rgbAt(1.25, 5), gone: rgbAt(0.9, 5.9) };
	expect(
		'sprites turn, and particles moved by the GPU fly, grow, turn and change color as those moved by the CPU',
		differs(turnedAt.corner) && !differs(turnedAt.gone) && flown.every(([mid, corner, out]) => differs([...mid![1]]) && differs([...corner![1]]) && !differs([...out![1]]) && [mid!, corner!].every(([a, b]) => a.every((v, k) => Math.abs(v - b[k]!) < 4))) &&
			flown[0]![0]![1][0] > flown[2]![0]![1][0] && lastStats?.drawCalls === 3,
		{ ...turnedAt, flown, none, draws: lastStats?.drawCalls },
	);

	// Splats: a long one, and two in one place on the screen, under a node that is moved, turned a quarter and twice as large. Seen from above, from below (in the other order), without perspective, and through post-processing.
	for (const view of ['above', 'below', 'orthographic', 'post-processed', 'HDR'] as const) {
		await render(`splats ${view}`, () => {}, undefined, {
			fromBelow: view === 'below',
			...(view === 'orthographic' ? { ortho: { halfHeight: VIEW / 2 } } : {}),
			customRender: async (s, cam, renderer) => {
				const cloud = createSplats(s, renderer, { count: 3, positions: new Float32Array([0, 0, 0, 2, 1, 0, 2, -1, 0]), shapes: new Float32Array([1, 0, 0, 0.01, 0, 0.01, 0.09, 0, 0, 0.09, 0, 0.09, 0.09, 0, 0, 0.09, 0, 0.09]), colors: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 0, 255]) });
				cloud.node.setPosition(3, 0, 1).setQuaternion(0, Math.SQRT1_2, 0, Math.SQRT1_2).setScale(2, 2, 2);
				if (view === 'post-processed' || view === 'HDR') {
					using pp = new PostProcessor(renderer, { width: SIZE, height: SIZE, hdr: view === 'HDR', toneMapping: 'linear' });
					pp.addPass(fxaaPass());
					renderer.render(s, cam, 1);
					pp.render(s, cam);
				} else renderer.render(s, cam, 1);
			},
		});
		const flip = view === 'below' ? -1 : 1, along = [rgbAt(3, (1 + 1.5) * flip), rgbAt(3, (1 - 1.5) * flip)], aside = rgbAt(4.5, flip), pair = rgbAt(3, -3 * flip), front = view === 'below' ? 1 : 2;
		expect(`splats (${view}): each has its shape, turned and scaled with its node, and nearer ones cover farther ones`, along.every((c) => c[0] > aside[0] + 60) && aside[0] < 60 && pair[front]! > 150 && pair[3 - front]! < pair[front]! * 0.6, { along, aside, pair });
	}

	// Meshes too: a box turned about an axis of its own, with three sizes and colors, beside a plain instance where rays and exports find it; and one that has bounced off a wall.
	await render('GPU particle meshes', () => {}, undefined, {
		ortho: { halfHeight: VIEW / 2 },
		aliased: true,
		customRender: async (s, cam, renderer) => {
			const chance = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
			const p = createGPUParticles(s, renderer, { rate: 0, life: 4, speed: 0, sizes: [1, 1, 5], colors: [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]], angle: 0.4, spin: 0.6, geometry: createBoxGeometry(1), random: chance(11), material: { alphaMode: 'opaque' } });
			p.node.setPosition(4, 0, 0);
			p.emit(1), p.update(3);
			const { geometry, placed } = p.node.attachment as MeshAttachment;
			s.add(new SceneNode({ name: 'Plain', position: [-4, 0, 0], attachment: { kind: 'mesh', geometry, material: registerMaterial(s, 'Plain', unlitMaterial({ baseColor: [0, 0.5, 0.5, 1] })), castShadow: false, receiveShadow: false, instances: placed!().slice(0, 16) } }));
			const b = createGPUParticles(s, renderer, { rate: 0, life: 9, spread: 0, direction: [1, 0, 0], speed: 4, origin: [0, 0, 6], sizes: [1], colors: [[1, 1, 1, 1]], collide: bounceAhead([planeCollider([-1, 0, 0], -4)], { bounce: 1 }) });
			// Hits at 3.5, its half width before the wall; 1.5 back from there.
			b.emit(1), b.update(0.5), b.update(0.75);
			// One at rest, pushed 2 to the right by a ball that comes from the left; and two in one place, that part.
			const ball = new SceneNode({ name: 'Ball', position: [-3, 0, -6] });
			s.add(ball);
			const c = createGPUParticles(s, renderer, { rate: 0, life: 9, speed: 0, origin: [0, 0, -6], sizes: [1], colors: [[1, 1, 1, 1]], collide: bounceAhead([movingCollider(ball, sphereCollider([0, 0, 0], 0.5))], { bounce: 0 }) });
			c.emit(1), c.update(0.1), ball.setPosition(1, 0, -6), c.update(0.1);
			const d = createGPUParticles(s, renderer, { rate: 0, life: 9, speed: 0, sizes: [1], colors: [[1, 1, 1, 1]], together: bumpEachOther() });
			d.settings.origin = [-6.2, 0, -6], d.emit(1), d.settings.origin = [-5.8, 0, -6], d.emit(1), d.update(0.1);
			lastStats = renderer.render(s, cam, 1);
		},
	});
	const cubes = [];
	for (let x = -2.4; x < 2.5; x += 0.4) for (let z = -2.4; z < 2.5; z += 0.4) cubes.push([rgbAt(x - 4, z), rgbAt(x + 4, z)] as const);
	const empty = rgbAt(0, -7), lit = (c: readonly number[]): boolean => c.some((v, k) => Math.abs(v - empty[k]!) > 20);
	const cubeSame = cubes.filter(([a, b]) => a.every((v, k) => Math.abs(v - b[k]!) < 6)).length, cubeSeen = cubes.filter(([, b]) => lit(b)).length;
	expect(
		'mesh particles moved by the GPU are where rays find them, go through all their sizes and colors, bounce, are pushed and part',
		cubeSeen > 30 && cubeSeen < cubes.length && cubeSame >= cubes.length - 3 && lit(rgbAt(2, 6)) && !lit(rgbAt(3.2, 6)) && lit(rgbAt(2, -6)) && !lit(rgbAt(0.5, -6)) && lit(rgbAt(-6.8, -6)) && lit(rgbAt(-5.2, -6)),
		{ cubeSeen, cubeSame, off: cubes.map((c, i) => [i, ...c]).filter(([, a, b]) => (a as number[]).some((v, k) => Math.abs(v - (b as number[])[k]!) >= 6)), of: cubes.length, middle: cubes[Math.floor(cubes.length / 2)], bounced: rgbAt(2, 6), wall: rgbAt(3.2, 6), pushed: [0.5, 2, -6.8, -5.2].map((x) => rgbAt(x, -6)) },
	);

	// Traced letters: as much ink as the browser draws, closed, and joined as it joins them: three Arabic letters in one piece, a Hindi word under one bar.
	{
		// As drawn at the size it traces, and past 256 pixels, where browsers fill the font's own outlines: smaller letters
		// are fitted to the pixels (Android) or drawn bolder (macOS). In the grey it traces: Android draws the edges of
		// white letters thicker, and of black ones thinner.
		const inkOf = (text: string, font: string, k: 1 | 2): number => {
			const c = new OffscreenCanvas(1200 * k, 300 * k), x = c.getContext('2d')!;
			x.font = `${204.8 * k}px ${font}`;
			x.textBaseline = 'middle';
			x.fillStyle = '#808080';
			x.fillText(text, 60 * k, 150 * k);
			const d = x.getImageData(0, 0, c.width, c.height).data;
			let sum = 0;
			for (let i = 3; i < d.length; i += 4) sum += d[i]!;
			return sum / 255 / (256 * k) ** 2;
		};
		const measured: Record<string, { ink: number; outline: number; area: number; pieces: number }> = {};
		for (const [text, font] of [['بيت', 'sans-serif'], ['नमक', 'sans-serif'], ['שלום', 'sans-serif'], ['AVo', 'serif'], ['سسس', 'sans-serif']] as const) {
			const g = traceTextGeometry(text, { font, resolution: 256, depth: 0 }), root = g.positions.length / 3, up = Array.from({ length: root }, (_, i) => i), at = new Map<string, number>();
			const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i]!)));
			for (let i = 0; i < root; i++) { const k = [...g.positions.subarray(i * 3, i * 3 + 2)].join(); at.has(k) ? (up[find(i)] = find(at.get(k)!)) : at.set(k, i); }
			let area = 0;
			for (let t = 0; t < g.indices.length; t += 3) {
				const [a, b, c] = [g.indices[t]! * 3, g.indices[t + 1]! * 3, g.indices[t + 2]! * 3], P = g.positions;
				area += ((P[b]! - P[a]!) * (P[c + 1]! - P[a + 1]!) - (P[c]! - P[a]!) * (P[b + 1]! - P[a + 1]!)) / 2;
				up[find(a / 3)] = find(b / 3), (up[find(c / 3)] = find(b / 3));
			}
			measured[text] = { ink: inkOf(text, font, 1), outline: inkOf(text, font, 2), area, pieces: new Set(up.map((_, i) => find(i))).size };
		}
		expect('traced letters cover what the browser draws, and join as it joins them', Object.values(measured).every(({ ink, outline, area }) => ink > 0.05 && area > 0.985 * Math.min(ink, outline) && area < 1.015 * Math.max(ink, outline)) && measured['سسس']!.pieces === 1 && measured['नमक']!.pieces === 1 && measured['שלום']!.pieces === 4, measured);
	}

	// Text: solid blocks (U+2588) fill their line, so where they are drawn is known in any font. Then other words, in color.
	const words = { size: [0, 0], wrapped: [0, 0], narrow: [0, 0], live: [0, 0] };
	await render('text', () => {}, undefined, {
		customRender: async (s, cam, renderer) => {
			const flat = quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -Math.PI / 2);
			const a = createText(s, renderer, 'x', { size: 2, color: [1, 0, 0, 1] });
			a.node.setQuaternion(...flat);
			a.node.setPosition(-4, 0, 0);
			const before = renderer.backend.liveTextureCount;
			a.set('\u2588\u2588');
			words.live = [before, renderer.backend.liveTextureCount];
			words.size = [a.width, a.height];
			// Faces the camera by itself. Its right half is on the second line only.
			const b = createText(s, renderer, '\u2588\n\u2588\u2588\u2588', { size: 1.5, align: 'left', color: [0, 1, 0, 1], quad: spriteGeometry() });
			b.node.setPosition(4, 0, 0);
			words.narrow = [b.width, b.height];
			const c = createText(s, renderer, 'one two three four', { size: 1, maxWidth: 3 });
			words.wrapped = [c.width, c.height];
			c.dispose();
			lastStats = renderer.render(s, cam, 1);
		},
	});
	const [halfW, gw] = [words.size[0]! / 2, words.narrow[0]! / 2];
	const seenText = { red: rgbAt(-4, 0), beside: rgbAt(-4 - halfW - 0.3, 0), above: rgbAt(-4, -1.4), left: rgbAt(4 - gw + 0.6, -0.75), noRight: rgbAt(4 + gw - 0.6, -0.75), right: rgbAt(4 + gw - 0.6, 0.75), draws: lastStats?.drawCalls };
	const plain = rgbAt(0, 6), isPlain = (c: number[]): boolean => c.every((v, k) => Math.abs(v - plain[k]!) < 4);
	expect(
		'text draws its letters in its color, lines from the top, flat or facing the camera, and wraps; new words free the old texture',
		seenText.red[0] > 200 && seenText.red[1] < 40 && isPlain(seenText.beside) && isPlain(seenText.above) && seenText.left[1] > 200 && isPlain(seenText.noRight) && seenText.right[1] > 200 &&
			words.size[1] === 2 && words.narrow[1] === 3 && words.wrapped[0]! <= 3.5 && words.wrapped[1]! >= 2 && words.live[0] === words.live[1] && seenText.draws === 2,
		{ ...seenText, ...words, plain },
	);

	// Lines, points and sprites, seen from above (screen right = +X, screen up = −Z, 512 px over 16.16 units).
	await render('lines, points and sprites', (s, add, mat, _box, upload) => {
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: true }, [0, 10, 0]);
		const node = (name: string, geometry: GeometryData, m: MaterialData, position: [number, number, number], scale: [number, number, number] = [1, 1, 1]) =>
			s.add(new SceneNode({ name, position, scale, attachment: { kind: 'mesh', geometry: upload(name, geometry), material: mat(m), castShadow: true, receiveShadow: false } }));
		// A band of 1-pixel lines 0.02 apart (a pixel is 0.0316 units), so it fills solid.
		const band: number[] = [];
		for (let i = 0; i <= 60; i++) band.push(-6, 0, -2.6 + i * 0.02, 6, 0, -2.6 + i * 0.02);
		node('Lines', lineGeometry(band), unlitMaterial({ baseColor: [0, 0, 1, 1] }), [0, 0, 0]);
		// A strip with vertex colors, red to green, as a band too.
		const strip: number[] = [];
		const colors: number[] = [];
		for (let i = 0; i <= 40; i++) {
			const z = 5 + i * 0.02;
			strip.push(-6, 0, z, 6, 0, z);
			colors.push(1, 0, 0, 0, 1, 0);
		}
		node('Gradient', lineGeometry(strip, 'segments', { colors }), { ...unlitMaterial(), vertexColors: true }, [0, 0, 0]);
		// 40 pixels wide whatever their distance, and 3 × 256 ÷ 14 = 54.9 pixels shrinking with distance.
		node('Fixed', pointsGeometry([0, 0, 0]), pointsMaterial({ baseColor: [1, 0, 0, 1], pointSize: 40, sizeAttenuation: false }), [-5, 0, -5]);
		node('Attenuated', pointsGeometry([0, 0, 0]), pointsMaterial({ baseColor: [0, 1, 0, 1], pointSize: 3 }), [-1, 0, -5]);
		// A 3 × 1.5 sprite, and a 3 × 0.6 one turned 90° (so 0.6 wide, 3 tall on screen).
		node('Sprite', spriteGeometry(), spriteMaterial({ baseColor: [1, 1, 0, 1] }), [4, 0, 2.5], [3, 1.5, 1]);
		node('Turned', spriteGeometry(), spriteMaterial({ baseColor: [1, 0, 1, 1], rotation: Math.PI / 2 }), [4, 0, -4.5], [3, 0.6, 1]);
	});
	const prim = {
		band: rgbAt(0, -2), above: rgbAt(0, -2.9), below: rgbAt(0, -1.1),
		red: rgbAt(-5.98, 5.4), green: rgbAt(5.98, 5.4),
		fixed: rgbAt(-5 + 0.5, -5), fixedOut: rgbAt(-5 + 0.8, -5),
		atten: rgbAt(-1 + 0.75, -5), attenOut: rgbAt(-1 + 1.0, -5),
		sprite: rgbAt(5.3, 3.1), spriteOut: rgbAt(5.8, 2.5), spriteTop: rgbAt(4, 3.4),
		turned: rgbAt(4, -4.5 + 1.3), turnedOut: rgbAt(4.5, -4.5),
		shadowDraws: lastStats?.shadowDrawCalls ?? -1,
	};
	const isRGB = (c: [number, number, number], r: boolean, g: boolean, b: boolean): boolean => [r, g, b].every((on, k) => (on ? c[k]! > 200 : c[k]! < 40));
	expect(
		'lines draw 1 pixel wide (a band of them fills), with vertex colors along them',
		isRGB(prim.band, false, false, true) && !isRGB(prim.above, false, false, true) && !isRGB(prim.below, false, false, true) &&
			prim.red[0] > 200 && prim.red[1] < 30 && prim.green[1] > 200 && prim.green[0] < 30,
		prim,
	);
	expect(
		'points are camera-facing squares: pointSize pixels wide, or shrinking with distance (size × height ÷ 2 ÷ depth)',
		isRGB(prim.fixed, true, false, false) && !isRGB(prim.fixedOut, true, false, false) && isRGB(prim.atten, false, true, false) && !isRGB(prim.attenOut, false, true, false),
		prim,
	);
	expect(
		'sprites face the camera, sized by the mesh scale and turned by rotation; lines and points cast shadows, sprites don\'t',
		isRGB(prim.sprite, true, true, false) && !isRGB(prim.spriteOut, true, true, false) && !isRGB(prim.spriteTop, true, true, false) &&
			isRGB(prim.turned, true, false, true) && !isRGB(prim.turnedOut, true, false, true) && prim.shadowDraws === 4,
		prim,
	);

	// Wide lines, and the shadows of lines and points, 2 units above a lit floor. Seen from 14 up, things 2 up show
	// 14/12 as far out; a pixel is 0.0316 floor units, and 1 / 443.4 world units a unit of depth (256 ÷ tan 30°). The
	// sun at (6, 10, 0) moves each shadow 1.2 in −x, and widens it across x by 1 / cos(31°) = 1.166.
	const wideScene = (s: SceneGraph, add: AddFn, mat: MatFn, box: Box, upload: UploadFn): void => {
		floor(s, mat, box);
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true }, [6, 10, 0]);
		const node = (name: string, geometry: GeometryData, m: MaterialData, position: [number, number, number]) =>
			s.add(new SceneNode({ name, position, attachment: { kind: 'mesh', geometry: upload(name, geometry), material: mat(m), castShadow: true, receiveShadow: false } }));
		// 16 pixels wide (0.505 floor units on screen), z from −5 to −2 at x = −4: its shadow is 16 × 12 ÷ 443.4 = 0.433 wide.
		node('Pixels', lineGeometry([0, 0, -5, 0, 0, -2]), lineMaterial({ baseColor: [1, 0, 0, 1], lineWidth: 16 }), [-4, 2, 0]);
		// 0.8 world units wide at x = 1.
		node('World', lineGeometry([0, 0, -5, 0, 0, -2]), lineMaterial({ baseColor: [0, 1, 0, 1], lineWidth: 0.8, worldUnits: true }), [1, 2, 0]);
		// 12 pixels wide, red at its start and blue at its end.
		node('Colors', lineGeometry([-5, 0, 6, 1, 0, 6], 'segments', { colors: [1, 0, 0, 0, 0, 1] }), lineMaterial({ lineWidth: 12, vertexColors: true }), [0, 2, 0]);
		// 30 pixels wide (a 0.812 shadow), and 3 shrinking with distance (3 · tan 30° = 1.732 wide anywhere).
		node('Fixed', pointsGeometry([0, 0, 0]), pointsMaterial({ baseColor: [1, 0, 1, 1], pointSize: 30, sizeAttenuation: false }), [4, 2, -4]);
		node('Attenuated', pointsGeometry([0, 0, 0]), pointsMaterial({ baseColor: [0, 1, 1, 1], pointSize: 3 }), [4, 2, 2]);
	};
	const k = 14 / 12;
	const wideProbe = () => ({
		pixels: rgbAt(-4 * k + 0.2, -3.5 * k), pixelsOut: rgbAt(-4 * k + 0.32, -3.5 * k),
		cap: rgbAt(-4 * k, -2 * k + 0.2), capCorner: rgbAt(-4 * k + 0.2, -2 * k + 0.2), past: rgbAt(-4 * k, -2 * k + 0.32),
		world: rgbAt(1 * k + 0.4, -3.5 * k), worldOut: rgbAt(1 * k + 0.56, -3.5 * k),
		red: rgbAt(-5 * k + 0.1, 6 * k), mid: rgbAt(-2 * k, 6 * k), blue: rgbAt(1 * k - 0.1, 6 * k),
		pixelsShadow: at(-5.2, -3.5), worldShadow: at(-0.2, -3.5), lit: at(-2.6, -3.5), beside: at(-1.4, -3.5),
		fixedShadow: at(2.8, -4), fixedBeside: at(2.8, -4.75), attenShadow: at(2.8, 2), attenBeside: at(2.8, 3.25),
	});
	const wideChecks = (label: string, w: ReturnType<typeof wideProbe>): void => {
		expect(
			`${label}: lines draw lineWidth pixels or world units wide, with round ends and vertex colors along them`,
			isRGB(w.pixels, true, false, false) && !isRGB(w.pixelsOut, true, false, false) && isRGB(w.cap, true, false, false) &&
				!isRGB(w.capCorner, true, false, false) && !isRGB(w.past, true, false, false) &&
				isRGB(w.world, false, true, false) && !isRGB(w.worldOut, false, true, false) &&
				w.red[0] > 200 && w.red[2] < 70 && w.blue[2] > 200 && w.blue[0] < 70 && w.mid[0] > 150 && w.mid[2] > 150,
			w,
		);
		// In full shadow this floor keeps its ambient light: 120 of the lit 209.
		expect(
			`${label}: lines and points cast shadows as wide as they are drawn`,
			w.lit > 60 && w.beside > 0.95 * w.lit && w.pixelsShadow < 0.7 * w.lit && w.worldShadow < 0.65 * w.lit &&
				w.fixedShadow < 0.65 * w.lit && w.fixedBeside > 0.95 * w.lit && w.attenShadow < 0.65 * w.lit && w.attenBeside > 0.95 * w.lit,
			w,
		);
	};
	await render('wide lines and the shadows of lines and points', wideScene);
	wideChecks('pcf-soft', wideProbe());
	await render('wide lines and the shadows of lines and points, VSM', wideScene, 'vsm');
	wideChecks('vsm', wideProbe());

	// Dashes, instances and morph targets. A 10-pixel line dashed 1 on, 1 off along x from −3 (at z = −5), casting
	// dashed shadows 1.2 toward −x; points and a wide line, each drawn at three instances (x = −4, 0, 4); and a wide
	// line from x = −5 to −3 that its morph target moves from z = −2 to z = 0 (deformed on the CPU, whatever
	// meshDeformation says, as its segments are rebuilt from the deformed vertices).
	const moreScene = (s: SceneGraph, add: AddFn, mat: MatFn, box: Box, upload: UploadFn): void => {
		floor(s, mat, box);
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true }, [6, 10, 0]);
		const node = (name: string, geometry: GeometryData, m: MaterialData, position: [number, number, number], extra: Partial<MeshAttachment> = {}) =>
			s.add(new SceneNode({ name, position, attachment: { kind: 'mesh', geometry: upload(name, geometry), material: mat(m), castShadow: true, receiveShadow: false, ...extra } }));
		node('Dashed', lineGeometry([-3, 0, 0, 5, 0, 0]), lineMaterial({ baseColor: [1, 0, 0, 1], lineWidth: 10, dashSize: 1, gapSize: 1 }), [0, 2, -5]);
		const instances = new Float32Array(48);
		for (let i = 0; i < 3; i++) instances.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (i - 1) * 4, 0, 0, 1], i * 16);
		node('Points', pointsGeometry([0, 0, 0]), pointsMaterial({ baseColor: [1, 0, 1, 1], pointSize: 20, sizeAttenuation: false }), [0, 2, 2], { instances, castShadow: false });
		node('Segments', lineGeometry([0, 0, 0, 0, 0, 1.5]), lineMaterial({ baseColor: [0, 1, 1, 1], lineWidth: 10 }), [0, 2, 4], { instances, castShadow: false });
		const morph: GeometryData = { ...lineGeometry([-1, 0, 0, 1, 0, 0]), morphTargets: [{ positions: new Float32Array([0, 0, 2, 0, 0, 2]) }] };
		node('Morph', morph, lineMaterial({ baseColor: [0, 1, 0, 1], lineWidth: 10 }), [-4, 2, -2], { morphWeights: new Float32Array([1]), castShadow: false });
		// A morphed triangle, which the GPU deformer takes once its pipeline is built (WebGPU builds it asynchronously).
		const tri: GeometryData = {
			positions: new Float32Array([0, 0, 0, 0.5, 0, 0, 0, 0, 0.5]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), uvs: new Float32Array(6),
			indices: new Uint16Array([0, 2, 1]), bounds: { min: [0, 0, 0], max: [0.5, 0, 0.5] }, morphTargets: [{ positions: new Float32Array([0, 0, 0.2, 0, 0, 0.2, 0, 0, 0.2]) }],
		};
		node('Tri', tri, unlitMaterial({ baseColor: [1, 1, 0, 1] }), [6.5, 0.5, 6.5], { morphWeights: new Float32Array([1]), castShadow: false });
	};
	// Rendered until the GPU deforms a mesh, so the wide line meets a ready GPU deformer and must still go to the CPU.
	await render('dashed, instanced and morphed wide lines', moreScene, undefined, { more: (frame) => untilGpuDeforms(frame) });
	const moreStats = lastStats!;
	expect(
		'wide lines deform on the GPU, as other meshes do',
		moreStats.gpuDeformedMeshes === 2 && moreStats.cpuDeformedMeshes === 0,
		{ gpu: moreStats.gpuDeformedMeshes, cpu: moreStats.cpuDeformedMeshes },
	);
	const more = {
		dash: rgbAt(-2.5 * k, -5 * k), gap: rgbAt(-1.5 * k, -5 * k), dash2: rgbAt(-0.5 * k, -5 * k), gap2: rgbAt(0.5 * k, -5 * k), dash4: rgbAt(3.5 * k, -5 * k), past: rgbAt(5.5 * k, -5 * k),
		dashShadow: at(-1.7, -5), gapShadow: at(-2.7, -5), dashShadow2: at(0.3, -5), lit: at(-4.7, -3), beside: at(-1.7, -3.5),
		points: [-4, 0, 4].map((x) => rgbAt(x * k, 2 * k)), between: rgbAt(2 * k, 2 * k),
		segments: [-4, 0, 4].map((x) => rgbAt(x * k, 4.75 * k)), segBetween: rgbAt(-2 * k, 4.75 * k),
		morphed: rgbAt(-4 * k, 0), rest: rgbAt(-4 * k, -2 * k),
	};
	expect(
		'dashed lines: dashSize on, gapSize off along the line, and their shadows dashed too',
		isRGB(more.dash, true, false, false) && !isRGB(more.gap, true, false, false) && isRGB(more.dash2, true, false, false) && !isRGB(more.gap2, true, false, false) &&
			isRGB(more.dash4, true, false, false) && !isRGB(more.past, true, false, false) &&
			more.lit > 60 && more.dashShadow < 0.65 * more.lit && more.dashShadow2 < 0.65 * more.lit && more.gapShadow > 0.95 * more.lit && more.beside > 0.95 * more.lit,
		more,
	);
	expect(
		'instanced points and wide lines draw every instance',
		more.points.every((c) => isRGB(c, true, false, true)) && !isRGB(more.between, true, false, true) && more.segments.every((c) => isRGB(c, false, true, true)) && !isRGB(more.segBetween, false, true, true),
		more,
	);
	expect('wide lines follow their morph targets', isRGB(more.morphed, false, true, false) && !isRGB(more.rest, false, true, false), more);

	// Dashes under perspective: a line rising from (−6, 0.2, 0) to (1, 10, 0) toward the camera (14 up), so its far
	// end is drawn 3.5× as large as its near end, dashed in 8 equal lengths. Each dash and gap is probed where its
	// middle projects (x · 14 ÷ (14 − y) on screen): even in world units along the line, not on screen. Spaced on
	// screen, the last gap would draw where the line's third dash falls.
	const riseA = [-6, 0.2], riseB = [1, 10];
	const riseLength = Math.hypot(riseB[0]! - riseA[0]!, riseB[1]! - riseA[1]!);
	await render('dashes under perspective', (s, _add, mat, box, upload) => {
		floor(s, mat, box);
		const geometry = lineGeometry([riseA[0]!, riseA[1]!, 0, riseB[0]!, riseB[1]!, 0]);
		s.add(new SceneNode({ name: 'Rise', attachment: { kind: 'mesh', geometry: upload('Rise', geometry), material: mat(lineMaterial({ baseColor: [1, 0, 0, 1], lineWidth: 8, dashSize: riseLength / 8, gapSize: riseLength / 8 })), castShadow: false, receiveShadow: false } }));
	});
	const riseAt = (t: number): [number, number, number] => {
		const x = riseA[0]! + (riseB[0]! - riseA[0]!) * t, y = riseA[1]! + (riseB[1]! - riseA[1]!) * t;
		return rgbAt((x * 14) / (14 - y), 0);
	};
	const rise = { dashes: [0, 1, 2, 3].map((k) => riseAt((2 * k + 0.5) / 8)), gaps: [0, 1, 2, 3].map((k) => riseAt((2 * k + 1.5) / 8)) };
	expect(
		'dashes are even along the line under perspective, not on screen',
		rise.dashes.every((c) => isRGB(c, true, false, false)) && rise.gaps.every((c) => c[0] < 40), // the unlit floor shows through
		rise,
	);

	// scene.background. A color is the clear color, gamma-encoded like the shaders' output: linear 0.5 → 186.
	await render('background color', (s, _add, mat, box) => {
		s.background = [0, 0.5, 0];
		s.add(new SceneNode({ name: 'Box', scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1] })), castShadow: false, receiveShadow: false } }));
	});
	const bgColor = { corner: rgbAt(-7, -7), box: rgbAt(0, 0) };
	expect('scene.background color clears the view; meshes draw over it', Math.abs(bgColor.corner[1] - 186) < 6 && bgColor.corner[0] < 5 && bgColor.box[0] > 220 && bgColor.box[1] < 10, bgColor);

	// An HDR equirectangular sky (the sky above). Looking up (screen top = +Z) shows the upper half: blue at the
	// top, red at the bottom; turned by π they swap. Looking down shows the lower half: green. A box stays on top.
	useBackgroundTextures();
	const skyScene = (opts: { rotation?: number; intensity?: number; blur?: number }) => (s: SceneGraph, _add: AddFn, mat: MatFn, box: Box, _upload: UploadFn, tex: TexFn) => {
		s.background = tex('BgSky', comboSky());
		if (opts.rotation !== undefined) s.backgroundRotation = opts.rotation;
		if (opts.intensity !== undefined) s.backgroundIntensity = opts.intensity;
		if (opts.blur !== undefined) s.backgroundBlurriness = opts.blur;
		s.add(new SceneNode({ name: 'Box', position: [0, 0, 0], scale: [2, 0.2, 2], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 1, 1, 1] })), castShadow: false, receiveShadow: false } }));
	};
	await render('background sky, from below', skyScene({}), undefined, { fromBelow: true });
	const skyUp = { top: rgbAt(-4, -5), bottom: rgbAt(-4, 5), box: rgbAt(0, 0) };
	await render('background sky turned by π, from below', skyScene({ rotation: Math.PI }), undefined, { fromBelow: true });
	const skyTurned = { top: rgbAt(-4, -5), bottom: rgbAt(-4, 5) };
	await render('background sky, dimmed, from above', skyScene({ intensity: 0.05 }));
	const skyDim = rgbAt(-5, -5);
	await render('background sky, blurred', skyScene({ blur: 1 }), undefined, { fromBelow: true });
	const skyBlur = rgbAt(-4, 5);
	// Without mipmaps the sky is still blurred (over a cone of taps): near the zenith, red and blue mix.
	const noMipSky = (blur: number) => (s: SceneGraph, _add: AddFn, _mat: MatFn, _box: Box, _upload: UploadFn, tex: TexFn) => {
		s.background = tex('BgSkyNoMips', { ...comboSky(), generateMipmaps: false });
		s.backgroundBlurriness = blur;
	};
	await render('background sky without mipmaps, sharp', noMipSky(0), undefined, { fromBelow: true });
	const sharpNoMip = rgbAt(-1, 1);
	await render('background sky without mipmaps, blurred', noMipSky(0.6), undefined, { fromBelow: true });
	const blurNoMip = rgbAt(-1, 1);
	expect('backgroundBlurriness blurs a sky without mipmaps', Math.min(sharpNoMip[0], sharpNoMip[2]) < 10 && blurNoMip[0] > 40 && blurNoMip[2] > 40, { sharpNoMip, blurNoMip });
	expect('a sky background follows the view ray and its rotation', skyUp.top[2] > 240 && skyUp.top[0] < 15 && skyUp.bottom[0] > 240 && skyUp.bottom[2] < 15 && skyTurned.top[0] > 240 && skyTurned.bottom[2] > 240 && skyUp.box[0] > 220 && skyUp.box[1] > 220, { skyUp, skyTurned });
	// HDR is tone mapped: 4 × 0.05 = 0.2 → ACES 0.24 → 133; blurred to the 1×1 mip, the three colors mix.
	expect('a sky background takes backgroundIntensity and backgroundBlurriness', skyDim[1] > 115 && skyDim[1] < 170 && skyDim[0] < 10 && skyBlur[0] > 80 && skyBlur[1] > 80 && skyBlur[2] > 80, { skyDim, skyBlur });

	// A cube background (4×4 faces, so the view samples a face's middle): from above, the -Y face (cyan); a 2D image with backgroundMapping 'screen', drawn over
	// the view as it is (sRGB colors are not tone mapped: gray 128 stays 128).
	await render('background cube', (s, _add, _mat, _box, _upload, tex) => {
		const faces = [[255, 0, 0], [0, 255, 0], [255, 255, 255], [0, 255, 255], [0, 0, 255], [255, 255, 0]];
		s.background = tex('BgCube', { width: 4, height: 4, format: 'rgba8unorm-srgb', cube: true, data: new Uint8Array(faces.flatMap((c) => new Array(16).fill([...c, 255]).flat())) });
	});
	const cubeDown = rgbAt(2, 2);
	await render('background screen image', (s, _add, _mat, _box, _upload, tex) => {
		s.background = tex('BgImage', { width: 2, height: 2, format: 'rgba8unorm-srgb', data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 128, 128, 128, 255]), magFilter: 'nearest', minFilter: 'nearest', generateMipmaps: false });
		s.backgroundMapping = 'screen';
	});
	const screen = { topLeft: rgbAt(-4, -4), topRight: rgbAt(4, -4), bottomLeft: rgbAt(-4, 4), bottomRight: rgbAt(4, 4) };
	// backgroundTransform: offset by half in u (the image repeats), the left half shows the right column.
	await render('background screen image, offset', (s, _add, _mat, _box, _upload, tex) => {
		s.background = tex('BgImage', { width: 2, height: 2, format: 'rgba8unorm-srgb', data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 128, 128, 128, 255]), magFilter: 'nearest', minFilter: 'nearest', generateMipmaps: false });
		s.backgroundMapping = 'screen';
		s.backgroundTransform = { offset: [0.5, 0] };
	});
	const shifted = { topLeft: rgbAt(-4, -4), topRight: rgbAt(4, -4) };
	expect('backgroundTransform moves a screen background image', shifted.topLeft[1] > 245 && shifted.topLeft[0] < 10 && shifted.topRight[0] > 245 && shifted.topRight[1] < 10, shifted);
	expect('a cube background shows the face the view looks at', cubeDown[0] < 10 && cubeDown[1] > 245 && cubeDown[2] > 245, { cubeDown });
	expect('a screen background image fills the view upright, untouched', screen.topLeft[0] > 245 && screen.topRight[1] > 245 && screen.bottomLeft[2] > 245 && screen.bottomRight.every((c) => Math.abs(c - 128) < 6), screen);

	await render('bumpMap height ramp', (s, add, mat, box, _upload, tex) => {
		const w = 64;
		const downData = new Uint8Array(w * 2 * 4);
		const upData = new Uint8Array(w * 2 * 4);
		for (let y = 0; y < 2; y++) {
			for (let x = 0; x < w; x++) {
				const hDown = Math.round(255 * (1 - x / (w - 1)));
				const hUp = 255 - hDown;
				const o = (y * w + x) * 4;
				downData.set([hDown, 0, 0, 255], o);
				upData.set([hUp, 0, 0, 255], o);
			}
		}
		const rampDown = tex('RampDown', { width: w, height: 2, format: 'rgba8unorm', data: downData, wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' });
		const rampUp = tex('RampUp', { width: w, height: 2, format: 'rgba8unorm', data: upData, wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' });
		s.add(new SceneNode({ name: 'FacingBump', position: [-3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.9, bumpTexture: rampDown, bumpScale: 2.5 })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'AwayBump', position: [3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.9, bumpTexture: rampUp, bumpScale: 2.5 })), castShadow: false, receiveShadow: false } }));
		add('GrazingSun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: false }, [10, 1.5, 0]);
	});
	expect('bumpTexture + bumpScale tilts shading normal from height gradient', at(-3, 0) > at(3, 0) + 50, { facingSlope: at(-3, 0), awaySlope: at(3, 0) });

	// bumpScale scales the height gradient: at 0 a bumped tile shades exactly like a flat one.
	await render('bumpScale 0', (s, add, mat, box, _upload, tex) => {
		const w = 64;
		const data = new Uint8Array(w * 2 * 4);
		for (let y = 0; y < 2; y++) for (let x = 0; x < w; x++) data.set([Math.round(255 * (1 - x / (w - 1))), 0, 0, 255], (y * w + x) * 4);
		const ramp = tex('RampDown', { width: w, height: 2, format: 'rgba8unorm', data, wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' });
		s.add(new SceneNode({ name: 'ZeroBump', position: [-3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.9, bumpTexture: ramp, bumpScale: 0 })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'Flat', position: [3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.9 })), castShadow: false, receiveShadow: false } }));
		add('GrazingSun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: false }, [10, 1.5, 0]);
	});
	expect('bumpScale 0 leaves the normal flat', Math.abs(at(-3, 0) - at(3, 0)) < 6, { zeroBump: at(-3, 0), flat: at(3, 0) });

	// displacementTexture + displacementScale + displacementBias:
	// Quad starts at x ∈ [-5, -2] with vertex normals (+1, 0, 0); R=1 * scale(4) + bias(-0.5) = +3.5 shifts it onto x ∈ [-1.5, +1.5].
	await render('displacementMap vertex shift', (s, _add, mat, _box, upload, tex) => {
		const disp = tex('DispOne', solidTex([255, 0, 0, 255], 'rgba8unorm'));
		const quad: GeometryData = {
			positions: new Float32Array([-5, 0, 1.5, -2, 0, 1.5, -2, 0, -1.5, -5, 0, -1.5]),
			normals: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]),
			uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
			indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
			bounds: { min: [-6, -1, -2], max: [6, 1, 2] },
		};
		s.add(new SceneNode({
			name: 'Displaced',
			attachment: { kind: 'mesh', geometry: upload('DispQuad', quad), material: mat(unlitMaterial({ baseColor: [1, 1, 1, 1], displacementTexture: disp, displacementScale: 4.0, displacementBias: -0.5 })), castShadow: false, receiveShadow: false },
		}));
	});
	expect('displacementTexture + scale + bias shifts vertices in vertex shader', at(0, 0) > 210 && at(-3.5, 0) < 35, { displacedCenter: at(0, 0), originalSpot: at(-3.5, 0) });

	// alphaTexture (.g channel, Three.js convention): green foreground over red floor; left G=255 (R=B=A=0) stays green, right G=0 (R=B=A=255) discards to red floor.
	await render('alphaMap G-channel mask', (s, _add, mat, box, _upload, tex) => {
		const alphaSplit = tex('AlphaSplit', {
			width: 2,
			height: 2,
			format: 'rgba8unorm',
			data: new Uint8Array([
				0, 255, 0, 0,       255, 0, 255, 255,
				0, 255, 0, 0,       255, 0, 255, 255,
			]),
			magFilter: 'nearest',
			minFilter: 'nearest',
		});
		s.add(new SceneNode({ name: 'RedBg', position: [0, -0.5, 0], scale: [10, 0.2, 10], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1] })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'GreenCutout', position: [0, 0.5, 0], scale: [8, 0.2, 8], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [0, 1, 0, 1], alphaMode: 'mask', alphaCutoff: 0.5, alphaTexture: alphaSplit })), castShadow: false, receiveShadow: false } }));
	});
	const alphaKept = rgbAt(-2, 0);
	const alphaCut = rgbAt(2, 0);
	expect('alphaTexture G channel masks cutout independent of R/B/A', alphaKept[1] > 200 && alphaKept[0] < 25 && alphaCut[0] > 200 && alphaCut[1] < 25, { keptGreen: alphaKept, discardedToRed: alphaCut });

	// Separate roughnessTexture (.g) and metalnessTexture (.b), plus Phong specularTexture (.r):
	await pair('separate roughnessTexture', (tex) => [
		pbrMaterial({ ...blackGloss, roughness: 1.0, roughnessTexture: tex('RoughSmooth', solidTex([255, 10, 255, 255], 'rgba8unorm')) }),
		pbrMaterial({ ...blackGloss, roughness: 1.0, roughnessTexture: tex('RoughDull', solidTex([0, 255, 0, 255], 'rgba8unorm')) }),
	]);
	expect('roughnessTexture G channel controls PBR specular sharpness', at(-2, 0) > 120 && at(2, 0) < 25, { smoothG10: at(-2, 0), dullG255: at(2, 0) });

	await pair(
		'separate metalnessTexture',
		(tex) => [
			pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1.0, roughness: 0.08, metalnessTexture: tex('DielectricB0', solidTex([255, 255, 0, 255], 'rgba8unorm')) }),
			pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1.0, roughness: 0.08, metalnessTexture: tex('MetalB255', solidTex([0, 0, 255, 255], 'rgba8unorm')) }),
		],
		(add) => add('SideSun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: false }, [10, 4, 0]),
	);
	expect('metalnessTexture B channel suppresses diffuse kD on metals', at(-2, 0) > 100 && at(2, 0) < 20, { dielectricB0: at(-2, 0), metalB255: at(2, 0) });

	await pair('phong specularTexture', (tex) => [
		phongMaterial({ baseColor: [0, 0, 0, 1], specularColor: [1, 1, 1], shininess: 96, specularTexture: tex('PhongSpecOn', solidTex([255, 0, 0, 255], 'rgba8unorm')) }),
		phongMaterial({ baseColor: [0, 0, 0, 1], specularColor: [1, 1, 1], shininess: 96, specularTexture: tex('PhongSpecOff', solidTex([0, 255, 255, 255], 'rgba8unorm')) }),
	]);
	expect('Phong specularTexture R channel gates Blinn-Phong highlight', at(-2, 0) > 140 && at(2, 0) < 15, { specR255: at(-2, 0), specR0: at(2, 0) });

	await render('every model, 12 lights', (s, add, mat, box) => {
		floor(s, mat, box, pbrMaterial({ baseColor: [0.8, 0.8, 0.8, 1], roughness: 0.6 }));
		const models = [
			unlitMaterial({ baseColor: [1, 1, 0, 1] }), lambertMaterial(), phongMaterial(), toonMaterial({ rimStrength: 0.5 }), pbrMaterial({ metallic: 0.8 }),
			matcapMaterial(), physicalMaterial({ clearcoat: 1, sheen: 0.5, transmission: 0.5 }),
			customMaterial({ kind: 'graph', key: 'k', color: vec4FromVec3(vec3FromScalars(dot(worldNormal(), lightDir()), f32(0.2), f32(0.2)), f32(1)) }),
		];
		models.forEach((m, i) => s.add(new SceneNode({ name: `Model${i}`, position: [(i - 3.5) * 2, 1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: true, receiveShadow: true } })));
		for (let i = 0; i < 10; i++) add(`Point${i}`, { kind: 'point-light', color: [0.3 + i * 0.07, 0.6, 1], intensity: 10 }, [(i - 5) * 2, 2, 3]);
		add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 50, castShadow: true, target: [0, 0, 0] }, [2, 8, 2]);
		add('Ambient', { kind: 'ambient-light', color: [1, 1, 1], intensity: 0.05 });
		add('Hemi', { kind: 'hemisphere-light', skyColor: [0.5, 0.6, 1], groundColor: [0.3, 0.2, 0.1], intensity: 0.3 });
	}, 'pcf-soft');
	expect('every shading model renders under 12 lights', at(0, 0) > 0, { center: at(0, 0) });

	// Compressed textures: one solid 4x4 block per mip level, built by hand for each format, must
	// draw the same color as the plain RGBA texture beside it (ETC2 can only come within +2 a channel).
	const color: [number, number, number] = [180, 120, 60];
	const blocks: Record<'bc7' | 'etc2' | 'astc', () => Uint8Array> = {
		// BC7 mode 6: 7-bit endpoints with one shared low bit (0 here, as every channel is even), all indices 0.
		bc7: () => {
			const b = new Uint8Array(16);
			let bit = 0;
			const put = (v: number, n: number): void => {
				for (let i = 0; i < n; i++, bit++) if ((v >> i) & 1) b[bit >> 3]! |= 1 << (bit & 7);
			};
			put(1 << 6, 7);
			for (const c of [...color, 255]) { put(c >> 1, 7); put(c >> 1, 7); }
			return b;
		},
		// EAC alpha with multiplier 0 (exactly 255), then an ETC2 differential block: 5-bit color, modifier +2.
		etc2: () => new Uint8Array([255, 0, 0, 0, 0, 0, 0, 0, (color[0] >> 3) << 3, (color[1] >> 3) << 3, (color[2] >> 3) << 3, 0x02, 0, 0, 0, 0]),
		// ASTC void-extent block: one 16-bit color for the whole block.
		astc: () => {
			const b = new Uint8Array([0xfc, 0xfd, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0]);
			const dv = new DataView(b.buffer);
			[...color, 255].forEach((c, i) => dv.setUint16(8 + i * 2, c * 257, true));
			return b;
		},
	};
	const formats: Array<['bc7' | 'etc2' | 'astc', CompressedTextureFormat]> = [['bc7', 'bc7-rgba-unorm-srgb'], ['etc2', 'etc2-rgba8unorm-srgb'], ['astc', 'astc-4x4-unorm-srgb']];
	const tested: string[] = [];
	for (const [codec, format] of formats) {
		let supported = false;
		await render(`compressed ${codec}`, (s, _add, mat, box, _upload, tex) => {
			supported = deviceFormats.has(format);
			if (!supported) return;
			const one = blocks[codec]();
			const level = (n: number): Uint8Array => { const out = new Uint8Array(n * 16); for (let i = 0; i < n; i++) out.set(one, i * 16); return out; };
			// 8x8 with levels 4x4, 2x2 and 1x1 (each still one block).
			const compressed = tex(`C-${codec}`, { width: 8, height: 8, format, data: level(4), mipmaps: [level(1), level(1), level(1)] });
			const plain = tex('Plain', solidTex([...color, 255], 'rgba8unorm-srgb'));
			s.add(new SceneNode({ name: 'Compressed', position: [-3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColorTexture: compressed })), castShadow: false, receiveShadow: false } }));
			s.add(new SceneNode({ name: 'Plain', position: [3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColorTexture: plain })), castShadow: false, receiveShadow: false } }));
		});
		if (!supported) continue;
		tested.push(codec);
		expect(`compressed ${format} samples like RGBA`, at(-3, 0) > 60 && Math.abs(at(-3, 0) - at(3, 0)) <= 6, { compressed: at(-3, 0), plain: at(3, 0) });
	}
	// A device with none is fine (the loader then asks the transcoder for RGBA), so this is only recorded.
	expect('compressed formats tested on this device', true, { tested, available: [...deviceFormats] });

	// depthTest: false draws through the white slab above it; a plain mesh there stays hidden. A skeleton helper's
	// bones (on top by default) show through it too, in their color.
	await render('depth-test overlay', (s, _add, mat, box) => {
		const slab = (name: string, position: Vec3, scale: Vec3, m: MaterialData): void => void s.add(new SceneNode({ name, position, scale, attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } }));
		slab('Cover', [0, 3, 0], [14, 0.2, 14], unlitMaterial({ baseColor: [1, 1, 1, 1] }));
		slab('Overlay', [-3, 0, -3], [2, 0.2, 2], unlitMaterial({ baseColor: [1, 0, 0, 1], depthTest: false }));
		slab('Hidden', [3, 0, -3], [2, 0.2, 2], unlitMaterial({ baseColor: [0, 1, 0, 1] }));
	}, undefined, {
		bake: async (s, renderer) => {
			const j0 = new SceneNode({ name: 'j0', position: [-3, 0, 3] });
			j0.add(new SceneNode({ name: 'j1', position: [6, 0, 0] }));
			s.add(j0);
			createSkeletonHelper(s, renderer, { joints: [j0, j0.children[0]!] });
		},
	});
	{
		const [r, g, b] = rgbAt(-3, -3), [hr, hg, hb] = rgbAt(3, -3), [wr, , wb] = rgbAt(0, 0), [br, bg, bb] = rgbAt(-1.2, 3);
		expect('depthTest: false draws over a nearer mesh', r > 200 && g < 40 && b < 40, { overlay: [r, g, b] });
		expect('a plain mesh behind it stays hidden', hr > 200 && hg > 200 && hb > 200, { hidden: [hr, hg, hb], cover: [wr, wb] });
		expect('skeleton helper bones draw on top in their color', br < wr - 30 && bg < bb && bb >= wb - 5, { bone: [br, bg, bb], cover: [wr, wb] });
	}

	// Fog: linear fog blends a far red mesh toward green fog color, while a fog: false mesh stays pure red.
	await render('fog linear + opt-out', (s, _add, mat, box) => {
		s.fog = { kind: 'linear', color: [0, 1, 0], near: 10, far: 18 };
		s.add(new SceneNode({ name: 'Fogged', position: [-3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1], toneMapped: false })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'NoFog', position: [3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1], fog: false, toneMapped: false })), castShadow: false, receiveShadow: false } }));
	});
	{
		const [fr, fg, fb] = rgbAt(-3, 0), [nr, ng, nb] = rgbAt(3, 0);
		expect('linear fog blends far red mesh toward green', fg > 140 && fr < 210 && fb < 20, { fogged: [fr, fg, fb] });
		expect('fog: false material ignores scene fog', nr > 240 && ng < 10 && nb < 10, { noFog: [nr, ng, nb] });
	}

	// Clipping planes: local plane + clipShadows cuts a blocker and its shadow in half at x >= 0 while the floor stays unclipped;
	// global clipping plane cuts everything at z > 5.
	await render('clipping planes + clipShadows', (s, add, mat, box) => {
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true }, [0, 10, 0.01]);
		s.add(new SceneNode({ name: 'Floor', position: [0, 0, 0], scale: [14, 0.2, 14], attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [0.8, 0.8, 0.8, 1] })), castShadow: false, receiveShadow: true } }));
		// Blocker at y=3 spans x=[-5, 5]; local plane x <= 0 clips the x > 0 half away (both visually and in shadow).
		s.add(new SceneNode({ name: 'Blocker', position: [0, 3, -2], scale: [10, 0.2, 2], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1], clippingPlanes: [[-1, 0, 0, 0]], clipShadows: true, toneMapped: false })), castShadow: true, receiveShadow: false } }));
		// Local clipIntersection: two planes (x <= 0 and z <= 3) with intersection discard only the (+x, +z) quadrant.
		s.add(new SceneNode({
			name: 'LocalClip', position: [0, 2, 3], scale: [6, 0.2, 4],
			attachment: {
				kind: 'mesh', geometry: box,
				material: mat(unlitMaterial({ baseColor: [0, 0, 1, 1], clippingPlanes: [[-1, 0, 0, 0], [0, 0, -1, 3]], clipIntersection: true, toneMapped: false })),
				castShadow: false, receiveShadow: false,
			},
		}));
	}, 'pcf', { rendererOpts: { clippingPlanes: [[0, 0, -1, 5]] } });
	{
		// Floor is at y=0, Blocker at y=3 z=-2. At x=-2.5 z=-2 blocker is visible (red); at x=+2.5 z=-2 blocker is clipped so lit floor shows!
		// At z=+6, the global plane z <= 5 clips the floor away to the dark clear color.
		const [lr, lg] = rgbAt(-2.5, -2), [rr, rg, rb] = rgbAt(2.5, -2), [gr, gg, gb] = rgbAt(0, 6);
		expect('local clip plane + clipShadows discards x > 0 half and its shadow while global clip cuts z > 5', lr > 200 && lg < 20 && rr > 100 && rg > 100 && rb > 100 && gr < 40 && gg < 40 && gb < 40, { kept: [lr, lg], clippedFloor: [rr, rg, rb], globalCut: [gr, gg, gb] });
	}
	// Cut caps: a 3-tall box cut at y = 1.5 with clipCaps shows a lid there, lit as the top of a solid 1.5-tall box
	// would be. The same cut without caps shows its hollow inside, and a capped box no plane reaches looks plain.
	await render('clip caps', (s, add, mat, box) => {
		floor(s, mat, box);
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true }, [2, 10, 4]);
		const solid = (name: string, position: Vec3, scale: Vec3, m: MaterialData) => s.add(new SceneNode({ name, position, scale, attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: true, receiveShadow: true } }));
		const red = (extra: Partial<MaterialData>) => lambertMaterial({ baseColor: [1, 0.2, 0.1, 1], ...extra });
		solid('Capped', [-4, 1.5, 0], [3, 3, 3], red({ clippingPlanes: [[0, -1, 0, 1.5]], clipCaps: true }));
		solid('Reference', [4, 0.75, 0], [3, 1.5, 3], red({}));
		solid('Hollow', [-4, 1.5, 5], [3, 3, 3], red({ clippingPlanes: [[0, -1, 0, 1.5]] }));
		solid('Uncut', [4, 0.75, 5], [3, 1.5, 3], red({ clippingPlanes: [[0, -1, 0, 10]], clipCaps: true }));
	}, 'pcf');
	{
		// Seen from 14 units up, a point 1.5 high shows 14 / 12.5 times farther from the view's center.
		const top = (x: number, z: number) => rgbAt(x * (14 / 12.5), z * (14 / 12.5));
		const lid = top(-4, 0), ref = top(4, 0), hollow = top(-4, 5), uncut = top(4, 5);
		const gap = (a: number[], b: number[]) => Math.max(...a.map((v, k) => Math.abs(v - b[k]!)));
		expect('clipCaps: the cut shows a lid, lit as the top of a solid box at that height', gap(lid, ref) <= 3, { lid, ref });
		expect('clipCaps: without caps the same cut shows its hollow inside', gap(hollow, ref) > 20, { hollow, ref });
		expect('clipCaps: a capped mesh that no plane cuts draws as usual', gap(uncut, ref) <= 3, { uncut, ref });
	}

	// Rect area lights, against ground truth on a floor drawn without tone mapping (so a pixel is the sRGB encoding
	// of its light). A 2 × 1 light 3 above the floor faces down: a white Lambert floor gets its luminance times the
	// rectangle's exact form factor (the edge integral), and a rough metal floor GGX integrated over the rectangle.
	// Aimed up, the same light leaves the floor dark: it shines from one side.
	{
		const enc = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
		const sub = (a: number[], b: number[]) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
		const nrm = (a: number[]) => { const l = Math.hypot(a[0]!, a[1]!, a[2]!); return [a[0]! / l, a[1]! / l, a[2]! / l]; };
		const crs = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
		const dt = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
		// Centered at (0, 3, 0), 2 wide along X and 1 along Z, facing -Y.
		const corners = [[1, 3, 0.5], [-1, 3, 0.5], [-1, 3, -0.5], [1, 3, -0.5]];
		const formFactor = (P: number[]) => {
			let f = 0;
			for (let i = 0; i < 4; i++) {
				const a = nrm(sub(corners[i]!, P)), b = nrm(sub(corners[(i + 1) % 4]!, P));
				f += Math.acos(Math.min(1, Math.max(-1, dt(a, b)))) * dt(nrm(crs(a, b)), [0, 1, 0]);
			}
			return Math.abs(f) / (2 * Math.PI);
		};
		// GGX × cos with height-correlated Smith masking, integrated over the rectangle (dω = cos θlight dA / d²).
		const ggxRect = (P: number[], alpha: number) => {
			const V = nrm(sub([0, 14, 0], P));
			const lam = (c: number) => (c >= 1 ? 0 : 0.5 * (-1 + Math.sqrt(1 + alpha * alpha * (1 / (c * c) - 1))));
			let sum = 0;
			const n = 160;
			for (let j = 0; j < n; j++)
				for (let i = 0; i < n; i++) {
					const q = [-1 + (2 * (i + 0.5)) / n, 3, -0.5 + (j + 0.5) / n];
					const d = sub(q, P), dist = Math.hypot(d[0]!, d[1]!, d[2]!), L = nrm(d);
					const H = nrm([V[0]! + L[0]!, V[1]! + L[1]!, V[2]! + L[2]!]);
					const den = H[1]! * H[1]! * (alpha * alpha - 1) + 1;
					const D = (alpha * alpha) / (Math.PI * den * den);
					const brdfCos = (D / (4 * V[1]!)) / (1 + lam(V[1]!) + lam(L[1]!));
					sum += (brdfCos * L[1]!) / (dist * dist);
				}
			return (sum * 2) / (n * n);
		};
		const rect = (target: Vec3): NodeAttachment => ({ kind: 'rect-area-light', color: [1, 1, 1], intensity: 6, width: 2, height: 1, target });
		const pts: Array<[number, number]> = [[0, 0], [1.5, 0.5], [-3, -2], [4, 3]];
		await render('rect area light: diffuse', (s, add, mat, box) => {
			floor(s, mat, box, lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false }));
			add('Panel', rect([0, 0, 0]), [0, 3, 0]);
		});
		const diffuse = pts.map(([x, z]) => ({ at: [x, z], got: rgbAt(x, z)[1], want: enc(6 * formFactor([x, 0, z])) }));
		expect('rect area light: diffuse light is its luminance times the exact form factor', diffuse.every((d) => Math.abs(d.got - d.want) <= 4), diffuse);
		await render('rect area light: specular', (s, add, mat, box) => {
			floor(s, mat, box, pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 0.5, toneMapped: false }));
			add('Panel', { ...(rect([0, 0, 0]) as RectAreaLightAttachment), intensity: 1.5 }, [0, 3, 0]);
		});
		const specular = pts.map(([x, z]) => {
			const want = 1.5 * ggxRect([x, 0, z], 0.25);
			return { at: [x, z], got: rgbAt(x, z)[1], want: enc(want), lo: enc(want * 0.88), hi: enc(want * 1.12) };
		});
		expect('rect area light: a rough metal reflects it as GGX integrated over the rectangle (within 12%)', specular.every((d) => d.got >= d.lo - 2 && d.got <= d.hi + 2), specular);
		await render('rect area light: one-sided', (s, add, mat, box) => {
			floor(s, mat, box, lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false }));
			add('Panel', rect([0, 10, 0]), [0, 3, 0]);
		});
		const back = Math.max(...pts.map(([x, z]) => rgbAt(x, z)[1]));
		expect('rect area light: it shines from its front only', back <= 1, { back });
		// Every lit model takes it: a tile of each under the same light, with the highlight-less models diffuse only.
		const models: Array<[string, MaterialData]> = [
			['pbr', pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 0.5, roughness: 0.4 })],
			['physical', physicalMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.4, clearcoat: 0.5 })],
			['phong', phongMaterial({ baseColor: [1, 1, 1, 1], shininess: 30 })],
			['lambert', lambertMaterial({ baseColor: [1, 1, 1, 1] })],
			['toon', toonMaterial({ baseColor: [1, 1, 1, 1] })],
		];
		await render('rect area light: every lit model', (s, add, mat, box) => {
			models.forEach(([name, m], i) => s.add(new SceneNode({ name, position: [-4 + i * 2, 0, 0], scale: [1.6, 0.2, 1.6], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } })));
			add('Panel', { ...(rect([0, 0, 0]) as RectAreaLightAttachment), width: 10 }, [0, 3, 0]);
		});
		const lit = Object.fromEntries(models.map(([name], i) => [name, rgbAt(-4 + i * 2, 0)[1]]));
		expect('rect area light: lights every lit shading model', Object.values(lit).every((v) => v > 40), lit);
		// Soft shadows from a post standing on the floor, against the light from the part of the rectangle each
		// point sees past the post (the form factor integrated with visibility): sharp at its foot, softer away.
		const post = { lo: [1.3, 0, -0.2], hi: [1.7, 1.2, 0.2] };
		const blocked = (P: number[], Q: number[], b = post) => {
			let t0 = 0, t1 = 1;
			for (let k = 0; k < 3; k++) {
				const d = Q[k]! - P[k]!;
				if (Math.abs(d) < 1e-9) { if (P[k]! < b.lo[k]! || P[k]! > b.hi[k]!) return false; continue; }
				const a = (b.lo[k]! - P[k]!) / d, c = (b.hi[k]! - P[k]!) / d;
				t0 = Math.max(t0, Math.min(a, c));
				t1 = Math.min(t1, Math.max(a, c));
			}
			return t0 < t1;
		};
		const visibleFF = (P: number[], b = post) => {
			let sum = 0;
			const n = 96;
			for (let j = 0; j < n; j++)
				for (let i = 0; i < n; i++) {
					const q = [-1 + (2 * (i + 0.5)) / n, 3, -0.5 + (j + 0.5) / n];
					if (blocked(P, q, b)) continue;
					const d = sub(q, P), dist2 = dt(d, d);
					sum += (d[1]! * d[1]!) / (dist2 * dist2);
				}
			return (sum * 2) / (n * n) / Math.PI;
		};
		await render('rect area light: soft shadow', (s, add, mat, box) => {
			floor(s, mat, box, lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false }));
			s.add(new SceneNode({ name: 'Post', position: [1.5, 0.6, 0], scale: [0.4, 1.2, 0.4], attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false })), castShadow: true, receiveShadow: true } }));
			add('Panel', { ...(rect([0, 0, 0]) as RectAreaLightAttachment), castShadow: true, shadow: { intensity: 1 } }, [0, 3, 0]);
		});
		// The share of the unshadowed light that arrives, averaged over a 5 × 5 pixel patch (the filter's taps are jittered).
		const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
		const share = (x: number) => {
			let g = 0;
			for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) g += lin(rgbAt(x + dx * 0.03, dz * 0.03)[1]);
			return g / 25 / (6 * formFactor([x, 0, 0]));
		};
		const profile = Array.from({ length: 10 }, (_, k) => 2 + k * 0.2).map((x) => ({ x: +x.toFixed(1), got: +share(x).toFixed(2), want: +(visibleFF([x, 0, 0]) / formFactor([x, 0, 0])).toFixed(2) }));
		expect('rect area light: soft shadow, from umbra at the foot of a post through its penumbra, within 0.1 of the light seen past it', profile.every((d) => Math.abs(d.got - d.want) <= 0.1), profile);
		// The post's top (seen at 1.5 × 14 / 12.8 from the camera 14 above), lit and not shadowing itself; the floor around, unshadowed.
		const top = { got: rgbAt((1.5 * 14) / 12.8, 0)[1], want: enc(6 * formFactor([1.5, 1.2, 0])) };
		const open = ([[-2.3, 0], [0, 0], [0, -2.5], [3.8, 0]] as Array<[number, number]>).map(([x, z]) => ({ at: [x, z], got: rgbAt(x, z)[1], want: enc(6 * formFactor([x, 0, z])) }));
		expect('rect area light: shadows leave lit surfaces, the caster\'s own included, as they were', [top, ...open].every((d) => Math.abs(d.got - d.want) <= 3), { top, open });
		// A wall that ends 0.2 under the light: its center alone sees past the top where the light's far half doesn't.
		const wall = { lo: [0.8, 0, -3], hi: [0.9, 2.8, 3] };
		await render('rect area light: wall up to the light', (s, add, mat, box) => {
			const white = lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false });
			floor(s, mat, box, white);
			s.add(new SceneNode({ name: 'Wall', position: [0.85, 1.4, 0], scale: [0.1, 2.8, 6], attachment: { kind: 'mesh', geometry: box, material: mat(white), castShadow: true, receiveShadow: true } }));
			add('Panel', { ...(rect([0, 0, 0]) as RectAreaLightAttachment), castShadow: true, shadow: { intensity: 1 } }, [0, 3, 0]);
		});
		const beyond = [1.3, 1.5, 1.8, 2.2, 2.6, 3].map((x) => ({ x, got: +share(x).toFixed(2), want: +(visibleFF([x, 0, 0], wall) / formFactor([x, 0, 0])).toFixed(2) }));
		expect('rect area light: behind a wall that almost reaches it, within 0.1 of the light seen past it', beyond.every((d) => Math.abs(d.got - d.want) <= 0.1), beyond);
		// Past 60° off the light's axis: a light facing +X, 1.5 above the floor (2 wide along Z, 1 high). A thin shelf near
		// it shadows the floor 60–75° off its axis (beside it; under it is hidden from the camera above), against the light from the part of the rectangle each point sees
		// past it (both integrated numerically). So does a post standing on the floor there, a thick blocker beside what
		// it shadows: what the light's center sees of it is its near side, and its back closes the shadow at its foot.
		{
			type Box3 = { lo: number[]; hi: number[] };
			const hit = (b: Box3, P: number[], Q: number[]) => {
				let t0 = 0, t1 = 1;
				for (let k = 0; k < 3; k++) {
					const d = Q[k]! - P[k]!;
					if (Math.abs(d) < 1e-9) { if (P[k]! < b.lo[k]! || P[k]! > b.hi[k]!) return false; continue; }
					const a = (b.lo[k]! - P[k]!) / d, c = (b.hi[k]! - P[k]!) / d;
					t0 = Math.max(t0, Math.min(a, c));
					t1 = Math.min(t1, Math.max(a, c));
				}
				return t0 < t1;
			};
			const sideFF = (P: number[], b?: Box3) => {
				let sum = 0;
				const n = 96;
				for (let j = 0; j < n; j++)
					for (let i = 0; i < n; i++) {
						const q = [0, 1 + (j + 0.5) / n, -1 + (2 * (i + 0.5)) / n];
						if (b && hit(b, P, q)) continue;
						const d = sub(q, P), d2 = dt(d, d);
						sum += (d[1]! * -d[0]!) / (d2 * d2);
					}
				return (sum * 2) / (n * n) / Math.PI;
			};
			const shelf: Box3 = { lo: [0.3, 0.49, -0.3], hi: [0.9, 0.51, 0.3] };
			const post: Box3 = { lo: [0.3, 0, -0.1], hi: [0.5, 0.5, 0.1] };
			const scene = (b: Box3) => (s: SceneGraph, add: AddFn, mat: MatFn, box: Box) => {
				floor(s, mat, box, lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false }));
				const c = [0, 1, 2].map((k) => (b.lo[k]! + b.hi[k]!) / 2) as Vec3, size = [0, 1, 2].map((k) => b.hi[k]! - b.lo[k]!) as Vec3;
				s.add(new SceneNode({ name: 'Blocker', position: c, scale: size, attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false })), castShadow: true, receiveShadow: true } }));
				add('Window', { kind: 'rect-area-light', color: [1, 1, 1], intensity: 6, width: 2, height: 1, target: [5, 1.5, 0], castShadow: true, shadow: { intensity: 1 } }, [0, 1.5, 0]);
			};
			const at = (x: number, z: number) => {
				let g = 0;
				for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) g += lin(rgbAt(x + dx * 0.02, z + dz * 0.02)[1]);
				return g / 25 / (6 * sideFF([x, 0, z]));
			};
			const measure = (b: Box3, pts: Array<[number, number]>) => pts.map(([x, z]) => ({
				at: [x, z],
				offAxis: Math.round((Math.atan2(Math.hypot(1.5, z), x) * 180) / Math.PI),
				got: +at(x, z).toFixed(2),
				want: +(sideFF([x, 0, z], b) / sideFF([x, 0, z])).toFixed(2),
			}));
			await render('rect area light: shadow past 60°', scene(shelf));
			const wide = measure(shelf, [[0.5, 0.4], [0.6, 0.45], [0.7, -0.45], [0.8, 0.4], [0.6, 0.6], [0.5, -0.7], [1.0, 0], [1.3, 0]]);
			expect('rect area light: shadows past 60° off its axis, within 0.1 of the light seen past the blocker', wide.every((d) => Math.abs(d.got - d.want) <= 0.1), wide);
			await render('rect area light: post past 60°', scene(post));
			const foot = measure(post, [[0.58, 0], [0.62, 0], [0.7, 0], [0.8, 0], [1, 0]]);
			expect('rect area light: a post 68° off its axis shadows the floor at its foot, within 0.15 of the light seen past it', foot.every((d) => Math.abs(d.got - d.want) <= 0.15), foot);
		}
		// A range: the light fades by how far the rectangle's nearest point is, as other lights do by theirs, to none at it.
		await render('rect area light: range', (s, add, mat, box) => {
			floor(s, mat, box, lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false }));
			add('Panel', { ...(rect([0, 0, 0]) as RectAreaLightAttachment), range: 5 }, [0, 3, 0]);
		});
		const faded = ([[0, 0], [1.5, 0], [0, 2], [-3, 0], [3, 2], [5.2, 0]] as Array<[number, number]>).map(([x, z]) => {
			const d = Math.hypot(Math.max(Math.abs(x) - 1, 0), 3, Math.max(Math.abs(z) - 0.5, 0));
			return { at: [x, z], got: rgbAt(x, z)[1], want: enc(6 * formFactor([x, 0, z]) * Math.max(1 - (d / 5) ** 4, 0) ** 2) };
		});
		expect('rect area light: a range fades it out by the distance to the rectangle', faded.every((d) => Math.abs(d.got - d.want) <= 4) && faded.at(-1)!.want === 0 && faded[0]!.want > 100, faded);
		// With VSM, the same shadow through the other lights' filter: dark at the post's foot, the open floor as it was.
		await render('rect area light: VSM shadow', (s, add, mat, box) => {
			floor(s, mat, box, lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false }));
			s.add(new SceneNode({ name: 'Post', position: [1.5, 0.6, 0], scale: [0.4, 1.2, 0.4], attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false })), castShadow: true, receiveShadow: true } }));
			add('Panel', { ...(rect([0, 0, 0]) as RectAreaLightAttachment), castShadow: true, shadow: { intensity: 1 } }, [0, 3, 0]);
		}, 'vsm');
		const vsm = { foot: +share(2.1).toFixed(2), open: rgbAt(-2.3, 0)[1], want: enc(6 * formFactor([-2.3, 0, 0])) };
		expect('rect area light: shadows with shadowType: \'vsm\'', vsm.foot < 0.3 && Math.abs(vsm.open - vsm.want) <= 3, vsm);
	}

	// Spot light cookies: a 2×2 picture (red, green / blue, white), nearest-filtered. It shows upright as seen from
	// the light, so from above a spot aimed straight down (its up then -Z, as Three.js's) lays it out as drawn,
	// and so does one tilted toward -Z (up +Y). The white quarter lights as a spot without a cookie does.
	{
		const quad: TextureData = { width: 2, height: 2, format: 'rgba8unorm', data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]), magFilter: 'nearest', minFilter: 'nearest', generateMipmaps: false };
		const solid = (r: number, g: number, b: number): TextureData => ({ width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([r, g, b, 255]), generateMipmaps: false });
		const white = lambertMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false });
		const spot = (extra: Partial<SpotLightAttachment> = {}): NodeAttachment => ({ kind: 'spot-light', color: [1, 1, 1], intensity: 30, castShadow: false, angle: 0.5, target: [0, 0, 0], ...extra });
		const corners: Array<[number, number, 0 | 1 | 2 | 'w']> = [[-1, -1, 0], [1, -1, 1], [-1, 1, 2], [1, 1, 'w']];
		const tinted = (expectWhite: number) => corners.map(([x, z, c]) => {
			const rgb = rgbAt(x, z);
			const ok = c === 'w' ? Math.abs(rgb[0] - expectWhite) <= 3 && Math.abs(rgb[1] - expectWhite) <= 3 && Math.abs(rgb[2] - expectWhite) <= 3 : rgb[c] > 40 && rgb.every((v, k) => k === c || v <= 2);
			return { at: [x, z], rgb, ok };
		});
		await render('spot light: no cookie', (s, add, mat, box) => {
			floor(s, mat, box, white);
			add('Spot', spot(), [0, 6, 0]);
		});
		const plain = rgbAt(1, 1)[1];
		await render('spot light cookie: straight down', (s, add, mat, box, _u, tex) => {
			floor(s, mat, box, white);
			add('Spot', spot({ map: tex('Quad', quad) }), [0, 6, 0]);
		});
		const down = tinted(plain);
		expect('spot light cookie: projected upright from the light (aimed straight down, up -Z)', down.every((d) => d.ok), { plain, down });
		const outside = rgbAt(5, 0)[1];
		await render('spot light cookie: shadows', (s, add, mat, box, _u, tex) => {
			floor(s, mat, box, white);
			blocker(s, mat, box, 'Post', [-1.2, 1, 1.2], [0.3, 0.3, 0.3]);
			add('Spot', spot({ map: tex('Quad', quad), castShadow: true, shadow: { intensity: 1 } }), [0, 6, 0]);
		});
		const shadowed = tinted(plain).filter((d) => d.at[0]! > 0 || d.at[1]! < 0);
		expect('spot light cookie: with castShadow, the same picture, and the shadow in it', shadowed.every((d) => d.ok) && rgbAt(-1.4, 1.4)[2] < 10 && outside <= 2, { shadowed, shade: rgbAt(-1.4, 1.4), outside });
		await render('spot light cookie: tilted', (s, add, mat, box, _u, tex) => {
			floor(s, mat, box, white);
			add('Spot', spot({ map: tex('Quad', quad), intensity: 60, angle: 0.7 }), [0, 5, 5]);
		});
		const tilted = corners.map(([x, z, c]) => ({ at: [x, z], rgb: rgbAt(x, z), ok: c === 'w' ? rgbAt(x, z).every((v) => v > 20) : rgbAt(x, z)[c] > 20 && rgbAt(x, z).every((v, k) => k === c || v <= 2) }));
		expect('spot light cookie: projected upright from the light (tilted, up +Y)', tilted.every((d) => d.ok), tilted);
		// Two lights, two textures: each light keeps its own.
		await render('spot light cookie: two textures', (s, add, mat, box, _u, tex) => {
			floor(s, mat, box, white);
			add('Red', spot({ map: tex('Red', solid(255, 0, 0)), target: [-4, 0, 0] }), [-4, 6, 0]);
			add('Blue', spot({ map: tex('Blue', solid(0, 0, 255)), target: [4, 0, 0] }), [4, 6, 0]);
			add('Plain', spot({ target: [0, 0, 5] }), [0, 6, 5]);
		});
		const two = { red: rgbAt(-4, 0), blue: rgbAt(4, 0), plain: rgbAt(0, 5) };
		expect('spot light cookie: each light its own texture, and lights without one untinted', two.red[0] > 40 && two.red[1] + two.red[2] <= 4 && two.blue[2] > 40 && two.blue[0] + two.blue[1] <= 4 && Math.abs(two.plain[0] - two.plain[2]) <= 2 && two.plain[0] > 40, two);
		// Six lights, six textures (past the 4 a frame could have before): each its own, from layers of one array.
		const hues: Array<[number, number, number]> = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [0, 255, 255], [255, 0, 255], [255, 255, 0]];
		const at6 = hues.map((_, i): [number, number] => [(i % 3) * 4 - 4, i < 3 ? -3 : 3]);
		await render('spot light cookie: six textures', (s, add, mat, box, _u, tex) => {
			floor(s, mat, box, white);
			hues.forEach((h, i) => add(`C${i}`, spot({ map: tex(`C${i}`, solid(...h)), target: [at6[i]![0], 0, at6[i]![1]], angle: 0.25 }), [at6[i]![0], 6, at6[i]![1]]));
		});
		const six = hues.map((h, i) => {
			const rgb = rgbAt(...at6[i]!);
			return { hue: h, rgb, ok: rgb.every((v, k) => (h[k] ? v > 40 : v <= 4)) };
		});
		expect('spot light cookie: six lights, six textures, each its own', six.every((d) => d.ok), six);
		/** Whether the floor at each `[x, z]` is `c`'s color: 0 to 2 a channel, 'w' white. */
		const colors = (at: ReadonlyArray<readonly [number, number, 0 | 1 | 2 | 'w']>) => at.map(([x, z, c]) => {
			const rgb = rgbAt(x, z);
			return { at: [x, z], c, rgb, ok: rgb.every((v, k) => (c === 'w' || k === c ? v > 40 : v <= 3)) };
		});
		// A directional light's: one copy centered on its axis, 4 units wide, and the same again beside it.
		await render('directional light cookie', (s, add, mat, box, _u, tex) => {
			floor(s, mat, box, white);
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: false, target: [0, 0, 0], map: tex('Quad', quad), mapExtent: 2 }, [0, 10, 0]);
		});
		const sun = colors([[0, 0], [4, 0], [-4, 4], [0, -4]].flatMap(([x, z]) => corners.map(([cx, cz, c]) => [x! + cx, z! + cz, c] as const)));
		expect('directional light cookie: upright, centered on the light, and repeated', sun.every((d) => d.ok), sun);
		// A point light's: equirectangular about its node. From above, the picture's lower half goes around the light.
		const around: TextureData = { width: 4, height: 2, format: 'rgba8unorm', data: new Uint8Array([[1, 1, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]].flatMap((c) => [...c.map((v) => v * 255), 255])), magFilter: 'nearest', minFilter: 'nearest', generateMipmaps: false };
		const turns: Array<[string, Vec3, number, ReadonlyArray<0 | 1 | 2 | 'w'>]> = [
			// The colors at (-, -), (+, -), (+, +) and (-, +).
			['as it is', [0, 1, 0], 0, [0, 1, 2, 'w']],
			['turned a quarter about Y', [0, 1, 0], Math.PI / 2, [1, 2, 'w', 0]],
			['upside down', [1, 0, 0], Math.PI, [2, 1, 0, 'w'].map((c) => c as 0 | 1 | 2 | 'w')],
		];
		for (const [how, axis, angle, want] of turns) {
			await render(`point light cookie ${how}`, (s, _add, mat, box, _u, tex) => {
				floor(s, mat, box, white);
				s.add(new SceneNode({ name: 'Lamp', position: [0, 3, 0], quaternion: quatFromAxisAngle([0, 0, 0, 1], axis, angle), attachment: { kind: 'point-light', color: [1, 1, 1], intensity: 12, map: tex('Around', around) } }));
			});
			const got = colors([[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]].map(([x, z], i) => [x!, z!, want[i]!] as const));
			expect(`point light cookie: all around the light, ${how}`, got.every((d) => d.ok), got);
		}
		// Where the picture's ends meet, no line shows: nor does one where it is seen from below its pole.
		await render('point light cookie: seam', (s, add, mat, box, _u, tex) => {
			floor(s, mat, box, white);
			add('Lamp', { kind: 'point-light', color: [1, 1, 1], intensity: 12, map: tex('Even', { ...solid(200, 200, 200), width: 64, height: 32, data: new Uint8Array(64 * 32 * 4).map((_, i) => (i % 4 < 3 ? 120 + 100 * Math.cos(((i >> 2) % 64) / 64 * 2 * Math.PI) : 255)) , generateMipmaps: true }) }, [0, 3, 0]);
		});
		const across = Array.from({ length: 13 }, (_, i) => rgbAt(-3, (i - 6) * 0.05)[1]);
		expect('point light cookie: no seam where its picture closes', Math.max(...across) - Math.min(...across) <= 3 && across[0]! > 40, { across });
		// Compressed textures and render targets, copied on the GPU; a target drawn again changes the light.
		const own = formats.find(([, f]) => deviceFormats.has(f));
		if (own) {
			await render('spot light cookie: compressed', (s, add, mat, box, _u, tex) => {
				floor(s, mat, box, white);
				add('A', spot({ map: tex('Block', { width: 4, height: 4, format: own[1], data: blocks[own[0]](), generateMipmaps: false }), target: [-4, 0, 0] }), [-4, 6, 0]);
				add('B', spot({ map: tex('Same', { ...solid(...color), format: 'rgba8unorm-srgb' }), target: [4, 0, 0] }), [4, 6, 0]);
			});
			const pair = { compressed: rgbAt(-4, 0), plain: rgbAt(4, 0) };
			expect('spot light cookie: a compressed texture lights as the same picture uncompressed', pair.plain[0] > 40 && pair.plain[0] > pair.plain[2] + 20 && pair.compressed.every((v, k) => Math.abs(v - pair.plain[k]!) <= 4), { format: own[1], ...pair });
		}
		for (const again of [false, true]) {
			await render(`spot light cookie: render target${again ? ', drawn again' : ''}`, (s, _add, mat, box) => floor(s, mat, box, white), undefined, {
				customRender: (s, cam, renderer) => {
					const rt = createRenderTarget(s, renderer, { width: 64, height: 64, format: 'rgba8unorm', label: 'Slide' });
					const slide = new SceneGraph();
					slide.add(new SceneNode({ name: 'Half', position: [-5, 0, 0], scale: [10, 0.1, 30], attachment: { kind: 'mesh', geometry: uploadGeometry(slide, renderer, 'B', createBoxGeometry(1)), material: registerMaterial(slide, 'M', unlitMaterial({ baseColor: [0, 0, 1, 1], toneMapped: false })), castShadow: false, receiveShadow: false } }));
					const eye = new SceneNode({ name: 'Eye', position: [0, 14, 0], quaternion: quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -Math.PI / 2), attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
					slide.add(eye);
					s.add(new SceneNode({ name: 'Spot', position: [0, 6, 0], attachment: spot({ map: rt.texture }) }));
					slide.background = [1, 0, 0];
					renderToTarget(renderer, slide, eye, rt, 1);
					lastStats = renderer.render(s, cam, 1);
					if (!again) return;
					slide.background = [0, 1, 0];
					renderToTarget(renderer, slide, eye, rt, 1);
					lastStats = renderer.render(s, cam, 1);
				},
			});
			const halves = colors([[-1, 0, 2], [1, 0, again ? 1 : 0]]);
			expect(`spot light cookie: a render target${again ? ", and its next picture once it's drawn again" : ''}`, halves.every((d) => d.ok), halves);
		}
	}

	// Materials past the device's texture units. Separate occlusion, roughness and metalness maps merged into one
	// texture (as if the device had 4 units) look as they do unmerged.
	{
		const grey = (v: number): TextureData => ({ width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([v, v, v, 255]), generateMipmaps: false });
		const build = (s: SceneGraph, add: AddFn, mat: MatFn, box: Box, _u: UploadFn, tex: TexFn): void => {
			floor(s, mat, box, pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 1, toneMapped: false, baseColorTexture: tex('B', { width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array([200, 120, 60, 255]), generateMipmaps: false }), occlusionTexture: tex('O', grey(120)), roughnessTexture: tex('R', grey(150)), metalnessTexture: tex('M', grey(90)) }));
			add('Sky', { kind: 'hemisphere-light', skyColor: [1, 1, 1], groundColor: [0.3, 0.3, 0.3], intensity: 1.5 });
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: false, target: [0, 0, 0] }, [3, 10, 2]);
		};
		await render('texture budget: unmerged', build);
		const want = rgbAt(0, 0);
		let merged = 0;
		await render('texture budget: merged', build, undefined, {
			bake: async (_s, r) => void ((r.backend as { maxFragmentTextures: number }).maxFragmentTextures = 4),
			more: async (frame, _sync, backend) => {
				// The packer loads on demand; draws until then leave the extra maps out. The last frame is read in this
				// task (a WebGPU canvas is cleared once shown).
				for (let k = 0; k < 200 && !merged; k++) {
					await new Promise((r) => setTimeout(r, 50));
					frame();
					merged = [...(backend as unknown as { _textures: Map<number, { label: string }> })._textures.values()].filter((t) => t.label === 'ather3d:packed').length;
				}
			},
		});
		const got = rgbAt(0, 0);
		expect('a material past the texture units: its one-channel maps merged into one texture, the same picture', merged === 1 && got.every((v, k) => Math.abs(v - want[k]!) <= 2), { want, got, merged });
		// Every physical map at once draws on the device as it is (no shader over its limit).
		await render('texture budget: every physical map', (s, add, mat, box, _u, tex) => {
			const maps = Object.fromEntries(['baseColor', 'metallicRoughness', 'normal', 'occlusion', 'emissive', 'clearcoat', 'clearcoatRoughness', 'clearcoatNormal', 'sheenColor', 'sheenRoughness', 'transmission', 'specular', 'specularColor', 'iridescence', 'iridescenceThickness', 'thickness', 'anisotropy', 'alpha', 'lightMap', 'bump', 'roughness', 'metalness'].map((k, i) => [`${k}Texture`, tex(k, k.endsWith('ormal') ? { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([128, 128, 255, 255]), generateMipmaps: false } : grey(120 + i * 5))]));
			floor(s, mat, box, physicalMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false, clearcoat: 0.5, sheen: 0.5, iridescence: 0.5, ...maps } as Parameters<typeof physicalMaterial>[0]), false);
			add('Sky', { kind: 'hemisphere-light', skyColor: [1, 1, 1], groundColor: [0.3, 0.3, 0.3], intensity: 1.5 });
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true, target: [0, 0, 0] }, [3, 10, 2]);
		});
		const lit = rgbAt(0, 0);
		expect('every physical map at once: compiles and draws within the device\'s texture units', lit.some((v) => v > 20), { lit });
	}


	// Tone mapping & exposure: AgX vs Linear with exposure 0.25 vs toneMapped: false on HDR color [4, 1, 0].
	await render('tone mapping exposure 0.25', (s, _add, mat, box) => {
		s.add(new SceneNode({ name: 'Mapped', position: [-3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [4, 1, 0, 1] })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'Unmapped', position: [3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [4, 1, 0, 1], toneMapped: false })), castShadow: false, receiveShadow: false } }));
	}, undefined, { rendererOpts: { toneMapping: 'agx', toneMappingExposure: 0.25 } });
	{
		const [mr, mg] = rgbAt(-3, 0), [ur, ug] = rgbAt(3, 0);
		expect('AgX with exposure 0.25 darkens HDR compared to toneMapped: false', ur > 240 && ug > 240 && mr < ur - 30 && mg < ug - 80, { mapped: [mr, mg], unmapped: [ur, ug] });
	}

	// Each Three.js curve against a JS port of Three.js r188's tonemapping_pars_fragment, at exposure 0.8, on an HDR
	// orange and a saturated violet. Columns as in the GLSL source (mat3 takes columns).
	{
		type V = [number, number, number];
		const mul = (m: readonly V[], v: V): V => [0, 1, 2].map((r) => m[0]![r]! * v[0] + m[1]![r]! * v[1] + m[2]![r]! * v[2]) as V;
		const map = (v: V, f: (c: number) => number): V => v.map(f) as V;
		const clamp01 = (v: V): V => map(v, (c) => Math.min(1, Math.max(0, c)));
		const REC2020: V[] = [[0.6274, 0.0691, 0.0164], [0.3293, 0.9195, 0.088], [0.0433, 0.0113, 0.8956]];
		const SRGB: V[] = [[1.6605, -0.1246, -0.0182], [-0.5876, 1.1329, -0.1006], [-0.0728, -0.0083, 1.1187]];
		const INSET: V[] = [[0.856627153315983, 0.137318972929847, 0.11189821299995], [0.0951212405381588, 0.761241990602591, 0.0767994186031903], [0.0482516061458583, 0.101439036467562, 0.811302368396859]];
		const OUTSET: V[] = [[1.1271005818144368, -0.1413297634984383, -0.14132976349843826], [-0.11060664309660323, 1.157823702216272, -0.11060664309660294], [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405]];
		const ACES_IN: V[] = [[0.59719, 0.076, 0.0284], [0.35458, 0.90834, 0.13383], [0.04823, 0.01566, 0.83777]];
		const ACES_OUT: V[] = [[1.60475, -0.10208, -0.00327], [-0.53108, 1.10813, -0.07276], [-0.07367, -0.00605, 1.07602]];
		const three: Partial<Record<ToneMapping, (c: V) => V>> = {
			linear: (c) => clamp01(c),
			reinhard: (c) => clamp01(map(c, (x) => x / (1 + x))),
			cineon: (c) => clamp01(map(c, (x) => { const t = Math.max(0, x - 0.004); return Math.pow((t * (6.2 * t + 0.5)) / (t * (6.2 * t + 1.7) + 0.06), 2.2); })),
			'aces-filmic': (c) => {
				const i = mul(ACES_IN, map(c, (x) => x / 0.6));
				return clamp01(mul(ACES_OUT, map(i, (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081))));
			},
			agx: (c) => {
				let v = map(mul(INSET, mul(REC2020, c)), (x) => Math.min(1, Math.max(0, (Math.log2(Math.max(x, 1e-10)) + 12.47393) / (4.026069 + 12.47393))));
				v = map(v, (x) => 15.5 * x ** 6 - 40.14 * x ** 5 + 31.96 * x ** 4 - 6.868 * x ** 3 + 0.4298 * x ** 2 + 0.1191 * x - 0.00232);
				return clamp01(mul(SRGB, map(mul(OUTSET, v), (x) => Math.pow(Math.max(0, x), 2.2))));
			},
			neutral: (c) => {
				const m = Math.min(...c), o = m < 0.08 ? m - 6.25 * m * m : 0.04;
				let v = map(c, (x) => x - o);
				const peak = Math.max(...v);
				if (peak < 0.76) return clamp01(v);
				const d = 0.24, np = 1 - (d * d) / (peak + d - 0.76);
				v = map(v, (x) => (x * np) / peak);
				const g = 1 - 1 / (0.15 * (peak - np) + 1);
				return clamp01(map(v, (x) => x * (1 - g) + np * g));
			},
		};
		const EXPOSURE = 0.8, COLORS: V[] = [[2, 0.6, 0.15], [0.3, 0.05, 0.9]];
		// Three.js's sRGBTransferOETF: linear near black, then a 1/2.4 power.
		const srgb = (x: number): number => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
		const encode = (v: V): V => map(v, (x) => Math.round(255 * srgb(x)));
		for (const [tm, curve] of Object.entries(three) as [ToneMapping, (c: V) => V][]) {
			await render(`tone mapping ${tm} vs Three.js`, (s, _add, mat, box) => {
				COLORS.forEach((c, i) => s.add(new SceneNode({ name: `C${i}`, position: [i ? 3 : -3, 0, 0], scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [...c, 1] })), castShadow: false, receiveShadow: false } })));
			}, undefined, { rendererOpts: { toneMapping: tm, toneMappingExposure: EXPOSURE } });
			const got = [rgbAt(-3, 0), rgbAt(3, 0)];
			const want = COLORS.map((c) => encode(curve(map(c, (x) => x * EXPOSURE))));
			const gap = Math.max(...got.flatMap((g, i) => g.map((x, k) => Math.abs(x - want[i]![k]!))));
			expect(`tone mapping '${tm}' matches Three.js r188's curve`, gap <= 3, { got, want, gap });
		}
		// The display encoding is the exact sRGB curve: a plain 2.2 gamma would show these dark grays at 15, 31 and 63.
		const DARK = [0.002, 0.01, 0.05];
		await render('sRGB output encoding', (s, _add, mat, box) => {
			DARK.forEach((g, i) => s.add(new SceneNode({ name: `D${i}`, position: [(i - 1) * 4, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [g, g, g, 1], toneMapped: false })), castShadow: false, receiveShadow: false } })));
		});
		const dark = DARK.map((_, i) => rgbAt((i - 1) * 4, 0)[1]), wantDark = DARK.map((g) => Math.round(255 * srgb(g)));
		expect('output uses the exact sRGB curve (as Three.js), not a 2.2 gamma, in the darkest tones', dark.every((d, i) => Math.abs(d - wantDark[i]!) <= 1), { dark, wantDark });
	}

	// WebXR on a real GPU: a scripted session hands WebXRManager two eyes, as a headset does: off-axis projections
	// converging on the origin 14 units below, eye poses 2 units apart, and left / right halves of the image. Each eye's
	// image must land in its half with its own view, with shadows drawn once for both. WebGL 2 gets OpenGL-style [-1, 1]
	// projections and an XRWebGLLayer; WebGPU gets [0, 1] projections and an XRGPUBinding, both side by side in one
	// texture (depth from ather3d) and as a two-layer texture array with the layer's own depth, as headsets lay them out.
	for (const layout of kind === 'webgl2' ? ['webgl'] : ['side-by-side', 'texture-array']) {
		const EYES = [-1, 1], N = 0.1, F = 100, HT = N * Math.tan(Math.PI / 6), HW = HT * 0.5, gpu = kind === 'webgpu';
		const proj = (ex: number): Float32Array => {
			const cx = (-ex * N) / 14, l = cx - HW, r = cx + HW, m = new Float32Array(16);
			[m[0], m[5], m[8], m[9], m[10], m[11], m[14]] = [(2 * N) / (r - l), (2 * N) / (2 * HT), (r + l) / (r - l), 0, gpu ? -F / (F - N) : -(F + N) / (F - N), -1, gpu ? (-F * N) / (F - N) : (-2 * F * N) / (F - N)];
			return m;
		};
		// Looking straight down, with screen up toward -Z (as the other checks' camera).
		const pose = (ex: number) => ({ position: { x: ex, y: 14, z: 0 }, orientation: { x: -Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }, matrix: Float32Array.from([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, ex, 14, 0, 1]) });
		const views = EYES.map((ex, i) => ({ eye: (i ? 'right' : 'left') as 'left' | 'right', projectionMatrix: proj(ex), transform: pose(ex) }));
		/** Where world point `w` shows on the canvas (top-down fractions) for eye `i`. */
		const seen = (i: number, [x, y, z]: Vec3): [number, number] => {
			const m = views[i]!.projectionMatrix, xv = x - EYES[i]!, yv = -z, zv = y - 14;
			return [i * 0.5 + 0.25 * ((m[0]! * xv + m[8]! * zv) / -zv + 1), 0.5 * (1 - (m[5]! * yv) / -zv)];
		};
		const half = (v: { eye: string }) => ({ x: v.eye === 'left' ? 0 : SIZE / 2, y: 0, width: SIZE / 2, height: SIZE });
		const layer = { framebuffer: null, framebufferWidth: SIZE, framebufferHeight: SIZE, getViewport: half };
		const session = { renderState: { ...(gpu ? {} : { baseLayer: layer }), depthNear: N, depthFar: F }, inputSources: [], requestReferenceSpace: async () => ({}), requestAnimationFrame: () => 0, end: async () => {}, updateRenderState: () => {} };
		const frame = { session, getViewerPose: () => ({ transform: pose(0), views }) };
		const CLOSE: Vec3 = [-1 + 0.02, 14 - 0.15, -0.03]; // 15 cm from the left eye, inside twice the 10 cm near plane
		const INSIDE: Vec3 = [-1 - 0.015, 14 - 0.07, 0.015]; // 7 cm from the left eye: inside the near plane, so clipped
		const GHOST: Vec3 = [-3, 0.05, 3]; // drawn in the first frame only: a later frame must not keep it
		let ghost: SceneNode | undefined;
		let xr: WebXRManager | undefined, xrStats: FrameStats | undefined, arrays: { color: GPUTexture; depth: GPUTexture } | undefined, layerFormat = '';
		const unlit = (c: Vec3) => unlitMaterial({ baseColor: [...c, 1], toneMapped: false });
		await render(`webxr stereo (${layout})`, (s, add, mat, box) => {
			floor(s, mat, box);
			blocker(s, mat, box, 'Blocker', [2.5, 3, 2], [1.5, 0.5, 1.5]);
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { intensity: 1 } }, [0, 10, 5]);
			s.add(new SceneNode({ name: 'Red', position: [0, 0.05, 0], scale: [1, 0.1, 1], attachment: { kind: 'mesh', geometry: box, material: mat(unlit([1, 0, 0])), castShadow: false, receiveShadow: false } }));
			s.add(new SceneNode({ name: 'Blue', position: [-3, 0.05, -3], scale: [1, 0.1, 1], attachment: { kind: 'mesh', geometry: box, material: mat(unlit([0, 0, 1])), castShadow: false, receiveShadow: false } }));
			s.add(new SceneNode({ name: 'Close', position: CLOSE, scale: [0.01, 0.01, 0.01], attachment: { kind: 'mesh', geometry: box, material: mat(unlit([0, 1, 0])), castShadow: false, receiveShadow: false } }));
			s.add(new SceneNode({ name: 'Inside', position: INSIDE, scale: [0.01, 0.01, 0.01], attachment: { kind: 'mesh', geometry: box, material: mat(unlit([1, 0, 1])), castShadow: false, receiveShadow: false } }));
			s.add((ghost = new SceneNode({ name: 'Ghost', position: GHOST, scale: [1, 0.1, 1], attachment: { kind: 'mesh', geometry: box, material: mat(unlit([1, 1, 0])), castShadow: false, receiveShadow: false } })));
		}, undefined, {
			bake: async (_s, renderer) => {
				xr = new WebXRManager(renderer);
				if (!gpu) return void (await xr.attachSession(session));
				const b = renderer.backend as unknown as { _device: GPUDevice; _context: GPUCanvasContext; _format: GPUTextureFormat };
				// The canvas stands in for the headset's texture; copying the array layers into it needs COPY_DST.
				b._context.configure({ device: b._device, format: b._format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST });
				if (layout === 'texture-array') {
					const size = { width: SIZE / 2, height: SIZE, depthOrArrayLayers: 2 };
					arrays = { color: b._device.createTexture({ size, format: b._format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }), depth: b._device.createTexture({ size, format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT }) };
				}
				const binding = {
					createProjectionLayer: (init: { colorFormat: string }) => ((layerFormat = init.colorFormat), {}),
					getViewSubImage: (_l: unknown, v: { eye: string }) =>
						arrays
							? { colorTexture: arrays.color, depthStencilTexture: arrays.depth, viewport: { x: 0, y: 0, width: SIZE / 2, height: SIZE }, getViewDescriptor: () => ({ dimension: '2d', baseArrayLayer: v.eye === 'left' ? 0 : 1, arrayLayerCount: 1 }) }
							: { colorTexture: b._context.getCurrentTexture(), viewport: half(v), getViewDescriptor: () => ({}) },
				};
				await xr.attachSession(session, { gpuBinding: binding });
			},
			customRender: (s, _cam, renderer) => {
				xr!.renderXR(s, frame);
				ghost!.visible = false;
				xrStats = xr!.renderXR(s, frame);
				if (!arrays) return;
				const b = renderer.backend as unknown as { _device: GPUDevice; _context: GPUCanvasContext };
				const enc = b._device.createCommandEncoder(), out = b._context.getCurrentTexture();
				for (let i = 0; i < 2; i++) enc.copyTextureToTexture({ texture: arrays.color, origin: { x: 0, y: 0, z: i } }, { texture: out, origin: { x: (i * SIZE) / 2, y: 0 } }, { width: SIZE / 2, height: SIZE });
				b._device.queue.submit([enc.finish()]);
			},
		});
		const px = (i: number, w: Vec3) => p.rgb(...seen(i, w));
		const red = [px(0, [0, 0.1, 0]), px(1, [0, 0.1, 0])], blue = [px(0, [-3, 0.1, -3]), px(1, [-3, 0.1, -3])];
		const naive = p.rgb(0.25 + 0.25 * (((-3 - EYES[0]!) / 14) * (N / HW)), 0.5); // where blue would be if the left eye ignored its pose
		const tag = gpu ? ` (WebGPU, ${layout})` : '';
		expect(`WebXR${tag}: each eye draws the scene from its own pose and off-axis projection, in its half`, red.every(([r, g, b]) => r > 200 && g < 40 && b < 40) && blue.every(([r, g, b]) => b > 200 && r < 40 && g < 40), { red, blue, naive });
		const shade = [0, 1].map((i) => ({ shadow: px(i, [2.5, 0, 0.4])[0], lit: px(i, [2.5, 0, -3])[0] }));
		expect(`WebXR${tag}: both eyes show the shadow, from one shadow pass`, shade.every((e) => e.lit > 80 && e.shadow < e.lit * 0.4) && xrStats?.shadowDrawCalls === 1, { shade, shadowDrawCalls: xrStats?.shadowDrawCalls });
		const close = px(0, CLOSE);
		expect(`WebXR${tag}: an object 15 cm from the eye (a hand-held controller) is drawn, not culled`, close[1] > 200 && close[0] < 40, { close });
		const inside = px(0, INSIDE);
		expect(`WebXR${tag}: an object 7 cm from the eye, inside the 10 cm near plane, is clipped`, !(inside[0] > 200 && inside[2] > 200 && inside[1] < 40), { inside });
		const ghosts = [px(0, GHOST), px(1, GHOST)];
		expect(`WebXR${tag}: each eye starts its frame cleared (an object removed after the first frame is gone)`, ghosts.every(([r, g, b]) => !(r > 200 && g > 200 && b < 40)), { ghosts });
		if (gpu) expect(`WebXR${tag}: the projection layer is asked for the canvas format`, layerFormat === navigator.gpu.getPreferredCanvasFormat(), { layerFormat });
		arrays?.color.destroy();
		arrays?.depth.destroy();
		xr?.dispose();
	}

	// RenderTarget: render a split red (top, z < 0) / blue (bottom, z > 0) scene into an offscreen target, then display it on a quad.
	await render('render target offscreen + upright sampling', (s, _add, mat, box) => {
		s.add(new SceneNode({ name: 'TopRed', position: [0, 0, -4], scale: [16, 0.2, 8], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1], toneMapped: false })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'BotBlue', position: [0, 0, 4], scale: [16, 0.2, 8], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [0, 0, 1, 1], toneMapped: false })), castShadow: false, receiveShadow: false } }));
		// A mid gray (0.2 linear, 124 in sRGB): double gamma encoding would show it near 180.
		s.add(new SceneNode({ name: 'Gray', position: [5, 0.3, 0], scale: [4, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [0.2, 0.2, 0.2, 1], toneMapped: false })), castShadow: false, receiveShadow: false } }));
	}, undefined, {
		customRender: (s, cam, renderer) => {
			using rt = createRenderTarget(s, renderer, { width: 256, height: 256, format: 'rgba8unorm', label: 'OffscreenCheck' });
			renderToTarget(renderer, s, cam, rt, 1);
			// Resized and drawn again: the material keeps the target's texture handle.
			rt.resize(200, 200);
			renderToTarget(renderer, s, cam, rt, 1);
			using displayScene = new SceneGraph();
			// Standard top-down UV quad: (0,0) at top-left (-8,0,-8), (1,1) at bottom-right (8,0,8).
			using quadGeo = uploadGeometry(displayScene, renderer, 'Quad', {
				positions: new Float32Array([-8, 0, -8, 8, 0, -8, 8, 0, 8, -8, 0, 8]),
				normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
				uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
				indices: new Uint16Array([0, 2, 1, 0, 3, 2]),
				bounds: { min: [-8, -0.1, -8], max: [8, 0.1, 8] },
			});
			using quadMat = registerMaterial(displayScene, 'QuadMat', unlitMaterial({ baseColor: [1, 1, 1, 1], baseColorTexture: rt.texture, toneMapped: false }));
			displayScene.add(new SceneNode({ name: 'Display', position: [0, 0, 0], attachment: { kind: 'mesh', geometry: quadGeo, material: quadMat, castShadow: false, receiveShadow: false } }));
			const dcam = new SceneNode({
				name: 'DCam', position: [0, 14, 0],
				quaternion: quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -Math.PI / 2),
				attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true },
			});
			displayScene.add(dcam);
			renderer.render(displayScene, dcam, 1);
		},
	});
	{
		const [tr, , tb] = rgbAt(0, -4), [br, , bb] = rgbAt(0, 4);
		expect('renderToTarget samples upright (top red, bottom blue)', tr > 200 && tb < 20 && bb > 200 && br < 20, { top: [tr, tb], bottom: [br, bb] });
		const [gr, gg, gb] = rgbAt(5, 0);
		expect('a render target keeps mid tones (sRGB texture, encoded once)', Math.abs(gr - 124) < 14 && Math.abs(gg - 124) < 14 && Math.abs(gb - 124) < 14, { gray: [gr, gg, gb] });
	}

	// A target's alpha: glass over a solid background stays solid, so the target's picture covers what it is blended over.
	await render('render target alpha', () => {}, undefined, {
		customRender: (s, cam, renderer) => {
			using rt = createRenderTarget(s, renderer, { width: 64, height: 64, format: 'rgba8unorm', label: 'AlphaCheck' });
			using inner = new SceneGraph();
			const eye = new SceneNode({ name: 'Eye', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 20, reverseZ: true } });
			const card = (scene: SceneGraph, name: string, m: MaterialData, position: [number, number, number], scale: [number, number, number]): void => {
				scene.add(new SceneNode({ name, position, scale, attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, name, createBoxGeometry(1)), material: registerMaterial(scene, name, m), castShadow: false, receiveShadow: false } }));
			};
			inner.add(eye);
			card(inner, 'Glass', unlitMaterial({ baseColor: [0.2, 0.2, 0.2, 0.5], alphaMode: 'blend', toneMapped: false }), [0, 0, 0], [50, 50, 0.1]);
			renderToTarget(renderer, inner, eye, rt, 1);
			card(s, 'Bright', unlitMaterial({ baseColor: [1, 1, 1, 1], toneMapped: false }), [0, -1, 0], [14, 0.1, 8]);
			card(s, 'Solid', unlitMaterial({ baseColorTexture: rt.texture, toneMapped: false }), [-3, 0, 0], [4, 0.1, 4]);
			card(s, 'Blended', unlitMaterial({ baseColorTexture: rt.texture, alphaMode: 'blend', toneMapped: false }), [3, 0, 0], [4, 0.1, 4]);
			renderer.render(s, cam, 1);
		},
	});
	const kept = { solid: rgbAt(-3, 0), blended: rgbAt(3, 0), bright: rgbAt(0, 0) };
	expect('see-through surfaces leave a render target as solid as it was', kept.bright[0] > 240 && kept.solid[0] < 150 && kept.solid.every((v, k) => Math.abs(v - kept.blended[k]!) < 3), kept);

	// PostProcessor: HDR bloom creates a red glow halo around a bright [6, 0, 0] center square, and vignette darkens corners.
	await render('postprocessing bloom + vignette + fxaa + colorGrade + toneMap', (s, _add, mat, box) => {
		s.add(new SceneNode({ name: 'Bright', position: [0, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [6, 0, 0, 1], toneMapped: false })), castShadow: false, receiveShadow: false } }));
	}, undefined, {
		customRender: (s, cam, renderer) => {
			using pp = new PostProcessor(renderer, { width: SIZE, height: SIZE, hdr: true });
			pp.addPass(bloomPass({ threshold: 1.0, strength: 1.5, radius: 4 }));
			pp.addPass(colorGradePass({ brightness: 0, contrast: 1.0, saturation: 1.0 }));
			pp.addPass(toneMapPass({ toneMapping: 'aces', exposure: 1.0 }));
			pp.addPass(fxaaPass());
			pp.addPass(vignettePass({ offset: 0.5, darkness: 0.8 }));
			pp.render(s, cam, 1);
		},
	});
	{
		const [cr] = rgbAt(0, 0), [hr] = rgbAt(2.2, 0), [farR] = rgbAt(7, 7);
		expect('PostProcessor bloom bleeds red halo outside the bright square', cr > 200 && hr > 20 && farR < hr, { centerR: cr, haloR: hr, cornerR: farR });
	}	// The default bloom reaches far: a glow one unit (about 32 pixels) past the square's edge, gone five units out.
	await render('bloom reach', (s, _add, mat, box) => {
		s.add(new SceneNode({ name: 'Bright', position: [0, 0, 0], scale: [3, 0.2, 3], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [6, 0, 0, 1], toneMapped: false })), castShadow: false, receiveShadow: false } }));
	}, undefined, {
		customRender: (s, cam, renderer) => {
			using pp = new PostProcessor(renderer, { width: SIZE, height: SIZE, hdr: true });
			pp.addPass(bloomPass());
			pp.render(s, cam, 1);
		},
	});
	{
		const [near] = rgbAt(2.5, 0), [far] = rgbAt(6.5, 0);
		expect('default bloom glows a unit (about 32 pixels) past a bright edge', near > far + 15, { near, far });
	}

}

// The passes that read the scene's depth and motion, each on a scene that shows whether it does its work and nothing else.
async function postChecks(kind: Backend): Promise<void> {
	useMeshDeformation();
	const results = report.results[kind];
	const check = (name: string, ok: boolean, detail: unknown): void => {
		results[`post-processing: ${name}`] = { ok, detail };
		if (!ok) errors.push(`${kind}: post-processing: ${name} failed: ${JSON.stringify(detail)}`);
	};
	const flat = (r: number, g = r, b = r): MaterialData => unlitMaterial({ baseColor: [r, g, b, 1], toneMapped: false });
	const thing = (s: SceneGraph, mat: MatFn, box: Box, m: MaterialData, position: Vec3, scale: Vec3, quaternion?: [number, number, number, number]): SceneNode => {
		const node = new SceneNode({ position, scale, ...(quaternion ? { quaternion } : {}), attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: false } });
		s.add(node);
		return node;
	};
	/** Draws `frames` frames through `passes`, calling `before` ahead of each. */
	const post = (passes: () => PostPass[], frames = 1, before?: (i: number, cam: SceneNode, scene: SceneGraph) => void, hdr = true) => (s: SceneGraph, cam: SceneNode, renderer: Renderer): void => {
		using pp = new PostProcessor(renderer, { width: SIZE, height: SIZE, hdr, toneMapping: 'linear' });
		for (const p of passes()) pp.addPass(p);
		for (let i = 0; i < frames; i++) {
			before?.(i, cam, s);
			pp.render(s, cam, 1);
		}
	};
	const linear = (v: number): number => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
	const px = (p: Probe, x: number, y: number): [number, number, number] => p.rgb((x + 0.5) / SIZE, (y + 0.5) / SIZE);
	const world = (p: Probe, x: number, z: number): [number, number, number] => p.rgb(0.5 + x / VIEW, 0.5 + z / VIEW);
	const noReverse = (_i: number, cam: SceneNode): void => void (cam.attachment = { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: false });
	const ortho: OrthographicView = { left: -VIEW / 2, right: VIEW / 2, bottom: -VIEW / 2, top: VIEW / 2 };

	// Ambient occlusion: a block on a gray floor, with every kind of depth.
	for (const camera of ['perspective', 'standard depth', 'orthographic', '8-bit'] as const) {
		const p = await renderScene(kind, (s, _add, mat, box) => {
			thing(s, mat, box, flat(0.5), [0, -0.1, 0], [30, 0.2, 30]);
			thing(s, mat, box, flat(0.5), [0, 0.5, 0], [3, 1, 3]);
		}, undefined, { customRender: post(() => [ssaoPass({ radius: 2 })], 1, camera === 'standard depth' ? noReverse : undefined, camera !== '8-bit'), ...(camera === 'orthographic' ? { ortho } : {}) });
		// Perspective shows the block's top, 1 unit nearer, 14 / 13 wider.
		const [crease] = world(p, 1.75, 0), [below] = world(p, 0, 1.75), [open] = world(p, 7, 0), [top] = world(p, 0, 0), [rim] = world(p, 1.45, 0);
		check(`ambient occlusion darkens the crease and nothing else (${camera})`, crease < 172 && below < 172 && Math.abs(crease - below) < 14 && [open, top, rim].every((v) => Math.abs(v - 188) < 6), { crease, below, open, top, rim });
	}

	// Depth of field: a near square in focus over a far one that isn't, and the other way around.
	for (const focus of [8, 14]) {
		const p = await renderScene(kind, (s, _add, mat, box) => {
			thing(s, mat, box, flat(0), [0, -0.3, 0], [40, 0.2, 40]);
			thing(s, mat, box, flat(1), [4, -0.1, 0], [4, 0.2, 4]);
			thing(s, mat, box, flat(0, 1, 0), [-2, 5.9, 0], [2, 0.2, 2]);
		}, undefined, { customRender: post(() => [depthOfFieldPass({ focus, aperture: 0.04, maxBlur: 0.04 })]) });
		/** Pixels between dark and bright along the row through the middle, from x0 to x1. */
		const ramp = (x0: number, x1: number): number => {
			let n = 0;
			for (let x = x0; x < x1; x++) if (linear(px(p, x, SIZE / 2)[1]) > 0.04 && linear(px(p, x, SIZE / 2)[1]) < 0.96) n++;
			return n;
		};
		const far = ramp(285, 350), near = ramp(180, 270);
		const mid = [world(p, 4, 0)[1], world(p, -3.5, 0)[1]];
		check(`depth of field is sharp at ${focus} units and blurred elsewhere`, (focus === 8 ? near <= 2 && far >= 10 : far <= 2 && near >= 10) && mid.every((v) => v > 240), { near, far, mid });
	}

	// Reflections: a red block over a mirror, seen from the front.
	for (const roughness of [0, 0.9]) {
		const p = await renderScene(kind, (s, _add, mat, box) => {
			thing(s, mat, box, pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness }), [0, -0.1, 0], [30, 0.2, 30]);
			thing(s, mat, box, flat(1, 0, 0), [0, 1.5, -2], [2, 2, 1]);
		}, undefined, {
			customRender: post(() => [ssrPass()], 1, (_i, cam) => {
				cam.setPosition(0, 3, 7);
				cam.setQuaternion(Math.sin(-0.175), 0, 0, Math.cos(0.175));
			}),
		});
		// The block's mirror image reaches from y = -0.5 to -2.5 at its front, z = -1.5.
		const spot = (x: number, y: number, z: number): [number, number, number] => {
			const c = Math.cos(0.35), n = Math.sin(0.35), dy = y - 3, dz = z - 7, f = 1 / Math.tan(Math.PI / 6), w = -(-n * dy + c * dz) * 1;
			const vy = c * dy - n * dz, vz = n * dy + c * dz;
			return p.rgb(0.5 + (0.5 * f * x) / -vz, 0.5 - (0.5 * f * vy) / -vz + 0 * w);
		};
		const image = spot(0, -1.5, -1.5), low = spot(0.6, -2.1, -1.5), gap = spot(0, -0.03, -1.5), beside = spot(2.5, -1.5, -1.5);
		const over = spot(0, -2.9, -1.5);
		const dark = [gap, beside, over].every(([r]) => r < 40);
		check(`reflections: a ${roughness ? 'rough floor mirrors nothing' : 'mirror shows the block, where it should'}`, dark && (roughness ? image[0] < 40 : image[0] > 150 && low[0] > 150 && image[1] < 30), { image, low, gap, beside, over });
	}

	// Outline: a selected block, half of it behind another.
	{
		const p = await renderScene(kind, (s, _add, mat, box) => {
			thing(s, mat, box, flat(0.2), [0, -0.1, 0], [30, 0.2, 30]);
			thing(s, mat, box, flat(0.2), [0, 0.5, 0], [4, 1, 4]).name = 'Selected';
			thing(s, mat, box, flat(0.2), [3, 2, 0], [6, 0.2, 10]);
			// Glass over the left edge, which the depth buffer doesn't hold: what is behind it still counts as seen.
			thing(s, mat, box, { ...flat(0.2), alphaMode: 'blend', baseColor: [0, 0, 0, 0] } as MaterialData, [-3, 3, 0], [4, 0.2, 10]);
		}, undefined, {
			customRender: (s, cam, renderer) => {
				// Behind temporal antialiasing: the outline must not move with its jitter.
				const pass = outlinePass({ color: [1, 0, 0], hiddenColor: [0, 0, 1], width: 5 });
				pass.nodes = [s.root.children.find((n) => n.name === 'Selected')!];
				post(() => [taaPass(), pass], 5)(s, cam, renderer);
			},
		});
		const edge = 256 - (2 * 14 / 13 / VIEW) * SIZE;
		const seen = px(p, Math.round(edge) - 3, 256), hidden = px(p, Math.round(512 - edge) + 2, 256), inside = px(p, Math.round(edge) + 4, 256), away = px(p, Math.round(edge) - 9, 256);
		check('an outline runs around the selected mesh, in another color where it is hidden', seen[0] > 230 && seen[2] < 60 && hidden[2] > 230 && hidden[0] < 60 && Math.abs(inside[0] - away[0]) < 3 && Math.abs(inside[0] - 124) < 6, { seen, hidden, inside, away });
	}

	// An outline follows what a clipping plane left: here the right half of a block.
	{
		const p = await renderScene(kind, (s, _add, mat, box) => {
			thing(s, mat, box, flat(0.2), [0, -0.1, 0], [30, 0.2, 30]);
			thing(s, mat, box, { ...flat(0.3), clippingPlanes: [[1, 0, 0, 0]] } as MaterialData, [0, 1.5, 0], [4, 1, 4]).name = 'Selected';
		}, undefined, {
			customRender: (s, cam, renderer) => post(() => [outlinePass({ nodes: [s.root.children.find((n) => n.name === 'Selected')!], color: [1, 0, 0], width: 5 })])(s, cam, renderer),
		});
		const old = px(p, Math.round(256 - (2 * 14 / 12 / VIEW) * SIZE) - 3, 256), cut = px(p, 253, 256);
		const row = Array.from({ length: 64 }, (_, k) => px(p, 180 + k * 3, 256)[0]).join();
		check('an outline follows a clipping plane\'s cut', old[0] < 135 && cut[0] > 230 && cut[1] < 60, { old, cut, row });
	}

	// Motion blur: a block that moves right beside one that holds still, then a camera that moves.
	for (const what of ['mesh', 'camera'] as const) {
		const p = await renderScene(kind, (s, _add, mat, box) => {
			thing(s, mat, box, flat(0), [0, -0.3, 0], [40, 0.2, 40]);
			thing(s, mat, box, flat(1), [0, 0, -3], [2, 0.2, 2]).name = 'Mover';
			thing(s, mat, box, flat(1), [0, 0, 3], [2, 0.2, 2]);
		}, undefined, {
			customRender: post(() => [motionBlurPass({ shutter: 1 })], 2, (i, cam, s) => {
				if (what === 'mesh') s.root.children.find((n) => n.name === 'Mover')!.setPosition(i - 1, 0, -3);
				else cam.setPosition(1 - i, 14, 0);
			}),
		});
		const soft = (z: number): number => Array.from({ length: SIZE }, (_, x) => linear(px(p, x, Math.round(256 + (z / VIEW) * SIZE))[1])).filter((v) => v > 0.08 && v < 0.92).length;
		const mover = soft(-3), still = soft(3);
		check(`motion blur streaks ${what === 'mesh' ? 'the mesh that moved, not the one that did not' : 'all of what the camera passes'}`, mover > 10 && (what === 'mesh' ? still <= 2 : still > 10), { mover, still });
	}

	/** Like `post`, once the code that loads on demand is there. */
	const later = (passes: () => PostPass[], before: (i: number, s: SceneGraph, cam: SceneNode) => void, frames = 6, hdr = true) => async (s: SceneGraph, cam: SceneNode, renderer: Renderer): Promise<void> => {
		using pp = new PostProcessor(renderer, { width: SIZE, height: SIZE, hdr, toneMapping: 'linear' });
		for (const p of passes()) pp.addPass(p);
		for (let i = 0; i < frames; i++) {
			before(i, s, cam);
			pp.render(s, cam, 1);
			if (i < 3) await new Promise((r) => setTimeout(r, 60));
		}
	};
	const soften = (p: Probe, z: number, from = 0, to = SIZE): number => Array.from({ length: to - from }, (_, x) => linear(px(p, from + x, Math.round(256 + (z / VIEW) * SIZE))[1])).filter((v) => v > 0.08 && v < 0.92).length;
	const find = (s: SceneGraph, name: string): SceneNode => s.root.children.find((n) => n.name === name)!;

	// Batches: moving meshes blur as they do on their own, whether drawn as instances or merged until then, while others
	// come into view and change the instances' order; and those out of view still cast their shadows into it.
	{
		const shots: number[][][] = [];
		for (const [batched, moves] of [[false, true], [true, true], [false, false]]) {
			let batch: ReturnType<typeof batchMeshes> | undefined;
			const p = await renderScene(kind, (s, add, mat, box, upload) => {
				add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { extent: 20, far: 80 } }, [18, 12, 0]);
				thing(s, mat, box, lambertMaterial({ baseColor: [0.5, 0.5, 0.5, 1] }), [0, -0.3, 0], [40, 0.2, 40]).name = 'Floor';
				const cone = upload('Cone', createConeGeometry(0.6, 0.4, 24)), tube = upload('Tube', createCylinderGeometry(0.5, 0.5, 0.4, 24));
				for (let i = 0; i < 30; i++) {
					const paint = lambertMaterial({ baseColor: [(i % 3) / 2, (i % 4) / 3, 0.4, 1] });
					// 20 blocks, 10 rarer shapes, and among the blocks tall ones to the right of the view.
					const n = thing(s, mat, box, paint, i < 20 ? [(i % 5) * 2.6 - 5.2, 0, Math.floor(i / 5) * 2 - 6] : [((i - 20) % 5) * 2.6 - 5.2, 0, i < 25 ? 3 : 6], [0.9, 0.3, 0.9]);
					n.name = `B${i}`;
					if (i >= 20) n.attach({ ...(n.attachment as MeshAttachment), geometry: i % 2 ? cone : tube });
					if (i < 20 && i % 5 === 4) n.setPosition(13, 1.5, n.position[2]).setScale(0.5, 4, 0.9);
					n.attach({ ...(n.attachment as MeshAttachment), castShadow: true, receiveShadow: true });
				}
			}, undefined, {
				customRender: async (s, cam, renderer) => {
					if (batched) batch = batchMeshes(s, renderer, s.root, { filter: (n) => n.name !== 'Floor' });
					await later(() => [motionBlurPass({ shutter: 1 })], (i) => {
						if (moves) for (const k of [1, 7, 13, 21, 24, 28]) find(s, `B${k}`).setPosition(find(s, `B${k}`).position[0], 0, find(s, `B${k}`).position[2] + (i % 2 ? 0.7 : -0.7));
						cam.setPosition(i * 0.15, 14, 0);
						batch?.update(cam, 1);
					}, 8)(s, cam, renderer);
					if (batched) check('a batch leaves out what is not in view, but for its shadows', batch!.draws < 12 && s.root.children.at(-1)!.children.some((n) => { const r = (n.attachment as MeshAttachment).drawRange!; return r[0] > 0 && r[0] < r[1]; }), { draws: batch!.draws });
				},
			});
			shots.push(Array.from({ length: 128 * 128 }, (_, i) => px(p, (i % 128) * 4 + 1, Math.floor(i / 128) * 4 + 1)));
		}
		const off = (b: number[][]) => shots[0]!.filter((c, i) => c.some((v, k) => Math.abs(v - b[i]![k]!) > 6)).length / shots[0]!.length;
		const same = off(shots[1]!), control = off(shots[2]!);
		check('batched meshes blur and cast shadows as they do on their own', same < 0.002 && control > 0.01, { same, control });
	}

	// Reflections and the environment: materials reflect it by themselves, so where a ray finds nothing on screen it must
	// stay as it is, and where one finds a block, the block must hide it. The floor is a mirror, or black and glossy.
	for (const [around, metallic, extra = ''] of [
		...(['environment', 'own environment', 'reflection probe', 'environment and probe'] as const).flatMap((a) => [[a, 1], [a, 0]] as const),
		['environment', 0, '8-bit targets'], ['environment', 1, '8-bit targets'], ['environment', 0, 'fog'], ['environment', 0, 'clearcoat'], ['environment', 0, 'Phong'], ['environment', 1, 'orthographic'],
		['environment', 0, 'glass'], ['environment', 0, 'glass, 8-bit targets'], ['environment', 0, 'blended, in the depth'], ['environment', 0, 'blended'],
	] as ReadonlyArray<readonly [string, 0 | 1, string?]>) {
		const shots: Record<string, [number, number][]> = {}, probe = around.endsWith('probe'), k = metallic ? 0.5 : extra === 'Phong' ? 0.6 : 6;
		if (extra === 'fog') useFog();
		if (extra.startsWith('glass')) await useRefraction();
		for (const pass of ['without', 'with']) {
			const p = await renderScene(kind, (s, _add, mat, box, _upload, _tex, pmrem) => {
				const env = pmrem('Env', { width: 8, height: 4, format: 'rgba16float', data: new Float32Array(128).fill(k) }, { size: 64 });
				if (around.startsWith('environment')) s.environment = env;
				if (extra === 'fog') s.fog = { kind: 'linear', color: [0, 0, 0], near: 0, far: 24 };
				const floor = { baseColor: (metallic ? [1, 1, 1, 1] : [0, 0, 0, 1]) as [number, number, number, number], metallic, roughness: 0, ...(around === 'own environment' ? { envMapTexture: env } : {}) };
				if (extra.startsWith('glass') || extra.startsWith('blended')) thing(s, mat, box, flat(0), [0, -1, 0], [30, 0.2, 30]);
				thing(s, mat, box, extra.startsWith('glass') ? physicalMaterial({ roughness: 0, transmission: 1 }) : extra.startsWith('blended') ? { ...pbrMaterial(floor), baseColor: [0, 0, 0, 0.6], alphaMode: 'blend', ...(extra === 'blended' ? {} : { depthWrite: true }) } : extra === 'Phong' ? { ...phongMaterial({ baseColor: [0, 0, 0, 1], shininess: 1000 }), roughness: 0 } : extra === 'clearcoat' ? physicalMaterial({ ...floor, clearcoat: 1 }) : pbrMaterial(floor), [0, -0.1, 0], [30, 0.2, 30]);
				thing(s, mat, box, flat(0), [0, 1.5, -2], [2, 2, 1]);
				if (probe) {
					thing(s, mat, box, unlitMaterial({ baseColor: [k, k, k, 1] }), [0, 12, 0], [60, 0.2, 60]);
					s.add(new SceneNode({ name: 'Probe', position: [0, 4, 0], attachment: { kind: 'reflection-probe', size: [60, 20, 60] } }));
				}
			}, undefined, {
				...(extra === 'orthographic' ? { ortho } : {}),
				bake: async (s, r) => void (probe && (await bakeReflectionProbes(s, r))),
				customRender: later(() => (pass === 'with' ? [ssrPass()] : []), (_i, _s, cam) => {
					cam.setPosition(0, 3, 7);
					cam.setQuaternion(Math.sin(-0.175), 0, 0, Math.cos(0.175));
				}, 6, !extra.endsWith('8-bit targets')),
			});
			// The brightest of three places in the block's image, and beside it.
			const at = [[0, -1.5], [0.7, -1], [-0.7, -2.2], [2.5, -1.5]].map(([x, y]) => {
				const c = Math.cos(0.35), n = Math.sin(0.35), dy = y! - 3, dz = -8.5, f = extra === 'orthographic' ? 2 / VIEW : 1 / Math.tan(Math.PI / 6), vy = c * dy - n * dz, vz = extra === 'orthographic' ? -1 : n * dy + c * dz;
				const [r] = p.rgb(0.5 + (0.5 * f * x!) / -vz, 0.5 - (0.5 * f * vy) / -vz);
				return [r, Math.round(linear(r) * 1000) / 1000] as [number, number];
			});
			shots[pass] = [at.slice(0, 3).reduce((a, b) => (b[1] > a[1] ? b : a)), at[3]!];
		}
		const [image, beside] = shots.with!, plain = shots.without![1]!;
		check(`reflections: a block hides the ${around} in a ${metallic ? 'mirror' : 'black glossy floor'}, which stays elsewhere${extra && ` (${extra})`}`, plain[0] > 40 && Math.abs(beside![0] - plain[0]) < 3 && (extra === 'blended' ? Math.abs(image![0] - shots.without![0]![0]) < 3 : image![1] < plain[1] * 0.25), shots);
	}

	// Vertices that move while their node holds still: a joint carries half of a skinned strip, on each deformer; and instances, one of which moves.
	for (const mode of ['gpu', 'cpu'] as const) {
		const p = await renderScene(kind, (s, _add, mat, box, upload) => {
			thing(s, mat, box, flat(0), [0, -0.3, 0], [40, 0.2, 40]);
			const joints = [0, 1].map((i) => new SceneNode({ name: `J${i}` }));
			for (const j of joints) s.add(j);
			// Two squares: one follows the first joint, which holds still, the other the second.
			const quad = (x: number, z: number): number[] => [x - 1, 0, z - 1, x + 1, 0, z - 1, x + 1, 0, z + 1, x - 1, 0, z + 1];
			const geometry = upload('Strip', {
				positions: new Float32Array([...quad(0, 3), ...quad(0, -3)]), normals: Float32Array.from({ length: 24 }, (_, i) => +(i % 3 === 1)), uvs: new Float32Array(16),
				indices: new Uint16Array([0, 2, 1, 0, 3, 2, 4, 6, 5, 4, 7, 6]), bounds: { min: [-9, -1, -9], max: [9, 1, 9] },
				joints: Uint16Array.from({ length: 32 }, (_, i) => +(i >= 16 && i % 4 === 0)), weights: Float32Array.from({ length: 32 }, (_, i) => +(i % 4 === 0)),
			});
			s.add(new SceneNode({ name: 'Skinned', attachment: { kind: 'mesh', geometry, material: mat(flat(1)), castShadow: false, receiveShadow: false, skin: { joints } } }));
		}, undefined, { meshDeformation: mode, customRender: later(() => [motionBlurPass({ shutter: 1 })], (i, s) => void find(s, 'J1').setPosition(i % 2, 0, 0), 9) });
		const got = { moves: soften(p, -3), still: soften(p, 3) };
		check(`motion blur follows the vertices of a skinned mesh (${mode})`, got.moves > 10 && got.still <= 2, got);
	}
	for (const hdr of [true, false]) {
		const at = (x: number): Float32Array => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, -3, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 3, 1]);
		const p = await renderScene(kind, (s, _add, mat, box, upload) => {
			thing(s, mat, box, flat(0), [0, -0.3, 0], [40, 0.2, 40]);
			const geometry = upload('Tile', { positions: new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), uvs: new Float32Array(8), indices: new Uint16Array([0, 2, 1, 0, 3, 2]), bounds: { min: [-9, -1, -9], max: [9, 1, 9] } });
			s.add(new SceneNode({ name: 'Tiles', attachment: { kind: 'mesh', geometry, material: mat(flat(1)), castShadow: false, receiveShadow: false, instances: at(0) } }));
		}, undefined, {
			customRender: later(() => [motionBlurPass({ shutter: 1 })], (i, s) => {
				const n = find(s, 'Tiles');
				n.attachment = { ...(n.attachment as MeshAttachment), instances: at(i % 2) };
			}, 9, hdr),
		});
		const got = { moves: soften(p, -3), still: soften(p, 3) };
		check(`motion blur follows each instance (${hdr ? 'float' : '8-bit'} targets)`, got.moves > 10 && got.still <= 2, got);
	}

	// An outline around a displaced mesh: a white height map lifts a small square toward the camera, which makes it larger.
	{
		const p = await renderScene(kind, (s, _add, mat, box, upload, tex) => {
			thing(s, mat, box, flat(0.2), [0, -0.3, 0], [40, 0.2, 40]);
			const geometry = upload('Sheet', { positions: new Float32Array([-3, 0, -3, 3, 0, -3, 3, 0, 3, -3, 0, 3]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), uvs: new Float32Array(8), indices: new Uint16Array([0, 2, 1, 0, 3, 2]), bounds: { min: [-9, -1, -9], max: [9, 9, 9] } });
			s.add(new SceneNode({ name: 'Sheet', attachment: { kind: 'mesh', geometry, material: mat({ ...flat(0.2), displacementTexture: tex('White', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array(4).fill(255) }), displacementScale: 4 }), castShadow: false, receiveShadow: false } }));
		}, undefined, { customRender: async (s, cam, renderer) => later(() => [outlinePass({ nodes: [find(s, 'Sheet')], color: [1, 0, 0], width: 5 })], () => {})(s, cam, renderer) });
		// 3 wide at the origin, seen from 10 instead of 14 away.
		const edge = Math.round(256 + ((3 * 14) / 10 / VIEW) * SIZE), risen = px(p, edge + 2, 256), old = px(p, Math.round(256 + (3 / VIEW) * SIZE) + 2, 256);
		check('an outline follows a displacement map', risen[0] > 230 && risen[1] < 60 && Math.abs(old[0] - 124) < 6, { risen, old });
	}

	// Reflections from textures: a mirror whose maps make its left half rough, and one whose normal map tilts it.
	{
		const row = async (maps: (tex: TexFn) => Partial<MaterialData>, block: Vec3 = [0, 1.5, -2], hdr = true): Promise<number[]> => {
			const p = await renderScene(kind, (s, _add, mat, box, upload, tex) => {
				const geometry = upload('Mirror', { positions: new Float32Array([-15, 0, -15, 15, 0, -15, 15, 0, 15, -15, 0, 15]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), indices: new Uint16Array([0, 2, 1, 0, 3, 2]), bounds: { min: [-15, -1, -15], max: [15, 1, 15] } });
				s.add(new SceneNode({ name: 'Mirror', attachment: { kind: 'mesh', geometry, material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 1, roughness: 1, ...maps(tex) })), castShadow: false, receiveShadow: false } }));
				thing(s, mat, box, flat(1, 1, 1), block, [4, 2, 1]);
			}, undefined, {
				customRender: later(() => [ssrPass()], (_i, _s, cam) => {
					cam.setPosition(0, 3, 7);
					cam.setQuaternion(Math.sin(-0.175), 0, 0, Math.cos(0.175));
				}, 6, hdr),
			});
			// Along the middle of the block's image, 1.5 below the mirror at z = -1.5.
			const c = Math.cos(0.35), n = Math.sin(0.35), y = -1.5 - 3, z = -1.5 - 7, f = 1 / Math.tan(Math.PI / 6), d = -(n * y + c * z);
			return [-1, 1].flatMap((x) => p.rgb(0.5 + (0.5 * f * x) / d, 0.5 - (0.5 * f * (c * y - n * z)) / d));
		};
		const one = (name: string, data: number[], width = 1) => (tex: TexFn) => tex(name, { width, height: 1, format: 'rgba8unorm', data: new Uint8Array(data), magFilter: 'nearest', minFilter: 'nearest' });
		const rough = await row((tex) => ({ metallicRoughnessTexture: one('MR', [255, 255, 255, 255, 255, 0, 255, 255], 2)(tex) }));
		check('reflections: a roughness map says where the mirror is rough', rough[0]! < 40 && rough[3]! > 150, { rough });
		const tint = await row((tex) => ({ roughness: 0, baseColorTexture: one('Tint', [255, 0, 0, 255, 0, 255, 0, 255], 2)(tex) }), undefined, false);
		check('reflections: a color map tints a metal mirror (8-bit targets)', tint[0]! > 150 && tint[1]! < 90 && tint[4]! > 150 && tint[3]! < 90, { tint });
		// Tilted by about 11 degrees along x, it no longer shows the block straight behind but what is to the side.
		const tilt = await row((tex) => ({ roughness: 0, normalTexture: one('Tilt', [128 + 50, 128, 244, 255])(tex) }), [0, 1.5, -2]);
		const flatMap = await row((tex) => ({ roughness: 0, normalTexture: one('Flat', [128, 128, 255, 255])(tex) }));
		check('reflections: a normal map bends them', flatMap[0]! > 150 && flatMap[3]! > 150 && tilt[3]! < 60, { flatMap, tilt });
	}

	// Antialiasing: how far each edge pixel of a slightly turned white square is from the share of it that is covered.
	const error = (p: Probe, angle = 0.12, half = 4): { mean: number; inside: number; outside: number } => {
		let sum = 0, n = 0;
		const c = Math.cos(angle), k = Math.sin(angle), f = SIZE / 2 / Math.tan(Math.PI / 6) / 14;
		for (let y = 60; y < 452; y++)
			for (let x = 60; x < 452; x++) {
				let cover = 0;
				for (let i = 0; i < 64; i++) {
					const wx = (x + ((i % 8) + 0.5) / 8 - 256) / f, wz = (y + (Math.floor(i / 8) + 0.5) / 8 - 256) / f;
					if (Math.abs(wx * c - wz * k) < half && Math.abs(wx * k + wz * c) < half) cover++;
				}
				if (cover % 64 === 0) continue;
				sum += Math.abs(linear(px(p, x, y)[1]) - cover / 64);
				n++;
			}
		return { mean: sum / n, inside: world(p, 0, 0)[1], outside: world(p, 7, 7)[1] };
	};
	const squareAt = (angle: number, half = 4) => (s: SceneGraph, _add: AddFn, mat: MatFn, box: Box): void => {
		thing(s, mat, box, flat(0), [0, -0.4, 0], [40, 0.2, 40]);
		thing(s, mat, box, flat(1), [0, -0.1, 0], [half * 2, 0.2, half * 2], [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)]);
	};
	const square = squareAt(0.12);
	const plain = error(await renderScene(kind, square, undefined, { customRender: post(() => [], 1) }));
	for (const [name, make, frames] of [['SMAA', () => [smaaPass()], 1], ['FXAA', () => [fxaaPass()], 1], ['temporal antialiasing', () => [taaPass()], 40]] as const) {
		const e = error(await renderScene(kind, square, undefined, { customRender: post(make, frames) }));
		check(`${name} comes close to the true coverage of an edge`, e.mean < plain.mean * (name === 'FXAA' ? 0.8 : 0.4) && e.inside > 252 && e.outside < 3, { ...e, without: plain.mean });
	}
	// At 45 degrees every step is a pixel long, so the picture can't tell where in its pixels the edge runs. Measured
	// this way over all places, no filter that sees only the picture gets below 0.121; doing nothing gives 0.219.
	for (const [degrees, most, places] of [[30, 0.09, 1], [40, 0.115, 1], [45, 0.155, 4]] as const) {
		const angle = (degrees * Math.PI) / 180, got = { mean: 0, without: 0 };
		for (let i = 0; i < places; i++) {
			const half = 4 + (i / places) * Math.SQRT1_2 / 31.66;
			got.mean += error(await renderScene(kind, squareAt(angle, half), undefined, { customRender: post(() => [smaaPass()]) }), angle, half).mean / places;
			got.without += error(await renderScene(kind, squareAt(angle, half), undefined, { customRender: post(() => []) }), angle, half).mean / places;
		}
		check(`SMAA smooths an edge at ${degrees} degrees`, got.mean < most && got.mean < got.without * 0.85, got);
	}
	for (const [name, o] of [['perspective', {}], ['orthographic', { ortho }]] as const) {
		const p = await renderScene(kind, (s, _add, mat, box) => {
			thing(s, mat, box, flat(0.2), [0, -0.3, 0], [40, 0.2, 40]);
			thing(s, mat, box, flat(1), [0, 0, 0], [3, 0.2, 3]).name = 'Mover';
		}, undefined, { ...o, customRender: post(() => [taaPass()], 24, (i, _cam, s) => void (s.root.children.find((n) => n.name === 'Mover')!.setPosition(Math.max(0, i - 8) * 0.25 - 2, 0, 0))) });
		const trail = [-2.5, -1, 0].map((x) => world(p, x, 0)[1]), on = world(p, 1.75, 0)[1];
		check(`temporal antialiasing leaves no trail behind what moves (${name})`, trail.every((v) => Math.abs(v - 124) < 5) && on > 250, { trail, on });
	}

	// Bars of dark and light: the range of colors between them holds red, though nothing there is red.
	{
		const p = await renderScene(kind, (s, _add, mat, box) => {
			thing(s, mat, box, flat(0.01), [0, -0.3, 0], [40, 0.2, 40]);
			for (let i = 0; i < 90; i++) thing(s, mat, box, flat(0.7), [0, -0.25, i * 0.1 - 4.5], [40, 0.2, 0.05]);
			thing(s, mat, box, flat(0.6, 0.01, 0.01), [0, 0, 0], [3, 0.2, 3]).name = 'Mover';
		}, undefined, { customRender: post(() => [taaPass()], 14, (i, _cam, s) => void (s.root.children.find((n) => n.name === 'Mover')!.setPosition(Math.max(0, i - 8) * 0.5 - 2, 0, 0))) });
		let red = 0;
		for (const x of [-3, -2.5, -2, -1.5]) for (let z = -1; z <= 1; z += 0.05) { const c = world(p, x, z); red = Math.max(red, c[0]! - c[1]!); }
		check('temporal antialiasing leaves no color behind over fine detail', red < 12 && world(p, 0.5, 0)[0] > 150, { red, mover: world(p, 0.5, 0) });
	}

	// All of them together, on float and 8-bit targets, resized in between: every shader compiles and the picture survives.
	for (const hdr of [true, false]) {
		const p = await renderScene(kind, (s, _add, mat, box) => {
			thing(s, mat, box, flat(0.5), [0, -0.1, 0], [30, 0.2, 30]);
			thing(s, mat, box, flat(1, 0, 0), [0, 0.5, 0], [3, 1, 3]);
		}, undefined, {
			customRender: (s, cam, renderer) => {
				using pp = new PostProcessor(renderer, { width: SIZE / 2, height: SIZE / 2, hdr });
				for (const q of [ssaoPass(), ssrPass(), taaPass(), motionBlurPass(), depthOfFieldPass({ focus: 14 }), bloomPass(), toneMapPass({ toneMapping: 'linear' }), smaaPass(), outlinePass({ nodes: [s.root] })]) pp.addPass(q);
				pp.render(s, cam, 1);
				pp.resize(SIZE, SIZE);
				for (let i = 0; i < 3; i++) pp.render(s, cam, 1);
			},
		});
		const open = world(p, 6, 0), block = world(p, 0, 0);
		check(`all passes at once (${hdr ? 'float' : '8-bit'} targets)`, open[0] > 150 && Math.abs(open[0] - open[1]) < 4 && block[0] > 200 && block[1] < 40, { open, block });
	}
}

/** A frame past the old caps of 8 (or 32): 24 shadowing spot lights, each over its own patch of floor with a blocker in it. */
async function limitChecks(kind: Backend): Promise<void> {
	const results = report.results[kind];
	const spots: Array<[number, number]> = [];
	for (const z of [-5.25, -1.75, 1.75, 5.25]) for (let c = 0; c < 6; c++) spots.push([(c - 2.5) * (7 / 3), z]);
	const p = await renderScene(kind, (s, add, mat, box) => {
		floor(s, mat, box);
		spots.forEach(([x, z], i) => {
			// High enough that the camera sees the floor under it: its shadow at (x, z), it nearer x × 14 / 11.
			blocker(s, mat, box, `Post${i}`, [x, 3, z], [0.3, 0.3, 0.3]);
			add(`Spot${i}`, { kind: 'spot-light', color: [1, 1, 1], intensity: 30, castShadow: true, angle: 0.25, target: [x, 0, z], shadow: { intensity: 1, mapSize: 512 } }, [x, 6, z + 0.001]);
		});
	}, 'pcf');
	const at = (x: number, z: number): number => p(0.5 + x / VIEW, 0.5 + z / VIEW);
	const each = spots.map(([x, z]) => ({ at: [x, z], lit: at(x + 0.9, z), shadowed: at(x, z) }));
	const ok = each.every((e) => e.lit > 60 && e.shadowed < e.lit * 0.3);
	results['24 shadowing spot lights, no cap: every light lights its patch, and every one casts its shadow'] = { ok, detail: each };
	if (!ok) errors.push(`${kind}: 24 lights failed: ${JSON.stringify(each)}`);
}

// The glTF decoder helpers with their files served (stand-ins with the real decoders' interfaces): decoding in Web
// Workers, several meshes at once, without loading the decoder on the page; on the page with `workers: 0`.
async function decoderChecks(): Promise<void> {
	const results = report.results.webgpu;
	const check = (name: string, ok: boolean, detail: unknown): void => {
		results[`glTF decoder helpers: ${name}`] = { ok, detail };
		if (!ok) errors.push(`glTF decoder helpers: ${name} failed: ${JSON.stringify(detail)}`);
	};
	const files = { js: 'fake-decoders.js', wasm: 'fake.wasm' };
	const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
	const page = globalThis as unknown as { DracoDecoderModule?: unknown; BASIS?: unknown };
	// Three meshes, each its own Draco data, through the loader.
	const parts = [0, 1, 2].map((m) => json({ mesh: true, points: 3, faces: [0, 1, 2], attributes: { 7: [m, 0, 0, 1, 0, 0, 0, 1, 0] } }));
	const total = parts.reduce((n, p) => n + p.byteLength, 0);
	const bin = new Uint8Array(total);
	let off = 0;
	const views = parts.map((p) => (bin.set(p, off), (off += p.byteLength), { buffer: 0, byteOffset: off - p.byteLength, byteLength: p.byteLength }));
	const doc = {
		asset: { version: '2.0' },
		extensionsUsed: ['KHR_draco_mesh_compression'],
		extensionsRequired: ['KHR_draco_mesh_compression'],
		scenes: [{ nodes: [0, 1, 2] }],
		nodes: [0, 1, 2].map((m) => ({ mesh: m })),
		meshes: [0, 1, 2].map((m) => ({ primitives: [{ attributes: { POSITION: m * 2 }, indices: m * 2 + 1, extensions: { KHR_draco_mesh_compression: { bufferView: m, attributes: { POSITION: 7 } } } }] })),
		bufferViews: views,
		accessors: [0, 1, 2].flatMap(() => [{ componentType: 5126, count: 3, type: 'VEC3' }, { componentType: 5125, count: 3, type: 'SCALAR' }]),
	};
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	try {
		using decodeDraco = createDracoDecoder({ path: '/decoders', files, workers: 2 });
		using loaded = await loadGLTF(doc, [bin], scene, renderer, { decodeDraco });
		const first = loaded.geometries.map((g) => g.value.positions[0]);
		check('Draco meshes decode in workers, and the decoder never loads on the page', first.join() === '0,1,2' && page.DracoDecoderModule === undefined, { first, onPage: page.DracoDecoderModule !== undefined });
		// After dispose() the workers start again.
		decodeDraco.dispose();
		const again = await decodeDraco(parts[2]!, { POSITION: { id: 7, type: 'Float32Array', itemSize: 3 } });
		check('a disposed Draco decoder starts its workers again', again.attributes.POSITION?.[0] === 2, { again: [...(again.attributes.POSITION ?? [])] });

		// A KTX2 header 16 texels wide (the stand-in reads only that), to BC7, in a worker.
		const ktx = new Uint8Array(80);
		new DataView(ktx.buffer).setUint32(20, 16, true);
		using transcodeBasis = createBasisTranscoder({ path: '/decoders/', files, workers: 1 });
		const info = { width: 16, height: 16, levels: 5, codec: 'uastc', srgb: true, hasAlpha: true, vkFormat: 0, supercompression: 0 } as const;
		const t = await transcodeBasis(ktx, info, ['bc7-rgba-unorm']);
		const sizes = [t.data.byteLength, ...(t.mipmaps ?? []).map((m) => m.byteLength)];
		check('KTX2 transcodes in a worker, every mip level, to the format asked for', t.format === 'bc7-rgba-unorm' && sizes.join() === '256,64,16,16,16' && t.data[1] === 6 && page.BASIS === undefined, { format: t.format, sizes });

		// Files that aren't there: an error, not a hang.
		const missing = await createDracoDecoder({ path: '/nowhere/', workers: 1 })(parts[0]!, {}).then(() => 'decoded', (e: Error) => e.message);
		check('a decoder whose files are missing fails with an error naming them', /could not load .*nowhere\/draco_decoder\.wasm/.test(missing), { missing });

		// On the page.
		using here = createDracoDecoder({ path: '/decoders/', files, workers: 0 });
		const local = await here(parts[1]!, { POSITION: { id: 7, type: 'Float32Array', itemSize: 3 } });
		check('workers: 0 decodes on the page, loading the decoder there', local.attributes.POSITION?.[0] === 1 && page.DracoDecoderModule !== undefined, { local: [...(local.attributes.POSITION ?? [])] });

		// ather3d's own decoders, which need no files: in workers from their source text, the same results as on the page.
		const Real = globalThis.Worker;
		let started = 0;
		globalThis.Worker = class extends Real {
			constructor(u: string | URL) {
				super(u);
				started++;
			}
		};
		try {
			const bytes = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const request: Record<string, DracoAttributeRequest> = { POSITION: { id: 0, type: 'Float32Array', itemSize: 3 }, TEXCOORD_0: { id: 2, type: 'Float32Array', itemSize: 2 } };
			const flat = (r: { indices?: ArrayLike<number>; attributes: Record<string, ArrayLike<number>> }): string => [r.indices, r.attributes.POSITION, r.attributes.TEXCOORD_0].map((a) => Array.from(a ?? []).join()).join(';');
			using mine = createDracoDecoder({ workers: 2 });
			using mineHere = createDracoDecoder({ workers: 0 });
			for (const [n, f] of Object.entries({ edgebreakerDraco, valenceDraco })) {
				const a = flat((await mine(bytes(f.data), request)) as never), b = flat((await mineHere(bytes(f.data), request)) as never);
				check(`own Draco decoder in workers, ${n}`, a === b && a.length > 1000 && started === 2, { characters: a.length, same: a === b, started });
			}
			using basis = createBasisTranscoder({ workers: 1 });
			using basisHere = createBasisTranscoder({ workers: 0 });
			const k = bytes(uastcKTX2), about = readKTX2(k);
			for (const formats of [['bc7-rgba-unorm'], []] as const) {
				const a = await basis(k, about, formats), b = await basisHere(k, about, formats);
				check(`own Basis transcoder in workers, ${a.format}`, a.format === (formats[0] ?? 'rgba8unorm') && a.data.join() === b.data.join() && a.mipmaps?.length === 4 && started === 3, { format: a.format, started });
			}
			// The JPEG decoder for use outside the browser, against the browser's.
			for (const [n, f] of Object.entries({ baselineJPEG, progressiveJPEG })) {
				const own = await decodeImage(bytes(f)), bmp = await createImageBitmap(new Blob([bytes(f) as BlobPart], { type: 'image/jpeg' }));
				const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
				ctx.drawImage(bmp, 0, 0);
				const theirs = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
				const worst = Math.max(...Array.from(own.data as Uint8Array, (v, i) => Math.abs(v - theirs[i]!)));
				check(`${n} as the browser decodes it`, own.width === 24 && theirs.length === own.data.length && worst <= 6, { worst });
			}
		} finally {
			globalThis.Worker = Real;
		}
	} catch (e) {
		check('ran', false, e instanceof Error ? e.message : String(e));
	}
}

// What glass shows behind it, textures that play, cube textures in custom materials, extra UV sets and joints.
async function materialInputChecks(kind: Backend): Promise<void> {
	const check = (name: string, ok: boolean, detail: unknown): void => {
		report.results[kind][name] = { ok, detail };
		if (!ok) errors.push(`${kind}: ${name} failed: ${JSON.stringify(detail)}`);
	};
	const is = (c: number[], want: number[], by = 12): boolean => c.every((v, i) => Math.abs(v - want[i]!) <= by);
	/** The color at world (x, z) on the plane y = `y`, seen from the camera at y = 14. */
	const at = (p: Probe, x: number, z: number, y = 0): [number, number, number] => p.rgb(0.5 + (x * 14) / (14 - y) / VIEW, 0.5 + (z * 14) / (14 - y) / VIEW);
	const still = { castShadow: false, receiveShadow: false };

	// --- Refraction ---
	const RED: [number, number, number, number] = [1, 0, 0, 1], BLUE: typeof RED = [0, 0, 1, 1];
	const glassScene = async (glass: MaterialData | null, on = true, customRender?: SceneOptions['customRender'], bake?: (r: Renderer) => void): Promise<Probe> => {
		await useRefraction(on);
		return renderScene(kind, (s, add, mat, box, upload) => {
			s.background = [0.1, 0.4, 0.2];
			// Red to the left of x = 0, blue to the right, green background past z = 5.
			for (const [x, baseColor] of [[-4, RED], [4, BLUE]] as const) s.add(new SceneNode({ name: 'Half', position: [x, -0.5, 0], scale: [8, 1, 10], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor })), ...still } }));
			if (glass) for (const z of [0, 6]) add('Ball', { kind: 'mesh', geometry: upload('Ball', createSphereGeometry(1.5, 48, 32)), material: mat(glass), ...still }, [0, 3, z]);
		}, undefined, { ...(customRender ? { customRender } : {}), ...(bake ? { bake: async (_s: SceneGraph, r: Renderer) => bake(r) } : {}) });
	};
	const clear = { baseColor: [1, 1, 1, 1] as const, metallic: 0, roughness: 0, transmission: 1, specularFactor: 0 };
	const bare = await glassScene(null);
	const thin = await glassScene(physicalMaterial({ ...clear, ior: 1.5, thickness: 0 } as never));
	const thick = await glassScene(physicalMaterial({ ...clear, ior: 1.5, thickness: 5 } as never));
	const rough = await glassScene(physicalMaterial({ ...clear, ior: 1.5, thickness: 0, roughness: 0.6 } as never));
	const off = await glassScene(physicalMaterial({ ...clear, ior: 1.5, thickness: 5 } as never), false);
	await useRefraction();
	const spots = [[-0.5, 0], [0.5, 0], [-0.8, 6], [0.8, 6]] as const;
	const seen = (p: Probe): number[][] => spots.map(([x, z]) => at(p, x, z, 3));
	check('refraction: thin glass shows exactly what is behind it, over meshes and background', seen(thin).every((c, i) => is(c, seen(bare)[i]!, 4)), { bare: seen(bare), thin: seen(thin) });
	const flip = (p: Probe): number[][] => [-1.1, 1.1].map((x) => at(p, x, 0, 3));
	check('refraction: a glass ball bends the picture toward its middle', ((l, r) => l![2]! > 150 && l![0]! < 60 && r![0]! > 150 && r![2]! < 60)(...(flip(thick) as [number[], number[]])), { left: flip(thick)[0], right: flip(thick)[1] });
	check('refraction: useRefraction(false) lets the background through straight', ((l, r) => l![0]! > l![2]! && r![2]! > r![0]!)(...(flip(off) as [number[], number[]])), { left: flip(off)[0], right: flip(off)[1] });
	const bytes = await glassScene(physicalMaterial({ ...clear, ior: 1.5, thickness: 0 } as never), true, undefined, (r) => void ((r.backend as { floatRenderTargets: boolean }).floatRenderTargets = false));
	check('refraction: the same without float render targets', seen(bytes).every((c, i) => is(c, seen(thin)[i]!, 6)), { bytes: seen(bytes) });
	// Two views side by side, as WebXR draws them: each eye's glass shows its own view.
	const eyes = async (glass: MaterialData | null): Promise<number[][]> => {
		const p = await glassScene(glass, true, (s, cam, renderer) => {
			for (const x of [0, 1]) {
				cam.setPosition(x * 0.8, 14, 0);
				renderer._target = { pass: { label: 'View', viewport: [(x * SIZE) / 2, 0, SIZE / 2, SIZE], clearDepth: !x }, flip: false, keepBg: true, again: !!x };
				renderer.render(s, cam, 0.5);
			}
			renderer._target = undefined;
		});
		return [0.17, 0.21, 0.24, 0.26, 0.29, 0.67, 0.71, 0.75, 0.79].map((x) => p.rgb(x, 0.5));
	};
	const [eyesBare, eyesThin] = [await eyes(null), await eyes(physicalMaterial({ ...clear, ior: 1.5, thickness: 0 } as never))];
	check('refraction: two views, as WebXR draws them', eyesThin.every((c, i) => is(c, eyesBare[i]!, 4)) && new Set(eyesBare.map(String)).size >= 2, { bare: eyesBare, thin: eyesThin });
	const mixed = at(rough, -0.05, 0, 3);
	check('refraction: rough glass blurs it', mixed[0] > 60 && mixed[2] > 60 && at(thin, -0.4, 0, 3)[2] < 5, { edge: mixed, sharp: at(thin, -0.4, 0, 3) });

	// Glass over glass: a green pane below, half covered by a clear one; both over the meshes, and over the background.
	const panes = async (layers: number, upper: boolean, mask = false): Promise<number[][]> => {
		await useRefraction(true, layers);
		const p = await renderScene(kind, (s, _add, mat, box) => {
			s.background = [0.1, 0.4, 0.2];
			s.add(new SceneNode({ name: 'Floor', position: [-4, -0.5, 0], scale: [8, 1, 10], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 1, 1, 1] })), ...still } }));
			const pane = (x: number, y: number, size: number, color: readonly [number, number, number, number]): void =>
				void s.add(new SceneNode({ name: 'Pane', position: [x, y, 0], scale: [size, 0.1, 4], attachment: { kind: 'mesh', geometry: box, material: mat(physicalMaterial({ ...clear, baseColor: color, ior: 1.5, thickness: 0, ...(mask ? { alphaMode: 'opaque' } : {}) } as never)), ...still } }));
			pane(0, 1, 8, mask ? [1, 1, 1, 1] : [0.05, 1, 0.05, 1]);
			if (upper) pane(0, 2, 5, [1, 1, 1, 1]), pane(0, 3, 4, [1, 1, 1, 1]);
		});
		return [at(p, -1, 0, 3), at(p, 1, 0, 3), at(p, -3.3, 0, 1)];
	};
	const [one, all, flat, plainBack] = [await panes(4, false), await panes(4, true), await panes(1, true), await panes(4, true, true)];
	await useRefraction();
	check('refraction: glass shows through other glass, three deep', all.every((c, i) => is(c, one[i]!, 4)) && one[0]![1]! > one[0]![0]! + 80, { onePane: one, three: all });
	check('refraction: the background through three panes keeps its color', is(plainBack[1]!, [89, 170, 124], 4), { got: plainBack[1] });
	check('refraction: with one layer, glass shows only what is not glass', Math.abs(flat[0]![0]! - flat[0]![1]!) < 12, { flat: flat[0] });

	// --- The background's color in a render target, as on the canvas ---
	const quadOf = (y: number): GeometryData => ({ positions: new Float32Array([-1, y, -1, 1, y, -1, 1, y, 1, -1, y, 1]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), indices: new Uint16Array([0, 2, 1, 0, 3, 2]), bounds: { min: [-1, y, -1], max: [1, y, 1] }, vertexCount: 4, indexCount: 6 }) as never;
	{
		const paint = (post: boolean): Promise<Probe> => renderScene(kind, (s) => void (s.background = [0.1, 0.4, 0.2]), undefined, post ? { customRender: (s, cam, renderer) => void new PostProcessor(renderer, { width: SIZE, height: SIZE }).render(s, cam, 1) } : {});
		const [direct, post] = [(await paint(false)).rgb(0.5, 0.5), (await paint(true)).rgb(0.5, 0.5)];
		// Post-processing tone maps the whole picture, background included: ACES of (0.1, 0.4, 0.2), encoded once.
		check('a background color is encoded once, on the canvas and through post-processing', is(direct, [89, 170, 124], 2) && is(post, [99, 194, 149], 2), { direct, post });
	}

	// --- Cube textures in custom materials: a face color where the normal points ---
	const FACES = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [0, 255, 255], [255, 0, 255]];
	const cubeData: TextureData = { width: 2, height: 2, cube: true, format: 'rgba8unorm', data: Uint8Array.from(FACES.flatMap((c) => [0, 1, 2, 3].flatMap(() => [...c, 255]))), magFilter: 'nearest', minFilter: 'nearest' };
	const cubed = await renderScene(kind, (_s, add, mat, _box, upload, tex) => {
		const ball = upload('Ball', createSphereGeometry(2, 48, 32));
		add('Ball', { kind: 'mesh', geometry: ball, material: mat(customMaterial({ kind: 'graph', key: 'cube', color: sampleTexture('baseColor', worldNormal()) }, { baseColorTexture: tex('Cube', cubeData) })), castShadow: true, receiveShadow: false }, [0, 0, 0]);
	});
	const faces = [[0, 0], [1.75, 0], [-1.75, 0], [0, 1.75], [0, -1.75]].map(([x, z]) => at(cubed, x!, z!, x || z ? 0.9 : 2));
	check('custom material: sampleTexture() reads a cube texture by direction', faces.every((c, i) => is(c, FACES[[2, 0, 1, 4, 5][i]!]!)), { faces });

	// --- Cube textures in the built-in materials: outward from the mesh's origin, in its own space ---
	const installedCubes = effects.length;
	useCubeMaps();
	try {
		// Turned a quarter around Z (+X to +Y), stretched and mirrored: its +X face is on top.
		const own = await renderScene(kind, (s, _add, mat, _box, upload, tex) => {
			const ball = upload('Ball', createSphereGeometry(1, 48, 32));
			s.add(new SceneNode({ name: 'Ball', position: [1, 0, 1], quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [2, 2, -2], attachment: { kind: 'mesh', geometry: ball, material: mat(unlitMaterial({ baseColorTexture: tex('Cube', cubeData) })), ...still } }));
		});
		const turned = [[0, 0], [1.75, 0], [-1.75, 0], [0, 1.75], [0, -1.75]].map(([x, z]) => at(own, 1 + x!, 1 + z!, x || z ? 0.9 : 2));
		const enc = (c: number[]): number[] => c.map((v) => (v ? 232 : 0));
		check('cube maps: an unlit base color turns with its mesh', turned.every((c, i) => is(c, enc(FACES[[0, 3, 2, 5, 4][i]!]!), 8)), { turned });
		// A ball cut open at its top and bottom: light falls through onto the floor.
		const holes: TextureData = { ...cubeData, data: Uint8Array.from([255, 255, 0, 0, 255, 255].flatMap((a) => new Array(4).fill([255, 255, 255, a]).flat())) };
		for (const cut of [true, false]) {
			const p = await renderScene(kind, (s, add, mat, box, upload, tex) => {
				floor(s, mat, box, pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 1, metallic: 0 }));
				add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, target: [0, 0, 0] }, [0, 10, 0.01]);
				add('Ball', { kind: 'mesh', geometry: upload('Ball', createSphereGeometry(2, 48, 32)), material: mat(pbrMaterial({ baseColor: [1, 1, 1, 1], alphaMode: cut ? 'mask' : 'opaque', alphaCutoff: 0.5, doubleSided: true, baseColorTexture: tex('Holes', holes) })), castShadow: true, receiveShadow: false }, [0, 2.5, 0]);
			});
			const [middle, outside] = [at(p, 0, 0)[0], at(p, 5, 5)[0]];
			if (cut) check('cube maps: alpha cuts holes, in shadows too', Math.abs(middle - outside) < 12 && outside > 100, { middle, outside });
		}
		// A square that is exactly its cube's +Y face, with the same picture as a 2D map and on that face: they must
		// look the same, tangents included. The first is an instance, turned a quarter around Y and away from its node.
		const N = 16, art = new Uint8Array(N * N * 4);
		for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) art.set([128 + 90 * Math.sin(x / 3), 128 + 90 * Math.cos(y / 4 + x / 9), 200, 255], (y * N + x) * 4);
		const flatArt: TextureData = { width: N, height: N, format: 'rgba8unorm', data: art, magFilter: 'linear', minFilter: 'linear' };
		const six = new Uint8Array(art.length * 6).fill(128);
		six.set(art, art.length * 2);
		const cubeArt: TextureData = { ...flatArt, cube: true, data: six };
		const spots = [-3, -1, 1, 3].flatMap((x) => [[x - 0.5, -0.5], [x + 0.5, -0.4], [x - 0.3, 0.6], [x + 0.6, 0.5]]);
		const square = (art: TextureData | null): Promise<Probe> => renderScene(kind, (s, add, mat, _box, upload, tex) => {
			const map = art && tex('Art', art), quad = upload('Face', quadOf(1));
			add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: false, target: [0, 0, 0] }, [4, 9, 3]);
			const base = { baseColor: [0.7, 0.7, 0.7, 1] as [number, number, number, number], metallic: 0, roughness: 0.5 };
			const mats = [pbrMaterial({ ...base, ...(map ? { normalTexture: map } : {}) }), lambertMaterial({ ...base, ...(map ? { bumpTexture: map, bumpScale: 0.6 } : {}) }), physicalMaterial({ ...base, metallic: 1, anisotropy: 0.9, ...(map ? { anisotropyTexture: map } : {}) }), physicalMaterial({ ...base, clearcoat: 1, clearcoatRoughness: 0.4, ...(map ? { clearcoatNormalTexture: map } : {}) })];
			mats.forEach((m, i) => s.add(new SceneNode({ name: 'Face', position: [i * 2 - 3, i ? 0 : 1, 0], attachment: { kind: 'mesh', geometry: quad, material: mat(m), ...still, ...(i ? {} : { instances: Float32Array.of(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 1) }) } })));
		});
		const [as2D, asCube, plain] = [await square(flatArt), await square(cubeArt), await square(null)];
		const rows = spots.map(([x, z]) => [at(as2D, x!, z!, 1), at(asCube, x!, z!, 1), at(plain, x!, z!, 1)]);
		['normal', 'bump', 'anisotropy', 'clearcoat normal'].forEach((name, i) => {
			const mine = rows.slice(i * 4, i * 4 + 4);
			check(`cube maps: a ${name} map shades as the same picture does in 2D`, mine.every(([a, b]) => is(a!, b!, 6)) && mine.some(([a, , c]) => !is(a!, c!, 6)), { mine });
		});
		// A matcap by the normal seen from the camera, a displacement toward +X only, and two instances each around itself.
		const lift: TextureData = { ...cubeData, data: Uint8Array.from([255, 0, 0, 0, 0, 0].flatMap((v) => new Array(16).fill(v))) };
		const others = await renderScene(kind, (s, _add, mat, _box, upload, tex) => {
			const ball = upload('Ball', createSphereGeometry(1, 48, 32)), colors = tex('Cube', cubeData);
			const put = (x: number, z: number, m: MaterialData, instances?: Float32Array): void => void s.add(new SceneNode({ name: 'B', position: [x, 0, z], attachment: { kind: 'mesh', geometry: ball, material: mat(m), ...still, ...(instances ? { instances } : {}) } }));
			put(-3, -3, matcapMaterial({ matcapTexture: colors }));
			put(1, -3, unlitMaterial({ baseColor: [1, 1, 1, 1], displacementTexture: tex('Lift', lift), displacementScale: 1 }));
			put(0, 2, unlitMaterial({ baseColorTexture: colors }), Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -3, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1));
		});
		const [matcap, moved, each] = [
			[[0, 0], [0.85, 0], [-0.85, 0], [0, -0.85]].map(([x, z]) => at(others, x! - 3, z! - 3, x || z ? 0.5 : 1)),
			[at(others, 2.7, -3), at(others, -0.5, -3)],
			[-3, 3].flatMap((x) => [at(others, x, 2, 1), at(others, x + 0.85, 2, 0.5), at(others, x - 0.85, 2, 0.5)]),
		];
		check('cube maps: a matcap over the whole sphere, by the normal seen from the camera', matcap.every((c, i) => is(c, enc(FACES[[4, 0, 1, 2][i]!]!), 40)), { matcap });
		check('cube maps: displacement', is(moved[0]!, [232, 232, 232], 4) && !is(moved[1]!, [232, 232, 232], 60), { moved });
		check('cube maps: each instance around its own center', each.every((c, i) => is(c, enc(FACES[[2, 0, 1][i % 3]!]!), 8)), { each });
	} finally {
		effects.splice(installedCubes);
	}

	// --- UV sets 4 to 11: each quad reads one, every other set points at the red half ---
	const many = await renderScene(kind, (s, _add, mat, _box, upload, tex) => {
		const halves = tex('Halves', { width: 2, height: 1, format: 'rgba8unorm-srgb', data: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255), magFilter: 'nearest', minFilter: 'nearest' });
		([4, 7, 10, 11, 5] as const).forEach((set, i) => {
			const quad = quadOf(0), moreUVs = new Float32Array(64).fill(0.1);
			for (let v = 0; v < 4; v++) moreUVs.set(quad.uvs!.subarray(v * 2, v * 2 + 2), v * 16 + (set - 4) * 2);
			// The last has no such sets: it reads (0, 0).
			const geometry = upload(`Q${i}`, { ...quad, uvs: new Float32Array(8).fill(0.1), ...(i < 4 ? { moreUVs } : {}) });
			s.add(new SceneNode({ name: 'Q', position: [i * 2.4 - 4.8, 0, 0], attachment: { kind: 'mesh', geometry, material: mat(unlitMaterial({ baseColorTexture: halves, textureTransforms: { baseColor: { texCoord: set } } })), ...still } }));
		});
	});
	const pairs = [0, 1, 2, 3, 4].map((i) => [at(many, i * 2.4 - 5.3, 0), at(many, i * 2.4 - 4.3, 0)]);
	// Past 11: a material's other sets all come from `allUVs`, those below 4 too. The second has vertex colors, the last no such sets.
	const most = await renderScene(kind, (s, _add, mat, _box, upload, tex) => {
		const halves = tex('Halves', { width: 2, height: 1, format: 'rgba8unorm-srgb', data: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255), magFilter: 'nearest', minFilter: 'nearest' });
		const white = tex('White', { width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array(4).fill(255) });
		([[12, 0], [16, 1], [2, 13], [7, 15], [16, 0]] as const).forEach(([set, other], i) => {
			const quad = quadOf(0), allUVs = new Float32Array(128).fill(0.1);
			for (let v = 0; v < 4; v++) allUVs.set(quad.uvs!.subarray(v * 2, v * 2 + 2), v * 32 + (set - 1) * 2);
			const geometry = upload(`Q${i}`, { ...quad, uvs: new Float32Array(8).fill(0.1), ...(i === 1 ? { colors: new Float32Array(16).fill(1) } : {}), ...(i < 4 ? { allUVs } : {}) });
			s.add(new SceneNode({ name: 'Q', position: [i * 2.4 - 4.8, 0, 0], attachment: { kind: 'mesh', geometry, material: mat(unlitMaterial({ baseColorTexture: halves, alphaTexture: white, vertexColors: i === 1, textureTransforms: { baseColor: { texCoord: set }, alpha: { texCoord: other } } })), ...still } }));
		});
	});
	const far = [0, 1, 2, 3, 4].map((i) => [at(most, i * 2.4 - 5.3, 0), at(most, i * 2.4 - 4.3, 0)]);
	check('UV sets 12 to 16, and those below them in the same material', far.every(([l, r], i) => is(l!, [232, 0, 0]) && is(r!, i < 4 ? [0, 0, 232] : [232, 0, 0])), { far });
	check('UV sets 4 to 11', pairs.every(([l, r], i) => is(l!, [232, 0, 0]) && is(r!, i < 4 ? [0, 0, 232] : [232, 0, 0])), { pairs });

	// --- KTX2 videos, and WebP textures of a glTF file that requires them ---
	const fromB64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
	let formats: string[] = [];
	const clips = await renderScene(kind, () => {}, undefined, {
		bake: async (s, renderer) => {
			const quad = uploadGeometry(s, renderer, 'Quad', quadOf(0));
			const show = (t: ResourceHandle<TextureData>, x: number, z: number, size = 1): SceneNode => s.add(new SceneNode({ name: 'Screen', position: [x, 0, z], scale: [size, 1, size], attachment: { kind: 'mesh', geometry: quad, material: registerMaterial(s, 'M', unlitMaterial({ baseColorTexture: t })), ...still } })) as never;
			for (const [k, times] of [[0.0], [0.1], [0.1, 0.35], [0.3, 0.2], [0.55]].entries()) {
				const video = await createKTX2Video(s, renderer, fromB64(videoETC1S.data));
				for (const t of times) video.update(t);
				show(video.texture, k * 2.4 - 4.8, -2);
				formats.push(video.texture.value.format);
			}
			const other = await createKTX2Video(s, renderer, fromB64(videoUASTC.data), { frameRate: 1, loop: false });
			other.update(1);
			other.update(9);
			show(other.texture, -4.8, 1);
			// Tiny on screen, so drawn from the smaller mip levels: the file's, and made ones. And from a worker.
			const small = [await createKTX2Video(s, renderer, fromB64(videoMipmaps), { frameRate: 1 }), await createKTX2Video(s, renderer, fromB64(videoUASTC.data), { frameRate: 1, mipmaps: true }), await createKTX2Video(s, renderer, fromB64(videoETC1S.data), { frameRate: 1, worker: true })];
			formats.push(...small.map((v) => v.texture.value.format));
			small.forEach((v, i) => {
				v.update(1);
				v.update(2);
				show(v.texture, i * 1.5 - 3, 3.5, i < 2 ? 0.12 : 1);
			});
			// Animated AVIF, by the browser's decoder and by ather3d's: green, then blue.
			for (const [x, native, time] of [[1.5, true, 0.2], [2.5, true, 0.95], [3.5, false, 0.2], [4.5, false, 0.95]] as const) {
				const animation = await createAnimatedAVIF(s, renderer, fromB64(animatedAVIF), { native });
				await animation.update(0.35);
				await animation.update(time);
				show(animation.texture, x, 3.5, 0.45);
			}
			await new Promise((r) => setTimeout(r, 400));
			for (const [ext, mimeType, picture, x] of [['EXT_texture_webp', 'image/webp', losslessWebP.data, 0], ['EXT_texture_avif', 'image/avif', pictureAVIF, 3]] as const) {
			const { bin, bufferViews } = ((a: Uint8Array) => ({ bin: a, bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 32 }, { buffer: 0, byteOffset: 80, byteLength: 12 }, { buffer: 0, byteOffset: 92, byteLength: a.length - 92 }] }))(
				new Uint8Array(await new Blob([quadOf(0).positions, quadOf(0).uvs, quadOf(0).indices, fromB64(picture)] as BlobPart[]).arrayBuffer()),
			);
			await loadGLTF({
				asset: { version: '2.0' }, extensionsUsed: ['KHR_materials_unlit', ext], extensionsRequired: [ext],
				scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, translation: [x, 0, 1] }],
				meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
				materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, extensions: { KHR_materials_unlit: {} } }],
				textures: [{ extensions: { [ext]: { source: 0 } } }], images: [{ bufferView: 3, mimeType }], bufferViews,
				accessors: [[4, 'VEC3', 5126], [4, 'VEC2', 5126], [6, 'SCALAR', 5123]].map(([count, type, componentType], bufferView) => ({ bufferView, componentType, count, type })),
			}, [bin], s, renderer);
			}
		},
	});
	const frames = [0, 1, 2, 3, 4].map((k) => [at(clips, k * 2.4 - 5.3, -2), at(clips, k * 2.4 - 4.3, -2)]);
	const colors = [[232, 0, 0], [0, 232, 0], [232, 232, 0], [0, 0, 232], [0, 232, 0]];
	check('KTX2 video: any frame, forward, back and around again', frames.every(([l, r], k) => is(l!, colors[k]!, 14) && is(r!, [232, 232, 232], 8)), { frames, formats });
	check('KTX2 video: UASTC, staying on its last frame', is(at(clips, -5.3, 1), [0, 0, 232], 8), { got: at(clips, -5.3, 1) });
	const tiny = [at(clips, -3, 3.5), at(clips, -1.5, 3.5), at(clips, -0.5, 3.5), at(clips, 0.5, 3.5)];
	check('KTX2 video: mipmaps, from the file and made', is(tiny[0]!, [0, 0, 232], 14) && tiny[1]![2] > 220 && tiny[1]![0] > 90 && tiny[1]![0] < 210, { tiny, formats });
	check('KTX2 video: decoded in a worker, the latest frame asked for', is(tiny[2]!, [0, 0, 232], 14) && is(tiny[3]!, [232, 232, 232], 8), { tiny });
	const moving = [1.35, 2.35, 3.35, 4.35].map((x) => at(clips, x, 3.55));
	check('animated AVIF: any frame, by the browser\'s decoder and ather3d\'s', moving.every((c, i) => is(c!, i % 2 ? [0, 0, 230] : [0, 230, 0], 14)), { moving, native: 'ImageDecoder' in globalThis });
	for (const [name, x] of [['EXT_texture_webp', 0], ['EXT_texture_avif', 3]] as const) {
		const [l, r] = [at(clips, x - 0.5, 0.5), at(clips, x + 0.5, 0.5)];
		check(`glTF: ${name}`, l[0] > 150 && l[1] < 60 && l[2] < 60 && r[1] > 120 && r[0] < 70, { left: l, right: r });
	}

	// --- Live textures ---
	const picture = document.createElement('canvas');
	picture.width = 64;
	picture.height = 32;
	const pen = picture.getContext('2d')!;
	const fill = (left: string, right: string, bottom: string): void => {
		pen.fillStyle = left;
		pen.fillRect(0, 0, 32, 32);
		pen.fillStyle = right;
		pen.fillRect(32, 0, 32, 32);
		pen.fillStyle = bottom;
		pen.fillRect(0, 16, 64, 16);
	};
	const stream = picture.captureStream(30);
	const video = document.createElement('video');
	video.muted = true;
	video.playsInline = true;
	video.srcObject = stream;
	fill('#f00', '#00f', '#fff');
	document.body.append(video);
	await video.play();
	const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
	for (let i = 0; i < 100 && !video.videoWidth; i++) await wait(20);
	const base = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, visible: true, castShadow: false, receiveShadow: false };
	let live: ReturnType<typeof createLiveTexture> | undefined, played: ReturnType<typeof createLiveTexture> | undefined, renders = 0;
	const shown = await renderScene(kind, () => {}, undefined, {
		bake: async (s, renderer) => {
			const quad = uploadGeometry(s, renderer, 'Quad', quadOf(0));
			const show = (t: ResourceHandle<TextureData>, x: number): SceneNode => s.add(new SceneNode({ name: 'Screen', position: [x, 0, -3], scale: [1.5, 1, 1.5], attachment: { kind: 'mesh', geometry: quad, material: registerMaterial(s, 'M', unlitMaterial({ baseColorTexture: t })), ...still } })) as never;
			live = createLiveTexture(s, renderer, picture);
			played = createLiveTexture(s, renderer, video);
			await live.ready;
			show(live.texture, -3);
			show(played.texture, 3);
			// The Three.js importer: a VideoTexture (flipY), on a plane with v = 1 at its top.
			const attribute = (a: number[], itemSize: number): object => ({ array: new Float32Array(a), itemSize, count: a.length / itemSize });
			importThreeScene({
				...base, type: 'Mesh', name: 'Video', position: { x: 0, y: 0, z: 3 }, scale: { x: 1.5, y: 1, z: 1.5 }, children: [],
				geometry: { attributes: { position: attribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3), normal: attribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3), uv: attribute([0, 1, 1, 1, 1, 0, 0, 0], 2) }, index: { array: new Uint16Array([0, 2, 1, 0, 3, 2]), itemSize: 1, count: 6 } },
				material: { type: 'MeshBasicMaterial', color: { r: 1, g: 1, b: 1 }, map: { image: video, flipY: true, colorSpace: 'srgb', generateMipmaps: false } },
			} as never, s, { renderer });
		},
		more: async (frame, idle) => {
			frame();
			await idle();
			// A new picture: the canvas shows it once told to, the videos by themselves.
			fill('#0f0', '#ff0', '#f0f');
			live!.update();
			for (; renders < 40; renders++) {
				await wait(25);
				fill('#0f0', '#ff0', '#f0f');
				frame();
			}
			await idle();
			// The page can take a frame away once anything waits: the one that is read comes last.
			frame();
		},
	});
	for (const [name, x, z] of [['a canvas, after update()', -3, -3], ['a playing video', 3, -3], ['a Three.js VideoTexture', 0, 3]] as const) {
		const got = [at(shown, x - 0.75, z - 0.75), at(shown, x + 0.75, z - 0.75), at(shown, x, z + 0.75)];
		check(`live texture: ${name}`, is(got[0]!, [0, 255, 0], 30) && is(got[1]!, [255, 255, 0], 30) && is(got[2]!, [255, 0, 255], 30), { left: got[0], right: got[1], bottom: got[2] });
	}
	live?.dispose();
	played?.dispose();
	stream.getTracks().forEach((t) => t.stop());
	video.remove();

	// --- glTF: a texture on TEXCOORD_5 (left half red, right half blue; TEXCOORD_0 points at the red half) ---
	const sets = await renderScene(kind, () => {}, undefined, {
		bake: async (s, renderer) => {
			const quad = quadOf(0), zero = new Float32Array(8).fill(0.1), five = quad.uvs!;
			const arrays = [quad.positions, zero, five, new Uint16Array([0, 2, 1, 0, 3, 2])] as ArrayBufferView[];
			const bin = new Uint8Array(await new Blob([...arrays, Uint8Array.of(0)] as BlobPart[]).arrayBuffer());
			let byteOffset = 0;
			await loadGLTF({
				asset: { version: '2.0' },
				extensionsUsed: ['KHR_materials_unlit'],
				scenes: [{ nodes: [0] }],
				nodes: [{ mesh: 0, scale: [3, 1, 3] }],
				meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1, TEXCOORD_5: 2 }, indices: 3, material: 0 }] }],
				materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, texCoord: 5 } }, extensions: { KHR_materials_unlit: {} } }],
				textures: [{ source: 0 }],
				images: [{ bufferView: 4, mimeType: 'image/png' }],
				bufferViews: [...arrays, new Uint8Array(1)].map((a) => ({ buffer: 0, byteOffset: (byteOffset += a.byteLength) - a.byteLength, byteLength: a.byteLength })),
				accessors: [[4, 'VEC3', 5126], [4, 'VEC2', 5126], [4, 'VEC2', 5126], [6, 'SCALAR', 5123]].map(([count, type, componentType], bufferView) => ({ bufferView, componentType, count, type })),
			}, [bin], s, renderer, { decodeImage: () => ({ width: 2, height: 1, format: 'rgba8unorm-srgb', data: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255), magFilter: 'nearest', minFilter: 'nearest' }) });

		},
	});
	check('glTF: a texture on TEXCOORD_5', is(at(sets, -2, 0), [232, 0, 0]) && is(at(sets, 2, 0), [0, 0, 232]), { left: at(sets, -2, 0), right: at(sets, 2, 0) });

	// --- 12 joints per vertex: only the last ones move the mesh ---
	for (const mode of ['cpu', 'gpu'] as const) {
		const moved = await renderScene(kind, (s, _add, mat, _box, upload) => {
			const bones = Array.from({ length: 12 }, (_, i) => new SceneNode({ name: `J${i}`, position: [i === 11 ? 8 : 0, 0, 0] }));
			for (const b of bones) s.add(b);
			const quad = quadOf(0), n = 4;
			const geometry = upload('Quad', { ...quad, joints: Uint16Array.from({ length: n * 12 }, (_, i) => i % 12), weights: Float32Array.from({ length: n * 12 }, (_, i) => (i % 12 === 11 ? 0.5 : i % 12 === 2 ? 0.5 : 0)) });
			s.add(new SceneNode({ name: 'Skinned', attachment: { kind: 'mesh', geometry, material: mat(unlitMaterial({ baseColor: [1, 1, 1, 1] })), ...still, skin: { joints: bones } } }));
		}, undefined, { meshDeformation: mode, ...(mode === 'gpu' ? { more: async (frame) => untilGpuDeforms(frame) } : {}) });
		const got = [at(moved, 4, 0)[0], at(moved, 0, 0)[0], lastStats?.gpuDeformedMeshes ?? 0];
		check(`12 joints per vertex (${mode})`, got[0]! > 200 && got[1]! < 40 && (got[2]! > 0) === (mode === 'gpu'), { halfway: got[0], origin: got[1], onGpu: got[2] });
	}
}

// Clustered lighting draws what the full light loop draws: the same pixels, perspective and orthographic, PBR and
// Phong, with a cookie on one spot light; and how long a frame of many lights takes each way.
async function clusterChecks(kind: Backend): Promise<void> {
	await useRectAreaLights();
	const results = report.results[kind];
	const check = (name: string, ok: boolean, detail: unknown): void => {
		results[`clustered lighting: ${name}`] = { ok, detail };
		if (!ok) errors.push(`${kind}: clustered lighting: ${name} failed: ${JSON.stringify(detail)}`);
	};
	const hue = (i: number): Vec3 => [0.5 + 0.5 * Math.sin(i), 0.5 + 0.5 * Math.sin(i + 2.1), 0.5 + 0.5 * Math.sin(i + 4.2)];
	const lights = (count: number, range: number) => (s: SceneGraph, add: AddFn, mat: MatFn, box: Box, _u: UploadFn, tex: TexFn): void => {
		floor(s, mat, box, pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.6, metallic: 0 }));
		s.add(new SceneNode({ name: 'Ball', position: [2, 1, 2], scale: [2, 2, 2], attachment: { kind: 'mesh', geometry: box, material: mat(phongMaterial({ baseColor: [0.8, 0.8, 0.8, 1], shininess: 40 })), castShadow: false, receiveShadow: false } }));
		const side = Math.ceil(Math.sqrt(count));
		for (let i = 0; i < count; i++) {
			const x = ((i % side) + 0.5) / side * 24 - 12, z = (Math.floor(i / side) + 0.5) / side * 24 - 12;
			add(`P${i}`, { kind: 'point-light', color: hue(i), intensity: 4, range }, [x, 0.6, z]);
		}
		add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 30, castShadow: false, angle: 0.3, range: 9, target: [-4, 0, -4], map: tex('Cookie', { width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array([255, 80, 0, 255]), generateMipmaps: false }) }, [-4, 6, -4.001]);
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 0.2, castShadow: false, target: [0, 0, 0] }, [2, 10, 3]);
		// Rect lights: four with a range, over corners of the floor, and one without.
		for (let i = 0; i < 5; i++) {
			const x = i < 4 ? (i & 1 ? 5 : -5) : 0, z = i < 4 ? (i & 2 ? 5 : -5) : 0;
			add(`R${i}`, { kind: 'rect-area-light', color: hue(i * 2), intensity: i < 4 ? 3 : 0.3, width: 1.5, height: 0.6, target: [x, 0, z], ...(i < 4 ? { range: 3 } : {}) }, [x, 1.5, z]);
		}
	};
	const grid = (p: Probe): Array<[number, number, number]> => Array.from({ length: 40 * 40 }, (_, k) => p.rgb(((k % 40) + 0.5) / 40, (Math.floor(k / 40) + 0.5) / 40));
	const installed = effects.length;
	/** Whether the last frame's lists came from the compute pass: they are then not in the uploaded table. */
	const computed = (b: GraphicsBackend): boolean => {
		const { lastFrameUniforms: fu, lastLightData: ld } = b as unknown as { lastFrameUniforms: Float32Array; lastLightData: Float32Array };
		return fu[FRAME_LAYOUT.lightTable + 2]! * 4 === ld.length;
	};
	let used = false, uploaded: Float32Array = new Float32Array(0);
	/** Draws until the compute builder has loaded (WebGPU). The last frame is read in the task that draws it. */
	const settle: SceneOptions['more'] = async (frame, _sync, backend) => {
		for (let k = 0; k < 100 && kind === 'webgpu' && !computed(backend); k++) {
			await new Promise((r) => setTimeout(r, 20));
			frame();
		}
		used = computed(backend);
		uploaded = (backend as unknown as { lastLightData: Float32Array }).lastLightData;
	};
	const compare = async (name: string, opts?: SceneOptions): Promise<void> => {
		effects.splice(installed);
		const full = grid(await renderScene(kind, lights(100, 1.6), undefined, opts));
		useClusteredLighting({ compute: true });
		const clustered = grid(await renderScene(kind, lights(100, 1.6), undefined, { ...opts, more: settle }));
		check(`${name}: the lists are made by ${kind === 'webgpu' ? 'the compute pass' : 'the CPU'}`, used === (kind === 'webgpu'), { computed: used });
		let worst = 0, lit = 0;
		const off: unknown[] = [];
		full.forEach((f, k) => {
			const d = Math.max(...f.map((v, c) => Math.abs(v - clustered[k]![c]!)));
			worst = Math.max(worst, d);
			if (d > 2 && off.length < 6) off.push({ at: [k % 40, Math.floor(k / 40)], full: f, clustered: clustered[k] });
			if (f.some((v) => v > 30)) lit++;
		});
		check(`${name}: the same picture as the full light loop`, worst <= 2 && lit > 200, { worst, litSamples: lit, off });
	};
	try {
		await compare('100 point lights, 5 rect lights, a spot light with a cookie and a sun (perspective)');
		await compare('the same, orthographic', { ortho: { left: -VIEW / 2, right: VIEW / 2, top: VIEW / 2, bottom: -VIEW / 2 } });
		// Lights without a range reach every cell, unless `useLightCutoff()` gives them one: nearly the same picture then.
		const endless = (s: SceneGraph, add: AddFn, mat: MatFn, box: Box): void => {
			floor(s, mat, box, pbrMaterial({ baseColor: [0.8, 0.8, 0.8, 1], roughness: 0.6, metallic: 0, toneMapped: false }));
			for (let i = 0; i < 36; i++) add(`P${i}`, { kind: 'point-light', color: hue(i), intensity: 0.15 }, [(i % 6) * 4 - 10, 0.6, Math.floor(i / 6) * 4 - 10]);
			for (let i = 0; i < 4; i++) add(`R${i}`, { kind: 'rect-area-light', color: hue(i * 2), intensity: 0.4, width: 1, height: 0.6, target: [i & 1 ? 5 : -5, 0, i & 2 ? 5 : -5] }, [i & 1 ? 5 : -5, 1.2, i & 2 ? 5 : -5]);
		};
		effects.splice(installed);
		const whole = grid(await renderScene(kind, endless));
		useClusteredLighting({ compute: false });
		useLightCutoff();
		const cut = grid(await renderScene(kind, endless, undefined, { more: settle }));
		const bulb = uploaded[7]!;
		useLightCutoff(0);
		const steps = whole.map((f, k) => Math.max(...f.map((v, c) => Math.abs(v - cut[k]![c]!))));
		const cutoffDetail = { worst: Math.max(...steps), mean: +(steps.reduce((a, b) => a + b) / steps.length).toFixed(2), range: +bulb.toFixed(2) };
		check('cutoff: lights without a range get one, for nearly the same picture', cutoffDetail.worst <= 16 && cutoffDetail.mean <= 6 && bulb > 1 && bulb < 10, cutoffDetail);
		if (kind === 'webgpu') {
			// The compute pass's lists next to the CPU's, cell by cell, from the same lights and camera.
			useClusteredLighting({ compute: false });
			await renderScene(kind, lights(1000, 1.5), undefined, { more: settle });
			const cpu = uploaded;
			const device = (await (await navigator.gpu!.requestAdapter())!.requestDevice()) as GPUDevice;
			const n = 1007, at = Math.ceil((n * 4) / 1024);
			const start = at * 4096, head = cpu.slice(start, start + 24), cells = 16 * 9 * 24 + 1;
			const read = async (perCell: number): Promise<number[][]> => {
				const builder = await createClusterBuilder(device);
				const rows = builder.plan(at, n, cells, perCell, 1002);
				const tex = device.createTexture({ size: [1024, at + rows], format: 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC });
				device.queue.writeTexture({ texture: tex }, cpu.slice(0, start), { bytesPerRow: 16384 }, [1024, at]);
				builder.build(tex as never, head);
				const out = device.createBuffer({ size: rows * 16384, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
				const e = device.createCommandEncoder();
				e.copyTextureToBuffer({ texture: tex, origin: [0, at] }, { buffer: out, bytesPerRow: 16384 }, [1024, rows]);
				device.queue.submit([e.finish()]);
				await out.mapAsync(GPUMapMode.READ);
				return listsOf(new Float32Array(out.getMappedRange()));
			};
			const listsOf = (t: Float32Array): number[][] => Array.from({ length: cells }, (_, k) => [...t.subarray(t[24 + k * 2]!, t[24 + k * 2]! + t[25 + k * 2]!)]);
			const want = listsOf(cpu.subarray(start)), got = await read(130), tight = await read(1);
			const size = (l: number[][]): number => l.reduce((a, c) => a + c.length, 0);
			const missing = (l: number[][]): number => want.reduce((a, c, k) => a + c.filter((i) => !l[k]!.includes(i)).length, 0);
			const ascending = (l: number[][]): boolean => l.every((c) => c.every((v, j) => !j || v > c[j - 1]!));
			const full = tight.filter((c) => c.length === n).length;
			// A light that only grazes a cell's edge may round into it on one side and not on the other.
			check("the compute pass's lists are the CPU's", size(want) > cells * 2 && missing(got) <= size(want) * 0.001 && size(got) <= size(want) * 1.1 && ascending(got), { cpu: size(want), gpu: size(got), missing: missing(got) });
			check('out of room, a cell lists every light rather than losing one', full > 0 && full < cells && missing(tight) <= size(want) * 0.001 && ascending(tight), { fullCells: full, missing: missing(tight) });
			device.destroy();
		}
		// A frame's time with 1024 small lights, each way (reported, not checked: it depends on the GPU): in all, and
		// the page's share of it (JavaScript, uploads included).
		const time = async (): Promise<{ frameMs: number; pageMs: number }> => {
			let out = { frameMs: 0, pageMs: 0 };
			await renderScene(kind, lights(1024, 1.5), undefined, {
				more: async (frame, sync, backend) => {
					if (effects.length > installed && wantCompute) await settle!(frame, sync, backend);
					for (let k = 0; k < 10; k++) frame();
					await sync();
					const t0 = performance.now();
					for (let k = 0; k < 40; k++) frame();
					const t1 = performance.now();
					await sync();
					out = { frameMs: +((performance.now() - t0) / 40).toFixed(2), pageMs: +((t1 - t0) / 40).toFixed(2) };
				},
			});
			return out;
		};
		let wantCompute = false;
		effects.splice(installed);
		const fullLoop = await time();
		useClusteredLighting({ compute: false });
		const cpuLists = await time();
		const detail: Record<string, unknown> = { fullLoop, cpuLists };
		if (kind === 'webgpu') {
			useClusteredLighting({ compute: (wantCompute = true) });
			detail['computeLists'] = await time();
		}
		results['clustered lighting: frame time with 1024 point lights (reported)'] = { ok: true, detail };
	} finally {
		useClusteredLighting({ compute: true });
		effects.splice(installed);
	}
}

/** Deferred lighting draws the picture forward shading draws, with everything a frame can hold, and lights each pixel once. */
async function deferredChecks(kind: Backend): Promise<void> {
	const results = report.results[kind];
	const check = (name: string, ok: boolean, detail: unknown): void => {
		results[`deferred lighting: ${name}`] = { ok, detail };
		if (!ok) errors.push(`${kind}: deferred lighting: ${name} failed: ${JSON.stringify(detail)}`);
	};
	const noise = (seed: number, normal = false): TextureData => {
		const data = new Uint8Array(32 * 32 * 4);
		for (let i = 0; i < 1024; i++) {
			const v = (k: number) => 0.5 + 0.5 * Math.sin((i % 32) * 0.4 * k + seed) * Math.cos(Math.floor(i / 32) * 0.4 * k + seed * 2);
			data.set(normal ? [108 + v(1) * 40, 108 + v(2) * 40, 250, 255] : [80 + v(1) * 175, 80 + v(2) * 175, 80 + v(3) * 175, 255 * +(v(2) > 0.35)], i * 4);
		}
		return { width: 32, height: 32, format: normal ? 'rgba8unorm' : 'rgba8unorm-srgb', data, magFilter: 'linear', minFilter: 'linear', generateMipmaps: true };
	};
	const linear = (t: TextureData): TextureData => ({ ...t, format: 'rgba8unorm' });
	const mesh = (s: SceneGraph, name: string, geometry: Box, material: ResourceHandle<MaterialData>, position: Vec3, scale: Vec3, receiveShadow = true, turn = 0): void => {
		s.add(new SceneNode({ name, position, scale, quaternion: quatFromAxisAngle([0, 0, 0, 1], [0.48, 0.6, 0.64], turn), attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow } }));
	};
	const everything = (env: boolean) => (s: SceneGraph, add: AddFn, mat: MatFn, box: Box, upload: UploadFn, tex: TexFn, pmrem: PmremFn): void => {
		const ball = upload('Ball', createSphereGeometry(0.5, 32, 24));
		const maps = { baseColorTexture: tex('Base', noise(1)), normalTexture: tex('Normal', noise(2, true)), metallicRoughnessTexture: tex('MR', linear(noise(3))), occlusionTexture: tex('AO', linear(noise(4))), emissiveTexture: tex('Glow', noise(5)) };
		floor(s, mat, box, pbrMaterial({ baseColor: [0.7, 0.75, 0.8, 1], roughness: 0.55, metallic: 0 }));
		mesh(s, 'Mapped', ball, mat(pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 0.8, roughness: 0.9, emissiveFactor: [0.2, 0.1, 0.3], ...maps })), [-3.5, 1.5, 2.5], [4, 4, 4]);
		mesh(s, 'Metal', ball, mat(pbrMaterial({ baseColor: [1, 0.7, 0.3, 1], metallic: 1, roughness: 0.15 })), [2.5, 1.2, 3], [3, 3, 3]);
		mesh(s, 'Turned', box, mat(pbrMaterial({ baseColor: [0.02, 0.1, 0.03, 1], metallic: 0, roughness: 0.3 })), [0, 1, -1], [2, 2, 2], true, 0.7);
		mesh(s, 'Unshadowed', box, mat(pbrMaterial({ baseColor: [0.9, 0.2, 0.2, 1], roughness: 0.7, metallic: 0 })), [-2.6, 0.5, -3.2], [2, 1, 2], false);
		mesh(s, 'Mirrored', box, mat(pbrMaterial({ baseColor: [0.3, 0.3, 0.9, 1], roughness: 0.4, metallic: 0.2 })), [5.5, 1, 0], [-1.5, 2, 1.5], true, 0.4);
		mesh(s, 'Masked', box, mat(pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.8, metallic: 0, alphaMode: 'mask', doubleSided: true, baseColorTexture: tex('Holes', noise(6)) })), [3.5, 1.5, -4], [3, 0.1, 3], true, 0.3);
		mesh(s, 'Phong', ball, mat(phongMaterial({ baseColor: [0.2, 0.8, 0.8, 1], shininess: 60 })), [-6, 1, -1], [2, 2, 2]);
		mesh(s, 'PhongBehind', box, mat(phongMaterial({ baseColor: [0.9, 0.3, 0.6, 1], shininess: 20 })), [-6.4, 0.8, -2.6], [2, 1.6, 1]);
		mesh(s, 'Lambert', box, mat(lambertMaterial({ baseColor: [0.6, 0.9, 0.3, 1], normalTexture: tex('LN', noise(8, true)) })), [6.5, 0.7, 4], [1.6, 1.4, 1.6], true, 0.5);
		mesh(s, 'Toon', ball, mat(toonMaterial({ baseColor: [0.9, 0.7, 0.2, 1] })), [5, 0.8, 6], [1.6, 1.6, 1.6]);
		mesh(s, 'Physical', ball, mat(physicalMaterial({ baseColor: [0.6, 0.1, 0.1, 1], metallic: 0.1, roughness: 0.5, clearcoat: 1, clearcoatRoughness: 0.1, sheen: 0.5, normalTexture: tex('PN', noise(9, true)) })), [-0.5, 1.2, 5.5], [2.4, 2.4, 2.4]);
		const flat: MaterialData = { ...lambertMaterial({ baseColor: [0.2, 0.5, 1, 1] }) };
		mesh(s, 'LitLine', upload('Zig', lineGeometry([-2, 0, 0, -1, 1, 0, 0, 0, 0, 1, 1, 0, 2, 0, 0], 'strip')), mat({ ...lineMaterial({ lineWidth: 6 }), ...flat }), [-3, 1.2, 6.5], [1, 1, 1], false);
		mesh(s, 'LitPoints', upload('Dots', pointsGeometry([-1, 0, 0, 0, 0.4, 0, 1, 0, 0])), mat({ ...pointsMaterial({}), ...flat, pointSize: 0.5 }), [3, 0.8, 7], [1, 1, 1], false);
		mesh(s, 'LitSprite', upload('Card', spriteGeometry()), mat({ ...spriteMaterial({}), ...flat, alphaMode: 'opaque' }), [6.5, 2.5, -2], [1, 1, 1], false);
		mesh(s, 'Unlit', box, mat(unlitMaterial({ baseColor: [0.9, 0.5, 0.1, 1] })), [0.3, 0.6, -1.6], [1, 2.4, 1]);
		mesh(s, 'Glass', box, mat(pbrMaterial({ baseColor: [0.4, 0.6, 1, 0.4], roughness: 0.2, metallic: 0, alphaMode: 'blend' })), [1.5, 3, 1.5], [3, 0.2, 3]);
		mesh(s, 'NoFog', box, mat(pbrMaterial({ baseColor: [0.5, 0.9, 0.5, 1], roughness: 0.6, metallic: 0, fog: false, toneMapped: false })), [-6, 0.5, 5], [1.5, 1, 1.5]);
		add('Sun', { kind: 'directional-light', color: [1, 0.95, 0.9], intensity: 0.9, castShadow: true, target: [0, 0, 0], shadow: { extent: 12, far: 40 }, map: tex('Clouds', noise(3)), mapExtent: 5 }, [6, 14, 4]);
		add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 150, castShadow: true, angle: 0.5, penumbra: 0.3, range: 20, target: [-3, 0, 0], map: tex('Cookie', noise(7)) }, [-4, 9, 1]);
		add('Point', { kind: 'point-light', color: [0.3, 0.6, 1], intensity: 12, castShadow: true, range: 14 }, [3, 4, -1]);
		add('Rect', { kind: 'rect-area-light', color: [1, 0.5, 0.4], intensity: 4, width: 3, height: 1.5, castShadow: true, target: [0, 0, 3], range: 14 }, [0, 3.5, 7]);
		add('Rect2', { kind: 'rect-area-light', color: [0.4, 1, 0.5], intensity: 3, width: 1, height: 1, target: [-5, 0, 3], range: 4 }, [-5, 2.5, 3]);
		add('Sky', { kind: 'hemisphere-light', skyColor: [0.5, 0.6, 0.9], groundColor: [0.3, 0.2, 0.1], intensity: 0.25 });
		if (env) s.environment = pmrem('Env', { width: 8, height: 4, format: 'rgba16float', data: Float32Array.from({ length: 128 }, (_, i) => 0.3 + 0.9 * Math.abs(Math.sin(i))) }, { size: 64 });
		s.fog = { kind: 'linear', color: [0.6, 0.65, 0.7], near: 8, far: 40 };
		s.background = [0.1, 0.15, 0.3];
	};
	const view = (s: SceneGraph, ortho?: OrthographicView): SceneNode => {
		const cam = new SceneNode({ name: 'View', position: [0, 9, 12], quaternion: quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -0.66), attachment: { kind: 'camera', fovRad: 0.95, near: 0.1, far: 100, reverseZ: true, ...(ortho ? { ortho } : {}) } });
		s.add(cam);
		return cam;
	};
	const pixels = (p: Probe): Array<[number, number, number]> => Array.from({ length: 128 * 128 }, (_, k) => p.rgb(((k % 128) + 0.5) / 128, (Math.floor(k / 128) + 0.5) / 128));
	let labels: string[] = [];
	const draw = async (build: ReturnType<typeof everything>, on: boolean, o: SceneOptions & { shadow?: ShadowType; post?: boolean; view?: OrthographicView; stereo?: boolean } = {}): Promise<Array<[number, number, number]>> => {
		useDeferredLighting(on);
		return pixels(await renderScene(kind, build, o.shadow, {
			aliased: true,
			...o,
			customRender: (s, _cam, renderer) => {
				const begin = renderer.backend.beginPass.bind(renderer.backend);
				labels = [];
				renderer.backend.beginPass = (d) => (labels.push(d.label), begin(d));
				const cam = view(s, o.view);
				if (o.post) new PostProcessor(renderer, { width: SIZE, height: SIZE }).render(s, cam, 1);
				else if (o.stereo) {
					// Two views side by side in the canvas, as WebXR's.
					for (const x of [0, 1]) {
						renderer._target = { pass: { label: 'View', viewport: [(x * SIZE) / 2, 0, SIZE / 2, SIZE], clearDepth: !x }, flip: false, keepBg: true, again: !!x };
						renderer.render(s, cam, 0.5);
					}
					renderer._target = undefined;
				} else lastStats = renderer.render(s, cam, 1);
			},
		}));
	};
	const compare = async (name: string, build: ReturnType<typeof everything>, o: Parameters<typeof draw>[2] = {}): Promise<void> => {
		const forward = await draw(build, false, o);
		const fLabels = labels.includes('GBuffer');
		const deferred = await draw(build, true, o);
		const diff = forward.map((f, k) => Math.max(...f.map((v, c) => Math.abs(v - deferred[k]![c]!))));
		const over = (n: number) => diff.filter((d) => d > n).length;
		const off = diff.map((d, k) => ({ d, at: [k % 128, Math.floor(k / 128)], f: forward[k], g: deferred[k] })).filter((x) => x.d > 3).sort((a, b) => b.d - a.d).slice(0, 8);
		check(`${name}: the same picture as forward shading`, labels.includes('GBuffer') && !fLabels && over(3) <= 8 && over(1) < 500 && new Set(forward.map((c) => c.join())).size > 1000, { over1: over(1), over3: over(3), worst: Math.max(...diff), colors: new Set(forward.map((c) => c.join())).size, off });
	};
	// Fog under an orthographic camera is measured by depth: at 14 units up, a plate 4 units high is 10 away, the floor 14.
	useDeferredLighting(false);
	const foggy = await renderScene(kind, (s, _add, mat, box) => {
		s.add(new SceneNode({ name: 'Low', position: [-4, -0.1, 0], scale: [8, 0.2, 16], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [0, 0, 0, 1] })), castShadow: false, receiveShadow: false } }));
		s.add(new SceneNode({ name: 'High', position: [4, 3.9, 0], scale: [8, 0.2, 16], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [0, 0, 0, 1] })), castShadow: false, receiveShadow: false } }));
		s.fog = { kind: 'linear', color: [1, 1, 1], near: 10, far: 18 };
	}, undefined, { ortho: { left: -8, right: 8, top: 8, bottom: -8 }, rendererOpts: { toneMapping: 'none' } });
	const fogAt = [foggy(0.25, 0.5), foggy(0.05, 0.1), foggy(0.75, 0.5)];
	results['fog: by depth under an orthographic camera'] = { ok: Math.abs(fogAt[0]! - 188) <= 2 && Math.abs(fogAt[1]! - 188) <= 2 && fogAt[2]! <= 4, detail: { floor: fogAt[0], floorCorner: fogAt[1], high: fogAt[2] } };
	if (!results['fog: by depth under an orthographic camera']!.ok) errors.push(`${kind}: orthographic fog: ${fogAt}`);
	const installed = effects.length;
	try {
		await compare('every light, shadow, material and fog', everything(false));
		await compare('with an environment, AgX and a clipping plane', everything(true), { rendererOpts: { toneMapping: 'agx', toneMappingExposure: 1.2, clippingPlanes: [[0, -1, 0, 2.6]] } });
		await compare('VSM shadows', everything(false), { shadow: 'vsm' });
		await compare('orthographic', everything(false), { view: { left: -8, right: 8, top: 8, bottom: -8 } });
		await compare('through a PostProcessor (HDR target)', everything(true), { post: true });
		// WebGPU keeps the canvas from pass to pass only within a frame, which both views are drawn in.
		await compare('two views side by side, as WebXR draws them', everything(false), { stereo: true });
		if (kind === 'webgl2') {
			await compare("the canvas's antialiasing", everything(false), { aliased: false });
			// Strips lying flush, turned so that their seams cross pixels, of one color: only their materials tell them apart.
			const strips = (materials: MaterialData[]) => (s: SceneGraph, add: AddFn, mat: MatFn, box: Box): void => {
				const m = materials.map((x) => mat(x));
				const at = (k: number): Vec3 => [k * 0.6 * Math.cos(0.3), 0, -k * 0.6 * Math.sin(0.3)];
				for (let k = -12; k <= 12; k++) s.add(new SceneNode({ name: `S${k}`, position: at(k), scale: [0.6, 0.2, 30], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], 0.3), attachment: { kind: 'mesh', geometry: box, material: m[(k + 12) % m.length]!, castShadow: false, receiveShadow: false } }));
				add('Sun', { kind: 'directional-light', color: [1, 0.95, 0.9], intensity: 0.6, castShadow: false, target: [0, 0, 0] }, [1, 9, -10]);
				for (let i = 0; i < 6; i++) add(`P${i}`, { kind: 'point-light', color: [1, 0.6, 0.4 + i * 0.1], intensity: 5, range: 9 }, [i * 2.4 - 6, 2, (i % 3) * 3 - 3]);
			};
			const c: MaterialData['baseColor'] = [0.5, 0.5, 0.5, 1];
			await compare('antialiased seams of flush materials of other models', strips([phongMaterial({ baseColor: c, shininess: 4 }), phongMaterial({ baseColor: c, shininess: 200 }), lambertMaterial({ baseColor: c }), pbrMaterial({ baseColor: c, metallic: 0, roughness: 0.3 }), toonMaterial({ baseColor: c })]), { aliased: false });
			await compare('antialiased seams of flush PBR materials', strips([pbrMaterial({ baseColor: c, metallic: 0, roughness: 0.2 }), pbrMaterial({ baseColor: c, metallic: 0, roughness: 0.9 }), pbrMaterial({ baseColor: c, metallic: 1, roughness: 0.9 }), pbrMaterial({ baseColor: c, metallic: 1, roughness: 0.9, emissiveFactor: [0.3, 0.1, 0] })]), { aliased: false });
			// 15 maps and the light table: every unit WebGL 2 promises. No two maps share a UV transform, so none can be merged.
			const full = (s: SceneGraph, add: AddFn, mat: MatFn, box: Box, upload: UploadFn, tex: TexFn): void => {
				const keys = ['baseColor', 'normal', 'occlusion', 'emissive', 'roughness', 'metalness', 'clearcoat', 'clearcoatRoughness', 'clearcoatNormal', 'sheenColor', 'sheenRoughness', 'iridescence', 'iridescenceThickness', 'specularIntensity', 'specularColor'];
				const maps = Object.fromEntries(keys.map((k, i) => [`${k}Texture`, tex(k, k.endsWith('ormal') ? noise(i, true) : linear(noise(i)))]));
				const m = mat(physicalMaterial({ baseColor: [1, 1, 1, 1], metallic: 0.5, roughness: 0.8, clearcoat: 0.6, sheen: 0.4, iridescence: 0.4, emissiveFactor: [0.1, 0.1, 0.1], ...maps, textureTransforms: Object.fromEntries(keys.map((k, i) => [k, { offset: [i * 0.03, 0] }])) }));
				const ball = upload('Ball', createSphereGeometry(0.5, 32, 24));
				floor(s, mat, box, pbrMaterial({ baseColor: [0.7, 0.75, 0.8, 1], roughness: 0.55, metallic: 0 }));
				for (let i = 0; i < 5; i++) mesh(s, `F${i}`, i % 2 ? ball : box, m, [i * 2.4 - 4.8, 1, (i % 2) * 2], [3, 2, 3], false, i * 0.4);
				add('Point', { kind: 'point-light', color: [1, 0.9, 0.8], intensity: 40, range: 20 }, [2, 6, 4]);
			};
			await compare('a material that fills every texture unit', full);
			await compare('a material that fills every texture unit, antialiased', full, { aliased: false });
		}
		useClusteredLighting({ minLights: 1 });
		await compare('with clustered lighting', everything(false));
		effects.splice(installed);
		if (!timings) return;
		// 256 lights over 12 layers, drawn back to front (the worst order), each way: reported, as it depends on the GPU.
		// Alpha-tested ones too: GPUs that skip hidden opaque surfaces by themselves (Apple's) can't skip those.
		const layers = (alphaMode: 'opaque' | 'mask', make: typeof pbrMaterial) => (s: SceneGraph, add: AddFn, mat: MatFn, box: Box): void => {
			const m = mat(make({ baseColor: [0.8, 0.8, 0.8, 1], roughness: 0.6, metallic: 0, alphaMode }));
			for (let i = 0; i < 12; i++) mesh(s, `L${i}`, box, m, [0, i * 0.4, 0], [30, 0.1, 30], false);
			for (let i = 0; i < 256; i++) add(`P${i}`, { kind: 'point-light', color: [1, 1, 1], intensity: 1, range: 4 }, [(i % 16) - 7.5, 5.5, Math.floor(i / 16) - 7.5]);
		};
		const time = async (on: boolean, mode: 'opaque' | 'mask' = 'opaque', make: typeof pbrMaterial = pbrMaterial, aliased = true): Promise<number> => {
			let ms = 0;
			useDeferredLighting(on);
			await renderScene(kind, layers(mode, make), undefined, { aliased, more: async (frame, sync) => {
				for (let k = 0; k < 5; k++) frame();
				await sync();
				const t0 = performance.now();
				for (let k = 0; k < 20; k++) frame();
				await sync();
				ms = +((performance.now() - t0) / 20).toFixed(2);
			} });
			return ms;
		};
		const detail: Record<string, unknown> = { forwardMs: await time(false), deferredMs: await time(true), maskedForwardMs: await time(false, 'mask'), maskedDeferredMs: await time(true, 'mask') };
		detail['physicalMaskedForwardMs'] = await time(false, 'mask', physicalMaterial as typeof pbrMaterial);
		detail['physicalMaskedDeferredMs'] = await time(true, 'mask', physicalMaterial as typeof pbrMaterial);
		if (kind === 'webgl2') (detail['antialiasedForwardMs'] = await time(false, 'opaque', pbrMaterial, false)), (detail['antialiasedDeferredMs'] = await time(true, 'opaque', pbrMaterial, false));
		if (kind === 'webgl2') detail['antialiasedMaskedForwardMs'] = await time(false, 'mask', pbrMaterial, false), detail['antialiasedMaskedDeferredMs'] = await time(true, 'mask', pbrMaterial, false), detail['antialiasedPhysicalMaskedDeferredMs'] = await time(true, 'mask', physicalMaterial as typeof pbrMaterial, false);
		useClusteredLighting({ minLights: 8 });
		detail['clusteredMs'] = await time(false);
		detail['clusteredDeferredMs'] = await time(true);
		detail['clusteredMaskedForwardMs'] = await time(false, 'mask');
		detail['clusteredMaskedDeferredMs'] = await time(true, 'mask');
		results['deferred lighting: frame time, 256 lights over 12 layers (reported)'] = { ok: true, detail };
	} finally {
		useDeferredLighting(false);
		effects.splice(installed);
	}
}

// Cascaded shadow maps over a 400-unit ground seen from eye height, against one big map of the same scene.
async function cascadeChecks(kind: Backend): Promise<void> {
	const results = report.results[kind];
	const check = (name: string, ok: boolean, detail: unknown): void => {
		results[`cascaded shadows: ${name}`] = { ok, detail };
		if (!ok) errors.push(`${kind}: cascaded shadows: ${name} failed: ${JSON.stringify(detail)}`);
	};
	type Shadow = LightShadowOptions;
	const N = 128;
	/** Columns of blockers from 3 to 80 units away; `roof`: one over everything instead; neither: bare ground. */
	const world = (what: 'posts' | 'roof' | 'bare', shadow: Shadow | null, casting = false) => (s: SceneGraph, add: AddFn, mat: MatFn, box: Box): void => {
		const grey = mat(lambertMaterial({ baseColor: [0.8, 0.8, 0.8, 1] }));
		const put = (name: string, position: Vec3, scale: Vec3, castShadow = true): void => void s.add(new SceneNode({ name, position, scale, attachment: { kind: 'mesh', geometry: box, material: grey, castShadow, receiveShadow: true } }));
		put('Ground', [0, -0.5, 0], [400, 1, 400], casting);
		if (what === 'posts') [3, 6, 11, 18, 30, 50, 80].forEach((d, i) => put(`Post${i}`, [(i % 2 ? 0.28 : -0.28) * d, d * 0.12, -d], [d * 0.12, d * 0.24, d * 0.12]));
		if (what === 'roof') put('Roof', [0, 40, 0], [900, 1, 900]);
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 2.5, castShadow: !!shadow, target: [0, 0, 0], shadow: { intensity: 1, ...shadow } }, [6, 9, 4]);
	};
	const draw = async (build: ReturnType<typeof world>, o: { type?: ShadowType; ortho?: OrthographicView; stereo?: boolean; lights?: number } = {}): Promise<{ px: number[]; labels: string[]; draws: number }> => {
		const labels: string[] = [];
		const p = await renderScene(kind, (s, add, mat, box) => {
			build(s, add, mat, box);
			for (let i = 0; i < (o.lights ?? 0); i++) add(`P${i}`, { kind: 'point-light', color: [1, 1, 1], intensity: 2, range: 5 }, [i - 5, 1, -6]);
		}, o.type ?? 'pcf', {
			aliased: true,
			customRender: (s, _cam, renderer) => {
				const begin = renderer.backend.beginPass.bind(renderer.backend);
				renderer.backend.beginPass = (d) => (labels.push(d.label), begin(d));
				const cam = new SceneNode({ name: 'Eye', position: [0, 3, 0], quaternion: quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -0.3), attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 500, reverseZ: true, ...(o.ortho ? { ortho: o.ortho } : {}) } });
				s.add(cam);
				if (!o.stereo) return void (lastStats = renderer.render(s, cam, 1));
				for (const x of [0, 1]) {
					cam.setPosition(x * 0.064, 3, 0);
					renderer._target = { pass: { label: 'View', viewport: [(x * SIZE) / 2, 0, SIZE / 2, SIZE], clearDepth: !x }, flip: false, keepBg: true, again: !!x };
					renderer.render(s, cam, 0.5);
				}
				renderer._target = undefined;
			},
		});
		return { px: Array.from({ length: N * N }, (_, k) => p(((k % N) + 0.5) / N, (Math.floor(k / N) + 0.5) / N)), labels, draws: lastStats?.shadowDrawCalls ?? -1 };
	};
	const off = (a: number[], b: number[], by = 12): number => a.filter((v, i) => Math.abs(v - b[i]!) > by).length;
	const installed = effects.length;
	const four: Shadow = { cascades: 4 };
	try {
		const truth = await draw(world('posts', { extent: 100, mapSize: 8192, far: 300, bias: 0.0003 }));
		const bare = await draw(world('posts', null));
		const single = await draw(world('posts', { extent: 100, mapSize: 1024, far: 300, bias: 0.0003 }));
		await useCascadedShadows();
		const csm = await draw(world('posts', four));
		const shade = off(truth.px, bare.px);
		check('near and far shadows as one 64 times bigger map draws them', shade > 150 && off(csm.px, truth.px, 40) < shade * 0.2 && off(csm.px, truth.px, 40) < off(single.px, truth.px, 40), { shadowPixels: shade, off: off(csm.px, truth.px, 40), oneMapOfTheSameTexels: off(single.px, truth.px, 40) });
		check('one pass each, and only casters in reach drawn', csm.labels.filter((l) => l.startsWith('CascadeShadowPass')).join() === '0,1,2,3'.split(',').map((k) => `CascadeShadowPass:${k}`).join() && csm.draws < 28 && csm.draws >= 7, { labels: csm.labels, draws: csm.draws });
		for (const type of ['basic', 'pcf-soft', 'vsm'] as const) {
			const flat = await draw(world('bare', null)), lit = await draw(world('bare', four, true), { type });
			check(`bare ground stays lit (${type})`, off(lit.px, flat.px, 3) === 0, { off: off(lit.px, flat.px, 3) });
			const dark = await draw(world('roof', { cascades: 4, distance: 450 }, true), { type });
			// Everything under the roof, below the horizon, is dark: no cascade ends in a line of light.
			const under = dark.px.slice(N * 40);
			check(`no gaps between the maps (${type})`, Math.max(...under) <= 6, { brightest: Math.max(...under), at: under.indexOf(Math.max(...under)) });
		}
		const soft = await draw(world('posts', four, true), { type: 'vsm' });
		check('VSM', off(soft.px, bare.px) > shade * 0.5, { shadowPixels: off(soft.px, bare.px), pcf: shade });
		// One map as deep as a big scene needs, against a shallow one: no speckles, and no shadow lost near its caster.
		const [shallow, deep] = [await draw(world('posts', { extent: 30, mapSize: 2048, far: 90 }, true), { type: 'vsm' }), await draw(world('posts', { extent: 30, mapSize: 2048, far: 2000 }, true), { type: 'vsm' })];
		check('VSM in one deep map, the same picture as in a shallow one', off(shallow.px, bare.px) > 100 && off(deep.px, shallow.px, 30) < off(shallow.px, bare.px) * 0.1, { shadowPixels: off(shallow.px, bare.px), off: off(deep.px, shallow.px, 30) });
		// Casters counted from far toward the light: deep maps, but the same shadows.
		for (const type of ['pcf', 'vsm'] as const) {
			const near = await draw(world('posts', four, true), { type }), far = await draw(world('posts', { cascades: 4, far: 2000 }, true), { type });
			check(`the same shadows however deep the maps (${type})`, off(near.px, bare.px) > 100 && off(far.px, near.px, 12) <= 4, { shadowPixels: off(near.px, bare.px), off: off(far.px, near.px, 12) });
		}
		if (kind === 'webgl2') {
			// A device that can render to no float textures.
			const get = WebGL2RenderingContext.prototype.getExtension;
			WebGL2RenderingContext.prototype.getExtension = function (this: WebGL2RenderingContext, name: string) {
				return name.startsWith('EXT_color_buffer') || name.endsWith('float_linear') ? null : (get as (name: string) => unknown).call(this, name);
			} as typeof get;
			try {
				const bits = await draw(world('posts', { extent: 30, mapSize: 2048, far: 90 }, true), { type: 'vsm' });
				check('VSM without float render targets, the same picture', off(bits.px, shallow.px, 0) === 0 && bits.labels.includes('VSMBlurV'), { off: off(bits.px, shallow.px, 0), labels: bits.labels });
			} finally {
				WebGL2RenderingContext.prototype.getExtension = get;
			}
		}
		const o: OrthographicView = { left: -20, right: 20, top: 20, bottom: -20 };
		const orthoTruth = await draw(world('posts', { extent: 100, mapSize: 8192, far: 300, bias: 0.0003 }), { ortho: o }), ortho = await draw(world('posts', { cascades: 2, distance: 120 }), { ortho: o }), orthoBare = await draw(world('posts', null), { ortho: o });
		check('orthographic camera', off(orthoTruth.px, orthoBare.px) > 50 && off(ortho.px, orthoTruth.px, 40) < off(orthoTruth.px, orthoBare.px) * 0.5, { shadowPixels: off(orthoTruth.px, orthoBare.px), off: off(ortho.px, orthoTruth.px, 40) });
		const eyesTruth = await draw(world('posts', { extent: 100, mapSize: 8192, far: 300, bias: 0.0003 }), { stereo: true }), eyes = await draw(world('posts', four), { stereo: true }), eyesBare = await draw(world('posts', null), { stereo: true });
		check('two views from one set of maps, as WebXR draws them', eyes.labels.filter((l) => l.startsWith('Cascade')).length === 4 && off(eyes.px, eyesTruth.px, 40) < off(eyesTruth.px, eyesBare.px) * 0.25, { shadowPixels: off(eyesTruth.px, eyesBare.px), off: off(eyes.px, eyesTruth.px, 40), labels: eyes.labels });
		for (const type of ['pcf', 'vsm'] as const) {
			const forward = await draw(world('posts', four, type === 'vsm'), { type, lights: 10 });
			useDeferredLighting(true);
			const deferred = await draw(world('posts', four, type === 'vsm'), { type, lights: 10 });
			useClusteredLighting({ minLights: 1 });
			const both = await draw(world('posts', four, type === 'vsm'), { type, lights: 10 });
			useDeferredLighting(false);
			const clustered = await draw(world('posts', four, type === 'vsm'), { type, lights: 10 });
			effects.splice(effects.length - 1);
			const d = [deferred, both, clustered].map((x) => off(x.px, forward.px, 3));
			const same = d.every((n) => n <= 8);
			// Where it fails: a few places as each draws them (sky, far, middle and near ground), and what it takes to fail.
			const why: Record<string, unknown> = {};
			if (!same || (globalThis as { lab?: boolean }).lab) {
				const at = (x: { px: number[] }): number[] => [10, 40, 70, 120].map((y) => x.px[y * N + 20]!);
				Object.assign(why, { forward: at(forward), drawn: at(deferred), bare: at(bare) });
				for (const [name, shadow, casting, lights] of [['no point lights', four, true, 0], ['one cascade', { cascades: 1 }, true, 10], ['two cascades', { cascades: 2 }, true, 10], ['one map', { extent: 30, far: 90 }, true, 10], ['ground casts none', four, false, 10]] as const) {
					const f = await draw(world('posts', shadow, casting), { type, lights });
					useDeferredLighting(true);
					const g = await draw(world('posts', shadow, casting), { type, lights });
					useDeferredLighting(false);
					why[name] = off(g.px, f.px, 3);
				}
				if (kind === 'webgpu') {
					// What the lighting draw reads of a surface that lights itself, as shades (all white: yes), and other ways to tell.
					const make = GPUDevice.prototype.createShaderModule, end = /let own = g\.w < 0x100000u;[^]*?own\)\);/;
					const show = (v: string): string => `return GOut(vec4f(vec3f(${v}), 1.0), gD);`;
					for (const [name, to] of [
						['x is the mark', show('f32(g.x == 0xFFFFFFFFu)')], ['x, top bits', show('f32(g.x >> 24u) / 255.0')], ['x, low bits', show('f32(g.x & 255u) / 255.0')],
						['w has no roughness', show('f32(g.w < 0x100000u)')], ['w, top bits', show('f32(g.w >> 20u) / 4095.0')], ['depth', show('gD * 10.0')],
						['by x, before', 'let own = g.x == 0xFFFFFFFFu; return GOut(select(c, vec4f(0.0), own), select(gD, gBack(gD), own));'],
						['by branch', 'if (g.w < 0x100000u) { return GOut(vec4f(0.0), gBack(gD)); } return GOut(c, gD);'],
						['read again', 'let own = textureLoad(gT, at, 0).w < 0x100000u; return GOut(select(c, vec4f(0.0), own), select(gD, gBack(gD), own));'],
						['depth further back', 'let own = g.w < 0x100000u; return GOut(select(c, vec4f(0.0), own), select(gD, gD * 0.99, own));'],
					] as const) {
						let hit = 0;
						GPUDevice.prototype.createShaderModule = function (d) {
							const code = d.code.replace(end, () => (hit++, to));
							return make.call(this, { ...d, code });
						};
						useDeferredLighting(true);
						const g = await draw(world('posts', four, true), { type, lights: 10 });
						useDeferredLighting(false);
						GPUDevice.prototype.createShaderModule = make;
						why[name] = hit ? [off(g.px, forward.px, 3), ...at(g)] : 'not applied';
					}
				}
			}
			check(`deferred and clustered lighting, the same picture (${type})`, same && deferred.labels.includes('GBuffer'), { deferred: d[0], both: d[1], clustered: d[2], ...why });
		}
	} finally {
		useDeferredLighting(false);
		effects.splice(installed);
	}
}

export interface CheckOptions {
	readonly backends: readonly Backend[];
	/** Also the glTF decoder helpers, which need the stand-in decoder files scripts/check-gpu.mjs serves. */
	readonly decoders?: boolean;
	/** Also the frame times that are reported, not checked. */
	readonly timings?: boolean;
	/** Called as each group of checks starts, and as each check finishes. */
	readonly onStage?: (backend: Backend, stage: string) => void;
	readonly onResult?: (backend: Backend, name: string, result: CheckResult) => void;
	/** Run only the parts whose names contain this. */
	readonly stage?: string | undefined;
}

/** Runs every check on each backend. A group that throws fails, and the next one still runs. Once a page: features stay installed. */
export async function runChecks(options: CheckOptions): Promise<Report> {
	timings = !!options.timings;
	useVSMShadows();
	useShadowMapSizes();
	useFog();
	useClippingPlanes();
	useToneMapping();
	await Promise.all([useRectAreaLights(), useRectAreaLightShadows()]);
	useLightCookies();
	await useExtraMaps();
	for (const kind of options.backends) {
		report.results[kind] = new Proxy(report.results[kind], {
			set(target, name, result: CheckResult) {
				target[name as string] = result;
				options.onResult?.(kind, name as string, result);
				return true;
			},
		});
	}
	const stage = async (kind: Backend, name: string, run: () => Promise<void>): Promise<void> => {
		if (options.stage && !name.includes(options.stage)) return;
		options.onStage?.(kind, name);
		try {
			await run();
		} catch (e) {
			const message = e instanceof Error ? (e.stack ?? e.message) : String(e);
			errors.push(`fatal: ${kind}, ${name}: ${message}`);
			report.results[kind][`${name}: ran to the end`] = { ok: false, detail: e instanceof Error ? e.message : message };
		}
	};
	for (const kind of options.backends) {
		await stage(kind, 'shaders', async () => {
			let device: GPUDevice | undefined;
			if (kind === 'webgpu') {
				const adapter = await navigator.gpu?.requestAdapter();
				if (!adapter) throw new Error('no WebGPU adapter (is WebGPU enabled in this browser?)');
				const info = (adapter as unknown as { info?: Record<string, string> }).info;
				// GPUAdapterInfo fields are getters, which JSON.stringify skips; copy them.
				report.adapter = info ? { vendor: info['vendor'], architecture: info['architecture'], description: info['description'] } : null;
				device = await adapter.requestDevice();
			}
			const before = errors.length;
			await compileCheck(device);
			device?.destroy();
			report.results[kind]['every shader variant compiles'] = { ok: errors.length === before, detail: { variants: report.compiledVariants, errors: errors.length - before } };
		});
		// Desktop GPUs give every number full precision; phones only where a shader asks for it.
		const low = new Set<string>(), source = WebGL2RenderingContext.prototype.shaderSource;
		if (kind === 'webgl2') WebGL2RenderingContext.prototype.shaderSource = function (shader, src) {
			if (['int', 'sampler2D', 'samplerCube'].some((t) => new RegExp(`\\bu?${t}\\b`).test(src) && !src.includes(`precision highp ${t};`)) || /(lowp|mediump) \w*sampler/.test(src)) low.add(src.slice(0, 300));
			source.call(this, shader, src);
		};
		await stage(kind, 'lights and materials', () => lightChecks(kind));
		await stage(kind, 'post-processing', () => postChecks(kind));
		await stage(kind, 'many lights', () => limitChecks(kind));
		await stage(kind, 'refraction, live and cube textures, UV sets, joints', () => materialInputChecks(kind));
		await stage(kind, 'clustered lighting', () => clusterChecks(kind));
		await stage(kind, 'deferred lighting', () => deferredChecks(kind));
		await stage(kind, 'cascaded shadows', () => cascadeChecks(kind));
		if (kind === 'webgl2') await stage(kind, 'shader precision', async () => {
			WebGL2RenderingContext.prototype.shaderSource = source;
			const name = 'no shader leaves integers or textures at low precision', detail = { low: [...low] };
			report.results[kind][name] = { ok: !low.size, detail };
			if (low.size) errors.push(`${kind}: ${name} failed: ${JSON.stringify(detail)}`);
		});
	}
	if (options.decoders) await stage('webgpu', 'glTF decoder helpers', decoderChecks);
	return report;
}
