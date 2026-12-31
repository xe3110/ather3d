// Sound, inverse kinematics, physics, navigation, baking and the rest of what makes a scene a world.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SceneGraph, SceneNode, pbrMaterial } from '../src/core/index.ts';
import { quatFromAxisAngle, type Quat, type Vec3 } from '../src/math/index.ts';
import { aimAt, createIK } from '../src/ik/index.ts';
import { buildNavMesh } from '../src/nav/index.ts';
import { createBoxGeometry, Renderer, registerMaterial, uploadGeometry } from '../src/renderer/index.ts';
import { around, ball, box, capsule, compound, createPhysics, createWalker, cylinder, hull, mesh, type Body, type BodyOptions, type PhysicsOptions, type Shape } from '../src/physics/index.ts';
import { HeadlessMockBackend } from '../src/hal/index.ts';
import { bakeLight } from '../src/bake/index.ts';
import { createListener } from '../src/audio/index.ts';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, by: number, what = ''): void => assert.ok(Array.from(a).every((v, k) => Math.abs(v - b[k]!) <= by), `${what}: ${Array.from(a)} is not ${Array.from(b)}`);
const at = (n: SceneNode): Vec3 => [n.worldMatrix[12]!, n.worldMatrix[13]!, n.worldMatrix[14]!];
/** A chain of nodes a unit apart along X, under a turned, moved and scaled parent; the last is its end. */
const chain = (bones: number, scale = 1): SceneNode[] => {
	const base = new SceneNode({ position: [1, 2, 3], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0.6, 0, 0.8], 0.7), scale: [scale, scale, scale] }), all: SceneNode[] = [];
	for (let i = 0, up = base; i <= bones; i++) up.add((all[i] = new SceneNode({ name: `b${i}`, position: i ? [1, 0, 0] : [0, 0, 0] }))), (up = all[i]!);
	base.updateWorldMatrices();
	return all;
};
const lengths = (all: SceneNode[]): number[] => all.slice(1).map((n, i) => Math.hypot(...at(n).map((v, k) => v - at(all[i]!)[k]!)));

test('ik: two bones reach their target and bend toward the pole', () => {
	for (const scale of [1, 2.5]) {
		const all = chain(2, scale), root = at(all[0]!), goal: Vec3 = [root[0] + 0.5 * scale, root[1] + 1.1 * scale, root[2] - 0.6 * scale], pole: Vec3 = [root[0], root[1], root[2] + 9];
		const ik = createIK(all[2]!, { pole });
		assert.ok(ik.solve(goal) < 1e-3);
		near(at(all[2]!), goal, 1e-3, 'end');
		near(lengths(all), [scale, scale], 1e-5, 'lengths');
		// The knee lies in the plane of root, goal and pole, on the pole's side.
		const u = goal.map((v, k) => v - root[k]!) as Vec3, knee = at(all[1]!).map((v, k) => v - root[k]!) as Vec3, z: Vec3 = [0, 0, 1], n = [u[1] * z[2] - u[2] * z[1], u[2] * z[0] - u[0] * z[2], u[0] * z[1] - u[1] * z[0]];
		assert.ok(Math.abs(n.reduce((s, v, k) => s + v * knee[k]!, 0)) < 1e-3 && knee[2] > 0);
	}
});

test('ik: long chains reach, out of reach they point, and weight goes part of the way', () => {
	const all = chain(6), root = at(all[0]!), goal: Vec3 = [root[0] - 2, root[1] + 1.5, root[2] + 2];
	assert.ok(createIK(all[6]!, { bones: 6, pole: [root[0], root[1] + 20, root[2]] }).solve(goal) < 1e-3);
	near(lengths(all), [1, 1, 1, 1, 1, 1], 1e-5);
	const far: Vec3 = [root[0], root[1] + 60, root[2]], off = createIK(all[6]!, { bones: 6 }).solve(far);
	near([off], [54], 1e-3, 'out of reach');
	near(at(all[6]!), [root[0], root[1] + 6, root[2]], 1e-3);
	const half = chain(2), was = at(half[2]!), ik = createIK(half[2]!), to: Vec3 = [at(half[0]!)[0], at(half[0]!)[1] + 1.2, at(half[0]!)[2]];
	ik.solve(to, 0);
	near(at(half[2]!), was, 1e-5, 'weight 0');
	const part = ik.solve(to, 0.5);
	assert.ok(part > 0.05 && part < Math.hypot(...was.map((v, k) => v - to[k]!)));
	assert.throws(() => createIK(half[1]!, { bones: 5 }), /only/);
});

test('ik: joints keep to their limits, and still reach what they can', () => {
	const all = chain(3), rest = all.map((n) => [...n.quaternion] as Quat), root = at(all[0]!), axis: Vec3 = [0, 1, 0];
	const ik = createIK(all[3]!, { bones: 3, limits: [{ axis, min: 0, max: 1.4 }, { axis, min: -0.1, max: 1 }, { max: 2.5 }] });
	const reach = [3, 0, 0].map((v, k) => v * 0 + root[k]! + [1.2, 1.4, -0.8][k]!) as Vec3, off = ik.solve(reach);
	assert.ok(off < 0.02, `off by ${off}`);
	for (const [i, lo, hi] of [[2, 0, 1.4], [1, -0.1, 1]] as const) {
		const q = all[i]!.quaternion, a = 2 * Math.atan2(q[1], q[3]);
		assert.ok(Math.abs(q[0]) + Math.abs(q[2]) < 1e-6 && a > lo - 1e-6 && a < hi + 1e-6, `joint ${i} turned ${a}`);
	}
	assert.ok(2 * Math.acos(Math.abs(all[0]!.quaternion.reduce((s, v, k) => s + v * rest[0]![k]!, 0))) < 2.5 + 1e-6);
	const head = chain(1)[0]!, spot: Vec3 = [4, 9, -3];
	aimAt(head, spot);
	const m = head.worldMatrix, d = spot.map((v, k) => v - m[12 + k]!), l = Math.hypot(...d);
	near([m[8]!, m[9]!, m[10]!], d.map((v) => v / l), 1e-5, 'aim');
});

/** Just enough of Web Audio to follow what it is told. */
class FakeContext {
	state = 'suspended';
	currentTime = 0;
	destination = {};
	closed = false;
	made: any[] = [];
	private readonly param = (value: number) => ({ value, linearRampToValueAtTime(v: number) { this.value = v; } });
	private readonly node = (more: object = {}) => {
		const n = { to: [] as unknown[], connect(o: unknown) { n.to.push(o); return o; }, disconnect() { n.to = []; }, ...more } as any;
		this.made.push(n);
		return n;
	};
	listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map((k) => [k, this.param(0)])) as any;
	createGain = () => this.node({ gain: this.param(1) });
	createPanner = () => this.node({ positionX: this.param(0), positionY: this.param(0), positionZ: this.param(0), orientationX: this.param(1), orientationY: this.param(0), orientationZ: this.param(0) });
	createBiquadFilter = () => this.node({ frequency: this.param(350) });
	createBufferSource = () => this.node({ playbackRate: this.param(1), start() {}, stop() {} });
	resume = async () => void (this.state = 'running');
	close = async () => void (this.closed = true);
}

test('audio: sounds follow their nodes, bunch up as they near, and are muffled behind walls', () => {
	const scene = new SceneGraph(), eye = new SceneNode({ position: [0, 1, 0] }), car = new SceneNode({ position: [0, 1, -100] }), ctx = new FakeContext();
	scene.add(eye), scene.add(car);
	let wall = 0;
	const ears = createListener(eye, { context: ctx as unknown as AudioContext, doppler: 1, blocked: () => wall }), horn = ears.sound(car, {} as AudioBuffer, { loop: true, cone: { inner: 0.5, outer: 1 } });
	horn.play();
	const voice = ctx.made.at(-1), filter = ctx.made.find((n) => n.frequency);
	near([horn.panner.positionZ.value, (horn.panner as any).coneInnerAngle, horn.panner.orientationZ.value], [-100, 180 / Math.PI, -1], 1e-6);
	const move = (z: number): void => {
		car.setPosition(0, 1, z);
		ctx.currentTime += 0.1;
		ears.update();
	};
	move(-100), move(-96.57);
	near([voice.playbackRate.value], [343 / (343 - 34.3)], 1e-3, 'coming');
	move(-100);
	near([voice.playbackRate.value], [343 / (343 + 34.3)], 1e-3, 'going');
	assert.equal(filter.frequency.value, 22000);
	wall = 1;
	move(-100);
	near([filter.frequency.value], [440], 1e-6);
	let ended = 0;
	horn.onEnd = () => ended++;
	horn.stop();
	assert.deepEqual([horn.playing, ended], [false, 1]);
	ears.dispose();
	assert.equal(ctx.closed, false, "a context it was given is not its to close");
});

/** A mesh node of boxes, `[center, size, turn about Z]` each, without a renderer. */
const boxes = (scene: SceneGraph, list: readonly (readonly [Vec3, Vec3, number?])[]): SceneNode[] => {
	const g = createBoxGeometry(1);
	return list.map(([position, scale, a = 0]) => {
		const n = new SceneNode({ position, scale, quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 0, 1], a), attachment: { kind: 'mesh', geometry: scene.registry.create('box', g, 0, () => {}), material: scene.registry.create('m', pbrMaterial(), 0, () => {}), castShadow: true, receiveShadow: true } });
		scene.add(n);
		return n;
	});
};
const length = (p: readonly Vec3[]): number => p.slice(1).reduce((s, q, i) => s + Math.hypot(...q.map((v, k) => v - p[i]![k]!)), 0);

test('nav: around a wall, through a gap, and no further', () => {
	const scene = new SceneGraph();
	// A floor of 20 by 20, and a wall across it with a gap from x = 6 to 8.
	boxes(scene, [[[0, -0.5, 0], [20, 1, 20]], [[-2, 1, 0], [16, 2, 1]], [[9, 1, 0], [2, 2, 1]]]);
	const nav = buildNavMesh(scene.root, { radius: 0.5, cell: 0.125 }), path = nav.path([-5, 0, -5], [-5, 0, 5])!;
	// Tight around the wall's end, half a unit off it.
	const best = 2 * Math.hypot(6.5 + 5, 5 - 1) + 2;
	assert.ok(length(path) > best - 0.3 && length(path) < best + 0.6, `${length(path)} for ${best}`);
	near(path[0]!, [-5, 0, -5], 1e-6), near(path.at(-1)!, [-5, 0, 5], 1e-6);
	assert.ok(path.length <= 8, `${path.length} corners`);
	near(nav.walk([-5, 0, -5], [-5, 0, 5])!, [-5, 0, -1], 0.13, 'stopped at the wall');
	near(nav.walk([-5, 0, -5], [5, 0, -4])!, [5, 0, -4], 1e-6);
	near(nav.nearest([-9.9, 0.3, -5])!, [-9.5, 0, -5], 0.13);
	const open = nav.block([6, 0, -0.5], [8, 2, 0.5]);
	assert.equal(nav.path([-5, 0, -5], [-5, 0, 5]), null, 'the door is shut');
	assert.ok(nav.path([-5, 0, -5], [5, 0, -5]), 'the room is not');
	open();
	assert.ok(nav.path([-5, 0, -5], [-5, 0, 5]));
	// The wall's top is a place to stand, too, but not one to get to.
	let seed = 7, high = 0;
	const dice = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
	for (let i = 0; i < 2000; i++) {
		const p = nav.random(null, dice), q = nav.random([-5, 0, -5], dice);
		near(nav.nearest(p)!, p, 1e-5);
		if (p[1] > 1) high++;
		assert.ok(q[1] < 0.1 && (Math.abs(q[2]) > 0.8 || q[0] > 6.3), `${q} is on or in the wall`);
	}
	assert.ok(high > 0);
	const { positions, indices } = nav.mesh();
	assert.ok(indices.length === positions.length / 2 && positions.length / 12 < 40, `${positions.length / 12} rectangles`);
});

test('nav: up stairs and ramps to another floor, not up walls or under beams', () => {
	const scene = new SceneGraph(), stairs = Array.from({ length: 10 }, (_, i) => [[2 + i * 0.4 + 0.2, (i + 1) * 0.15, 0], [0.4, (i + 1) * 0.3, 2]] as const);
	// The upper floor lies over the lower one, at height 3; a ramp of 30° goes from it down the other way.
	const ramp = Math.PI / 6;
	boxes(scene, [[[0, -0.5, 0], [30, 1, 10]], ...(stairs as unknown as [Vec3, Vec3][]), [[8, 2.9, 0], [4, 0.2, 6]], [[-8, 0.75, 3], [0.5, 1.5, 0.5]]]);
	const nav = buildNavMesh(scene.root, { radius: 0.3, cell: 0.1, step: 0.35 }), path = nav.path([-3, 0, 0], [9, 3, 2])!;
	assert.ok(path && Math.abs(path.at(-1)![1] - 3) < 0.05, 'reaches the upper floor');
	assert.ok(path.some((p) => p[1] > 0.5 && p[1] < 2.5), 'by way of the stairs');
	near(nav.path([-3, 0, 0], [9, 0, 2])!.at(-1)!, [9, 0, 2], 1e-4, 'and under it');
	assert.equal(nav.nearest([-8, 1.5, 3], 0.6)?.[1] ?? 0, 0, 'the crate is too small to stand on');
	const steep = new SceneGraph(), slab = (a: number): Vec3 | null => {
		const s = new SceneGraph();
		boxes(s, [[[0, 0, 0], [10, 0.2, 6], a]]);
		return buildNavMesh(s.root, { radius: 0.3 }).nearest([0, 0.1, 0]);
	};
	assert.ok(slab(ramp) && !slab(Math.PI / 3), 'ramps of 30° but not 60°');
	assert.equal(buildNavMesh(steep.root).path([0, 0, 0], [1, 0, 0]), null, 'an empty scene');
});

test('nav: paths keep to the ground over a hill', () => {
	const scene = new SceneGraph(), n = 40, positions: number[] = [], indices: number[] = [], hill = (x: number, z: number): number => 2 * Math.exp(-(x * x + z * z) / 12);
	for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) positions.push(i / 2 - 10, hill(i / 2 - 10, j / 2 - 10), j / 2 - 10);
	for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) indices.push(...[0, n + 1, 1, 1, n + 1, n + 2].map((k) => j * (n + 1) + i + k));
	const g = { ...createBoxGeometry(1), positions: new Float32Array(positions), indices: new Uint32Array(indices) };
	scene.add(new SceneNode({ attachment: { kind: 'mesh', geometry: scene.registry.create('hill', g, 0, () => {}), material: scene.registry.create('m', pbrMaterial(), 0, () => {}), castShadow: true, receiveShadow: true } }));
	const path = buildNavMesh(scene.root).path([-8, 0, 0], [8, 0, 0.5])!;
	for (let i = 1; i < path.length; i++) for (let t = 0; t <= 1; t += 0.25) {
		const p = path[i]!.map((v, k) => v * t + path[i - 1]![k]! * (1 - t));
		assert.ok(Math.abs(p[1]! - hill(p[0]!, p[2]!)) < 0.35, `off the ground by ${p[1]! - hill(p[0]!, p[2]!)} at ${p}`);
	}
});

/** A world with a node to each body. */
const world = (options: PhysicsOptions = {}) => {
	const scene = new SceneGraph(), w = createPhysics(options);
	return { scene, w, put: (position: Vec3, o: BodyOptions, quaternion?: Quat): Body => {
		const node = new SceneNode({ position, ...(quaternion ? { quaternion } : {}) });
		scene.add(node);
		return w.add(node, o);
	}, run: (seconds: number): void => {
		for (let i = 0; i < Math.round(seconds * 60); i++) w.step();
		w.update(0);
		scene.update();
	} };
};
const floor: BodyOptions = { shape: box([40, 1, 40]), kind: 'fixed' };
const spot = (b: Body): Vec3 => at(b.node);
/** The body's nodes are written a step behind; one more places them. */
const settle = (run: (s: number) => void): void => run(1 / 60);

test('physics: masses and moments', () => {
	const b = box([2, 1, 3]), p: number[] = [];
	for (let i = 0; i < 8; i++) p.push(i & 1 ? 5 : 3, i & 2 ? 1 : 0, i & 4 ? 3 : 0);
	// The corners of the same box, off to a side, and some points inside.
	const h = hull([...p, 4, 0.5, 1, 4.5, 0.2, 2]);
	near([h.volume, ...h.center, ...h.inertia], [6, 4, 0.5, 1.5, ...b.inertia], 1e-4, 'hull');
	assert.deepEqual([h.hulls[0]!.faces.length, h.hulls[0]!.points.length / 3, h.hulls[0]!.edges.length / 3], [6, 8, 3]);
	const two = compound([[box([1, 1, 3]), [-0.5, 0, 0]], [box([1, 1, 3]), [0.5, 0, 0]]]);
	near([two.volume, ...two.center, ...two.inertia], [6, 0, 0, 0, ...b.inertia], 1e-6, 'compound');
	const pts: number[] = [];
	for (let i = 0; i < 2000; i++) { const y = 1 - (2 * i + 1) / 2000, r = Math.sqrt(1 - y * y), a = i * 2.39996; pts.push(Math.cos(a) * r, y, Math.sin(a) * r); }
	near([hull(pts, 0.001).volume], [ball(1).volume], 0.12, 'a ball of points');
	assert.throws(() => hull([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), /plane/);
});

test('physics: falling, bouncing, and nothing lost in space', () => {
	const { w, put, run } = world();
	put([0, -0.5, 0], floor);
	const b = put([0, 5, 0], { shape: ball(0.5), bounce: 0.8, drag: 0 });
	let top = 0, hits = 0;
	w.onTouch = (_a, _b, { speed }) => hits++ || near([speed], [Math.sqrt(2 * 9.81 * 4.5)], 0.15, 'speed');
	for (let i = 0; i < 100; i++) {
		w.step();
		if (hits && b.velocity[1] > 0) top = Math.max(top, 0);
		if (hits === 1) top = Math.max(top, (b as unknown as { x: Vec3 }).x[1]);
	}
	near([top - 0.5], [4.5 * 0.64], 0.15, 'comes back up');
	const free = world({ gravity: [0, 0, 0] }), one = free.put([0, 0, 0], { shape: box(), mass: 1, drag: 0, spinDrag: 0, velocity: [3, 0, 0], spin: [0, 0, 1] }), other = free.put([4, 0.3, 0.2], { shape: box([1, 2, 1]), mass: 3, drag: 0, spinDrag: 0 });
	free.run(3);
	near([0, 1, 2].map((k) => one.velocity[k]! + other.velocity[k]! * 3), [3, 0, 0], 1e-6, 'momentum');
	assert.ok(other.velocity[0] > 0.5);
	run(0);
});

test('physics: a tower stands still, sleeps, and wakes when its foot is pulled away', () => {
	const { w, put, run } = world();
	put([0, -0.5, 0], floor);
	const tower = Array.from({ length: 12 }, (_, i) => put([0, 0.5 + i, 0], { shape: box() }));
	run(4);
	tower.forEach((b, i) => near(spot(b), [0, 0.5 + i, 0], 0.03, `box ${i}`));
	assert.ok(tower.every((b) => b.asleep), 'asleep');
	tower[0]!.remove();
	run(1.5);
	assert.ok(Math.abs(spot(tower[11]!)[1] - 10.5) < 0.1 && Math.hypot(spot(tower[11]!)[0], spot(tower[11]!)[2]) < 0.1, `${spot(tower[11]!)}`);
	assert.equal(w.bodies.length, 12);
});

test('physics: a pyramid, and heavy on light', () => {
	const { put, run } = world();
	put([0, -0.5, 0], floor);
	const all: [Body, Vec3][] = [];
	for (let r = 0; r < 10; r++) for (let i = 0; i < 10 - r; i++) { const p: Vec3 = [i * 1.05 - (9 - r) * 0.525, 0.5 + r, 0]; all.push([put(p, { shape: box() }), p]); }
	run(5);
	for (const [b, p] of all) near(spot(b), p, 0.06);
	const l = world();
	l.put([0, -0.5, 0], floor);
	const light = l.put([0, 0.5, 0], { shape: box(), mass: 10 }), heavy = l.put([0, 1.5, 0], { shape: box(), mass: 1000 });
	l.run(3);
	near(spot(light), [0, 0.5, 0], 0.05), near(spot(heavy), [0, 1.5, 0], 0.08);
});

test('physics: grip on a slope as the angle has it', () => {
	const slide = (deg: number, friction: number): number => {
		const { put, run } = world(), q = quatFromAxisAngle([0, 0, 0, 1], [0, 0, 1], (-deg * Math.PI) / 180), up: Vec3 = [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180), 0];
		put([0, 0, 0], { shape: box([60, 1, 10]), kind: 'fixed', friction }, q);
		const b = put(up.map((v) => v * 1.001) as Vec3, { shape: box(), friction, drag: 0 }, q);
		run(1);
		return Math.hypot(...spot(b).map((v, k) => v - up[k]!));
	};
	// tan 25° = 0.466
	assert.ok(slide(25, 0.52) < 0.02, 'holds');
	near([slide(25, 0.3)], [0.5 * 9.81 * (Math.sin(0.4363) - 0.3 * Math.cos(0.4363))], 0.08, 'slides');
	near([slide(25, 0)], [0.5 * 9.81 * Math.sin(0.4363)], 0.08, 'ice');
});

test('physics: every shape rests on every other, and a capsule lies on both ends', () => {
	const shapes: [string, Shape, number][] = [['ball', ball(0.5), 0.5], ['box', box(), 0.5], ['capsule', capsule(0.3, 1.6), 0.8], ['cylinder', cylinder(0.5, 1), 0.5], ['hull', hull([-0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0, -0.5, 0.7, 0, 0.5, 0]), 0.5]];
	for (const [name, shape, half] of shapes) {
		const { put, run } = world();
		put([0, -0.5, 0], floor);
		const b = put([0, half + 0.3, 0], { shape });
		run(2);
		near([spot(b)[1]], [half], 0.015, name);
	}
	const { put, run } = world();
	put([0, -0.5, 0], floor);
	const lying = put([0, 1, 0], { shape: capsule(0.3, 1.6) }, quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], Math.PI / 2 + 0.2));
	run(3);
	near([spot(lying)[1], lying.node.worldMatrix[5]!], [0.3, 0], 0.01, 'lying');
	const bed = put([10, 1, 0], { shape: capsule(1, 6), kind: 'fixed' }, quatFromAxisAngle([0, 0, 0, 1], [0, 0, 1], Math.PI / 2)), log = put([10, 2.35, 0], { shape: capsule(0.3, 2) }, quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], 0.4).map((_, i) => [Math.SQRT1_2, 0, 0, Math.SQRT1_2][i]!) as Quat);
	run(1);
	assert.ok(spot(log)[1] > 2.25 && bed.touching.length === 1, 'balances across another');
});

test('physics: over a mesh of triangles without a bump, and never through it', () => {
	const { put, run, w } = world(), n = 20, positions: number[] = [], indices: number[] = [];
	for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) positions.push(i * 2 - n, 0, j * 2 - n);
	for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) indices.push(...[0, n + 1, 1, 1, n + 1, n + 2].map((k) => j * (n + 1) + i + k));
	const ground = put([0, 0, 0], { shape: mesh({ positions: new Float32Array(positions), indices: new Uint32Array(indices) }), kind: 'fixed', friction: 0 });
	const puck = put([-15, 0.25, -3], { shape: box([1, 0.5, 1]), friction: 0, drag: 0, velocity: [10, 0, 1] }), marble = put([-15, 0.3, 5], { shape: ball(0.3), friction: 0, drag: 0, velocity: [9, 0, 0.7] });
	let high = 0;
	for (let i = 0; i < 160; i++) w.step(), (high = Math.max(high, Math.abs((puck as unknown as { x: Vec3 }).x[1] - 0.25), Math.abs((marble as unknown as { x: Vec3 }).x[1] - 0.3)));
	assert.ok(high < 0.01, `jumped by ${high}`);
	near(puck.velocity, [10, 0, 1], 0.02), near(marble.velocity, [9, 0, 0.7], 0.02);
	const bullet = put([0, 30, 0], { shape: ball(0.05), velocity: [0, -300, 0] });
	run(0.5);
	assert.ok(spot(bullet)[1] > 0, `went to ${spot(bullet)[1]}`);
	assert.ok(ground.kind === 'fixed');
	assert.throws(() => put([0, 0, 0], { shape: ground.shape }), /mesh/);
});

test('physics: joints', () => {
	// A pendulum of 2 units swings in 2π √(l / g), and keeps its length.
	const p = world(), bob = p.put([Math.sin(0.1) * 2, -Math.cos(0.1) * 2, 0], { shape: ball(0.05), drag: 0, spinDrag: 0 });
	p.w.join(bob, null, { at: [0, 0, 0] });
	const crossed: number[] = [];
	let was = 1;
	for (let i = 0; i < 400; i++) { p.w.step(); const x = (bob as unknown as { x: Vec3 }).x[0]; if (x * was < 0) crossed.push(i / 60); was = x; }
	near([(crossed[2]! - crossed[0]!)], [2 * Math.PI * Math.sqrt(2 / 9.81)], 0.05, 'period');
	near([Math.hypot(...(bob as unknown as { x: Vec3 }).x)], [2], 0.01, 'length');
	// A door on a hinge stops at its limit, and a motor turns a wheel as fast as told.
	const d = world({ gravity: [0, 0, 0] }), door = d.put([1, 0, 0], { shape: box([2, 2, 0.1]), spinDrag: 0, drag: 0 }), hinge = d.w.join(door, null, { kind: 'hinge', at: [0, 0, 0], axis: [0, 1, 0], min: -0.5, max: 0.5 });
	door.push([0, 0, 900]);
	d.run(1);
	assert.ok(Math.abs(hinge.position) < 0.53 && Math.abs(spot(door)[1]) < 1e-3, `${hinge.position}`);
	const wheel = d.put([0, 9, 0], { shape: cylinder(1, 0.3) });
	const axle = d.w.join(wheel, null, { kind: 'hinge', axis: [0, 1, 0], speed: 3 });
	d.run(2);
	near(wheel.spin, [0, 3, 0], 0.02);
	near([axle.position], [6], 0.2, 'turned');
	// A drawer slides along its way only; a rope holds at its length; a spring comes to rest at its own.
	const s = world(), drawer = s.put([0, 0, 0], { shape: box() }), rail = s.w.join(drawer, null, { kind: 'slide', axis: [1, 0, 0], max: 1.5 });
	drawer.push([2000, 0, 500]);
	const hung = s.put([9, -1, 0], { shape: ball(0.2) }), tied = s.w.join(hung, null, { kind: 'rope', at: [9, -1, 0], to: [9, 0, 0], max: 2 }), sprung = s.put([20, -1, 0], { shape: ball(0.2), mass: 1 });
	s.w.join(sprung, null, { kind: 'spring', to: [20, 0, 0], length: 1, swings: 3, damping: 0.5 });
	s.run(4);
	near(spot(drawer), [1.5, 0, 0], 0.02, 'drawer'), near([rail.position], [1.5], 0.02), near(spot(hung), [9, -2, 0], 0.02, 'rope');
	near(spot(sprung), [20, -1 - 9.81 / (6 * Math.PI) ** 2, 0], 0.03, 'spring');
	tied.remove();
	s.run(0.5);
	assert.ok(spot(hung)[1] < -2.5);
	// Two boxes welded together turn as one.
	const f = world({ gravity: [0, 0, 0] }), a = f.put([0, 0, 0], { shape: box() }), b = f.put([1, 0, 0], { shape: box() });
	f.w.join(a, b, { kind: 'fixed', at: [0.5, 0, 0] });
	a.push([0, 3000, 0], [-0.5, 0, 0]);
	f.run(1);
	near([Math.hypot(...spot(a).map((v, k) => v - spot(b)[k]!))], [1], 0.01, 'weld'), near(a.spin, b.spin, 0.05);
});

test('physics: lifts, sensors, groups, and what is near', () => {
	const { w, put, run, scene } = world(), lift = put([0, 0, 0], { shape: box([4, 0.5, 4]), kind: 'driven' }), rider = put([1, 0.75, 0], { shape: box() });
	run(1);
	for (let i = 0; i < 120; i++) lift.node.setPosition(i / 60, i / 60, 0), w.step();
	settle(run);
	near(spot(rider), [1 + 119 / 60, 119 / 60 + 0.75, 0], 0.1, 'carried');
	const seen: string[] = [];
	const gate = put([20, 0, 0], { shape: box([1, 4, 4]), kind: 'fixed', sensor: true });
	w.onTouch = (a, b) => void (a === gate || b === gate ? seen.push('in') : 0), (w.onPart = (a, b) => void (a === gate || b === gate ? seen.push('out') : 0));
	const runner = put([16, 1, 0], { shape: ball(0.3), velocity: [8, 0, 0], gravity: 0, drag: 0, group: 2 }), ghost = put([18, 1, 0], { shape: box(), kind: 'fixed', hits: 1 });
	run(1.2);
	assert.deepEqual(seen, ['in', 'out']);
	assert.ok(spot(runner)[0] > 24, 'passed through what doesn’t hit its group');
	assert.deepEqual(w.near([18.7, 1, 0], 0.3), [ghost]);
	assert.deepEqual(w.near([18.9, 1, 0], 0.3), []);
	assert.ok(scene.root.children.length === 5);
	// Under a parent that is moved, turned and scaled.
	const parent = new SceneNode({ position: [5, 6, 7], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], 1), scale: [2, 2, 2] }), child = new SceneNode({ position: [1, 1, 1] });
	scene.add(parent), parent.add(child), scene.update();
	const before = at(child), body = w.add(child, { shape: ball(0.1), gravity: 0, velocity: [1, 0, 0], drag: 0 });
	run(1), settle(run);
	near(at(child), [before[0] + 1 + 1 / 60, before[1], before[2]], 0.02), body.remove();
});

test('physics: someone walks, takes steps, is stopped by walls, and jumps', () => {
	const { w, put, run } = world();
	put([0, -0.5, 0], floor);
	for (let i = 0; i < 4; i++) put([4 + i * 0.5, 0.05 + i * 0.05, 0], { shape: box([0.5, 0.1 + i * 0.1, 4]), kind: 'fixed' });
	put([12, 1, 0], { shape: box([1, 2, 6]), kind: 'fixed' });
	const me = put([0, 0.9, 0], { shape: capsule(0.3, 1.8), upright: true }), walker = createWalker(w, me, { speed: 4, jump: 1 });
	run(0.5);
	let high = 0;
	const go = (s: number, way: [number, number], jump = false): void => { for (let i = 0; i < s * 60; i++) walker.walk(way, 1 / 60, jump && i < 6), w.step(), (high = Math.max(high, (me as unknown as { x: Vec3 }).x[1])); };
	go(0.5, [0, 0]);
	assert.ok(walker.grounded);
	go(0.5, [1, 0]);
	near([me.velocity[0]], [4], 0.1), go(1.2, [1, 0]), assert.ok(high > 1.05, `climbed to ${high}`);
	go(2, [1, 0]), settle(run);
	near([spot(me)[0]], [11.2], 0.05, 'at the wall');
	near([me.node.worldMatrix[5]!], [1], 1e-6, 'upright');
	go(0.5, [0, 0]), (high = 0), go(1, [0, 0], true);
	near([high - 0.9], [1], 0.12, 'jump');
});

const sized = (size: Vec3) => {
	const g = createBoxGeometry();
	return { ...g, positions: g.positions.map((v, i) => v * size[i % 3]!) };
};
/** A scene of boxes, each `[place, size, albedo, glow]`, on the headless backend. */
const lit = async (boxes: readonly (readonly [Vec3, Vec3, Vec3, Vec3?])[]) => {
	const renderer = new Renderer({ backend: new HeadlessMockBackend() }), scene = new SceneGraph();
	await renderer.init();
	const nodes = boxes.map(([position, size, base, glow], i) => new SceneNode({ name: `b${i}`, position, attachment: { kind: 'mesh', castShadow: true, receiveShadow: true, geometry: uploadGeometry(scene, renderer, `b${i}`, sized(size)), material: registerMaterial(scene, `b${i}`, pbrMaterial({ baseColor: [...base, 1], ...(glow ? { emissiveFactor: glow } : {}) })) } }));
	for (const n of nodes) scene.add(n);
	return { renderer, scene, nodes };
};
/** Six walls about a room 4 wide. */
const room = (albedo: number, glow = 0): (readonly [Vec3, Vec3, Vec3, Vec3])[] => ([[2.5, 0, 0], [-2.5, 0, 0], [0, 2.5, 0], [0, -2.5, 0], [0, 0, 2.5], [0, 0, -2.5]] as Vec3[]).map((p) => [p, p.map((v) => (v ? 1 : 6)) as Vec3, [albedo, albedo, albedo], [glow, glow, glow]]);
/** The light map where a node's surface is nearest to `at`. */
const mapAt = (bake: Awaited<ReturnType<typeof bakeLight>>, node: SceneNode, at: Vec3): Vec3 => {
	const g = (node.attachment as unknown as { geometry: { value: { positions: Float32Array; indices: Uint16Array; uvs1: Float32Array } } }).geometry.value, { width: w, height: h, data } = bake.texture;
	let best = Infinity, uv = [0, 0];
	for (let t = 0; t < g.indices.length; t += 3) for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24 - i; j++) {
		const b = [i / 24, j / 24, 1 - (i + j) / 24], mix = (a: Float32Array, n: number, k: number): number => b.reduce((s, v, c) => s + v * a[g.indices[t + c]! * n + k]!, 0), d = Math.hypot(...at.map((v, k) => v - node.position[k]! - mix(g.positions, 3, k)));
		if (d < best) (best = d), (uv = [mix(g.uvs1, 2, 0), mix(g.uvs1, 2, 1)]);
	}
	const o = (Math.min(h - 1, Math.floor(uv[1]! * h)) * w + Math.min(w - 1, Math.floor(uv[0]! * w))) * 4;
	return [data[o]!, data[o + 1]!, data[o + 2]!];
};

test('baking: a glowing room fills with as much light as the sum of its bounces, and an open floor gets the sky', async () => {
	const { renderer, scene, nodes } = await lit(room(0.5, 1)), bake = await bakeLight(scene, renderer, { texels: 4, bounces: 4, samples: 32 });
	// 1 + 1/2 + 1/4 + 1/8: each bounce sends half on.
	for (const [i, at] of [[0, [2, 0.3, 0.7]], [3, [1.2, -2, -0.5]], [4, [0, 1.9, 2]]] as [number, Vec3][]) near(mapAt(bake, nodes[i]!, at), [1.875, 1.875, 1.875], 0.02, 'room');
	// A probe within: its first term is the light itself, 1 + 1.875 / 2, from all around.
	near(bake.probe([0.2, 0, 0.1]).slice(0, 3), Array(3).fill(1.9375 * 4 * Math.PI * 0.282095), 0.05, 'probe');
	near(bake.probe([0.2, 0, 0.1]).slice(3), Array(24).fill(0), 0.12, 'from nowhere more than elsewhere');
	const own = nodes[0]!.attachment;
	assert.equal(bake.nodes.length, 6);
	assert.equal(bake.probes([-1.5, -1.5, -1.5], [1.5, 1.5, 1.5], 1.5).length, 27);
	assert.equal(scene.root.children.length, 33);
	bake.dispose();
	assert.ok(nodes[0]!.attachment !== own && scene.root.children.length === 6 && !(nodes[0]!.attachment as unknown as { geometry: { value: { uvs1?: unknown } } }).geometry.value.uvs1);
	const open = await lit([[[0, -0.5, 0], [6, 1, 6], [0.5, 0.5, 0.5]]]), sky = await bakeLight(open.scene, open.renderer, { texels: 4, sky: (d) => (d[1] > 0 ? [0.2, 0.4, 1] : [0, 0, 0]), bounces: 1 });
	near(mapAt(sky, open.nodes[0]!, [0.5, 0, 0.5]), [0.2, 0.4, 1], 0.01, 'sky');
	near(mapAt(sky, open.nodes[0]!, [0.5, -1, 0.5]), [0, 0, 0], 0.01, 'below');
});

test('baking: direct light by its formula, shadows, and a red wall that reddens the floor beside it', async () => {
	const { renderer, scene, nodes } = await lit([[[0, -0.5, 0], [8, 1, 8], [0.8, 0.8, 0.8]], [[3.5, 2, 0], [1, 4, 8], [0.9, 0.05, 0.05]], [[-2, 1.5, 0], [1, 0.2, 1], [0.8, 0.8, 0.8]]]);
	scene.add(new SceneNode({ position: [0, 3, 0], attachment: { kind: 'point-light', color: [1, 1, 1], intensity: 20 } }));
	const straight = await bakeLight(scene, renderer, { texels: 6, bounces: 0, direct: true });
	const e = (x: number, z: number): number => (20 * 3) / Math.hypot(x, 3, z) ** 3 / Math.PI;
	near(mapAt(straight, nodes[0]!, [1, 0, 1]), Array(3).fill(e(1, 1)), 0.03, 'point light');
	near(mapAt(straight, nodes[0]!, [-3.6, 0, 0]), [0, 0, 0], 1e-3, 'shadow of the shelf');
	straight.dispose();
	const seen: number[] = [], bounced = await bakeLight(scene, renderer, { texels: 6, bounces: 2, samples: 128, onProgress: (p) => seen.push(p) }), by = mapAt(bounced, nodes[0]!, [2.7, 0, 0.5]), far = mapAt(bounced, nodes[0]!, [-3.6, 0, 3]);
	// The wall's direct light there, about 0.41, times its red 0.9 and the 0.46 of the floor's view that it fills.
	assert.ok(Math.abs(by[0] - 0.17) < 0.03 && by[0] > by[1] * 5, `beside the wall ${by}`);
	assert.ok(far[0] < by[0] / 3, `far from it ${far}`);
	assert.equal(seen.at(-1), 1);
	const stop = new AbortController();
	stop.abort();
	await assert.rejects(async () => bakeLight(scene, renderer, { signal: stop.signal }), /abort/i);
});

test('physics: around() measures a scaled mesh whose middle is elsewhere', () => {
	const g = createBoxGeometry(1), up = new SceneNode({ scale: [2, 2, 2] }), n = new SceneNode({ position: [0, 3, 0], scale: [1, 0.5, 1] });
	const moved = { ...g, positions: g.positions.map((v, i) => v + (i % 3 === 1 ? 0.5 : 0)), bounds: { min: [-0.5, 0, -0.5] as Vec3, max: [0.5, 1, 0.5] as Vec3 } };
	n.attachment = { kind: 'mesh', geometry: { value: moved }, material: { value: {} } } as never;
	up.add(n);
	const s = around(n);
	near([s.volume], [4], 1e-6, 'volume');
	near(s.center, [0, 0.5, 0], 1e-6, 'middle');
	const w = createPhysics();
	w.add(new SceneNode({ position: [0, -0.5, 0] }), { shape: box([20, 1, 20]), kind: 'fixed' });
	w.add(n, { shape: s });
	for (let i = 0; i < 180; i++) w.step();
	w.update(0);
	up.updateWorldMatrices();
	// It stands on its foot, where its own middle is.
	near(at(n), [0, 0, 0], 0.06, 'at rest');
});
