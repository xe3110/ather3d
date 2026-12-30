// One solid without, or within, another: how doors and windows are cut from walls. Loaded on demand.
type V3 = readonly [number, number, number];
/** @internal Corners, and three of them for each triangle, turning left seen from outside. */
export interface Solid { points: V3[]; tris: number[] }
/** A flat piece, and the plane it is in. */
interface Piece { readonly p: readonly V3[]; readonly n: V3; readonly w: number }
interface Tree { n: V3; w: number; own: Piece[]; front?: Tree | undefined; back?: Tree | undefined }

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const turned = ({ p, n, w }: Piece): Piece => ({ p: [...p].reverse(), n: [-n[0], -n[1], -n[2]], w: -w });

/** @internal What of `a` is outside `b`; or, if `inside`, what both have; or, if `join`, the two as one. */
export function carve(a: Solid, b: Solid, inside = false, join = false): Solid {
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	for (const p of b.points) p.forEach((x, k) => { (lo[k] = Math.min(lo[k]!, x)), (hi[k] = Math.max(hi[k]!, x)); });
	const size = a.points.reduce((far, p) => Math.max(far, Math.hypot(p[0] - a.points[0]![0], p[1] - a.points[0]![1], p[2] - a.points[0]![2])), 0), eps = size * 1e-6 || 1e-9;
	const pieces = ({ points, tris }: Solid): Piece[] => {
		const out: Piece[] = [];
		for (let i = 0; i < tris.length; i += 3) {
			const [p, q, r] = [points[tris[i]!]!, points[tris[i + 1]!]!, points[tris[i + 2]!]!], u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]] as const, v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]] as const;
			const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const, l = Math.hypot(...n);
			if (l > eps * eps) { const m = [n[0] / l, n[1] / l, n[2] / l] as const; out.push({ p: [p, q, r], n: m, w: dot(m, p) }); }
		}
		return out;
	};
	/** Puts a piece, or its parts, in front of a plane, behind it, or in it. */
	const split = (t: Tree, s: Piece, same: Piece[], facing: Piece[], front: Piece[], back: Piece[]): void => {
		const d = s.p.map((p) => dot(t.n, p) - t.w), before = d.some((x) => x < -eps), after = d.some((x) => x > eps);
		if (!before && !after) (dot(t.n, s.n) > 0 ? same : facing).push(s);
		else if (!before) front.push(s);
		else if (!after) back.push(s);
		else {
			const f: V3[] = [], g: V3[] = [];
			s.p.forEach((p, i) => {
				const j = (i + 1) % s.p.length, q = s.p[j]!, x = d[i]!, y = d[j]!;
				if (x >= -eps) f.push(p);
				if (x <= eps) g.push(p);
				if ((x > eps && y < -eps) || (x < -eps && y > eps)) { const k = x / (x - y), m = [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k] as const; f.push(m), g.push(m); }
			});
			if (f.length > 2) front.push({ ...s, p: f });
			if (g.length > 2) back.push({ ...s, p: g });
		}
	};
	const grow = (all: readonly Piece[], depth = 0): Tree | undefined => {
		if (!all.length || depth > 2000) return undefined;
		const t: Tree = { n: all[all.length >> 1]!.n, w: all[all.length >> 1]!.w, own: [] }, front: Piece[] = [], back: Piece[] = [];
		for (const s of all) split(t, s, t.own, t.own, front, back);
		(t.front = grow(front, depth + 1)), (t.back = grow(back, depth + 1));
		return t;
	};
	/** What of the pieces is outside the solid that `t` bounds, or inside. Those in its faces are kept if `flush`. */
	const keep = (t: Tree | undefined, all: Piece[], within: boolean, flush: boolean, solid = false): Piece[] => {
		if (!t) return solid === within ? all : [];
		const same: Piece[] = [], facing: Piece[] = [], front: Piece[] = [], back: Piece[] = [];
		for (const s of all) split(t, s, same, facing, front, back);
		// Faces that touch from outside have nothing in common; joined, they are gone.
		(within === flush ? back : front).push(...same);
		if (!join) front.push(...facing);
		return [...(front.length ? keep(t.front, front, within, flush, false) : []), ...(back.length ? keep(t.back, back, within, flush, true) : [])];
	};
	const area = ({ p, n }: Piece): number => p.reduce((sum, q, i) => { const r = p[(i + 1) % p.length]!; return sum + n[0] * (q[1] * r[2] - q[2] * r[1]) + n[1] * (q[2] * r[0] - q[0] * r[2]) + n[2] * (q[0] * r[1] - q[1] * r[0]); }, 0);
	/** Each piece in parts, or whole again if none of them is gone. */
	const sift = (t: Tree | undefined, all: Piece[], within: boolean, flush: boolean): Piece[] => all.flatMap((s) => { const parts = keep(t, [s], within, flush); return parts.length > 1 && parts.reduce((sum, q) => sum + area(q), 0) > area(s) * (1 - 1e-7) ? [s] : parts; });
	// Only what is near `b` can change.
	const near: Piece[] = [], far: Piece[] = [];
	for (const s of pieces(a)) ([0, 1, 2].every((k) => s.p.some((p) => p[k]! <= hi[k]! + eps) && s.p.some((p) => p[k]! >= lo[k]! - eps)) ? near : far).push(s);
	if (!near.length && !inside && !join) return a;
	const other = pieces(b), kept = sift(grow(other), near, inside, inside || join), cut = near.length ? sift(grow(near), other, !join, false) : join ? other : [], out: Solid = { points: [], tris: [] };
	for (const { p } of [...(inside ? [] : far), ...kept, ...(inside || join ? cut : cut.map(turned))]) {
		const from = out.points.length;
		out.points.push(...p);
		for (let i = 2; i < p.length; i++) out.tris.push(from, from + i - 1, from + i);
	}
	return out;
}
