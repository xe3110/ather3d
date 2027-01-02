// Soft bodies: the skin of a closed mesh as points that hold their distances, the volume inside and, as firmly as asked,
// their shape: jelly, balls that bulge, cushions.
import type { GeometryData, ResourceHandle, SceneGraph, SceneNode } from '../core/index.ts';
import type { Mat4, Quat, Vec3 } from '../math/index.ts';
import { updateGeometry, uploadGeometry, type Renderer } from '../renderer/index.ts';
import type { Physics } from './index.ts';
import { createPoints } from './points.ts';
import { quatTimes } from './settle.ts';

export interface SoftBodyOptions {
	/** A closed mesh. Its vertices are what bends and bumps into things, so flat sides need some: a box of 12 triangles has only its corners. */
	readonly geometry: GeometryData;
	/** Where it starts: a node's `worldMatrix`, say (default: as its vertices are). */
	readonly matrix?: Mat4;
	/** Bodies it lies on, pushes and is pushed by, if there are any. Soft bodies and cloth pass through one another. */
	readonly world?: Physics;
	/** Its weight in kilograms (default: that of as much water). */
	readonly mass?: number;
	/** How firmly it goes back to its shape: 0 (a bag of water) to 1 (hardly soft). Default 0.1: jelly. */
	readonly stiffness?: number;
	/** How much it holds, as a share of its volume at the start: default 1; more blows it up, 0 holds nothing. */
	readonly pressure?: number;
	/** How far it keeps off bodies (default a tenth of the distance between its points), how it grips them (default 0.5). */
	readonly thickness?: number;
	readonly friction?: number;
	readonly gravity?: Readonly<Vec3>;
}
export interface SoftBody extends Disposable {
	/** Its shape, in the world: give it a node at the root. */
	readonly geometry: ResourceHandle<GeometryData>;
	/** Three numbers a point: vertices at one place are one. */
	readonly points: Float64Array;
	/** Where its middle is, and how it is turned from how it started. */
	readonly center: Vec3;
	readonly turned: Quat;
	/** How much it may hold, and how firm it is: change them at any time. */
	pressure: number;
	stiffness: number;
	/** A knock of so many newton-seconds, all over. */
	push(impulse: Readonly<Vec3>): void;
	/** Holds the point nearest to `at`: where it is, at a place, or to a node, as far from it as it is now. `null`: lets go. */
	pin(at: Readonly<Vec3>, to?: Readonly<Vec3> | SceneNode | null): void;
	/** Moves it on. Call it once a frame, after the world's `update()`. */
	update(dt: number): void;
	dispose(): void;
}

export function createSoftBody(scene: SceneGraph, renderer: Renderer, options: SoftBodyOptions): SoftBody {
	const { geometry: from, matrix: m, world, friction = 0.5, gravity = world?.gravity ?? [0, -9.81, 0] } = options, count = from.positions.length / 3;
	const positions = new Float32Array(count * 3), normals = new Float32Array(from.normals);
	for (let i = 0; i < count * 3; i++) {
		const at = i - (i % 3), k = i % 3, p = from.positions;
		positions[i] = m ? m[k]! * p[at]! + m[4 + k]! * p[at + 1]! + m[8 + k]! * p[at + 2]! + m[12 + k]! : p[i]!;
	}
	// Vertices at one place are one point, and those that also face one way share a normal, so edges stay as sharp as they were.
	const start: number[] = [], ids = new Map<string, number>(), id = (key: string, make: () => number): number => ids.get(key) ?? (ids.set(key, make()), ids.get(key)!);
	let size = 0, faces = 0;
	for (let i = 0; i < count * 3; i++) size = Math.max(size, Math.abs(positions[i]! - positions[i % 3]!));
	const near = (a: ArrayLike<number>, i: number, by: number): string => [0, 1, 2].map((k) => Math.round(a[i * 3 + k]! * by)).join();
	const point = new Uint32Array(count), facing = new Uint32Array(count);
	for (let i = 0; i < count; i++) {
		const key = near(positions, i, 1e5 / size);
		point[i] = id(key, () => start.push(...positions.subarray(i * 3, i * 3 + 3)) / 3 - 1);
		facing[i] = id(`${key}|${near(from.normals, i, 50)}`, () => faces++);
	}
	// A mirrored matrix turns triangles inside out.
	const flip = m && m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!) < 0;
	const indices = flip ? from.indices.slice().reverse() : from.indices;
	const x = Float64Array.from(start), n = x.length / 3, tris = Array.from(indices, (i) => point[i]! * 3), ties: number[] = [], rest: number[] = [], seen = new Set<number>();
	for (let i = 0; i < tris.length; i++) {
		const a = tris[i]!, b = tris[i % 3 === 2 ? i - 2 : i + 1]!, key = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
		if (a === b || seen.has(key)) continue;
		seen.add(key), ties.push(a, b), rest.push(Math.hypot(x[a]! - x[b]!, x[a + 1]! - x[b + 1]!, x[a + 2]! - x[b + 2]!));
	}
	const center: Vec3 = [0, 0, 0], slope = new Float64Array(n * 3);
	const middle = (): void => {
		center.fill(0);
		for (let i = 0; i < n * 3; i++) center[i % 3]! += x[i]! / n;
	};
	/** Its volume times 6, and how fast each point would change that (`slope`). */
	const volume = (): number => {
		slope.fill(0);
		let sum = 0;
		for (let i = 0; i < tris.length; i += 3) {
			const a = tris[i]!, b = tris[i + 1]!, c = tris[i + 2]!, ux = x[b]! - x[a]!, uy = x[b + 1]! - x[a + 1]!, uz = x[b + 2]! - x[a + 2]!, vx = x[c]! - x[a]!, vy = x[c + 1]! - x[a + 1]!, vz = x[c + 2]! - x[a + 2]!;
			const p = uy * vz - uz * vy, q = uz * vx - ux * vz, r = ux * vy - uy * vx;
			for (let k = 0; k < 3; k++) {
				const o = tris[i + k]!;
				(slope[o]! += p), (slope[o + 1]! += q), (slope[o + 2]! += r);
			}
			sum += (x[a]! - center[0]) * p + (x[a + 1]! - center[1]) * q + (x[a + 2]! - center[2]) * r;
		}
		return sum;
	};
	middle();
	const full = volume(), shape = x.map((v, i) => v - center[i % 3]!), gap = rest.reduce((s, l) => s + l, 0) / rest.length;
	if (!(full > 1e-12)) throw new Error('ather3d: a soft body needs a closed mesh, its triangles facing out');
	const mass = options.mass ?? (1000 * full) / 6;
	const geometry = uploadGeometry(scene, renderer, 'SoftBody', { positions, normals, ...(from.uvs ? { uvs: from.uvs } : {}), ...(from.colors ? { colors: from.colors } : {}), indices, bounds: { min: [0, 0, 0], max: [0, 0, 0] } });
	let turned: Quat = [0, 0, 0, 1];
	/** How `shape` would lie now, by columns, and turned by `turned`. */
	const lie = (): number[] => {
		const [a, b, c, d] = turned;
		return [1 - 2 * (b * b + c * c), 2 * (a * b + c * d), 2 * (a * c - b * d), 2 * (a * b - c * d), 1 - 2 * (a * a + c * c), 2 * (b * c + a * d), 2 * (a * c + b * d), 2 * (b * c - a * d), 1 - 2 * (a * a + b * b)];
	};
	const hold = (): void => {
		for (let c = 0; c < rest.length; c++) {
			const a = ties[c * 2]!, b = ties[c * 2 + 1]!, wa = free[a / 3]!, wb = free[b / 3]!, dx = x[b]! - x[a]!, dy = x[b + 1]! - x[a + 1]!, dz = x[b + 2]! - x[a + 2]!, l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
			const by = ((l - rest[c]!) / l / (wa + wb || 1)) * 0.2, i = by * wa, j = by * wb;
			(x[a]! += dx * i), (x[a + 1]! += dy * i), (x[a + 2]! += dz * i);
			(x[b]! -= dx * j), (x[b + 1]! -= dy * j), (x[b + 2]! -= dz * j);
		}
		middle();
		if (body.pressure > 0) {
			const off = full * body.pressure - volume();
			let sum = 0;
			for (let i = 0; i < n * 3; i++) sum += slope[i]! ** 2 * free[(i / 3) | 0]!;
			for (let i = 0; i < n * 3; i++) x[i]! += (slope[i]! * free[(i / 3) | 0]! * off) / (sum || 1);
		}
		if (body.stiffness > 0) {
			// The turn that brings its shape closest to where its points are (after Müller et al. 2016), from the last one on.
			const A = new Float64Array(9);
			for (let i = 0; i < n * 3; i += 3) for (let k = 0; k < 9; k++) A[k]! += (x[i + (k % 3)]! - center[k % 3]!) * shape[i + ((k / 3) | 0)]!;
			for (let round = 0; round < 3; round++) {
				const R = lie(), w = [0, 0, 0];
				let dot = 1e-9;
				for (let c = 0; c < 9; c += 3) for (let k = 0; k < 3; k++) {
					const i = (k + 1) % 3, j = (k + 2) % 3;
					(w[k]! += R[c + i]! * A[c + j]! - R[c + j]! * A[c + i]!), (dot += R[c + k]! * A[c + k]!);
				}
				const l = Math.hypot(...w), angle = l / Math.abs(dot), s = l ? Math.sin(angle / 2) / l : 0;
				turned = quatTimes([w[0]! * s, w[1]! * s, w[2]! * s, Math.cos(angle / 2)], turned);
				const q = Math.hypot(...turned);
				turned = turned.map((v) => v / q) as Quat;
			}
			const R = lie(), by = 1 - (1 - Math.min(1, body.stiffness)) ** (1 / 8);
			for (let i = 0; i < n * 3; i += 3) for (let k = 0; k < 3; k++) x[i + k]! += (center[k]! + R[k]! * shape[i]! + R[3 + k]! * shape[i + 1]! + R[6 + k]! * shape[i + 2]! - x[i + k]!) * by * free[i / 3]!;
		}
	};
	const sums = new Float64Array(faces * 3);
	const show = (): void => {
		middle();
		for (let i = 0; i < count * 3; i++) positions[i] = x[point[(i / 3) | 0]! * 3 + (i % 3)]!;
		sums.fill(0);
		for (let i = 0; i < tris.length; i += 3) {
			const a = tris[i]!, b = tris[i + 1]!, c = tris[i + 2]!, u = [0, 1, 2].map((k) => x[b + k]! - x[a + k]!) as Vec3, v = [0, 1, 2].map((k) => x[c + k]! - x[a + k]!) as Vec3;
			for (let k = 0; k < 3; k++) for (let o = 0; o < 3; o++) sums[facing[indices[i + o]!]! * 3 + k]! += u[(k + 1) % 3]! * v[(k + 2) % 3]! - u[(k + 2) % 3]! * v[(k + 1) % 3]!;
		}
		for (let i = 0; i < count; i++) {
			const o = facing[i]! * 3, l = Math.hypot(sums[o]!, sums[o + 1]!, sums[o + 2]!) || 1;
			for (let k = 0; k < 3; k++) normals[i * 3 + k] = sums[o + k]! / l;
		}
		updateGeometry(renderer, geometry);
	};
	const groups: number[][] = [];
	for (let i = 0; i < n; i++) (groups[i >> 6] ??= []).push(i * 3);
	const { v, free, pin, update } = createPoints({ x, world, gravity, mass: mass / n, thickness: options.thickness ?? gap / 10, friction, gap, groups, hold, show });
	const dispose = (): void => geometry.release();
	const body: SoftBody = {
		geometry,
		points: x,
		center,
		get turned() {
			return turned;
		},
		pressure: options.pressure ?? 1,
		stiffness: options.stiffness ?? 0.1,
		push(impulse) {
			for (let i = 0; i < n * 3; i++) v[i]! += (impulse[i % 3]! / mass) * free[(i / 3) | 0]!;
		},
		pin(at, to) {
			let best = 0, least = Infinity;
			for (let i = 0; i < n; i++) {
				const d = Math.hypot(x[i * 3]! - at[0], x[i * 3 + 1]! - at[1], x[i * 3 + 2]! - at[2]);
				if (d < least) (least = d), (best = i);
			}
			pin(best, to);
		},
		update,
		dispose,
		[typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose)]: dispose,
	};
	show();
	return body;
}
