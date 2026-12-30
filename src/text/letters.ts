import type { GeometryData } from '../core/index.ts';
import { computeAABBFromPositions } from '../math/index.ts';
import { createExtrudeGeometry, type ExtrudeOptions } from '../shapes/extrude.ts';

export type Point = [x: number, y: number];
export type SolidOptions = Omit<ExtrudeOptions, 'holes'>;

const areaOf = (loop: readonly Point[]): number => loop.reduce((sum, p, i) => { const q = loop[(i + 1) % loop.length]!; return sum + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);
const inside = ([x, y]: Point, loop: readonly Point[]): boolean => loop.reduce((is, a, i) => { const b = loop[(i + 1) % loop.length]!; return a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !is : is; }, false);

/** @internal One mesh of letters, each a list of outlines, some of them holes in others. */
export function solidLetters(letters: readonly (readonly Point[][])[], { depth = 0.2, ...rest }: SolidOptions): GeometryData {
	const made: GeometryData[] = [];
	for (const outlines of letters) {
		const loops = outlines.filter((o) => o.length > 2 && areaOf(o)).sort((a, b) => Math.abs(areaOf(b)) - Math.abs(areaOf(a)));
		// Ink is where the outlines around a point, counted by the way they turn, don't cancel out: one that makes them do so is a hole.
		const round = loops.map((o) => loops.reduce((sum, s) => sum + (s !== o && inside(o[0]!, s) ? Math.sign(areaOf(s)) : 0), Math.sign(areaOf(o)))), solid = loops.filter((_, i) => round[i]), holes = solid.map((): Point[][] => []);
		// It goes to the smallest one around it.
		for (const o of loops) if (!solid.includes(o)) holes[solid.findLastIndex((s) => inside(o[0]!, s))]?.push(o);
		solid.forEach((o, i) => made.push(createExtrudeGeometry(o, { ...rest, depth, holes: holes[i]! })));
	}
	const join = (key: 'positions' | 'normals' | 'uvs'): Float32Array => {
		const out = new Float32Array(made.reduce((sum, g) => sum + g[key]!.length, 0));
		let at = 0;
		for (const g of made) out.set(g[key]!, at), (at += g[key]!.length);
		return out;
	};
	const positions = join('positions'), indices: number[] = [];
	let first = 0;
	for (const g of made) {
		for (const i of g.indices) indices.push(first + i);
		first += g.positions.length / 3;
	}
	return { positions, normals: join('normals'), uvs: join('uvs'), indices: first > 65535 ? new Uint32Array(indices) : new Uint16Array(indices), bounds: computeAABBFromPositions(positions) };
}
