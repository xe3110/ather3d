import {
	SceneGraph,
	SceneNode,
	customMaterial,
	lambertMaterial,
	pbrMaterial,
	phongMaterial,
	physicalMaterial,
	toonMaterial,
	unlitMaterial,
	type GeometryData,
	type TextureData,
} from '../src/core/index.ts';
import { WebGL2Backend, WebGPUBackend, type GraphicsBackend } from '../src/hal/index.ts';
import {
	Renderer,
	createBoxGeometry,
	createCheckerTexture,
	createSphereGeometry,
	prefilterEnvironment,
	registerMaterial,
	uploadGeometry,
	uploadTexture,
	useBackgroundTextures,
	useRefraction,
} from '../src/renderer/index.ts';
import {
	add,
	clamp,
	customParams,
	dot,
	f32,
	mix,
	mul,
	pow,
	sin,
	sub,
	swizzle1,
	useExtraMaps,
	uv,
	vec3f,
	vec4FromVec3,
	viewDir,
	worldNormal,
} from '../src/shading/index.ts';
import { OrbitController, panZoom } from '../src/controls/index.ts';
import { fitFov } from './stage.ts';
import { composeInstanceMatrices, quatFromAxisAngle, type Quat } from '../src/math/index.ts';

/** Direction toward the sun: the sun light, the sky's sun disc and its shadows all agree. */
const SUN: readonly [number, number, number] = [6, 10, 6];

/**
 * A procedural HDR sky, as a 2:1 equirectangular `rgba16float` image: blue zenith, bright hazy horizon, dark ground,
 * and a sun disc (radiance ~60) with a glow, toward `SUN`.
 */
function createSkyTexture(width = 256): TextureData {
	const height = width / 2;
	const data = new Float32Array(width * height * 4);
	const len = Math.hypot(...SUN);
	const [sx, sy, sz] = SUN.map((c) => c / len) as [number, number, number];
	for (let y = 0; y < height; y++) {
		const theta = ((y + 0.5) / height) * Math.PI;
		for (let x = 0; x < width; x++) {
			const phi = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
			const dx = Math.sin(theta) * Math.cos(phi), dy = Math.cos(theta), dz = Math.sin(theta) * Math.sin(phi);
			const up = Math.max(dy, 0);
			const haze = Math.pow(1 - up, 4);
			let r = 0.18 + 1.1 * haze, g = 0.36 + 0.95 * haze, b = 0.85 + 0.6 * haze;
			if (dy < 0) {
				const k = Math.min(1, -dy * 6);
				[r, g, b] = [r + (0.2 - r) * k, g + (0.17 - g) * k, b + (0.15 - b) * k];
			}
			const cos = dx * sx + dy * sy + dz * sz;
			const sun = (cos > 0.9993 ? 60 : 0) + Math.pow(Math.max(cos, 0), 220) * 6;
			data.set([r + sun, g + sun * 0.92, b + sun * 0.8, 1], (y * width + x) * 4);
		}
	}
	return { width, height, format: 'rgba16float', data, wrapS: 'repeat', wrapT: 'clamp-to-edge' };
}

/** Heights of 8×8 rounded studs, for a bump map (red channel). */
function createStudTexture(size = 128): TextureData {
	const data = new Uint8Array(size * size * 4);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const u = ((x + 0.5) / size) * 8, v = ((y + 0.5) / size) * 8;
			const d = Math.hypot((u % 1) - 0.5, (v % 1) - 0.5);
			const h = Math.round(255 * Math.max(0, 1 - (d / 0.4) ** 2));
			data.set([h, h, h, 255], (y * size + x) * 4);
		}
	}
	return { width: size, height: size, format: 'rgba8unorm', data, generateMipmaps: true };
}

/** A lattice: amber, with a 5×5 grid of round holes (alpha 0) for alpha-tested shading and shadows. */
function createLatticeTexture(size = 128): TextureData {
	const data = new Uint8Array(size * size * 4);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const u = ((x + 0.5) / size) * 5, v = ((y + 0.5) / size) * 5;
			const hole = Math.hypot((u % 1) - 0.5, (v % 1) - 0.5) < 0.34;
			const shade = 200 + Math.round(55 * (y / size));
			data.set([shade, Math.round(shade * 0.62), Math.round(shade * 0.3), hole ? 0 : 255], (y * size + x) * 4);
		}
	}
	return { width: size, height: size, format: 'rgba8unorm-srgb', data, generateMipmaps: true };
}

/** One floor tile: white, with a darker grout border. Sampled with anisotropic filtering, it stays sharp far away. */
function createTileTexture(size = 64): TextureData {
	const data = new Uint8Array(size * size * 4);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const edge = Math.min(x, y, size - 1 - x, size - 1 - y) < 2;
			const c = edge ? 120 : 255;
			data.set([c, c, c, 255], (y * size + x) * 4);
		}
	}
	return { width: size, height: size, format: 'rgba8unorm-srgb', data, generateMipmaps: true, anisotropy: 8 };
}

/** A 2×2 quad in the XY plane, facing +Z. */
const QUAD: GeometryData = {
	positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
	normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
	uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
	indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
	bounds: { min: [-1, -1, 0], max: [1, 1, 0] },
};

export async function mountBrowserDemo(
	canvas: HTMLCanvasElement,
	preferred: 'webgpu' | 'webgl2' = 'webgpu',
): Promise<{ dispose(): void; backendKind: string }> {
	let backend: GraphicsBackend;
	if (preferred === 'webgpu' && typeof navigator !== 'undefined' && 'gpu' in navigator) {
		backend = new WebGPUBackend(canvas);
	} else {
		backend = new WebGL2Backend(canvas);
	}

	// Opt-in: background textures. Apps that skip it don't bundle them.
	useBackgroundTextures();
	// The glass sphere shows the scene behind it, bent, as soon as this has loaded.
	void useRefraction();
	// Bump, environment and the other extra maps load on demand with no call; awaiting the load first only
	// makes the very first frame show them.
	await useExtraMaps();

	const renderer = new Renderer({ backend, shadowMapSize: 1024, shadowType: 'pcf-soft' });
	await renderer.init();

	const scene = new SceneGraph();
	// Image-based lighting and the sky behind the scene, from one prefiltered HDR environment.
	const envMap = prefilterEnvironment(scene, renderer, 'SkyEnv', createSkyTexture());
	scene.environment = envMap;
	scene.environmentIntensity = 0.3;
	scene.background = envMap;
	scene.backgroundBlurriness = 0.25;
	const checkerTex = uploadTexture(scene, renderer, 'CheckerTex', createCheckerTexture(128, 8));
	const studTex = uploadTexture(scene, renderer, 'StudTex', createStudTexture());
	const latticeTex = uploadTexture(scene, renderer, 'LatticeTex', createLatticeTexture());
	const tileTex = uploadTexture(scene, renderer, 'TileTex', createTileTexture());
	const quadGeo = uploadGeometry(scene, renderer, 'QuadGeo', QUAD);
	const cubeGeo = uploadGeometry(scene, renderer, 'CubeGeo', createBoxGeometry(1.15));
	const sphereGeo = uploadGeometry(scene, renderer, 'SphereGeo', createSphereGeometry(0.55, 32, 24));
	const beaconGeo = uploadGeometry(scene, renderer, 'BeaconGeo', createBoxGeometry(0.22));
	const tileGeo = uploadGeometry(scene, renderer, 'TileGeo', createBoxGeometry(0.94));

	// Typed dual-backend AST custom shader (compiles to both WGSL and GLSL 300 es):
	// animated wave bands + Fresnel rim controlled by u_custom0.x (time).
	const fresnel = pow(sub(f32(1), clamp(dot(worldNormal(), viewDir()), 0, 1)), f32(2.6));
	const wave = mul(add(sin(add(mul(swizzle1(uv(), 'y'), f32(14)), swizzle1(customParams(), 'x'))), f32(1)), f32(0.5));
	const customColor = vec4FromVec3(
		mix(mix(vec3f(0.1, 0.25, 0.72), vec3f(0.18, 0.85, 0.88), wave), vec3f(1.0, 0.65, 0.22), clamp(fresnel, 0, 1)),
		f32(1),
	);

	const texturedMat = registerMaterial(
		scene,
		'TexturedPBRMat',
		pbrMaterial({
			baseColor: [1, 1, 1, 1],
			metallic: 0.15,
			roughness: 0.35,
			baseColorTexture: checkerTex,
			bumpTexture: studTex,
			bumpScale: 0.6,
		}),
	);
	const goldMat = registerMaterial(
		scene,
		'GoldPBRMat',
		pbrMaterial({
			baseColor: [0.98, 0.78, 0.28, 1],
			metallic: 0.92,
			roughness: 0.2,
		}),
	);
	const lambertMat = registerMaterial(
		scene,
		'LambertMat',
		lambertMaterial({ baseColor: [0.82, 0.36, 0.24, 1] }),
	);
	const phongMat = registerMaterial(
		scene,
		'PhongMat',
		// Three.js-style reflections (combine: MixOperation): 30% mirror sky over the lit color.
		phongMaterial({ baseColor: [0.16, 0.66, 0.44, 1], specularColor: [1, 1, 1], shininess: 96, envMapTexture: envMap, envMapCombine: 'mix', envMapReflectivity: 0.3 }),
	);
	const toonMat = registerMaterial(
		scene,
		'ToonMat',
		toonMaterial({ baseColor: [0.92, 0.42, 0.22, 1], toonSteps: 4, rimStrength: 0.55, specularColor: [1, 0.92, 0.75] }),
	);
	const physicalMat = registerMaterial(
		scene,
		'PhysicalGlassMat',
		physicalMaterial({
			baseColor: [0.85, 0.95, 1.0, 1],
			roughness: 0.12,
			ior: 1.52,
			transmission: 0.72,
			clearcoat: 1.0,
			clearcoatRoughness: 0.06,
			sheen: 0.25,
			sheenColor: [0.7, 0.88, 1.0],
			iridescence: 0.45,
			iridescenceIOR: 1.35,
		}),
	);
	const customMatData = customMaterial(
		{ kind: 'graph', key: 'demo-fresnel-wave', color: customColor },
		{ customParams: [0, 0, 0, 1] },
	);
	const customMat = registerMaterial(scene, 'CustomASTMat', customMatData);
	const beaconMat = registerMaterial(
		scene,
		'PointBeaconMat',
		unlitMaterial({ baseColor: [1.0, 0.78, 0.36, 1], emissiveFactor: [0.9, 0.55, 0.15] }),
	);
	const floorMat = registerMaterial(
		scene,
		'FloorMat',
		pbrMaterial({ baseColor: [0.36, 0.4, 0.48, 1], metallic: 0.05, roughness: 0.75, castsShadow: false, baseColorTexture: tileTex }),
	);
	// Double-sided and alpha-tested: its shadow has the lattice's holes, and both faces light correctly as it turns.
	const latticeMat = registerMaterial(
		scene,
		'LatticeMat',
		pbrMaterial({ baseColor: [1, 1, 1, 1], metallic: 0.1, roughness: 0.5, baseColorTexture: latticeTex, alphaMode: 'mask', alphaCutoff: 0.5, doubleSided: true }),
	);

	// Showcase layout: Hero PBR cube + 6 material spheres arranged in an arc
	const cubeNode = new SceneNode({
		name: 'HeroCube_PBR',
		position: [0, 0.65, -0.35],
		attachment: { kind: 'mesh', geometry: cubeGeo, material: texturedMat, castShadow: true, receiveShadow: true },
	});
	const showcaseNodes = [
		new SceneNode({
			name: 'GoldSphere_PBR',
			position: [-2.4, 0.58, 0.85],
			attachment: { kind: 'mesh', geometry: sphereGeo, material: goldMat, castShadow: true, receiveShadow: true },
		}),
		new SceneNode({
			name: 'Terracotta_Lambert',
			position: [-1.45, 0.58, 1.45],
			attachment: { kind: 'mesh', geometry: sphereGeo, material: lambertMat, castShadow: true, receiveShadow: true },
		}),
		new SceneNode({
			name: 'Emerald_Phong',
			position: [-0.45, 0.58, 1.75],
			attachment: { kind: 'mesh', geometry: sphereGeo, material: phongMat, castShadow: true, receiveShadow: true },
		}),
		new SceneNode({
			name: 'Coral_Toon',
			position: [0.55, 0.58, 1.75],
			attachment: { kind: 'mesh', geometry: sphereGeo, material: toonMat, castShadow: true, receiveShadow: true },
		}),
		new SceneNode({
			name: 'Wave_CustomAST',
			position: [1.55, 0.58, 1.45],
			attachment: { kind: 'mesh', geometry: sphereGeo, material: customMat, castShadow: true, receiveShadow: true },
		}),
		new SceneNode({
			name: 'Glass_Physical',
			position: [2.45, 0.58, 0.85],
			attachment: { kind: 'mesh', geometry: sphereGeo, material: physicalMat, castShadow: true, receiveShadow: true },
		}),
	];

	const latticeNode = new SceneNode({
		name: 'Lattice_DoubleSidedMask',
		position: [-1.1, 1.65, -1.0],
		scale: [0.85, 0.85, 1],
		attachment: { kind: 'mesh', geometry: quadGeo, material: latticeMat, castShadow: true, receiveShadow: true },
	});

	const grid = composeInstanceMatrices(
		Array.from({ length: 64 }, (_, i) => ({
			position: [(i % 8) - 3.5, -0.1, Math.floor(i / 8) - 3.5] as [number, number, number],
			scale: [1, 0.18, 1] as [number, number, number],
		})),
	);
	const floorNode = new SceneNode({
		name: 'InstancedFloor',
		attachment: { kind: 'mesh', geometry: tileGeo, material: floorMat, castShadow: false, receiveShadow: true, instances: grid },
	});

	// Multi-light rig: Hemisphere + shadow-casting Sun + orbiting Point + accent Spot
	const hemi = new SceneNode({
		name: 'SkyHemiLight',
		attachment: { kind: 'hemisphere-light', skyColor: [0.45, 0.62, 0.95], groundColor: [0.24, 0.19, 0.16], intensity: 0.08 },
	});
	const sun = new SceneNode({
		name: 'SunLight',
		position: [...SUN],
		attachment: {
			kind: 'directional-light',
			color: [1, 0.97, 0.92],
			intensity: 3,
			castShadow: true,
			shadow: { extent: 8, normalBias: 1.5, intensity: 0.85 },
		},
	});
	const pointLightNode = new SceneNode({
		name: 'WarmPointLight',
		position: [0, 1.8, 2.2],
		attachment: { kind: 'point-light', color: [1.0, 0.72, 0.32], intensity: 5.5, range: 7.5, decay: 2 },
	});
	const beaconNode = new SceneNode({
		name: 'PointBeacon_Unlit',
		attachment: { kind: 'mesh', geometry: beaconGeo, material: beaconMat, castShadow: false, receiveShadow: false },
	});
	pointLightNode.add(beaconNode);

	const spotLightNode = new SceneNode({
		name: 'CyanSpotLight',
		position: [3.5, 4.5, 2.8],
		attachment: {
			kind: 'spot-light',
			color: [0.35, 0.85, 1.0],
			intensity: 11,
			castShadow: true,
			target: [2.45, 0.58, 0.85],
			angle: Math.PI / 6,
			penumbra: 0.45,
			range: 14,
			decay: 2,
		},
	});

	const camera = new SceneNode({
		name: 'MainCamera',
		attachment: { kind: 'camera', fovRad: (48 * Math.PI) / 180, near: 0.1, far: 100, reverseZ: true },
	});

	scene.add(cubeNode).add(latticeNode).add(floorNode).add(hemi).add(sun).add(pointLightNode).add(spotLightNode).add(camera);
	for (const n of showcaseNodes) scene.add(n);

	const orbit = new OrbitController(camera, canvas, { radius: 7.4, theta: 0.35, phi: 1.08, target: [0, 0.5, 0.5] });
	const pan = panZoom(orbit, canvas), lens = camera.attachment as { fovRad: number };
	const q: Quat = [0, 0, 0, 1];
	let angle = 0;
	let rafId = 0;

	const frame = (): void => {
		angle += 0.012;
		quatFromAxisAngle(q, [0, 1, 0], angle);
		cubeNode.setQuaternion(q[0], q[1], q[2], q[3]);
		quatFromAxisAngle(q, [0, 1, 0], angle * 0.6);
		latticeNode.setQuaternion(q[0], q[1], q[2], q[3]);
		pointLightNode.setPosition(Math.cos(angle * 0.9) * 2.6, 1.55 + Math.sin(angle * 1.8) * 0.25, 0.7 + Math.sin(angle * 0.9) * 1.9);
		if (customMatData.customParams) customMatData.customParams[0] = angle * 2.5;
		const aspect = (canvas.width || 1) / (canvas.height || 1);
		lens.fovRad = fitFov((48 * Math.PI) / 180, aspect);
		orbit.update();
		renderer.render(scene, camera, aspect);
		rafId = requestAnimationFrame(frame);
	};
	rafId = requestAnimationFrame(frame);

	return {
		backendKind: backend.kind,
		dispose(): void {
			cancelAnimationFrame(rafId);
			pan.dispose();
			orbit.dispose();
			checkerTex.release();
			studTex.release();
			latticeTex.release();
			tileTex.release();
			envMap.release();
			quadGeo.release();
			latticeMat.release();
			cubeGeo.release();
			sphereGeo.release();
			beaconGeo.release();
			tileGeo.release();
			texturedMat.release();
			goldMat.release();
			lambertMat.release();
			phongMat.release();
			toonMat.release();
			physicalMat.release();
			customMat.release();
			beaconMat.release();
			floorMat.release();
			scene.dispose();
			renderer.dispose();
		},
	};
}
