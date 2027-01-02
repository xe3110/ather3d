// More of the world route (/world/): a car, cloth, a crowd, light that bounces live, and solids cut from one another.
import { SceneNode, pbrMaterial, type GeometryData, type MaterialData, type ResourceHandle } from '../src/core/index.ts';
import { createLiveLight, type LiveLight } from '../src/bake/live.ts';
import { quatFromAxisAngle, type Quat, type Vec3 } from '../src/math/index.ts';
import { buildNavMesh, createCrowd } from '../src/nav/index.ts';
import { around, ball, box, createCar, createCloth, createPhysics, createRemotePhysics, createSoftBody, mesh as triangles } from '../src/physics/index.ts';
import { createBoxGeometry, createSphereGeometry } from '../src/renderer/index.ts';
import { createCylinderGeometry, createDodecahedronGeometry, createIcosahedronGeometry, createOctahedronGeometry, createTorusGeometry } from '../src/shapes/index.ts';
import { cutSolid, halves, joinSolids } from '../src/solids/index.ts';
import type { createStage, DemoUI } from './stage.ts';

type Handle<T> = ResourceHandle<T>;
export interface Kit {
	readonly stage: Awaited<ReturnType<typeof createStage>>;
	readonly ui: DemoUI;
	readonly floor: SceneNode;
	readonly sky: SceneNode;
	readonly cube: Handle<GeometryData>;
	readonly orb: Handle<GeometryData>;
	readonly pill: Handle<GeometryData>;
	readonly paints: Readonly<Record<'crate' | 'blue' | 'iron' | 'red' | 'green' | 'pale' | 'gold', Handle<MaterialData>>>;
	mesh(geometry: Handle<GeometryData>, material: Handle<MaterialData>, position: Vec3, scale?: Vec3, quaternion?: Quat, parent?: SceneNode): SceneNode;
	onFrame(fn: (dt: number) => void): void;
	onClick(fn: (p: Vec3) => void): void;
	onStop(fn: () => void): void;
}
const turned = (axis: Vec3, a: number): Quat => quatFromAxisAngle([0, 0, 0, 1], axis, a);

export function driving({ stage, ui, floor, cube, paints, mesh, onFrame, onStop }: Kit): void {
	const world = createPhysics(), { orbit } = stage;
	const fixed = (p: Vec3, s: Vec3, q?: Quat): void => {
		const n = mesh(cube, paints.pale, p, s, q);
		world.add(n, { shape: box(s), kind: 'fixed' });
	};
	// More room than the stage has.
	fixed([0, -0.1, 0], [60, 0.2, 60]);
	floor.visible = false;
	onStop(() => (floor.visible = true));
	fixed([4.5, 0.3, 1], [2.4, 0.2, 3.4], turned([1, 0, 0], -0.22));
	for (let i = 0; i < 15; i++) {
		const c = mesh(cube, i % 2 ? paints.crate : paints.blue, [-4 + (i % 5) * 0.62, 0.3 + Math.floor(i / 5) * 0.6, -4], [0.6, 0.6, 0.6]);
		world.add(c, { shape: around(c), density: 60 });
	}
	const hull = mesh(cube, paints.red, [0, 0.8, 3], [1, 1, 1]), tire = stage.geometry('Tire', createCylinderGeometry(0.24, 0.24, 0.16, 24));
	hull.attach({ ...hull.attachment!, kind: 'mesh', geometry: stage.geometry('Body', joinSolids(new SceneNode({ scale: [0.9, 0.24, 1.9], attachment: hull.attachment! as never }), new SceneNode({ position: [0, 0.2, -0.15], scale: [0.7, 0.3, 0.9], attachment: hull.attachment! as never }))) } as never);
	// joinSolids() answers in the first one's space: a unit box, scaled here.
	hull.setScale(0.9, 0.24, 1.9);
	const body = new SceneNode({ position: [0, 0.8, 3], quaternion: turned([0, 1, 0], Math.PI) });
	hull.parent!.add(body);
	body.add(hull), hull.setPosition(0, 0, 0);
	const wheels = ([[0.45, 0.62], [-0.45, 0.62], [0.45, -0.62], [-0.45, -0.62]] as const).map(([x, z], i) => {
		const node = new SceneNode();
		mesh(tire, paints.iron, [0, 0, 0], [1, 1, 1], turned([0, 0, 1], Math.PI / 2), node);
		mesh(cube, paints.pale, [0, 0, 0], [0.18, 0.06, 0.34], undefined, node);
		body.add(node);
		return { at: [x, -0.02, z] as Vec3, radius: 0.24, steers: i < 2, drives: true, node };
	});
	const car = createCar(world, world.add(body, { shape: box([0.9, 0.24, 1.9]), mass: 120, spinDrag: 0.8 }), { wheels, travel: 0.18, swings: 2.4, power: 5 });
	const keys = new Set<string>(), press = (e: KeyboardEvent): void => {
		if (!/^(Arrow|Key[WASD]$|Space$)/.test(e.code) || (e.target as HTMLElement).matches?.('input, select, textarea')) return;
		e.preventDefault();
		if (e.type === 'keydown') keys.add(e.code);
		else keys.delete(e.code);
	};
	for (const t of ['keydown', 'keyup'] as const) window.addEventListener(t, press);
	const home = [...orbit.target] as Vec3, arrows = [['ArrowLeft', 'ArrowRight'], ['ArrowDown', 'ArrowUp']] as const;
	onStop(ui.pad((...to) => to.forEach((v, k) => arrows[k]!.forEach((key, i) => (v === (i ? 1 : -1) ? keys.add(key) : keys.delete(key))))));
	onStop(() => {
		for (const t of ['keydown', 'keyup'] as const) window.removeEventListener(t, press);
		for (let k = 0; k < 3; k++) orbit.target[k] = home[k]!;
		body.remove(hull);
	});
	const down = (...k: string[]): number => +k.some((c) => keys.has(c));
	let t = 0, driven = false, over = 0;
	onFrame((dt) => {
		t += dt;
		driven ||= keys.size > 0;
		// It goes round by itself until someone takes the wheel.
		car.drive(driven ? { throttle: down('ArrowUp', 'KeyW') - down('ArrowDown', 'KeyS'), steer: down('ArrowLeft', 'KeyA') - down('ArrowRight', 'KeyD'), brake: down('Space') } : { throttle: t < 0.6 ? 0 : car.speed < 3 ? 0.5 : 0, steer: 0.75 }, dt);
		world.update(dt);
		for (let k = 0; k < 3; k++) orbit.target[k]! += (body.position[k]! - orbit.target[k]!) * Math.min(1, dt * 3);
		// Back on its wheels, if it fell over or off.
		const q = body.quaternion;
		over = 1 - 2 * (q[0] ** 2 + q[2] ** 2) < 0.3 ? over + dt : 0;
		if (over > 2 || body.position[1] < -5) (over = 0), car.body.place([0, 1, 3], turned([0, 1, 0], Math.PI));
		ui.status(`${matchMedia('(pointer: coarse)').matches ? 'Drive with the arrows on the scene.' : 'Drive with the arrow keys or WASD, brake with the space bar.'} ${Math.abs(car.speed * 3.6).toFixed(0)} km/h`);
	});
}

export function cloths({ stage: { scene, renderer, material, geometry }, ui, floor, cube, orb, paints, mesh, onFrame, onStop, onClick }: Kit): void {
	const world = createPhysics();
	world.add(floor, { shape: around(floor), kind: 'fixed' });
	const sheet = material('Sheet', pbrMaterial({ baseColor: [0.75, 0.1, 0.12, 1], metallic: 0, roughness: 0.85, doubleSided: true })), flagged = material('Flag', pbrMaterial({ baseColor: [0.12, 0.3, 0.75, 1], metallic: 0, roughness: 0.8, doubleSided: true }));
	const big = mesh(orb, paints.pale, [-1.8, 1, 0.4], [2, 2, 2]);
	world.add(big, { shape: ball(1), kind: 'fixed' });
	const ring = createTorusGeometry(0.72, 0.2, 20, 40), stand = mesh(geometry('Ring', ring), paints.gold, [0.6, 0.92, 0.6]);
	world.add(stand, { shape: triangles(ring), kind: 'fixed' });
	mesh(cube, paints.iron, [2.6, 2, -1.6], [0.08, 4, 0.08]);
	const drape = createCloth(scene, renderer, { shape: (u, v) => [-3.4 + u * 5, 2.8, -1.1 + v * 3.2], across: 44, down: 28, world }), flag = createCloth(scene, renderer, { shape: (u, v) => [2.65 + u * 2.4, 3.9 - v * 1.5, -1.6 + u * 0.1], across: 24, down: 15, wind: [5, 0, 1.5], stiffness: 0.05 });
	for (let i = 0; i <= 15; i++) flag.pin(0, i / 15);
	for (const [c, m] of [[drape, sheet], [flag, flagged]] as const) mesh(c.geometry, m, [0, 0, 0]), onStop(() => c.dispose());
	onClick((p) => {
		const n = mesh(orb, paints.gold, [p[0], 4.5, p[2]], [0.5, 0.5, 0.5]), b = world.add(n, { shape: ball(0.25), density: 300 });
		setTimeout(() => b.remove(), 12000);
	});
	let t = 0;
	onFrame((dt) => {
		t += dt;
		flag.wind[0] = 5 + 2 * Math.sin(t * 1.1), (flag.wind[2] = 2.5 * Math.sin(t * 0.7));
		world.update(dt), drape.update(dt), flag.update(dt);
	});
	ui.status('Cloth over a ball and a ring of triangles, which keeps out of its own folds, and a flag. Click to drop a ball.');
}

export function jellies({ stage: { scene, renderer, material }, ui, floor, cube, paints, mesh, onFrame, onStop, onClick }: Kit): void {
	const world = createPhysics();
	world.add(floor, { shape: around(floor), kind: 'fixed' });
	for (let i = 0; i < 4; i++) {
		const s: Vec3 = [1.2, 0.5 * (4 - i), 3.6];
		world.add(mesh(cube, paints.pale, [3.4 - i * 1.2, s[1] / 2, 0], s), { shape: box(s), kind: 'fixed' });
	}
	const mass = 5, soft = ([[createIcosahedronGeometry(0.62, 5), [0.85, 0.08, 0.15, 1], 0], [createOctahedronGeometry(0.75, 5), [0.1, 0.55, 0.2, 1], 1.1], [createDodecahedronGeometry(0.66, 3), [0.95, 0.55, 0.05, 1], -1.1]] as const).map(([geometry, baseColor, z], i) => {
		const from = new SceneNode({ position: [3.2, 3.4 + i * 0.7, z], quaternion: turned([0.5, 0.2, 0.84], i) });
		from.updateWorldMatrices();
		const body = createSoftBody(scene, renderer, { geometry, matrix: from.worldMatrix, world, mass, stiffness: 0.06 });
		mesh(body.geometry, material(`Jelly ${i}`, pbrMaterial({ baseColor: [...baseColor], metallic: 0, roughness: 0.18 })), [0, 0, 0]);
		onStop(() => body.dispose());
		body.push([-mass * 1.6, 0, 0]);
		return body;
	});
	onClick((p) => {
		// What is near is thrown up, and away from there.
		for (const b of soft) {
			const x = b.center[0] - p[0], z = b.center[2] - p[2], near = Math.max(0, 1 - Math.hypot(x, z) / 3);
			if (near) b.push([mass * x * near * 2, mass * 6 * near, mass * z * near * 2]);
		}
	});
	onFrame((dt) => {
		world.update(dt);
		for (const b of soft) b.update(dt);
	});
	ui.status('Soft bodies roll down the steps. Click near one to throw it up.');
}

export function crowds({ stage: { scene }, ui, cube, pill, paints, mesh, onFrame, onClick }: Kit): void {
	const wall = (x: number, z: number, w: number, d: number): SceneNode => mesh(cube, paints.pale, [x, 0.6, z], [w, 1.2, d]);
	wall(0, -4, 0.4, 5), wall(0, 4, 0.4, 5), wall(-3, 0, 0.8, 0.8), wall(3, 0.8, 0.8, 0.8);
	const nav = buildNavMesh(scene.root, { radius: 0.28, height: 1.2 }), crowd = createCrowd(nav, { radius: 0.27, speed: 1.4 });
	const all = Array.from({ length: 60 }, (_, i) => {
		const side = i % 2 ? 1 : -1, m = crowd.add([side * (3.5 + (i % 5) * 0.62), 0, (Math.floor(i / 10) - 2.5) * 1.1], { speed: 1.2 + (i % 7) * 0.09 });
		m.go([-m.position[0], 0, m.position[2]]);
		return { m, node: mesh(pill, i % 2 ? paints.blue : paints.gold, [0, 0, 0]), rest: 0 };
	});
	onClick((p) => all.forEach(({ m }) => m.go(p)));
	onFrame((dt) => {
		crowd.update(dt);
		for (const a of all) {
			const { position: p, going } = a.m;
			a.node.setPosition(p[0], p[1] + 0.6, p[2]);
			a.rest = going ? 0 : a.rest + dt;
			if (a.rest > 2) (a.rest = 0), a.m.go([-p[0] || 4, 0, Math.max(-5, Math.min(5, p[2] + Math.random() * 2 - 1))]);
		}
	});
	ui.status('Two groups of 30 pass one another through a gap. Click to call them all.');
}

export function liveLight({ stage: { scene, renderer }, ui, sky, cube, orb, paints, mesh, onFrame, onStop }: Kit): void {
	const wall = (p: Vec3, s: Vec3, m = paints.pale): SceneNode => mesh(cube, m, p, s);
	wall([0, 0.05, 0], [6, 0.1, 5]), wall([-3.1, 2, 0], [0.06, 4, 5], paints.red), wall([3.1, 2, 0], [0.06, 4, 5], paints.green), wall([0, 2, -2.6], [6.2, 4, 0.06]), wall([0, 4.03, 0], [6.2, 0.06, 5]);
	wall([-1, 0.85, -0.9], [1.2, 1.5, 1.2]).setQuaternion(...turned([0, 1, 0], 0.4));
	const mover = mesh(orb, paints.gold, [0, 1, 1], [0.9, 0.9, 0.9]), sun = scene.root.children.find((n) => n.attachment?.kind === 'directional-light');
	const lamp = new SceneNode({ position: [0, 3, 0], attachment: { kind: 'spot-light', color: [1, 0.93, 0.82], intensity: 55, angle: 0.6, penumbra: 0.5, castShadow: true, target: [0, 0, 0] } });
	mover.parent!.add(lamp);
	sky.visible = false;
	if (sun) sun.visible = false;
	// So dim that only what bounces shows: an ambient light, even a black one, takes the place of the renderer's own.
	mover.parent!.add(new SceneNode({ attachment: { kind: 'ambient-light', color: [0, 0, 0], intensity: 1 } }));
	const make = (): LiveLight => createLiveLight(scene, renderer, { min: [-2.8, 0.25, -2.3], max: [2.8, 3.9, 2.4], spacing: 0.7, rays: 160, budget: 3, moves: (n) => n === mover });
	let live: LiveLight | null = make();
	onStop(() => (live?.dispose(), (sky.visible = true), sun && (sun.visible = true)));
	let t = 0, on = true, took = 0;
	const b = ui.button('Bounced light on or off', () => (on = !on));
	onStop(() => b.remove());
	onFrame((dt) => {
		t += dt;
		const x = 2.6 * Math.sin(t * 0.6);
		// The lamp turns from the red wall to the green one.
		lamp.attach({ ...(lamp.attachment as Extract<typeof lamp.attachment, { kind: 'spot-light' }>), target: [x * 1.2, 1.2, -0.3] });
		mover.setPosition(1.5 * Math.cos(t * 0.5), 0.6, 1.4);
		if (on && !live) live = make();
		if (!on && live) live.dispose(), (live = null);
		const a = performance.now();
		live?.update();
		took += (performance.now() - a - took) * 0.05;
		ui.status(live ? `One lamp, swinging; the rest is light that bounced, from ${live.probes} probes: ${took.toFixed(1)} ms a frame.` : 'The lamp’s own light alone.');
	});
}

/** Two thousand things in a heap, worked out in a worker: the page only draws them. */
export function heap({ stage: { orbit }, ui, floor, cube, orb, paints, mesh, onFrame, onStop, onClick }: Kit): void {
	const worker = new Worker(new URL('./physics-worker.js', import.meta.url), { type: 'module' }), world = createRemotePhysics(worker), looks = [paints.crate, paints.blue, paints.red, paints.green, paints.gold], radius = orbit.radius;
	onStop(() => (world.dispose(), worker.terminate(), (orbit.radius = radius)));
	orbit.radius = 15;
	world.add(floor, { shape: around(floor), kind: 'fixed' });
	for (const [x, z, w, d] of [[-4.6, 0, 0.3, 9], [4.6, 0, 0.3, 9], [0, -4.6, 9.5, 0.3]] as const) {
		const n = mesh(cube, paints.pale, [x, 1.2, z], [w, 2.4, d]);
		world.add(n, { shape: around(n), kind: 'fixed' });
	}
	for (let i = 0; i < 2000; i++) {
		const at: Vec3 = [((i % 15) - 7) * 0.5 + Math.random() * 0.1, 1 + Math.floor(i / 225) * 0.55, ((Math.floor(i / 15) % 15) - 7) * 0.5 + Math.random() * 0.1], round = i % 2 === 1, n = mesh(round ? orb : cube, looks[i % 5]!, at, [0.36, 0.36, 0.36]);
		world.add(n, { shape: round ? ball(0.18) : around(n), density: 300 });
	}
	onClick((p) => {
		const n = mesh(orb, paints.iron, [p[0], 9, p[2]], [1.6, 1.6, 1.6]);
		world.add(n, { shape: ball(0.8), density: 1500 }).push([0, -12000, 0]);
	});
	let took = 0;
	onFrame((dt) => {
		const a = performance.now();
		world.update(dt);
		took += (performance.now() - a - took) * 0.05;
		ui.status(`2,000 bodies: ${took.toFixed(1)} ms a frame here, and ${world.ms.toFixed(0)} ms at a time in a worker. Click to drop a ball.`);
	});
}

export function solids({ stage, ui, cube, paints, mesh, onFrame }: Kit): void {
	const block = { ...createBoxGeometry(2) }, rod = createCylinderGeometry(0.62, 0.62, 3, 64), orbit = createSphereGeometry(1.32, 64, 40), s = Math.SQRT1_2;
	const source = (g: GeometryData, position: Vec3 = [0, 0, 0], quaternion: Quat = [0, 0, 0, 1]): SceneNode => new SceneNode({ position, quaternion, attachment: { kind: 'mesh', geometry: stage.geometry('Part', g), material: paints.pale, castShadow: false, receiveShadow: false } });
	const start = performance.now(), body = source(block), rounded = [source(rod), source(rod, [0, 0, 0], [s, 0, 0, s]), source(rod, [0, 0, 0], [0, 0, s, s])];
	const dice = cutSolid(source(block), source(createSphereGeometry(0.28, 24, 16), [0, 1.05, 0]), ...([[-1, -1], [1, 1], [-1, 1], [1, -1], [0, 0]] as const).map(([a, b]) => source(createSphereGeometry(0.2, 24, 16), [a * 0.55, b * 0.55, 1.03])));
	const [shell, holes] = halves(cutSolid(body, ...rounded)), [skin, dents] = halves(dice), both = joinSolids(source(block, [0, 0, 0]), source(orbit, [0.9, 0.9, 0.9])), ms = performance.now() - start;
	let angle = 0;
	const spin: SceneNode[] = [], put = (parts: readonly (readonly [GeometryData, Handle<MaterialData>])[], x: number): void => {
		const n = new SceneNode({ position: [x, 1.7, 0] });
		mesh(cube, paints.iron, [x, 0.1, 0], [2.2, 0.2, 2.2]).parent!.add(n);
		for (const [g, m] of parts) mesh(stage.geometry('Solid', g), m, [0, 0, 0], [0.8, 0.8, 0.8], undefined, n);
		spin.push(n);
	};
	put([[shell, paints.blue], [holes, paints.gold]], -3.4), put([[skin, paints.pale], [dents, paints.red]], 0), put([[both, paints.green]], 3.4);
	onFrame((dt) => spin.forEach((n) => (n.setQuaternion(...quatFromAxisAngle([0, 0, 0, 1], [0.3, 0.95, 0], (angle += dt * 0.2))))));
	ui.status(`Drilled three ways, dented, and joined with a ball: made in ${ms.toFixed(0)} ms, with no gaps.`);
}
