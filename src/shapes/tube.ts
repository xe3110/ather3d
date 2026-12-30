import type { GeometryData } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';
import { finish } from './finish.ts';

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: Vec3, b: Vec3, s: number, t: number): Vec3 => [a[0] * s + b[0] * t, a[1] * s + b[1] * t, a[2] * s + b[2] * t];
const unit = (v: Vec3): Vec3 => mix(v, v, 1 / (Math.hypot(...v) || 1), 0);

/**
 * A pipe along `path`: a cable, a road rail, a tentacle. `radius` may change along it, as a function of how far along
 * (0 to 1). It doesn't twist on the way. `closed` joins its end to its start; otherwise both have flat lids, unless
 * `openEnded`. Give it enough points for its bends, or `smoothPath()` a few.
 */
export function createTubeGeometry(path: readonly Vec3[], radius: number | ((t: number) => number) = 0.1, radialSegs = 12, closed = false, openEnded = false): GeometryData {
	const line = path.filter((p, i) => (i ? path[i - 1] : closed ? path[path.length - 1] : undefined)?.some((v, k) => v !== p[k]) ?? true);
	const n = line.length, rows = closed ? n : n - 1;
	if (n < 2) throw new Error('ather3d: a tube needs a path of at least 2 points');
	const at = (i: number): Vec3 => (closed ? line[(i + n) % n]! : line[Math.min(Math.max(i, 0), n - 1)]!);
	const way = line.map((_, i) => unit(mix(at(i + 1), at(i - 1), 1, -1)));
	// A side to start from, square to the path, carried along it by the least turn at each point.
	const t0 = way[0]!, sides = [unit(cross(t0, Math.abs(t0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))];
	const carry = (side: Vec3, t: Vec3): Vec3 => unit(mix(side, t, 1, -dot(side, t)));
	for (let i = 1; i < n; i++) sides.push(carry(sides[i - 1]!, way[i]!));
	// Round a closed path it comes back turned by some angle, which is spread over its length.
	const back = carry(sides[n - 1]!, t0), twist = closed ? Math.atan2(dot(cross(back, sides[0]!), t0), dot(back, sides[0]!)) : 0;
	const lengths = [0];
	for (let i = 1; i <= rows; i++) lengths.push(lengths[i - 1]! + Math.hypot(...mix(at(i), at(i - 1), 1, -1)));
	const total = lengths[rows]!, segs = Math.max(3, Math.floor(radialSegs));
	const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
	const ring = (i: number, flat = 0): number => {
		const first = positions.length / 3, j = i % n, t = way[j]!, side = sides[j]!, up = cross(t, side), far = lengths[i]! / total, r = typeof radius === 'number' ? radius : radius(far);
		for (let k = 0; k <= segs; k++) {
			// (The last ring of a closed path is the first, exactly.)
			const a = ((k % segs) / segs) * Math.PI * 2 + (j && twist * far), out = mix(side, up, Math.cos(a), Math.sin(a));
			positions.push(...mix(at(i), out, 1, r));
			normals.push(...(flat ? mix(t, t, flat, 0) : out));
			uvs.push(...(flat ? [0.5 + Math.cos(a) / 2, 0.5 - (flat * Math.sin(a)) / 2] : [k / segs, far]));
		}
		return first;
	};
	for (let i = 0; i <= rows; i++) {
		const a = ring(i), next = segs + 1;
		if (i < rows) for (let k = a; k < a + segs; k++) indices.push(k, k + 1, k + next, k + next, k + 1, k + 1 + next);
	}
	if (!closed && !openEnded)
		for (const flat of [-1, 1]) {
			const a = ring(flat < 0 ? 0 : rows, flat);
			for (let k = 1; k < segs - 1; k++) indices.push(a, a + (flat < 0 ? k + 1 : k), a + (flat < 0 ? k : k + 1));
		}
	return finish(positions, normals, uvs, indices);
}

/** A smooth curve through all of `points` (centripetal Catmull-Rom, which makes no loops of its own), as `steps` points to each stretch between two. */
export function smoothPath(points: readonly Vec3[], steps = 8, closed = false): Vec3[] {
	const n = points.length, out: Vec3[] = [];
	// Past the ends of an open path, it goes on straight.
	const at = (i: number): Vec3 => points[closed ? (i + n) % n : i] ?? (i < 0 ? mix(points[0]!, points[1]!, 2, -1) : mix(points[n - 1]!, points[n - 2]!, 2, -1));
	const gap = (a: Vec3, b: Vec3): number => Math.sqrt(Math.hypot(...mix(a, b, 1, -1))) || 1;
	for (let i = 0; i < (closed ? n : n - 1); i++) {
		const p = [at(i - 1), at(i), at(i + 1), at(i + 2)] as const;
		const k0 = -gap(p[0], p[1]), k2 = gap(p[1], p[2]), k3 = k2 + gap(p[2], p[3]);
		for (let s = 0; s < steps; s++) {
			const t = (s / steps) * k2;
			const go = (a: Vec3, b: Vec3, from: number, to: number): Vec3 => mix(a, b, (to - t) / (to - from), (t - from) / (to - from));
			const a = go(p[0], p[1], k0, 0), b = go(p[1], p[2], 0, k2), c = go(p[2], p[3], k2, k3);
			out.push(go(go(a, b, k0, k2), go(b, c, 0, k3), 0, k2));
		}
	}
	if (!closed) out.push([...points[n - 1]!]);
	return out;
}
