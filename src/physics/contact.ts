// Where two convex solids touch: how far apart they are (or how deep in one another), which way, and at which points.
import type { Hull } from './shapes.ts';

/** @internal A hull where its body is now. */
export interface Placed {
	readonly hull: Hull;
	/** The middle of its corners. */
	readonly m: [number, number, number];
	readonly p: Float64Array;
	readonly n: Float64Array;
	readonly e: Float64Array;
}
/** @internal Touching points: 7 numbers each, on the one's surface, on the other's, and how far apart (less than 0: how deep). */
export interface Touch {
	/** From the first to the second. */
	readonly n: readonly [number, number, number];
	readonly at: number[];
	/** Whether faces touch, not edges or corners. */
	readonly face: boolean;
}
type V = [number, number, number];

const dot = (a: ArrayLike<number>, b: ArrayLike<number>, i = 0, j = 0): number => a[i]! * b[j]! + a[i + 1]! * b[j + 1]! + a[i + 2]! * b[j + 2]!;
const cross = (a: ArrayLike<number>, b: ArrayLike<number>, i = 0, j = 0): V => [a[i + 1]! * b[j + 2]! - a[i + 2]! * b[j + 1]!, a[i + 2]! * b[j]! - a[i]! * b[j + 2]!, a[i]! * b[j + 1]! - a[i + 1]! * b[j]!];
/** The corner of `p` farthest along `d` times `s`. */
const farthest = (p: Float64Array, d: ArrayLike<number>, s: number): number => {
	let best = -Infinity, at = 0;
	for (let i = 0; i < p.length; i += 3) {
		const v = (p[i]! * d[0]! + p[i + 1]! * d[1]! + p[i + 2]! * d[2]!) * s;
		if (v > best) (best = v), (at = i);
	}
	return at;
};

/** A corner of the solid of differences: where it is, and the corners of the two it comes from. */
interface Corner { v: V; a: number; b: number }

/** The share of each corner in the point of their segment, triangle or tetrahedron nearest to 0; without those that have none. `null`: 0 is inside. */
function nearest(s: Corner[]): [Corner[], number[]] | null {
	const [a, b, c, d] = s as [Corner, Corner, Corner, Corner];
	if (s.length === 1) return [s, [1]];
	if (s.length === 2) {
		const ab: V = [b.v[0] - a.v[0], b.v[1] - a.v[1], b.v[2] - a.v[2]], l = dot(ab, ab), t = l > 0 ? -dot(a.v, ab) / l : 0;
		return t <= 0 ? [[a], [1]] : t >= 1 ? [[b], [1]] : [s, [1 - t, t]];
	}
	if (s.length === 3) {
		const ab: V = [b.v[0] - a.v[0], b.v[1] - a.v[1], b.v[2] - a.v[2]], ac: V = [c.v[0] - a.v[0], c.v[1] - a.v[1], c.v[2] - a.v[2]], n = cross(ab, ac), nn = dot(n, n);
		const u = dot(n, cross(b.v, c.v)), v = dot(n, cross(c.v, a.v)), w = dot(n, cross(a.v, b.v));
		if (nn > 1e-24 && u > 0 && v > 0 && w > 0) return [s, [u / nn, v / nn, w / nn]];
		return least([[a, b], [b, c], [c, a]]);
	}
	const outside = (p: Corner, q: Corner, r: Corner, o: Corner): boolean => {
		const n = cross([q.v[0] - p.v[0], q.v[1] - p.v[1], q.v[2] - p.v[2]], [r.v[0] - p.v[0], r.v[1] - p.v[1], r.v[2] - p.v[2]]), to = -dot(n, p.v), from = dot(n, o.v) - dot(n, p.v);
		return to * from <= 0;
	};
	const faces = ([[a, b, c, d], [a, c, d, b], [a, d, b, c], [b, d, c, a]] as const).filter((f) => outside(...f));
	return faces.length ? least(faces.map(([p, q, r]) => [p, q, r])) : null;
}
const blend = ([s, w]: [Corner[], number[]]): V => {
	const v: V = [0, 0, 0];
	for (let i = 0; i < s.length; i++) for (let k = 0; k < 3; k++) v[k]! += s[i]!.v[k]! * w[i]!;
	return v;
};
function least(all: Corner[][]): [Corner[], number[]] {
	let best!: [Corner[], number[]], d = Infinity;
	for (const s of all) {
		const got = nearest(s)!, v = blend(got), l = dot(v, v);
		if (l < d) (d = l), (best = got);
	}
	return best;
}

/** @internal GJK: how far apart two sets of corners are, and the nearest points; `null` where they overlap or as good as touch. Farther than `limit`: only how far they are at the least. */
export function apart(A: Float64Array, B: Float64Array, from: ArrayLike<number>, limit: number): { d: number; n: V; a: V; b: V } | null | number {
	let dir: ArrayLike<number> = from, now: [Corner[], number[]] | null = null, v: V = [0, 0, 0], was = Infinity;
	for (let i = 0; i < 24; i++) {
		const a = farthest(A, dir, 1), b = farthest(B, dir, -1), w: V = [B[b]! - A[a]!, B[b + 1]! - A[a + 1]!, B[b + 2]! - A[a + 2]!];
		if (now) {
			const l = dot(v, v), way = dot(v, w);
			// This far apart at the least.
			if (way > 0 && way * way > limit * limit * l) return way / Math.sqrt(l);
			if (l - way <= 1e-10 * l + 1e-14 || now[0].some((c) => c.a === a && c.b === b)) break;
		}
		const next: [Corner[], number[]] | null = nearest([...(now?.[0] ?? []), { v: w, a, b }]);
		if (!next) return null;
		const u = blend(next), l = dot(u, u);
		if (now && l >= was) break;
		(now = next), (v = u), (was = l), (dir = v);
		if (l < 1e-10) return null;
	}
	const d = Math.sqrt(was), [s, w] = now!, a: V = [0, 0, 0], b: V = [0, 0, 0];
	s.forEach((c, i) => {
		for (let k = 0; k < 3; k++) (a[k]! += A[c.a + k]! * w[i]!), (b[k]! += B[c.b + k]! * w[i]!);
	});
	return { d, n: [v[0] / d, v[1] / d, v[2] / d], a, b };
}

/** The least (`s` 1) or most (-1, turned over) of `p`'s corners along a way. */
const least1 = (p: Float64Array, x: number, y: number, z: number): number => {
	let best = Infinity;
	for (let i = 0; i < p.length; i += 3) {
		const v = p[i]! * x + p[i + 1]! * y + p[i + 2]! * z;
		if (v < best) best = v;
	}
	return best;
};
/** The way in which two are farthest apart, or out of one another soonest: along a face's normal, or across an edge of each. More than `limit`: any such way. */
function widest(A: Placed, B: Placed, between: ArrayLike<number>, limit: number): { d: number; n: V } {
	let d = -Infinity, x = 0, y = 1, z = 0;
	for (const [P, Q, s] of [[A, B, 1], [B, A, -1]] as const) for (let i = 0; i < P.n.length; i += 3) {
		const a = P.n[i]!, b = P.n[i + 1]!, c = P.n[i + 2]!, o = P.hull.faces[i / 3]![0]! * 3, off = least1(Q.p, a, b, c) - (P.p[o]! * a + P.p[o + 1]! * b + P.p[o + 2]! * c);
		if (off > d + 1e-6) (d = off), (x = a * s), (y = b * s), (z = c * s);
	}
	// Edges have to be better by more than nothing: faces rest on faces.
	const e = A.e, f = B.e;
	if (d <= limit) for (let i = 0; i < e.length; i += 3) for (let j = 0; j < f.length; j += 3) {
		let a = e[i + 1]! * f[j + 2]! - e[i + 2]! * f[j + 1]!, b = e[i + 2]! * f[j]! - e[i]! * f[j + 2]!, c = e[i]! * f[j + 1]! - e[i + 1]! * f[j]!, l = Math.sqrt(a * a + b * b + c * c);
		if (l < 1e-4) continue;
		if (a * between[0]! + b * between[1]! + c * between[2]! < 0) l = -l;
		(a /= l), (b /= l), (c /= l);
		const off = least1(B.p, a, b, c) + least1(A.p, -a, -b, -c);
		if (off > d + (d === -Infinity ? 0 : Math.abs(d) * 1e-3) + 1e-5) (d = off), (x = a), (y = b), (z = c);
	}
	return { d: d === -Infinity ? 0 : d, n: [x, y, z] };
}

/** The face of `P` that looks most along `n` times `s`: its number, or -1 for one without faces, and how squarely it does. */
const facing = ({ n: all }: Placed, n: V, s: number): [number, number] => {
	let at = -1, best = -2;
	for (let i = 0; i < all.length; i += 3) {
		const v = dot(all, n, i) * s;
		if (v > best) (best = v), (at = i / 3);
	}
	return [at, best];
};
const cornersOf = (P: Placed, f: number): number[] => {
	if (f < 0) return Array.from(P.p);
	const out: number[] = [];
	for (const i of P.hull.faces[f]!) out.push(P.p[i * 3]!, P.p[i * 3 + 1]!, P.p[i * 3 + 2]!);
	return out;
};

/** Where `A` and `B` touch or, less than `margin` apart, are about to; for others, how far apart they are at the least. `between`: from the one's middle to the other's. */
export function touch(A: Placed, B: Placed, margin: number, between: ArrayLike<number>): Touch | number {
	const round = A.hull.round + B.hull.round;
	if (A.p.length + B.p.length === 6) {
		// Two balls.
		const x = B.p[0]! - A.p[0]!, y = B.p[1]! - A.p[1]!, z = B.p[2]! - A.p[2]!, l = Math.sqrt(x * x + y * y + z * z), n: V = l > 1e-9 ? [x / l, y / l, z / l] : [0, 1, 0], r = A.hull.round, q = B.hull.round;
		return l - round > margin ? l - round : { n, at: [A.p[0]! + n[0] * r, A.p[1]! + n[1] * r, A.p[2]! + n[2] * r, B.p[0]! - n[0] * q, B.p[1]! - n[1] * q, B.p[2]! - n[2] * q, l - round], face: false };
	}
	if ((A.p.length === 3 && B.n.length) || (B.p.length === 3 && A.n.length)) {
		// A ball on a face: farthest out of the face it is over.
		const [O, H, s] = A.p.length === 3 ? [A, B, -1] : [B, A, 1], x = O.p[0]!, y = O.p[1]!, z = O.p[2]!, { p, n } = H, { faces } = H.hull;
		let off = -Infinity, at = 0, over = true;
		for (let i = 0; i < n.length; i += 3) {
			const o = faces[i / 3]![0]! * 3, v = (x - p[o]!) * n[i]! + (y - p[o + 1]!) * n[i + 1]! + (z - p[o + 2]!) * n[i + 2]!;
			if (v > off) (off = v), (at = i);
		}
		if (off - round > margin) return off - round;
		const a = n[at]!, b = n[at + 1]!, c = n[at + 2]!, u = x - a * off, v = y - b * off, w = z - c * off;
		for (let i = 0; i < n.length && over && off > 0; i += 3) {
			const o = faces[i / 3]![0]! * 3;
			over = (u - p[o]!) * n[i]! + (v - p[o + 1]!) * n[i + 1]! + (w - p[o + 2]!) * n[i + 2]! < 1e-6;
		}
		if (over) {
			const r = O.hull.round, g = H.hull.round, near = [x - a * r, y - b * r, z - c * r], foot = [u + a * g, v + b * g, w + c * g];
			return { n: [a * s, b * s, c * s], at: [...(s > 0 ? foot : near), ...(s > 0 ? near : foot), off - round], face: false };
		}
	}
	// Two with faces are mostly a little in one another: that is found sooner.
	const way = A.n.length && B.n.length ? widest(A, B, between, margin + round) : null;
	if (way && way.d - round > margin) return way.d - round;
	const gap = way && way.d < 1e-5 ? null : apart(A.p, B.p, between, margin + round + 0.05);
	if (typeof gap === 'number') return gap - round;
	let { d, n } = gap && gap.d > 1e-5 ? gap : way ?? widest(A, B, between, Infinity);
	if (d - round > margin) return d - round;
	const [fa, sa] = facing(A, n, 1), [fb, sb] = facing(B, n, -1), flat = Math.max(sa, sb) > 0.99, onA = sa >= sb - 0.001;
	const at: number[] = [], add = (a: ArrayLike<number>, b: ArrayLike<number>, off: number): void => {
		at.push(a[0]! + n[0] * A.hull.round, a[1]! + n[1] * A.hull.round, a[2]! + n[2] * A.hull.round, b[0]! - n[0] * B.hull.round, b[1]! - n[1] * B.hull.round, b[2]! - n[2] * B.hull.round, off - round);
	};
	const rods = fa < 0 && fb < 0 && A.p.length === 6 && B.p.length === 6 && Math.abs(dot(A.e, B.e)) > 0.999;
	if (flat || rods) {
		// The one whose face it is holds the plane; what of the other's face (or rod, or corner) lies over it touches.
		const [R, I, f, g, s] = onA ? [A, B, fa, fb, 1] : [B, A, fb, fa, -1], rim = cornersOf(R, f), m: V = f < 0 ? [n[0] * s, n[1] * s, n[2] * s] : [R.n[f * 3]!, R.n[f * 3 + 1]!, R.n[f * 3 + 2]!];
		if (!rods) n = [m[0] * s, m[1] * s, m[2] * s];
		let poly = cornersOf(I, g);
		const cut = (side: V, off: number): void => {
			const out: number[] = [];
			for (let i = 0; i < poly.length; i += 3) {
				const j = (i + 3) % poly.length, p = dot(poly, side, i) - off, q = dot(poly, side, j) - off;
				if (p <= 1e-9) out.push(poly[i]!, poly[i + 1]!, poly[i + 2]!);
				if (p * q < 0 && (poly.length > 6 || !i)) for (let k = 0; k < 3; k++) out.push(poly[i + k]! + ((poly[j + k]! - poly[i + k]!) * p) / (p - q));
			}
			poly = out;
		};
		if (rods) {
			const e: V = [R.e[0]!, R.e[1]!, R.e[2]!];
			for (const w of [1, -1]) cut([e[0] * w, e[1] * w, e[2] * w], Math.max(dot(rim, e, 0) * w, dot(rim, e, 3) * w));
		} else for (let i = 0; i < rim.length && poly.length; i += 3) {
			const j = (i + 3) % rim.length, side = cross([rim[j]! - rim[i]!, rim[j + 1]! - rim[i + 1]!, rim[j + 2]! - rim[i + 2]!], m), l = Math.hypot(...side) || 1;
			(side[0] /= l), (side[1] /= l), (side[2] /= l);
			cut(side, dot(rim, side, i));
		}
		const h = dot(rim, m);
		for (let i = 0; i < poly.length; i += 3) {
			const off = dot(poly, m, i) - h;
			if (off - round > margin) continue;
			const own = [poly[i]!, poly[i + 1]!, poly[i + 2]!], foot = [own[0]! - m[0] * off, own[1]! - m[1] * off, own[2]! - m[2] * off];
			add(onA ? foot : own, onA ? own : foot, off);
		}
		if (at.length > 28) thin(at, n);
	}
	if (!at.length) {
		// An edge or a corner: the nearest points; of two that overlap, where they are nearest once moved apart.
		let near = gap && gap.d > 1e-5 ? gap : null;
		if (!near) {
			const by = 1e-2 - d, away = B.p.map((v, i) => v + n[i % 3]! * by);
			near = apart(A.p, away, n, Infinity) as Exclude<typeof gap, number>;
			if (near) for (let k = 0; k < 3; k++) near.b[k]! -= n[k]! * by;
		}
		if (near) add(near.a, near.b, d);
		else add(A.p.subarray(farthest(A.p, n, 1)), B.p.subarray(farthest(B.p, n, -1)), d);
	}
	return { n, at, face: flat };
}

/** Keeps the four points that hold it best: the deepest, the one farthest from it, and the two farthest to either side of their line. */
function thin(at: number[], n: V): void {
	const count = at.length / 7, best = (score: (o: number) => number): number => {
		let i = 0, top = -Infinity;
		for (let k = 0; k < count; k++) if (score(k * 7) > top) (top = score(k * 7)), (i = k * 7);
		return i;
	};
	const deep = best((o) => -at[o + 6]!), far = best((o) => (at[o]! - at[deep]!) ** 2 + (at[o + 1]! - at[deep + 1]!) ** 2 + (at[o + 2]! - at[deep + 2]!) ** 2);
	const side = cross([at[far]! - at[deep]!, at[far + 1]! - at[deep + 1]!, at[far + 2]! - at[deep + 2]!], n), off = (o: number): number => (at[o]! - at[deep]!) * side[0] + (at[o + 1]! - at[deep + 1]!) * side[1] + (at[o + 2]! - at[deep + 2]!) * side[2];
	const keep = [...new Set([deep, far, best(off), best((o) => -off(o))])].flatMap((o) => at.slice(o, o + 7));
	at.length = 0;
	at.push(...keep);
}
