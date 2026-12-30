// Rhino's files (.3dm). Smooth surfaces come as the meshes that Rhino keeps with them to draw, if it did; curves are worked out here.
import { SceneNode, type GeometryData, type MaterialData } from '../core/index.ts';
import { grown, linear, looseGeometry, makeFaces } from './faces.ts';
import type { MapKey, ModelMap, ModelMaterial, ModelMesh, ModelReader } from './load.ts';
import { place } from './pose.ts';
import { inflate } from './zip.ts';

/** A stretch of the file: `end` is where it stops, without its checksum. */
interface Chunk { readonly code: number; readonly at: number; readonly end: number; readonly value: number }
interface Held { readonly layer: number; readonly material: number; readonly color: number[] | undefined; readonly name: string; readonly shown: boolean; readonly byLayer: boolean; readonly inBlock: boolean }
const OBJECT = 0x27ffa, UUID = 0x2fffb, DATA = 0x2fffc, ANY = 0x40008000;
// What things are, by the first part of their class's id.
const MESH = '4ed7d4e4', SURFACES = ['60b5dbc5', '36f53175', '4ed7d4df', '4ed7d4de', 'a16220d3', 'c4cd5359'], SUBD = 'f09ba4d9', REF = 'f9cfb638', DEF = '26f8bff6', TEXTURE = 'd6ff106d', CLOUD = '2488f347', POINT = 'c3101a1d', LINE = '4ed7d4db', POLYLINE = '4ed7d4e6', NURBS = '4ed7d4dd', NURBS2 = '5eaf1119', ARC = 'cf33be2a', POLYCURVE = '4ed7d4e0';
const UNITS: Readonly<Record<number, number>> = { 1: 1e-6, 2: 0.001, 3: 0.01, 4: 1, 5: 1000, 6: 2.54e-8, 7: 2.54e-5, 8: 0.0254, 9: 0.3048, 10: 1609.344, 12: 1e-10, 13: 1e-9, 14: 0.1, 15: 10, 16: 100, 19: 0.9144 };

/** Rhino models (`.3dm`), for `loadModel()`: meshes, the render meshes of surfaces, solids and SubDs, curves, points and blocks, with materials and layers. Those of files saved "small", without render meshes, are cut into triangles here. */
export const rhino: ModelReader = async (file, { warn, subdivide }) => {
	const v = new DataView(file.buffer, file.byteOffset, file.byteLength), latin = new TextDecoder('latin1'), root = new SceneNode(), meshes: ModelMesh[] = [];
	if (!latin.decode(file.subarray(0, 24)).startsWith('3D Geometry File Format')) throw new Error('ather3d: not a Rhino file');
	const version = +latin.decode(file.subarray(24, 32)), wide = version >= 50;
	let at = 32;
	const u8 = (): number => file[at++]!, i32 = (): number => v.getInt32((at += 4) - 4, true), f64 = (): number => v.getFloat64((at += 8) - 8, true);
	/** How many come next, which can't be more than there is room for. */
	const some = (n: number, size: number): number => { if (n < 0 || at + n * size > file.length) throw new Error('ather3d: this Rhino file has a part that can\'t be read'); return n; };
	const doubles = (n: number): number[] => Array.from({ length: some(n, 8) }, f64), rgb = (): number[] => { const c = [u8(), u8(), u8(), u8()]; return [...c.slice(0, 3).map((x) => linear(x / 255)), 1 - c[3]! / 255]; };
	const uuid = (): string => { const h = (n: number): string => n.toString(16).padStart(2, '0'), b = [...file.subarray(at, (at += 16))].map(h); return `${b[3]}${b[2]}${b[1]}${b[0]}${b.slice(4).join('')}`; };
	const string = (): string => { const n = i32(); if (n <= 0 || at + n * 2 > file.length) return ''; const out = new TextDecoder('utf-16le').decode(file.subarray(at, at + n * 2 - 2)); at += n * 2; return out; };
	const chunk = (): Chunk => {
		const code = v.getUint32(at, true), long = wide ? Number(v.getBigInt64(at + 4, true)) : v.getInt32(at + 4, true), start = at + (wide ? 12 : 8), short = code >= 0x80000000;
		at = short ? start : Math.max(start, start + long);
		return { code, at: start, end: short ? start : at - (code & 0x8000 ? 4 : 0), value: long };
	};
	const chunksIn = (from: number, end: number): Chunk[] => { const out: Chunk[] = [], step = wide ? 12 : 8; for (at = from; at + step <= end; ) { const c = chunk(); if (c.end > end || c.end < c.at) break; out.push(c); } return out; };
	/** An object: its class, and where its data is. */
	const thing = (c: Chunk): { kind: string; at: number; end: number } | undefined => {
		const after = at, parts = chunksIn(c.at, c.end), id = parts.find((p) => p.code === UUID), data = parts.find((p) => p.code === DATA);
		if (!id || !data) return void (at = after);
		at = id.at;
		const kind = uuid().slice(0, 8);
		// On to what comes after it.
		at = after;
		return { kind, at: data.at, end: data.end };
	};
	/** Objects of a class within others, wherever they are: how solids keep their meshes, and curves their parts. */
	const within = (from: number, end: number, kinds: readonly string[]): { kind: string; at: number; end: number }[] => {
		const out: { kind: string; at: number; end: number }[] = [], step = wide ? 12 : 8;
		for (let i = from; i < end - 40; i++) {
			if (file[i] !== 0xfa || file[i + 1] !== 0x7f || file[i + 2] !== 2 || file[i + 3] !== 0 || v.getUint32(i + step, true) !== UUID) continue;
			at = i;
			const c = chunk(), found = c.end <= end ? thing(c) : undefined;
			if (found && kinds.includes(found.kind)) out.push(found), (i = c.end - 1);
		}
		return out;
	};
	const buffer = async (): Promise<Uint8Array> => {
		const size = v.getUint32((at += 4) - 4, true);
		if (!size) return new Uint8Array(0);
		at += 4;
		if (!u8()) return file.slice(at, (at += size));
		const c = chunk(), out = await inflate(file.subarray(c.at, c.end), 'deflate');
		return out;
	};
	const meshOf = async (from: number): Promise<GeometryData | undefined> => {
		at = from;
		const major = u8() >> 4, count = i32(), faces = some(i32(), 1), skip = (): void => { if (u8()) chunk(); };
		if (count <= 0 || faces <= 0) return undefined;
		at += 80 + 64 + 4;
		for (let i = 0; i < 5; i++) skip();
		const size = i32(), corners: number[] = [], sizes: number[] = [];
		for (let f = 0; f < faces; f++) {
			const [a, b, c, d] = Array.from({ length: 4 }, () => (size === 1 ? u8() : size === 2 ? v.getUint16((at += 2) - 2, true) : i32())) as [number, number, number, number];
			c === d ? corners.push(a, b, c) : corners.push(a, b, c, d);
			sizes.push(c === d ? 3 : 4);
		}
		if (major < 3) return void warn('meshes of Rhino 2 and before are left out');
		const floats = async (): Promise<Float32Array> => { const b = await buffer(); return new Float32Array(b.buffer, b.byteOffset, b.length >> 2); }, points = await floats(), normals = await floats(), uvs = await floats(), curves = await buffer(), colors = await buffer();
		void curves;
		return makeFaces({ points, corners, sizes, normals: normals.length === count * 3 ? { data: normals, size: 3 } : undefined, uvs: uvs.length === count * 2 ? [{ data: uvs, size: 2 }] : [], colors: colors.length === count * 4 ? { data: Float32Array.from(colors, (x, i) => (i % 4 < 3 ? linear(x / 255) : 1 - x / 255)), size: 4 } : undefined })[0]?.geometry;
	};
	const curveOf = async ({ kind, at: from, end }: { kind: string; at: number; end: number }): Promise<number[][]> => {
		at = from + 1;
		if (kind === LINE) return [doubles(6)];
		if (kind === POLYLINE) return [doubles(i32() * 3)];
		if (kind === ARC) {
			const plane = doubles(16), r = f64(), [from2, to] = (at += 72, doubles(2)) as [number, number], n = Math.max(1, Math.ceil((Math.abs(to - from2) / Math.PI) * 32));
			return [Array.from({ length: n + 1 }, (_, i) => { const a = from2 + ((to - from2) * i) / n; return [0, 1, 2].map((k) => plane[k]! + r * (Math.cos(a) * plane[3 + k]! + Math.sin(a) * plane[6 + k]!)); }).flat()];
		}
		if (kind === NURBS || kind === NURBS2) {
			const size = i32(), weighed = i32(), order = i32(), count = i32();
			at += 8 + 48;
			const knots = doubles(i32()), n = size + +!!weighed, own = doubles(i32() * n), points = Array.from({ length: count }, (_, i) => [...[0, 1, 2].map((k) => (k < size ? own[i * n + k]! : 0)), weighed ? own[i * n + size]! : 1]).flat();
			// Rhino leaves out the first and last knots, which count for nothing.
			return [Array.from((await import('./nurbs.ts')).alongCurve(points, order - 1, [knots[0]!, ...knots, knots.at(-1)!]))];
		}
		const parts: number[][] = [];
		for (const p of within(from, end, [LINE, POLYLINE, ARC, NURBS, NURBS2])) parts.push(...(await curveOf(p)));
		return parts;
	};

	const tables = new Map(chunksIn(32, file.length).map((c) => [c.code, c])), records = (table: number, code: number): { kind: string; at: number; end: number }[] => { const t = tables.get(table); return t ? chunksIn(t.at, t.end).filter((c) => c.code === code).flatMap((c) => chunksIn(c.at, c.end).filter((o) => o.code === OBJECT).slice(0, 1)).flatMap((o) => thing(o) ?? []) : []; };
	/** Versions 6 and later keep what all things have (their id, index and name) in a part of its own. */
	const about = (): { id: string; index: number; name: string } => {
		const c = chunk(), after = at;
		at = c.at + (c.code === ANY ? 8 : 9);
		// Told ahead what there is, or one by one.
		const flags = c.code === ANY ? i32() : -1, is = (bit: number): boolean => (flags < 0 ? !!u8() : !!(flags & bit)), id = is(1) ? uuid() : '';
		if (flags >= 0 && flags & 2) at += 16;
		const index = is(4) ? i32() : -1, name = is(8) ? string() : '';
		at = after;
		return { id, index, name };
	};
	const materials = new Map<number, ModelMaterial>();
	for (const { at: from, end } of records(0x10000010, 0x20008040)) {
		at = from;
		let index: number, name = 'material';
		if (v.getUint32(at, true) === ANY) (at = chunk().at + 8), ({ index, name } = about()), (at += 16);
		else if (u8() >> 4 > 1) (at = chunk().at + 8 + 16), (index = i32()), (name = string()), (at += 16);
		else index = i32();
		at += 4;
		const [r, g, b] = rgb() as [number, number, number], glow = rgb().slice(0, 3) as [number, number, number];
		at += 12;
		const [, , shine, clear] = doubles(4) as [number, number, number, number], maps: Partial<Record<MapKey, ModelMap>> = {}, data: { -readonly [K in keyof MaterialData]?: MaterialData[K] } = { baseColor: [r, g, b, 1 - clear], roughness: Math.sqrt(2 / ((shine / 255) * 128 + 2)), doubleSided: true };
		if (clear > 0) data.alphaMode = 'blend';
		if (glow.some((x) => x)) data.emissiveFactor = glow;
		for (const t of within(at, end, [TEXTURE])) {
			// Its picture's name, whether it is on, and what it is for.
			for (let i = t.at; i < t.end - 8; i++) {
				const n = v.getInt32(i, true);
				if (n < 5 || n > 1000 || i + 4 + n * 2 > t.end) continue;
				at = i;
				const path = string();
				if (!/\.(png|jpe?g|webp|bmp|gif|tga|tiff?|avif)$/i.test(path)) continue;
				const on = u8(), key = ({ 1: 'baseColorTexture', 2: 'bumpTexture', 3: 'alphaTexture' } as const)[i32()];
				if (on && key) maps[key] = { file: path };
				break;
			}
		}
		if (maps.baseColorTexture) data.baseColor = [1, 1, 1, 1 - clear];
		materials.set(index, { name: name || 'material', data, maps });
	}
	const layers = new Map<number, { name: string; material: number; color: number[]; hidden: boolean }>();
	for (const { at: from } of records(0x10000011, 0x20008050)) {
		at = from + 1;
		const mode = i32(), index = i32(), material = (i32(), i32()), color = (i32(), rgb());
		at += 4 + 16;
		layers.set(index, { name: string(), material, color, hidden: mode === 1 && !u8() });
	}
	const unit = [...chunksIn(tables.get(0x10000015)?.at ?? 0, tables.get(0x10000015)?.end ?? 0)].find((c) => c.code === 0x20008031), meters = unit ? ((at = unit.at + 4), UNITS[i32()] ?? 1) : 1;

	const looks = new Map<string, ModelMaterial>(), lookOf = ({ layer, material, color, byLayer }: Held, drawn: boolean): ModelMaterial => {
		const on = layers.get(layer), own = materials.get(byLayer ? on?.material ?? -1 : material), c = color ?? on?.color ?? [0.8, 0.8, 0.8, 1];
		if (own && !drawn) return own;
		const key = c.join();
		let look = looks.get(key);
		if (!look) looks.set(key, (look = { name: on?.name ?? 'plain', data: { baseColor: [c[0]!, c[1]!, c[2]!, 1], roughness: 0.6, doubleSided: true } }));
		return look;
	};
	/** What the file says of an object besides its shape. */
	const heldOf = (c: Chunk | undefined): Held & { id: string } => {
		if (!c) return { id: '', layer: 0, material: -1, color: undefined, name: '', shown: true, byLayer: true, inBlock: false };
		at = c.at;
		const major = u8() >> 4, id = uuid(), layer = i32();
		let material = -1, color: number[] | undefined, name = '', shown = true, from = 0, byLayer = true, mode = 0;
		if (major < 2) (material = i32()), (color = rgb()), (at += 24), (mode = u8() & 15), (from = u8()), at++, (byLayer = u8() !== 1), (name = string());
		else for (let item = u8(), last = 0; item > last && item < 20 && at < c.end; last = item, item = u8()) {
			if (item === 1) name = string();
			else if (item === 2) string();
			else if (item === 3) at += 4;
			else if (item === 4) material = i32();
			else if (item === 5) chunk();
			else if (item === 6) color = rgb();
			else if (item === 7) at += 4;
			else if (item === 8) at += 8;
			else if (item === 9) at++;
			else if (item === 10) at += 4;
			else if (item === 11) shown = !!u8();
			else if (item === 12) mode = u8() & 15;
			else if (item === 13) from = u8();
			else if (item === 16) byLayer = u8() !== 1;
			else if (item === 18) at += 4 * i32();
			else at++;
		}
		return { id, layer, material, color: from === 1 ? color : undefined, name, shown: shown && mode !== 1, byLayer, inBlock: mode === 3 };
	};
	interface Entry { readonly kind: string; readonly at: number; readonly end: number; readonly held: Held & { id: string }; made?: { geometry: GeometryData; drawn: boolean }[] }
	const entries: Entry[] = [], byId = new Map<string, Entry>();
	for (const record of tables.has(0x10000013) ? chunksIn(tables.get(0x10000013)!.at, tables.get(0x10000013)!.end) : []) {
		if (record.code !== 0x20008070) continue;
		const parts = chunksIn(record.at, record.end), object = parts.find((p) => p.code === OBJECT), own = object && thing(object);
		if (!own) continue;
		const entry = { ...own, held: heldOf(parts.find((p) => p.code === 0x2008072)) };
		entries.push(entry), byId.set(entry.held.id, entry);
	}
	const blocks = new Map<string, { name: string; ids: string[] }>();
	for (const { kind, at: from } of records(0x10000021, 0x20008076)) {
		if (kind !== DEF) continue;
		at = from;
		let id: string, name = '';
		const later = v.getUint32(at, true) === ANY;
		if (later) (at = chunk().at + 8), ({ id, name } = about()), (at += 4), chunk(), string(), string(), string(), at += 48, u8();
		else at++, (id = uuid());
		blocks.set(id, { ids: Array.from({ length: some(i32(), 16) }, uuid), name: name || (later ? '' : string()) });
	}
	const shapesOf = async (e: Entry): Promise<{ geometry: GeometryData; drawn: boolean }[]> => {
		const out: { geometry: GeometryData; drawn: boolean }[] = [];
		if (e.kind === POINT || e.kind === CLOUD) { at = e.at + 1; out.push({ geometry: looseGeometry('points', new Float32Array(doubles(e.kind === CLOUD ? i32() * 3 : 3))), drawn: true }); }
		else if ([LINE, POLYLINE, ARC, NURBS, NURBS2, POLYCURVE].includes(e.kind)) {
			const lines = await curveOf(e), all = lines.flat(), pairs: number[] = [];
			let first = 0;
			for (const l of lines) { for (let i = 1; i < l.length / 3; i++) pairs.push(first + i - 1, first + i); first += l.length / 3; }
			if (pairs.length) out.push({ geometry: looseGeometry('lines', new Float32Array(all), undefined, pairs), drawn: true });
		} else for (const m of e.kind === MESH ? [e] : within(e.at, e.end, [MESH])) { const geometry = await meshOf(m.at); if (geometry) out.push({ geometry, drawn: false }); }
		if (!out.length && SURFACES.includes(e.kind)) {
			const solid = (await import('./rhino-solids.ts')).solidOf(e, { go: (to) => void (at = to), u8, i32, doubles, chunk, object: () => thing(chunk()) }), geometry = solid && grown(solid);
			if (geometry) out.push({ geometry, drawn: false });
		}
		if (!out.length && e.kind === SUBD) {
			const geometry = (await import('./rhino-subd.ts')).subdOf(e.at, { go: (to) => void (at = to), skip: (n) => void (at += n), u8, i32, doubles, chunk }, version >= 70, Math.min(4, subdivide), makeFaces);
			if (geometry) out.push({ geometry, drawn: false });
		}
		if (!out.length) warn(/^(74198302|f06fc243|57652)/.test(e.kind) ? 'texts and dimensions in the Rhino file are left out' : 'some objects in the Rhino file have no mesh to show: it was saved without render meshes, or they are of a kind that can\'t be read');
		return out;
	};
	const show = async (e: Entry, parent: SceneNode, depth = 0): Promise<void> => {
		if (!e.held.shown || layers.get(e.held.layer)?.hidden || depth > 16) return;
		if (e.kind === REF) {
			at = e.at + 1;
			const block = blocks.get(uuid()), m = doubles(16), node = place(new SceneNode({ name: e.held.name || block?.name || '' }), m.map((_, i) => m[(i % 4) * 4 + (i >> 2)]!));
			parent.add(node);
			for (const id of block?.ids ?? []) { const to = byId.get(id); if (to) await show(to, node, depth + 1); }
			return;
		}
		for (const { geometry, drawn } of (e.made ??= await shapesOf(e))) {
			const node = new SceneNode({ name: e.held.name }), look = lookOf(e.held, drawn);
			parent.add(node);
			meshes.push({ node, geometry, material: geometry.colors ? undefined : look });
		}
	};
	for (const e of entries) if (!e.held.inBlock) await show(e, root);
	return { root, meshes, up: 'z', meters };
};
