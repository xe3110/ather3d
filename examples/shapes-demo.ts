// The demo site's shapes route (/shapes/): the basic shapes, dragged about with dragNodes(), under a camera that
// orbits (OrbitController with panZoom()), slides over the ground as a map does, or walks (FlyController).
import { SceneNode, pbrMaterial, type GeometryData, type MaterialData, type ResourceHandle } from '../src/core/index.ts';
import { uploadTexture } from '../src/renderer/index.ts';
import { createCapsuleGeometry, createConeGeometry, createCylinderGeometry, createDiscGeometry, createDodecahedronGeometry, createIcosahedronGeometry, createLatheGeometry, createOctahedronGeometry, createPlaneGeometry, createTetrahedronGeometry, createTorusGeometry } from '../src/shapes/index.ts';
import { FlyController, TransformGizmo, dragNodes, panZoom, pointerRay, type GizmoMode } from '../src/controls/index.ts';
import { buildOBJ } from '../src/obj/index.ts';
import { parseSTL } from '../src/stl/index.ts';
import { Raycaster, type RaycastHit } from '../src/spatial/index.ts';
import { createStage, type DemoUI } from './stage.ts';

/** A numbered grid that shows how a texture lies on a shape: right way up, and not mirrored. */
function gridTexture(size = 512): { width: number; height: number; format: 'rgba8unorm-srgb'; data: Uint8Array; generateMipmaps: boolean } {
	const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
	const g = c.getContext('2d')!, n = 4, cell = size / n;
	g.font = `600 ${cell * 0.42}px system-ui, sans-serif`;
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	for (let y = 0; y < n; y++) {
		for (let x = 0; x < n; x++) {
			g.fillStyle = (x + y) % 2 ? '#e9e4d8' : '#cf5b3c';
			g.fillRect(x * cell, y * cell, cell, cell);
			g.fillStyle = (x + y) % 2 ? '#3a3f4a' : '#fff6ea';
			g.fillText('ABCD'[y]! + (x + 1), (x + 0.5) * cell, (y + 0.54) * cell);
		}
	}
	return { width: size, height: size, format: 'rgba8unorm-srgb', data: new Uint8Array(g.getImageData(0, 0, size, size).data.buffer), generateMipmaps: true };
}

export async function mountShapesDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const stage = await createStage(canvas, preferred, { radius: 11.5, target: [0, 0.9, 0.5], theta: 0.25, phi: 1.1 }, { pan: false });
	const { scene, orbit } = stage;
	const grid = uploadTexture(scene, stage.renderer, 'Grid', gridTexture());
	stage.keep(() => grid.release());
	const paint = (name: string, data: Partial<MaterialData>): ResourceHandle<MaterialData> => stage.material(name, pbrMaterial({ roughness: 0.45, ...data }));
	const materials = {
		grid: paint('Grid', { baseColorTexture: grid, doubleSided: true }),
		clay: paint('Clay', { baseColor: [0.62, 0.2, 0.09, 1], roughness: 0.7 }),
		brass: paint('Brass', { baseColor: [0.83, 0.6, 0.25, 1], metallic: 0.9, roughness: 0.32 }),
		sea: paint('Sea', { baseColor: [0.05, 0.3, 0.42, 1], roughness: 0.25 }),
	};

	/** A vase: up the outside, over the rim and down the inside. Gentle bends are smoothed, the rim and foot stay sharp. */
	const vase: Array<[number, number]> = [[0, 0], [0.34, 0]];
	const outline = (t: number) => 0.34 + 0.24 * Math.sin(t * 2.6) - 0.12 * t + 0.16 * t ** 6;
	for (let i = 1; i <= 24; i++) vase.push([outline(i / 24), (i / 24) * 1.5]);
	for (let i = 24; i >= 2; i--) vase.push([outline(i / 24) - 0.05, (i / 24) * 1.5]);
	vase.push([0, 0.12]);
	/** A wheel's section, a closed outline. */
	const wheel: Array<[number, number]> = [[0.3, -0.2], [0.72, -0.12], [0.8, -0.22], [0.9, -0.16], [0.9, 0.16], [0.8, 0.22], [0.72, 0.12], [0.3, 0.2], [0.3, -0.2]];

	const shapes: Array<[name: string, geometry: GeometryData, material: keyof typeof materials, x: number, y: number, z: number]> = [
		['Plane', createPlaneGeometry(1.4, 1.4), 'grid', -3.6, 0.7, -1.4],
		['Disc', createDiscGeometry(0.7), 'grid', -1.8, 0.7, -1.4],
		['Cylinder', createCylinderGeometry(0.5, 0.5, 1.4), 'grid', 0, 0.7, -1.4],
		['Cone', createConeGeometry(0.65, 1.5), 'clay', 1.8, 0.75, -1.4],
		['Capsule', createCapsuleGeometry(0.42, 0.7), 'grid', 3.6, 0.77, -1.4],
		['Torus', createTorusGeometry(0.55, 0.2), 'brass', -2.7, 0.75, 1],
		['Vase (a turned profile)', createLatheGeometry(vase), 'sea', -0.9, 0, 1],
		['Wheel (a closed profile)', createLatheGeometry(wheel), 'brass', 0.9, 0.22, 1],
		['Cut cylinder', createCylinderGeometry(0.35, 0.65, 0.9, 6), 'clay', 2.7, 0.45, 1],
		['Tetrahedron', createTetrahedronGeometry(0.75), 'sea', -2.7, 0.75, 3.2],
		['Octahedron', createOctahedronGeometry(0.7), 'clay', -0.9, 0.7, 3.2],
		['Dodecahedron', createDodecahedronGeometry(0.65), 'brass', 0.9, 0.65, 3.2],
		['Icosahedron', createIcosahedronGeometry(0.65), 'sea', 2.7, 0.65, 3.2],
	];
	const group = new SceneNode({ name: 'Shapes' });
	scene.root.add(group);
	for (const [name, geometry, material, x, y, z] of shapes)
		group.add(new SceneNode({ name, position: [x, y, z], attachment: { kind: 'mesh', geometry: stage.geometry(name, geometry), material: materials[material], castShadow: true, receiveShadow: true } }));

	const walker = new SceneNode({ name: 'Walker', attachment: { kind: 'camera', fovRad: 1, near: 0.05, far: 100, reverseZ: true } });
	scene.root.add(walker);
	/** Opens a model of the visitor's own, as wide as the shapes, in the middle. */
	const open = async (file: File): Promise<void> => {
		let node: SceneNode;
		try {
			if (/\.obj$/i.test(file.name)) {
				const model = await buildOBJ(await file.text(), new URL(encodeURIComponent(file.name), document.baseURI).href, scene, stage.renderer, { onWarning: () => {} });
				stage.keep(() => model.dispose());
				node = model.root;
			} else {
				const geometry = parseSTL(await file.arrayBuffer());
				node = new SceneNode({ attachment: { kind: 'mesh', geometry: stage.geometry(file.name, geometry), material: geometry.colors ? paint('STL', { vertexColors: true }) : materials.clay, castShadow: true, receiveShadow: true } });
			}
		} catch (error) {
			return ui.status(error instanceof Error ? error.message : String(error));
		}
		const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
		for (const n of [node, ...node.children]) if (n.attachment?.kind === 'mesh') n.attachment.geometry.value.bounds.min.forEach((v, k) => ((min[k] = Math.min(min[k]!, v)), (max[k] = Math.max(max[k]!, (n.attachment as { geometry: ResourceHandle<GeometryData> }).geometry.value.bounds.max[k]!))));
		const s = 1.8 / (Math.max(...max.map((v, k) => v - min[k]!)) || 1);
		// The model hangs in a group that stands on the floor, so that it turns about its middle.
		const holder = new SceneNode({ name: file.name, position: [0, ((max[1]! - min[1]!) / 2) * s, 5.4] });
		node.setScale(s, s, s).setPosition(...(min.map((v, k) => (-(v + max[k]!) / 2) * s) as [number, number, number]));
		group.add(holder.add(node));
		ui.status(`Opened ${file.name}`);
	};
	const help = ['Drag a shape to move it. Right-drag or two fingers to pan, scroll or pinch to zoom.', 'Drag a shape, or the floor to slide the map. Right-drag to turn it.', 'Click a shape, then drag its handles. Esc puts it back.', matchMedia('(pointer: coarse)').matches ? 'Drag to look round, and walk with the arrows.' : 'Drag to look round. W A S D or the arrow keys walk, and Shift runs.'];
	let active: Array<{ dispose(): void }> = [], fly: FlyController | null = null, gizmo: TransformGizmo | null = null, kept = { theta: orbit.theta, phi: orbit.phi };
	const stop = (): void => {
		for (const c of active) c.dispose();
		active = [];
		// The orbit heard the walker's drags too.
		if (fly) Object.assign(orbit, kept);
		fly = gizmo = null;
	};
	let handles: GizmoMode = 'move';
	ui.choice(['Orbit', 'Map', 'Handles', 'Walk'], (mode) => {
		stop();
		if (mode === 2) {
			const g = (gizmo = new TransformGizmo(scene, stage.renderer, stage.camera, canvas, { onChange: (n) => ui.status(`${n.name}: at ${n.position.map((v) => v.toFixed(2)).join(', ')}, scale ${n.scale.map((v) => v.toFixed(2)).join(', ')}`) }));
			const raycaster = new Raycaster();
			const click = (e: PointerEvent): void => {
				const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
				if (e.button || !raycaster.raycastNodeFirst(group, pointerRay(stage.camera, canvas, e.clientX, e.clientY), hit)) return;
				let node = hit.node!;
				while (node.parent && node.parent !== group) node = node.parent;
				g.target = node;
				ui.status(`Handles on: ${node.name}`);
			};
			const key = (e: KeyboardEvent): void => void (e.key === 'Escape' && g.cancel());
			canvas.addEventListener('pointerdown', click);
			window.addEventListener('keydown', key);
			g.target = group.children[4]!;
			g.mode = handles;
			active = [{ dispose: () => (canvas.removeEventListener('pointerdown', click), window.removeEventListener('keydown', key)) }, g, panZoom(orbit, canvas)];
		} else if (mode === 3) {
			kept = { theta: orbit.theta, phi: orbit.phi };
			walker.setPosition(0, 1.5, 7.6);
			const walk = (fly = new FlyController(walker, canvas, { ground: true }));
			active = [walk, { dispose: ui.pad((x, y) => void ((walk.push[0] = x), (walk.push[2] = -y))) }];
		} else {
			active = [
				dragNodes(group, stage.camera, canvas, {
					ground: true,
					onStart: (node) => ui.status(`Moving: ${node.name}`),
					onMove: (_, p) => { for (const i of [0, 2]) p[i] = Math.max(-7, Math.min(7, p[i]!)); },
					onEnd: () => ui.status(help[mode]!),
				}),
				panZoom(orbit, canvas, mode === 1 ? { ground: true, swap: true } : {}),
			];
		}
		stage.view(fly ? walker : null);
		ui.status(help[mode]!);
	});
	ui.row();
	for (const mode of ['move', 'turn', 'scale'] as const)
		ui.button(mode[0]!.toUpperCase() + mode.slice(1), () => {
			handles = mode;
			if (gizmo) gizmo.mode = mode;
			else ui.status('Choose Handles first.');
		});
	const picker = Object.assign(document.createElement('input'), { type: 'file', accept: '.obj,.stl' });
	picker.onchange = () => void (picker.files?.[0] && open(picker.files[0]));
	ui.button('Open OBJ or STL…', () => picker.click());
	const over = (e: DragEvent): void => e.preventDefault();
	const drop = (e: DragEvent): void => {
		e.preventDefault();
		if (e.dataTransfer?.files[0]) void open(e.dataTransfer.files[0]);
	};
	canvas.addEventListener('dragover', over);
	canvas.addEventListener('drop', drop);
	stage.keep(() => (canvas.removeEventListener('dragover', over), canvas.removeEventListener('drop', drop)));
	stage.onFrame((dt) => fly?.update(dt));
	stage.onPose(() => {
		// After the orbit moves the camera, the handles keep their size.
		gizmo?.update();
	});
	ui.info(
		`<p>Every <b>shape</b> is a function of its own in <code>ather3d/shapes</code>, so an app carries only the ones it calls. The lettered grid shows how images lie on them: upright, and joined without a gap.</p>` +
			`<p>The <b>vase</b> and the <b>wheel</b> are profiles turned round an axis by <code>createLatheGeometry()</code>, which smooths gentle bends and keeps sharp corners sharp.</p>` +
			`<p><b>Controls</b> come from <code>ather3d/controls</code>: <code>dragNodes()</code> moves the shapes, <code>panZoom()</code> adds panning and pinching to the orbit, <code>TransformGizmo</code> puts handles on one, and <code>FlyController</code> walks. Your own OBJ and STL files open here too, and stay on this device.</p>`,
	);
	return {
		backendKind: stage.backendKind,
		dispose() {
			stop();
			stage.dispose();
		},
	};
}
