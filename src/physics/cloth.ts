// Cloth: points held at their distances from one another, that hang, blow in the wind and lie on bodies.
import type { GeometryData, ResourceHandle, SceneGraph, SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';
import { updateGeometry, uploadGeometry, type Renderer } from '../renderer/index.ts';
import type { Physics } from './index.ts';
import { createPoints } from './points.ts';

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
	const w = nx + 1, n = w * (ny + 1), x = new Float64Array(n * 3), uvs = new Float32Array(n * 2), indices: number[] = [];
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
	const face = new Float64Array(n * 3);
	/** Each point's normal, as long as twice the cloth around it. */
	const turn = (): void => {
		face.fill(0);
		for (let i = 0; i < indices.length; i += 3) {
			const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3, ux = x[b]! - x[a]!, uy = x[b + 1]! - x[a + 1]!, uz = x[b + 2]! - x[a + 2]!, vx = x[c]! - x[a]!, vy = x[c + 1]! - x[a + 1]!, vz = x[c + 2]! - x[a + 2]!;
			const p = uy * vz - uz * vy, q = uz * vx - ux * vz, r = ux * vy - uy * vx;
			for (const o of [a, b, c]) (face[o]! += p), (face[o + 1]! += q), (face[o + 2]! += r);
		}
	};
	/** Patches of the cloth, 8 points by 8. */
	const groups = Array.from({ length: Math.ceil(w / 8) * Math.ceil((ny + 1) / 8) }, (): number[] => []);
	for (let i = 0; i < n; i++) groups[((i % w) >> 3) + (Math.floor(i / w) >> 3) * Math.ceil(w / 8)]!.push(i * 3);
	// Its own points, in cells: those near one another that aren't neighbors, once a step.
	const gap = Math.sqrt(area) * 0.75, close: number[] = [], cells = new Map<number, number[]>(), most = gap * 240;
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
	/** The wind pushes on what faces it: a point's share of the cloth is a sixth of its normal's length. */
	const blow = (): void => {
		turn();
		for (let i = 0; i < n * 3; i += 3) {
			const a = face[i]!, b = face[i + 1]!, c = face[i + 2]!, l = Math.sqrt(a * a + b * b + c * c);
			if (!free[i / 3] || !l) continue;
			const meets = ((wind[0] - v[i]!) * a + (wind[1] - v[i + 1]!) * b + (wind[2] - v[i + 2]!) * c) / l, by = (meets * Math.min(1, (0.6 * Math.abs(meets) * l) / 6 / mass / 60)) / l;
			(v[i]! += a * by), (v[i + 1]! += b * by), (v[i + 2]! += c * by);
		}
		if (self) fold();
	};
	const hold = (): void => {
		for (let c = 0; c < rest.length; c++) {
			const i = ties[c * 2]!, j = ties[c * 2 + 1]!, wi = free[i]!, wj = free[j]!, a = i * 3, b = j * 3;
			if (!(wi + wj)) continue;
			const dx = x[b]! - x[a]!, dy = x[b + 1]! - x[a + 1]!, dz = x[b + 2]! - x[a + 2]!, l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, by = ((l - rest[c]!) / l / (wi + wj)) * soft[c]!;
			x[a]! += dx * by * wi; x[a + 1]! += dy * by * wi; x[a + 2]! += dz * by * wi;
			x[b]! -= dx * by * wj; x[b + 1]! -= dy * by * wj; x[b + 2]! -= dz * by * wj;
		}
		if (self) spread();
	};
	const show = (): void => {
		turn();
		for (let i = 0; i < n * 3; i += 3) {
			const l = Math.hypot(face[i]!, face[i + 1]!, face[i + 2]!) || 1;
			for (let k = 0; k < 3; k++) (positions[i + k] = x[i + k]!), (normals[i + k] = face[i + k]! / l);
		}
		updateGeometry(renderer, geometry);
	};
	// No faster than its folds could notice.
	const { was, v, free, pin, update } = createPoints({ x, world, gravity, mass, thickness, friction, gap: Math.sqrt(area), groups, ...(self ? { most } : {}), before: blow, hold, show });
	show();
	const cloth: Cloth = {
		geometry,
		wind,
		points: x,
		pin: (u, t, to) => pin(Math.round(t * ny) * w + Math.round(u * nx), to),
		update,
		dispose() {
			geometry.release();
		},
		[typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose)]() {
			geometry.release();
		},
	};
	return cloth;
}
