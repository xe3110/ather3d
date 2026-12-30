// The notes, dimensions, leaders and hatching of IGES files. Loaded on demand.
import { along, dot, frame, trace, type Curve, type V3 } from './curves.ts';
import type { Grown } from './faces.ts';
import { addHead, addLine, addWords, type Drawn } from './notes.ts';
import type { Pen } from './words.ts';

interface Entry { readonly is: number; readonly form: number; readonly v: readonly (number | string)[]; readonly move: number; readonly color: number }
/** What of the file's reader this takes. */
export interface IgesDrawing {
	get(id: number): Entry | undefined;
	curve(id: number): Curve | undefined;
	move(id: number): ((p: V3) => V3) | undefined;
	partOf(color: number): { readonly to: Grown; readonly loose: number[] };
	warn(message: string): void;
}
/** Which values of a dimension are things to draw; from the last on, as many as the value there tells. */
const PARTS: Readonly<Record<number, readonly [ones: readonly number[], lists: readonly number[]]>> = { 202: [[0, 1, 2, 6, 7], []], 204: [[0, 1, 2, 3, 4, 5, 6], []], 206: [[0, 1, 2], []], 208: [[4], [5]], 210: [[0], [1]], 216: [[0, 1, 2, 3, 4], []], 218: [[0, 1, 2], []], 220: [[0, 1, 2], []], 222: [[0, 1, 4], []], 228: [[0], [1, -1]] };
const HEADS = ['open', 'open', 'arrow', 'arrow', 'open', 'ball', 'ball', 'box', 'box', 'slash', 'slash', 'arrow', 'ball'] as const;

/** @internal Whether this draws it. */
export const isNote = ({ is, form }: Entry): boolean => is in PARTS || is === 212 || is === 214 || is === 230 || (is === 106 && form > 19 && form < 41);

export { penOf } from './words.ts';
/** @internal Draws a dimension or a note, and all it is made of. */
export function drawNote(id: number, file: IgesDrawing, pen: Pen, around?: V3, depth = 0): void {
	const e = file.get(id);
	if (!e || depth > 9) return;
	const n = (i: number): number => +(e.v[i] ?? 0) || 0, { to, loose: lines } = file.partOf(e.color), drawn: Drawn = { to, lines }, before = [to.positions.length, lines.length] as const, next = (i: number, vertex?: V3): void => { if (n(i) > 0) drawNote(n(i), file, pen, vertex, depth + 1); };
	const own = PARTS[e.is];
	if (own) {
		for (const i of own[0]) next(i, e.is === 202 ? [n(3), n(4), 0] : undefined);
		let at = 0;
		for (const l of own[1]) { at = l < 0 ? at : l; for (let k = n(at); k > 0; k--) next(++at); at++; }
		return;
	}
	if (e.is === 212) {
		for (let i = 0, o = 1; i < Math.max(1, n(0)); i++, o += 12) {
			// Its kind of letters, slant, turn, mirror and direction come before where it is, and the words.
			const [wide, high, kind, slant, turn, mirror, down] = [1, 2, 3, 4, 5, 6, 7].map((k) => n(o + k)) as [number, number, number, number, number, number, number], raw = `${e.v[o + 11] ?? ''}`, at: V3 = [n(o + 8), n(o + 9), n(o + 10)];
			// Two signs of the fonts for drawings: a diameter, and a degree.
			const words = kind >= 1001 && kind <= 1003 ? raw.replace(/^n$|n(?=[\d.])/, '⌀').replace(/~/g, '°') : kind === 2001 ? new TextDecoder('iso-2022-jp').decode(Uint8Array.from([27, 36, 66, ...(raw.match(/../g) ?? []).map((h) => parseInt(h, 16))])) : raw;
			if (!words.trim()) continue;
			const [c, s] = [Math.cos(turn), Math.sin(turn)], flip = mirror === 1 ? -1 : 1, f = { ...frame(at), x: [c * flip, s * flip, 0] as V3, y: (mirror === 2 ? [s, -c, 0] : [-s, c, 0]) as V3 }, lean = slant && Math.abs(slant - Math.PI / 2) > 1e-3 ? 1 / Math.tan(slant) : 0;
			if (down) [...words].forEach((letter, k) => addWords(drawn, pen, letter, { ...f, o: along(at, f.y, -k * high * 1.4) }, high, 0, 0, lean));
			else addWords(drawn, pen, words, f, high, wide, 0, lean);
		}
	} else if (e.is === 214) {
		const [count, long, wide, z] = [n(0), n(1), n(2), n(3)], points = Array.from({ length: count + 1 }, (_, i): V3 => [n(4 + i * 2), n(5 + i * 2), z]);
		// Those of angles go round their corner.
		const line = around && count === 1 ? round(points[0]!, points[1]!, [around[0], around[1], z]) : points, d = along(line[1] ?? line[0]!, line[0]!, -1), l = Math.hypot(...d) || 1, back: V3 = [d[0] / l, d[1] / l, 0];
		addLine(drawn, line);
		if (e.form !== 4 && long && wide) addHead(drawn, points[0]!, back, [-back[1], back[0], 0], [0, 0, 1], [long, wide], HEADS[e.form] ?? 'open', [3, 6, 8].includes(e.form));
	} else if (e.is === 106 && e.form > 19) {
		// Pieces of two points each; those that go to a dimension begin with a gap.
		const kind = n(0), size = kind === 1 ? 2 : kind * 3 - 3, from = kind === 1 ? 3 : 2, point = (i: number): V3 => [n(from + i * size), n(from + i * size + 1), kind === 1 ? n(2) : n(from + i * size + 2)];
		for (let i = +(e.form === 40); i + 1 < n(1); i += 2) addLine(drawn, [point(i), point(i + 1)]);
	} else if (e.is === 230) hatch();
	else { const c = file.curve(id); if (c) addLine(drawn, trace(c)); return; }
	/** Lines across an outline, but not across what is left free in it. */
	function hatch(): void {
		const loops = [n(0), ...Array.from({ length: n(7) }, (_, i) => n(8 + i))].flatMap((l) => { const c = file.curve(l); return c ? [trace(c)] : []; }), [gap, angle] = [n(5), n(6)], way: V3 = [Math.cos(angle), Math.sin(angle), 0], side: V3 = [-way[1], way[0], 0], o: V3 = [n(2), n(3), n(4)], far = loops.flat().map((p) => dot(along(p, o, -1), side)), [lo, hi] = [Math.min(...far), Math.max(...far)];
		if (!n(1) || !(gap > 0) || (hi - lo) / gap > 5000) return;
		for (let k = Math.ceil(lo / gap); k * gap <= hi; k++) {
			const hits = loops.flatMap((l) => l.flatMap((a, i) => { const b = l[(i + 1) % l.length]!, [p, q] = [a, b].map((x) => dot(along(x, o, -1), side) - k * gap) as [number, number]; return p > 0 !== q > 0 ? [dot(along(along(a, along(b, a, -1), p / (p - q)), o, -1), way)] : []; })).sort((a, b) => a - b), at = along(o, side, k * gap);
			for (let i = 0; i + 1 < hits.length; i += 2) addLine(drawn, [along(at, way, hits[i]!), along(at, way, hits[i + 1]!)]);
		}
	}
	const put = file.move(e.move);
	if (put) for (const [k, list] of [to.positions, lines].entries()) for (let i = before[k as 0 | 1]; i < list.length; i += 3) list.splice(i, 3, ...put([list[i]!, list[i + 1]!, list[i + 2]!]));
}
/** The arc from `a` to `b` round `o`, the shorter way. */
const round = (a: V3, b: V3, o: V3): V3[] => {
	const [p, q] = [a, b].map((x) => Math.atan2(x[1] - o[1], x[0] - o[0])) as [number, number], turn = ((q - p + Math.PI * 3) % (Math.PI * 2)) - Math.PI, r = Math.hypot(a[0] - o[0], a[1] - o[1]), steps = Math.max(1, Math.ceil(Math.abs(turn) * 10));
	return Array.from({ length: steps + 1 }, (_, i) => { const t = p + (turn * i) / steps; return [o[0] + r * Math.cos(t), o[1] + r * Math.sin(t), a[2]]; });
};
