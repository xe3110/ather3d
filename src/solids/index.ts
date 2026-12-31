// Solids joined, cut and intersected (CSG): for holes, notches, and shapes made of others. Each triangle that the other
// solid's surface crosses is cut along it, and every piece is kept or dropped by whether it is inside the other. Normals,
// texture coordinates and vertex colors come along, and what is closed stays closed.
import type { GeometryData, SceneNode } from '../core/index.ts';
import { computeAABBFromPositions, createMat4, invertMat4, multiplyMat4, type Mat4, type Vec3 } from '../math/index.ts';

/** A closed mesh: a node with one, where it is, or a geometry as it is. */
export type SolidSource = SceneNode | GeometryData;
export interface SolidGeometry extends GeometryData {
	/** Where in `indices` the faces begin that came from other solids than the first: see `halves()`. */
	readonly seam: number;
}

type V = readonly [number, number, number];
/** What a vertex carries beside its place: normal, UVs, second UVs, color. */
const EXTRAS = [['normals', 3], ['uvs', 2], ['uvs1', 2], ['colors', 4]] as const;
interface Tri { readonly p: readonly [V, V, V]; readonly n: V; readonly w: number; /** 11 numbers a corner. */ readonly x: readonly number[][]; readonly own: boolean }
/** A flat piece of a triangle, with no dents. */
interface Piece { readonly of: Tri; readonly p: readonly V[]; readonly turned?: boolean }

const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const inverse = (m: ArrayLike<number>): Mat4 => {
	const out = createMat4();
	invertMat4(out, m as Mat4);
	return out;
};

/** The triangles of `g`, moved by `m`. */
function trianglesOf(g: GeometryData, m: ArrayLike<number> | null, first: boolean): Tri[] {
	if (g.topology && g.topology !== 'triangles') throw new Error('ather3d: only meshes of triangles are solids');
	const out: Tri[] = [], seam = first ? ((g as Partial<SolidGeometry>).seam ?? Infinity) : 0, flip = m && dot(cross([m[0]!, m[1]!, m[2]!], [m[4]!, m[5]!, m[6]!]), [m[8]!, m[9]!, m[10]!]) < 0;
	const inv = m && inverse(m);
	for (let i = 0; i < g.indices.length; i += 3) {
		const at = [g.indices[i]!, g.indices[i + (flip ? 2 : 1)]!, g.indices[i + (flip ? 1 : 2)]!];
		const p = at.map((v): V => {
			const [x, y, z] = g.positions.subarray(v * 3) as unknown as V;
			return m ? [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!] : [x, y, z];
		}) as [V, V, V];
		const n = cross(sub(p[1], p[0]), sub(p[2], p[0])), l = Math.hypot(...n);
		if (!(l > 1e-30)) continue;
		const u: V = [n[0] / l, n[1] / l, n[2] / l];
		const x = at.map((v) => EXTRAS.flatMap(([key, size]) => {
			const e = Array.from({ length: size }, (_, k) => g[key]?.[v * size + k] ?? (key === 'colors' ? 1 : 0));
			if (key !== 'normals' || !inv) return e;
			// Normals turn by the inverse, turned over.
			const r = [0, 4, 8].map((o) => inv[o]! * e[0]! + inv[o + 1]! * e[1]! + inv[o + 2]! * e[2]!), k = 1 / (Math.hypot(...r) || 1);
			return r.map((c) => c * k);
		}));
		out.push({ p, n: u, w: dot(u, p[0]), x, own: i < seam });
	}
	return out;
}

/** Finds the triangles whose boxes meet a box. */
class Tree {
	private readonly _box: Float64Array;
	private readonly _order: Int32Array;
	readonly min: V;
	readonly max: V;
	constructor(readonly tris: readonly Tri[]) {
		const n = tris.length, boxes = tris.map(({ p }) => [0, 1, 2].flatMap((k) => [Math.min(p[0][k]!, p[1][k]!, p[2][k]!), Math.max(p[0][k]!, p[1][k]!, p[2][k]!)]));
		this._order = Int32Array.from(tris, (_, i) => i);
		// Halves of halves, each node's box at its number: children of i at 2i + 1 and 2i + 2.
		this._box = new Float64Array(6 * 4 * Math.max(1, n));
		const build = (i: number, from: number, to: number): void => {
			const b = this._box.subarray(i * 6, i * 6 + 6);
			for (let k = 0; k < 6; k++) b[k] = k & 1 ? -Infinity : Infinity;
			for (let j = from; j < to; j++) for (let k = 0, o = boxes[this._order[j]!]!; k < 6; k += 2) (b[k] = Math.min(b[k]!, o[k]!)), (b[k + 1] = Math.max(b[k + 1]!, o[k + 1]!));
			if (to - from < 5) return;
			const k = [0, 2, 4].reduce((a, c) => (b[c + 1]! - b[c]! > b[a + 1]! - b[a]! ? c : a), 0);
			this._order.subarray(from, to).sort((p, q) => boxes[p]![k]! + boxes[p]![k + 1]! - boxes[q]![k]! - boxes[q]![k + 1]!);
			const mid = (from + to) >> 1;
			build(i * 2 + 1, from, mid), build(i * 2 + 2, mid, to);
		};
		build(0, 0, n);
		const b = this._box;
		(this.min = [b[0]!, b[2]!, b[4]!]), (this.max = [b[1]!, b[3]!, b[5]!]);
	}
	near(lo: V, hi: V, visit: (t: Tri) => void, i = 0, from = 0, to = this.tris.length): void {
		const b = this._box, o = i * 6;
		if (b[o]! > hi[0] || b[o + 1]! < lo[0] || b[o + 2]! > hi[1] || b[o + 3]! < lo[1] || b[o + 4]! > hi[2] || b[o + 5]! < lo[2]) return;
		if (to - from < 5) {
			for (; from < to; from++) visit(this.tris[this._order[from]!]!);
			return;
		}
		const mid = (from + to) >> 1;
		this.near(lo, hi, visit, i * 2 + 1, from, mid), this.near(lo, hi, visit, i * 2 + 2, mid, to);
	}
	/** Whether `p` is inside: how often a line from it along X leaves the solid, less how often it enters. */
	holds(p: V): boolean {
		let turns = 0;
		this.near(p, [Infinity, p[1], p[2]], ({ p: t, n, w }) => {
			let odd = false;
			for (let i = 0; i < 3; i++) {
				// Each edge taken the same way round from both of its triangles, so that the line can't slip between them.
				let a = t[i]!, b = t[(i + 1) % 3]!;
				if (a[1] > b[1]) [a, b] = [b, a];
				if (a[1] > p[1] !== b[1] > p[1] && p[2] < a[2] + ((b[2] - a[2]) * (p[1] - a[1])) / (b[1] - a[1])) odd = !odd;
			}
			if (odd && (w - n[1] * p[1] - n[2] * p[2]) / n[0] > p[0]) turns += Math.sign(n[0]);
		});
		return turns !== 0;
	}
}

/** What of `all` is inside the solid of `tree` (or outside), and what of its faces that lie in the other's: those that look the `same` way, those that face it. */
function sift(all: readonly Tri[], tree: Tree, eps: number, inside: boolean, same: boolean, facing: boolean): Piece[] {
	const out: Piece[] = [];
	for (const of of all) {
		const lo = [0, 1, 2].map((k) => Math.min(of.p[0][k]!, of.p[1][k]!, of.p[2][k]!) - eps) as unknown as V, hi = [0, 1, 2].map((k) => Math.max(of.p[0][k]!, of.p[1][k]!, of.p[2][k]!) + eps) as unknown as V;
		/** Planes that may cut it, each with the triangle in it; and the triangles it lies flat against. */
		const cuts: { n: V; w: number; t?: Tri }[] = [], flat: Tri[] = [];
		if (lo.every((v, k) => v <= tree.max[k]! && hi[k]! >= tree.min[k]!)) tree.near(lo, hi, (t) => {
			const off = t.p.map((p) => dot(of.n, p) - of.w);
			if (off.every((d) => Math.abs(d) <= eps)) {
				flat.push(t);
				for (let i = 0; i < 3; i++) {
					const n = cross(sub(t.p[(i + 1) % 3]!, t.p[i]!), t.n), l = Math.hypot(...n), u: V = [n[0] / l, n[1] / l, n[2] / l];
					cuts.push({ n: u, w: dot(u, t.p[i]!) });
				}
			} else if ((off.some((d) => d > eps) && off.some((d) => d < -eps)) || off.filter((d) => Math.abs(d) <= eps).length > 1) cuts.push({ n: t.n, w: t.w, t });
		});
		const stays = (p: readonly V[]): boolean => {
			const c = [0, 1, 2].map((k) => p.reduce((s, v) => s + v[k]!, 0) / p.length) as unknown as V;
			for (const t of flat) if (t.p.every((q, i) => dot(cross(sub(t.p[(i + 1) % 3]!, q), sub(c, q)), t.n) >= 0)) return dot(t.n, of.n) > 0 ? same : facing;
			return (cuts.length || lo.every((v, k) => v <= tree.max[k]! && hi[k]! >= tree.min[k]!) ? tree.holds(c) : false) === inside;
		};
		/** The parts of `p` that stay, cut by those from `i` on; `p` itself if all of it does. */
		const cut = (p: readonly V[], i: number): (readonly V[])[] => {
			for (; i < cuts.length; i++) {
				const { n, w, t } = cuts[i]!, d = p.map((v) => dot(n, v) - w);
				if (!d.some((x) => x > eps) || !d.some((x) => x < -eps)) continue;
				if (t) {
					// Its plane does; the triangle itself may be elsewhere.
					const line = cross(of.n, n), span = (q: readonly V[], e: readonly number[]): [number, number] => {
						let a = Infinity, b = -Infinity;
						const add = (v: V): void => void ((a = Math.min(a, dot(line, v))), (b = Math.max(b, dot(line, v))));
						q.forEach((v, k) => {
							const j = (k + 1) % q.length;
							if (Math.abs(e[k]!) <= eps) add(v);
							else if (Math.abs(e[j]!) > eps && e[k]! * e[j]! < 0) add(mix(v, q[j]!, e[k]! / (e[k]! - e[j]!)));
						});
						return [a, b];
					}, [a, b] = span(p, d), [c, e] = span(t.p, t.p.map((v) => dot(of.n, v) - of.w));
					if (Math.min(b, e) - Math.max(a, c) < eps * Math.hypot(...line)) continue;
				}
				const f: V[] = [], g: V[] = [];
				p.forEach((v, k) => {
					const j = (k + 1) % p.length, x = d[k]!, y = d[j]!;
					if (x >= -eps) f.push(v);
					if (x <= eps) g.push(v);
					if ((x > eps && y < -eps) || (x < -eps && y > eps)) {
						// From the same end on both sides of an edge, so that both find the same place.
						const q = p[j]!, swap = (v[0] - q[0] || v[1] - q[1] || v[2] - q[2]) > 0, m = swap ? mix(q, v, y / (y - x)) : mix(v, q, x / (x - y));
						f.push(m), g.push(m);
					}
				});
				const front = cut(f, i + 1), back = cut(g, i + 1);
				return front.length === 1 && front[0] === f && back.length === 1 && back[0] === g ? [p] : [...front, ...back];
			}
			return stays(p) ? [p] : [];
		};
		for (const p of cut(of.p, 0)) out.push({ of, p });
	}
	return out;
}

/** Pieces as one mesh, with no gaps where one's corner lies on another's edge. */
function meshOf(pieces: readonly Piece[], eps: number, has: readonly boolean[]): SolidGeometry {
	const spots: V[] = [], cells = new Map<string, number[]>(), size = eps * 4;
	/** The number of the place `p` is at: the same for all within `eps`. */
	const spot = (p: V): number => {
		const c = p.map((v) => Math.floor(v / size));
		for (let i = 0; i < 27; i++) for (const s of cells.get(`${c[0]! + (i % 3) - 1},${c[1]! + (Math.floor(i / 3) % 3) - 1},${c[2]! + Math.floor(i / 9) - 1}`) ?? []) if (Math.hypot(...sub(spots[s]!, p)) <= eps * 2) return s;
		const key = c.join();
		cells.set(key, [...(cells.get(key) ?? []), spots.length]);
		return spots.push(p) - 1;
	};
	const known = new Map<V, number>(), rims = pieces.map(({ p, turned }) => {
		const rim = p.map((v) => known.get(v) ?? (known.set(v, spot(v)), known.get(v)!)).filter((s, i, all) => s !== all[(i + 1) % all.length]);
		return turned ? rim.reverse() : rim;
	});
	// Edges with nothing on their other side: another's corner lies on them.
	const edges = new Set<number>(), wide = spots.length, open = new Set<number>(), each = (visit: (a: number, b: number, rim: number[], i: number) => void): void => rims.forEach((rim) => rim.length > 2 && rim.forEach((a, i) => visit(a, rim[(i + 1) % rim.length]!, rim, i)));
	each((a, b) => edges.add(a * wide + b));
	each((a, b) => { if (!edges.has(b * wide + a)) open.add(a), open.add(b); });
	const along = [...open].sort((a, b) => spots[a]![0] - spots[b]![0]), full = rims.map((rim) => rim.length < 3 ? [] : rim.flatMap((a, i) => {
		const b = rim[(i + 1) % rim.length]!;
		if (edges.has(b * wide + a)) return [a];
		const p = spots[a]!, q = spots[b]!, d = sub(q, p), l = Math.hypot(...d), on: [number, number][] = [], left = Math.min(p[0], q[0]) - eps * 2, right = Math.max(p[0], q[0]) + eps * 2;
		let lo = 0;
		for (let hi = along.length; lo < hi;) {
			const mid = (lo + hi) >> 1;
			if (spots[along[mid]!]![0] < left) lo = mid + 1;
			else hi = mid;
		}
		for (; lo < along.length && spots[along[lo]!]![0] <= right; lo++) {
			const s = along[lo]!, e = sub(spots[s]!, p), t = dot(e, d) / l;
			if (s !== a && s !== b && t > 0 && t < l && Math.hypot(e[0] - (d[0] * t) / l, e[1] - (d[1] * t) / l, e[2] - (d[2] * t) / l) < eps * 4) on.push([t, s]);
		}
		return [a, ...on.sort((x, y) => x[0] - y[0]).map((x) => x[1])];
	}));
	const columns = EXTRAS.map((): number[] => []), positions: number[] = [], made = new Map<string, number>(), sides: [number[], number[]] = [[], []];
	pieces.forEach(({ of, turned }, i) => {
		const rim = full[i]!, [a, b, c] = of.p, u = sub(b, a), v = sub(c, a), area = dot(cross(u, v), of.n);
		if (rim.length < 3) return;
		const vertex = (p: V, s: number | string): number => {
			// Its share of each corner of the triangle it is of.
			const d = sub(p, a), y = dot(cross(d, v), of.n) / area, z = dot(cross(u, d), of.n) / area, w = [1 - y - z, y, z];
			const x = of.x[0]!.map((_, k) => (w[0]! * of.x[0]![k]! + w[1]! * of.x[1]![k]! + w[2]! * of.x[2]![k]!) * (turned && k < 3 ? -1 : 1));
			const l = Math.hypot(x[0]!, x[1]!, x[2]!) || 1;
			for (let k = 0; k < 3; k++) x[k]! /= l;
			const key = `${s},${x.map((e) => Math.round(e * 1e4))}`;
			let at = made.get(key);
			if (at === undefined) {
				made.set(key, (at = positions.push(...p) / 3 - 1));
				let o = 0;
				EXTRAS.forEach(([, size], k) => columns[k]!.push(...x.slice(o, (o += size))));
			}
			return at;
		};
		const to = sides[of.own ? 0 : 1], at = rim.map((s) => vertex(spots[s]!, s));
		if (rim.length === rims[i]!.length) for (let k = 2; k < at.length; k++) to.push(at[0]!, at[k - 1]!, at[k]!);
		// Corners along its sides: about its middle, so that no triangle is flat.
		else {
			const m = vertex([0, 1, 2].map((k) => rims[i]!.reduce((s, r) => s + spots[r]![k]!, 0) / rims[i]!.length) as unknown as V, `m${i}`);
			at.forEach((e, k) => to.push(m, e, at[(k + 1) % at.length]!));
		}
	});
	const pos = new Float32Array(positions), all = [...sides[0], ...sides[1]];
	return {
		positions: pos,
		...(Object.fromEntries(EXTRAS.flatMap(([key], k) => (has[k] ? [[key, new Float32Array(columns[k]!)]] : []))) as { normals: Float32Array }),
		indices: pos.length / 3 > 65535 ? new Uint32Array(all) : new Uint16Array(all),
		bounds: computeAABBFromPositions(pos),
		seam: sides[0].length,
	};
}

/** For each of the first's and the second's pieces: whether those inside the other are kept, those flush with it, those face to face with it. */
const RULES = { join: [false, true, false, false], cut: [false, false, true, true], common: [true, true, false, true] } as const;

function combine(rule: keyof typeof RULES, first: SolidSource, others: readonly SolidSource[]): SolidGeometry {
	const geometry = (s: SolidSource): GeometryData => {
		if ('positions' in s) return s;
		if (s.attachment?.kind !== 'mesh') throw new Error('ather3d: a solid needs a node with a mesh');
		return s.attachment.geometry.value;
	}, world = (s: SceneNode): SceneNode['worldMatrix'] => {
		let top = s;
		while (top.parent) top = top.parent;
		top.updateWorldMatrices();
		return s.worldMatrix;
	};
	const home = 'positions' in first ? null : inverse(world(first)), [inside, same, facing, within] = RULES[rule];
	let all = geometry(first);
	const has = EXTRAS.map(([key]) => [first, ...others].some((s) => geometry(s)[key]));
	for (const other of others) {
		const a = new Tree(trianglesOf(all, null, true)), b = new Tree(trianglesOf(geometry(other), 'positions' in other ? null : home ? multiplyMat4(createMat4(), home, world(other)) : world(other), false));
		const eps = Math.max(...[a, b].filter((t) => t.tris.length).flatMap((t) => [...sub(t.max, t.min), ...[...t.min, ...t.max].map((v) => Math.abs(v) / 4)]), 1e-20) * 1e-6;
		all = meshOf([...sift(a.tris, b, eps, inside, same, facing), ...sift(b.tris, a, eps, within, false, false).map((p) => (rule === 'cut' ? { ...p, turned: true } : p))], eps, has);
	}
	return { ...all, seam: (all as Partial<SolidGeometry>).seam ?? all.indices.length };
}

/** The solids as one, with nothing left inside. In the first one's own space, like the others. */
export const joinSolids = (first: SolidSource, ...others: SolidSource[]): SolidGeometry => combine('join', first, others);
/** The first without what the others take up. */
export const cutSolid = (first: SolidSource, ...others: SolidSource[]): SolidGeometry => combine('cut', first, others);
/** What all of them have in common. */
export const commonSolid = (first: SolidSource, ...others: SolidSource[]): SolidGeometry => combine('common', first, others);

/** A solid's faces in two meshes: those of the first it was made of, and those of the others (a hole's walls), for a material each. */
export function halves(solid: SolidGeometry): [GeometryData, GeometryData] {
	const { seam, ...rest } = solid;
	return [solid.indices.slice(0, seam), solid.indices.slice(seam)].map((indices): GeometryData => {
		const used = [...new Set(indices)], at = new Map(used.map((v, i) => [v, i])), pick = (from: Float32Array, size: number): Float32Array => Float32Array.from({ length: used.length * size }, (_, i) => from[used[Math.floor(i / size)]! * size + (i % size)]!);
		const positions = pick(solid.positions, 3);
		return { ...rest, positions, ...(Object.fromEntries(EXTRAS.flatMap(([key, size]) => (solid[key] ? [[key, pick(solid[key], size)]] : []))) as { normals: Float32Array }), indices: indices.map((v) => at.get(v)!), bounds: computeAABBFromPositions(positions) };
	}) as [GeometryData, GeometryData];
}

/** How much room a closed mesh takes up. */
export function volumeOf({ positions: p, indices }: GeometryData): number {
	let six = 0;
	const at = (i: number): Vec3 => [p[indices[i]! * 3]!, p[indices[i]! * 3 + 1]!, p[indices[i]! * 3 + 2]!];
	for (let i = 0; i < indices.length; i += 3) six += dot(at(i), cross(at(i + 1), at(i + 2)));
	return six / 6;
}
