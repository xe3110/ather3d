// Points that gravity pulls, that lie on bodies and push them, and that can be held: what cloth and soft bodies are made of.
import type { SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';
import type { Body, Physics, Thing } from './index.ts';
import { back, times } from './settle.ts';

/** Parts a step of 1/60 s is solved in, and how long each is. */
const PARTS = 8, h = 1 / 60 / PARTS;

/** @internal */
export interface PointsOptions {
	/** Three numbers a point. */
	readonly x: Float64Array;
	readonly world: Physics | undefined;
	readonly gravity: Readonly<Vec3>;
	/** Kilograms a point, how far it keeps off bodies, and how it grips them. */
	readonly mass: number;
	readonly thickness: number;
	readonly friction: number;
	/** About how far neighbors are from one another. */
	readonly gap: number;
	/** The points in groups of near ones (each by where its numbers start): whichever is nowhere near a triangle is passed over as one. */
	readonly groups: readonly number[][];
	/** The fastest a point may go, along each axis. */
	readonly most?: number;
	/** At the start of each step: changes speeds. */
	before?(): void;
	/** In each part of a step: puts points back to where they hold one another. */
	hold(): void;
	/** After the steps of an update. */
	show(): void;
}

/** @internal */
export function createPoints({ x, world, gravity, mass, thickness, friction, gap, groups, most = Infinity, before, hold, show }: PointsOptions) {
	const n = x.length / 3, was = new Float64Array(n * 3), v = new Float64Array(n * 3), free = new Float64Array(n).fill(1), pins = new Map<number, () => ArrayLike<number>>();
	/** Puts the point at `i` out of `b` by `by` along (`a`, `e`, `g`), and holds it there along the surface as well as it grips. */
	const out = (b: Thing, i: number, a: number, e: number, g: number, by: number): void => {
		const px = x[i]!, py = x[i + 1]!, pz = x[i + 2]!, rx = px - b.x[0], ry = py - b.x[1], rz = pz - b.x[2], s = b.spin, o = b.velocity;
		let tx = px - was[i]! - (o[0] + s[1] * rz - s[2] * ry) * h, ty = py - was[i + 1]! - (o[1] + s[2] * rx - s[0] * rz) * h, tz = pz - was[i + 2]! - (o[2] + s[0] * ry - s[1] * rx) * h;
		const d = tx * a + ty * e + tz * g;
		(tx -= d * a), (ty -= d * e), (tz -= d * g);
		const l = Math.sqrt(tx * tx + ty * ty + tz * tz), hold = l ? Math.min(1, (friction * by) / l) : 0;
		(x[i] = px + a * by - tx * hold), (x[i + 1] = py + e * by - ty * hold), (x[i + 2] = pz + g * by - tz * hold);
		if (b.im) b.hit([a, e, g], [rx, ry, rz], (-by * mass) / h);
	};
	/** Triangles near points: the point, the normal on the side where it was when the step began, and the corners; and whose they are. */
	const ground: number[] = [], whose: Thing[] = [];
	const patches = groups.map((points) => ({ points, box: [] as number[] }));
	const from = new Float64Array(n * 3), poses = new WeakMap<Thing, { x: Vec3; R: number[] }>();
	const look = (b: Thing, lo: number[], hi: number[]): void => {
		// Where the points were, seen from the body: it may have moved past them since the last step.
		const last = poses.get(b), still = !last || (last.R.every((q, k) => q === b.R[k]) && last.x.every((q, k) => q === b.x[k]));
		if (still) from.set(x);
		else for (let i = 0; i < n * 3; i += 3) {
			const p = times(b.R, back(last.R, [x[i]! - last.x[0], x[i + 1]! - last.x[1], x[i + 2]! - last.x[2]]), 0);
			for (let k = 0; k < 3; k++) from[i + k] = p[k]! + b.x[k]!;
		}
		poses.set(b, { x: [...b.x], R: Array.from(b.R) });
		// How far a point may come in one step, and some.
		const reach = (i: number): number => thickness + Math.max(0.03, gap / 2) + Math.sqrt(v[i]! ** 2 + v[i + 1]! ** 2 + v[i + 2]! ** 2) / 40 + (still ? 0 : Math.sqrt((x[i]! - from[i]!) ** 2 + (x[i + 1]! - from[i + 1]!) ** 2 + (x[i + 2]! - from[i + 2]!) ** 2));
		for (const t of patches) {
			t.box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
			for (const i of t.points) for (let k = 0, r = reach(i); k < 3; k++) (t.box[k] = Math.min(t.box[k]!, x[i + k]! - r)), (t.box[3 + k] = Math.max(t.box[3 + k]!, x[i + k]! + r));
		}
		(world as unknown as Thing['world'])._partsOf(b, lo as Vec3, hi as Vec3, ({ p, n: f }) => {
			const a = Math.min(p[0]!, p[3]!, p[6]!), c = Math.min(p[1]!, p[4]!, p[7]!), d = Math.min(p[2]!, p[5]!, p[8]!), e = Math.max(p[0]!, p[3]!, p[6]!), g = Math.max(p[1]!, p[4]!, p[7]!), m = Math.max(p[2]!, p[5]!, p[8]!);
			for (const { points, box: q } of patches) {
				if (q[0]! > e || q[3]! < a || q[1]! > g || q[4]! < c || q[2]! > m || q[5]! < d) continue;
				for (const i of points) {
					const px = x[i]!, py = x[i + 1]!, pz = x[i + 2]!, r = reach(i), off = (px - p[0]!) * f[0]! + (py - p[1]!) * f[1]! + (pz - p[2]!) * f[2]!, s = (from[i]! - p[0]!) * f[0]! + (from[i + 1]! - p[1]!) * f[1]! + (from[i + 2]! - p[2]!) * f[2]! < 0 ? -1 : 1;
					if (Math.abs(off) > r || !free[i / 3] || px < a - r || px > e + r || py < c - r || py > g + r || pz < d - r || pz > m + r) continue;
					ground.push(i, f[0]! * s, f[1]! * s, f[2]! * s, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!, p[5]!, p[6]!, p[7]!, p[8]!), whose.push(b);
				}
			}
		});
	};
	const land = (): void => {
		for (let o = 0, q = 0; o < ground.length; o += 13, q++) {
			const i = ground[o]!, a = ground[o + 1]!, e = ground[o + 2]!, g = ground[o + 3]!, off = (x[i]! - ground[o + 4]!) * a + (x[i + 1]! - ground[o + 5]!) * e + (x[i + 2]! - ground[o + 6]!) * g;
			if (off >= thickness) continue;
			// Over the triangle: straight off it. Beside it: away from its rim.
			let side = 0, best = Infinity, cx = 0, cy = 0, cz = 0;
			for (let k = 0; k < 9; k += 3) {
				const u = o + 4 + k, j = o + 4 + ((k + 3) % 9), ex = ground[j]! - ground[u]!, ey = ground[j + 1]! - ground[u + 1]!, ez = ground[j + 2]! - ground[u + 2]!, qx = x[i]! - ground[u]!, qy = x[i + 1]! - ground[u + 1]!, qz = x[i + 2]! - ground[u + 2]!;
				side += Math.sign((ey * qz - ez * qy) * a + (ez * qx - ex * qz) * e + (ex * qy - ey * qx) * g);
				const t = Math.min(1, Math.max(0, (qx * ex + qy * ey + qz * ez) / (ex * ex + ey * ey + ez * ez || 1))), ux = qx - ex * t, uy = qy - ey * t, uz = qz - ez * t, l = ux * ux + uy * uy + uz * uz;
				if (l < best) (best = l), (cx = ux), (cy = uy), (cz = uz);
			}
			const b = whose[q]!;
			if (Math.abs(side) > 2) out(b, i, a, e, g, thickness - off);
			else if (off > 0 && best < thickness * thickness && best > 1e-18) {
				const l = Math.sqrt(best);
				out(b, i, cx / l, cy / l, cz / l, thickness - l);
			}
		}
	};
	/** Puts points out of `b`. */
	const meet = (b: Thing): void => {
		for (const { hull, p: c, n: f } of b.placed) {
			const keep = hull.round + thickness, rod = c.length === 6;
			for (let i = 0; i < n * 3; i += 3) {
				const px = x[i]!, py = x[i + 1]!, pz = x[i + 2]!;
				if (!free[i / 3] || px < b.min[0] - thickness || px > b.max[0] + thickness || py < b.min[1] - thickness || py > b.max[1] + thickness || pz < b.min[2] - thickness || pz > b.max[2] + thickness) continue;
				let off = -Infinity, a = 0, e = 1, g = 0;
				if (f.length) for (let k = 0; k < f.length; k += 3) {
					const o = hull.faces[k / 3]![0]! * 3, d = (px - c[o]!) * f[k]! + (py - c[o + 1]!) * f[k + 1]! + (pz - c[o + 2]!) * f[k + 2]!;
					if (d > off) (off = d), (a = f[k]!), (e = f[k + 1]!), (g = f[k + 2]!);
				} else {
					// A ball, or a rod: from the nearest place on it.
					let qx = c[0]!, qy = c[1]!, qz = c[2]!;
					if (rod) {
						const dx = c[3]! - qx, dy = c[4]! - qy, dz = c[5]! - qz, t = Math.min(1, Math.max(0, ((px - qx) * dx + (py - qy) * dy + (pz - qz) * dz) / (dx * dx + dy * dy + dz * dz || 1)));
						(qx += dx * t), (qy += dy * t), (qz += dz * t);
					}
					(a = px - qx), (e = py - qy), (g = pz - qz), (off = Math.sqrt(a * a + e * e + g * g));
					(a /= off || 1), (e /= off || 1), (g /= off || 1);
				}
				const by = keep - off;
				if (by <= 0) continue;
				out(b, i, a, e, g, by);
			}
		}
	};
	const step = (): void => {
		for (const [i, at] of pins) x.set(at() as ArrayLike<number> & Iterable<number>, i * 3), v.fill(0, i * 3, i * 3 + 3);
		before?.();
		const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i < n * 3; i++) (lo[i % 3] = Math.min(lo[i % 3]!, x[i]!)), (hi[i % 3] = Math.max(hi[i % 3]!, x[i]!));
		const bodies = ((world?.bodies ?? []) as readonly (Body & Thing)[]).filter((b) => !b.o.sensor && [0, 1, 2].every((k) => b.min[k]! < hi[k]! + 0.5 && b.max[k]! > lo[k]! - 0.5));
		ground.length = whose.length = 0;
		for (const b of bodies) if (b.shape.mesh) look(b, lo.map((q) => q - 0.5), hi.map((q) => q + 0.5));
		for (let part = 0; part < PARTS; part++) {
			for (let i = 0; i < n * 3; i++) {
				was[i] = x[i]!;
				if (free[(i / 3) | 0]) (v[i]! += gravity[i % 3]! * h), (x[i]! += v[i]! * h);
			}
			hold();
			for (const b of bodies) meet(b);
			land();
			for (let i = 0; i < n * 3; i++) v[i] = Math.min(most, Math.max(-most, ((x[i]! - was[i]!) / h) * 0.999));
		}
	};
	let owed = 0;
	return {
		was,
		v,
		free,
		/** Holds point `i`: where it is, at a place, or to a node, as far from it as it is now. `null`: lets go. */
		pin(i: number, to?: Readonly<Vec3> | SceneNode | null): void {
			const at = [...x.subarray(i * 3, i * 3 + 3)];
			free[i] = +(to === null);
			if (to === null) return void pins.delete(i);
			if (to && 'worldMatrix' in to) {
				// Where it is in the node's space: its axes may be scaled, but are square to one another.
				let top = to;
				while (top.parent) top = top.parent;
				top.updateWorldMatrices();
				const m = to.worldMatrix, own = [0, 4, 8].map((o) => ((at[0]! - m[12]!) * m[o]! + (at[1]! - m[13]!) * m[o + 1]! + (at[2]! - m[14]!) * m[o + 2]!) / (m[o]! ** 2 + m[o + 1]! ** 2 + m[o + 2]! ** 2));
				pins.set(i, () => (to.parent?.updateWorldMatrices(), [0, 1, 2].map((k) => to.worldMatrix[k]! * own[0]! + to.worldMatrix[4 + k]! * own[1]! + to.worldMatrix[8 + k]! * own[2]! + to.worldMatrix[12 + k]!)));
			} else pins.set(i, () => to ?? at);
		},
		update(dt: number): void {
			owed = Math.min(owed + dt, 4 / 60);
			let moved = false;
			for (; owed >= 1 / 60 - 1e-9; owed -= 1 / 60, moved = true) step();
			if (moved) show();
		},
	};
}
