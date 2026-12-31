import assert from 'node:assert/strict';
import test from 'node:test';
import { SceneGraph, SceneNode, pbrMaterial } from '../src/core/index.ts';
import { exportGLB } from '../src/gltf/export.ts';
import { loadGLB } from '../src/gltf/index.ts';
import { HeadlessMockBackend } from '../src/hal/index.ts';
import { buildNavMesh, createCrowd } from '../src/nav/index.ts';
import { ball, box, capsule, castRay, createCar, createCloth, createPhysics, createRemotePhysics, mesh, servePhysics, type Physics } from '../src/physics/index.ts';
import { Renderer, createBoxGeometry, createSphereGeometry } from '../src/renderer/index.ts';
import { createCylinderGeometry, createPlaneGeometry } from '../src/shapes/index.ts';
import { runScripts, type Scripts } from '../src/scripts/index.ts';
import { commonSolid, cutSolid, halves, joinSolids, volumeOf, type SolidGeometry } from '../src/solids/index.ts';
import type { GeometryData } from '../src/core/index.ts';
import type { Quat, Vec3 } from '../src/math/index.ts';

const close = (a: number, b: number, by: number, what = ''): void => assert.ok(Math.abs(a - b) <= by, `${what} ${a} for ${b}`);
/** Edges that no triangle on the other side shares: 0 for a closed mesh. */
const gaps = (g: GeometryData): number => {
	const ids = new Map<string, number>(), id = (v: number): number => {
		const k = [0, 1, 2].map((c) => Math.round(g.positions[v * 3 + c]! * 2e4) + 0).join();
		return ids.get(k) ?? (ids.set(k, ids.size), ids.size - 1);
	}, edges = new Map<number, number>();
	for (let i = 0; i < g.indices.length; i += 3) {
		const t = [0, 1, 2].map((k) => id(g.indices[i + k]!)) as Vec3;
		if (new Set(t).size === 3) for (let k = 0; k < 3; k++) edges.set(t[k]! * 1e6 + t[(k + 1) % 3]!, (edges.get(t[k]! * 1e6 + t[(k + 1) % 3]!) ?? 0) + 1);
	}
	return [...edges].filter(([k, n]) => (edges.get((k % 1e6) * 1e6 + Math.floor(k / 1e6)) ?? 0) !== n).length;
};

test('solids: joined, cut and common ones have the right volume and no gaps', () => {
	const scene = new SceneGraph(), look = scene.registry.create('m', pbrMaterial(), 0, () => {});
	const node = (g: GeometryData, position: Vec3 = [0, 0, 0], more: { scale?: Vec3; quaternion?: Quat } = {}): SceneNode => {
		const n = new SceneNode({ position, ...more, attachment: { kind: 'mesh', geometry: scene.registry.create('g', g, 0, () => {}), material: look, castShadow: false, receiveShadow: false } });
		scene.add(n);
		return n;
	};
	const is = (s: SolidGeometry, volume: number, what: string): void => (close(volumeOf(s), volume, 1e-4, what), assert.equal(gaps(s), 0, `${what} is closed`));
	const cube = createBoxGeometry(2), at = node(cube), rod = createCylinderGeometry(0.5, 0.5, 3, 48), long = createCylinderGeometry(0.5, 0.5, 2, 48), core = volumeOf(long);
	is(cutSolid(at, node(cube, [1, 1, 1])), 7, 'a corner off');
	is(joinSolids(at, node(cube, [1, 1, 1])), 15, 'two that overlap');
	is(commonSolid(at, node(cube, [1, 1, 1])), 1, 'what they share');
	is(cutSolid(at, node(cube, [1, 1, 1], { scale: [-1, 1, 1] })), 7, 'by a mirrored one');
	is(joinSolids(at, node(cube, [2, 1, 0.5])), 16, 'face to face');
	is(cutSolid(at, node(cube, [1, 0, 0])), 4, 'with flush sides');
	is(joinSolids(cube, cube), 8, 'one with itself');
	assert.equal(cutSolid(cube, cube).indices.length, 0, 'nothing is left of it without itself');
	is(cutSolid(cube, rod), 8 - core, 'drilled');
	is(cutSolid(cube, long), 8 - core, 'drilled as deep as it is');
	const s = Math.SQRT1_2, three = cutSolid(at, node(rod), node(rod, [0, 0, 0], { quaternion: [s, 0, 0, s] }), node(rod, [0, 0, 0], { quaternion: [0, 0, s, s] }));
	assert.equal(gaps(three), 0, 'drilled three ways');
	const orb = createSphereGeometry(1.3, 48, 24), both = volumeOf(commonSolid(cube, orb));
	is(cutSolid(cube, orb), 8 - both, 'less a ball'), is(joinSolids(cube, orb), 8 + volumeOf(orb) - both, 'with a ball');
	// Normals and texture coordinates come along.
	const hole = cutSolid(cube, rod), [shell, wall] = halves(hole);
	for (let i = 0; i < wall.positions.length; i += 3) assert.ok(wall.normals[i]! * wall.positions[i]! + wall.normals[i + 2]! * wall.positions[i + 2]! < -0.4, 'a hole’s wall looks inward');
	for (let i = 0; i < shell.positions.length; i += 3) close(Math.max(...[0, 1, 2].map((k) => Math.abs(shell.normals[i + k]!))), 1, 1e-6);
	assert.equal(shell.uvs!.length / 2, shell.positions.length / 3);
	// In the first one's own space.
	const turned = node(cube, [5, 0, 0], { scale: [2, 1, 1] });
	is(cutSolid(turned, node(cube, [7, 0, 0])), 6, 'in its own space');
	assert.throws(() => joinSolids(new SceneNode(), cube), /needs a node with a mesh/);
});

const run = (world: Physics, seconds: number, each?: (dt: number) => void): void => {
	for (let i = 0; i < seconds * 60; i++) each?.(1 / 60), world.update(1 / 60);
};

test('physics: a ray meets the nearest body of every shape, and passes those it should', () => {
	const scene = new SceneGraph(), world = createPhysics(), put = (shape: Parameters<Physics['add']>[1]['shape'], position: Vec3, more = {}) => {
		const n = new SceneNode({ position });
		scene.add(n);
		return world.add(n, { shape, kind: 'fixed', ...more });
	};
	const plane = createPlaneGeometry(20, 20, 4, 4), floor = put(mesh(plane, new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]) as never), [0, 0, 0]), a = put(ball(1), [0, 3, 0]), b = put(box([2, 2, 2]), [5, 3, 0]), c = put(capsule(0.5, 2), [0, 3, 5]);
	const down = (x: number, z: number, skip?: Parameters<typeof castRay>[4]) => castRay(world, [x, 10, z], [0, -2, 0], 50, skip)!;
	assert.equal(down(0, 0).body, a), close(down(0, 0).distance, 6, 1e-3);
	close(down(0.6, 0).distance, 10 - 3.8, 1e-3), close(down(0.6, 0).normal[0], 0.6, 1e-2);
	assert.equal(down(5.3, 0.2).body, b), close(down(5.3, 0.2).distance, 6, 1e-3), close(down(5.3, 0.2).normal[1], 1, 1e-3);
	assert.equal(down(0.2, 5).body, c);
	assert.equal(down(-4, -4).body, floor), close(down(-4, -4).distance, 10, 1e-3);
	assert.equal(down(0, 0, (t) => t === a).body, floor);
	assert.equal(castRay(world, [0, 10, 0], [0, -1, 0], 5), null, 'too short');
	assert.equal(castRay(world, [0, 3, 0], [0, -1, 0])!.body, floor, 'out of what it starts in');
});

test('physics: a car rests on its springs, drives, steers and stops', () => {
	const scene = new SceneGraph(), world = createPhysics(), ground = new SceneNode({ position: [0, -1, 0] }), n = new SceneNode({ position: [0, 1, 0] });
	scene.add(ground), scene.add(n);
	world.add(ground, { shape: box([400, 2, 400]), kind: 'fixed' });
	const wheel = new SceneNode(), body = world.add(n, { shape: box([1.8, 0.5, 4]), mass: 1200 });
	n.add(wheel);
	const car = createCar(world, body, { wheels: ([[0.8, 1.4], [-0.8, 1.4], [0.8, -1.4], [-0.8, -1.4]] as const).map(([x, z], i) => ({ at: [x, -0.2, z] as Vec3, radius: 0.35, steers: i < 2, drives: i > 1, ...(i ? {} : { node: wheel }) })) });
	run(world, 3, (dt) => car.drive({}, dt));
	assert.equal(car.grounded, 4);
	close(n.position[1], 0.2 + 0.35 + 0.3 - 9.81 / (2 * Math.PI * 1.8) ** 2, 0.03, 'as high as its springs hold it');
	assert.ok(Math.abs(car.speed) < 0.02 && Math.hypot(n.position[0], n.position[2]) < 0.05, 'it stays there');
	close(wheel.position[1] + n.position[1] - 0.35, 0, 0.03, 'its wheel is on the ground');
	run(world, 3, (dt) => car.drive({ throttle: 1 }, dt));
	assert.ok(car.speed > 12 && car.speed < 20, `${car.speed} units a second`);
	assert.ok(Math.abs(n.position[0]) < 0.2 && n.position[2] > 15, 'straight on');
	run(world, 1.5, (dt) => car.drive({ throttle: 0.2, steer: 1 }, dt));
	assert.ok(body.velocity[0] > 2, `it turns left: ${body.velocity}`);
	assert.ok(body.spin[1] > 0.1 && car.grounded === 4, 'and stays on its wheels');
	run(world, 4, (dt) => car.drive({ brake: 1 }, dt));
	assert.ok(Math.hypot(body.velocity[0], body.velocity[2]) < 0.01, `stopped: ${body.velocity}`);
	run(world, 2, (dt) => car.drive({ throttle: -1 }, dt));
	assert.ok(car.speed < -5, 'and back');
});

test('physics: cloth hangs from its pins at its length, blows, and lies on a ball and a box', () => {
	const scene = new SceneGraph(), renderer = new Renderer({ backend: new HeadlessMockBackend() });
	const flag = createCloth(scene, renderer, { shape: (u, v) => [u * 2, 3 - v * 2, 0], across: 12, down: 12, wind: [0, 0, 0] });
	flag.pin(0, 0), flag.pin(1, 0);
	const at = (i: number): Vec3 => [...flag.points.subarray(i * 3, i * 3 + 3)] as Vec3, low = 12 * 13 + 6;
	for (let i = 0; i < 240; i++) flag.update(1 / 60);
	assert.deepEqual(at(0), [0, 3, 0]);
	close(at(low)[1], 1, 0.12, 'it hardly stretches'), close(at(low)[2], 0, 1e-3);
	flag.wind[2] = 6;
	for (let i = 0; i < 240; i++) flag.update(1 / 60);
	assert.ok(at(low)[2] > 0.4 && at(low)[1] > 1.1, `it blows out: ${at(low)}`);
	const { normals, bounds, positions } = flag.geometry.value;
	close(Math.hypot(...normals.subarray(0, 3)), 1, 1e-5), assert.ok(bounds.max[2] > 0.4 && positions.every(Number.isFinite), 'bounds follow');
	flag.pin(0, 0, null), flag.pin(1, 0, null);
	for (let i = 0; i < 60; i++) flag.update(1 / 60);
	assert.ok(at(0)[1] < 2, `let go, it falls: ${at(0)}`);
	const world = createPhysics();
	for (const [shape, position] of [[ball(1), [0, 1, 0]], [box([20, 1, 20]), [0, -0.5, 0]], [box([1, 1, 1]), [4, 0.5, 0]]] as const) {
		const n = new SceneNode({ position: [...position] });
		scene.add(n), world.add(n, { shape, kind: 'fixed' });
	}
	for (const x of [0, 4]) {
		const sheet = createCloth(scene, renderer, { shape: (u, v) => [x - 1.5 + u * 3, 2.5, v * 3 - 1.5], world });
		for (let i = 0; i < 300; i++) sheet.update(1 / 60);
		let least = Infinity, floor = Infinity;
		for (let i = 0; i < sheet.points.length; i += 3) {
			const [px, py, pz] = sheet.points.subarray(i) as unknown as Vec3;
			least = Math.min(least, x ? Math.max(Math.abs(px - 4), Math.abs(py - 0.5), Math.abs(pz)) - 0.5 : Math.hypot(px, py - 1, pz) - 1), (floor = Math.min(floor, py));
		}
		assert.ok(least > 0.01 && floor > 0.01, `nothing went through: ${least}, ${floor}`);
		const top = sheet.points[(12 * 25 + 12) * 3 + 1]!;
		close(top, x ? 1.05 : 2.02, 0.05, 'its middle lies on top');
		sheet.dispose();
	}
});

test('physics: a thousand bodies come to rest in heaps, none through the floor', () => {
	const scene = new SceneGraph(), world = createPhysics(), ground = new SceneNode({ position: [0, -1, 0] });
	scene.add(ground), world.add(ground, { shape: box([200, 2, 200]), kind: 'fixed' });
	for (let i = 0; i < 1000; i++) {
		const n = new SceneNode({ position: [(i % 20) * 1.4 + (i % 7) * 0.05, 0.6 + Math.floor(i / 400) * 1.2, (Math.floor(i / 20) % 20) * 1.4 + (i % 5) * 0.05] });
		scene.add(n), world.add(n, { shape: i % 2 ? ball(0.5) : box([1, 1, 1]), spinDrag: 1 });
	}
	run(world, 6);
	assert.ok(world.bodies.every((b) => b.node.position[1] > (b.kind === 'fixed' ? -2 : 0.45)), 'all on the floor');
	assert.ok(world.bodies.filter((b) => Math.hypot(...b.velocity) > 0.3).length < 60, 'nearly all at rest');
});

test('nav: walkers who meet pass one another, and all arrive', () => {
	const scene = new SceneGraph(), look = scene.registry.create('m', pbrMaterial(), 0, () => {}), cube = scene.registry.create('b', createBoxGeometry(1), 0, () => {});
	for (const [position, scale] of [[[0, -0.5, 0], [24, 1, 24]], [[0, 1, -7], [1, 2, 10]], [[0, 1, 7], [1, 2, 10]]] as const) scene.add(new SceneNode({ position: [...position], scale: [...scale], attachment: { kind: 'mesh', geometry: cube, material: look, castShadow: false, receiveShadow: false } }));
	const nav = buildNavMesh(scene.root, { radius: 0.4 }), crowd = createCrowd(nav, { radius: 0.4 }), goals: Vec3[] = [];
	// Two groups, each sent to the other's side, through one gap of 4.
	for (let i = 0; i < 16; i++) {
		const side = i % 2 ? 1 : -1, z = Math.floor(i / 2) * 1.2 - 4.2;
		assert.ok(crowd.add([side * 7, 0, z]).go((goals[i] = [-side * 7, 0, z])));
	}
	let least = Infinity, seconds = 0;
	for (; seconds < 40 && crowd.movers.some((m) => m.going); seconds += 1 / 60) {
		crowd.update(1 / 60);
		crowd.movers.forEach((a, i) => crowd.movers.slice(i + 1).forEach((b) => (least = Math.min(least, Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2])))));
		for (const m of crowd.movers) assert.ok(Math.abs(m.position[0]) > 0.74 || Math.abs(m.position[2]) < 1.76, `${m.position} is in the wall`);
	}
	assert.ok(seconds < 30, `there in ${seconds} s`);
	crowd.movers.forEach((m, i) => close(Math.hypot(m.position[0] - goals[i]![0], m.position[2] - goals[i]![2]), 0, 0.5, 'where it was sent'));
	assert.ok(least > 0.6, `never closer than ${least}`);
	assert.equal(crowd.add([0, 0, 0]).go([90, 0, 0]), false);
});

test('glTF: a node’s extras are saved and loaded', async () => {
	const scene = new SceneGraph(), renderer = new Renderer({ backend: new HeadlessMockBackend() }), n = new SceneNode({ name: 'door' });
	n.extras = { locked: true, keys: ['a', 'b'] };
	scene.add(n);
	const other = new SceneGraph();
	await loadGLB((await exportGLB(scene.root)).buffer as ArrayBuffer, other, renderer);
	let got: unknown;
	const find = (k: SceneNode): void => (k.name === 'door' && (got = k.extras), k.children.forEach(find));
	find(other.root);
	assert.deepEqual(got, { locked: true, keys: ['a', 'b'] });
});

test('scripts: run on the nodes that have them, with their values, and follow a saved scene', async () => {
	const scene = new SceneGraph(), node = new SceneNode({ name: 'Fan' });
	node.extras = { scripts: [{ name: 'Rise', values: { speed: 2 } }] };
	scene.add(node);
	const scripts: Scripts = { Rise: { values: { speed: 1, from: 3 }, start: (n, v) => (_dt, t) => void n.setPosition(0, v['from']! + v['speed']! * t, 0) } };
	const run = runScripts(scene, scripts);
	run(0.5), run(0.5);
	assert.equal(node.position[1], 5);
	const saved = await loadGLB((await exportGLB(scene.root)).buffer as ArrayBuffer, new SceneGraph(), new Renderer({ backend: new HeadlessMockBackend() }));
	let found: SceneNode | null = null;
	const visit = (n: SceneNode): void => (n.name === 'Fan' && (found = n), n.children.forEach(visit));
	visit(saved.root);
	assert.deepEqual(found!['extras'], node.extras);
});

/** A worker that runs right here: what is said is copied, as between threads. */
function hereWorker(each?: Parameters<typeof servePhysics>[0]): Worker {
	const scope = globalThis as unknown as { onmessage: ((e: { data: unknown }) => void) | null; postMessage?: unknown }, heard: ((e: { data: unknown }) => void)[] = [];
	scope.postMessage = (m: unknown, move: Transferable[]) => { const data = structuredClone(m, { transfer: move }); for (const h of heard) h({ data }); };
	servePhysics(each);
	const run = scope.onmessage!;
	scope.onmessage = null;
	return { addEventListener: (type: string, h: never) => void (type === 'message' && heard.push(h)), postMessage: (m: unknown, move: Transferable[]) => run({ data: structuredClone(m, { transfer: move }) }), terminate() {} } as unknown as Worker;
}

test('physics in a worker: the same as here, a frame later', async () => {
	const make = (): [SceneGraph, SceneNode[], SceneNode] => {
		const scene = new SceneGraph(), under = new SceneNode({ position: [1, 0, 0] }), floor = new SceneNode({ position: [0, -0.5, 0] }), all = Array.from({ length: 12 }, (_, i) => new SceneNode({ position: [(i % 3) * 0.7, 0.6 + i * 1.02, 0] }));
		scene.add(under), scene.add(floor);
		for (const n of all) under.add(n);
		return [scene, all, floor];
	};
	const [, a, fa] = make(), [, b, fb] = make(), here = createPhysics(), away = createRemotePhysics(hereWorker(({ bodies }, _dt, input) => (input === 'up' && bodies.get(2)!.push([0, 500, 0]), bodies.size)));
	const ground = { positions: new Float32Array([-20, 0.5, -20, 20, 0.5, -20, -20, 0.5, 20, 20, 0.5, 20]), indices: new Uint32Array([0, 2, 1, 1, 2, 3]) };
	const touched: number[] = [];
	away.onTouch = (p, q) => touched.push(p.id, q.id);
	here.add(fa, { shape: mesh(ground), kind: 'fixed' });
	const floor = away.add(fb, { shape: mesh(ground), kind: 'fixed' }), shapes = [box(), ball(0.5), capsule(0.3, 1.2)];
	const mine = a.map((n, i) => here.add(n, { shape: shapes[i % 3]! })), theirs = b.map((n, i) => away.add(n, { shape: shapes[i % 3]! }));
	for (let i = 0; i < 120; i++) here.update(1 / 60);
	for (let i = 0; i < 121; i++) away.update(1 / 60);
	a.forEach((n, i) => n.position.forEach((v, k) => close(b[i]!.position[k]!, v, 1e-4, `body ${i}`)));
	assert.ok(touched.includes(floor.id) && theirs[0]!.velocity.every((v, k) => Math.abs(v - mine[0]!.velocity[k]!) < 1e-4));
	assert.equal(away.output, 13);
	// Put elsewhere, it is there at once, and stays.
	theirs[5]!.place([9, 3, 9]);
	const was = [...b[5]!.position];
	away.update(1 / 60);
	was.forEach((v, k) => close(b[5]!.position[k]!, v, 1e-6));
	const hit = away.castRay([9, 9, 9], [0, -1, 0]);
	for (let i = 0; i < 3; i++) away.update(1 / 60);
	assert.equal((await hit)!.body, theirs[5]);
	theirs[5]!.remove(), away.join(theirs[3]!, null, { kind: 'rope', max: 1 }).remove();
	away.input = 'up';
	const y = theirs[0]!.velocity[1];
	for (let i = 0; i < 3; i++) away.update(1 / 60);
	assert.ok(theirs[0]!.velocity[1] > y + 0.2);
	assert.equal(away.output, 12);
});

test('cloth: lies on hills made of triangles, and keeps out of itself', () => {
	const scene = new SceneGraph(), renderer = new Renderer({ backend: new HeadlessMockBackend() }), world = createPhysics(), hill = (x: number, z: number): number => 0.5 * Math.cos(x * 1.5) * Math.cos(z * 1.5);
	const ground = createPlaneGeometry(8, 8, 40, 40), positions = ground.positions.slice();
	for (let i = 0; i < positions.length; i += 3) positions[i + 2] = -positions[i + 1]!;
	for (let i = 0; i < positions.length; i += 3) positions[i + 1] = hill(positions[i]!, positions[i + 2]!);
	const land = new SceneNode();
	scene.add(land), world.add(land, { shape: mesh({ positions, indices: ground.indices }), kind: 'fixed' });
	const sheet = createCloth(scene, renderer, { shape: (u, v) => [u * 2 - 1, 1.2, v * 2 - 1], across: 20, down: 20, world });
	for (let i = 0; i < 180; i++) sheet.update(1 / 60);
	let least = Infinity, most = 0;
	for (let i = 0; i < sheet.points.length; i += 3) { const d = sheet.points[i + 1]! - hill(sheet.points[i]!, sheet.points[i + 2]!); (least = Math.min(least, d)), (most = Math.max(most, d)); }
	assert.ok(least > 0.005 && most < 0.3, `${least} to ${most} above the ground`);
	// The hills rise under a sheet, further in each step than it is thick: it goes along.
	const lift = new SceneNode({ position: [0, 0, 40] }), base = createPlaneGeometry(6, 6, 20, 20), level = base.positions.slice();
	for (let i = 0; i < level.length; i += 3) (level[i + 2] = -level[i + 1]!), (level[i + 1] = 0);
	scene.add(lift), world.add(lift, { shape: mesh({ positions: level, indices: base.indices }), kind: 'driven' });
	const cover = createCloth(scene, renderer, { shape: (u, v) => [u * 2 - 1, 0.4, 39 + v * 2], across: 12, down: 12, world });
	for (let i = 1; i <= 60; i++) lift.setPosition(0, i * 0.15, 40), world.update(1 / 60), cover.update(1 / 60);
	assert.ok(cover.points.every((y, i) => i % 3 !== 1 || y > 9), 'lifted');
	// A strip hung by one end over the floor piles up on itself.
	const flat = new SceneNode({ position: [20, -0.5, 0] });
	scene.add(flat), world.add(flat, { shape: box([10, 1, 10]), kind: 'fixed' });
	const strip = (self: boolean): number => {
		const c = createCloth(scene, renderer, { shape: (u, v) => [20 + u * 0.5, 0.1 + v * 3, 0.02 * Math.sin(v * 9)], across: 5, down: 30, world, self, stiffness: 0.02 });
		for (let i = 0; i < 240; i++) c.update(1 / 60);
		let near = Infinity;
		for (let i = 0; i < 31; i++) for (let j = i + 2; j < 31; j++) near = Math.min(near, Math.hypot(...[0, 1, 2].map((k) => c.points[(i * 6 + 2) * 3 + k]! - c.points[(j * 6 + 2) * 3 + k]!)));
		assert.ok(c.points.every((p) => Number.isFinite(p) && Math.abs(p) < 30));
		return near;
	};
	const apart = strip(true), through = strip(false);
	assert.ok(apart > 0.06 && through < 0.04, `${apart}, and ${through} without`);
});
