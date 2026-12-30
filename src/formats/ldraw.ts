// LDraw: brick models, as LDraw's own library, LeoCAD, Studio and MLCad save them.
import { SceneNode, type GeometryData, type MaterialData } from '../core/index.ts';
import { linear, looseGeometry, makeFaces } from './faces.ts';
import type { ModelMaterial, ModelMesh, ModelReader } from './load.ts';
import { place } from './pose.ts';

interface Row { readonly kind: number; readonly color: number; readonly n: readonly number[]; readonly file: string; readonly invert: boolean; readonly clockwise: boolean }
interface File { readonly rows: Row[]; readonly part: boolean; sure: boolean }
/** Faces and edges of a part, in it's own place: 16 is the color it is given, 24 that color's edge. */
interface Built { readonly geometry: GeometryData; readonly color: number; readonly sure: boolean }

/** LDraw models (`.ldr`, `.mpd`, `.dat`), for `loadModel()`. Parts that the file doesn't hold are looked up next to it, in `parts/`, `p/` and `models/`, so a `loadUri` can take them from a library. */
export const ldraw: ModelReader = async (file, { read, warn }) => {
	const files = new Map<string, File | null>(), colors = new Map<number, { name: string; data: Partial<MaterialData>; edge: number[] }>(), clean = (name: string): string => name.trim().toLowerCase().replace(/\\/g, '/');
	const hex = (text: string): number[] => [1, 3, 5].map((i) => linear(parseInt(text.slice(i, i + 2), 16) / 255));
	const parse = (text: string, name: string): File => {
		let to: File = { rows: [], part: /\.dat$/.test(name), sure: false }, invert = false, clockwise = false;
		const first = to;
		let named = false;
		for (const line of text.split(/\r?\n/)) {
			const w = line.trim().split(/\s+/), kind = +w[0]!;
			if (kind === 0) {
				if (w[1] === 'FILE') {
					const own = clean(line.replace(/^\s*0\s+FILE\s+/, ''));
					if (named || to.rows.length) to = { rows: [], part: /\.dat$/.test(own), sure: false };
					(named = true), (clockwise = invert = false);
					if (!files.get(own)) files.set(own, to);
				} else if (w[1] === '!COLOUR') {
					const get = (key: string): string | undefined => { const i = w.indexOf(key); return i < 0 ? undefined : w[i + 1]; }, alpha = +(get('ALPHA') ?? 255) / 255, [r, g, b] = hex(get('VALUE')!) as [number, number, number], glow = +(get('LUMINANCE') ?? 0) / 255, metal = /CHROME|METAL/.test(line), edge = get('EDGE')!;
					colors.set(+get('CODE')!, { name: w[2]!, edge: edge[0] === '#' ? hex(edge) : colors.get(+edge)?.edge ?? [0, 0, 0], data: { baseColor: [r, g, b, alpha], roughness: w.includes('CHROME') ? 0.05 : w.includes('RUBBER') ? 0.9 : metal ? 0.35 : 0.3, metallic: metal ? 1 : w.includes('PEARLESCENT') ? 0.4 : 0, ...(alpha < 1 ? { alphaMode: 'blend' as const } : {}), ...(glow ? { emissiveFactor: [r * glow, g * glow, b * glow] as [number, number, number] } : {}) } });
				} else if (w[1] === 'BFC') {
					if (w.includes('CERTIFY')) to.sure = true;
					if (w.includes('CW')) clockwise = true;
					else if (w.includes('CCW')) clockwise = false;
					if (w.includes('INVERTNEXT')) invert = true;
				}
			} else if (kind >= 1 && kind <= 5) {
				const at = kind === 1 ? 12 : 3 * Math.min(kind, 4);
				to.rows.push({ kind, color: +w[1]!, n: w.slice(2, 2 + at).map(Number), file: kind === 1 ? clean(line.trim().split(/\s+/).slice(14).join(' ')) : '', invert, clockwise });
				invert = false;
			}
		}
		return first;
	};
	const main = parse(new TextDecoder().decode(file), '');
	const seen = new Set<File>(), gather = async (from: File): Promise<void> => {
		if (seen.has(from)) return;
		seen.add(from);
		await Promise.all([...new Set(from.rows.map((r) => r.file).filter(Boolean))].map(async (name) => {
			if (!files.has(name)) {
				// Held while it is on its way.
				files.set(name, null);
				for (const folder of ['parts/', 'p/', '', 'models/']) {
					const text = await read(folder + name).then((b) => new TextDecoder().decode(b), () => undefined);
					if (text !== undefined && !/^\s*<(!doctype|html)/i.test(text)) { files.set(name, parse(text, name)); break; }
				}
				if (!files.get(name)) warn(`the part ${name} is left out: it isn't in the file, nor next to it`);
			}
			const next = files.get(name);
			if (next) await gather(next);
		}));
	};
	await gather(main);
	if (!colors.size) await read('LDConfig.ldr').then((b) => void parse(new TextDecoder().decode(b), ''), () => {
		warn('the file has no colors of its own, and LDConfig.ldr, which tells them, isn\'t next to it: only the 16 basic ones are known');
		'05131D0055BF257A3E00838FC91A09C870A05839279BA19D6D6E5CB4D2E34B9F4A55A5AFF2705EFC97ACF2CD37FFFFFF'.match(/.{6}/g)!.forEach((c, i) => { const [r, g, b] = hex(`#${c}`) as [number, number, number]; colors.set(i, { name: `color ${i}`, edge: i ? [0.03, 0.03, 0.03] : [0.3, 0.3, 0.3], data: { baseColor: [r, g, b, 1], roughness: 0.3, metallic: 0 } }); });
	});

	// Matrices here are 3 rows of 4, as x' = a·x + b·y + c·z + tx.
	const matrixOf = ([x, y, z, a, b, c, d, e, f, g, h, i]: readonly number[]): number[] => [a!, b!, c!, x!, d!, e!, f!, y!, g!, h!, i!, z!];
	const times = (m: number[], n: number[]): number[] => m.map((_, i) => { const r = i - (i % 4), c = i % 4; return m[r]! * n[c]! + m[r + 1]! * n[c + 4]! + m[r + 2]! * n[c + 8]! + (c === 3 ? m[r + 3]! : 0); });
	const turned = ([a, b, c, , d, e, f, , g, h, i]: number[]): number => a! * (e! * i! - f! * h!) - b! * (d! * i! - f! * g!) + c! * (d! * h! - e! * g!);
	const built = new Map<File, Built[]>();
	const partOf = (part: File): Built[] => {
		let out = built.get(part);
		if (out) return out;
		const points: number[] = [], ids = new Map<string, number>(), corners: number[] = [], sizes: number[] = [], paint: number[] = [], safe: boolean[] = [], soft = new Set<string>(), hard = new Set<string>(), lines = new Map<number, number[]>();
		const id = (m: number[], n: readonly number[], o: number): number => {
			const p = [0, 1, 2].map((r) => m[r * 4]! * n[o]! + m[r * 4 + 1]! * n[o + 1]! + m[r * 4 + 2]! * n[o + 2]! + m[r * 4 + 3]!), key = p.map((x) => Math.round(x * 200)).join();
			let i = ids.get(key);
			if (i === undefined) ids.set(key, (i = points.length / 3)), points.push(...p);
			return i;
		};
		const pair = (a: number, b: number): string => (a < b ? `${a} ${b}` : `${b} ${a}`);
		const add = ({ rows, sure }: File, m: number[], color: number, flip: boolean, certain: boolean, depth: number): void => {
			const back = turned(m) < 0 !== flip;
			for (const r of rows) {
				const own = r.color === 16 ? color : r.color === 24 ? (color === 16 ? 24 : -1 - color) : r.color;
				if (r.kind === 1) { const to = files.get(r.file); if (to && depth < 32) add(to, times(m, matrixOf(r.n)), own, flip !== r.invert, certain && sure, depth + 1); continue; }
				const p = Array.from({ length: r.n.length / 3 }, (_, i) => id(m, r.n, i * 3));
				if (r.kind === 2) { hard.add(pair(p[0]!, p[1]!)); let to = lines.get(own); if (!to) lines.set(own, (to = [])); to.push(p[0]!, p[1]!); }
				else if (r.kind === 5) soft.add(pair(p[0]!, p[1]!));
				else {
					const face = p.filter((q, i) => p.indexOf(q) === i);
					if (face.length < 3) continue;
					if (r.clockwise !== back) face.reverse();
					corners.push(...face), sizes.push(face.length), paint.push(own), safe.push(certain && sure);
				}
			}
		};
		add(part, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], 16, false, true, 0);
		// Faces round off into one another across the edges that the part marks as round: those that share a point by way of such edges share a normal there.
		const starts = sizes.map(((sum) => (n: number) => (sum += n) - n)(0)), over = new Map<string, number[]>(), up = corners.map((_, i) => i), top = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]!]!; return i; }, flat: number[][] = [];
		sizes.forEach((n, f) => {
			const at = (i: number): number => corners[starts[f]! + (i % n)]! * 3, normal = [0, 0, 0];
			for (let i = 0; i < n; i++) {
				for (let k = 0; k < 3; k++) normal[k]! += (points[at(i) + ((k + 1) % 3)]! - points[at(i + 1) + ((k + 1) % 3)]!) * (points[at(i) + ((k + 2) % 3)]! + points[at(i + 1) + ((k + 2) % 3)]!);
				const a = at(i) / 3, b = at(i + 1) / 3, key = pair(a, b), c = starts[f]! + i, d = starts[f]! + ((i + 1) % n), ends = a < b ? [c, d] : [d, c], other = over.get(key);
				if (!soft.has(key) || hard.has(key)) continue;
				if (other) ends.forEach((e, k) => (up[top(e)] = top(other[k]!)));
				else over.set(key, ends);
			}
			flat.push(normal);
		});
		const normals = new Float32Array(corners.length * 3);
		sizes.forEach((n, f) => { for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) normals[top(starts[f]! + i) * 3 + k]! += flat[f]![k]!; });
		const kinds = [...new Set(paint.map((c, f) => `${c} ${safe[f]}`))];
		out = sizes.length ? makeFaces({ points, corners, sizes, normals: { data: normals, size: 3, at: top }, group: (f) => kinds.indexOf(`${paint[f]} ${safe[f]}`) }).map(({ group, geometry }) => ({ geometry, color: +kinds[group]!.split(' ')[0]!, sure: kinds[group]!.endsWith('true') })) : [];
		for (const [color, at] of lines) out.push({ geometry: looseGeometry('lines', Float32Array.from(at.flatMap((p) => points.slice(p * 3, p * 3 + 3)))), color, sure: true });
		built.set(part, out);
		return out;
	};
	const looks = new Map<string, ModelMaterial>(), lookOf = (code: number, sides: boolean, edge: boolean): ModelMaterial => {
		const key = `${code} ${sides} ${edge}`;
		let look = looks.get(key);
		if (look) return look;
		// Codes from 0x2000000 on are the color itself.
		const known = colors.get(code), own = code >= 0x2000000 ? hex(`#${(code & 0xffffff).toString(16).padStart(6, '0')}`) : undefined, [r, g, b] = (edge ? known?.edge ?? [0.03, 0.03, 0.03] : own ?? [0.5, 0.5, 0.5]) as [number, number, number];
		looks.set(key, (look = { name: known?.name ?? `color ${code}`, data: { roughness: 0.3, baseColor: [r, g, b, 1], ...(edge ? {} : known?.data), ...(sides ? { doubleSided: true } : {}) } }));
		return look;
	};
	const root = new SceneNode(), upright = new SceneNode({ quaternion: [1, 0, 0, 0] }), meshes: ModelMesh[] = [];
	root.add(upright);
	const show = (from: File, parent: SceneNode, color: number, depth = 0): void => {
		if (from.part || from.rows.some((r) => r.kind > 1)) {
			for (const { geometry, color: own, sure } of partOf(from)) {
				const node = new SceneNode(), edge = own === 24 || own < 0;
				parent.add(node);
				meshes.push({ node, geometry, material: lookOf(own === 16 || own === 24 ? color : own < 0 ? -1 - own : own, !sure, edge) });
			}
			return;
		}
		for (const r of from.rows) {
			const to = files.get(r.file);
			if (!to || depth > 32) continue;
			const [a, b, c, x, d, e, f, y, g, h, i, z] = matrixOf(r.n), node = place(new SceneNode({ name: r.file }), [a!, d!, g!, 0, b!, e!, h!, 0, c!, f!, i!, 0, x!, y!, z!, 1]);
			parent.add(node);
			show(to, node, r.color === 16 ? color : r.color, depth + 1);
		}
	};
	show(main, upright, 7);
	// Its unit is a fiftieth of a stud's grid: 0.4 mm.
	return { root, meshes, meters: 0.0004 };
};
