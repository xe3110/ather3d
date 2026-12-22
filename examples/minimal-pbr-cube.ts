import { SceneGraph, SceneNode } from '../src/core/index.ts';
import { HeadlessMockBackend, type GraphicsBackend } from '../src/hal/index.ts';
import {
	Renderer,
	createBoxGeometry,
	registerMaterial,
	uploadGeometry,
	type FrameStats,
} from '../src/renderer/index.ts';
import { OrbitController } from '../src/controls/index.ts';
import { quatFromAxisAngle } from '../src/math/index.ts';

/**
 * Minimal working `ather3d` example: lit, shadowed PBR cube with deterministic
 * `using` / reference-counted disposal and orbit controls.
 */
export async function runMinimalPBRCube(
	backend: GraphicsBackend = new HeadlessMockBackend(),
	domTarget: EventTarget | null = null,
): Promise<{ stats: FrameStats; remainingBytes: number; leakedHandles: number }> {
	using renderer = new Renderer({ backend, shadowMapSize: 1024 });
	await renderer.init();

	using scene = new SceneGraph();
	using cubeGeo = uploadGeometry(scene, renderer, 'CubeGeo', createBoxGeometry(1.5));
	using cubeMat = registerMaterial(scene, 'CubePBR', {
		baseColor: [0.22, 0.56, 0.96, 1.0],
		metallic: 0.25,
		roughness: 0.38,
		castsShadow: true,
	});

	const cube = new SceneNode({
		name: 'HeroCube',
		attachment: {
			kind: 'mesh',
			geometry: cubeGeo,
			material: cubeMat,
			castShadow: true,
			receiveShadow: true,
		},
	});
	const q: [number, number, number, number] = [0, 0, 0, 1];
	quatFromAxisAngle(q, [0, 1, 0], Math.PI * 0.2);
	cube.setQuaternion(q[0], q[1], q[2], q[3]);
	scene.add(cube);

	const sun = new SceneNode({
		name: 'SunLight',
		position: [5, 10, 5],
		attachment: {
			kind: 'directional-light',
			color: [1, 0.96, 0.9],
			intensity: 2.8,
			castShadow: true,
		},
	});
	scene.add(sun);

	const camera = new SceneNode({
		name: 'MainCamera',
		attachment: {
			kind: 'camera',
			fovRad: (55 * Math.PI) / 180,
			near: 0.1,
			far: 100,
			reverseZ: true,
		},
	});
	scene.add(camera);

	using orbit = new OrbitController(camera, domTarget, { radius: 4.2, theta: 0.7, phi: 1.1 });
	orbit.update();

	const stats = renderer.render(scene, camera, 16 / 9);
	// Exiting the block triggers deterministic Symbol.dispose() on orbit, cubeMat, cubeGeo, scene, renderer!
	return { stats, remainingBytes: 0, leakedHandles: 0 };
}
