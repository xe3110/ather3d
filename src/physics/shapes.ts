// What bodies are made of. Every shape is a convex solid of corners and faces with a rounding around it: a ball is one
// corner, a capsule two. A mesh is its triangles, and only for what isn't moved by others.
import type { GeometryData, SceneNode } from '../core/index.ts';
import type { Mat4, Vec3 } from '../math/index.ts';

/** @internal A convex solid: `points`, its faces' corners in order, its edges' directions, grown by `round`. */
export interface Hull {
	readonly points: Float32Array;
	readonly faces: readonly (readonly number[])[];
	/** A face's outward normal, 3 numbers each. */
	readonly normals: Float32Array;
	readonly edges: Float32Array;
	readonly round: number;
}

export interface Shape {
	/** @internal */
	readonly hulls: readonly Hull[];
	/** @internal Triangles, by a grid over their two widest axes. */
	readonly mesh?: MeshShape;
	readonly volume: number;
	/** Where it balances. */
	readonly center: Vec3;
	/** Its moments about that, for a mass of 1: xx, yy, zz, xy, xz, yz. */
	readonly inertia: readonly [number, number, number, number, number, number];
}

/** @internal */
export interface MeshShape {
	/** What it is made of, to make it again in a worker. */
	readonly from: Pick<GeometryData, 'positions' | 'indices'>;
	readonly triangle: (i: number) => Hull;
	/** Whether something in front of triangle `i` (`side` 1; behind: -1) can bump into its rim at `p`: not where the next triangle goes on level, or rises. */
	sharp(i: number, p: ArrayLike<number>, side: number): boolean;
	/** Calls `visit` with each triangle that may touch the box. */
	near(min: ArrayLike<number>, max: ArrayLike<number>, visit: (i: number) => void): void;
	readonly min: Vec3;
	readonly max: Vec3;
}

const sub = (p: ArrayLike<number>, a: number, b: number): Vec3 => [p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const unit = (v: Vec3): Vec3 => {
	const l = Math.hypot(...v) || 1;
	return [v[0] / l, v[1] / l, v[2] / l];
};

function hullOf(points: Float32Array, faces: readonly (readonly number[])[], round: number): Hull {
	const normals = new Float32Array(faces.length * 3), edges: number[] = [];
	faces.forEach((f, i) => {
		normals.set(unit(cross(sub(points, f[1]!, f[0]!), sub(points, f[2]!, f[0]!))), i * 3);
		f.forEach((a, k) => {
			// Each direction once: a box has 3.
			const e = unit(sub(points, f[(k + 1) % f.length]!, a));
			for (let j = 0; j < edges.length; j += 3) if (Math.abs(e[0] * edges[j]! + e[1] * edges[j + 1]! + e[2] * edges[j + 2]!) > 0.9999) return;
			edges.push(...e);
		});
	});
	return { points, faces, normals, edges: new Float32Array(edges), round };
}
const solid = (hull: Hull, volume: number, inertia: Shape['inertia'], center: Vec3 = [0, 0, 0]): Shape => ({ hulls: [hull], volume, inertia, center });

export function ball(radius = 0.5): Shape {
	const i = 0.4 * radius * radius;
	return solid({ points: new Float32Array(3), faces: [], normals: new Float32Array(), edges: new Float32Array(), round: radius }, (4 / 3) * Math.PI * radius ** 3, [i, i, i, 0, 0, 0]);
}

/** `size`: its full width, height and depth. */
export function box(size: Readonly<Vec3> = [1, 1, 1]): Shape {
	const [x, y, z] = size.map((v) => v / 2) as Vec3;
	return solid(
		hullOf(new Float32Array([-x, -y, -z, x, -y, -z, -x, y, -z, x, y, -z, -x, -y, z, x, -y, z, -x, y, z, x, y, z]), [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]], 0),
		8 * x * y * z,
		[(y * y + z * z) / 3, (x * x + z * z) / 3, (x * x + y * y) / 3, 0, 0, 0],
	);
}

/** The box around a node's mesh, as big as it is in the world: the node's scale counts, which other shapes leave out. */
export function around(node: SceneNode): Shape {
	let top = node;
	while (top.parent) top = top.parent;
	top.updateWorldMatrices();
	const m = node.worldMatrix, a = node.attachment, { min, max } = a?.kind === 'mesh' ? a.geometry.value.bounds : { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] };
	const s = [0, 4, 8].map((k) => Math.hypot(m[k]!, m[k + 1]!, m[k + 2]!));
	const b = box(s.map((v, k) => v * (max[k]! - min[k]!)) as Vec3), center = s.map((v, k) => (v * (max[k]! + min[k]!)) / 2) as Vec3;
	return { ...b, center, hulls: b.hulls.map((h) => ({ ...h, points: h.points.map((v, i) => v + center[i % 3]!) })) };
}

/** Upright, `height` from tip to tip. */
export function capsule(radius = 0.3, height = 1.8): Shape {
	const h = Math.max(0, height / 2 - radius), tube = Math.PI * radius * radius * h * 2, tips = (4 / 3) * Math.PI * radius ** 3, all = tube + tips, r2 = radius * radius;
	const y = (tube * r2 * 0.5 + tips * r2 * 0.4) / all, x = (tube * (r2 / 4 + (h * h) / 3) + tips * (r2 * 0.4 + h * h + 0.75 * h * radius)) / all;
	return solid({ points: new Float32Array([0, -h, 0, 0, h, 0]), faces: [], normals: new Float32Array(), edges: new Float32Array(h ? [0, 1, 0] : []), round: radius }, all, [x, y, x, 0, 0, 0]);
}

/** Upright, with `sides` flat sides (default 16). */
export function cylinder(radius = 0.5, height = 1, sides = 16): Shape {
	const h = height / 2, p: number[] = [], ring = Array.from({ length: sides }, (_, i) => i);
	for (const i of ring) for (const y of [-h, h]) p.push(Math.cos((i / sides) * Math.PI * 2) * radius, y, Math.sin((i / sides) * Math.PI * 2) * radius);
	const x = (3 * radius * radius + height * height) / 12;
	return solid(hullOf(new Float32Array(p), [ring.map((i) => i * 2), [...ring].reverse().map((i) => i * 2 + 1), ...ring.map((i) => [i * 2, i * 2 + 1, ((i + 1) % sides) * 2 + 1, ((i + 1) % sides) * 2])], 0), Math.PI * radius * radius * height, [x, (radius * radius) / 2, x, 0, 0, 0]);
}

/**
 * The tightest convex solid around the points: for things that are no box, ball or cylinder. Points within `skin` (default
 * 1% of its size) of the solid so far are left out, which keeps it simple.
 */
export function hull(points: ArrayLike<number>, skin?: number): Shape {
	const n = points.length / 3, lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < n * 3; i++) (lo[i % 3] = Math.min(lo[i % 3]!, points[i]!)), (hi[i % 3] = Math.max(hi[i % 3]!, points[i]!));
	const size = Math.max(...hi.map((v, k) => v - lo[k]!)), eps = skin ?? size * 0.01;
	/** The point farthest along or from what `far` measures. */
	const most = (far: (i: number) => number): number => {
		let at = 0, best = -Infinity;
		for (let i = 0; i < n; i++) if (far(i) > best) (best = far(i)), (at = i);
		return at;
	};
	const axis = [0, 1, 2].reduce((a, k) => (hi[k]! - lo[k]! > hi[a]! - lo[a]! ? k : a), 0);
	const a = most((i) => -points[i * 3 + axis]!), b = most((i) => points[i * 3 + axis]!), ab = sub(points, b, a), c = most((i) => Math.hypot(...cross(ab, sub(points, i, a)))), up = cross(ab, sub(points, c, a)), d = most((i) => Math.abs(dot(up, sub(points, i, a))));
	if (!(Math.abs(dot(unit(up), sub(points, d, a))) > size * 1e-5)) throw new Error('ather3d: a hull needs points that are not all in one plane');
	interface Face { v: readonly [number, number, number]; n: Vec3; d: number }
	const face = (...v: [number, number, number]): Face => {
		const m = unit(cross(sub(points, v[1], v[0]), sub(points, v[2], v[0])));
		return { v, n: m, d: dot(m, [points[v[0] * 3]!, points[v[0] * 3 + 1]!, points[v[0] * 3 + 2]!]) };
	};
	const off = (f: Face, i: number): number => f.n[0] * points[i * 3]! + f.n[1] * points[i * 3 + 1]! + f.n[2] * points[i * 3 + 2]! - f.d;
	let faces = dot(up, sub(points, d, a)) > 0 ? [face(a, c, b), face(a, b, d), face(b, c, d), face(c, a, d)] : [face(a, b, c), face(b, a, d), face(c, b, d), face(a, c, d)];
	for (let round = 0; round < 250; round++) {
		// The point farthest outside takes the faces it sees, and joins the rim around them.
		let far = eps, tip = -1;
		for (let i = 0; i < n; i++) {
			let out = -Infinity;
			for (const f of faces) out = Math.max(out, off(f, i));
			if (out > far) (far = out), (tip = i);
		}
		if (tip < 0) break;
		const sees = (f: Face): boolean => off(f, tip) > size * 1e-7, seen = faces.filter(sees), rim = new Map<string, [number, number]>();
		for (const { v } of seen) v.forEach((p, k) => {
			const q = v[(k + 1) % 3]!;
			if (!rim.delete(`${q},${p}`)) rim.set(`${p},${q}`, [p, q]);
		});
		faces = [...faces.filter((f) => !sees(f)), ...[...rim.values()].map(([p, q]) => face(p, q, tip))];
	}
	const { volume, center, inertia } = weigh(points, faces.flatMap((f) => f.v));
	// Triangles in one plane are one face; its corners are the edges no other of them shares.
	const flat: number[][] = [], left = new Set(faces), used = new Map<number, number>(), kept: number[] = [];
	const own = (i: number): number => used.get(i) ?? (used.set(i, kept.length / 3), kept.push(points[i * 3]! - center[0], points[i * 3 + 1]! - center[1], points[i * 3 + 2]! - center[2]), used.size - 1);
	for (const f of left) {
		const rim = new Map<number, number>();
		for (const g of [...left]) if (dot(f.n, g.n) > 0.9999 && Math.abs(f.d - g.d) < size * 1e-3) {
			left.delete(g);
			g.v.forEach((p, k) => {
				const q = g.v[(k + 1) % 3]!;
				if (rim.get(q) === p) rim.delete(q);
				else rim.set(p, q);
			});
		}
		const loop: number[] = [], start = [...rim.keys()][0]!;
		for (let p = start; loop.length < rim.size; p = rim.get(p)!) {
			loop.push(p);
			if (rim.get(p) === start || rim.get(p) === undefined) break;
		}
		if (loop.length > 2) flat.push(loop.map(own));
	}
	return { hulls: [moved(hullOf(new Float32Array(kept), flat, 0), center)], volume, center, inertia };
}
const moved = (h: Hull, by: Readonly<Vec3>): Hull => ({ ...h, points: h.points.map((v, i) => v + by[i % 3]!) });

/** Volume, center and moments of what triangles enclose. */
function weigh(p: ArrayLike<number>, tris: ArrayLike<number>): Pick<Shape, 'volume' | 'center' | 'inertia'> {
	let volume = 0;
	const c: Vec3 = [0, 0, 0], s = [0, 0, 0, 0, 0, 0], pairs = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]] as const;
	for (let t = 0; t < tris.length; t += 3) {
		const [a, b, d] = [0, 1, 2].map((k) => [0, 1, 2].map((j) => p[tris[t + k]! * 3 + j]!)) as [Vec3, Vec3, Vec3], v = dot(a, cross(b, d)) / 6;
		volume += v;
		for (let k = 0; k < 3; k++) c[k]! += (v * (a[k]! + b[k]! + d[k]!)) / 4;
		pairs.forEach(([i, j], k) => (s[k]! += (v * ((a[i] + b[i] + d[i]) * (a[j] + b[j] + d[j]) + a[i] * a[j] + b[i] * b[j] + d[i] * d[j])) / 20));
	}
	const center = c.map((v) => v / volume) as Vec3, [xx, yy, zz, xy, xz, yz] = pairs.map(([i, j], k) => s[k]! / volume - center[i] * center[j]) as [number, number, number, number, number, number];
	return { volume, center, inertia: [yy + zz, xx + zz, xx + yy, -xy, -xz, -yz] };
}

/** Several shapes as one body, each `[shape, position]`: a hammer, a table. */
export function compound(parts: readonly (readonly [Shape, Readonly<Vec3>])[]): Shape {
	const volume = parts.reduce((s, [a]) => s + a.volume, 0), center = [0, 1, 2].map((k) => parts.reduce((s, [a, p]) => s + a.volume * (a.center[k]! + p[k]!), 0) / volume) as Vec3;
	const inertia = [0, 0, 0, 0, 0, 0] as [number, number, number, number, number, number];
	for (const [a, p] of parts) {
		const d = p.map((v, k) => v + a.center[k]! - center[k]!) as Vec3, l = dot(d, d);
		a.inertia.forEach((v, k) => (inertia[k]! += (a.volume / volume) * (v + (k < 3 ? l - d[k]! * d[k]! : -[d[0] * d[1], d[0] * d[2], d[1] * d[2]][k - 3]!))));
	}
	return { hulls: parts.flatMap(([a, p]) => a.hulls.map((h) => moved(h, p))), volume, center, inertia };
}

/** A geometry's triangles as they are, hollows and all: for ground and buildings, which nothing pushes. `matrix`: how they lie in the body's node. */
export function mesh({ positions, indices }: Pick<GeometryData, 'positions' | 'indices'>, matrix?: Mat4): Shape {
	const p = matrix ? positions.map((_, i) => matrix[i % 3]! * positions[i - (i % 3)]! + matrix[4 + (i % 3)]! * positions[i - (i % 3) + 1]! + matrix[8 + (i % 3)]! * positions[i - (i % 3) + 2]! + matrix[12 + (i % 3)]!) : positions;
	const count = Math.floor(indices.length / 3), min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity], ends = new Float32Array(count * 6);
	for (let t = 0; t < count; t++) for (let k = 0; k < 3; k++) {
		const v = [0, 1, 2].map((j) => p[indices[t * 3 + j]! * 3 + k]!);
		min[k] = Math.min(min[k]!, (ends[t * 6 + k] = Math.min(...v)));
		max[k] = Math.max(max[k]!, (ends[t * 6 + 3 + k] = Math.max(...v)));
	}
	const [u, v] = [0, 1, 2].sort((a, b) => max[b]! - min[b]! - (max[a]! - min[a]!)) as [number, number], side = Math.max(1, Math.min(512, Math.ceil(Math.sqrt(count)))), du = (max[u]! - min[u]!) / side || 1, dv = (max[v]! - min[v]!) / side || 1;
	const cells = new Map<number, number[]>(), at = (x: number, k: number, d: number): number => Math.min(side - 1, Math.max(0, Math.floor((x - min[k]!) / d)));
	const each = (lo: ArrayLike<number>, hi: ArrayLike<number>, o: number, visit: (cell: number) => void): void => {
		for (let i = at(lo[u]!, u, du); i <= at(hi[o + u]!, u, du); i++) for (let j = at(lo[v]!, v, dv); j <= at(hi[o + v]!, v, dv); j++) visit(i * side + j);
	};
	for (let t = 0; t < count; t++) each(ends.subarray(t * 6), ends.subarray(t * 6), 3, (c) => void (cells.get(c)?.push(t) ?? cells.set(c, [t])));
	const made = new Map<number, Hull>(), stamp = new Uint32Array(count);
	/** For each side of each triangle, how far the next one's far corner is above it, as a share of its length; none next to it: `undefined`. */
	let folds: (number | undefined)[] | undefined;
	const corner = (t: number, k: number): ArrayLike<number> => p.subarray(indices[t * 3 + (k % 3)]! * 3, indices[t * 3 + (k % 3)]! * 3 + 3), diff = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
	const upOf = (t: number): Vec3 => unit(cross(diff(corner(t, 1), corner(t, 0)), diff(corner(t, 2), corner(t, 0))));
	const fold = (): (number | undefined)[] => {
		const sides = new Map<string, number>(), out: (number | undefined)[] = [], name = (v: ArrayLike<number>): string => `${Math.round(v[0]! * 1e4)},${Math.round(v[1]! * 1e4)},${Math.round(v[2]! * 1e4)}`;
		for (let t = 0; t < count; t++) for (let k = 0; k < 3; k++) {
			const a = name(corner(t, k)), b = name(corner(t, k + 1)), key = a < b ? `${a}|${b}` : `${b}|${a}`, o = sides.get(key);
			if (o === undefined) {
				sides.set(key, t * 3 + k);
				continue;
			}
			for (const [x, y] of [[t * 3 + k, o], [o, t * 3 + k]] as const) {
				const far = diff(corner(Math.floor(y / 3), (y % 3) + 2), corner(Math.floor(x / 3), x % 3));
				out[x] = dot(upOf(Math.floor(x / 3)), far) / (Math.hypot(...far) || 1);
			}
		}
		return out;
	};
	let round = 0;
	return {
		hulls: [],
		volume: 0,
		center: [0, 0, 0],
		inertia: [0, 0, 0, 0, 0, 0],
		mesh: {
			from: { positions: p, indices },
			min,
			max,
			triangle: (t) => made.get(t) ?? (made.set(t, hullOf(new Float32Array([0, 1, 2].flatMap((k) => [...p.subarray(indices[t * 3 + k]! * 3, indices[t * 3 + k]! * 3 + 3)])), [[0, 1, 2], [2, 1, 0]], 0)), made.get(t)!),
			sharp(t, at, side) {
				folds ??= fold();
				for (let k = 0; k < 3; k++) {
					const a = corner(t, k), e = diff(corner(t, k + 1), a), l = Math.hypot(...e) || 1, h = folds[t * 3 + k];
					if (Math.hypot(...cross(e, diff(at, a))) / l < l * 1e-3 + 1e-4 && (h === undefined || h * side < -0.01)) return true;
				}
				return false;
			},
			near(lo, hi, visit) {
				for (let k = 0; k < 3; k++) if (lo[k]! > max[k]! || hi[k]! < min[k]!) return;
				round++;
				each(lo, hi, 0, (c) => {
					for (const t of cells.get(c) ?? []) {
						if (stamp[t] === round) continue;
						stamp[t] = round;
						const o = t * 6;
						if (ends[o]! <= hi[0]! && ends[o + 3]! >= lo[0]! && ends[o + 1]! <= hi[1]! && ends[o + 4]! >= lo[1]! && ends[o + 2]! <= hi[2]! && ends[o + 5]! >= lo[2]!) visit(t);
					}
				});
			},
		},
	};
}
