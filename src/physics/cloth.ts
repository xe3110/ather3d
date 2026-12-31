// Cloth: points held at their distances from one another, that hang, blow in the wind and lie on bodies.
import type { GeometryData, ResourceHandle, SceneGraph, SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';
import { updateGeometry, uploadGeometry, type Renderer } from '../renderer/index.ts';
import type { Body, Physics, Thing } from './index.ts';
import { back, times } from './settle.ts';

export interface ClothOptions {
	/** Where each of its points starts, in the world: `u` and `v` from 0 to 1 across and down it. */
	readonly shape: (u: number, v: number) => Readonly<Vec3>;
	/** Squares across and down (default 24 × 24). */
	readonly across?: number;
	readonly down?: number;
	/** Bodies it lies on or is pushed by, if there are any. */
	readonly world?: Physics;
	/** Its weight to a square unit in kilograms (default 0.3), how far it keeps off bodies (default a third of a square, so that no edge shows between its points), how it grips them (default 0.5). */
	readonly weight?: number;
	readonly thickness?: number;
	readonly friction?: number;
	/** Whether it keeps out of itself (default `true`): its folds then lie three quarters of a square apart. */
	readonly self?: boolean;
	/** How stiff it is against folds: 0 (default 0.1: a flag) to 1 (card). */
	readonly stiffness?: number;
	/** Which way the wind blows, in units a second: change it at any time through `wind`. */
	readonly wind?: Readonly<Vec3>;
	readonly gravity?: Readonly<Vec3>;
}
export interface Cloth extends Disposable {
	/** Its shape, in the world: give it a node at the root, with a material that is `doubleSided`. */
	readonly geometry: ResourceHandle<GeometryData>;
	readonly wind: Vec3;
	/** Three numbers a point, row by row from `v = 0`. */
	readonly points: Float64Array;
	/** Holds the point nearest to (`u`, `v`): where it is, at a place, or to a node, as far from it as it is now. `null`: lets go. */
	pin(u: number, v: number, to?: Readonly<Vec3> | SceneNode | null): void;
	/** Moves it on. Call it once a frame, after the world's `update()`. */
	update(dt: number): void;
	dispose(): void;
}

export function createCloth(scene: SceneGraph, renderer: Renderer, options: ClothOptions): Cloth {
	const { shape, across: nx = 24, down: ny = 24, world, weight = 0.3, friction = 0.5, self = true, stiffness = 0.1, gravity = world?.gravity ?? [0, -9.81, 0] } = options, wind = [...(options.wind ?? [0, 0, 0])] as Vec3;
	const w = nx + 1, n = w * (ny + 1), x = new Float64Array(n * 3), was = new Float64Array(n * 3), v = new Float64Array(n * 3), free = new Float64Array(n).fill(1), uvs = new Float32Array(n * 2), indices: number[] = [];
	for (let i = 0; i < n; i++) {
		const u = (i % w) / nx, t = Math.floor(i / w) / ny;
		x.set(shape(u, t), i * 3), uvs.set([u, t], i * 2);
		if (i % w < nx && i < w * ny) indices.push(i, i + w, i + 1, i + 1, i + w, i + w + 1);
	}
	// What is held apart: neighbors, corners of each square, and every other one, which is what keeps it from folding.
	const ties: number[] = [], rest: number[] = [], soft: number[] = [];
	const tie = (i: number, a: number, b: number, give: number): void => {
		const c = (i % w) + a, r = Math.floor(i / w) + b;
		if (c < 0 || c >= w || r > ny) return;
		const j = r * w + c;
		ties.push(i, j), rest.push(Math.hypot(x[i * 3]! - x[j * 3]!, x[i * 3 + 1]! - x[j * 3 + 1]!, x[i * 3 + 2]! - x[j * 3 + 2]!)), soft.push(give);
	};
	for (const [a, b, give] of [[1, 0, 1], [0, 1, 1], [1, 1, 0.5], [-1, 1, 0.5], [2, 0, stiffness], [0, 2, stiffness]] as const) for (let i = 0; i < n; i++) if (give) tie(i, a, b, give);
	const positions = Float32Array.from(x), normals = new Float32Array(n * 3), area = rest[0]! * (rest[Math.min(rest.length - 1, nx * (ny + 1))]! || 1), mass = Math.max(1e-6, weight * area), thickness = options.thickness ?? Math.sqrt(area) / 3;
	const geometry = uploadGeometry(scene, renderer, 'Cloth', { positions, normals, uvs, indices: new Uint32Array(indices), bounds: { min: [0, 0, 0], max: [0, 0, 0] } });
	const pins = new Map<number, () => ArrayLike<number>>();
	const PARTS = 8, h = 1 / 60 / PARTS, face = new Float64Array(n * 3);
	/** Each point's normal, as long as twice the cloth around it. */
	const turn = (): void => {
		face.fill(0);
		for (let i = 0; i < indices.length; i += 3) {
			const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3, ux = x[b]! - x[a]!, uy = x[b + 1]! - x[a + 1]!, uz = x[b + 2]! - x[a + 2]!, vx = x[c]! - x[a]!, vy = x[c + 1]! - x[a + 1]!, vz = x[c + 2]! - x[a + 2]!;
			const p = uy * vz - uz * vy, q = uz * vx - ux * vz, r = ux * vy - uy * vx;
			for (const o of [a, b, c]) (face[o]! += p), (face[o + 1]! += q), (face[o + 2]! += r);
		}
	};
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
	/** Patches of the cloth, 8 points by 8: whichever is nowhere near a triangle is passed over as one. */
	const patches = Array.from({ length: Math.ceil(w / 8) * Math.ceil((ny + 1) / 8) }, (): { points: number[]; box: number[] } => ({ points: [], box: [] }));
	for (let i = 0; i < n; i++) patches[((i % w) >> 3) + (Math.floor(i / w) >> 3) * Math.ceil(w / 8)]!.points.push(i * 3);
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
		const reach = (i: number): number => thickness + Math.max(0.03, Math.sqrt(area) / 2) + Math.sqrt(v[i]! ** 2 + v[i + 1]! ** 2 + v[i + 2]! ** 2) / 40 + (still ? 0 : Math.sqrt((x[i]! - from[i]!) ** 2 + (x[i + 1]! - from[i + 1]!) ** 2 + (x[i + 2]! - from[i + 2]!) ** 2));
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
	// Its own points, in cells: those near one another that aren't neighbors, once a step.
	const gap = Math.sqrt(area) * 0.75, close: number[] = [], cells = new Map<number, number[]>(), most = (gap / h) * 0.5;
	const fold = (): void => {
		const wide = gap * 1.5, cell = (q: number): number => Math.floor(q / wide);
		(close.length = 0), cells.clear();
		for (let i = 0; i < n; i++) {
			const a = cell(x[i * 3]!), b = cell(x[i * 3 + 1]!), c = cell(x[i * 3 + 2]!);
			for (let d = 0; d < 27; d++) for (const j of cells.get(((a + (d % 3) - 1) * 73856093) ^ ((b + (((d / 3) | 0) % 3) - 1) * 19349663) ^ ((c + ((d / 9) | 0) - 1) * 83492791)) ?? []) {
				if ((Math.abs((i % w) - (j % w)) < 2 && Math.abs(((i / w) | 0) - ((j / w) | 0)) < 2) || (x[i * 3]! - x[j * 3]!) ** 2 + (x[i * 3 + 1]! - x[j * 3 + 1]!) ** 2 + (x[i * 3 + 2]! - x[j * 3 + 2]!) ** 2 > wide * wide) continue;
				close.push(i, j);
			}
			const key = (a * 73856093) ^ (b * 19349663) ^ (c * 83492791), all = cells.get(key);
			if (all) all.push(i);
			else cells.set(key, [i]);
		}
	};
	const spread = (): void => {
		for (let c = 0; c < close.length; c += 2) {
			const i = close[c]!, j = close[c + 1]!, wi = free[i]!, wj = free[j]!, a = i * 3, b = j * 3, dx = x[b]! - x[a]!, dy = x[b + 1]! - x[a + 1]!, dz = x[b + 2]! - x[a + 2]!, l = Math.sqrt(dx * dx + dy * dy + dz * dz);
			if (l >= gap || !l || !(wi + wj)) continue;
			// Apart; and they drag one another along a little.
			const by = (gap - l) / l / (wi + wj);
			for (let k = 0; k < 3; k++) {
				const d = (x[b + k]! - x[a + k]!) * by, s = (x[b + k]! - was[b + k]! - x[a + k]! + was[a + k]!) * 0.1;
				(x[a + k]! -= (d - s) * wi), (x[b + k]! += (d - s) * wj);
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
	let owed = 0;
	const step = (): void => {
		for (const [i, at] of pins) x.set(at() as ArrayLike<number> & Iterable<number>, i * 3), v.fill(0, i * 3, i * 3 + 3);
		turn();
		// The wind pushes on what faces it: a point's share of the cloth is a sixth of its normal's length.
		for (let i = 0; i < n * 3; i += 3) {
			const a = face[i]!, b = face[i + 1]!, c = face[i + 2]!, l = Math.sqrt(a * a + b * b + c * c);
			if (!free[i / 3] || !l) continue;
			const meets = ((wind[0] - v[i]!) * a + (wind[1] - v[i + 1]!) * b + (wind[2] - v[i + 2]!) * c) / l, by = (meets * Math.min(1, (0.6 * Math.abs(meets) * l) / 6 / mass / 60)) / l;
			(v[i]! += a * by), (v[i + 1]! += b * by), (v[i + 2]! += c * by);
		}
		const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i < n * 3; i++) (lo[i % 3] = Math.min(lo[i % 3]!, x[i]!)), (hi[i % 3] = Math.max(hi[i % 3]!, x[i]!));
		const bodies = ((world?.bodies ?? []) as readonly (Body & Thing)[]).filter((b) => !b.o.sensor && [0, 1, 2].every((k) => b.min[k]! < hi[k]! + 0.5 && b.max[k]! > lo[k]! - 0.5));
		ground.length = whose.length = 0;
		for (const b of bodies) if (b.shape.mesh) look(b, lo.map((q) => q - 0.5), hi.map((q) => q + 0.5));
		if (self) fold();
		for (let part = 0; part < PARTS; part++) {
			for (let i = 0; i < n * 3; i++) {
				was[i] = x[i]!;
				if (free[(i / 3) | 0]) (v[i]! += gravity[i % 3]! * h), (x[i]! += v[i]! * h);
			}
			for (let c = 0; c < rest.length; c++) {
				const i = ties[c * 2]!, j = ties[c * 2 + 1]!, wi = free[i]!, wj = free[j]!, a = i * 3, b = j * 3;
				if (!(wi + wj)) continue;
				const dx = x[b]! - x[a]!, dy = x[b + 1]! - x[a + 1]!, dz = x[b + 2]! - x[a + 2]!, l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, by = ((l - rest[c]!) / l / (wi + wj)) * soft[c]!;
				x[a]! += dx * by * wi; x[a + 1]! += dy * by * wi; x[a + 2]! += dz * by * wi;
				x[b]! -= dx * by * wj; x[b + 1]! -= dy * by * wj; x[b + 2]! -= dz * by * wj;
			}
			if (self) spread();
			for (const b of bodies) meet(b);
			land();
			for (let i = 0; i < n * 3; i++) {
				const s = ((x[i]! - was[i]!) / h) * 0.999;
				// No faster than its folds could notice.
				v[i] = self ? Math.min(most, Math.max(-most, s)) : s;
			}
		}
	};
	const show = (): void => {
		turn();
		for (let i = 0; i < n * 3; i += 3) {
			const l = Math.hypot(face[i]!, face[i + 1]!, face[i + 2]!) || 1;
			for (let k = 0; k < 3; k++) (positions[i + k] = x[i + k]!), (normals[i + k] = face[i + k]! / l);
		}
		updateGeometry(renderer, geometry);
	};
	show();
	const cloth: Cloth = {
		geometry,
		wind,
		points: x,
		pin(u, t, to) {
			const i = Math.round(t * ny) * w + Math.round(u * nx), at = [...x.subarray(i * 3, i * 3 + 3)];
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
		update(dt) {
			owed = Math.min(owed + dt, 4 / 60);
			let moved = false;
			for (; owed >= 1 / 60 - 1e-9; owed -= 1 / 60, moved = true) step();
			if (moved) show();
		},
		dispose() {
			geometry.release();
		},
		[typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose)]() {
			geometry.release();
		},
	};
	return cloth;
}
