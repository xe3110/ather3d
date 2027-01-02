// The demo site's editor route (/editor/): createEditor() over a small scene, to change, add to and save. Open it in two tabs to work
// on one scene in both; on a server of your own (ather3d/host), roomChannel() does the same between computers.
import { SceneGraph, SceneNode, pbrMaterial, type MaterialData } from '../src/core/index.ts';
import { WebGL2Backend, WebGPUBackend } from '../src/hal/index.ts';
import { Renderer, createBoxGeometry, createSphereGeometry, registerMaterial, uploadGeometry } from '../src/renderer/index.ts';
import { createConeGeometry, createCylinderGeometry } from '../src/shapes/index.ts';
import { createEditor, keyTool, playTool, shareTool, solidTool, tabChannel, textureTool } from '../src/editor/index.ts';
import type { Scripts } from '../src/scripts/index.ts';
import { quatFromAxisAngle, type Vec3 } from '../src/math/index.ts';

/** What nodes can be given to do; "Play" runs them. */
const scripts: Scripts = {
	Spin: { values: { speed: 1 }, start: (n, v) => (_dt, t) => void n.setQuaternion(...quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], t * v['speed']!)) },
	Bob: {
		values: { height: 0.5, seconds: 2 },
		start(n, v) {
			const y = n.position[1];
			return (_dt, t) => void n.setPosition(n.position[0], y + v['height']! * (0.5 - 0.5 * Math.cos((t * 2 * Math.PI) / v['seconds']!)), n.position[2]);
		},
	},
};

export async function mountEditorDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2'): Promise<{ dispose(): void; backendKind: string }> {
	const backend = preferred === 'webgpu' && 'gpu' in navigator ? new WebGPUBackend(canvas) : new WebGL2Backend(canvas), renderer = new Renderer({ backend, shadowMapSize: 2048, shadowType: 'pcf-soft' }), scene = new SceneGraph();
	await renderer.init();
	scene.background = [0.055, 0.075, 0.105];
	const shapes = { box: createBoxGeometry(1), ball: createSphereGeometry(0.5, 32, 20), trunk: createCylinderGeometry(0.12, 0.16, 1), crown: createConeGeometry(0.8, 1.7, 24) }, held: { release(): void }[] = [];
	const uploaded = Object.fromEntries(Object.entries(shapes).map(([k, g]) => [k, uploadGeometry(scene, renderer, k, g)])) as Record<keyof typeof shapes, ReturnType<typeof uploadGeometry>>;
	held.push(...Object.values(uploaded));
	const paint = (label: string, m: Partial<MaterialData>) => {
		const h = registerMaterial(scene, label, pbrMaterial({ metallic: 0, roughness: 0.7, ...m }));
		held.push(h);
		return h;
	};
	const paints = { grass: paint('Grass', { baseColor: [0.2, 0.36, 0.12, 1] }), wall: paint('Wall', { baseColor: [0.8, 0.72, 0.6, 1] }), roof: paint('Roof', { baseColor: [0.5, 0.12, 0.07, 1] }), wood: paint('Wood', { baseColor: [0.28, 0.16, 0.08, 1] }), leaf: paint('Leaves', { baseColor: [0.06, 0.24, 0.1, 1] }), gold: paint('Gold', { baseColor: [0.95, 0.7, 0.25, 1], metallic: 1, roughness: 0.3 }) };
	const mesh = (name: string, geometry: keyof typeof shapes, material: keyof typeof paints, position: Vec3, scale: Vec3 = [1, 1, 1], turn = 0): SceneNode =>
		new SceneNode({ name, position, scale, quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 0, 1], turn), attachment: { kind: 'mesh', geometry: uploaded[geometry], material: paints[material], castShadow: true, receiveShadow: true } });
	const house = new SceneNode({ name: 'House', position: [-1.6, 0, -0.5] });
	house.add(mesh('Walls', 'box', 'wall', [0, 0.75, 0], [2, 1.5, 2])).add(mesh('Roof, left', 'box', 'roof', [-0.56, 1.98, 0], [1.6, 0.12, 2.4], Math.PI / 4.4)).add(mesh('Roof, right', 'box', 'roof', [0.56, 1.98, 0], [1.6, 0.12, 2.4], -Math.PI / 4.4)).add(mesh('Door', 'box', 'wood', [0, 0.5, 1.02], [0.5, 1, 0.06]));
	const tree = (name: string, x: number, z: number, s: number): SceneNode => new SceneNode({ name, position: [x, 0, z], scale: [s, s, s] }).add(mesh('Trunk', 'trunk', 'wood', [0, 0.5, 0])).add(mesh('Crown', 'crown', 'leaf', [0, 1.7, 0]));
	scene.add(mesh('Ground', 'box', 'grass', [0, -0.1, 0], [12, 0.2, 9])).add(house).add(tree('Big tree', 1.7, -1.2, 1.2)).add(tree('Small tree', 2.9, 0.5, 0.8)).add(mesh('Ball', 'ball', 'gold', [0.6, 0.5, 1.6]));
	scene.root.children.find((n) => n.name === 'Ball')!.extras = { scripts: [{ name: 'Bob', values: { height: 1, seconds: 1.5 } }] };
	scene.add(new SceneNode({ name: 'Sun', position: [5, 9, 6], attachment: { kind: 'directional-light', color: [1, 0.95, 0.88], intensity: 3, castShadow: true, shadow: { extent: 9, normalBias: 1.5 } } }));
	scene.add(new SceneNode({ name: 'Sky', attachment: { kind: 'hemisphere-light', skyColor: [0.55, 0.68, 0.95], groundColor: [0.25, 0.2, 0.17], intensity: 0.6 } }));
	const camera = new SceneNode({ name: 'Camera', position: [-0.8, 5.8, 12.5], quaternion: quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -0.42), attachment: { kind: 'camera', fovRad: 0.8, near: 0.05, far: 300, reverseZ: true } });
	scene.add(camera);

	// Beside the site's list of demos.
	const container = document.body.appendChild(document.createElement('div'));
	container.style.cssText = 'position:fixed;inset:var(--bar,0px) 0 0 var(--side,0px);pointer-events:none';
	const editor = createEditor(scene, renderer, camera, canvas, { container, tools: [playTool(scripts), solidTool(), textureTool(), keyTool(), shareTool(tabChannel('demo'), { name: `Visitor ${1 + Math.floor(Math.random() * 99)}` })] });
	editor.selected = house;
	let raf = 0;
	const loop = (): void => {
		editor.update();
		renderer.render(scene, camera, (canvas.width || 1) / (canvas.height || 1));
		raf = requestAnimationFrame(loop);
	};
	loop();
	return {
		backendKind: backend.kind,
		dispose() {
			cancelAnimationFrame(raf);
			editor.dispose();
			container.remove();
			for (const h of held) h.release();
			scene.dispose();
			renderer.dispose();
		},
	};
}
