// Solids with flat faces. Their faces are found from their corners, so each takes no more than those.
import type { GeometryData } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';
import { finish } from './finish.ts';

const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scaled = (a: Readonly<Vec3>, by: number): Vec3 => [a[0] * by, a[1] * by, a[2] * by];

/**
 * The solid whose corners these are, whatever their order, without dents: points inside it are left out. With a `radius`, its
 * corners are moved that far from the origin, and `detail` splits each edge in so many more parts, rounding it to a ball.
 * Without one it stays as it is. Images wrap around it, upright, and need `wrapS: 'repeat'`.
 */
export function createPolyhedronGeometry(corners: readonly Readonly<Vec3>[], radius?: number, detail = 0): GeometryData {
	const positions: number[] = [], normals: number[] = [], uvs: number[] = [], parts = Math.max(0, Math.floor(detail)) + 1, round = radius !== undefined && parts > 1;
	const near = 1e-5 * Math.max(...corners.map((c) => Math.hypot(...c))), seen = new Set<string>();
	const onBall = (p: Vec3): Vec3 => (radius === undefined ? p : scaled(p, radius / Math.hypot(...p)));
	const triangle = (...t: readonly Vec3[]): void => {
		const c = cross(sub(t[1]!, t[0]!), sub(t[2]!, t[0]!)), n = scaled(c, 1 / Math.hypot(...c)), turn = (p: Vec3): number => Math.atan2(p[2], -p[0]) / Math.PI / 2 + 0.5;
		const mid = turn(t[0]!.map((_, k) => t[0]![k]! + t[1]![k]! + t[2]![k]!) as Vec3);
		for (const p of t) {
			const l = Math.hypot(...p) || 1, u = Math.hypot(p[0], p[2]) < l * 1e-6 ? mid : turn(p);
			positions.push(...p), normals.push(...(round ? scaled(p, 1 / l) : n));
			// Across the seam, on past 1; a pole has no side of its own.
			uvs.push(u - Math.round(u - mid), Math.acos(Math.min(1, Math.max(-1, p[1] / l))) / Math.PI);
		}
	};
	corners.forEach((a, i) => corners.slice(i + 1).forEach((b, j) => corners.slice(i + j + 2).forEach((c) => {
		let n = cross(sub(b, a), sub(c, a));
		const l = Math.hypot(...n);
		if (l < near * near) return;
		n = scaled(n, 1 / l);
		const off = corners.map((p) => dot(sub(p, a), n)), out = Math.max(...off) < near;
		if (!out && Math.min(...off) > -near) n = scaled(n, -1);
		else if (!out) return;
		const face = corners.filter((_, k) => Math.abs(off[k]!) < near), key = n.map((v) => Math.round(v * 1e4) + 0).join();
		if (seen.has(key)) return;
		seen.add(key);
		// Its corners in turn, seen from outside.
		const mid = scaled(face.reduce<Vec3>((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]), 1 / face.length), x = sub(face[0]!, mid), y = cross(n, x), angle = (p: Readonly<Vec3>): number => Math.atan2(dot(sub(p, mid), y), dot(sub(p, mid), x));
		const [p, ...rest] = face.sort((s, t) => angle(s) - angle(t)) as [Vec3, ...Vec3[]];
		for (let k = 1; k < rest.length; k++) {
			const q = sub(rest[k - 1]!, p), r = sub(rest[k]!, rest[k - 1]!), at = (s: number, t: number): Vec3 => onBall(p.map((v, e) => v + (q[e]! * s + r[e]! * t) / parts) as Vec3);
			for (let s = 0; s < parts; s++) for (let t = 0; t <= s; t++) {
				triangle(at(s, t), at(s + 1, t), at(s + 1, t + 1));
				if (t < s) triangle(at(s, t), at(s + 1, t + 1), at(s, t + 1));
			}
		}
	})));
	return finish(positions, normals, uvs, positions.slice(0, positions.length / 3).map((_, i) => i));
}

/** `(a, b, c)` with every sign, its axes passed round. */
const around = (a: number, b: number, c: number): Vec3[] =>
	Array.from({ length: 24 }, (_, i) => {
		const p = [a, b, c].map((v, k) => v * (i & (1 << k) ? -1 : 1)), k = i >> 3;
		return [p[k]!, p[(k + 1) % 3]!, p[(k + 2) % 3]!] as Vec3;
	}).filter((p, i, all) => all.findIndex((q) => q.every((v, k) => v === p[k] || v + p[k]! === 0 && !v)) === i);
const PHI = (1 + Math.sqrt(5)) / 2;

/** 4 triangles. Like the others, `radius` is to its corners, and `detail` rounds it to a ball (Three.js's shapes of the same names). */
export const createTetrahedronGeometry = (radius = 1, detail = 0): GeometryData => createPolyhedronGeometry([[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]], radius, detail);
/** 8 triangles. */
export const createOctahedronGeometry = (radius = 1, detail = 0): GeometryData => createPolyhedronGeometry(around(1, 0, 0), radius, detail);
/** 12 pentagons. */
export const createDodecahedronGeometry = (radius = 1, detail = 0): GeometryData => createPolyhedronGeometry([...around(1, 1, 1), ...around(0, 1 / PHI, PHI)], radius, detail);
/** 20 triangles. With `detail`, a ball whose triangles are all about the same size. */
export const createIcosahedronGeometry = (radius = 1, detail = 0): GeometryData => createPolyhedronGeometry(around(1, PHI, 0), radius, detail);
