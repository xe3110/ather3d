// The faces of STEP and IFC files that are exact: of planes, cylinders, splines… For IFC loaded on demand.
import { cone, plane, pulled, sphere, splineSurface, spun, surfaceOf, torus, type Face, type Surface } from './brep.ts';
import { along, cross, dot, edgeOf, frame, strays, unit, type Curve, type V3 } from './curves.ts';
import { evenly, repeat, type Exact } from './exact.ts';
import { list, num, type Things, type Value } from './part21.ts';

/** Which way the biggest loop faces. */
const around = (loops: readonly (readonly V3[])[]): V3 => {
	let best: V3 = [0, 0, 0];
	for (const l of loops) { const n = l.reduce<V3>((sum, p, i) => along(sum, cross(along(p, l[0]!, -1), along(l[(i + 1) % l.length]!, l[0]!, -1)), 1), [0, 0, 0]); if (dot(n, n) > dot(best, best)) best = n; }
	return best;
};
/** @internal The faces of a shell or face set, with what tells their color. */
export type Faces = (shell: Value, flip?: boolean) => { id: number; shell: number; face: Face; off: number }[];
/** @internal With what `exactShapes()` took. */
export function exactFaces({ point, aim, frame: place, curve, splineOf }: Exact, { get }: Things, n: 0 | 1, angle: () => number, warn: (message: string) => void): Faces {
	const surface = (v: Value, points: readonly V3[]): Surface | undefined => {
		const t = get(v), a = t?.args.slice(n) ?? [];
		if (!t) return undefined;
		const own = splineOf(t, 'SURFACE');
		if (own) {
			const rows = list(own.a[2]).map(list), w = list(own.weights).map(list), across = rows.length, down = rows[0]?.length ?? 0, du = num(own.a[0]), dv = num(own.a[1]), net: number[] = [], k = own.knots;
			for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) { const p = point(rows[i]![j]), by = num(w[i]?.[j], 1); net.push(p[0] * by, p[1] * by, p[2] * by, by); }
			return splineSurface(net, across, [du, dv], k.length ? [repeat(k[0], k[2]), repeat(k[1], k[3])] : [evenly(across, du, own.kind), evenly(down, dv, own.kind)]);
		}
		const reach = (o: V3): number => points.reduce((far, p) => Math.max(far, Math.hypot(...along(p, o, -1))), 0) * 1.01 || 1, sweep = (): Curve | undefined => {
			// A line has no end of its own: as far as the edges are.
			const c = get(a[0]);
			return curve(a[0], c?.type === 'LINE' ? reach(point(c.args[n])) : undefined);
		};
		switch (t.type) {
			case 'PLANE': return plane(place(a[0]));
			case 'CYLINDRICALSURFACE': return cone(place(a[0]), num(a[1]));
			case 'CONICALSURFACE': return cone(place(a[0]), num(a[1]), Math.tan(num(a[2]) * angle()));
			case 'SPHERICALSURFACE': return sphere(place(a[0]), num(a[1]));
			case 'TOROIDALSURFACE': case 'DEGENERATETOROIDALSURFACE': return torus(place(a[0]), num(a[1]), num(a[2]));
			case 'SURFACEOFLINEAREXTRUSION': { const c = sweep(); return c && pulled(c, aim(a[1])!, points); }
			case 'SURFACEOFREVOLUTION': { const c = sweep(), axis = get(a[1])?.args; return c && axis && spun(c, frame(point(axis[n]), aim(axis[n + 1]))); }
			case 'RECTANGULARTRIMMEDSURFACE': case 'CURVEBOUNDEDSURFACE': return surface(a[0], points);
			case 'OFFSETSURFACE': {
				const s = surface(a[0], points), by = num(a[1]);
				if (!s || !isFinite(s.ends[0][0]) || !isFinite(s.ends[1][0])) return s && points.length ? (s.arcs ? surface(a[0], points) : s) : undefined;
				const h = s.ends.map(([lo, hi]) => (hi - lo) * 1e-4) as [number, number];
				return surfaceOf((u, v2) => along(s.at(u, v2), unit(cross(along(s.at(u + h[0], v2), s.at(u - h[0], v2), -1), along(s.at(u, v2 + h[1]), s.at(u, v2 - h[1]), -1))), by), s.ends, s.pieces ?? [8, 8]);
			}
			default: return void warn(`surfaces of the type ${t.type} are left out`);
		}
	};
	const edges = new Map<number, V3[]>(), edge = (v: Value, size: number): V3[] => {
		const t = get(v)!, a = t.args.slice(n);
		let points = edges.get(t.id);
		if (points) return points;
		const [from, to] = [a[0], a[1]].map((p) => point(get(p)!.args[n])) as [V3, V3], c = get(a[2])?.type === 'LINE' ? undefined : curve(a[2]), same = a[3] !== '.F.';
		points = edgeOf(c, from, to, same, size);
		edges.set(t.id, points);
		return points;
	};
	const loop = (v: Value, size: number): V3[] => {
		const t = get(v), a = t?.args[n];
		if (t?.type === 'POLYLOOP') return list(a).map(point);
		if (t?.type !== 'EDGELOOP') return [];
		return list(a).flatMap((o) => { const { args } = get(o)!, points = edge(args[n + 2], size); return (args[n + 3] === '.F.' ? [...points].reverse() : points).slice(0, -1); });
	};
	/** The corners of a shell, to know how big it is. */
	const corners = (v: Value): V3[] => list(get(v)?.args[n]).flatMap((f) => { const own = get(f); return own?.type === 'ORIENTEDFACE' ? [] : list(own?.args[n]).flatMap((b) => { const l = get(get(b)?.args[n]); return l?.type === 'EDGELOOP' ? list(l.args[n]).map((o) => point(get(get(get(o)?.args[n + 2])?.args[n])?.args[n])) : l ? loop(get(b)!.args[n], 0) : []; }); });
	const faces = (v: Value, flip = false): { id: number; shell: number; face: Face; off: number }[] => {
		const t = get(v);
		if (!t) return [];
		if (/^ORIENTED/.test(t.type)) return faces(t.args[n + 1] ?? t.args[n], flip !== (t.args[n + 2] === '.F.'));
		const all = corners(v), size = Math.hypot(...[0, 1, 2].map((k) => all.reduce((hi, p) => Math.max(hi, p[k]!), -Infinity) - all.reduce((lo, p) => Math.min(lo, p[k]!), Infinity)));
		return list(t.args[n]).flatMap((f) => {
			let own = get(f), back = flip;
			if (own?.type === 'ORIENTEDFACE') (back = back !== (own.args[n + 2] === '.F.')), (own = get(own.args[n + 1]));
			if (!own) return [];
			const loops = list(own.args[n]).map((b) => { const { args } = get(b)!, points = loop(args[n], size); return args[n + 1] === '.F.' ? [...points].reverse() : points; }).filter((l) => l.length > 1);
			let front = true, s: Surface | undefined;
			if (own.args[n + 1] !== undefined) (front = own.args[n + 2] !== '.F.'), (s = surface(own.args[n + 1], loops.flat()));
			else if (loops[0]) s = plane(frame(loops[0][0]!, around(loops)));
			if (!s) return [];
			// Seen from behind, all goes round the other way.
			return [{ id: own.id, shell: t.id, face: { surface: s, loops: back ? loops.map((l) => [...l].reverse()) : loops, flip: front === back }, off: strays(size) }];
		});
	};
	return faces;
}
