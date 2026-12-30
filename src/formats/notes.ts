// What the dimensions and notes of drawings are made of: lines, filled shapes and words, somewhere in space.
import type { Solid } from './csg.ts';
import { along, out, type Frame, type V3 } from './curves.ts';
import type { Grown } from './faces.ts';
import { fill } from './sweeps.ts';
import type { Pen } from './words.ts';

/** @internal Triangles, and the ends of lines. */
export interface Drawn { readonly to: Grown; readonly lines: number[] }
/** @internal */
export const addLine = ({ lines }: Drawn, points: readonly V3[]): void => points.forEach((p, i) => void (i && lines.push(...points[i - 1]!, ...p)));
/** @internal What is within an odd number of the loops, all in a plane. */
export const addArea = ({ to }: Drawn, loops: readonly (readonly V3[])[], z: V3): void => {
	const s: Solid = { points: [], tris: [] }, from = to.positions.length / 3;
	fill(loops, s);
	for (const p of s.points) to.positions.push(...p), to.normals.push(...z);
	for (const i of s.tris) to.indices.push(from + i);
};
/** @internal Words along X, as high as `size` is and, if it tells, as `wide`; `slant`: how far each letter leans. */
export const addWords = (drawn: Drawn, pen: Pen, text: string, f: Frame, size: number, wide = 0, shift = 0, slant = 0): void => {
	// Drawings tell how high capitals are.
	const hand = { font: ['', 'Arial, Helvetica, sans-serif'] as const }, high = size / 0.716, long = pen.wide(text, hand), by = wide > 0 && long ? Math.min(wide / long, high * 1.25) : high, loops = pen.draw(text, hand);
	if (loops.length) addArea(drawn, loops.map((l) => l.map(([x, y]) => out(f, (x - long * shift) * by - y * high * slant, -y * high, 0))), f.z);
};
/** @internal What is at the end of a line that comes from the direction `back`: an arrow, a ball or a box. */
export const addHead = (drawn: Drawn, tip: V3, back: V3, side: V3, z: V3, [long, wide]: readonly [number, number], shape: 'open' | 'arrow' | 'ball' | 'box' | 'slash', solid: boolean): void => {
	const at = (x: number, y: number): V3 => along(along(tip, back, x * long), side, y * wide), ring = shape === 'ball' ? Array.from({ length: 16 }, (_, i) => at(Math.cos((i * Math.PI) / 8) / 2, Math.sin((i * Math.PI) / 8) / 2)) : shape === 'box' ? [at(-0.5, -0.5), at(0.5, -0.5), at(0.5, 0.5), at(-0.5, 0.5)] : shape === 'slash' ? [at(-0.5, -0.5), at(0.5, 0.5)] : [at(1, -0.5), tip, at(1, 0.5)];
	if (solid) addArea(drawn, [ring], z);
	else addLine(drawn, shape === 'open' || shape === 'slash' ? ring : [...ring, ring[0]!]);
};
