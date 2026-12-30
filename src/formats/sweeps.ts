// Solids made by carrying an outline from place to place.
import { creased } from './creases.ts';
import type { Solid } from './csg.ts';
import { along, cross, dot, frame, type V3 } from './curves.ts';
import { fillLoops } from './delaunay.ts';
import type { Grown } from './faces.ts';

/** @internal */
export type Way = (p: V3) => V3;
/** @internal Six times how much is in it. */
export const volume = ({ points, tris }: Solid): number => { let sum = 0; for (let i = 0; i < tris.length; i += 3) { const o = points[0] as V3, [a, b, c] = [0, 1, 2].map((k) => along(points[tris[i + k]!] as V3, o, -1)) as [V3, V3, V3]; sum += dot(a, cross(b, c)); } return sum; };
/** @internal Seen from outside, triangles turn left. */
export const outward = (s: Solid): Solid => { if (volume(s) < 0) s.tris.reverse(); return s; };
const area = (l: readonly V3[]): number => l.reduce((sum, a, i) => { const b = l[(i + 1) % l.length]!; return sum + a[0] * b[1] - b[0] * a[1]; }, 0);
/** @internal Fills flat loops, given in space. */
export const fill = (loops: readonly (readonly V3[])[], to: Solid): void => {
	const from = to.points.length, [outer] = loops;
	if (!outer || outer.length < 3) return;
	const n = outer.reduce<V3>((sum, p, i) => along(sum, cross(along(p, outer[0]!, -1), along(outer[(i + 1) % outer.length]!, outer[0]!, -1)), 1), [0, 0, 0]);
	to.points.push(...loops.flat());
	if (loops.length === 1 && outer.length === 3) return void to.tris.push(from, from + 1, from + 2);
	const f = frame(outer[0]!, n);
	let at = 0;
	for (const i of fillLoops(loops.flat().map((p) => { const d = along(p, f.o, -1); return [dot(d, f.x), dot(d, f.y)]; }), loops.map((l) => l.map(() => at++)))) to.tris.push(from + i);
};
/** @internal Outlines carried from place to place, with walls between and an end at each side. */
export const sweep = (outlines: V3[][][], ways: readonly Way[], round = false): Solid => {
	const out: Solid = { points: [], tris: [] };
	for (const loops of outlines) {
		const good = loops.filter((l) => l.length > 2).map((l, i) => (area(l) > 0 === !i ? l : [...l].reverse()));
		for (const l of good) {
			const from = out.points.length, n = l.length;
			for (const way of ways) out.points.push(...l.map(way));
			for (let k = 0; k < ways.length - (round ? 0 : 1); k++) for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = from + k * n, b = from + ((k + 1) % ways.length) * n; out.tris.push(a + i, a + j, b + j, a + i, b + j, b + i); }
		}
		if (!round && good.length) {
			const cap: Solid = { points: [], tris: [] };
			fill(good, cap);
			for (const [end, way] of [ways[0]!, ways.at(-1)!].entries()) { const from = out.points.length; out.points.push(...cap.points.map((p) => way(p as V3))); out.tris.push(...(end ? cap.tris : [...cap.tris].reverse()).map((i) => from + i)); }
		}
	}
	return outward(out);
};
/** @internal Solids as one mesh, round where faces nearly go on straight; none if nothing is left of them. */
export const shade = (solids: readonly Solid[]): Grown[] => {
	const points: number[] = [], corners: number[] = [], ids = new Map<string, number>(), to: Grown = { positions: [], normals: [], indices: [] };
	const once = (key: string, count: number, add: () => void): number => { let i = ids.get(key); if (i === undefined) ids.set(key, (i = count)), add(); return i; };
	for (const s of solids) {
		const own = s.points.map((p) => once(p.map((x) => Math.fround(x)).join(), points.length / 3, () => points.push(...p)));
		for (let i = 0; i < s.tris.length; i += 3) { const [a, b, c] = [own[s.tris[i]!]!, own[s.tris[i + 1]!]!, own[s.tris[i + 2]!]!]; if (a !== b && b !== c && c !== a) corners.push(a, b, c); }
	}
	const { data } = creased(points, corners, new Array<number>(corners.length / 3).fill(3), 0.5);
	ids.clear();
	corners.forEach((p, c) => {
		const n = [0, 1, 2].map((k) => data[c * 3 + k]!), long = Math.hypot(...n) || 1;
		to.indices.push(once(`${p} ${n.map((x) => Math.round((x / long) * 1e4))}`, to.positions.length / 3, () => { to.positions.push(points[p * 3]!, points[p * 3 + 1]!, points[p * 3 + 2]!), to.normals.push(...n.map((x) => x / long)); }));
	});
	return corners.length ? [to] : [];
};
