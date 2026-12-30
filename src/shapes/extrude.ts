import type { GeometryData } from '../core/index.ts';
import { bridge, meet, wind, type Point } from './bridge.ts';
import { finish } from './finish.ts';
import { triangulate } from './triangulate.ts';

/** The outlines at one height, and how far the walls there lean toward +Z (radians). */
export interface ExtrudeLayer {
	readonly loops: readonly (readonly Point[])[];
	readonly z: number;
	readonly lean: number;
}

export interface ExtrudeOptions {
	/** How thick it is, from z = 0 to its front (default 1). 0 makes a flat shape facing +Z. */
	readonly depth?: number;
	/** Outlines cut out of it, which must not touch it or one another. */
	readonly holes?: readonly (readonly Point[])[];
	/** Corners of the sides sharper than this, in radians, stay hard edges; gentler ones are smoothed (default 30°). */
	readonly crease?: number;
	/** Rounds or cuts off the front and back edges: `bevelEdges(0.05)`. */
	readonly bevel?: (loops: readonly (readonly Point[])[], depth: number) => readonly ExtrudeLayer[];
}

/** Each side's direction outward, and its length. */
const sidesOf = (loop: readonly Point[]): { x: number; y: number; len: number }[] =>
	loop.map((p, i) => {
		const q = loop[(i + 1) % loop.length]!, dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
		return { x: dy / len, y: -dx / len, len };
	});

/**
 * Gives a flat outline thickness: a letter, a logo, a wall with windows, a floor plan. `outline` lists its corners in
 * the XY plane, in either direction. Images lie across its faces, from the top left of its box, and run round its sides.
 */
export function createExtrudeGeometry(outline: readonly Point[], { depth = 1, holes = [], crease = Math.PI / 6, bevel }: ExtrudeOptions = {}): GeometryData {
	const loops = [wind(outline, true), ...holes.map((h) => wind(h, false))];
	const layers = (depth > 0 && bevel?.(loops, depth)) || [{ loops, z: depth, lean: 0 }, { loops, z: 0, lean: 0 }], ends = layers[0]!.loops;
	const face = bridge(ends[0]!, ends.slice(1) as Point[][]), triangles = triangulate(face.map(([x, y]) => [x, y, 0]));
	const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
	const [x0, x1, y0, y1] = [0, 1].flatMap((k) => { const all = loops[0]!.map((p) => p[k]!); return [Math.min(...all), Math.max(...all)]; }) as [number, number, number, number];
	for (const front of depth > 0 ? [true, false] : [true]) {
		const first = positions.length / 3;
		for (const [x, y] of face) {
			const u = (x - x0) / (x1 - x0);
			positions.push(x, y, front ? depth : 0);
			normals.push(0, 0, front ? 1 : -1);
			uvs.push(front ? u : 1 - u, (y1 - y) / (y1 - y0));
		}
		for (let t = 0; t < triangles.length; t += 3) for (const k of front ? [0, 1, 2] : [0, 2, 1]) indices.push(first + triangles[t + k]!);
	}
	if (depth > 0) loops.forEach((loop, l) => {
		const parts = sidesOf(loop), total = parts.reduce((sum, p) => sum + p.len, 0);
		for (let n = 1; n < layers.length; n++) {
			const wall = [layers[n - 1]!, layers[n]!];
			// Two layers at one height only change how the walls lean.
			if (wall[0]!.z === wall[1]!.z) continue;
			let along = 0;
			parts.forEach((own, i) => {
				const first = positions.length / 3;
				for (const end of [0, 1]) {
					// Shared with the next side round the corner when they bend gently.
					const other = parts[(i + (end ? 1 : -1) + parts.length) % parts.length]!;
					const soft = own.x * other.x + own.y * other.y >= Math.cos(crease), nx = own.x + (soft ? other.x : 0), ny = own.y + (soft ? other.y : 0), len = Math.hypot(nx, ny);
					for (const { loops: at, z, lean } of wall) {
						positions.push(...at[l]![(i + end) % loop.length]!, z);
						normals.push((nx / len) * Math.cos(lean), (ny / len) * Math.cos(lean), Math.sin(lean));
						uvs.push((along + end * own.len) / total, 1 - z / depth);
					}
				}
				along += own.len;
				indices.push(first, first + 1, first + 3, first, first + 3, first + 2);
			});
		}
	});
	return finish(positions, normals, uvs, indices);
}

/**
 * For `createExtrudeGeometry()`'s `bevel`: rounds its front and back edges, `size` inward, in `steps` (1: a flat cut).
 * The outline keeps its size. Where a side is too short, or the shape too thin, all of it gets a smaller bevel.
 */
export function bevelEdges(size: number, steps = 4): NonNullable<ExtrudeOptions['bevel']> {
	return (loops, depth) => {
		let most = Math.min(size, depth / 2);
		// Moving every side inward by 1 moves each corner by `x`, `y` (less where it is a hairpin, whose tip would shoot off).
		const sides = loops.map(sidesOf), corners = sides.map((loop) => loop.map((b, i) => {
			const a = loop[(i || loop.length) - 1]!, k = Math.max(0.2, 1 + a.x * b.x + a.y * b.y);
			return { x: -(a.x + b.x) / k, y: -(a.y + b.y) / k };
		}));
		loops.forEach((loop, l) => loop.forEach(([x, y], i) => {
			const c = corners[l]![i]!, next = (i + 1) % loop.length, own = sides[l]![i]!, d = corners[l]![next]!;
			// How fast the side from here shrinks, and how fast each side across the shape comes closer.
			const cut = (d.x - c.x) * own.y - (d.y - c.y) * own.x;
			if (cut > 0) most = Math.min(most, (own.len / cut) * 0.99);
			sides.forEach((others, m) => others.forEach((s, j) => {
				const [sx, sy] = loops[m]![j]!, along = (sx - x) * s.y - (sy - y) * s.x, gap = (sx - x) * s.x + (sy - y) * s.y, speed = 1 + c.x * s.x + c.y * s.y;
				if (gap > 1e-9 && speed > 0 && along >= 0 && along <= s.len) most = Math.min(most, (gap / speed) * 0.99);
			}));
		}));
		const moved = (by: number): Point[][] => loops.map((loop, l) => loop.map(([x, y], i) => [x + corners[l]![i]!.x * by, y + corners[l]![i]!.y * by]));
		// Points may still run into one another, as those of two holes side by side.
		for (let tries = 0; tries < 40; tries++, most *= 0.8) {
			const lines = moved(most).flatMap((loop) => loop.map((p, i) => [p, loop[(i + 1) % loop.length]!] as const));
			if (!lines.some(([a, b], i) => lines.some(([c, d], j) => j > i && meet(a, b, c, d)))) break;
		}
		const layers: ExtrudeLayer[] = [];
		for (let j = 0; j <= steps; j++) {
			const a = (1 - j / steps) * (Math.PI / 2), inward = j === steps ? 0 : most * (1 - Math.cos(a));
			layers.push({ loops: moved(inward), z: depth - most * (1 - Math.sin(a)), lean: steps === 1 ? Math.PI / 4 : a });
		}
		if (steps === 1) layers.push({ ...layers[1]!, lean: 0 });
		return [...layers, ...layers.map(({ loops: at, z, lean }) => ({ loops: at, z: depth - z, lean: -lean })).reverse()];
	};
}
