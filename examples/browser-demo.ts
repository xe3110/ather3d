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
} from '../src/core/index.ts';
import { WebGL2Backend, WebGPUBackend, type GraphicsBackend } from '../src/hal/index.ts';
import {
	Renderer,
	createBoxGeometry,
	createCheckerTexture,
	createSphereGeometry,
	registerMaterial,
	uploadGeometry,
	uploadTexture,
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
	uv,
	vec3f,
	vec4FromVec3,
	viewDir,
	worldNormal,
} from '../src/shading/index.ts';
import { OrbitController } from '../src/controls/index.ts';
import { composeInstanceMatrices, quatFromAxisAngle, type Quat } from '../src/math/index.ts';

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

	const renderer = new Renderer({ backend, shadowMapSize: 1024, shadowType: 'pcf-soft' });
	await renderer.init();

	const scene = new SceneGraph();
	const checkerTex = uploadTexture(scene, renderer, 'CheckerTex', createCheckerTexture(128, 8));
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
		phongMaterial({ baseColor: [0.16, 0.66, 0.44, 1], specularColor: [1, 1, 1], shininess: 96 }),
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
		pbrMaterial({ baseColor: [0.18, 0.22, 0.29, 1], metallic: 0.05, roughness: 0.75, castsShadow: false }),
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
		attachment: { kind: 'hemisphere-light', skyColor: [0.45, 0.62, 0.95], groundColor: [0.24, 0.19, 0.16], intensity: 0.36 },
	});
	const sun = new SceneNode({
		name: 'SunLight',
		position: [6, 10, 6],
		attachment: {
			kind: 'directional-light',
			color: [1, 0.97, 0.92],
			intensity: 2.6,
			castShadow: true,
			shadow: { extent: 8, normalBias: 1.5, intensity: 0.78 },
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

	scene.add(cubeNode).add(floorNode).add(hemi).add(sun).add(pointLightNode).add(spotLightNode).add(camera);
	for (const n of showcaseNodes) scene.add(n);

	const orbit = new OrbitController(camera, canvas, { radius: 7.4, theta: 0.35, phi: 1.08, target: [0, 0.5, 0.5] });
	const q: Quat = [0, 0, 0, 1];
	let angle = 0;
	let rafId = 0;

	const frame = (): void => {
		angle += 0.012;
		quatFromAxisAngle(q, [0, 1, 0], angle);
		cubeNode.setQuaternion(q[0], q[1], q[2], q[3]);
		pointLightNode.setPosition(Math.cos(angle * 0.9) * 2.6, 1.55 + Math.sin(angle * 1.8) * 0.25, 0.7 + Math.sin(angle * 0.9) * 1.9);
		if (customMatData.customParams) customMatData.customParams[0] = angle * 2.5;
		orbit.update();
		renderer.render(scene, camera, (canvas.width || 1) / (canvas.height || 1));
		rafId = requestAnimationFrame(frame);
	};
	rafId = requestAnimationFrame(frame);

	return {
		backendKind: backend.kind,
		dispose(): void {
			cancelAnimationFrame(rafId);
			orbit.dispose();
			checkerTex.release();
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
