// The curves of STEP and IFC files, which tell them alike.
import { along, cross, curveOf, dot, ellipse, frame, part, polyline, spline, trace, unit, type Curve, type Frame, type V3 } from './curves.ts';
import { list, num, Ref, type Thing, type Things, type Value } from './part21.ts';

/** @internal */
export interface Exact {
	readonly point: (v: Value) => V3;
	readonly frame: (v: Value) => Frame;
	/** `reach`: how far from its beginning a curve without an end matters. */
	readonly curve: (v: Value, reach?: number) => Curve | undefined;
	readonly aim: (v: Value) => V3 | undefined;
	/** What tells a spline: its own values, or those of all the types it is. */
	readonly splineOf: (t: Thing, what: 'CURVE' | 'SURFACE') => { a: readonly Value[]; knots: readonly Value[]; weights: Value; kind: string } | undefined;
}
/** @internal */
export const repeat = (times: Value, values: Value): number[] => list(values).flatMap((k, i) => new Array<number>(num(list(times)[i])).fill(num(k)));
/** @internal Knots for curves that don't tell them. */
export const evenly = (count: number, degree: number, kind: string): number[] => Array.from({ length: count + degree + 1 }, (_, i) => (kind[0] === 'U' ? i - degree : kind[0] === 'B' ? Math.floor((i + degree - 1) / degree) : Math.max(0, Math.min(count - degree, i - degree))));

/** @internal `n`: 1 where shapes have a name before all else, as in STEP. `angle`: how many radians an angle of 1 is. */
export function exactShapes({ get }: Things, n: 0 | 1, angle: () => number, warn: (message: string) => void): Exact {
	const point = (v: Value): V3 => { const c = list(get(v)?.args[n]); return [num(c[0]), num(c[1]), num(c[2])]; };
	const aim = (v: Value): V3 | undefined => { const t = get(v); return t && (t.type === 'VECTOR' ? aim(t.args[n]) : point(v)); };
	const place = (v: Value): Frame => {
		const t = get(v), a = t?.args ?? [];
		if (t?.type !== 'AXIS2PLACEMENT2D') return frame(point(a[n]), aim(a[n + 1]), aim(a[n + 2]));
		return frame(point(a[n]), [0, 0, 1], aim(a[n + 1]));
	};
	const splineOf: Exact['splineOf'] = (t, what) => {
		const name = `BSPLINE${what}`, w = what === 'CURVE' ? 5 : 7;
		if (t.parts) return t.parts[name] && { a: t.parts[name], knots: t.parts[`${name}WITHKNOTS`] ?? [], weights: t.parts[`RATIONAL${name}`]?.[0], kind: Object.keys(t.parts).find((k) => /^(UNIF|QUASI|BEZ)/.test(k)) ?? 'Q' };
		if (!/BSPLINE|UNIFORM|BEZIER/.test(t.type) || !t.type.includes(what)) return undefined;
		const a = t.args.slice(n);
		return { a, knots: /KNOTS/.test(t.type) ? a.slice(w) : [], weights: /^RATIONAL/.test(t.type) ? a[w + (what === 'CURVE' ? 3 : 5)] : undefined, kind: t.type };
	};
	const whole = (parts: readonly V3[][]): Curve => polyline(parts.flatMap((p, i) => (i ? p.slice(1) : p)));
	const curve = (v: Value, reach = 1e3): Curve | undefined => {
		const t = get(v), a = t?.args.slice(n) ?? [];
		if (!t) return undefined;
		const own = splineOf(t, 'CURVE');
		if (own) {
			const degree = num(own.a[0]), points = list(own.a[1]).map(point), w = list(own.weights);
			return spline(points.flatMap((p, i) => { const by = num(w[i], 1); return [p[0] * by, p[1] * by, p[2] * by, by]; }), degree, own.knots.length ? repeat(own.knots[0], own.knots[1]) : evenly(points.length, degree, own.kind));
		}
		switch (t.type) {
			case 'LINE': { const o = point(a[0]), way = aim(a[1])!, d = along([0, 0, 0], unit(way), num(get(a[1])?.args[n + 1], 1)), far = reach / (Math.hypot(...d) || 1); return { at: (x) => along(o, d, x), stops: [-far, far], closed: false, find: (p) => dot(along(p, o, -1), d) / dot(d, d) }; }
			case 'CIRCLE': return ellipse(place(a[0]), num(a[1]));
			case 'ELLIPSE': return ellipse(place(a[0]), num(a[1]), num(a[2]));
			case 'HYPERBOLA': { const f = place(a[0]), p = num(a[1]), q = num(a[2]); return { ...curveOf((x) => along(along(f.o, f.x, p * Math.cosh(x)), f.y, q * Math.sinh(x)), [-20, 20]), find: (o) => Math.asinh(dot(along(o, f.o, -1), f.y) / q) }; }
			case 'PARABOLA': { const f = place(a[0]), p = num(a[1]); return { ...curveOf((x) => along(along(f.o, f.x, p * x * x), f.y, 2 * p * x), [-reach, reach]), find: (o) => dot(along(o, f.o, -1), f.y) / (2 * p) }; }
			case 'POLYLINE': return polyline(list(a[0]).map(point));
			case 'SURFACECURVE': case 'SEAMCURVE': case 'INTERSECTIONCURVE': return curve(a[0], reach);
			case 'TRIMMEDCURVE': {
				const c = curve(a[0], reach), on = get(a[0])?.type ?? '', [from, to] = [a[1], a[2]].map((trim) => {
					const at = list(trim).find((x) => x instanceof Ref), by = list(trim).find((x) => !(x instanceof Ref));
					return by !== undefined && (a[4] !== '.CARTESIAN.' || !at) ? num(by) * (/CIRCLE|ELLIPSE/.test(on) ? angle() : 1) : at && c ? c.find(point(at)) : 0;
				}) as [number, number];
				if (!c) return c;
				return a[3] === '.F.' ? back(part(c, to, from)) : part(c, from, to);
			}
			case 'COMPOSITECURVE': case 'COMPOSITECURVEONSURFACE': case 'BOUNDARYCURVE': case 'OUTERBOUNDARYCURVE': return whole(list(a[0]).flatMap((s) => { const { args } = get(s)!, c = curve(args[2], reach), points = c && trace(c); return points ? [args[1] === '.F.' ? points.reverse() : points] : []; }));
			case 'INDEXEDPOLYCURVE': {
				// Lines and arcs through points of one list.
				const points = list(get(a[0])?.args[0]).map((p) => [num(list(p)[0]), num(list(p)[1]), num(list(p)[2])] as V3), parts = list(a[1]).map((s) => { const { type, args } = s as Thing, p = list(args[0]).map((i) => points[num(i) - 1]!); return type === 'ARCINDEX' ? arc(p[0]!, p[1]!, p[2]!) : p; });
				return parts.length ? whole(parts) : polyline(points);
			}
			default: return void warn(`curves of the type ${t.type} are left out`);
		}
	};
	return { point, aim, frame: place, curve, splineOf };
}
/** @internal The other way round. */
export const back = (c: Curve): Curve => { const lo = c.stops[0]!, hi = c.stops.at(-1)!; return curveOf((t) => c.at(lo + hi - t), c.stops.map((s) => lo + hi - s).reverse()); };
/** @internal An arc through three points. */
export const arc = (a: V3, b: V3, c: V3): V3[] => {
	const u = along(b, a, -1), v = along(c, a, -1), n = cross(u, v), nn = dot(n, n);
	if (nn < 1e-24) return [a, c];
	const o = along(along(a, cross(n, u), dot(v, v) / (2 * nn)), cross(v, n), dot(u, u) / (2 * nn)), e = ellipse(frame(o, n, along(a, o, -1)), Math.hypot(...along(a, o, -1)));
	return trace(part(e, 0, e.find(c)));
};
