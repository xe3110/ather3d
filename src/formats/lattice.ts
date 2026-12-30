// 3MF beam lattices: rods between points, with a ball where they meet. Loaded on demand; imports nothing at run time.
import type { Faces } from './faces.ts';
import type { Xml } from './xml.ts';

const SIDES = 8;
export function latticeFaces(at: readonly number[], lattice: Xml, beams: readonly Xml[]): Faces {
	const points: number[] = [], corners: number[] = [], sizes: number[] = [], normals: number[] = [], balls = new Map<number, number>(), usual = +lattice.attrs['radius']!, flat = lattice.attrs['cap'] === 'butt';
	/** A ring of points around `c`, each `r` out along its normal; `lean` tips the normals toward the axis. */
	const ring = (c: readonly number[], u: readonly number[], v: readonly number[], axis: readonly number[], r: number, lean: number): number => {
		const first = points.length / 3;
		for (let i = 0; i < SIDES; i++) {
			const a = (i / SIDES) * Math.PI * 2, out = [0, 1, 2].map((k) => (u[k]! * Math.cos(a) + v[k]! * Math.sin(a)) * Math.cos(lean) + axis[k]! * Math.sin(lean));
			normals.push(...out);
			points.push(...out.map((n, k) => c[k]! + n * r));
		}
		return first;
	};
	const join = (a: number, b: number): void => {
		for (let i = 0; i < SIDES; i++) corners.push(a + i, a + ((i + 1) % SIDES), b + ((i + 1) % SIDES), b + i), sizes.push(4);
	};
	const spot = (i: number): number[] => at.slice(i * 3, i * 3 + 3);
	for (const { attrs: b } of beams) {
		const [i, j] = [+b['v1']!, +b['v2']!], p = spot(i), q = spot(j), d = q.map((x, k) => x - p[k]!), long = Math.hypot(...d);
		if (!long) continue;
		const axis = d.map((x) => x / long), r1 = +(b['r1'] ?? usual), r2 = +(b['r2'] ?? b['r1'] ?? usual);
		// Two ways across it: from the axis it leans on least.
		const least = axis.reduce((m, x, k) => (Math.abs(x) < Math.abs(axis[m]!) ? k : m), 0), cross = (a: readonly number[], c: readonly number[]): number[] => [0, 1, 2].map((k) => a[(k + 1) % 3]! * c[(k + 2) % 3]! - a[(k + 2) % 3]! * c[(k + 1) % 3]!);
		const side = cross(axis, [0, 1, 2].map((k) => +(k === least))), s = Math.hypot(...side), u = side.map((x) => x / s), v = cross(axis, u);
		join(ring(p, u, v, axis, r1, 0), ring(q, u, v, axis, r2, 0));
		balls.set(i, Math.max(balls.get(i) ?? 0, r1)).set(j, Math.max(balls.get(j) ?? 0, r2));
	}
	if (!flat) for (const [i, r] of balls) {
		const rings = [-90, -45, 0, 45, 90].map((a) => ring(spot(i), [1, 0, 0], [0, 1, 0], [0, 0, 1], r, (a * Math.PI) / 180));
		rings.slice(1).forEach((b, k) => join(rings[k]!, b));
	}
	return { points, corners, sizes, normals: { data: normals, size: 3 } };
}
