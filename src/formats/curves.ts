// Places, and the curves that edges and outlines run along.
import { curveAt } from './nurbs.ts';

/** @internal */
export type V3 = [number, number, number];
/** @internal */
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @internal `a` and so much of `b`. */
export const along = (a: V3, b: V3, t: number): V3 => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t];
/** @internal */
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @internal */
export const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** @internal */
export const apart = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** @internal */
export const TAU = Math.PI * 2, mod = (x: number, p: number): number => x - p * Math.floor(x / p);
/** @internal How far a smooth thing may turn within one straight piece. */
export const BEND = TAU / 32;

/** @internal A place with its own axes. */
export interface Frame { readonly o: V3; readonly x: V3; readonly y: V3; readonly z: V3 }
/** @internal With `z` as it is, and `x` as near as it can be. */
export const frame = (o: V3, z: V3 = [0, 0, 1], x?: V3): Frame => {
	z = unit(z);
	let across = x && along(x, z, -dot(x, z));
	if (!across || Math.hypot(...across) < 1e-9) across = along(Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], z, -z[Math.abs(z[0]) < 0.9 ? 0 : 1]);
	across = unit(across);
	return { o, x: across, y: cross(z, across), z };
};
/** @internal */
export const out = ({ o, x, y, z }: Frame, a: number, b: number, c: number): V3 => along(along(along(o, x, a), y, b), z, c);

/** @internal `stops`: where it begins and ends, and places between that its bends may hide behind. */
export interface Curve { readonly at: (t: number) => V3; readonly stops: readonly number[]; readonly closed: boolean; readonly find: (p: V3) => number }
/** @internal */
export const ellipse = (f: Frame, a: number, b = a): Curve => ({
	at: (t) => out(f, a * Math.cos(t), b * Math.sin(t), 0), stops: [0, 1, 2, 3, 4].map((k) => (k * TAU) / 4), closed: true,
	find: (p) => { const d = along(p, f.o, -1); return mod(Math.atan2(dot(d, f.y) / b, dot(d, f.x) / a), TAU); },
});
/** @internal Any curve that is only known by its points. */
export const curveOf = (at: (t: number) => V3, stops: readonly number[]): Curve => ({
	at, stops, closed: apart(at(stops[0]!), at(stops.at(-1)!)) < 1e-6 * (stops.reduce((far, t) => Math.max(far, apart(at(t), at(stops[0]!))), 0) || apart(at((stops[0]! + stops.at(-1)!) / 2), at(stops[0]!))),
	find: (p) => {
		const from = stops[0]!, to = stops.at(-1)!, steps = Math.min(2000, stops.length * 8), off = (t: number): number => apart(at(Math.max(from, Math.min(to, t))), p);
		let best = from, least = off(from);
		for (let i = 1; i <= steps; i++) { const t = from + ((to - from) * i) / steps, d = off(t); if (d < least) (best = t), (least = d); }
		for (let step = (to - from) / steps; step > (to - from) * 1e-9; ) {
			const near = [best - step, best + step].find((t) => off(t) < least);
			near === undefined ? (step /= 2) : ((best = Math.max(from, Math.min(to, near))), (least = off(best)));
		}
		return best;
	},
});
/** @internal From points of 4 numbers each: a place, times its weight, and the weight. */
export const spline = (points: ArrayLike<number>, degree: number, knots: ArrayLike<number>): Curve => curveOf(curveAt(points, degree, knots), span(knots, degree, points.length / 4));
/** @internal */
export const span = (knots: ArrayLike<number>, degree: number, count: number): number[] => Array.from(knots).slice(degree, count + 1).filter((k, i, all) => !i || k > all[i - 1]!);
/** @internal Straight from point to point. */
export const polyline = (points: readonly V3[]): Curve => spline(points.flatMap((p) => [...p, 1]), 1, [0, ...points.map((_, i) => i), points.length - 1]);
/** @internal The part between two places, by numbers: past the end of a closed curve, it goes on from the beginning. */
export const part = (c: Curve, from: number, to: number): Curve => {
	const lo = c.stops[0]!, hi = c.stops.at(-1)!, turn = hi - lo;
	if (c.closed) while (to <= from + turn * 1e-7) to += turn;
	const all = c.closed ? [-1, 0, 1].flatMap((k) => c.stops.map((s) => s + k * turn)) : c.stops;
	return curveOf((t) => c.at(c.closed && (t < lo || t > hi) ? lo + mod(t - lo, turn) : t), [from, ...all.filter((s) => s > from + turn * 1e-7 && s < to - turn * 1e-7), to]);
};
/** @internal How far straight pieces may stray from what is `size` big. */
export const strays = (size: number): number => size * 5e-4 || Infinity;
/** @internal Points along a curve, more where it bends, so that nothing strays more than `off`. */
export function trace({ at, stops }: Curve, off = Infinity): V3[] {
	const bent = (a: V3, m: V3, b: V3): boolean => {
		if (apart(m, along(along([0, 0, 0], a, 0.5), b, 0.5)) > off) return true;
		const u = along(m, a, -1), v = along(b, m, -1), l = Math.hypot(...u) * Math.hypot(...v); return l > 0 && Math.hypot(...cross(u, v)) > (dot(u, v) < 0 ? 0 : l * Math.sin(BEND / 2 + 0.002)); };
	const points = [at(stops[0]!)], go = (a: number, from: V3, b: number, to: V3, depth: number): void => {
		const m = (a + b) / 2, mid = at(m);
		if (depth < 9 && (bent(from, mid, to) || (depth < 2 && bent(from, at((a + m) / 2), mid)))) go(a, from, m, mid, depth + 1), go(m, mid, b, to, depth + 1);
		else points.push(to);
	};
	for (let i = 1; i < stops.length; i++) go(stops[i - 1]!, points.at(-1)!, stops[i]!, at(stops[i]!), 0);
	return points;
}

/** @internal The points of an edge: what of a curve is between two corners. `same`: the curve runs from the first to the second. */
export function edgeOf(c: Curve | undefined, from: V3, to: V3, same: boolean, size: number): V3[] {
	if (!c) return [from, to];
	const near = apart(from, to) < 1e-9 * (1 + Math.hypot(...from)), [p, q] = same ? [from, to] : [to, from], lo = c.stops[0]!, hi = c.stops.at(-1)!;
	let x = c.find(p), y = near && c.closed ? x : c.find(q);
	// Most splines are as long as their edge.
	if (!c.closed && y < x) [x, y] = [lo, hi];
	const points = trace(part(c, x, y), strays(Math.max(size, near ? apart(p, c.at((lo + hi) / 2)) : 0)));
	if (!same) points.reverse();
	(points[0] = from), (points[points.length - 1] = to);
	return points;
}
