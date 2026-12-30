// Rhino's solids and extrusions as triangles, for files saved without render meshes. Loaded on demand.
import type { Grown } from './faces.ts';
import { meshFace, plane, splineSurface, spun, surfaceOf, type Surface } from './brep.ts';
import { along, cross, curveOf, dot, ellipse, part, spline, strays, trace, unit, type Curve, type V3 } from './curves.ts';

/** @internal A thing in the file: the first part of its class's id, and where its data is. */
export interface Told { readonly kind: string; readonly at: number; readonly end: number }
/** @internal How to read the file, from where it is now. */
export interface Reading {
	readonly go: (to: number) => void;
	readonly u8: () => number;
	readonly i32: () => number;
	readonly doubles: (count: number) => number[];
	/** Where the data of the next part is; what comes after it is next then. */
	readonly chunk: () => { readonly at: number };
	/** The next object. */
	readonly object: () => Told | undefined;
}
/** The ends of a curve, and its sharp corners. */
const corners = (c: Curve): number[] => {
	const s = c.stops, h = (s.at(-1)! - s[0]!) * 1e-6, way = (a: number, b: number): V3 => unit(along(c.at(b), c.at(a), -1));
	return s.filter((t, i) => !i || i === s.length - 1 || dot(way(t - h, t), way(t, t + h)) < 0.999);
};
const v3 = (a: readonly number[], i = 0): V3 => [a[i]!, a[i + 1]!, a[i + 2]!];

/** @internal */
export function solidOf(told: Told, r: Reading): Grown | undefined {
	const { go, u8, i32, doubles, chunk, object } = r, to: Grown = { positions: [], normals: [], indices: [] };
	/** All that a list of things has: `read` may leave off anywhere, as the list says where it ends. */
	const ints = (): number[] => Array.from({ length: Math.max(0, i32()) }, i32);
	const curve = (t: Told | undefined): Curve | undefined => {
		if (!t) return undefined;
		go(t.at + 1);
		switch (t.kind) {
			case '4ed7d4db': { const p = doubles(8), a = v3(p), way = along(v3(p, 3), a, -1); return curveOf((x) => along(a, way, (x - p[6]!) / (p[7]! - p[6]!)), [p[6]!, p[7]!]); }
			case '4ed7d4e6': { const p = doubles(i32() * 3), at = doubles(i32()); return spline(at.flatMap((_, i) => [...v3(p, i * 3), 1]), 1, [at[0]!, ...at, at.at(-1)!]); }
			case 'cf33be2a': {
				const p = doubles(16), [radius] = doubles(1), [a, b, from, end] = (doubles(9), doubles(4)) as [number, number, number, number], c = part(ellipse({ o: v3(p), x: v3(p, 3), y: v3(p, 6), z: v3(p, 9) }, radius!), a, b), x = (t: number): number => a + ((t - from) / (end - from)) * (b - a);
				return curveOf((t) => c.at(x(t)), c.stops.map((s) => from + ((s - a) / (b - a)) * (end - from)));
			}
			case '4ed7d4dd': case '5eaf1119': {
				const size = i32(), weighed = i32(), order = i32(), count = i32();
				i32(), i32(), doubles(6);
				const knots = doubles(i32()), n = size + +!!weighed, own = doubles(i32() * n);
				return spline(Array.from({ length: count }, (_, i) => [...[0, 1, 2].map((k) => (k < size ? own[i * n + k]! : 0)), weighed ? own[i * n + size]! : 1]).flat(), order - 1, [knots[0]!, ...knots, knots.at(-1)!]);
			}
			case '4ed7d4e0': {
				const count = i32();
				i32(), i32(), doubles(6);
				const at = doubles(i32()), told2 = Array.from({ length: count }, object), parts = told2.map(curve);
				if (!count || parts.some((p) => !p)) return undefined;
				const from = parts.map((p) => p!.stops[0]!), long = parts.map((p, i) => p!.stops.at(-1)! - from[i]!), own = (i: number, x: number): number => at[i]! + ((x - from[i]!) / long[i]!) * (at[i + 1]! - at[i]!);
				return curveOf((t) => { let i = 0; while (i < count - 1 && t >= at[i + 1]!) i++; return parts[i]!.at(from[i]! + ((t - at[i]!) / (at[i + 1]! - at[i]!)) * long[i]!); }, parts.flatMap((p, i) => p!.stops.slice(i ? 1 : 0).map((s, k, all) => (k === all.length - 1 ? at[i + 1]! : own(i, s)))));
			}
			default: return undefined;
		}
	};
	const surface = (t: Told | undefined): (Surface & { readonly cuts?: readonly [number[], number[]] }) | undefined => {
		if (!t) return undefined;
		go(t.at);
		const own = u8(), version = own >> 4, minor = own & 15;
		switch (t.kind) {
			case '4ed7d4df': case 'dbc5a584': { const p = doubles(minor > 0 ? 24 : 20).slice(-24), e = p.slice(-4); return { ...plane({ o: v3(p), x: v3(p, 3), y: v3(p, 6), z: v3(p, 9) }), ends: [[e[0]!, e[1]!], [e[2]!, e[3]!]] }; }
			case '4ed7d4de': {
				const size = i32(), weighed = i32(), [du, dv, across, down] = [i32() - 1, i32() - 1, i32(), i32()] as const;
				i32(), i32(), doubles(6);
				const [ku, kv] = [doubles(i32()), doubles(i32())], n = size + +!!weighed, all = doubles(i32() * n), net: number[] = [];
				for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) { const o = (i * down + j) * n; net.push(...[0, 1, 2].map((k) => (k < size ? all[o + k]! : 0)), weighed ? all[o + size]! : 1); }
				return splineSurface(net, across, [du, dv], [[ku[0]!, ...ku, ku.at(-1)!], [kv[0]!, ...kv, kv.at(-1)!]]);
			}
			case 'a16220d3': {
				const axis = doubles(6), turn = doubles(2) as [number, number], o = v3(axis);
				if (version > 1) doubles(2);
				doubles(6);
				const swapped = i32(), c = u8() ? curve(object()) : undefined;
				if (!c) return undefined;
				const s = spun(c, { o, z: unit(along(v3(axis, 3), o, -1)) }, turn);
				return swapped ? surfaceOf((u, v) => s.at(v, u), [s.ends[1], s.ends[0]], [c.stops.length, 8]) : s;
			}
			case 'c4cd5359': {
				const o = v3(doubles(3));
				doubles(6);
				const [told1, told2] = [object(), object()], a = curve(told1), b = curve(told2);
				return a && b && { ...surfaceOf((u, v) => along(along(o, a.at(u), 1), b.at(v), 1), [[a.stops[0]!, a.stops.at(-1)!], [b.stops[0]!, b.stops.at(-1)!]], [a.stops.length, b.stops.length]), cuts: [corners(a), corners(b)] };
			}
			default: return undefined;
		}
	};
	const sizeOf = (points: readonly V3[]): number => Math.hypot(...[0, 1, 2].map((k) => points.reduce((hi, p) => Math.max(hi, p[k]!), -Infinity) - points.reduce((lo, p) => Math.min(lo, p[k]!), Infinity)));
	const ends = (c: Curve): V3[] => c.stops.map(c.at);

	if (told.kind === '36f53175') {
		// A flat outline, with holes, pulled along a line, its ends cut straight or at a slant.
		go(told.at);
		go(chunk().at + 4);
		const minor = i32(), profile = object(), p = doubles(6), reach = doubles(2), up = v3(doubles(3)), slants = [u8(), u8()], normals = [v3(doubles(3)), v3(doubles(3))];
		doubles(2), u8();
		const count = minor > 0 ? i32() : 1, caps = minor > 1 ? [u8(), u8()] : [1, 1];
		if (!profile) return undefined;
		let outlines: (Curve | undefined)[];
		if (count > 1) { go(profile.at + 1); const n = i32(); i32(), i32(), doubles(6), doubles(i32()); outlines = Array.from({ length: n }, object).map(curve); } else outlines = [curve(profile)];
		const from = v3(p), way = along(v3(p, 3), from, -1), z = unit(way), y = unit(up), x = unit(cross(y, z));
		const at = (end: 0 | 1) => ([a, b]: V3): V3 => { const n = normals[end]!; return along(along(along(along(from, way, reach[end]!), x, a), y, b), z, slants[end] && n[2] > 0 ? -(n[0] * a + n[1] * b) / n[2] : 0); }, [low, high] = [at(0), at(1)], loops: V3[][] = [], good = outlines.filter((c) => c !== undefined);
		const off = strays(sizeOf(good.flatMap((c) => ends(c)).flatMap((q) => [low(q), high(q)])));
		for (const c of good) {
			// Apart at its corners, so that they stay sharp.
			const cuts = corners(c), line: V3[] = [];
			for (let i = 1; i < cuts.length; i++) {
				const piece = part({ ...c, closed: false }, cuts[i - 1]!, cuts[i]!), points = trace(piece, off), wall = surfaceOf((u, v) => { const q = piece.at(u), a = low(q); return along(a, along(high(q), a, -1), v); }, [[piece.stops[0]!, piece.stops.at(-1)!], [0, 1]], [piece.stops.length, 1]);
				line.push(...points.slice(0, -1));
				meshFace({ surface: wall, loops: [[...points.map(low), ...points.map(high).reverse()]] }, to, off);
			}
			if (c.closed) loops.push(line);
		}
		if (loops.length) for (const end of [0, 1] as const) if (caps[end]) {
			const lift = at(end), o = lift([0, 0, 0]), a = along(lift([1, 0, 0]), o, -1), n = unit(cross(a, along(lift([0, 1, 0]), o, -1)));
			meshFace({ surface: plane({ o, x: unit(a), y: cross(n, unit(a)), z: n }), loops: loops.map((l) => (end ? l.map(lift) : l.map(lift).reverse())), flip: !end }, to, off);
		}
	} else if (told.kind !== '60b5dbc5') {
		// A surface by itself.
		const s = surface(told);
		if (!s) return undefined;
		const off = strays(sizeOf([0, 0.25, 0.5, 0.75, 1].flatMap((a) => [0, 0.5, 1].map((b) => s.at(s.ends[0][0] + (s.ends[0][1] - s.ends[0][0]) * a, s.ends[1][0] + (s.ends[1][1] - s.ends[1][0]) * b))))), [us, vs] = s.cuts ?? s.ends;
		if (us.length + vs.length < 5) meshFace({ surface: s, loops: [] }, to, off);
		else for (let i = 1; i < us.length; i++) for (let j = 1; j < vs.length; j++) meshFace({ surface: surfaceOf(s.at, [[us[i - 1]!, us[i]!], [vs[j - 1]!, vs[j]!]], s.pieces!), loops: [] }, to, off);
	} else {
		go(told.at);
		if (u8() >> 4 !== 3) return undefined;
		// Curves on the surfaces aren't needed: the edges are told in space too.
		const lists = Array.from({ length: 8 }, () => chunk().at) as [number, number, number, number, number, number, number, number], each = <T>(list: number, read: (i: number) => T): T[] => { go(lists[list]! + 1); return Array.from({ length: Math.max(0, i32()) }, (_, i) => read(i)); };
		const things = (list: number): (Told | undefined)[] => each(list, () => (i32() === 1 ? object() : undefined)), curves = things(1).map(curve), surfaces = things(2).map(surface), size = sizeOf(curves.flatMap((c) => (c ? ends(c) : []))), off = strays(size);
		const edges = each(4, () => {
			const c = (i32(), i32()), back = i32(), [from, end] = doubles(2) as [number, number];
			i32(), i32(), ints(), doubles(3);
			return { c, back, from, end };
		}).map(({ c, back, from, end }) => { const own = curves[c]; if (!own) return []; const points = trace(part({ ...own, closed: false }, from, end), off); return back ? points.reverse() : points; });
		const trims = each(5, () => { i32(), i32(), doubles(2); const edge = i32(); i32(), i32(); const back = i32(); i32(), i32(), i32(), doubles(4), doubles(4), doubles(2); return { edge, back }; }), loops = each(6, () => { i32(); const own = ints(); i32(), i32(); return own; }), faces = each(7, () => { i32(); const own = ints(), s = i32(), flip = !!i32(); i32(); return { own, s, flip }; });
		for (const { own, s, flip } of faces) {
			const surface2 = surfaces[s];
			if (!surface2) continue;
			const round = own.map((l) => { const points = (loops[l] ?? []).flatMap((t) => { const { edge, back } = trims[t]!, e = edges[edge] ?? []; return (back ? [...e].reverse() : e).slice(0, -1); }); return flip ? points.reverse() : points; });
			meshFace({ surface: surface2, loops: round.filter((l) => l.length > 1), flip }, to, off);
		}
	}
	return to.indices.length ? to : undefined;
}
