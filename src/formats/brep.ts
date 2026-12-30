// Solids as drawing programs keep them, by their exact faces: each a piece of a plane, a cylinder, a smooth surface…
// that its edges cut out. Here they become triangles, which meet at the edges.
import { fillLoops } from './delaunay.ts';
import type { Grown } from './faces.ts';
import { surfaceAt } from './nurbs.ts';

import { along, apart, BEND, cross, dot, mod, out, span, TAU, unit, type Curve, type Frame, type V3 } from './curves.ts';

type UV = [number, number];
/** @internal */
export interface Surface {
	readonly at: (u: number, v: number) => V3;
	/** Where it begins and ends each way (default: nowhere). */
	readonly ends: readonly [readonly [number, number], readonly [number, number]];
	/** Each way, whether it comes back to where it began. */
	readonly closed?: readonly [boolean, boolean];
	/** Where along V (or U) all of the other way is one point. */
	readonly poles?: readonly [readonly number[], readonly number[]];
	/** Which ways are arcs told by their angle; if not said, how it bends is looked for. */
	readonly arcs?: readonly [boolean, boolean];
	readonly find: (p: V3, near?: UV) => UV;
	/** How many pieces it has each way. */
	readonly pieces?: UV;
}
const ANYWHERE = [-Infinity, Infinity] as const, ROUND = [0, TAU] as const;
/** @internal */
export const plane = (f: Frame): Surface => ({ at: (u, v) => out(f, u, v, 0), ends: [ANYWHERE, ANYWHERE], arcs: [false, false], find: (p) => { const d = along(p, f.o, -1); return [dot(d, f.x), dot(d, f.y)]; } });
const turned = (f: Frame, r: (v: number) => number, h: (v: number) => number, find: (h: number, r: number) => number, rest: Omit<Surface, 'at' | 'find' | 'closed'> & { around?: boolean }): Surface => ({
	...rest, closed: [true, !!rest.around],
	at: (u, v) => out(f, r(v) * Math.cos(u), r(v) * Math.sin(u), h(v)),
	find: (p) => {
		const d = along(p, f.o, -1), x = dot(d, f.x), y = dot(d, f.y), v = find(dot(d, f.z), Math.hypot(x, y));
		return [mod(Math.atan2(y, x) + (r(v) < 0 ? Math.PI : 0), TAU), v];
	},
});
/** @internal A cylinder, or a cone if `slope` (how much wider it gets with height) isn't 0. */
export const cone = (f: Frame, r: number, slope = 0): Surface => turned(f, (v) => r + v * slope, (v) => v, (h) => h, { ends: [ROUND, ANYWHERE], arcs: [true, false], poles: [[], slope ? [-r / slope] : []] });
/** @internal */
export const sphere = (f: Frame, r: number): Surface => turned(f, (v) => r * Math.cos(v), (v) => r * Math.sin(v), Math.atan2, { ends: [ROUND, [-Math.PI / 2, Math.PI / 2]], arcs: [true, true], poles: [[], [-Math.PI / 2, Math.PI / 2]] });
/** @internal A tube wider than its ring passes through the middle: `poles` are where. */
export const torus = (f: Frame, r: number, tube: number): Surface => {
	const middle = Math.acos(Math.max(-1, -r / tube)), off = (h: number, far: number): number => Math.abs(Math.hypot(h, far - r) - tube);
	return turned(f, (v) => r + tube * Math.cos(v), (v) => tube * Math.sin(v), (h, far) => mod(Math.atan2(h, (off(h, -far) < off(h, far) * 0.99 ? -far : far) - r), TAU), { ends: [ROUND, ROUND], arcs: [true, true], around: true, poles: [[], tube > r ? [middle, TAU - middle] : []] });
};

/** @internal Any surface that is only known by its points, between `ends`. */
export function surfaceOf(raw: (u: number, v: number) => V3, ends: readonly [readonly [number, number], readonly [number, number]], pieces: UV): Surface {
	const [[u0, u1], [v0, v1]] = ends, wide = [u1 - u0, v1 - v0] as const, some = [0, 0.21, 0.5, 0.83, 1], pick = (axis: number, x: number, t: number): V3 => (axis ? raw(u0 + t * wide[0], x) : raw(x, v0 + t * wide[1]));
	const size = some.reduce((far, t) => Math.max(far, apart(raw(u0, v0), pick(0, u1, t)), apart(raw(u0, v0), pick(1, v1, t)), apart(raw(u0, v0), pick(0, (u0 + u1) / 2, t))), 0), near = size * 1e-5;
	const closed = ([0, 1] as const).map((k) => some.every((t) => apart(pick(k, ends[k][0], t), pick(k, ends[k][1], t)) < near)) as [boolean, boolean];
	const poles = ([0, 1] as const).map((k) => ends[k].filter((x) => some.every((t) => apart(pick(k, x, t), pick(k, x, 0.4)) < near))) as [number[], number[]];
	const hold = (x: number, k: 0 | 1): number => (closed[k] && (x < ends[k][0] || x > ends[k][1]) ? ends[k][0] + mod(x - ends[k][0], wide[k]) : Math.max(ends[k][0], Math.min(ends[k][1], x)));
	const at = (u: number, v: number): V3 => raw(hold(u, 0), hold(v, 1));
	const inside = (p: UV): UV => [closed[0] ? p[0] : hold(p[0], 0), closed[1] ? p[1] : hold(p[1], 1)];
	let seeds: { uv: UV; p: V3 }[] | undefined;
	/** Down to the nearest place, by how the surface leans. */
	const settle = (p: V3, uv: UV): { uv: UV; off: number } => {
		let q = at(...uv), off = apart(p, q);
		for (let i = 0; i < 20 && off > size * 1e-10; i++) {
			const h = [wide[0] * 1e-5, wide[1] * 1e-5] as const, lean = ([0, 1] as const).map((k) => {
				const s = !closed[k] && uv[k] + h[k] > ends[k][1] ? -h[k] : h[k], r = k ? at(uv[0], uv[1] + s) : at(uv[0] + s, uv[1]);
				return along([0, 0, 0], along(r, q, -1), 1 / s);
			}) as [V3, V3], d = along(p, q, -1), [a, b] = lean, aa = dot(a, a), ab = dot(a, b), bb = dot(b, b), da = dot(d, a), db = dot(d, b), det = aa * bb - ab * ab;
			let step: UV = det > aa * bb * 1e-9 ? [(da * bb - db * ab) / det, (db * aa - da * ab) / det] : aa > bb ? [da / aa, 0] : [0, bb ? db / bb : 0], better = false;
			// At an end, along it.
			for (const k of [0, 1] as const) if (!closed[k] && ((uv[k] <= ends[k][0] && step[k] < 0) || (uv[k] >= ends[k][1] && step[k] > 0))) step = k ? [aa ? da / aa : 0, 0] : [0, bb ? db / bb : 0];
			for (let k = 0; k < 8 && !better; k++, step = [step[0] / 2, step[1] / 2]) {
				const to = inside([uv[0] + step[0], uv[1] + step[1]]), then = at(...to), d2 = apart(p, then);
				if (d2 < off) (better = off - d2 > size * 1e-12), (uv = to), (q = then), (off = d2);
				else if (Math.abs(step[0]) < wide[0] * 1e-10 && Math.abs(step[1]) < wide[1] * 1e-10) break;
			}
			if (!better) break;
		}
		return { uv, off };
	};
	const find = (p: V3, last?: UV): UV => {
		let best = last && settle(p, last);
		if (best && best.off < size * 1e-6) return best.uv;
		if (!seeds) {
			seeds = [];
			const n = pieces.map((c) => Math.min(60, Math.max(8, c * 3))) as UV;
			for (let i = 0; i <= n[0]; i++) for (let j = 0; j <= n[1]; j++) { const uv: UV = [u0 + (wide[0] * i) / n[0], v0 + (wide[1] * j) / n[1]]; seeds.push({ uv, p: at(...uv) }); }
		}
		const close = seeds.map((s) => ({ s, d: apart(s.p, p) })).sort((a, b) => a.d - b.d);
		for (const { s } of close.slice(0, 4)) { const to = settle(p, s.uv); if (!best || to.off < best.off * 0.9) best = to; if (best.off < size * 1e-7) break; }
		return best!.uv;
	};
	return { at, ends, closed, poles, find, pieces };
}
/** @internal */
export const splineSurface = (points: ArrayLike<number>, across: number, degrees: readonly [number, number], knots: readonly [ArrayLike<number>, ArrayLike<number>]): Surface => {
	const u = span(knots[0], degrees[0], across), v = span(knots[1], degrees[1], points.length / 4 / across);
	return surfaceOf(surfaceAt(points, across, degrees, knots), [[u[0]!, u.at(-1)!], [v[0]!, v.at(-1)!]], [degrees[0] < 2 ? u.length - 1 : u.length, degrees[1] < 2 ? v.length - 1 : v.length]);
};
/** @internal A curve pulled along: U follows the curve. It reaches as far as `points` do. */
export const pulled = (c: Curve, way: V3, points: readonly V3[] = []): Surface => {
	const d = unit(way), from = dot(c.at(c.stops[0]!), d), far = points.length ? points.map((p) => dot(p, d) - from) : [0, Math.hypot(...way)], slack = c.stops.map((t) => dot(c.at(t), d) - from);
	const lo = Math.min(...far) - Math.max(0, ...slack), hi = Math.max(...far) - Math.min(0, ...slack);
	return surfaceOf((u, v) => along(c.at(u), d, v), [[c.stops[0]!, c.stops.at(-1)!], [lo, hi > lo ? hi : lo + 1]], [c.stops.length, 1]);
};
/** @internal A curve turned around an axis: U goes round (all the way unless told how far), V follows the curve. */
export const spun = (c: Curve, { o, z }: Pick<Frame, 'o' | 'z'>, [from, to]: readonly [number, number] = ROUND): Surface =>
	surfaceOf((u, v) => { const p = along(c.at(v), o, -1), up = dot(p, z), flat = along(p, z, -up); return along(along(along(o, z, up), flat, Math.cos(u)), cross(z, flat), Math.sin(u)); }, [[from, to], [c.stops[0]!, c.stops.at(-1)!]], [8, c.stops.length]);

/** @internal Each loop goes round what it keeps to its left, seen from the front; `flip`: that is the surface's back. */
export interface Face { readonly surface: Surface; readonly loops: readonly (readonly V3[])[]; readonly flip?: boolean }

/** A corner of an outline, on the surface. `gap`: the way here from the one before isn't an edge of the face. */
interface Stop { uv: UV; readonly p?: V3 | undefined; gap?: boolean }

/** @internal Adds a face's triangles, that stray no more than `off` from it; `false` if it has none. */
export function meshFace({ surface: s, loops, flip = false }: Face, to: Grown, off = Infinity): boolean {
	const { ends, closed = [false, false], poles = [[], []] } = s, turn: UV = [closed[0] ? ends[0][1] - ends[0][0] : 0, closed[1] ? ends[1][1] - ends[1][0] : 0], hand = flip ? -1 : 1;
	const size = loops.flat().reduce((far, p) => Math.max(far, apart(p, loops[0]![0]!)), 0), rounds: { stops: Stop[]; winds: UV }[] = [];
	for (const points of loops) {
		const loop = points.filter((p, i) => apart(p, points[(i + 1) % points.length]!) > size * 1e-9);
		if (loop.length < 2) continue;
		let hint: UV | undefined;
		const all = loop.map((p) => {
			for (const axis of [0, 1] as const) for (const x of poles[axis]) if (apart(p, axis ? s.at(ends[0][0], x) : s.at(x, ends[1][0])) < size * 1e-6) return { p, uv: hint ?? ([0, 0] as UV), axis, x };
			return { p, uv: (hint = s.find(p, hint)) };
		}), first = all.findIndex((q) => q.axis === undefined);
		if (first < 0) continue;
		const stops: Stop[] = [], begin = all[first]!.uv;
		let last = begin, pole: { axis: 0 | 1; x: number; p?: V3 } | undefined;
		for (let i = 0; i <= all.length; i++) {
			const q = all[(first + i) % all.length]!;
			if (q.axis !== undefined) { pole = { axis: q.axis, x: q.x!, p: q.p }; continue; }
			const uv = q.uv.map((x, k) => (turn[k] ? x + turn[k]! * Math.round((last[k]! - x) / turn[k]!) : x)) as UV;
			// So far round at once: it went over a pole, which isn't among its points.
			if (!pole && i) for (const k of [0, 1] as const) if (turn[k] && Math.abs(uv[k] - last[k]) > turn[k] * 0.4 && poles[1 - k]!.length) { const o = (1 - k) as 0 | 1; pole = { axis: o, x: [...poles[o]!].sort((a, b) => Math.abs(a - last[o]) - Math.abs(b - last[o]))[0]! }; }
			if (pole) {
				const { axis, x, p } = pole, round = (1 - axis) as 0 | 1, put = (r: number): UV => (axis ? [r, x] : [x, r]);
				if (turn[round]) {
					// Along the top, what is on the left is reached going back.
					const way = (x > last[axis] === !!axis ? -1 : 1) * hand, d = mod(way * (uv[round] - last[round]), turn[round]);
					uv[round] = last[round] + way * (d < turn[round] * 1e-4 ? turn[round] : d);
				}
				stops.push({ uv: put(last[round]), p }, { uv: put(uv[round]), p, gap: true });
				pole = undefined;
			}
			if (i < all.length) stops.push({ uv, p: q.p });
			last = uv;
		}
		rounds.push({ stops, winds: [0, 1].map((k) => (turn[k] ? Math.round((last[k]! - begin[k]!) / turn[k]!) : 0)) as UV });
	}
	const area = (l: readonly Stop[]): number => l.reduce((sum, { uv: a }, i) => { const b = l[(i + 1) % l.length]!.uv; return sum + a[0] * b[1] - b[0] * a[1]; }, 0) / 2, moved = (l: Stop[], k: 0 | 1, by: number): Stop[] => l.map((q) => ({ ...q, uv: k ? [q.uv[0], q.uv[1] + by] : [q.uv[0] + by, q.uv[1]] }));
	const plain = rounds.filter((r) => !r.winds[0] && !r.winds[1]).map((r) => r.stops), outlines: Stop[][] = [];
	for (const k of [0, 1] as const) {
		// Those that go all the way round: two and two, with a cut from one to the other, or up to a pole.
		const o = (1 - k) as 0 | 1, rings = rounds.filter((r) => r.winds[k]).map(({ stops, winds }) => ({ stops, way: Math.sign(winds[k]) })).sort((a, b) => a.stops[0]!.uv[o] - b.stops[0]!.uv[o]);
		if (k && outlines.length) break;
		// Round and round, what lies between them may go on past where V begins again.
		if (turn[o] && rings.length === 2 && rings[0]!.way * hand * (k ? -1 : 1) < 0) { const low = rings.shift()!; rings.push({ ...low, stops: moved(low.stops, o, turn[o]) }); }
		for (let i = 0; i < rings.length; i += 2) {
			const { stops: a, way } = rings[i]!, end: Stop = { ...moved([a[0]!], k, way * turn[k])[0]!, gap: false };
			let b: Stop[];
			if (rings[i + 1]) {
				b = rings[i + 1]!.way === way ? rings[i + 1]!.stops.map((_, j, l) => ({ ...l[l.length - 1 - j]!, gap: !!l[l.length - j]?.gap })) : rings[i + 1]!.stops;
				// From where it is nearest.
				const near = b.map(({ uv }) => { const d = (end.uv[k] - uv[k]) / turn[k]; return Math.abs(d - Math.round(d)); }), j = near.indexOf(Math.min(...near)), by = turn[k] * Math.round((end.uv[k] - b[j]!.uv[k]) / turn[k]);
				b = moved([...b.slice(j), ...moved(b.slice(0, j), k, -way * turn[k])], k, by);
				b.push({ ...moved([b[0]!], k, -way * turn[k])[0]!, gap: false });
			} else {
				const up = way * hand * (k ? -1 : 1) > 0, all = [...poles[o], ...ends[o].filter(isFinite)].sort((x, y) => x - y), x = (up ? all.find((y) => y > a[0]!.uv[o]) : all.reverse().find((y) => y < a[0]!.uv[o])) ?? all[0];
				if (x === undefined) continue;
				b = [end, a[0]!].map(({ uv }) => ({ uv: k ? [x, uv[1]] : [uv[0], x], gap: true }));
			}
			outlines.push([{ ...a[0]!, gap: true }, ...a.slice(1), end, { ...b[0]!, gap: true }, ...b.slice(1)]);
		}
	}
	if (!outlines.length) {
		plain.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
		const whole = isFinite(ends[0][0]) && isFinite(ends[1][0]);
		// All of it, but for the holes.
		if (whole && (!plain.length || (area(plain[0]!) * hand < 0 && closed.some((c, k) => c && (closed[1 - k] || poles[1 - k]!.length > 1))))) outlines.push(([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([i, j]) => ({ uv: [ends[0][i], ends[1][j]], gap: true })));
		else if (plain.length) outlines.push(plain.shift()!);
		else return false;
	}
	const has = (l: readonly Stop[], [x, y]: UV): boolean => l.reduce((odd, { uv: a }, i) => { const b = l[(i + 1) % l.length]!.uv; return a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !odd : odd; }, false);
	for (const hole of plain) {
		let at = hole;
		for (const [i, j] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) if ((!i || turn[0]) && (!j || turn[1])) { const by = moved(moved(hole, 0, i * turn[0]), 1, j * turn[1]); if (outlines.some((o) => has(o, by[0]!.uv))) { at = by; break; } }
		outlines.push(at);
	}

	// How the surface bends each way says how far apart points may be, and what counts as near.
	const box = ([0, 1] as const).map((k) => outlines.flat().reduce(([lo, hi], { uv }) => [Math.min(lo, uv[k]), Math.max(hi, uv[k])] as UV, [Infinity, -Infinity] as UV)) as [UV, UV], long = box.map(([lo, hi]) => hi - lo || 1e-9) as UV;
	const normal = (u: number, v: number, tries = 3): V3 => {
		const h = [long[0] * 1e-4, long[1] * 1e-4] as const, [a, b] = ([0, 1] as const).map((k) => {
			const x = k ? v : u, stop = closed[k] ? ANYWHERE : ends[k], lo = Math.max(stop[0], x - h[k]), hi = Math.min(stop[1], x + h[k]);
			return along(k ? s.at(u, hi) : s.at(hi, v), k ? s.at(u, lo) : s.at(lo, v), -1);
		}) as [V3, V3], n = cross(a, b), l = Math.hypot(...n);
		// At a pole there is no way round: from a little inside.
		return tries && l <= Math.max(dot(a, a), dot(b, b)) * 1e-4 ? normal(u + (box[0][0] + long[0] / 2 - u) * 0.003 * (4 - tries), v + (box[1][0] + long[1] / 2 - v) * 0.003 * (4 - tries), tries - 1) : [n[0] / (l || 1), n[1] / (l || 1), n[2] / (l || 1)];
	};
	const flat = s.arcs && !s.arcs[0] && !s.arcs[1], scale = ([0, 1] as const).map((k): { to: (x: number) => number; stops: number[]; bends: number; far: number } => {
		if (flat) return { to: (x) => x, stops: [], bends: 0, far: 1 };
		const [lo] = box[k], n = s.arcs ? 1 : Math.min(400, Math.max(12, Math.ceil((s.pieces?.[k] ?? 4) * 4))), sums = [0];
		let far = 0;
		/** So many pieces for a bend of so much along so far. */
		const cuts = (bend: number, way: number): number => (bend > 1e-6 ? bend / Math.min(BEND, Math.sqrt((8 * off * bend) / way)) : 0);
		if (s.arcs) sums.push(s.arcs[k] ? cuts(long[k], long[k] * Math.max(...[0, 0.5, 1].map((t) => { const y = box[1 - k]![0] + long[1 - k]! * t; return k ? apart(s.at(y, lo), s.at(y, lo + 1e-3)) * 1e3 : apart(s.at(lo, y), s.at(lo + 1e-3, y)) * 1e3; }))) : 0);
		else {
			const rows = [0.13, 0.5, 0.87].map((t) => Array.from({ length: n + 1 }, (_, i) => { const x = lo + (long[k] * (i + (i ? (i < n ? 0 : -0.01) : 0.01))) / n, y = box[1 - k]![0] + long[1 - k]! * t, uv = (k ? [y, x] : [x, y]) as UV; return { n: normal(...uv), p: s.at(...uv) }; }));
			for (let i = 1; i <= n; i++) sums.push(sums[i - 1]! + Math.max(...rows.map((r) => cuts(Math.acos(Math.max(-1, Math.min(1, dot(r[i - 1]!.n, r[i]!.n)))), apart(r[i - 1]!.p, r[i]!.p)))));
			for (let i = 1; i <= n; i++) far += apart(rows[1]![i - 1]!.p, rows[1]![i]!.p);
		}
		const bends = sums.at(-1)!, count = Math.min(300, Math.ceil(bends - 0.05)), stops: number[] = [];
		for (let i = 1, j = 0; i < count; i++) { const want = (bends * i) / count; while (sums[j + 1]! < want) j++; stops.push(lo + (long[k] * (j + (want - sums[j]!) / (sums[j + 1]! - sums[j]!))) / n); }
		return { to: (x) => { const t = ((x - lo) / long[k]) * n, i = Math.max(0, Math.min(n - 1, Math.floor(t))); return sums[i]! + (sums[i + 1]! - sums[i]!) * (t - i); }, stops, bends, far };
	}) as [{ to: (x: number) => number; stops: number[]; bends: number; far: number }, { to: (x: number) => number; stops: number[]; bends: number; far: number }];
	const least = Math.min(scale[0].far, scale[1].far) || 1, even = !s.arcs && scale[0].bends < 1 && scale[1].bends < 1, near = ([u, v]: UV): UV => (flat ? [u, v] : ([0, 1] as const).map((k) => scale[k].to(k ? v : u) + (((k ? v : u) - box[k][0]) / long[k]) * (even ? scale[k].far / least : 1)) as UV);
	const all: Stop[] = [], places: UV[] = [], rings = outlines.map((outline) => outline.flatMap((q, i) => {
		const before = outline[(i || outline.length) - 1]!, ids: number[] = [], put = (stop: Stop): void => void (ids.push(all.length), all.push(stop), places.push(near(stop.uv)));
		if (q.gap) for (let a = near(before.uv), b = near(q.uv), n = Math.min(300, Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) - 0.1)), j = 1; j < n; j++) put({ uv: [before.uv[0] + ((q.uv[0] - before.uv[0]) * j) / n, before.uv[1] + ((q.uv[1] - before.uv[1]) * j) / n] });
		put(q);
		return ids;
	}));
	const placed = all.map(({ uv, p }) => p ?? s.at(...uv)), sides = rings.flatMap((r) => r.map((i, k) => {
		// How far each straight piece strays from the surface: points nearer to it than that would fold the triangles over.
		const j = r[(k + 1) % r.length]!, [p, q] = [placed[i]!, placed[j]!], [m, n] = [all[i]!.uv, all[j]!.uv], way = along(q, p, -1);
		return { a: places[i]!, b: places[j]!, p, way, long: dot(way, way), near: flat ? 0 : (apart(s.at((m[0] + n[0]) / 2, (m[1] + n[1]) / 2), along(p, way, 0.5)) * 1.7) ** 2 };
	}));
	for (const v of scale[1].stops) for (const u of scale[0].stops) {
		const [x, y] = near([u, v]), at = s.at(u, v);
		let odd = false, close = false;
		for (const { a, b, p, way, long: far, near: least } of sides) {
			const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))), to = along(at, p, -1), d = along(to, way, -Math.max(0, Math.min(1, dot(to, way) / (far || 1))));
			if ((x - a[0] - t * dx) ** 2 + (y - a[1] - t * dy) ** 2 < 0.2 || dot(d, d) < least) { close = true; break; }
			if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / dy) * dx) odd = !odd;
		}
		if (odd && !close) all.push({ uv: [u, v] }), places.push([x, y]), placed.push(at);
	}
	const cut = fillLoops(places, rings), base = to.positions.length / 3;
	all.forEach(({ uv }, i) => { to.positions.push(...placed[i]!); to.normals.push(...normal(...uv).map((c) => c * hand)); });
	for (let i = 0; i < cut.length; i += 3) to.indices.push(base + cut[i]!, base + cut[i + (flip ? 2 : 1)]!, base + cut[i + (flip ? 1 : 2)]!);
	return cut.length > 0;
}
