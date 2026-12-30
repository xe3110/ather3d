// The drawing sheets of IGES files: views of the model laid out on them, and what is only written there. Loaded on demand; imports nothing.
import type { GeometryData, SceneNode } from '../core/index.ts';
import type { Shown } from './iges-hidden.ts';
import type { ModelMaterial } from './load.ts';

type V3 = [number, number, number];
interface Entry { readonly is: number; readonly form: number; readonly v: readonly (number | string)[]; readonly move: number; readonly view: number; readonly shown: boolean }
/** @internal Something to draw, and where. `words`: its faces are ink, not the sides of a thing. */
export interface Item { readonly geometry: GeometryData; readonly matrix: ArrayLike<number>; readonly material: ModelMaterial | undefined; readonly words: boolean }
/** @internal */
export interface Ink { readonly material: ModelMaterial | undefined; readonly lines: number[]; readonly faces: number[] }
/** What of the file's reader this takes. */
export interface IgesSheets {
	readonly ids: readonly number[];
	readonly sheets: readonly Entry[];
	readonly meters: number;
	readonly units: Readonly<Record<number, number>>;
	get(id: number): Entry | undefined;
	move(id: number): ((p: V3) => V3) | undefined;
	/** What some things of the file look like. */
	items(ids: readonly number[]): Item[];
	warn(message: string): void;
}

/** The lines a thing is drawn with: where it bends sharply or ends, and where it turns away from who looks. `seen` are its corners in the picture. */
const linesOf = (p: readonly V3[], seen: readonly V3[], indices: ArrayLike<number>): [V3, V3][] => {
	interface Side { a: V3; b: V3; way: V3; n: V3; front: boolean; long: number }
	const sides = new Map<string, Side>(), out: [V3, V3][] = [], less = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
	for (let i = 0; i < indices.length; i += 3) {
		const t = [indices[i]!, indices[i + 1]!, indices[i + 2]!] as const, [a, b, c] = t.map((k) => seen[k]!) as [V3, V3, V3], front = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0, n = norm(cross(less(p[t[1]]!, p[t[0]]!), less(p[t[2]]!, p[t[0]]!)));
		for (let k = 0; k < 3; k++) {
			const from = t[k]!, to = t[(k + 1) % 3]!, key = from < to ? `${from} ${to}` : `${to} ${from}`, other = sides.get(key), [a, b] = [p[from]!, p[to]!];
			if (!other) { const d = less(b, a); sides.set(key, { a, b, way: norm(d), n, front, long: Math.hypot(...d) }); }
			else { sides.delete(key); if (other.front !== front) out.push([a, b]); }
		}
	}
	// Cut and joined solids have faces in pieces, whose corners needn't meet: what lies along a piece that goes on the same way is no edge.
	const rest = [...sides.values()].filter((e) => e.long), [lo, hi] = [0, 1].map((m) => [0, 1, 2].map((k) => rest.reduce((v, e) => (m ? Math.max(v, e.a[k]!, e.b[k]!) : Math.min(v, e.a[k]!, e.b[k]!)), m ? -Infinity : Infinity))) as [number[], number[]], mid = lo.map((v, k) => (v + hi[k]!) / 2) as unknown as V3, cell = Math.hypot(...hi.map((v, k) => v - lo[k]!)) * 1e-4 || 1;
	/** Where a side's line passes the middle, in cells: the same for all sides on that line. */
	const pass = ({ a, way }: Side): V3 => { const d = less(a, mid), t = dot(d, way); return [0, 1, 2].map((k) => (d[k]! - way[k]! * t) / cell) as unknown as V3; }, lines = new Map<string, Side[]>();
	for (const e of rest) { const key = pass(e).map(Math.floor).join(), line = lines.get(key); if (line) line.push(e); else lines.set(key, [e]); }
	for (const e of rest) {
		const at = pass(e), gone: [number, number][] = [];
		for (let m = 0; m < 8; m++)
			for (const o of lines.get(at.map((v, k) => Math.floor(v) + ((m >> k) & 1 ? (v - Math.floor(v) < 0.5 ? -1 : 1) : 0)).join()) ?? []) {
				if (o.front !== e.front || dot(o.way, e.way) > -0.999 || dot(o.n, e.n) < 0.9) continue;
				const [from, to] = [dot(less(o.b, e.a), e.way) / e.long, dot(less(o.a, e.a), e.way) / e.long];
				if (from < 1 && to > 0) gone.push([from, to]);
			}
		let from = 0;
		for (const [a, b] of [...gone.sort((x, y) => x[0] - y[0]), [1, 1] as const]) { if (a > from + 1e-4) out.push([between(e.a, e.b, from), between(e.a, e.b, Math.min(1, a))]); from = Math.max(from, b); }
	}
	return out;
};

const between = (a: V3, b: V3, t: number): V3 => (t ? (t === 1 ? b : (a.map((x, k) => x + (b[k]! - x) * t) as V3)) : a);
/** From a view's own space to its plane. `eye`: how high who looks is over that, in perspective, and `far` from it. */
type Flat = ((p: V3) => V3) & { readonly eye?: number; readonly far?: number };
const norm = (a: readonly number[]): V3 => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l) as V3; }, cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/** @internal Each sheet by its name, as lines and faces of each material, flat. */
export async function sheetsOf({ ids, sheets: from, meters, units, get, move, items, warn }: IgesSheets): Promise<{ name: string; inks: Ink[] }[]> {
	const n = (e: Entry, i: number): number => +(e.v[i] ?? 0) || 0, sheets: { name: string; inks: Ink[] }[] = [], kept = new Map<number, Item[]>();
	/** The views that show a thing: none said is all of them. */
	const seen = (e: Entry): number[] | undefined => { const by = e.view ? get(e.view) : undefined; return by?.is === 402 ? Array.from({ length: n(by, 0) }, (_, i) => n(by, 2 + i * (by.form === 3 ? 1 : 5))) : by ? [e.view] : undefined; };
	const all = ids.map((id) => ({ id, to: seen(get(id)!) })), itemsFor = (view: number): Item[] => { let own = kept.get(view); if (!own) kept.set(view, (own = items(all.filter(({ to }) => (view ? to?.includes(view) : !to)).map((x) => x.id)))); return own; };
	const listed = (e: Entry | undefined, from: number): Entry[] => { const count = e ? n(e, from) : 0; return Array.from({ length: count }, (_, i) => get(n(e!, from + 1 + i))).filter((x) => x !== undefined); };
	for (const sheet of from) {
		const inks = new Map<unknown, Ink>(), step = sheet.form === 1 ? 4 : 3, count = n(sheet, 0), after = 1 + count * step, own = Array.from({ length: n(sheet, after) }, (_, i) => n(sheet, after + 1 + i)), tail = after + 1 + own.length;
		const told = listed(sheet, tail + 1 + n(sheet, tail)), said = (form: number): Entry | undefined => told.find((e) => e.is === 406 && e.form === form), unit = said(17), by = unit ? (units[n(unit, 1)] ?? meters) / meters : 1;
		/** Draws what a view has: `flat` puts it on the plane, and `lo` and `hi` are its ends. */
		const add = async (list: readonly Item[], place: (p: V3) => V3, lo: readonly number[] = [], hi: readonly number[] = [], flat: Flat = (p) => p, hides = false): Promise<void> => {
			const ready = list.map((item) => { const { geometry: g, matrix: m } = item, solid = !g.topology && !item.words, points = Array.from({ length: g.positions.length / 3 }, (_, i): V3 => { const [x, y, z] = [g.positions[i * 3]!, g.positions[i * 3 + 1]!, g.positions[i * 3 + 2]!]; return place([0, 1, 2].map((k) => m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]!) as V3); }); return { ...item, solid, points, drawn: solid ? points.map(flat) : [] }; });
			/** What is left of a line between two ends of one direction. */
			const cut = (a: V3, b: V3, ks: readonly number[]): [V3, V3] | undefined => {
				let [from, to] = [0, 1];
				for (const k of ks) for (const [edge, sign] of [[lo[k], 1], [hi[k], -1]] as const) if (edge !== undefined) { const [s, t] = [(a[k]! - edge) * sign, (b[k]! - edge) * sign] as [number, number]; if (s < 0 && t < 0) to = -1; else if (s < 0) from = Math.max(from, s / (s - t)); else if (t < 0) to = Math.min(to, s / (s - t)); }
				return from < to ? [between(a, b, from), between(a, b, to)] : undefined;
			};
			let shown: ((a: V3, b: V3) => Shown[]) | undefined;
			const faces = hides ? ready.flatMap(({ geometry: { indices }, solid, points, drawn }) => (solid ? Array.from({ length: indices.length / 3 }, (_, i) => [0, 1, 2].map((k) => indices[i * 3 + k]!)).flatMap((t) => (t.every((k) => points[k]![2] < (flat.eye ?? Infinity)) ? [t.map((k) => drawn[k]!) as [V3, V3, V3]] : [])) : [])) : [];
			if (faces.length) {
				// Lines lie on faces, which are only as exact as their triangles.
				const size = ready.reduce((m, { solid, points }) => (solid ? points.reduce((m, p) => Math.max(m, Math.hypot(p[0] - points[0]![0], p[1] - points[0]![1], p[2] - points[0]![2])), m) : m), 0), front = hi[2] === undefined || hi[2] >= (flat.eye ?? Infinity) - 1e-9 ? Infinity : flat([0, 0, hi[2]])[2] + 1e-9;
				shown = (await import('./iges-hidden.ts')).hider(faces, front, (d) => (flat.eye === undefined ? size : (size * d * d) / flat.far!) * 2e-3);
			}
			for (const { geometry: { topology, indices }, material, words, solid, points, drawn } of ready) {
				let ink = inks.get(material);
				if (!ink) inks.set(material, (ink = { material, lines: [], faces: [] }));
				if (words && !topology) { for (let i = 0; i < indices.length; i += 3) { const t = [0, 1, 2].map((k) => points[indices[i + k]!]!), on = t.map(flat); if (t.every((p) => p[2] >= (lo[2] ?? -Infinity) - 1e-9 && p[2] <= (hi[2] ?? Infinity) + 1e-9) && on.every((p) => [0, 1].every((k) => p[k]! >= (lo[k] ?? -Infinity) - 1e-9 && p[k]! <= (hi[k] ?? Infinity) + 1e-9))) for (const p of on) ink.faces.push(p[0], p[1], 0); } continue; }
				const ends = solid ? linesOf(points, drawn, indices) : Array.from({ length: indices.length >> 1 }, (_, i): [V3, V3] => [points[indices[i * 2]!]!, points[indices[i * 2 + 1]!]!]);
				for (const [from, to] of ends) {
					// Cut where the view ends: in depth first, then at its sides.
					const deep = cut(from, to, [2]), line = deep && cut(flat(deep[0]), flat(deep[1]), [0, 1]);
					if (line) for (const share of shown && !words ? shown(...line) : [[0, 1]] as const) for (const t of share) { const p = between(...line, t); ink.lines.push(p[0], p[1], 0); }
				}
			}
		};
		for (let i = 0; i < count; i++) {
			const at = n(sheet, 1 + i * step), view = get(at), [x, y, turn] = [1, 2, 3].map((k) => n(sheet, 1 + i * step + k)) as [number, number, number];
			if (view?.is !== 410) continue;
			let to = move(view.move) ?? ((p: V3): V3 => p), flat: Flat | undefined;
			const scale = (n(view, 1) || 1) / by, angle = step === 4 ? turn : 0, [c, s] = [Math.cos(angle) * scale, Math.sin(angle) * scale], lo: number[] = [], hi: number[] = [];
			if (view.form) {
				// As seen from a point: its plane, a point there, who looks, and which way is up; then how far off the picture is, and its sides.
				const three = (o: number): V3 => [n(view, o), n(view, o + 1), n(view, o + 2)], w = norm(three(2)), o = three(5), v3 = three(11), v = norm(v3.map((x, k) => x - w[k]! * dot(v3, w))), u = cross(v, w), into = (p: V3): V3 => { const d = p.map((x, k) => x - o[k]!); return [dot(d, u), dot(d, v), dot(d, w)]; }, [ex, ey, eye] = into(three(8)), far = eye - n(view, 14), how = n(view, 19);
				if (!(far > 0)) { warn('a view in perspective on a sheet of the IGES file has nobody to look at it, and is left out'); continue; }
				to = into;
				flat = Object.assign((p: V3): V3 => { const k = far / Math.max(eye - p[2], far * 1e-6); return [ex + (p[0] - ex) * k, ey + (p[1] - ey) * k, k]; }, { eye: eye - far * 1e-4, far });
				if (n(view, 16) > n(view, 15)) (lo[0] = n(view, 15)), (hi[0] = n(view, 16));
				if (n(view, 18) > n(view, 17)) (lo[1] = n(view, 17)), (hi[1] = n(view, 18));
				if (how & 1) lo[2] = n(view, 20);
				hi[2] = Math.min(how & 2 ? n(view, 21) : Infinity, flat.eye!);
			} else
			// The planes it is cut by: left, top, right, bottom, back and front.
			([[0, lo], [1, hi], [0, hi], [1, lo], [2, lo], [2, hi]] as const).forEach(([k, side], j) => { const e = get(n(view, 2 + j)), [a, b, d] = e ? [n(e, 0), n(e, 1), n(e, 2)] : [0, 0, 0], far = e ? n(e, 3) / (a * a + b * b + d * d || 1) : 0; if (e?.is === 108) side[k] = to([a * far, b * far, d * far])[k]!; });
			// Cut first, then put on the sheet.
			const before = new Map([...inks].map(([key, ink]) => [key, [ink.lines.length, ink.faces.length] as const]));
			await add([...itemsFor(0), ...itemsFor(at)], to, lo, hi, flat, true);
			for (const [key, ink] of inks) for (const [j, l] of [ink.lines, ink.faces].entries()) for (let o = before.get(key)?.[j] ?? 0; o < l.length; o += 3) { const [u, v] = [l[o]!, l[o + 1]!]; (l[o] = c * u - s * v + x), (l[o + 1] = s * u + c * v + y); }
		}
		await add(items(own), (p) => p);
		const size = said(16), title = said(15)?.v[1], name = typeof title === 'string' ? title : `${sheets.length + 1}`;
		if (size) { const [w, h] = [n(size, 1), n(size, 2)], ink = [...inks.values()][0]; ink?.lines.push(0, 0, 0, w, 0, 0, w, 0, 0, w, h, 0, w, h, 0, 0, h, 0, 0, h, 0, 0, 0, 0); }
		sheets.push({ name, inks: [...inks.values()].map((ink) => (by === 1 ? ink : { ...ink, lines: ink.lines.map((v) => v * by), faces: ink.faces.map((v) => v * by) })) });
	}
	return sheets;
}

/** @internal Puts them in the model: hidden, unless there is nothing else in it. */
export async function putSheets(file: IgesSheets, alone: boolean, node: (name: string, visible: boolean) => SceneNode, put: (node: SceneNode, ink: Ink) => void): Promise<void> {
	for (const { name, inks } of await sheetsOf(file)) { const own = node(`sheet ${name}`, alone); for (const ink of inks) put(own, ink); }
}
