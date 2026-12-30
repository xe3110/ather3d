// IGES files (.igs, .iges): solids, trimmed surfaces and curves, in the form drawing programs exchanged them in before STEP.
import { SceneNode } from '../core/index.ts';
import { createMat4, type Mat4 } from '../math/index.ts';
import { cone, meshFace, plane, pulled, sphere, splineSurface, spun, surfaceOf, torus, type Surface } from './brep.ts';
import { along, curveOf, dot, edgeOf, ellipse, frame, part, polyline, spline, strays, trace, unit, type Curve, type Frame, type V3 } from './curves.ts';
import { grown, linear, looseGeometry, type Grown } from './faces.ts';
import type { ModelMaterial, ModelMesh, ModelReader } from './load.ts';
import { place } from './pose.ts';

/** A thing in the file: `is` its type, `v` its values from the first after that. */
interface Entry { readonly is: number; readonly form: number; readonly v: readonly (number | string)[]; readonly move: number; readonly view: number; readonly color: number; readonly shown: boolean; readonly flat: boolean; readonly name: string }
const UNITS: Readonly<Record<number, number>> = { 1: 0.0254, 2: 1e-3, 4: 0.3048, 5: 1609.344, 6: 1, 7: 1000, 8: 2.54e-5, 9: 1e-6, 10: 0.01, 11: 2.54e-8 };
const COLORS = [[0.6, 0.6, 0.6], [0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1], [1, 1, 1]] as const;

/** IGES models (`.igs`, `.iges`), for `loadModel()`: solids, trimmed and whole surfaces, curves and subfigures, with their colors. */
export const iges: ModelReader = async (file, { warn, font }) => {
	const lines = new TextDecoder('latin1').decode(file).split(/\r?\n/), section = (c: string): string[] => lines.filter((l) => l[72] === c), root = new SceneNode();
	let meshes: ModelMesh[] = [];
	const global = section('G').map((l) => l.slice(0, 72)).join('');
	if (!global) throw new Error('ather3d: not an IGES file');
	// Which signs part values and end them comes first, each as `1H` and the sign.
	const comma = /^\s*1H(.)/.exec(global)?.[1] ?? ',', stop = new RegExp(`^\\s*(?:1H.)?\\${comma}\\s*1H(.)`).exec(global)?.[1] ?? ';';
	const read = (s: string): (number | string)[] => {
		const out: (number | string)[] = [];
		for (let i = 0; i < s.length; ) {
			while (s[i] === ' ') i++;
			const h = /^(\d+)H/.exec(s.slice(i, i + 12));
			if (h) { const from = i + h[0].length; out.push(s.slice(from, (i = from + +h[1]!))); }
			else { let to = i; while (to < s.length && s[to] !== comma && s[to] !== stop) to++; const t = s.slice(i, to).trim(); out.push(t ? +t.replace(/d/i, 'e') : 0); i = to; }
			while (s[i] === ' ') i++;
			if (s[i] === stop) break;
			i++;
		}
		return out;
	};
	const told = read(global), meters = UNITS[+told[13]!] ?? 1e-3, D = section('D'), P = section('P').map((l) => l.slice(0, 64)), made = new Map<number, Entry | undefined>();
	const get = (id: number): Entry | undefined => {
		if (made.has(id)) return made.get(id);
		const a = D[id - 1], b = D[id];
		let e: Entry | undefined;
		if (id & 1 && a && b) {
			const at = (l: string, k: number): number => +l.slice(k * 8, k * 8 + 8) || 0, status = a.slice(64, 72).padStart(8).replace(/ /g, '0');
			e = { is: at(a, 0), flat: status.slice(4, 6) === '05', form: at(b, 4), move: at(a, 6), view: Math.abs(at(a, 5)), color: at(b, 2), shown: status.slice(0, 2) === '00' && status[3] !== '1' && status[3] !== '3' && /0[016]/.test(status.slice(4, 6)), name: b.slice(56, 64).trim(), v: read(P.slice(at(a, 1) - 1, at(a, 1) - 1 + Math.max(1, at(b, 3))).join('')).slice(1) };
		}
		made.set(id, e);
		return e;
	};
	const n = (e: Entry, i: number): number => +(e.v[i] ?? 0) || 0, three = (e: Entry, i: number): V3 => [n(e, i), n(e, i + 1), n(e, i + 2)], many = (e: Entry, from: number, count: number): number[] => Array.from({ length: Math.max(0, count) }, (_, i) => n(e, from + i));
	/** Where a thing is put: its rows of a turn and a move. */
	const moveOf = (id: number): { to: (p: V3) => V3; back: (p: V3) => V3; matrix: Mat4 } | undefined => {
		const e = id ? get(id) : undefined;
		if (e?.is !== 124) return undefined;
		const r = [0, 4, 8].map((k) => three(e, k)) as [V3, V3, V3], t: V3 = [n(e, 3), n(e, 7), n(e, 11)], on = moveOf(e.move), to = (p: V3): V3 => [dot(r[0], p) + t[0], dot(r[1], p) + t[1], dot(r[2], p) + t[2]], back = (p: V3): V3 => { const d = along(p, t, -1); return along(along(along([0, 0, 0], r[0], d[0]), r[1], d[1]), r[2], d[2]); };
		return { to: on ? (p) => on.to(to(p)) : to, back: on ? (p) => back(on.back(p)) : back, matrix: new Float32Array([r[0][0], r[1][0], r[2][0], 0, r[0][1], r[1][1], r[2][1], 0, r[0][2], r[1][2], r[2][2], 0, ...t, 1]) as Mat4 };
	};
	const curves = new Map<number, Curve | undefined>(), curve = (id: number): Curve | undefined => {
		if (curves.has(id)) return curves.get(id);
		const e = get(id), move = e && moveOf(e.move);
		let c = e && plainCurve(e);
		if (c && move) { const own = c; c = { ...own, at: (t) => move.to(own.at(t)), find: (p) => own.find(move.back(p)) }; }
		curves.set(id, c);
		return c;
	};
	const plainCurve = (e: Entry): Curve | undefined => {
		switch (e.is) {
			case 100: {
				const [z, x, y, ax, ay, bx, by] = many(e, 0, 7) as [number, number, number, number, number, number, number], c = ellipse(frame([x, y, z], [0, 0, 1], [1, 0, 0]), Math.hypot(ax - x, ay - y));
				return part(c, c.find([ax, ay, z]), c.find([bx, by, z]));
			}
			case 102: { const all = many(e, 1, n(e, 0)).flatMap((id) => { const c = curve(id); return c ? [trace(c, off())] : []; }); return all.length ? polyline(joined(all)) : undefined; }
			case 104: {
				const [a, b, c, d, g, f, z] = many(e, 0, 7) as [number, number, number, number, number, number, number], from: V3 = [n(e, 7), n(e, 8), z], to: V3 = [n(e, 9), n(e, 10), z];
				const round = 4 * a * c - b * b, k = 1e-12 * Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) ** 2;
				if (round > k) {
					// An ellipse, however it leans: a circle that is stretched and skewed, gone round to the left.
					const x = (b * g - 2 * c * d) / round, y = (b * d - 2 * a * g) / round, by = -(f + (d * x + g * y) / 2), p = Math.sqrt(a / by), q = b / (2 * by * p), r = Math.sqrt(c / by - q * q), turn = ([u, v]: V3): number => Math.atan2(r * (v - y), p * (u - x) + q * (v - y)), t0 = turn(from);
					let t1 = turn(to);
					if (t1 < t0 + 1e-9) t1 += 2 * Math.PI;
					if (r > 0) return curveOf((t) => { const v = Math.sin(t) / r; return [x + (Math.cos(t) - q * v) / p, y + v, z]; }, [0, 1, 2, 3, 4].map((i) => t0 + ((t1 - t0) * i) / 4));
				}
				// A bow between its ends: its tangents there meet at a corner, and how close it gets to that is its weight.
				const slope = ([x, y]: V3): V3 => { const [u, v] = [2 * a * x + b * y + d, b * x + 2 * c * y + g]; return [u, v, u * x + v * y]; }, [p, q] = [slope(from), slope(to)], turn = p[0] * q[1] - p[1] * q[0], x = (p[2] * q[1] - p[1] * q[2]) / turn, y = (p[0] * q[2] - p[2] * q[0]) / turn;
				const [mx, my] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], [u, v] = [x - mx, y - my], k2 = a * u * u + b * u * v + c * v * v, k1 = 2 * a * mx * u + b * (mx * v + my * u) + 2 * c * my * v + d * u + g * v, k0 = a * mx * mx + b * mx * my + c * my * my + d * mx + g * my + f;
				const root = Math.sqrt(k1 * k1 - 4 * k2 * k0), t = (Math.abs(k2) > 1e-12 * Math.abs(k1) ? [(-k1 + root) / (2 * k2), (-k1 - root) / (2 * k2)] : [-k0 / k1]).find((t) => t > 0 && t < 1), w = t ? t / (1 - t) : 0;
				return w ? spline([...from, 1, x * w, y * w, z * w, w, ...to, 1], 2, [0, 0, 0, 1, 1, 1]) : void warn('a conic curve of the IGES file has ends that do not fit it, and is left out');
			}
			case 106: {
				const kind = n(e, 0), count = n(e, 1), size = kind === 1 ? 2 : kind * 3 - 3, from = kind === 1 ? 3 : 2, points = Array.from({ length: count }, (_, i) => [n(e, from + i * size), n(e, from + i * size + 1), kind === 1 ? n(e, 2) : n(e, from + i * size + 2)] as V3);
				if (e.form === 63) points.push(points[0]!);
				return (e.form > 10 && e.form < 14) || e.form === 63 ? polyline(points) : undefined;
			}
			case 110: return polyline([three(e, 0), three(e, 3)]);
			case 112: {
				const count = n(e, 3), stops = many(e, 4, count + 1);
				return curveOf((t) => { let i = 0; while (i < count - 1 && t >= stops[i + 1]!) i++; const s = t - stops[i]!, o = 5 + count + i * 12; return [0, 1, 2].map((k) => { const [a, b, c, d] = many(e, o + k * 4, 4) as [number, number, number, number]; return a + s * (b + s * (c + s * d)); }) as V3; }, stops);
			}
			case 126: {
				const last = n(e, 0), degree = n(e, 1), knots = many(e, 6, last + degree + 2), w = 6 + knots.length, p = w + last + 1, c = spline(Array.from({ length: last + 1 }, (_, i) => { const by = n(e, w + i) || 1; return [...three(e, p + i * 3).map((x) => x * by), by]; }).flat(), degree, knots), end = p + (last + 1) * 3, [from, to] = [n(e, end), n(e, end + 1)], lo = c.stops[0]!, hi = c.stops.at(-1)!;
				return to > from && (from > lo + (hi - lo) * 1e-6 || to < hi - (hi - lo) * 1e-6) ? part({ ...c, closed: false }, Math.max(lo, from), Math.min(hi, to)) : c;
			}
			default: return undefined;
		}
	};
	let far = 0;
	/** How far a straight piece may stray: by the size of all there is. */
	const off = (): number => {
		if (!far) {
			const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], see = (p: V3): void => p.forEach((x, k) => { (lo[k] = Math.min(lo[k]!, x)), (hi[k] = Math.max(hi[k]!, x)); });
			far = 1;
			for (let id = 1; id < D.length; id += 2) { const e = get(id), c = e && !e.flat && [100, 110, 126].includes(e.is) ? curve(id) : undefined; if (c) see(c.at(c.stops[0]!)), see(c.at(c.stops.at(-1)!)); }
			far = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);
			// Without any, by its surfaces.
			if (!isFinite(far)) {
				for (let id = 1; id < D.length; id += 2) { const s = [114, 118, 120, 122, 128].includes(get(id)!.is) ? surface(id) : undefined; if (s) for (const u of s.ends[0]) for (const v of s.ends[1]) see(s.at(u, v)); }
				far = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);
			}
			if (!isFinite(far)) far = -1;
		}
		return strays(Math.max(0, far));
	};
	const point = (id: number): V3 => { const e = get(id); return e ? three(e, 0) : [0, 0, 0]; }, axes = (o: number, z: number, x: number): Frame => frame(point(o), z ? point(z) : undefined, x ? point(x) : undefined);
	const surfaces = new Map<number, Surface | undefined>(), surface = (id: number, points: readonly V3[] = []): Surface | undefined => {
		if (surfaces.has(id)) return surfaces.get(id);
		const e = get(id), move = e && moveOf(e.move);
		let s = e && plainSurface(e, points);
		if (s && move) { const own = s; s = { ...own, at: (u, v) => move.to(own.at(u, v)), find: (p, near) => own.find(move.back(p), near) }; }
		surfaces.set(id, s);
		return s;
	};
	const plainSurface = (e: Entry, points: readonly V3[]): Surface | undefined => {
		const [a, b, c, d, f] = many(e, 0, 5) as [number, number, number, number, number];
		switch (e.is) {
			case 108: { const z: V3 = [a, b, c]; return plane(frame(along([0, 0, 0], z, d / (dot(z, z) || 1)), z)); }
			case 114: {
				const across = c, down = d, us = many(e, 4, across + 1), vs = many(e, 5 + across, down + 1), first = 6 + across + down, find = (t: number, stops: number[]): number => { let i = 0; while (i < stops.length - 2 && t >= stops[i + 1]!) i++; return i; };
				return surfaceOf((u, v) => {
					const i = find(u, us), j = find(v, vs), s = u - us[i]!, t = v - vs[j]!, o = first + (i * (down + 1) + j) * 48;
					return [0, 1, 2].map((k) => { let sum = 0; for (let q = 3; q >= 0; q--) { const m = o + k * 16 + q * 4; sum = sum * t + n(e, m) + s * (n(e, m + 1) + s * (n(e, m + 2) + s * n(e, m + 3))); } return sum; }) as V3;
				}, [[us[0]!, us.at(-1)!], [vs[0]!, vs.at(-1)!]], [across, down]);
			}
			case 118: {
				const [p, q] = [curve(a), curve(b)];
				if (!p || !q) return undefined;
				const at = (x: Curve, t: number): V3 => x.at(x.stops[0]! + (x.stops.at(-1)! - x.stops[0]!) * t);
				return surfaceOf((u, v) => { const from = at(p, u), to = at(q, c === 1 ? 1 - u : u); return along(from, along(to, from, -1), v); }, [[0, 1], [0, 1]], [Math.max(p.stops.length, q.stops.length), 1]);
			}
			case 120: {
				const axis = curve(a), of = curve(b);
				if (!axis || !of) return undefined;
				const o = axis.at(axis.stops[0]!);
				// Here V goes round, and U along the curve.
				const s = spun(of, { o, z: unit(along(axis.at(axis.stops.at(-1)!), o, -1)) }, [c, d]);
				return surfaceOf((u, v) => s.at(v, u), [s.ends[1], s.ends[0]], [of.stops.length, 8]);
			}
			case 122: { const of = curve(a); return of && pulled(of, along([b, c, d], of.at(of.stops[0]!), -1)); }
			case 128: {
				const across = a + 1, down = b + 1, us = many(e, 9, across + c + 1), vs = many(e, 9 + us.length, down + d + 1), w = 9 + us.length + vs.length, p = w + across * down;
				return splineSurface(Array.from({ length: across * down }, (_, i) => { const by = n(e, w + i) || 1; return [...three(e, p + i * 3).map((x) => x * by), by]; }).flat(), across, [c, d], [us, vs]);
			}
			case 190: return plane(axes(a, b, c));
			case 192: return cone(axes(a, b, d), c);
			case 194: return cone(axes(a, b, f), c, Math.tan((d * Math.PI) / 180));
			case 196: return sphere(axes(a, c, d), b);
			case 198: return torus(axes(a, b, f), c, d);
			default: return void (points.length, warn(`surfaces of the IGES type ${e.is} are left out`));
		}
	};
	const area = (l: readonly V3[]): number => l.reduce((sum, a, i) => { const b = l[(i + 1) % l.length]!; return sum + a[0] * b[1] - b[0] * a[1]; }, 0);
	/** A loop on a surface, which goes round to the left (`outer`) or right: told in space, or on the surface, or both. */
	const loopOf = (id: number, s: Surface, outer: boolean): V3[] => {
		const e = get(id);
		if (e?.is !== 142 && e?.is !== 141) return [];
		let points: V3[], flat: V3[] | undefined;
		if (e.is === 142) {
			const [on, space] = [curve(n(e, 2)), curve(n(e, 3))];
			flat = on && trace(on);
			points = space ? trace(space, off()) : flat ? trace(curveOf((t) => { const [u, v] = on!.at(t); return s.at(u, v); }, on!.stops), off()) : [];
		} else {
			const parts: V3[][] = [];
			for (let i = 0, at = 4; i < n(e, 3); i++) { const c = curve(n(e, at)), line = c ? trace(c, off()) : [], count = n(e, at + 2); parts.push(n(e, at + 1) === 2 ? line.reverse() : line); at += 3 + count; }
			points = joined(parts);
		}
		if (flat && area(flat) > 0 !== outer) points.reverse();
		return points.length > 1 ? points.slice(0, -1) : [];
	};

	const edges = new Map<string, V3[]>(), corner = (list: number, i: number): V3 => three(get(list)!, 1 + (i - 1) * 3), edge = (list: number, i: number): V3[] => {
		const key = `${list} ${i}`, e = get(list)!, o = 1 + (i - 1) * 5;
		let points = edges.get(key);
		if (!points) { const from = corner(n(e, o + 1), n(e, o + 2)), to = corner(n(e, o + 3), n(e, o + 4)), is = get(n(e, o))?.is; edges.set(key, (points = edgeOf(is === 110 ? undefined : curve(n(e, o)), from, to, true, far || (off(), far)))); }
		return points;
	};
	const looks = new Map<number, ModelMaterial>(), lookOf = (color: number): ModelMaterial => {
		let look = looks.get(color);
		if (!look) {
			const e = color < 0 ? get(-color) : undefined, [r, g, b] = e ? (three(e, 0).map((x) => linear(Math.max(0, Math.min(1, x / 100)))) as V3) : COLORS[color] ?? COLORS[0]!;
			looks.set(color, (look = { name: (e && typeof e.v[3] === 'string' && e.v[3]) || `color ${color}`, data: { baseColor: [r, g, b, 1], roughness: 0.5, doubleSided: true } }));
		}
		return look;
	};
	const under = (parent: SceneNode, name: string): SceneNode => { const node = new SceneNode({ name }); parent.add(node); return node; };
	/** Whether it is a solid made of ready ones. */
	const ready = (e: Entry | undefined): boolean => !!e && ((e.is >= 150 && e.is < 184) || (e.is === 430 && ready(get(n(e, 0))))), whole = (e: Entry): boolean => e.is === 186 || e.is === 184 || e.is === 430 || ready(e);
	const put = (ids: readonly number[], node: SceneNode, depth = 0): void => {
		const parts = new Map<number, { to: Grown; loose: number[] }>(), extra: typeof parts = new Map(), partOf = (color: number, of = parts): { to: Grown; loose: number[] } => { let p = of.get(color); if (!p) of.set(color, (p = { to: { positions: [], normals: [], indices: [] }, loose: [] })); return p; };
		const face = (s: Surface | undefined, loops: V3[][], color: number, flip = false): void => { if (s && !meshFace({ surface: s, loops: loops.filter((l) => l.length > 1), flip }, partOf(color).to, off())) warn('some surfaces of the IGES file have no edges that make sense, and are left out'); };
		for (const id of ids) {
			const e = get(id);
			if (!e) continue;
			if (e.is === 144 || e.is === 143) {
				const s = surface(n(e, e.is === 144 ? 0 : 1)), loops = e.is === 143 ? many(e, 3, n(e, 2)) : [n(e, 1) ? n(e, 3) : 0, ...many(e, 4, n(e, 2))];
				if (s) face(s, loops.map((l, i) => (l ? loopOf(l, s, !i) : [])), e.color);
			} else if (e.is === 186) {
				for (const [shell, same] of [[n(e, 0), n(e, 1)], ...Array.from({ length: n(e, 2) }, (_, i) => [n(e, 3 + i * 2), n(e, 4 + i * 2)])] as [number, number][]) shellOf(shell, !same, e.color);
			} else if (e.is === 514) shellOf(id, false, e.color);
			else if (e.is === 408) {
				const def = get(n(e, 0)), scale = n(e, 4) || 1;
				if (def?.is !== 308 || depth > 16) continue;
				const child = under(node, typeof def.v[1] === 'string' ? def.v[1] : e.name), inner = under(child, child.name);
				place(child, moveOf(e.move)?.matrix ?? createMat4());
				put(many(def, 3, n(def, 2)), inner.setPosition(...three(e, 1)).setScale(scale, scale, scale), depth + 1);
			} else if (e.is === 108 && e.form === 1) { const c = curve(n(e, 4)); if (c) face(surface(id), [trace(c, off()).slice(0, -1)], e.color); }
			else if (notes?.isNote(e)) notes.drawNote(id, { get, curve, move: (to) => moveOf(to)?.to, partOf: (color) => partOf(color, extra), warn }, pen!);
			else if ([114, 118, 120, 122, 128, 196, 198].includes(e.is)) face(surface(id), [], e.color);
			else if (e.is >= 100 && e.is <= 126 && e.is !== 124 && e.is !== 108) {
				const c = curve(id), points = c && trace(c, off()), { loose } = partOf(e.color);
				points?.forEach((p, i) => i && loose.push(...points[i - 1]!, ...p));
			} else if (e.is === 184 || (e.is === 430 && !ready(get(n(e, 0))))) {
				// Solids put together, each in its place; or one, shown once more.
				const count = e.is === 184 ? n(e, 0) : 1;
				if (depth < 17) for (let i = 0; i < count; i++) put([n(e, e.is === 184 ? 1 + i : 0)], place(under(node, e.name), moveOf(e.is === 184 ? n(e, 1 + count + i) : e.move)?.matrix ?? createMat4()), depth + 1);
			} else if (ready(e) && solids) for (const made of solids.shade(solids.solidsOf(id, { get, curve, move: (to) => moveOf(to)?.to, warn }))) meshes.push({ node, geometry: grown(made), material: lookOf(e.color) });
		}
		function shellOf(id: number, flip: boolean, color: number): void {
			const shell = get(id);
			if (shell?.is === 514) for (let i = 0; i < n(shell, 0); i++) {
				const f = get(n(shell, 1 + i * 2)), back = flip !== !n(shell, 2 + i * 2);
				if (f?.is !== 510) continue;
				const loops = many(f, 3, n(f, 1)).map((l) => {
					const e = get(l), out: V3[] = [];
					if (e?.is === 508) for (let k = 0, at = 1; k < n(e, 0); k++) { const on = n(e, at + 4); if (!n(e, at)) { const points = edge(n(e, at + 1), n(e, at + 2)); out.push(...(n(e, at + 3) ? points : [...points].reverse()).slice(0, -1)); } at += 5 + on * 2; }
					return back ? out.reverse() : out;
				});
				face(surface(n(f, 0), loops.flat()), loops, f.color || shell.color || color, back);
			}
		}
		const aside = extra.size ? under(node, 'dimensions and notes') : node;
		for (const [on, own] of [[aside, extra], [node, parts]] as const) for (const [color, { to, loose }] of own) {
			if (to.indices.length) meshes.push({ node: on, geometry: grown(to), material: lookOf(color) });
			if (loose.length) meshes.push({ node: on, geometry: looseGeometry('lines', new Float32Array(loose)), material: lookOf(color) });
		}
	};
	const every = D.flatMap((_, i) => (i & 1 ? [] : (get(i + 1) ?? []))), all: number[] = [], notes = every.some((e) => e.is >= 202 && e.is <= 230 || (e.is === 106 && e.form > 19 && e.form < 41)) ? await import('./iges-notes.ts') : undefined, pen = await notes?.penOf(font, warn), solids = every.some(ready) ? await import('./iges-solids.ts') : undefined;
	for (let id = 1; id < D.length; id += 2) if (get(id)?.shown) all.push(id);
	const loose = all.filter((id) => !whole(get(id)!));
	for (const id of all) if (whole(get(id)!)) put([id], under(root, get(id)!.name));
	const sheets = every.filter((e) => e.is === 404);
	// Apart from its sheets, so that either can be hidden.
	put(loose, sheets.length ? under(root, 'model') : root);
	if (sheets.length) {
		const own = meshes, { putSheets } = await import('./iges-sheets.ts');
		await putSheets({ ids: all, sheets, meters, units: UNITS, get, move: (to) => moveOf(to)?.to, warn, items: (ids) => {
			const node = new SceneNode();
			(meshes = []), put(ids, node), node.updateWorldMatrices();
			const made = meshes.map((m) => ({ geometry: m.geometry, material: m.material, matrix: m.node.worldMatrix, words: m.node.name === 'dimensions and notes' }));
			meshes = own;
			return made;
		} }, !own.length, (name, visible) => { const node = under(root, name); node.visible = visible; return node; }, (node, { material, lines, faces }) => {
			if (faces.length) own.push({ node, geometry: grown({ positions: faces, normals: faces.map((_, i) => +(i % 3 === 2)), indices: faces.flatMap((_, i) => (i % 3 ? [] : [i / 3])) }), material });
			if (lines.length) own.push({ node, geometry: looseGeometry('lines', new Float32Array(lines)), material });
		});
	}
	return { root, meshes, up: 'z', meters };
};
/** Curves one after another, turned round where that makes them meet. */
const joined = (parts: readonly V3[][]): V3[] => {
	const gap = (a: V3, b: V3): number => { const d = along(a, b, -1); return dot(d, d); }, out: V3[] = [];
	parts.forEach((p, i) => {
		if (!i && parts[1] && Math.min(gap(p[0]!, parts[1][0]!), gap(p[0]!, parts[1].at(-1)!)) < Math.min(gap(p.at(-1)!, parts[1][0]!), gap(p.at(-1)!, parts[1].at(-1)!))) p = [...p].reverse();
		if (i && gap(out.at(-1)!, p.at(-1)!) < gap(out.at(-1)!, p[0]!)) p = [...p].reverse();
		out.push(...(i ? p.slice(1) : p));
	});
	return out;
};

