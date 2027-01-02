// Rigid bodies: things that fall, bump, stack, slide and hang together. Contacts and joints are solved in small substeps
// with soft pushes, which keeps stacks still and joints together without many rounds. What rests is put to sleep.
import type { SceneNode } from '../core/index.ts';
import { decomposeTRS, type Quat, type Vec3 } from '../math/index.ts';
import { touch, type Placed } from './contact.ts';
import { back, quatTimes, settle, times } from './settle.ts';
import type { Shape } from './shapes.ts';

export { around, ball, box, capsule, compound, cylinder, hull, mesh, type Shape } from './shapes.ts';
export { createCar, type Car, type CarOptions, type Wheel } from './car.ts';
export { createCloth, type Cloth, type ClothOptions } from './cloth.ts';
export { castRay, type RayTouch } from './ray.ts';
export { createRemotePhysics, type RemoteBody, type RemoteJoint, type RemotePhysics } from './remote.ts';
export { servePhysics, type Served } from './serve.ts';
export { createSoftBody, type SoftBody, type SoftBodyOptions } from './soft.ts';
export { createWalker, type Walker, type WalkerOptions } from './walker.ts';

export interface BodyOptions {
	/** Its shape, in the world's units: a node's `scale` doesn't change it. `around(node)` measures a mesh, scale and all. */
	readonly shape: Shape;
	/**
	 * `'moving'` (default): gravity and everything else moves it. `'fixed'`: it stays where it is. `'driven'`: it goes
	 * where its node is put, and pushes what is in its way: lifts, doors, a hand.
	 */
	readonly kind?: 'moving' | 'fixed' | 'driven';
	/** Its weight in kilograms (default: `density` times its volume). */
	readonly mass?: number;
	/** Kilograms to a cubic unit (default 1000: water). */
	readonly density?: number;
	/** How well it grips (default 0.6; 0: ice). Of two that touch, the mean of both (geometric) counts. */
	readonly friction?: number;
	/** Share of its speed that it comes back up with (default 0). The larger of two counts. */
	readonly bounce?: number;
	/** How fast it slows down by itself: a share of its speed a second (default 0.05), of its spin (default 0.2). */
	readonly drag?: number;
	readonly spinDrag?: number;
	/** How much of gravity it feels (default 1). */
	readonly gravity?: number;
	/** Keeps it upright: it doesn't turn. */
	readonly upright?: boolean;
	/** It only notices what touches it (`onTouch`), and stops nothing. */
	readonly sensor?: boolean;
	/** Bits for the groups it is in (default 1), and for those it bumps into (default: all). */
	readonly group?: number;
	readonly hits?: number;
	readonly velocity?: Readonly<Vec3>;
	readonly spin?: Readonly<Vec3>;
}

export interface Body {
	readonly node: SceneNode;
	readonly shape: Shape;
	readonly kind: 'moving' | 'fixed' | 'driven';
	readonly mass: number;
	/** Its velocity in units a second, and its spin in radians a second about each axis: read them, or set them by `push()` and `turn()`. */
	readonly velocity: Vec3;
	readonly spin: Vec3;
	readonly asleep: boolean;
	friction: number;
	bounce: number;
	gravity: number;
	/** What touches it: the other, the way from this one to it, and how hard they press (newton-seconds, in the last step). */
	readonly touching: readonly { readonly other: Body; readonly normal: Vec3; readonly press: number }[];
	/** A knock of so many newton-seconds (kilograms times the speed it adds), at a point of the world (default: its center). */
	push(impulse: Readonly<Vec3>, at?: Readonly<Vec3>): void;
	/** A twist: newton-metre-seconds about each axis. */
	turn(impulse: Readonly<Vec3>): void;
	/** Puts it elsewhere, standing still. */
	place(position: Readonly<Vec3>, quaternion?: Readonly<Quat>): void;
	wake(): void;
	/** Takes it, and its joints, out of the world. Its node stays. */
	remove(): void;
}

export interface JointOptions {
	/**
	 * `'ball'` (default): held together at a point, turning any way. `'hinge'`: about `axis` only. `'slide'`: along `axis`
	 * only. `'fixed'`: not at all. `'rope'`: no farther apart than `max`. `'spring'`: pulled to `length`.
	 */
	readonly kind?: 'ball' | 'hinge' | 'slide' | 'fixed' | 'rope' | 'spring';
	/** Where it holds, in the world (default: the first body's center). For a rope or spring, on the first; `to` is on the second. */
	readonly at?: Readonly<Vec3>;
	readonly to?: Readonly<Vec3>;
	/** Which way a hinge turns about, or a slide goes along, in the world (default up). */
	readonly axis?: Readonly<Vec3>;
	/** How far it turns (radians) or goes (units), from how it is now. */
	readonly min?: number;
	readonly max?: number;
	/** A spring's length at rest (default: as it is now), its swings a second (default 2) and how fast they die (0: never; default 0.3; 1: at once). */
	readonly length?: number;
	readonly swings?: number;
	readonly damping?: number;
	/** Drives a hinge (radians a second) or slide (units a second), with at most `strength` (newton-metres or newtons; default: any). */
	readonly speed?: number;
	readonly strength?: number;
	/** Whether the two bump into one another (default `false`). */
	readonly collide?: boolean;
}

export interface Joint {
	/** Change these at any time: a motor's speed and strength. */
	speed: number | undefined;
	strength: number;
	/** How far it has turned or gone. */
	readonly position: number;
	remove(): void;
}

export interface PhysicsOptions {
	/** Default: 9.81 down. */
	readonly gravity?: Readonly<Vec3>;
	/** Seconds to a step (default 1/60). */
	readonly step?: number;
	/** Parts each step is solved in (default 4): more hold heavier things on lighter ones. */
	readonly substeps?: number;
}

export interface Physics {
	readonly gravity: Vec3;
	readonly bodies: readonly Body[];
	/** Makes a body of `node`, where it is now. */
	add(node: SceneNode, options: BodyOptions): Body;
	/** Joins `a` to `b`, or to the world. */
	join(a: Body, b: Body | null, options?: JointOptions): Joint;
	/** Moves everything on by `dt` seconds, in steps of the same length, and puts the nodes where the bodies are: call it once a frame. */
	update(dt: number): void;
	/** One step. */
	step(): void;
	/** Called when two begin to touch: how hard they hit (the speed they met with), and where. */
	onTouch?: ((a: Body, b: Body, hit: { readonly at: Vec3; readonly normal: Vec3; readonly speed: number }) => void) | undefined;
	/** Called when two no longer touch. */
	onPart?: ((a: Body, b: Body) => void) | undefined;
	/** Everything whose shape is within `radius` of `at`: for explosions, and for whether there is room. */
	near(at: Readonly<Vec3>, radius: number): Body[];
}

type M3 = Float64Array;
const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const sub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const long = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);
const unit = (v: ArrayLike<number>): Vec3 => {
	const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
	return [v[0]! / l, v[1]! / l, v[2]! / l];
};

/** @internal */
export class Thing implements Body {
	/** Where its center of mass is, and how it is turned: now, and a step ago. */
	readonly x: Vec3 = [0, 0, 0];
	q: Quat = [0, 0, 0, 1];
	readonly x0: Vec3 = [0, 0, 0];
	q0: Quat = [0, 0, 0, 1];
	readonly R: M3 = new Float64Array(9);
	/** Where its numbers are while a step is solved: see `step()`. */
	at = 0;
	/** 1 / mass, 1 / moments in its own space, and in the world: 0 for what others don't move, and while it sleeps. */
	im: number;
	private readonly _own: M3 = new Float64Array(9);
	readonly I: M3 = new Float64Array(9);
	readonly velocity: Vec3;
	readonly spin: Vec3;
	readonly placed: Placed[];
	readonly min: Vec3 = [0, 0, 0];
	readonly max: Vec3 = [0, 0, 0];
	readonly mass: number;
	readonly kind: 'moving' | 'fixed' | 'driven';
	readonly shape: Shape;
	/** The pairs that press on it. */
	pairs: Pair[] = [];
	get touching(): { other: Body; normal: Vec3; press: number }[] {
		return this.pairs.map(({ a, b, points, press }) => ({ other: a === this ? b : a, normal: Array.from(rows.subarray(points[0]! + N, points[0]! + N + 3), (v) => (a === this ? v : -v)) as Vec3, press }));
	}
	/** By their numbers: what it touches, of those with higher ones; and, of what it doesn't, how far both may go in all until they could. */
	readonly mates = new Map<number, Pair>();
	readonly clear = new Map<number, number>();
	readonly joints = new Set<Link>();
	/** Where it begins, along the axis that is swept, and how far around it to look. */
	from = 0;
	reach = 0;
	readonly o: BodyOptions;
	friction: number;
	bounce: number;
	gravity: number;
	asleep = false;
	/** Woken since the last step. */
	fresh = false;
	still = 0;
	/** How far any of it has gone, all told. */
	trip = 0;
	/** How far any of it is from its center. */
	readonly size: number;

	constructor(readonly node: SceneNode, readonly world: World, readonly id: number, o: BodyOptions) {
		this.o = o;
		this.shape = o.shape;
		this.kind = o.kind ?? 'moving';
		if (this.kind === 'moving' && o.shape.mesh) throw new Error('ather3d: a mesh() can’t be moved by others: give it a hull(), a compound() or kind: "fixed"');
		this.mass = o.mass ?? (o.density ?? 1000) * o.shape.volume;
		this.friction = o.friction ?? 0.6;
		this.bounce = o.bounce ?? 0;
		this.gravity = o.gravity ?? 1;
		this.velocity = [...(o.velocity ?? [0, 0, 0])] as Vec3;
		this.spin = [...(o.spin ?? [0, 0, 0])] as Vec3;
		this.im = this.kind === 'moving' ? 1 / this.mass : 0;
		if (this.im && !o.upright) {
			const [a, b, c, d, e, f] = o.shape.inertia, det = a * (b * c - f * f) - d * (d * c - e * f) + e * (d * f - b * e), k = this.im / det;
			this._own.set([(b * c - f * f) * k, (e * f - d * c) * k, (d * f - b * e) * k, (e * f - d * c) * k, (a * c - e * e) * k, (d * e - a * f) * k, (d * f - b * e) * k, (d * e - a * f) * k, (a * b - d * d) * k]);
		}
		this.placed = o.shape.hulls.map((hull) => ({ hull, m: [0, 0, 0], p: new Float64Array(hull.points.length), n: new Float64Array(hull.normals.length), e: new Float64Array(hull.edges.length) }));
		this.size = Math.max(0, ...o.shape.hulls.flatMap((h) => Array.from({ length: h.points.length / 3 }, (_, i) => Math.hypot(...sub(h.points.subarray(i * 3), o.shape.center)) + h.round)));
		this.read();
		this.x0.splice(0, 3, ...this.x);
		this.q0 = this.q;
		this.lay();
	}

	/** Takes its place from its node. */
	read(): void {
		let top = this.node;
		while (top.parent) top = top.parent;
		top.updateWorldMatrices();
		const p: Vec3 = [0, 0, 0];
		decomposeTRS(this.node.worldMatrix, p, this.q, [1, 1, 1]);
		this.frame();
		const c = times(this.R, this.shape.center);
		for (let k = 0; k < 3; k++) this.x[k] = p[k]! + c[k]!;
	}
	/** Puts its node where it was `t` of the way through the last step. */
	write(t: number): void {
		const s = dot(this.q, this.q0) + this.q[3] * this.q0[3] < 0 ? -1 : 1, q = this.q.map((v, k) => v * t + this.q0[k]! * (1 - t) * s) as Quat, l = Math.hypot(...q), [x, y, z, w] = q.map((v) => v / l) as Quat;
		const u: Vec3 = [x, y, z], c = this.shape.center, a = cross(u, c), b = cross(u, a);
		const p = this.x.map((v, k) => v * t + this.x0[k]! * (1 - t) - c[k]! - 2 * (w * a[k]! + b[k]!)) as Vec3;
		settle(this.node, p, [x, y, z, w]);
	}
	/** Its turn as a matrix, and its moments in the world. */
	frame(): void {
		const [x, y, z, w] = this.q, R = this.R;
		R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y + z * w); R[2] = 2 * (x * z - y * w);
		R[3] = 2 * (x * y - z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z + x * w);
		R[6] = 2 * (x * z + y * w); R[7] = 2 * (y * z - x * w); R[8] = 1 - 2 * (x * x + y * y);
		if (!this.im) return void this.I.fill(0);
		const o = this._own, I = this.I;
		for (let i = 0; i < 3; i++) {
			// Row i of R times its own moments, times R turned over.
			const a = R[i]!, b = R[3 + i]!, c = R[6 + i]!, u = a * o[0]! + b * o[1]! + c * o[2]!, v = a * o[3]! + b * o[4]! + c * o[5]!, t = a * o[6]! + b * o[7]! + c * o[8]!;
			for (let j = 0; j < 3; j++) I[j * 3 + i] = u * R[j]! + v * R[3 + j]! + t * R[6 + j]!;
		}
	}
	/** Its corners, normals and edges in the world, and the box around it. */
	lay(): void {
		const { R, x, min, max } = this, c = times(R, this.shape.center), m = this.shape.mesh;
		min.fill(Infinity), max.fill(-Infinity);
		if (m) for (let i = 0; i < 8; i++) {
			const p = times(R, [i & 1 ? m.max[0] : m.min[0], i & 2 ? m.max[1] : m.min[1], i & 4 ? m.max[2] : m.min[2]]);
			for (let k = 0; k < 3; k++) (min[k] = Math.min(min[k]!, p[k]! + x[k]!)), (max[k] = Math.max(max[k]!, p[k]! + x[k]!));
		}
		for (const { hull, m: middle, p, n, e } of this.placed) {
			const from = hull.points, { round } = hull;
			for (let k = 0; k < 3; k++) {
				const a = R[k]!, b = R[3 + k]!, d = R[6 + k]!, off = x[k]! - c[k]!;
				let lo = Infinity, hi = -Infinity, sum = 0;
				for (let i = 0; i < p.length; i += 3) {
					const v = a * from[i]! + b * from[i + 1]! + d * from[i + 2]! + off;
					p[i + k] = v;
					sum += v;
					if (v < lo) lo = v;
					if (v > hi) hi = v;
				}
				middle[k] = (sum * 3) / p.length;
				if (lo - round < min[k]!) min[k] = lo - round;
				if (hi + round > max[k]!) max[k] = hi + round;
				for (let i = 0; i < n.length; i += 3) n[i + k] = a * hull.normals[i]! + b * hull.normals[i + 1]! + d * hull.normals[i + 2]!;
				for (let i = 0; i < e.length; i += 3) e[i + k] = a * hull.edges[i]! + b * hull.edges[i + 1]! + d * hull.edges[i + 2]!;
			}
		}
	}
	/** Adds an impulse `s` times `d` at `r` from its center. */
	hit(d: ArrayLike<number>, r: ArrayLike<number>, s: number): void {
		const { velocity: v, spin: w, I, im } = this;
		if (!im) return;
		const a = d[0]! * s, b = d[1]! * s, c = d[2]! * s, x = r[1]! * c - r[2]! * b, y = r[2]! * a - r[0]! * c, z = r[0]! * b - r[1]! * a;
		v[0] += a * im; v[1] += b * im; v[2] += c * im;
		w[0] += I[0]! * x + I[3]! * y + I[6]! * z; w[1] += I[1]! * x + I[4]! * y + I[7]! * z; w[2] += I[2]! * x + I[5]! * y + I[8]! * z;
	}
	twist(d: ArrayLike<number>, s: number): void {
		const a = times(this.I, d), w = this.spin;
		w[0] += a[0] * s; w[1] += a[1] * s; w[2] += a[2] * s;
	}
	/** Takes its speed to `f`, where steps are solved, and back. */
	give(f: Float64Array): void {
		const o = this.at, { velocity: v, spin: w } = this;
		f[o] = v[0]; f[o + 1] = v[1]; f[o + 2] = v[2]; f[o + 3] = w[0]; f[o + 4] = w[1]; f[o + 5] = w[2]; f[o + 6] = this.im;
	}
	take(f: Float64Array): void {
		const o = this.at, { velocity: v, spin: w } = this;
		v[0] = f[o]!; v[1] = f[o + 1]!; v[2] = f[o + 2]!; w[0] = f[o + 3]!; w[1] = f[o + 4]!; w[2] = f[o + 5]!;
	}
	move(h: number, f: Float64Array): void {
		const { x, at: o, q } = this, v0 = f[o]! * h, v1 = f[o + 1]! * h, v2 = f[o + 2]! * h, w0 = f[o + 3]! * h, w1 = f[o + 4]! * h, w2 = f[o + 5]! * h;
		x[0] += v0; x[1] += v1; x[2] += v2;
		f[o + 7]! += v0; f[o + 8]! += v1; f[o + 9]! += v2; f[o + 10]! += w0; f[o + 11]! += w1; f[o + 12]! += w2;
		const [a, b, c, d] = q, i = w0 * 0.5, j = w1 * 0.5, k = w2 * 0.5;
		const e = a + i * d + j * c - k * b, g = b - i * c + j * d + k * a, l = c + i * b - j * a + k * d, m = d - i * a - j * b - k * c, n = 1 / Math.sqrt(e * e + g * g + l * l + m * m);
		this.q = [e * n, g * n, l * n, m * n];
	}
	push(impulse: Readonly<Vec3>, at?: Readonly<Vec3>): void {
		this.wake();
		this.hit(impulse, at ? sub(at, this.x) : [0, 0, 0], 1);
	}
	turn(impulse: Readonly<Vec3>): void {
		this.wake();
		this.twist(impulse, 1);
	}
	place(position: Readonly<Vec3>, quaternion?: Readonly<Quat>): void {
		this.wake();
		if (quaternion) this.q = [...quaternion] as Quat;
		this.frame();
		const c = times(this.R, this.shape.center);
		this.trip += Math.hypot(...position.map((v, k) => v + c[k]! - this.x[k]!)) + 7 * this.size;
		for (let k = 0; k < 3; k++) (this.x0[k] = this.x[k] = position[k]! + c[k]!), (this.velocity[k] = this.spin[k] = 0);
		this.q0 = this.q;
		this.lay();
		this.write(1);
	}
	wake(): void {
		this.still = 0;
		if (!this.asleep) return;
		this.asleep = false;
		this.fresh = true;
		this.im = 1 / this.mass;
		this.frame();
	}
	rest(): void {
		this.asleep = true;
		this.im = 0;
		this.velocity.fill(0), this.spin.fill(0);
		this.x0.splice(0, 3, ...this.x), (this.q0 = this.q);
		this.frame();
	}
	remove(): void {
		this.world.drop(this);
	}
}

/**
 * A touching point is a row of numbers in `rows`, known by where it starts: where it is on each body, in its own space (0
 * and 3), how far apart at the start (6), what each way took (7 to 9: off, and two across), how fast they met (10) and the
 * most it took (11). Then the three ways it holds, 16 numbers each (from 12, 28 and 44): the way itself, how a push along
 * it turns each body (3 and 6: the arm; 9 and 12: given its moments), and how much they resist (15). Last, the first two
 * ways as the first body sees them (60 and 63), how far apart they were when they were found
 * (66), and how far they have slid since, both ways across (67).
 */
type Point = number;
const N = 12, U = 28, V = 44, ROW = 69;
let rows = new Float32Array(ROW * 256);
const spare: Point[] = [];
let used = 0;
const row = (): Point => {
	const p = spare.pop() ?? used++ * ROW;
	if (p + ROW > rows.length) {
		const more = new Float32Array(rows.length * 2);
		more.set(rows);
		rows = more;
	}
	rows.fill(0, p + 7, p + N);
	return p;
};
/** Fills in the way at `o` along (`x`, `y`, `z`), for arms from each center. */
const lay = (o: number, x: number, y: number, z: number, { I, im }: Thing, { I: J, im: jm }: Thing, r0: number, r1: number, r2: number, s0: number, s1: number, s2: number): void => {
	const p = rows, a = r1 * z - r2 * y, b = r2 * x - r0 * z, c = r0 * y - r1 * x, d = s1 * z - s2 * y, e = s2 * x - s0 * z, f = s0 * y - s1 * x;
	const i = I[0]! * a + I[3]! * b + I[6]! * c, j = I[1]! * a + I[4]! * b + I[7]! * c, k = I[2]! * a + I[5]! * b + I[8]! * c;
	const l = J[0]! * d + J[3]! * e + J[6]! * f, m = J[1]! * d + J[4]! * e + J[7]! * f, n = J[2]! * d + J[5]! * e + J[8]! * f;
	p[o] = x; p[o + 1] = y; p[o + 2] = z;
	p[o + 3] = a; p[o + 4] = b; p[o + 5] = c; p[o + 6] = d; p[o + 7] = e; p[o + 8] = f;
	p[o + 9] = i; p[o + 10] = j; p[o + 11] = k; p[o + 12] = l; p[o + 13] = m; p[o + 14] = n;
	p[o + 15] = 1 / (im + jm + a * i + b * j + c * k + d * l + e * m + f * n);
};
/** All three ways: `n` off, `u` across, and the one across both. */
const layAll = (p: Point, a: Thing, b: Thing, n0: number, n1: number, n2: number, u0: number, u1: number, u2: number, r0: number, r1: number, r2: number, s0: number, s1: number, s2: number): void => {
	lay(p + N, n0, n1, n2, a, b, r0, r1, r2, s0, s1, s2);
	lay(p + U, u0, u1, u2, a, b, r0, r1, r2, s0, s1, s2);
	lay(p + V, n1 * u2 - n2 * u1, n2 * u0 - n0 * u2, n0 * u1 - n1 * u0, a, b, r0, r1, r2, s0, s1, s2);
};
const near = (a: Point, b: Point, o: number): boolean => (rows[a + o]! - rows[b + o]!) ** 2 + (rows[a + o + 1]! - rows[b + o + 1]!) ** 2 + (rows[a + o + 2]! - rows[b + o + 2]!) ** 2 < 9e-4;
/** How fast `b` leaves `a` along the way at `o`. */
const leaving = (a: Thing, b: Thing, o: number): number => {
	const v = a.velocity, w = a.spin, u = b.velocity, t = b.spin, p = rows;
	return (u[0] - v[0]) * p[o]! + (u[1] - v[1]) * p[o + 1]! + (u[2] - v[2]) * p[o + 2]! + t[0] * p[o + 6]! + t[1] * p[o + 7]! + t[2] * p[o + 8]! - w[0] * p[o + 3]! - w[1] * p[o + 4]! - w[2] * p[o + 5]!;
};
const apart = (a: Thing, b: Thing, o: number, s: number): void => {
	const v = a.velocity, w = a.spin, u = b.velocity, t = b.spin, p = rows, i = s * a.im, j = s * b.im, x = p[o]!, y = p[o + 1]!, z = p[o + 2]!;
	v[0] -= x * i; v[1] -= y * i; v[2] -= z * i; w[0] -= p[o + 9]! * s; w[1] -= p[o + 10]! * s; w[2] -= p[o + 11]! * s;
	u[0] += x * j; u[1] += y * j; u[2] += z * j; t[0] += p[o + 12]! * s; t[1] += p[o + 13]! * s; t[2] += p[o + 14]! * s;
};

/** `turn`: how `b` was turned, seen from `a`, when its points were found. */
interface Pair { readonly a: Thing; readonly b: Thing; points: Point[]; round: number; begun: boolean; turn: Quat; press: number }
const seen = ({ q: [a, b, c, d] }: Thing, { q: [e, f, g, h] }: Thing): Quat => [d * e - a * h - b * g + c * f, d * f + a * g - b * h - c * e, d * g - a * f + b * e - c * h, d * h + a * e + b * f + c * g];
/** Brings a pair's points up to date, if it touches where it did: neither has slid a centimeter over the other, nor turned as much. */
const follow = ({ a, b, points, turn }: Pair): boolean => {
	const t = seen(a, b), R = a.R, S = b.R, size = Math.min(a.size, b.size), p = rows;
	if ((1 - Math.abs(t[0] * turn[0] + t[1] * turn[1] + t[2] * turn[2] + t[3] * turn[3])) * size * size > 1.2e-5) return false;
	const c0 = b.x[0] - a.x[0], c1 = b.x[1] - a.x[1], c2 = b.x[2] - a.x[2];
	for (let i = 0; i < points.length; i++) {
		const o = points[i]!, x = p[o]!, y = p[o + 1]!, z = p[o + 2]!, e = p[o + 3]!, f = p[o + 4]!, g = p[o + 5]!, n = p[o + 60]!, m = p[o + 61]!, l = p[o + 62]!, u = p[o + 63]!, v = p[o + 64]!, w = p[o + 65]!;
		const r0 = R[0]! * x + R[3]! * y + R[6]! * z, r1 = R[1]! * x + R[4]! * y + R[7]! * z, r2 = R[2]! * x + R[5]! * y + R[8]! * z;
		const s0 = S[0]! * e + S[3]! * f + S[6]! * g, s1 = S[1]! * e + S[4]! * f + S[7]! * g, s2 = S[2]! * e + S[5]! * f + S[8]! * g;
		const n0 = R[0]! * n + R[3]! * m + R[6]! * l, n1 = R[1]! * n + R[4]! * m + R[7]! * l, n2 = R[2]! * n + R[5]! * m + R[8]! * l;
		const d0 = c0 + s0 - r0, d1 = c1 + s1 - r1, d2 = c2 + s2 - r2, off = d0 * n0 + d1 * n1 + d2 * n2;
		if (Math.abs(off - p[o + 66]!) > 0.01 || d0 * d0 + d1 * d1 + d2 * d2 - off * off > 1e-4) return false;
		// Both are pushed at one place, halfway along what they slid: or it would turn them.
		const t0 = (d0 - n0 * off) / 2, t1 = (d1 - n1 * off) / 2, t2 = (d2 - n2 * off) / 2;
		p[o + 6] = off;
		p[o + 11] = 0;
		const u0 = R[0]! * u + R[3]! * v + R[6]! * w, u1 = R[1]! * u + R[4]! * v + R[7]! * w, u2 = R[2]! * u + R[5]! * v + R[8]! * w;
		p[o + 67] = (t0 * u0 + t1 * u1 + t2 * u2) * 2;
		p[o + 68] = (t0 * (n1 * u2 - n2 * u1) + t1 * (n2 * u0 - n0 * u2) + t2 * (n0 * u1 - n1 * u0)) * 2;
		layAll(o, a, b, n0, n1, n2, u0, u1, u2, r0 + t0, r1 + t1, r2 + t2, s0 - t0, s1 - t1, s2 - t2);
	}
	return true;
};

/** How soft a push is: for `hz` swings a second, damped by `z`, in steps of `h`. */
const soft = (hz: number, z: number, h: number): readonly [rate: number, mass: number, keep: number] => {
	const w = 2 * Math.PI * hz, a = 2 * z + h * w, b = h * w * a, c = 1 / (1 + b);
	return [w / a, b * c, c];
};

const PULL = 10;
/** Pushes pairs apart at their points; `first`: with what held them the time before. `soft` and `held`: how, for two that move and for one that does. */
function solve(F: Float64Array, duo: Int32Array, grips: Float64Array, list: Int32Array, h: number, soft: readonly [number, number, number], held: readonly [number, number, number], pushing: boolean, first: boolean): void {
	const p = rows;
	for (let D = 0; D < grips.length; D++) {
		const A = duo[D * 4]!, B = duo[D * 4 + 1]!, end = duo[D * 4 + 6]!, grip = grips[D]!, way = duo[D * 4 + 3] ? soft : held, rate = way[0], mass = way[1], keep = way[2], im = F[A + 6]!, jm = F[B + 6]!;
		const x = F[B + 7]! - F[A + 7]!, y = F[B + 8]! - F[A + 8]!, z = F[B + 9]! - F[A + 9]!, i = F[A + 10]!, j = F[A + 11]!, k = F[A + 12]!, e = F[B + 10]!, f = F[B + 11]!, g = F[B + 12]!;
		let v0 = F[A]!, v1 = F[A + 1]!, v2 = F[A + 2]!, w0 = F[A + 3]!, w1 = F[A + 4]!, w2 = F[A + 5]!, u0 = F[B]!, u1 = F[B + 1]!, u2 = F[B + 2]!, t0 = F[B + 3]!, t1 = F[B + 4]!, t2 = F[B + 5]!;
		for (let n = duo[D * 4 + 2]!; n < end; n++) {
			const o = list[n]!;
			let r = p[o + 8]!, q = p[o + 9]!;
			// Friction first (28 and 44: across): what presses matters more, so that comes last.
			if (grip) {
				let c = r, d = q;
				if (!first) {
					// It stops what slides, and pulls back what little has slid.
					const l0 = u0 - v0, l1 = u1 - v1, l2 = u2 - v2, pull = pushing ? PULL : 0;
					r -= p[o + 43]! * (pull * p[o + 67]! + l0 * p[o + 28]! + l1 * p[o + 29]! + l2 * p[o + 30]! + t0 * p[o + 34]! + t1 * p[o + 35]! + t2 * p[o + 36]! - w0 * p[o + 31]! - w1 * p[o + 32]! - w2 * p[o + 33]!);
					q -= p[o + 59]! * (pull * p[o + 68]! + l0 * p[o + 44]! + l1 * p[o + 45]! + l2 * p[o + 46]! + t0 * p[o + 50]! + t1 * p[o + 51]! + t2 * p[o + 52]! - w0 * p[o + 47]! - w1 * p[o + 48]! - w2 * p[o + 49]!);
					const l = Math.sqrt(r * r + q * q), most = grip * p[o + 7]!;
					if (l > most) (r *= most / l), (q *= most / l);
					(p[o + 8] = r), (p[o + 9] = q);
					(c = r - c), (d = q - d);
				}
				const f0 = p[o + 28]! * c + p[o + 44]! * d, f1 = p[o + 29]! * c + p[o + 45]! * d, f2 = p[o + 30]! * c + p[o + 46]! * d;
				v0 -= f0 * im; v1 -= f1 * im; v2 -= f2 * im; w0 -= p[o + 37]! * c + p[o + 53]! * d; w1 -= p[o + 38]! * c + p[o + 54]! * d; w2 -= p[o + 39]! * c + p[o + 55]! * d;
				u0 += f0 * jm; u1 += f1 * jm; u2 += f2 * jm; t0 += p[o + 40]! * c + p[o + 56]! * d; t1 += p[o + 41]! * c + p[o + 57]! * d; t2 += p[o + 42]! * c + p[o + 58]! * d;
			}
			const n0 = p[o + 12]!, n1 = p[o + 13]!, n2 = p[o + 14]!, was = p[o + 7]!;
			let by = was;
			if (!first) {
				// How far apart they are by now.
				const s = p[o + 6]! + x * n0 + y * n1 + z * n2 + e * p[o + 18]! + f * p[o + 19]! + g * p[o + 20]! - i * p[o + 15]! - j * p[o + 16]! - k * p[o + 17]!, m = -p[o + 27]!;
				const speed = (u0 - v0) * n0 + (u1 - v1) * n1 + (u2 - v2) * n2 + t0 * p[o + 18]! + t1 * p[o + 19]! + t2 * p[o + 20]! - w0 * p[o + 15]! - w1 * p[o + 16]! - w2 * p[o + 17]!;
				by = Math.max(-was, s > 0 ? m * (speed + s / h) : pushing ? m * mass * (speed + Math.max(rate * s, -4)) - keep * was : m * speed);
				p[o + 7] = was + by;
				if (was + by > p[o + 11]!) p[o + 11] = was + by;
			}
			v0 -= n0 * by * im; v1 -= n1 * by * im; v2 -= n2 * by * im; w0 -= p[o + 21]! * by; w1 -= p[o + 22]! * by; w2 -= p[o + 23]! * by;
			u0 += n0 * by * jm; u1 += n1 * by * jm; u2 += n2 * by * jm; t0 += p[o + 24]! * by; t1 += p[o + 25]! * by; t2 += p[o + 26]! * by;
		}
		F[A] = v0; F[A + 1] = v1; F[A + 2] = v2; F[A + 3] = w0; F[A + 4] = w1; F[A + 5] = w2;
		F[B] = u0; F[B + 1] = u1; F[B + 2] = u2; F[B + 3] = t0; F[B + 4] = t1; F[B + 5] = t2;
	}
}

/** One thing a joint holds: along `d` at a point (`turn` false), or about it. */
interface Row { d: Vec3; turn: boolean; error: number; lo: number; hi: number; speed?: number | undefined; k?: readonly [number, number, number] }

class Link implements Joint {
	speed: number | undefined;
	strength: number;
	position = 0;
	readonly held: number[] = [];
	private readonly _pa: Vec3;
	private readonly _pb: Vec3;
	private readonly _axis: Vec3;
	private readonly _axisB: Vec3;
	private readonly _side: Vec3;
	private readonly _sideB: Vec3;
	private readonly _length: number;
	private readonly _point: Vec3 = [0, 0, 0];

	/** `b` is the body that is joined, `a` the one it is joined to: that way it turns and goes forward. */
	constructor(readonly world: World, readonly a: Thing, readonly b: Thing, readonly o: JointOptions) {
		const far = o.kind === 'rope' || o.kind === 'spring', at = o.at ?? b.x, to = far ? o.to ?? a.x : at, axis = unit(o.axis ?? [0, 1, 0]), side = unit(cross(axis, Math.abs(axis[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0]));
		(this._pa = back(a.R, sub(to, a.x))), (this._pb = back(b.R, sub(at, b.x)));
		(this._axis = back(a.R, axis)), (this._axisB = back(b.R, axis)), (this._side = back(a.R, side)), (this._sideB = back(b.R, side));
		this.speed = o.speed;
		this.strength = o.strength ?? Infinity;
		this._length = o.length ?? Math.hypot(...sub(this.ends()[2], this.ends()[3]));
	}
	/** From each center to its end of the joint, and where those are. */
	ends(): [Vec3, Vec3, Vec3, Vec3] {
		const { a, b } = this, ra = times(a.R, this._pa), rb = times(b.R, this._pb);
		return [ra, rb, ra.map((v, k) => v + a.x[k]!) as Vec3, rb.map((v, k) => v + b.x[k]!) as Vec3];
	}
	rows(h: number, pa: Vec3, pb: Vec3): Row[] {
		const { a, b, o } = this, kind = o.kind ?? 'ball', off = sub(pb, pa), free = { lo: -Infinity, hi: Infinity }, rows: Row[] = [];
		if (kind === 'rope' || kind === 'spring') {
			const l = Math.hypot(...off), d: Vec3 = l > 1e-9 ? unit(off) : [0, 1, 0];
			return kind === 'rope' ? [{ d, turn: false, error: l - (o.max ?? this._length), lo: -Infinity, hi: 0 }] : [{ d, turn: false, error: l - this._length, ...free, k: soft(o.swings ?? 2, o.damping ?? 0.3, h) }];
		}
		const axis = times(a.R, this._axis), side = times(a.R, this._side), third = cross(axis, side), axisB = times(b.R, this._axisB), sideB = times(b.R, this._sideB);
		const slide = kind === 'slide';
		// What of the point is held (but for a slide, all of it at once: see solve()), then what of the turning.
		if (slide) for (const d of [side, third]) rows.push({ d, turn: false, error: dot(off, d), ...free });
		if (kind !== 'ball') {
			const tilt = cross(axis, axisB);
			rows.push({ d: side, turn: true, error: dot(tilt, side), ...free }, { d: third, turn: true, error: dot(tilt, third), ...free });
			let angle = Math.atan2(dot(sideB, third), dot(sideB, side));
			if (kind !== 'hinge') rows.push({ d: axis, turn: true, error: angle, ...free });
			if (kind === 'fixed') return rows;
			// Full turns are counted.
			if (kind === 'hinge') angle += Math.round((this.position - angle) / (2 * Math.PI)) * 2 * Math.PI;
			this.position = slide ? dot(off, axis) : angle;
			const { min = -Infinity, max = Infinity } = o, turn = !slide;
			// Always both ends, so that each keeps its place.
			rows.push({ d: axis, turn, error: Math.min(1e3, this.position - min), lo: 0, hi: Infinity }, { d: axis, turn, error: Math.max(-1e3, this.position - max), lo: -Infinity, hi: 0 });
			if (this.speed !== undefined) rows.push({ d: axis, turn, error: 0, lo: -this.strength * h, hi: this.strength * h, speed: this.speed });
		}
		return rows;
	}
	solve(h: number, pushing: boolean, first: boolean, stiff: readonly [number, number, number]): void {
		const { a, b, held } = this, [ra, rb, pa, pb] = this.ends(), kind = this.o.kind ?? 'ball';
		if (kind === 'ball' || kind === 'hinge' || kind === 'fixed') {
			const point = this._point, hold = (d: ArrayLike<number>): void => (a.hit(d, ra, -1), b.hit(d, rb, 1));
			if (first) hold(point);
			else {
				// How the ends give way to a push along each axis, turned round: the push that stops them.
				const K = [0, 1, 2].map((k): Vec3 => {
					const d: Vec3 = [+(k === 0), +(k === 1), +(k === 2)], u = cross(times(a.I, cross(ra, d)), ra), v = cross(times(b.I, cross(rb, d)), rb);
					return d.map((e, i) => e * (a.im + b.im) + u[i]! + v[i]!) as Vec3;
				}) as [Vec3, Vec3, Vec3], wa = cross(a.spin, ra), wb = cross(b.spin, rb), [rate, mass, keep] = pushing ? stiff : [0, 1, 0];
				const v = wb.map((w, k) => -(b.velocity[k]! + w - a.velocity[k]! - wa[k]! + rate * (pb[k]! - pa[k]!)) * mass) as Vec3, yz = cross(K[1], K[2]), det = dot(K[0], yz);
				const by = [dot(v, yz) / det, dot(v, cross(K[2], K[0])) / det, dot(v, cross(K[0], K[1])) / det].map((x, k) => x - keep * point[k]!) as Vec3;
				for (let k = 0; k < 3; k++) point[k]! += by[k]!;
				hold(by);
			}
		}
		this.rows(h, pa, pb).forEach(({ d, turn, error, lo, hi, speed, k }, i) => {
			const xa = turn ? d : cross(ra, d), xb = turn ? d : cross(rb, d), m = 1 / ((turn ? 0 : a.im + b.im) + dot(xa, times(a.I, xa)) + dot(xb, times(b.I, xb)));
			const add = (s: number): void => {
				if (turn) a.twist(d, -s), b.twist(d, s);
				else a.hit(d, ra, -s), b.hit(d, rb, s);
			};
			if (first) return add((held[i] ??= 0));
			const v = (turn ? 0 : dot(b.velocity, d) - dot(a.velocity, d)) + dot(b.spin, xb) - dot(a.spin, xa), [rate, mass, keep] = k ?? stiff;
			let by: number;
			if (speed !== undefined) by = -m * (v - speed);
			// Not there yet: it may come just as far as the end in this step.
			else if ((lo === 0 && error > 0) || (hi === 0 && error < 0)) by = -m * (v + error / h);
			else if (pushing || k) by = -m * mass * (v + rate * error) - keep * held[i]!;
			else by = -m * v;
			const was = held[i]!;
			add((held[i] = Math.min(hi, Math.max(lo, was + by))) - was);
		});
	}
	remove(): void {
		this.world.links.delete(this);
		for (const t of [this.a, this.b]) t.joints.delete(this), t.wake();
	}
}

class World implements Physics {
	readonly gravity: Vec3;
	readonly bodies: Thing[] = [];
	readonly links = new Set<Link>();
	onTouch: Physics['onTouch'];
	onPart: Physics['onPart'];
	private readonly _dt: number;
	private readonly _parts: number;
	private readonly _pairs = new Set<Pair>();
	private readonly _order: Thing[] = [];
	private _ground: Thing | undefined;
	private _owed = 0;
	private _round = 0;
	private _next = 1;

	constructor(o: PhysicsOptions) {
		this.gravity = [...(o.gravity ?? [0, -9.81, 0])] as Vec3;
		this._dt = o.step ?? 1 / 60;
		this._parts = o.substeps ?? 4;
	}
	add(node: SceneNode, options: BodyOptions): Thing {
		const t = new Thing(node, this, this._next++, options);
		this.bodies.push(t), this._order.push(t);
		return t;
	}
	drop(t: Thing): void {
		const i = this.bodies.indexOf(t);
		if (i < 0) return;
		this.bodies.splice(i, 1), this._order.splice(this._order.indexOf(t), 1);
		for (const l of [...t.joints]) l.remove();
		for (const p of this._pairs) if (p.a === t || p.b === t) this._end(p);
	}
	join(a: Body, b: Body | null, options: JointOptions = {}): Link {
		this._ground ??= new Thing({ worldMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), parent: null, updateWorldMatrices() {} } as unknown as SceneNode, this, 0, { kind: 'fixed', shape: { hulls: [], volume: 0, center: [0, 0, 0], inertia: [1, 1, 1, 0, 0, 0] } });
		const l = new Link(this, (b as Thing | null) ?? this._ground, a as Thing, options);
		this.links.add(l);
		for (const t of [l.a, l.b]) t.joints.add(l), t.wake();
		return l;
	}
	update(dt: number): void {
		// After a pause, at most a few steps: not all that were missed.
		this._owed = Math.min(this._owed + dt, this._dt * 8);
		while (this._owed >= this._dt - 1e-9) (this._owed -= this._dt), this.step();
		const t = Math.max(0, this._owed / this._dt);
		for (const b of this.bodies) if (b.kind === 'moving' && !(b.asleep && b.still > 1e9)) b.write(t), b.asleep && (b.still = 1e10);
	}
	near(at: Readonly<Vec3>, radius: number): Body[] {
		const spot: Placed = { hull: { points: new Float32Array(3), faces: [], normals: new Float32Array(), edges: new Float32Array(), round: radius }, m: [...at], p: new Float64Array(at), n: new Float64Array(), e: new Float64Array() };
		return this.bodies.filter((b) => {
			if (at.some((v, k) => v + radius < b.min[k]! || v - radius > b.max[k]!)) return false;
			let met = false;
			this._partsOf(b, at.map((v) => v - radius) as Vec3, at.map((v) => v + radius) as Vec3, (p, m) => void (met ||= typeof touch(p, spot, 0, sub(at, m)) === 'object'));
			return met;
		});
	}
	/** @internal Each convex part of `b` that may touch the box, in the world, and its middle. */
	_partsOf(b: Thing, min: Vec3, max: Vec3, visit: (p: Placed, middle: Vec3, triangle?: number) => void): void {
		for (const p of b.placed) visit(p, p.m);
		const mesh = b.shape.mesh;
		if (!mesh) return;
		const { R, x } = b, lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i < 8; i++) {
			const p = back(R, sub([i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]], x));
			for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k]!, p[k]!)), (hi[k] = Math.max(hi[k]!, p[k]!));
		}
		mesh.near(lo, hi, (i) => {
			const hull = mesh.triangle(i), all = (from: Float32Array, at: ArrayLike<number>): Float64Array => {
				const out = new Float64Array(from.length);
				for (let j = 0; j < from.length; j += 3) {
					const v = times(R, from, j);
					for (let k = 0; k < 3; k++) out[j + k] = v[k]! + at[k]!;
				}
				return out;
			};
			const p = all(hull.points, x);
			const m = [0, 1, 2].map((k) => (p[k]! + p[3 + k]! + p[6 + k]!) / 3) as Vec3;
			visit({ hull, m, p, n: all(hull.normals, [0, 0, 0]), e: all(hull.edges, [0, 0, 0]) }, m, i);
		});
	}
	private _end(p: Pair): void {
		this._pairs.delete(p);
		p.a.mates.delete(p.b.id);
		spare.push(...p.points);
		for (const t of [p.a, p.b]) if (!p.a.o.sensor && !p.b.o.sensor) t.wake();
		if (p.begun) this.onPart?.(p.a, p.b);
	}

	/** Finds what touches what. */
	private _meet(): void {
		const dt = this._dt, list = this.bodies, slack = 0.02;
		// Swept along the axis they are most spread over.
		const mean = [0, 0, 0], spread = [0, 0, 0];
		for (const b of list) for (let k = 0; k < 3; k++) (mean[k]! += b.x[k]! / list.length), (spread[k]! += (b.x[k]! * b.x[k]!) / list.length);
		const axis = [0, 1, 2].reduce((a, k) => (spread[k]! - mean[k]! ** 2 > spread[a]! - mean[a]! ** 2 ? k : a), 0), second = (axis + 1) % 3, third = (axis + 2) % 3;
		// In the order they had the last time, which is nearly the right one.
		const order = this._order;
		for (const b of order) {
			b.reach = slack / 2 + (b.kind !== 'fixed' ? long(...b.velocity) * dt : 0);
			b.from = b.min[axis]! - b.reach;
		}
		order.sort((p, q) => p.from - q.from);
		// Their boxes, in a row: 5 numbers each, so that most are ruled out without a look at the body.
		const boxes = new Float64Array(order.length * 5);
		for (let i = 0; i < order.length; i++) {
			const { min, max, reach: r } = order[i]!, k = i * 5;
			(boxes[k] = max[axis]! + r), (boxes[k + 1] = min[second]! - r), (boxes[k + 2] = max[second]! + r), (boxes[k + 3] = min[third]! - r), (boxes[k + 4] = max[third]! + r);
		}
		// Across, in lanes about two bodies wide each way: only those in the same lane are compared.
		const lanes = (axis: number): readonly [count: number, low: number, width: number] => {
			let low = Infinity, high = -Infinity, wide = 0, n = 0;
			for (const { kind, min, max } of order) if (kind === 'moving') (low = Math.min(low, min[axis]!)), (high = Math.max(high, max[axis]!)), (wide += max[axis]! - min[axis]!), n++;
			const count = Math.min(64, Math.max(1, Math.floor(((high - low) * n) / wide / 2) || 1));
			return [count, low, (high - low) / count || 1];
		}, [na, la, wa] = lanes(second), [nb, lb, wb] = lanes(third), lane = (v: number, n: number, low: number, wide: number): number => Math.min(n - 1, Math.max(0, Math.floor((v - low) / wide) || 0));
		const active: number[][] = Array.from({ length: na * nb }, () => []);
		this._round++;
		for (let i = 0; i < order.length; i++) {
			const it = order[i]!, { from } = it, lo = boxes[i * 5 + 1]!, hi = boxes[i * 5 + 2]!, lo2 = boxes[i * 5 + 3]!, hi2 = boxes[i * 5 + 4]!, a0 = lane(lo, na, la, wa), a1 = lane(hi, na, la, wa), b0 = lane(lo2, nb, lb, wb), b1 = lane(hi2, nb, lb, wb);
			for (let u = a0; u <= a1; u++) for (let v = b0; v <= b1; v++) {
				const all = active[u * nb + v]!, count = all.length;
				let left = 0;
				for (let j = 0; j < count; j++) {
					const n = all[j]!, k = n * 5;
					if (boxes[k]! < from) continue;
					all[left++] = n;
					if (boxes[k + 1]! > hi || boxes[k + 2]! < lo || boxes[k + 3]! > hi2 || boxes[k + 4]! < lo2) continue;
					// Two that share more lanes than one meet in the first of them.
					if ((u > a0 && u > lane(boxes[k + 1]!, na, la, wa)) || (v > b0 && v > lane(boxes[k + 3]!, nb, lb, wb))) continue;
					this._pair(order[n]!, it);
				}
				all[left] = i;
				all.length = left + 1;
			}
		}
		for (const p of this._pairs) if (p.round !== this._round) this._end(p);
	}
	/** Two whose boxes overlap: do they touch, and where? */
	private _pair(o: Thing, it: Thing): void {
		const [a, b] = o.id < it.id ? [o, it] : [it, o], m = a.reach + b.reach, dt = this._dt;
		if (a.kind !== 'moving' && b.kind !== 'moving' && !a.o.sensor && !b.o.sensor) return;
		if (!((a.o.group ?? 1) & (b.o.hits ?? -1)) || !((b.o.group ?? 1) & (a.o.hits ?? -1))) return;
		const old = a.mates.get(b.id);
		if ((a.asleep || a.kind === 'fixed') && (b.asleep || b.kind === 'fixed')) {
			if (old) old.round = this._round;
			return;
		}
		if (!old && a.clear.get(b.id)! > a.trip + b.trip + m) return;
		for (const l of a.joints) if (!l.o.collide && (l.a === b || l.b === b)) return;
		// Two that have hardly moved touch where they did; but what touches at one point may roll on it.
		const kept = !!old && old.points.length > 1 && follow(old);
		let points = kept ? old.points : this._touch(a, b, m);
		if (!points.length) return;
		if (!a.o.sensor && !b.o.sensor && (a.asleep || b.asleep) && points.some((p) => rows[p + 6]! + Math.min(0, leaving(a, b, p + N)) * dt < 0.005)) {
			// One that moves wakes one that sleeps.
			let woke = false;
			for (const [p, q] of [[a, b], [b, a]] as const) if (p.asleep && q.still === 0 && (q.kind === 'moving' || Math.hypot(...q.velocity, ...q.spin) > 1e-4)) p.wake(), (woke = true);
			if (woke) {
				if (kept) follow(old);
				else spare.push(...points), (points = this._touch(a, b, m));
			}
		}
		// What held it a step ago holds it still.
		if (!kept && old) for (const p of points) for (const q of old.points) if (near(p, q, 0) || near(p, q, 3)) {
			rows[p + 7] = rows[q + 7]!;
			// Across, as they lay then.
			for (let k = 0; k < 3; k++) {
				const f = rows[q + U + k]! * rows[q + 8]! + rows[q + V + k]! * rows[q + 9]!;
				(rows[p + 8]! += f * rows[p + U + k]!), (rows[p + 9]! += f * rows[p + V + k]!);
			}
			break;
		}
		if (!old) {
			const pair: Pair = { a, b, points, round: this._round, begun: false, turn: seen(a, b), press: 0 };
			a.mates.set(b.id, pair);
			this._pairs.add(pair);
			return;
		}
		old.round = this._round;
		if (kept) return;
		spare.push(...old.points);
		old.points = points;
		old.turn = seen(a, b);
	}
	private _touch(a: Thing, b: Thing, margin: number): Point[] {
		const out: Point[] = [], { x, R } = a, { x: y, R: S } = b;
		let far = Infinity;
		const lo = (t: Thing): Vec3 => t.min.map((v) => v - margin) as Vec3, hi = (t: Thing): Vec3 => t.max.map((v) => v + margin) as Vec3;
		const meet = (p: Placed, m: Vec3, q: Placed, o: Vec3, i?: number): void => {
			const t = touch(p, q, margin, [o[0] - m[0], o[1] - m[1], o[2] - m[2]]);
			if (typeof t === 'number') return void (far = Math.min(far, t));
			far = 0;
			// A seam between triangles is no edge to bump into.
			const mesh = a.shape.mesh ?? b.shape.mesh, on = a.shape.mesh ? a : b, tri = a.shape.mesh ? p : q;
			if (mesh && Math.abs(dot(tri.n, t.n)) < 0.99 && !mesh.sharp(i!, back(on.R, sub(t.at.slice(on === a ? 0 : 3), on.x)), dot(tri.n, t.n) * (on === a ? 1 : -1) < 0 ? -1 : 1)) return;
			const [n0, n1, n2] = t.n, [u0, u1, u2] = unit(Math.abs(n0) < 0.7 ? [0, n2, -n1] : [-n2, 0, n0]), at = t.at;
			for (let i = 0; i < at.length; i += 7) {
				const r0 = at[i]! - x[0], r1 = at[i + 1]! - x[1], r2 = at[i + 2]! - x[2], s0 = at[i + 3]! - y[0], s1 = at[i + 4]! - y[1], s2 = at[i + 5]! - y[2], p = row();
				for (let k = 0; k < 3; k++) {
					const o = p + k, l = R[k * 3]!, m = R[k * 3 + 1]!, n = R[k * 3 + 2]!;
					rows[o] = l * r0 + m * r1 + n * r2;
					rows[o + 3] = S[k * 3]! * s0 + S[k * 3 + 1]! * s1 + S[k * 3 + 2]! * s2;
					rows[o + 60] = l * n0 + m * n1 + n * n2;
					rows[o + 63] = l * u0 + m * u1 + n * u2;
				}
				rows[p + 6] = rows[p + 66] = at[i + 6]!;
				rows[p + 67] = rows[p + 68] = 0;
				layAll(p, a, b, n0, n1, n2, u0, u1, u2, r0, r1, r2, s0, s1, s2);
				out.push(p);
			}
		};
		if (a.shape.mesh || b.shape.mesh) this._partsOf(a, lo(b), hi(b), (p, m, i) => this._partsOf(b, lo(a), hi(a), (q, o, j) => meet(p, m, q, o, i ?? j)));
		else {
			for (const p of a.placed) for (const q of b.placed) meet(p, p.m, q, q.m);
			if (far > margin) {
				if (a.clear.size > 99) a.clear.clear();
				a.clear.set(b.id, a.trip + b.trip + far);
			}
		}
		return out;
	}

	step(): void {
		const dt = this._dt, h = dt / this._parts, list = this.bodies, { gravity } = this;
		for (const b of list) {
			if (b.pairs.length && !b.asleep) b.pairs = b.kind === 'moving' ? [] : b.pairs.filter((p) => (p.a === b ? p.b : p.a).asleep);
			if (b.kind === 'driven') {
				// As fast as its node was moved.
				const q = b.q;
				b.x0.splice(0, 3, ...b.x);
				b.read();
				const d = quatTimes(b.q, [-q[0], -q[1], -q[2], q[3]]), s = d[3] < 0 ? -2 : 2;
				for (let k = 0; k < 3; k++) (b.velocity[k] = (b.x[k]! - b.x0[k]!) / dt), (b.spin[k] = (d[k]! * s) / dt);
				// It starts from where it was, and gets there as the step goes on.
				(b.q0 = b.q), (b.q = q);
				for (let k = 0; k < 3; k++) [b.x[k], b.x0[k]] = [b.x0[k]!, b.x[k]!];
				b.frame(), b.lay();
			} else if (b.im && !b.asleep) b.x0.splice(0, 3, ...b.x), (b.q0 = b.q);
		}
		this._meet();
		for (const { a, b } of this.links) for (const [p, q] of [[a, b], [b, a]] as const) if (p.asleep && !q.asleep && q.still === 0 && q.kind !== 'fixed') p.wake();
		const goes = (b: Thing): boolean => b.im > 0 && !b.asleep;
		const pairs = [...this._pairs].filter(({ a, b }) => !a.o.sensor && !b.o.sensor && (goes(a) || goes(b))), links = [...this.links].filter(({ a, b }) => goes(a) || goes(b)), awake = list.filter((b) => goes(b) || b.kind === 'driven');
		// Those that were found while one slept are heavier now.
		for (const p of pairs) if (p.a.fresh || p.b.fresh) follow(p);
		for (const b of awake) b.fresh = false;
		const rate = 1 / h, contact = soft(Math.min(60, rate / 4), 10, h), hard = soft(Math.min(60, rate / 2), 10, h), stiff = soft(Math.min(60, rate / 4), 2, h);
		for (const { a, b, points } of pairs) for (const p of points) rows[p + 10] = leaving(a, b, p + N);
		// Solved in plain numbers, side by side: this is where the time goes. 13 to a body: its velocity, its spin, 1 / its
		// mass, and how far it has gone and turned in this step. 4 to a pair: its bodies, its first point's place in the list,
		// and whether both move. A point's friction is its pair's.
		const f = new Float64Array(list.length * 13 + 13), duo = new Int32Array(pairs.length * 4 + 4), grips = new Float64Array(pairs.length), order = new Int32Array(pairs.reduce((n, p) => n + p.points.length, 0));
		let count = 0;
		// What nothing moves shares the first place.
		for (let i = 0; i < list.length; i++) {
			const b = list[i]!;
			b.at = b.im || b.kind === 'driven' ? i * 13 + 13 : 0;
			if (b.at) b.give(f);
		}
		for (let i = 0; i < pairs.length; i++) {
			const { a, b, points } = pairs[i]!;
			(duo[i * 4] = a.at), (duo[i * 4 + 1] = b.at), (duo[i * 4 + 2] = count), (duo[i * 4 + 3] = +(a.im > 0 && b.im > 0)), (grips[i] = Math.sqrt(a.friction * b.friction));
			for (const p of points) order[count++] = p;
		}
		duo[pairs.length * 4 + 2] = count;
		const hold = (soft: readonly [number, number, number], held: typeof soft, pushing: boolean, first: boolean): void => solve(f, duo, grips, order, h, soft, held, pushing, first);
		const join = (pushing: boolean, first: boolean): void => {
			for (const l of links) l.a.take(f), l.b.take(f), l.solve(h, pushing, first, stiff), l.a.give(f), l.b.give(f);
		};
		for (let part = 0; part < this._parts; part++) {
			for (const { im, at: o, o: { drag = 0.05, spinDrag = 0.2 }, gravity: g } of awake) if (im) {
				const slow = 1 / (1 + h * drag), calm = 1 / (1 + h * spinDrag);
				(f[o] = (f[o]! + gravity[0] * g * h) * slow), (f[o + 1] = (f[o + 1]! + gravity[1] * g * h) * slow), (f[o + 2] = (f[o + 2]! + gravity[2] * g * h) * slow);
				(f[o + 3]! *= calm), (f[o + 4]! *= calm), (f[o + 5]! *= calm);
			}
			hold(contact, contact, false, true);
			join(true, true);
			join(true, false);
			hold(contact, hard, true, false);
			for (const b of awake) b.move(h, f), links.length && b.frame();
			join(false, false);
			hold(contact, contact, false, false);
		}
		for (const b of awake) b.take(f), b.frame();
		for (const pair of pairs) {
			const { a, b, points } = pair, e = Math.max(a.bounce, b.bounce);
			if (e) for (const p of points) if (rows[p + 10]! < -0.5 && rows[p + 11]! > 0) {
				const by = Math.max(-rows[p + 7]!, -rows[p + N + 15]! * (leaving(a, b, p + N) + e * rows[p + 10]!));
				rows[p + 7]! += by;
				apart(a, b, p + N, by);
			}
			pair.press = 0;
			for (const p of points) pair.press += rows[p + 11]!;
			if (pair.press > 0) a.pairs.push(pair), b.pairs.push(pair);
		}
		for (const b of awake) {
			const o = b.at;
			b.lay();
			b.trip += long(f[o + 7]!, f[o + 8]!, f[o + 9]!) + long(f[o + 10]!, f[o + 11]!, f[o + 12]!) * b.size;
		}
		for (const p of this._pairs) if (!p.begun && p.points.some((q) => rows[q + 11]! > 0 || rows[q + 6]! < 0.001)) {
			p.begun = true;
			const { a, b, points } = p, q = points.reduce((x, y) => (rows[y + 6]! < rows[x + 6]! ? y : x));
			this.onTouch?.(a, b, { at: times(a.R, rows, q).map((v, k) => v + a.x[k]!) as Vec3, normal: [rows[q + N]!, rows[q + N + 1]!, rows[q + N + 2]!], speed: Math.max(0, -rows[q + 10]!) });
		}
		this._rest(pairs, links, awake);
	}
	/** Puts to sleep what has rested for half a second, once all that it touches or hangs on has, too. */
	private _rest(pairs: readonly Pair[], links: readonly Link[], awake: readonly Thing[]): void {
		for (const b of awake) b.still = b.im && long(...b.velocity) < 0.05 && long(...b.spin) * Math.min(1, b.size) < 0.05 ? b.still + this._dt : 0;
		const calm = new Set(awake.filter((b) => b.im && b.still > 0.5));
		const check = (a: Thing, b: Thing): void => {
			for (const [p, q] of [[a, b], [b, a]] as const) if (!p.asleep && (p.kind === 'moving' ? p.still < 0.25 : Math.hypot(...p.velocity, ...p.spin) > 1e-4)) calm.delete(q);
		};
		for (const { a, b, points } of pairs) if (points.some((p) => rows[p + 11]! > 0)) check(a, b);
		for (const { a, b } of links) check(a, b);
		for (const b of calm) b.rest();
	}
}

/** A world of bodies. Units are metres, kilograms and seconds. */
export function createPhysics(options: PhysicsOptions = {}): Physics {
	return new World(options);
}
