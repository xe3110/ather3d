// Real-GPU check, run by `npm run check:gpu` (scripts/check-gpu.mjs) in headless Chrome.
// Compiles every shader variant on WebGPU and WebGL 2, then renders light and shadow scenes on
// both backends and checks pixel brightness. The unit tests use a mock backend that never
// compiles shaders, so this is the only check that catches WGSL/GLSL errors and wrong pixels.
import { SceneGraph, SceneNode, customMaterial, type ClipPlane, type GeometryData, lambertMaterial, matcapMaterial, pbrMaterial, phongMaterial, physicalMaterial, toonMaterial, unlitMaterial, type MaterialData, type MeshAttachment, type NodeAttachment, type OrthographicView, type ResourceHandle, type TextureData, type ToneMapping } from '../../src/core/index.ts';
import { WebXRManager } from '../../src/xr/index.ts';
import { WebGL2Backend, WebGPUBackend, type CompressedTextureFormat, type GraphicsBackend } from '../../src/hal/index.ts';
import { createSkeletonHelper, useMeshDeformation } from '../../src/animation/index.ts';
import { lineGeometry, lineMaterial, pointsGeometry, pointsMaterial, spriteGeometry, spriteMaterial } from '../../src/primitives/index.ts';
import { composeTRS, createMat4, quatFromAxisAngle } from '../../src/math/index.ts';
import { importThreeMaterial, importThreeScene, importThreeTexture, whenThreeImagesReady, type ThreeObject3DLike, type ThreeTextureLike } from '../../src/interop-three/index.ts';
import { Renderer, bakeReflectionProbes, createRenderTarget, renderToTarget, updateReflectionProbes, createBoxGeometry, createSphereGeometry, lightProbeFromEnvironment, prefilterEnvironment, registerMaterial, uploadGeometry, uploadTexture, useBackgroundTextures, useVSMShadows, type FrameStats, type ShadowType } from '../../src/renderer/index.ts';
import { PostProcessor, bloomPass, colorGradePass, fxaaPass, toneMapPass, vignettePass } from '../../src/postprocessing/index.ts';
import {
	compileShadowToGLSL300, compileShadowToWGSL, compileToGLSL300, compileToWGSL, createBackgroundShaders, createVSMShaders, useClippingPlanes, useExtraMaps, useFog, useToneMapping,
	createCustomMaterial, createLambertMaterial, createMatcapMaterial, createPhongMaterial, createPhysicalMaterial, createStandardPBRMaterial, createToonMaterial, createUnlitMaterial,
	dot, f32, lightDir, swizzle1, uv, vec3FromScalars, vec4FromVec3, worldNormal, type MaterialGraph, type ShaderSources,
} from '../../src/shading/index.ts';

type Backend = 'webgpu' | 'webgl2';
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

interface Report {
	adapter: unknown;
	compiledVariants: number;
	results: Record<Backend, Record<string, { ok: boolean; detail: unknown }>>;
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
const SIZE = 512;
/** The test camera sits at y = 14 looking straight down with a 60° FOV, so the view spans ±8.08 world units. */
const VIEW = 16.16;

async function compileCheck(device: GPUDevice): Promise<void> {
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

	const gl = document.createElement('canvas').getContext('webgl2');
	if (!gl) throw new Error('no WebGL 2 context');
	const glCompile = (vs: string, fs: string, label: string): void => {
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
	readonly customRender?: (scene: SceneGraph, cam: SceneNode, renderer: Renderer) => void;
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
		opts.customRender(scene, cam, renderer);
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
	expect('softer filters widen the shadow edge', e[`${kind}/basic`]! < e[`${kind}/pcf`]! && e[`${kind}/pcf`]! < e[`${kind}/pcf-soft`]! && e[`${kind}/pcf-soft`]! < e[`${kind}/vsm`]!, { basic: e[`${kind}/basic`], pcf: e[`${kind}/pcf`], pcfSoft: e[`${kind}/pcf-soft`], vsm: e[`${kind}/vsm`] });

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
	const { mirror, rough, sky: open, mirror8 } = reflection as Record<string, Record<string, [number, number, number]>>;
	expect(
		'reflection probe: 8-bit captures (without float render targets) reflect as the float ones do',
		(['left', 'right', 'back', 'gap', 'edge'] as const).every((k) => mirror8![k]!.every((c, i) => Math.abs(c - mirror![k]![i]!) < 16)),
		{ mirror8, mirror },
	);
	expect(
		'reflection probe: a mirror floor reflects the captured ceiling, the right way round on both axes',
		mirror!.left![0] > 150 && mirror!.left![2] < 20 && mirror!.right![2] > 150 && mirror!.right![0] < 20 && mirror!.back![1] > 150 && mirror!.back![0] < 40 && mirror!.gap!.every((c) => c < 40),
		mirror,
	);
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
		s.add(new SceneNode({ name: 'EmissiveQuad', position: [0, 0, 0], scale: [8, 0.2, 8], attachment: { kind: 'mesh', geometry: box, material: mat(pbrMaterial({ baseColor: [0, 0, 0, 1], emissiveFactor: [1, 1, 1], emissiveTexture: emTex })), castShadow: false, receiveShadow: false } }));
	});
	expect('emissive map glows with zero lights', at(-2, 0) > 150 && at(2, 0) < 5, { glowingHalf: at(-2, 0), darkHalf: at(2, 0) });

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
	// Both test browsers support anisotropy (WebGL 2 through EXT_texture_filter_anisotropic), so it must be reported.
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
	const aniso = { maxAnisotropy: maxAniso, aniso16: at(-4, 0.1), trilinear: at(4, 0.1) };
	expect('anisotropic filtering keeps a texture sharp at a glancing angle', maxAniso >= 2 && aniso.aniso16 > 150 && aniso.trilinear < 60, aniso);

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
			w.lit > 60 && w.beside > 0.95 * w.lit && w.pixelsShadow < 0.65 * w.lit && w.worldShadow < 0.65 * w.lit &&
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

async function main(): Promise<void> {
	useVSMShadows();
	useFog();
	useClippingPlanes();
	useToneMapping();
	await useExtraMaps();
	try {
		const adapter = await navigator.gpu?.requestAdapter();
		if (!adapter) throw new Error('no WebGPU adapter (is WebGPU enabled in this browser?)');
		const info = (adapter as unknown as { info?: Record<string, string> }).info;
		// GPUAdapterInfo fields are getters, which JSON.stringify skips; copy them.
		report.adapter = info ? { vendor: info['vendor'], architecture: info['architecture'], description: info['description'] } : null;
		await compileCheck(await adapter.requestDevice());
		await lightChecks('webgpu');
		await lightChecks('webgl2');
	} catch (e) {
		errors.push(`fatal: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
	}
	await fetch('/result', { method: 'POST', body: JSON.stringify(report) });
}

void main();
