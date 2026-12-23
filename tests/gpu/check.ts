// Real-GPU check, run by `npm run check:gpu` (scripts/check-gpu.mjs) in headless Chrome.
// Compiles every shader variant on WebGPU and WebGL 2, then renders light and shadow scenes on
// both backends and checks pixel brightness. The unit tests use a mock backend that never
// compiles shaders, so this is the only check that catches WGSL/GLSL errors and wrong pixels.
import { SceneGraph, SceneNode, customMaterial, type GeometryData, lambertMaterial, pbrMaterial, phongMaterial, physicalMaterial, toonMaterial, unlitMaterial, type MaterialData, type NodeAttachment, type ResourceHandle } from '../../src/core/index.ts';
import { WebGL2Backend, WebGPUBackend, type GraphicsBackend } from '../../src/hal/index.ts';
import { useMeshDeformation } from '../../src/animation/index.ts';
import { quatFromAxisAngle } from '../../src/math/index.ts';
import { Renderer, createBoxGeometry, registerMaterial, uploadGeometry, type ShadowType } from '../../src/renderer/index.ts';
import {
	compileShadowToGLSL300, compileShadowToWGSL, compileToGLSL300, compileToWGSL,
	createCustomMaterial, createLambertMaterial, createPhongMaterial, createPhysicalMaterial, createStandardPBRMaterial, createToonMaterial, createUnlitMaterial,
	dot, f32, lightDir, swizzle1, uv, vec3FromScalars, vec4FromVec3, worldNormal, type MaterialGraph,
} from '../../src/shading/index.ts';

type Backend = 'webgpu' | 'webgl2';
type Vec3 = [number, number, number];
type Box = ReturnType<typeof uploadGeometry>;
type MatFn = (m: MaterialData) => ResourceHandle<MaterialData>;
type UploadFn = (name: string, geometry: GeometryData) => Box;
type AddFn = (name: string, attachment: NodeAttachment, position?: Vec3) => void;
/** Luminance (0–255) at normalized screen coordinates. */
type Probe = (x: number, y: number) => number;

interface Report {
	adapter: unknown;
	compiledVariants: number;
	results: Record<Backend, Record<string, { ok: boolean; detail: unknown }>>;
	/** Partly-shadowed pixels across one shadow edge, per filter: wider means softer. */
	edges: Record<string, number>;
	/** ASCII brightness maps of scenes with a failed check (`#` dark … `.` bright). */
	maps: Record<string, string[]>;
	errors: string[];
}

const report: Report = { adapter: null, compiledVariants: 0, results: { webgpu: {}, webgl2: {} }, edges: {}, maps: {}, errors: [] };
const errors = report.errors;
const SIZE = 512;
/** The test camera sits at y = 14 looking straight down with a 60° FOV, so the view spans ±8.08 world units. */
const VIEW = 16.16;

async function compileCheck(device: GPUDevice): Promise<void> {
	const graphs: Array<[string, MaterialGraph]> = [];
	const makers = [['pbr', createStandardPBRMaterial], ['lambert', createLambertMaterial], ['phong', createPhongMaterial], ['toon', createToonMaterial], ['physical', createPhysicalMaterial], ['unlit', createUnlitMaterial]] as const;
	for (const [name, make] of makers) {
		for (const receiveShadows of [true, false]) {
			for (const tex of [false, true]) {
				const opts = { receiveShadows, hasBaseColorTexture: tex, hasMetallicRoughnessTexture: tex, alphaMode: tex ? 'mask' : 'opaque' };
				graphs.push([`${name}/shadows=${receiveShadows}/textures=${tex}`, (make as (o: object) => MaterialGraph)(opts)]);
			}
		}
	}
	graphs.push(['custom', createCustomMaterial(vec4FromVec3(vec3FromScalars(swizzle1(uv(), 'x'), dot(worldNormal(), lightDir()), f32(0.5)), f32(1)))]);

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

	for (const [label, g] of graphs) {
		await wgslCompile(compileToWGSL(g), label);
		const glsl = compileToGLSL300(g);
		glCompile(glsl.vertex, glsl.fragment, label);
	}
	await wgslCompile(compileShadowToWGSL(), 'shadow');
	const sg = compileShadowToGLSL300();
	glCompile(sg.vertex, sg.fragment, 'shadow');
	report.compiledVariants = graphs.length + 1;
}

async function renderScene(kind: Backend, build: (scene: SceneGraph, add: AddFn, mat: MatFn, box: Box, upload: UploadFn) => void, shadowType?: ShadowType): Promise<Probe> {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = SIZE;
	document.body.appendChild(canvas);
	let backend: GraphicsBackend;
	let device: GPUDevice | null = null;
	if (kind === 'webgpu') {
		const adapter = await navigator.gpu.requestAdapter();
		device = await adapter!.requestDevice();
		device.addEventListener('uncapturederror', (e) => errors.push(`WebGPU: ${(e as GPUUncapturedErrorEvent).error.message}`));
		const context = canvas.getContext('webgpu')!;
		const format = navigator.gpu.getPreferredCanvasFormat();
		context.configure({ device, format, alphaMode: 'opaque' });
		backend = new WebGPUBackend(canvas, { device: device as never, context: context as never, format });
	} else {
		backend = new WebGL2Backend(canvas);
	}
	const renderer = new Renderer({ backend, shadowMapSize: 1024, ambientIntensity: 0, ...(shadowType ? { shadowType } : {}) });
	await renderer.init();
	const scene = new SceneGraph();
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mat: MatFn = (m) => registerMaterial(scene, 'M', m);
	build(scene, (name, attachment, position) => scene.add(new SceneNode({ name, attachment, ...(position ? { position } : {}) })), mat, box, (name, g) => uploadGeometry(scene, renderer, name, g));
	const cam = new SceneNode({
		name: 'Camera',
		position: [0, 14, 0],
		quaternion: quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -Math.PI / 2),
		attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true },
	});
	scene.add(cam);
	if (device) device.pushErrorScope('validation');
	renderer.render(scene, cam, 1);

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
	return (x, y) => {
		const i = (Math.min(SIZE - 1, Math.floor(y * SIZE)) * SIZE + Math.min(SIZE - 1, Math.floor(x * SIZE))) * 4;
		return Math.round(0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!);
	};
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

const floor = (scene: SceneGraph, mat: MatFn, box: Box, m: MaterialData = lambertMaterial({ baseColor: [1, 1, 1, 1] })): void => {
	scene.add(new SceneNode({ name: 'Floor', scale: [30, 0.2, 30], position: [0, -0.1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: false, receiveShadow: true } }));
};
const blocker = (scene: SceneGraph, mat: MatFn, box: Box, name: string, position: Vec3, scale: Vec3): void => {
	scene.add(new SceneNode({ name, position, scale, attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [1, 0, 0, 1] })), castShadow: true, receiveShadow: true } }));
};

async function lightChecks(kind: Backend): Promise<void> {
	const results = report.results[kind];
	let p: Probe = () => 0;
	let scene = '';
	/** Brightness of the floor at world (x, z): screen x follows world x, screen y follows world z. */
	const at = (x: number, z: number): number => p(0.5 + x / VIEW, 0.5 + z / VIEW);
	const expect = (name: string, ok: boolean, detail: unknown): void => {
		results[name] = { ok, detail };
		if (ok) return;
		errors.push(`${kind}: ${name} failed: ${JSON.stringify(detail)}`);
		report.maps[`${kind}/${scene}`] ??= asciiMap(p);
	};
	const render = async (name: string, build: (scene: SceneGraph, add: AddFn, mat: MatFn, box: Box, upload: UploadFn) => void, shadowType?: ShadowType): Promise<void> => {
		scene = name;
		p = await renderScene(kind, build, shadowType);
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

	for (const shadowType of ['basic', 'pcf', 'pcf-soft'] as const) {
		await render(`directional shadow ${shadowType}`, (s, add, mat, box) => {
			floor(s, mat, box);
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
	expect('softer filters widen the shadow edge', e[`${kind}/basic`]! < e[`${kind}/pcf`]! && e[`${kind}/pcf`]! < e[`${kind}/pcf-soft`]!, { basic: e[`${kind}/basic`], pcf: e[`${kind}/pcf`], pcfSoft: e[`${kind}/pcf-soft`] });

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

	await render('every model, 12 lights', (s, add, mat, box) => {
		floor(s, mat, box, pbrMaterial({ baseColor: [0.8, 0.8, 0.8, 1], roughness: 0.6 }));
		const models = [
			unlitMaterial({ baseColor: [1, 1, 0, 1] }), lambertMaterial(), phongMaterial(), toonMaterial({ rimStrength: 0.5 }), pbrMaterial({ metallic: 0.8 }),
			physicalMaterial({ clearcoat: 1, sheen: 0.5, transmission: 0.5 }),
			customMaterial({ kind: 'graph', key: 'k', color: vec4FromVec3(vec3FromScalars(dot(worldNormal(), lightDir()), f32(0.2), f32(0.2)), f32(1)) }),
		];
		models.forEach((m, i) => s.add(new SceneNode({ name: `Model${i}`, position: [(i - 3) * 2, 1, 0], attachment: { kind: 'mesh', geometry: box, material: mat(m), castShadow: true, receiveShadow: true } })));
		for (let i = 0; i < 10; i++) add(`Point${i}`, { kind: 'point-light', color: [0.3 + i * 0.07, 0.6, 1], intensity: 10 }, [(i - 5) * 2, 2, 3]);
		add('Spot', { kind: 'spot-light', color: [1, 1, 1], intensity: 50, castShadow: true, target: [0, 0, 0] }, [2, 8, 2]);
		add('Ambient', { kind: 'ambient-light', color: [1, 1, 1], intensity: 0.05 });
		add('Hemi', { kind: 'hemisphere-light', skyColor: [0.5, 0.6, 1], groundColor: [0.3, 0.2, 0.1], intensity: 0.3 });
	}, 'pcf-soft');
	expect('every shading model renders under 12 lights', at(0, 0) > 0, { center: at(0, 0) });
}

async function main(): Promise<void> {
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
