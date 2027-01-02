// The demo site's world route (/world/): physics with sound, paths over a navigation mesh, an arm that reaches by inverse
// kinematics, baked light, transparency without an order, and a compute shader.
import { SceneNode, pbrMaterial, type GeometryData, type MaterialData, type ResourceHandle } from '../src/core/index.ts';
import { createListener, type Listener } from '../src/audio/index.ts';
import { bakeLight, type Bake } from '../src/bake/index.ts';
import { canCompute, createCompute, verticesOf } from '../src/compute/index.ts';
import { dragNodes, pointerRay } from '../src/controls/index.ts';
import { createIK } from '../src/ik/index.ts';
import { quatFromAxisAngle, type Quat, type Vec3 } from '../src/math/index.ts';
import { buildNavMesh } from '../src/nav/index.ts';
import { around, ball, createPhysics, type Body } from '../src/physics/index.ts';
import { createBoxGeometry, createSphereGeometry, useOIT } from '../src/renderer/index.ts';
import { createCapsuleGeometry, createPlaneGeometry } from '../src/shapes/index.ts';
import { Raycaster, type RaycastHit } from '../src/spatial/index.ts';
import { createStage, type DemoUI } from './stage.ts';
import { cloths, crowds, driving, heap, jellies, liveLight, solids, type Kit } from './world-more.ts';

const turned = (axis: Vec3, a: number): Quat => quatFromAxisAngle([0, 0, 0, 1], axis, a);
/** A knock on wood: noise and a low note that die away. */
function knock(context: BaseAudioContext): AudioBuffer {
	const b = context.createBuffer(1, context.sampleRate * 0.25, context.sampleRate), d = b.getChannelData(0);
	for (let i = 0; i < d.length; i++) {
		const t = i / context.sampleRate;
		d[i] = (Math.sin(t * 2 * Math.PI * 170) * 0.7 + (Math.random() - 0.5) * Math.exp(-t * 120)) * Math.exp(-t * 28);
	}
	return b;
}

export async function mountWorldDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const stage = await createStage(canvas, preferred, { radius: 13, target: [0, 1.2, 0], theta: 0.5, phi: 1.15 }), { scene, renderer, camera } = stage;
	const paint = (name: string, baseColor: MaterialData['baseColor'], more: Partial<MaterialData> = {}): ResourceHandle<MaterialData> => stage.material(name, pbrMaterial({ baseColor, metallic: 0, roughness: 0.6, ...more }));
	const cube = stage.geometry('Cube', createBoxGeometry(1)), orb = stage.geometry('Orb', createSphereGeometry(0.5, 32, 20)), pill = stage.geometry('Pill', createCapsuleGeometry(0.25, 0.7));
	const paints = { crate: paint('Crate', [0.62, 0.38, 0.17, 1]), blue: paint('Blue', [0.1, 0.3, 0.75, 1]), iron: paint('Iron', [0.35, 0.37, 0.4, 1], { metallic: 0.9, roughness: 0.4 }), red: paint('Red', [0.75, 0.08, 0.05, 1]), green: paint('Green', [0.1, 0.55, 0.15, 1]), pale: paint('Pale', [0.78, 0.76, 0.72, 1]), gold: paint('Gold', [0.95, 0.65, 0.2, 1], { roughness: 0.35, metallic: 0.6 }) };
	const sky = scene.root.children.find((n) => n.name === 'Sky')!, floor = scene.root.children.find((n) => n.name === 'Floor')!;

	/** What the scene shown has made, taken away when another is picked. */
	let group = new SceneNode({ name: 'World' }), stop: (() => void)[] = [], frame: (dt: number) => void = () => {}, click: ((p: Vec3, node: SceneNode, way: Vec3) => void) | null = null, turn = 0;
	const mesh = (geometry: ResourceHandle<GeometryData>, material: ResourceHandle<MaterialData>, position: Vec3, scale: Vec3 = [1, 1, 1], quaternion: Quat = [0, 0, 0, 1], parent = group): SceneNode => {
		const n = new SceneNode({ position, scale, quaternion, attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true } });
		parent.add(n);
		return n;
	};
	const clear = (): void => {
		for (const s of stop.splice(0)) s();
		group.parent?.remove(group);
		group.dispose();
		scene.root.add((group = new SceneNode({ name: 'World' })));
		frame = () => {};
		click = null;
		turn++;
	};

	// One listener for as long as the page is open: sound starts with the first click, as browsers ask.
	let ears: Listener | null = null, wood: AudioBuffer | null = null;
	const crates = (): void => {
		const world = createPhysics();
		world.add(floor, { shape: around(floor), kind: 'fixed' });
		for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) {
			const crate = mesh(cube, (x + y) % 2 ? paints.crate : paints.blue, [(x - 2.5) * 0.82 + (y % 2) * 0.2, 0.4 + y * 0.8, 0], [0.8, 0.8, 0.8]);
			world.add(crate, { shape: around(crate), density: 300 });
		}
		// A wrecking ball on a rope.
		const hook = world.add(mesh(cube, paints.iron, [0, 8, 3], [0.3, 0.3, 0.3]), { shape: ball(0.15), kind: 'fixed' }), iron = world.add(mesh(orb, paints.iron, [0, 4.5, 8], [1.3, 1.3, 1.3]), { shape: ball(0.65), density: 4000 });
		world.join(hook, iron, { kind: 'rope', max: Math.hypot(3.5, 5) });
		const links = Array.from({ length: 12 }, () => mesh(orb, paints.pale, [0, 0, 0], [0.08, 0.08, 0.08])), thrown: Body[] = [];
		const quiet = new Map<SceneNode, number>();
		world.onTouch = (a, b, touch) => {
			const n = a.kind === 'moving' ? a.node : b.node, now = performance.now();
			if (!ears || !wood || touch.speed < 1.2 || now - (quiet.get(n) ?? 0) < 120) return;
			quiet.set(n, now);
			const s = ears.sound(n, wood, { volume: Math.min(1, touch.speed / 9), near: 4, speed: 0.8 + Math.random() * 0.5 });
			s.play();
			setTimeout(() => s.dispose(), 400);
		};
		click = (_p, _n, way) => {
			if (!ears) (ears = createListener(camera)), (wood = knock(ears.context));
			const from = [12, 13, 14].map((k) => camera.worldMatrix[k]!) as Vec3, b = world.add(mesh(orb, paints.red, from.map((v, k) => v + way[k]!) as Vec3, [0.5, 0.5, 0.5]), { shape: ball(0.25), density: 6000, bounce: 0.3, velocity: way.map((v) => v * 22) as Vec3 });
			thrown.push(b);
			if (thrown.length > 25) {
				const old = thrown.shift()!;
				old.remove();
				group.remove(old.node);
				old.node.dispose();
			}
		};
		frame = (dt) => {
			world.update(dt);
			ears?.update();
			const a = hook.node.position, b = iron.node.position;
			links.forEach((l, i) => l.setPosition(...(a.map((v, k) => v + ((b[k]! - v) * i) / links.length) as Vec3)));
		};
		ui.status('Click to throw a ball.');
	};

	const paths = (): void => {
		const wall = (x: number, z: number, w: number, d: number, h = 1.2): SceneNode => mesh(cube, paints.pale, [x, h / 2, z], [w, h, d]);
		wall(-3, -2, 0.4, 7), wall(1, 1.5, 0.4, 8), wall(4, -2, 4, 0.4), wall(-5, 3, 3, 0.4);
		// A ramp to a deck.
		mesh(cube, paints.blue, [-0.9, 0.52, -5.4], [2.6, 0.2, 2.2], turned([0, 0, 1], 0.42));
		mesh(cube, paints.blue, [2.1, 1.0, -5.4], [3.7, 0.2, 2.2]);
		const ground = new SceneNode();
		scene.root.add(ground);
		const nav = buildNavMesh(scene.root, { radius: 0.35, height: 1.2, step: 0.3, filter: (n) => !walkers.some((w) => w.node === n) && !n.name.startsWith('dot') });
		scene.root.remove(ground);
		walkers = Array.from({ length: 6 }, (_, i) => ({ node: mesh(pill, i ? paints.green : paints.red, nav.random([0, 0, 3])), way: [] as Vec3[] }));
		const dots = Array.from({ length: 24 }, () => mesh(orb, paints.gold, [0, -5, 0], [0.12, 0.12, 0.12]));
		const send = (w: (typeof walkers)[0], to: Vec3): void => {
			const path = nav.path(w.node.position.map((v, k) => v - (k === 1 ? 0.6 : 0)) as Vec3, to);
			w.way = path?.slice(1) ?? [];
			if (w === walkers[0]) dots.forEach((d, i) => d.setPosition(...(path?.[i] ? (path[i]!.map((v, k) => v + (k === 1 ? 0.08 : 0)) as Vec3) : ([0, -5, 0] as Vec3))));
		};
		for (const w of walkers) w.node.setPosition(w.node.position[0], w.node.position[1] + 0.6, w.node.position[2]);
		click = (p) => {
			const to = nav.nearest(p, 2);
			if (to) send(walkers[0]!, to);
		};
		send(walkers[0]!, nav.nearest([3.2, 1.2, -5.4], 2) ?? nav.random());
		frame = (dt) => {
			walkers.forEach((w, i) => {
				let left = dt * (i ? 1.6 : 2.6);
				const p = [...w.node.position] as Vec3;
				p[1] -= 0.6;
				while (left > 0 && w.way.length) {
					const to = w.way[0]!, d = Math.hypot(...to.map((v, k) => v - p[k]!)), s = Math.min(1, left / (d || 1));
					for (let k = 0; k < 3; k++) p[k]! += (to[k]! - p[k]!) * s;
					left -= d;
					if (s === 1) w.way.shift();
				}
				w.node.setPosition(p[0], p[1] + 0.6, p[2]);
				if (i && !w.way.length) send(w, nav.random([0, 0, 3]));
			});
		};
		ui.status('Click a place to send the red one there.');
	};
	let walkers: { node: SceneNode; way: Vec3[] }[] = [];

	const reach = (): void => {
		mesh(cube, paints.iron, [0, 0.25, 0], [1.2, 0.5, 1.2]);
		const base = new SceneNode({ position: [0, 0.5, 0] });
		group.add(base);
		let up = base;
		for (let i = 0; i < 4; i++) {
			const bone = new SceneNode({ position: [0, i ? 1.15 : 0, 0] });
			up.add(bone);
			mesh(orb, paints.iron, [0, 0, 0], [0.42, 0.42, 0.42], undefined, bone);
			mesh(cube, i % 2 ? paints.gold : paints.blue, [0, 0.57, 0], [0.24, 0.95, 0.24], undefined, bone);
			up = bone;
		}
		const tip = new SceneNode({ position: [0, 1.15, 0] });
		up.add(tip);
		mesh(orb, paints.red, [0, 0, 0], [0.3, 0.3, 0.3], undefined, tip);
		const target = mesh(orb, paints.green, [2, 2, 1.4], [0.5, 0.5, 0.5]), holder = new SceneNode();
		group.add(holder.add(target));
		const ik = createIK(tip, { bones: 4, pole: [0, 9, 0] });
		let held = false, t = 0;
		const drag = dragNodes(holder, camera, canvas, { onStart: () => (held = true) });
		stop.push(() => drag.dispose());
		frame = (dt) => {
			t += dt;
			if (!held) target.setPosition(2.4 * Math.cos(t * 0.8), 2 + Math.sin(t * 1.7), 2.4 * Math.sin(t * 0.8));
			target.setPosition(target.position[0], Math.max(0.3, target.position[1]), target.position[2]);
			const off = ik.solve([...target.position] as Vec3);
			ui.status(`Drag the green ball. ${off < 0.01 ? 'The arm reaches it.' : `It is ${off.toFixed(2)} out of reach.`}`);
		};
	};

	const light = (): void => {
		const wall = (p: Vec3, s: Vec3, m = paints.pale): SceneNode => mesh(cube, m, p, s);
		wall([0, 0.05, 0], [6, 0.1, 5]), wall([-3, 2, 0], [0.2, 4, 5], paints.red), wall([3, 2, 0], [0.2, 4, 5], paints.green), wall([0, 2, -2.5], [6, 4, 0.2]), wall([-1.3, 4, 0], [3.4, 0.2, 5]);
		wall([-1, 0.75, -0.8], [1.2, 1.4, 1.2]).setQuaternion(...turned([0, 1, 0], 0.4));
		wall([1.2, 0.45, 0.6], [0.8, 0.8, 0.8]).setQuaternion(...turned([0, 1, 0], -0.3));
		const mover = mesh(orb, paints.pale, [0, 2.4, 0.5], [0.7, 0.7, 0.7]);
		sky.visible = false;
		const own = turn, cancel = new AbortController();
		let bake: Bake | null = null, t = 0;
		stop.push(() => (cancel.abort(), bake?.dispose(), (sky.visible = true)));
		ui.status('Tracing light…');
		bakeLight(scene, renderer, { texels: 7, samples: 96, bounces: 4, sky: (d) => (d[1] > 0 ? [0.12, 0.16, 0.24] : [0.02, 0.02, 0.02]), filter: (n) => n !== mover, signal: cancel.signal, onProgress: (p) => own === turn && ui.status(`Tracing light… ${Math.round(p * 100)}%`) }).then(
			(b) => {
				if (own !== turn) return b.dispose();
				bake = b;
				b.probes([-2.4, 0.6, -1.9], [2.4, 3.4, 1.9], 1.2);
				ui.status(`Baked into one ${b.texture.width} × ${b.texture.height} light map. The ball is lit by probes.`);
			},
			(e: Error) => own === turn && ui.status(e.message),
		);
		frame = (dt) => {
			t += dt;
			mover.setPosition(2 * Math.sin(t * 0.7), 2.4 + 0.4 * Math.sin(t * 1.3), 0.6);
		};
	};

	const glass = (): void => {
		useOIT();
		stop.push(() => useOIT(false));
		const tints: [number, number, number][] = [[0.9, 0.1, 0.1], [0.1, 0.7, 0.2], [0.1, 0.3, 0.95]], stars: SceneNode[] = [];
		tints.forEach((c, i) => {
			const m = paint(`Glass ${i}`, [...c, 0.45], { alphaMode: 'blend', doubleSided: true, roughness: 0.3 });
			stars.push(mesh(cube, m, [0, 1.8, 0], [3.4, 3.4, 0.06], turned([0, 1, 0], (i * Math.PI) / 3)));
			mesh(orb, m, [3.6, 1.2 + i * 0.5, i * 0.45 - 0.5], [1.4, 1.4, 1.4]);
		});
		mesh(cube, paints.gold, [0, 1.2, 0], [0.7, 0.7, 0.7]);
		let t = 0;
		frame = (dt) => {
			t += dt * 0.4;
			stars.forEach((s, i) => s.setQuaternion(...turned([0, 1, 0], t + (i * Math.PI) / 3)));
		};
		ui.status('Panes that cross one another, blended without sorting.');
	};

	const waves = (): void => {
		if (!canCompute(renderer)) return ui.status('Compute shaders need WebGPU, which this page doesn’t have here.');
		const own = turn, n = 256, sheet = { ...createPlaneGeometry(10, 10, n - 1, n - 1) };
		(sheet as { bounds: GeometryData['bounds'] }).bounds = { min: [-6, -6, -2], max: [6, 6, 2] };
		const geometry = stage.geometry('Water', sheet), water = mesh(geometry, paint('Water', [0.05, 0.3, 0.45, 1], { roughness: 0.15, metallic: 0.3, doubleSided: true }), [0, 1, 0], undefined, turned([1, 0, 0], -Math.PI / 2));
		(water.attachment as { castShadow: boolean }).castShadow = false;
		let t = 0;
		void createCompute(renderer, {
			code: `fn height(p: vec2f) -> f32 { return 0.16 * sin(p.x * 1.7 + u.time * 1.6) + 0.1 * sin(p.y * 2.9 - u.time * 2.1 + p.x) + 0.3 * sin(length(p - u.stone.xy) * 6.0 - u.stone.z * 9.0) * exp(-length(p - u.stone.xy) * 0.9 - u.stone.z * 0.8); }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&water)) { return; }
  let p = vec2f(water[i].x, water[i].y);
  let e = 0.02;
  let h = height(p);
  let n = normalize(vec3f(h - height(p + vec2f(e, 0.0)), h - height(p + vec2f(0.0, e)), e));
  water[i].z = h; water[i].nx = n.x; water[i].ny = n.y; water[i].nz = n.z;
}`,
			buffers: { water: verticesOf(renderer, geometry) },
			uniforms: { time: 0, stone: [0, 0, 9] },
		}).then((c) => {
			if (own !== turn) return;
			let stone: Vec3 = [0, 0, 0];
			click = (p) => (stone = [p[0], -p[2], 0]);
			frame = (dt) => {
				t += dt;
				stone[2] += dt;
				c.run((n * n) / 64, 1, 1, { time: t, stone });
			};
			ui.status(`${(n * n).toLocaleString()} points moved on the GPU each frame. Click the water.`);
		}, (e: Error) => ui.status(e.message));
	};

	const more = (show: (kit: Kit) => void) => (): void => show({ stage, ui, floor, sky, cube, orb, pill, paints: paints as Kit['paints'], mesh, onFrame: (f) => (frame = f), onClick: (f) => (click = (p) => f(p)), onStop: (f) => stop.push(f) });
	const scenes = [crates, more(heap), more(driving), more(cloths), more(jellies), paths, more(crowds), reach, light, more(liveLight), more(solids), glass, waves], rays = new Raycaster();
	let current = 0;
	ui.choice(['Physics', 'Heap', 'Car', 'Cloth', 'Jelly', 'Paths', 'Crowd', 'Reach', 'Baked light', 'Live light', 'Solids', 'See-through', 'Compute'], (i) => (clear(), scenes[(current = i)]!()));
	ui.button('Again', () => (clear(), scenes[current]!()));
	let down: PointerEvent | null = null;
	const press = (e: PointerEvent): void => void (down = e.button === 0 ? e : null);
	const lift = (e: PointerEvent): void => {
		const d = down, hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 }, ray = pointerRay(camera, canvas, e.clientX, e.clientY);
		down = null;
		if (!d || !click || Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) > (e.pointerType === 'touch' ? 14 : 6)) return;
		const found = rays.raycastNodeFirst(scene.root, ray, hit);
		if (found || current === 0) click([...hit.point] as Vec3, hit.node ?? floor, [...ray.direction] as Vec3);
	};
	canvas.addEventListener('pointerdown', press);
	canvas.addEventListener('pointerup', lift);
	stage.onFrame((dt) => frame(dt));
	ui.info(
		'<p>Each of these is a module of its own, and an app carries only those it calls. <b>Physics</b> (<code>ather3d/physics</code>): boxes, balls, hulls and meshes, joints, a walker, <b>cars</b>, <b>cloth</b> and <b>jelly</b> (soft bodies), and a <b>heap</b> in a worker of its own; its knocks are heard from where they happen (<code>ather3d/audio</code>). <b>Paths</b> (<code>ather3d/nav</code>): a navigation mesh built from the scene, slopes and all, and a <b>crowd</b> on it that keeps out of its own way. <b>Reach</b> (<code>ather3d/ik</code>): inverse kinematics for limbs and chains.</p>' +
			'<p><b>Baked light</b> (<code>ather3d/bake</code>): light that bounces, traced once into a light map and probes; <b>live light</b> follows the lamp. <b>Solids</b> (<code>ather3d/solids</code>): joined, and cut from one another. <b>See-through</b>: <code>useOIT()</code> blends in any order. <b>Compute</b> (<code>ather3d/compute</code>): WGSL of your own over a mesh’s vertices, on WebGPU.</p>',
	);
	return {
		backendKind: stage.backendKind,
		dispose() {
			clear();
			canvas.removeEventListener('pointerdown', press);
			canvas.removeEventListener('pointerup', lift);
			ears?.dispose();
			stage.dispose();
		},
	};
}
