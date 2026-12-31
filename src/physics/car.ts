// Cars: a body on wheels that are rays with springs, which grip the ground as far as their load lets them.
import type { SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';
import type { Body, Physics, Thing } from './index.ts';
import { castRay } from './ray.ts';

export interface Wheel {
	/** Where its spring is fixed: in the body's node's space, whose +Z is ahead and +Y up. */
	readonly at: Readonly<Vec3>;
	readonly radius: number;
	/** Whether it turns with the steering wheel, and whether the engine turns it (default both `false`). */
	readonly steers?: boolean;
	readonly drives?: boolean;
	/** What to draw it with: a child of the body's node, whose X axis the wheel turns about. */
	readonly node?: SceneNode;
}
export interface CarOptions {
	readonly wheels: readonly Wheel[];
	/** How far a spring lets its wheel down (default 0.3). */
	readonly travel?: number;
	/** A spring's swings a second (default 1.8), and how fast they die (default 0.5; 1: at once). */
	readonly swings?: number;
	readonly damping?: number;
	/** How well tires grip (default 1.2). Less: it drifts. */
	readonly grip?: number;
	/** The engine's push at full throttle, and the brakes', in newtons to a kilogram of the car (default 6 and 10). */
	readonly power?: number;
	readonly brakes?: number;
	/** How far the wheels turn at most, in radians (default 0.55). */
	readonly turn?: number;
	/** How much it leans out of a bend: 0 (default 0.3) to 1, where it may fall over. */
	readonly lean?: number;
}
export interface Car {
	readonly body: Body;
	/** How fast it goes ahead, in units a second. */
	readonly speed: number;
	/** How many wheels are on the ground. */
	readonly grounded: number;
	/** Call before each `update()` of the world. `throttle` −1 (back) to 1, `steer` −1 (right) to 1 (left), `brake` 0 to 1. */
	drive(input: { readonly throttle?: number; readonly steer?: number; readonly brake?: number }, dt: number): void;
}

const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (p: Readonly<Vec3>, d: Readonly<Vec3>, t: number): Vec3 => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];

/** Puts wheels under `body`, which should be a low, heavy box, clear of the ground. */
export function createCar(world: Physics, body: Body, options: CarOptions): Car {
	const { wheels, travel = 0.3, swings = 1.8, damping = 0.5, grip = 1.2, power = 6, brakes = 10, turn = 0.55, lean = 0.3 } = options;
	const b = body as Thing, share = b.mass / wheels.length, driven = wheels.filter((w) => w.drives).length || 1, w0 = 2 * Math.PI * swings, rolled = wheels.map(() => 0), spun = wheels.map(() => 0);
	let steered = 0, grounded = 0, speed = 0;
	return {
		body,
		get speed() {
			return speed;
		},
		get grounded() {
			return grounded;
		},
		drive({ throttle = 0, steer = 0, brake = 0 }, dt) {
			if (throttle || (steer && Math.abs(speed) > 0.1)) b.wake();
			// The faster, the less it steers.
			steered += (steer * turn * Math.min(1, 12 / Math.max(12, Math.abs(speed))) - steered) * Math.min(1, dt * 10);
			const axis = (k: number): Vec3 => [b.R[k * 3]!, b.R[k * 3 + 1]!, b.R[k * 3 + 2]!], X = axis(0), up = axis(1), Z = axis(2), down = up.map((v) => -v) as Vec3;
			speed = dot(b.velocity, Z);
			grounded = 0;
			// All at once in the end, so that no wheel does the work of the next.
			const own: [Vec3, Vec3, number][] = [], pushes: [Body, Vec3, Vec3][] = [];
			wheels.forEach((w, i) => {
				const o = w.at.map((v, k) => v - b.shape.center[k]!), from = [0, 1, 2].map((k) => b.x[k]! + X[k]! * o[0]! + up[k]! * o[1]! + Z[k]! * o[2]!) as Vec3, far = travel + w.radius;
				const hit = castRay(world, from, down, far, (t) => t === body), out = hit ? Math.max(0, hit.distance - w.radius) : travel;
				let roll = spun[i]! * Math.max(0, 1 - dt * (throttle && w.drives ? 0 : 1));
				if (hit && !b.asleep) {
					grounded++;
					const n = hit.normal, r = hit.at.map((v, k) => v - b.x[k]!) as Vec3, other = hit.body as Thing, s = Math.sin(w.steers ? steered : 0), c = Math.cos(w.steers ? steered : 0);
					const moving = (t: Thing, at: Vec3): Vec3 => along(t.velocity, cross(t.spin, at), 1), v = along(moving(b, r), other.kind === 'fixed' ? [0, 0, 0] : moving(other, hit.at.map((q, k) => q - other.x[k]!) as Vec3), -1);
					// The spring holds what it carries; it can't pull.
					const load = Math.max(0, share * (w0 * w0 * (travel - out) - 2 * damping * w0 * dot(v, n)) * Math.max(0, dot(n, up)));
					// Ahead and sideways, along the ground.
					const head = Z.map((q, k) => q * c + X[k]! * s) as Vec3, side = cross(n, along(head, n, -dot(head, n))), sl = Math.hypot(...side) || 1, S = side.map((q) => q / sl) as Vec3, F = cross(S, n);
					const vf = dot(v, F), stop = Math.max(brake * brakes * share, throttle ? 0 : 0.15 * share);
					let go = throttle && w.drives ? (throttle * power * b.mass) / driven : 0, hold = (-dot(v, S) * share * 0.8) / dt;
					go += Math.max(-stop, Math.min(stop, (-vf * share) / dt));
					const most = grip * load, l = Math.hypot(go, hold);
					roll = vf / w.radius;
					if (l > most) {
						// Tires that slide spin, or lock.
						if (go > most || go < -most) roll += (Math.sign(go) * Math.min(20, (Math.abs(go) - most) / share)) * (brake ? 0 : 1);
						(go *= most / l), (hold *= most / l);
					}
					// Held nearer its middle than where the tire is, so that it leans less.
					const at = along(r, up, -dot(r, up) * (1 - lean)), I = n.map((q, k) => (q * load + F[k]! * go + S[k]! * hold) * dt) as Vec3;
					own.push([n, r, load * dt], [F, at, go * dt], [S, at, hold * dt]);
					if (other.kind === 'moving') pushes.push([other, I.map((q) => -q) as Vec3, hit.at]);
				}
				spun[i] = roll;
				rolled[i] = (rolled[i]! + roll * dt) % (2 * Math.PI);
				if (w.node) {
					const a = rolled[i]! / 2, e = (w.steers ? steered : 0) / 2, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e);
					w.node.setPosition(w.at[0], w.at[1] - out, w.at[2]).setQuaternion(ce * sa, se * ca, -se * sa, ce * ca);
				}
			});
			for (const o of own) b.hit(...o);
			for (const [other, I, at] of pushes) other.push(I, at);
		},
	};
}
