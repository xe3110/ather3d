// The demo site's large-scenes route (/large-scenes/): a town of 10,000 meshes, drawn one by one or by batchMeshes(),
// with the trees at three levels of detail (LODs).
import { SceneNode, pbrMaterial, type GeometryData, type MaterialData, type ResourceHandle } from '../src/core/index.ts';
import { createBoxGeometry, createSphereGeometry } from '../src/renderer/index.ts';
import { createConeGeometry, createCylinderGeometry, createLatheGeometry } from '../src/shapes/index.ts';
import { panZoom } from '../src/controls/index.ts';
import { LODs, addAutoLOD, batchMeshes, type MeshBatch } from '../src/optimize/index.ts';
import { createStage, fitFov, type DemoUI } from './stage.ts';

type Vec3 = [number, number, number];

export async function mountLargeDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const stage = await createStage(canvas, preferred, { radius: 34, target: [0, 0, 0], theta: 0.6, phi: 1.12 }, { pan: false });
	const { scene, orbit, renderer } = stage;
	const controls = panZoom(orbit, canvas, { ground: true });
	let seed = 7;
	const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
	const SIDE = 150;
	scene.root.children.find((n) => n.name === 'Floor')!.setScale(SIDE + 20, 0.2, SIDE + 20);
	const far = new SceneNode({ name: 'Eye', attachment: { kind: 'camera', fovRad: 0.8, near: 0.3, far: 600, reverseZ: true } });
	scene.root.add(far);

	const paint = (name: string, baseColor: Vec3): ResourceHandle<MaterialData> => stage.material(name, pbrMaterial({ baseColor: [...baseColor, 1], roughness: 0.85 }));
	const shape = (name: string, g: GeometryData): ResourceHandle<GeometryData> => stage.geometry(name, g);
	const box = shape('House', createBoxGeometry(1)), roof = shape('Roof', createConeGeometry(0.78, 1, 4)), trunk = shape('Trunk', createCylinderGeometry(0.06, 0.1, 1, 7, 1, true));
	const crown = shape('Crown', createSphereGeometry(0.6, 28, 18));
	const tower = shape('Tower', createLatheGeometry([[0, 0], [0.5, 0], [0.42, 0.5], [0.42, 2.4], [0.55, 2.6], [0, 3.4]], 14));
	const bark = paint('Bark', [0.16, 0.09, 0.05]), leaves = [paint('Leaves', [0.09, 0.24, 0.06]), paint('Pale leaves', [0.2, 0.32, 0.08])];
	const town = new SceneNode({ name: 'Town' }), lods = new LODs(), movers: SceneNode[] = [];
	scene.root.add(town);
	let count = 0;
	const add = (parent: SceneNode, geometry: ResourceHandle<GeometryData>, material: ResourceHandle<MaterialData>, position: Vec3, scale: Vec3, turn = 0): SceneNode => {
		const node = new SceneNode({ position, scale, quaternion: [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)], attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false } });
		parent.add(node);
		count++;
		return node;
	};
	const place = (): [number, number] => [(random() - 0.5) * SIDE, (random() - 0.5) * SIDE];
	// 3,000 houses and roofs, every one painted its own color.
	for (let i = 0; i < 3000; i++) {
		const [x, z] = place(), w = 0.7 + random() * 0.6, h = 0.7 + random() * 1.1, turn = random() * 3, t = random();
		add(town, box, paint(`Wall ${i}`, [0.5 + t * 0.35, 0.42 + random() * 0.3, 0.3 + random() * 0.3]), [x, h / 2, z], [w, h, w], turn);
		add(town, roof, paint(`Roof ${i}`, [0.3 + random() * 0.3, 0.1 + t * 0.08, 0.06]), [x, h + 0.25, z], [w, 0.5, w], turn + Math.PI / 4);
	}
	// 1,900 trees: a trunk, and a crown with simpler ones for when it is small on screen.
	for (let i = 0; i < 1900; i++) {
		const [x, z] = place(), s = 0.7 + random() * 0.9, tree = new SceneNode({ position: [x, 0, z], scale: [s, s, s] });
		town.add(tree);
		add(tree, trunk, bark, [0, 0.4, 0], [1, 0.9, 1]);
		addAutoLOD(lods, add(tree, crown, leaves[i % 2]!, [0, 1.25, 0], [1, 1.25, 1]), scene, renderer);
	}
	// 200 towers that turn and bob.
	const stone = Array.from({ length: 4 }, (_, i) => paint(`Tower ${i}`, [0.2 + i * 0.16, 0.35, 0.6]));
	for (let i = 0; i < 200; i++) {
		const [x, z] = place();
		movers.push(add(town, tower, stone[i % 4]!, [x, 0, z], [1, 1, 1]));
	}

	let batch: MeshBatch | null = null, detail = true, moving = true, time = 0, spent = 0, frames = 0, since = performance.now();
	const setBatched = (on: boolean): void => {
		batch?.dispose();
		batch = on ? batchMeshes(scene, renderer, town) : null;
	};
	stage.renderWith((_, aspect) => {
		// The stage's camera looks as far as a room; this one, over a town.
		far.setPosition(...(stage.camera.position as Vec3)).setQuaternion(...(stage.camera.quaternion as [number, number, number, number]));
		(far.attachment as { fovRad: number }).fovRad = fitFov(0.8, aspect);
		const from = performance.now();
		if (moving) movers.forEach((n, i) => n.setPosition(n.position[0], 0.25 + 0.25 * Math.sin(time * 1.5 + i), n.position[2]).setQuaternion(0, Math.sin(time * 0.4 + i), 0, Math.cos(time * 0.4 + i)));
		if (detail) lods.update(far);
		batch?.update(far, aspect);
		const stats = renderer.render(scene, far, aspect);
		spent += performance.now() - from;
		frames++;
		const now = performance.now();
		if (now - since > 500) {
			ui.status(`${count.toLocaleString('en')} objects · ${stats.drawCalls.toLocaleString('en')} draw calls · ${Math.round(stats.triangles / 1000).toLocaleString('en')}k triangles · ${(spent / frames).toFixed(1)} ms of script · ${Math.round((frames * 1000) / (now - since))} fps`);
			spent = frames = 0;
			since = now;
		}
	});
	stage.onFrame((dt) => void (time += dt));
	ui.choice(['Batched', 'One by one'], (i) => setBatched(i === 0));
	ui.button('Levels of detail', (b) => {
		b.setAttribute('aria-pressed', String((detail = !detail)));
		if (!detail) for (const e of lods.entries) e.levels.forEach((l, k) => (l.node.visible = k === 0)), (e.level = 0);
	}, true);
	ui.button('Towers move', (b) => b.setAttribute('aria-pressed', String((moving = !moving))), true);
	ui.info(
		`<p>Every house, roof, trunk, crown and tower is a <b>node of its own</b>, and every wall and roof has its own color. <code>batchMeshes()</code> draws them in a handful of draw calls: what shares a shape as instances, each in its own color, and the rest merged. Only what is in view is drawn. The nodes still move, hide and can be picked.</p>` +
			`<p>The tree crowns have <b>simpler versions</b>, which <code>addAutoLOD()</code> makes by itself, and <code>LODs</code> shows each where the difference can't be seen. Zoom in and out to see the triangles change.</p>`,
	);
	return {
		backendKind: stage.backendKind,
		dispose() {
			controls.dispose();
			batch?.dispose();
			stage.dispose();
		},
	};
}
