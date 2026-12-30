// Solids of IGES files made of ready ones: blocks, cylinders, balls…, joined, cut and shared. Loaded on demand.
import { carve, type Solid } from './csg.ts';
import { along, cross, dot, frame, out, TAU, trace, unit, type Curve, type V3 } from './curves.ts';
import { sweep, type Way } from './sweeps.ts';
export { shade } from './sweeps.ts';

/** What of the file's reader this takes: `v` are a thing's values, `move` where it is put. */
export interface IgesSource {
	get(id: number): { readonly is: number; readonly form: number; readonly v: readonly (number | string)[]; readonly move: number } | undefined;
	curve(id: number): Curve | undefined;
	move(id: number): Way | undefined;
	warn(message: string): void;
}

/** Whether the boxes around two solids touch. */
const meets = (a: Solid, b: Solid): boolean => { const box = ({ points }: Solid): number[][] => [0, 1, 2].map((k) => points.reduce(([lo, hi], p) => [Math.min(lo!, p[k]!), Math.max(hi!, p[k]!)], [Infinity, -Infinity])), [p, q] = [box(a), box(b)]; return p.every(([lo, hi], k) => lo! <= q[k]![1]! && hi! >= q[k]![0]!); };

/** @internal The parts of a solid; those of one may lie in each other. */
export function solidsOf(id: number, file: IgesSource, depth = 0): Solid[] {
	const e = file.get(id);
	if (!e || depth > 30) return [];
	const n = (i: number): number => +(e.v[i] ?? 0) || 0, three = (i: number, or: V3 = [0, 0, 0]): V3 => { const p: V3 = [n(i), n(i + 1), n(i + 2)]; return p.some((x) => x) ? p : or; }, next = (to: number): Solid[] => solidsOf(to, file, depth + 1);
	/** An outline turned around an axis. */
	const turn = (line: readonly V3[], o: V3, z: V3, share = 1, last: Way = (p) => p): Solid[] => {
		const steps = Math.max(3, Math.ceil(share * 48)), full = share > 0.9999;
		return [sweep([[[...line]]], Array.from({ length: steps + +!full }, (_, i): Way => { const r = (share * TAU * i) / steps; return (p) => { const d = along(p, o, -1), up = dot(d, z), flat = along(d, z, -up); return last(along(along(along(o, z, up), flat, Math.cos(r)), cross(z, flat), Math.sin(r))); }; }), full)];
	};
	/** One around Z, by how far out and how high each corner of its outline is; then put in its place. */
	const round = (line: readonly (readonly [far: number, high: number])[], at: number, axis: V3 = three(at + 3, [0, 0, 1]), side?: V3, wide: V3 = [1, 1, 1]): Solid[] => { const f = frame(three(at), axis, side); return turn(line.map(([r, h]) => [r, 0, h]), [0, 0, 0], [0, 0, 1], 1, ([x, y, z]) => out(f, x * wide[0], y * wide[1], z * wide[2])); };
	const arc = (from: number, to: number, r = 1, far = 0): [number, number][] => Array.from({ length: far ? 49 : 25 }, (_, i) => { const a = from + ((to - from) * i) / (far ? 48 : 24); return [i % 24 || far ? far + r * Math.cos(a) : 0, r * Math.sin(a)]; }), upright = Math.PI / 2;
	const pull = (line: readonly V3[], way: V3): Solid[] => [sweep([[[...line]]], [(p) => p, (p) => along(p, way, 1)])], outline = (): V3[] => { const c = file.curve(n(0)); return c ? trace(c) : []; };
	const made = ((): Solid[] => {
		switch (e.is) {
			case 150: case 152: {
				const wedge = +(e.is === 152), f = frame(three(3 + wedge), three(9 + wedge, [0, 0, 1]), three(6 + wedge, [1, 0, 0])), [x, y] = [n(0), n(1)];
				return pull(([[0, 0], [x, 0], [wedge ? n(3) : x, y], [0, y]] as const).filter(([a, b], i) => i < 2 || a || !b || i === 3).map(([a, b]) => out(f, a, b, 0)), along([0, 0, 0], f.z, n(2)));
			}
			case 154: return round([[0, 0], [n(1), 0], [n(1), n(0)], [0, n(0)]], 2);
			case 156: return round([[0, 0], [n(1), 0], [n(2), n(0)], [0, n(0)]], 3);
			case 158: return round(arc(-upright, upright, n(0)), 1, [0, 0, 1]);
			case 160: return round(arc(0, TAU, n(1), n(0)).slice(1), 2);
			case 162: {
				const line = outline(), o = three(2), z = unit(three(5, [0, 0, 1])), on = (p: V3): V3 => along(o, z, dot(along(p, o, -1), z));
				// An open one goes on to the axis.
				return line.length ? turn(e.form ? line.slice(1) : [on(line[0]!), ...line, on(line.at(-1)!)], o, z, n(1) || 1) : [];
			}
			case 164: return pull(outline().slice(1), along([0, 0, 0], unit(three(2, [0, 0, 1])), n(1)));
			case 168: return round(arc(-upright, upright), 3, three(9, [0, 0, 1]), three(6, [1, 0, 0]), three(0));
			case 180: {
				// What to join comes first, then how.
				const kept: Solid[][] = [];
				for (let i = 1; i <= n(0); i++) {
					const how = n(i);
					if (how < 0) { kept.push(next(-how)); continue; }
					const b = kept.pop() ?? [], a = kept.pop() ?? [];
					kept.push(how === 1 ? b.reduce((all, t) => { const near = all.filter((s) => meets(s, t)); return [...all.filter((s) => !near.includes(s)), near.reduce((one, s) => carve(s, one, false, true), t)]; }, a) : (how === 2 ? a.flatMap((s) => b.map((t) => carve(s, t, true))) : a.map((s) => b.reduce((left, t) => (left.tris.length ? carve(left, t) : left), s))).filter((s) => s.tris.length));
				}
				return kept[0] ?? [];
			}
			case 430: return next(n(0));
			default: return file.warn(`solids of the IGES type ${e.is} are left out`), [];
		}
	})(), to = file.move(e.move);
	return to ? made.map((s) => ({ points: s.points.map((p) => to(p as V3)), tris: s.tris })) : made;
}
