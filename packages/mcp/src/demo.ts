import { SceneGraph, SceneNode } from 'ather3d/core';
import { HeadlessMockBackend } from 'ather3d/hal';
import { quatFromAxisAngle } from 'ather3d/math';
import { Renderer, createBoxGeometry, registerMaterial, uploadGeometry } from 'ather3d/renderer';
import { DevtoolsSession } from '@ather3d/devtools-bridge';

/**
 * Headless in-process scene (HeadlessMockBackend) so the server is useful without a
 * browser: CI, docs, agent evals. Mirrors examples/minimal-pbr-cube.ts.
 */
export async function createDemoSession(options: { readOnly?: boolean } = {}): Promise<DevtoolsSession> {
	const renderer = new Renderer({ backend: new HeadlessMockBackend(), shadowMapSize: 1024 });
	await renderer.init();
	const scene = new SceneGraph();
	const cubeGeo = uploadGeometry(scene, renderer, 'CubeGeo', createBoxGeometry(1.5));
	const cubeMat = registerMaterial(scene, 'CubePBR', { baseColor: [0.22, 0.56, 0.96, 1], metallic: 0.25, roughness: 0.38, castsShadow: true });
	const q: [number, number, number, number] = [0, 0, 0, 1];
	quatFromAxisAngle(q, [0, 1, 0], Math.PI * 0.2);
	scene.add(new SceneNode({ name: 'HeroCube', quaternion: q, attachment: { kind: 'mesh', geometry: cubeGeo, material: cubeMat, castShadow: true, receiveShadow: true } }));
	// The node now holds its own refs; release the creation refs (as `using` would).
	cubeGeo.release();
	cubeMat.release();
	scene.add(new SceneNode({ name: 'SunLight', position: [5, 10, 5], attachment: { kind: 'directional-light', color: [1, 0.96, 0.9], intensity: 2.8, castShadow: true } }));
	const camera = new SceneNode({ name: 'MainCamera', position: [0, 9, 22], attachment: { kind: 'camera', fovRad: (55 * Math.PI) / 180, near: 0.1, far: 200, reverseZ: true } });
	scene.add(camera);
	const session = new DevtoolsSession({ scene, renderer, measure: { camera, aspect: 16 / 9 }, appName: 'ather3d headless demo', readOnly: options.readOnly ?? false });
	await session.measure();
	return session;
}
