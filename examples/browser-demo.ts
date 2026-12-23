import { SceneGraph, SceneNode } from '../src/core/index.ts';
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

	const renderer = new Renderer({ backend, shadowMapSize: 1024 });
	await renderer.init();

	const scene = new SceneGraph();
	const checkerTex = uploadTexture(scene, renderer, 'CheckerTex', createCheckerTexture(128, 8));
	const cubeGeo = uploadGeometry(scene, renderer, 'CubeGeo', createBoxGeometry(1.4));
	const sphereGeo = uploadGeometry(scene, renderer, 'SphereGeo', createSphereGeometry(0.65, 32, 24));
	const tileGeo = uploadGeometry(scene, renderer, 'TileGeo', createBoxGeometry(0.92));

	const texturedMat = registerMaterial(scene, 'TexturedCubeMat', {
		baseColor: [1, 1, 1, 1],
		metallic: 0.15,
		roughness: 0.35,
		castsShadow: true,
		baseColorTexture: checkerTex,
	});
	const goldMat = registerMaterial(scene, 'GoldSphereMat', {
		baseColor: [0.98, 0.78, 0.28, 1],
		metallic: 0.9,
		roughness: 0.22,
		castsShadow: true,
	});
	const floorMat = registerMaterial(scene, 'FloorMat', {
		baseColor: [0.18, 0.22, 0.29, 1],
		metallic: 0.05,
		roughness: 0.75,
		castsShadow: false,
	});

	const cubeNode = new SceneNode({
		name: 'HeroCube',
		position: [-0.9, 0.85, 0],
		attachment: { kind: 'mesh', geometry: cubeGeo, material: texturedMat, castShadow: true, receiveShadow: true },
	});
	const sphereNode = new SceneNode({
		name: 'GoldSphere',
		position: [1.1, 0.75, 0.2],
		attachment: { kind: 'mesh', geometry: sphereGeo, material: goldMat, castShadow: true, receiveShadow: true },
	});

	const grid = composeInstanceMatrices(
		Array.from({ length: 49 }, (_, i) => ({
			position: [(i % 7) - 3, -0.5, Math.floor(i / 7) - 3] as [number, number, number],
			scale: [1, 0.18, 1] as [number, number, number],
		})),
	);
	const floorNode = new SceneNode({
		name: 'InstancedFloor',
		attachment: { kind: 'mesh', geometry: tileGeo, material: floorMat, castShadow: false, receiveShadow: true, instances: grid },
	});

	const sun = new SceneNode({
		name: 'SunLight',
		position: [6, 11, 7],
		attachment: { kind: 'directional-light', color: [1, 0.97, 0.92], intensity: 3.0, castShadow: true },
	});

	const camera = new SceneNode({
		name: 'MainCamera',
		attachment: { kind: 'camera', fovRad: (50 * Math.PI) / 180, near: 0.1, far: 100, reverseZ: true },
	});

	scene.add(cubeNode).add(sphereNode).add(floorNode).add(sun).add(camera);

	const orbit = new OrbitController(camera, canvas, { radius: 6.2, theta: 0.65, phi: 1.05, target: [0, 0.4, 0] });
	const q: Quat = [0, 0, 0, 1];
	let angle = 0;
	let rafId = 0;

	const frame = (): void => {
		angle += 0.01;
		quatFromAxisAngle(q, [0, 1, 0], angle);
		cubeNode.setQuaternion(q[0], q[1], q[2], q[3]);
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
			tileGeo.release();
			texturedMat.release();
			goldMat.release();
			floorMat.release();
			scene.dispose();
			renderer.dispose();
		},
	};
}
