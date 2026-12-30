// Line drawings that show where things are: a ground grid, axes, boxes, and the edges of a mesh. Each is geometry for
// `lineMaterial()` or any other material.
import type { GeometryData } from '../core/index.ts';
import type { AABB } from '../math/index.ts';
import { lineGeometry } from './index.ts';

/** A square grid on the ground (the XZ plane), `size` wide, centered on the origin. */
export function gridGeometry(size = 10, divisions = 10): GeometryData {
	const lines: number[] = [], h = size / 2;
	for (let i = 0; i <= divisions; i++) {
		const at = (i / divisions) * size - h;
		lines.push(-h, 0, at, h, 0, at, at, 0, -h, at, 0, h);
	}
	return lineGeometry(lines);
}

/** The X, Y and Z axes in red, green and blue, for a material with `vertexColors: true`. */
export function axesGeometry(size = 1): GeometryData {
	return lineGeometry([0, 0, 0, size, 0, 0, 0, 0, 0, 0, size, 0, 0, 0, 0, 0, 0, size], 'segments', { colors: [1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1] });
}

/** The 12 edges of a box, such as a geometry's `bounds`. */
export function boxEdgesGeometry({ min, max }: AABB): GeometryData {
	const lines: number[] = [];
	for (let corner = 0; corner < 8; corner++)
		for (let k = 0; k < 3; k++)
			if (!((corner >> k) & 1)) for (const c of [corner, corner | (1 << k)]) for (let j = 0; j < 3; j++) lines.push((c >> j) & 1 ? max[j]! : min[j]!);
	return lineGeometry(lines);
}

/**
 * The edges of a mesh where its faces meet at more than `angle` radians (default 30°), and its open rims: an outline
 * drawing. With `angle` 0, every edge there is, once: a wireframe.
 */
export function edgesGeometry({ positions: p, indices }: GeometryData, angle = Math.PI / 6): GeometryData {
	// Vertices at the same place are one, whatever their normals and UVs.
	const ids = new Map<string, number>(), id = Array.from({ length: p.length / 3 }, (_, i) => {
		const key = `${p[i * 3]! + 0},${p[i * 3 + 1]! + 0},${p[i * 3 + 2]! + 0}`;
		return ids.get(key) ?? (ids.set(key, i), i);
	});
	const edges = new Map<string, { a: number; b: number; normal: number[]; sharp: boolean }>();
	for (let t = 0; t < indices.length; t += 3) {
		const corners = [0, 1, 2].map((k) => id[indices[t + k]!]!) as [number, number, number];
		const [u, v] = [1, 2].map((k) => [0, 1, 2].map((j) => p[corners[k]! * 3 + j]! - p[corners[0] * 3 + j]!)) as [number[], number[]];
		const normal = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!], len = Math.hypot(...normal);
		if (!len) continue;
		for (let k = 0; k < 3; k++) {
			const a = corners[k]!, b = corners[(k + 1) % 3]!, key = a < b ? `${a},${b}` : `${b},${a}`, other = edges.get(key);
			const n = normal.map((x) => x / len);
			// Until a second face is found beside it, an edge is a rim.
			if (!other) edges.set(key, { a, b, normal: n, sharp: true });
			else other.sharp = !angle || n.reduce((sum, x, j) => sum + x * other.normal[j]!, 0) < Math.cos(angle);
		}
	}
	return lineGeometry([...edges.values()].flatMap(({ a, b, sharp }) => (sharp ? [...p.subarray(a * 3, a * 3 + 3), ...p.subarray(b * 3, b * 3 + 3)] : [])));
}
