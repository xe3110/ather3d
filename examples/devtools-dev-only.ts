/**
 * How an app opts into devtools. The bridge is behind a dev-mode guard and a
 * dynamic import, so production builds (DEV=false) contain zero bridge bytes —
 * verified by scripts/check-isolation.mjs, which bundles this file both ways.
 */
import { SceneGraph, SceneNode } from 'ather3d/core';
import { HeadlessMockBackend } from 'ather3d/hal';
import { Renderer, createBoxGeometry, registerMaterial, uploadGeometry } from 'ather3d/renderer';

declare global {
	interface ImportMeta {
		/** Provided by Vite / esbuild `--define` (e.g. `--define:import.meta.env.DEV=false`). */
		readonly env: { readonly DEV: boolean };
	}
}

export async function startApp(): Promise<{ scene: SceneGraph; renderer: Renderer }> {
	const renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	const scene = new SceneGraph();
	using geo = uploadGeometry(scene, renderer, 'Cube', createBoxGeometry(1));
	using mat = registerMaterial(scene, 'CubePBR', { baseColor: [0.8, 0.3, 0.2, 1], metallic: 0.1, roughness: 0.5, castsShadow: true });
	scene.add(new SceneNode({ name: 'Cube', attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: true, receiveShadow: true } }));

	if (import.meta.env.DEV) {
		const { connectDevtools } = await import('@ather3d/devtools-bridge');
		connectDevtools({ scene, renderer, appName: 'my-app', url: 'ws://127.0.0.1:7357' });
	}
	return { scene, renderer };
}
