// VTK: what ParaView and other tools of science save, as text or binary, in the old form (.vtk) and the new (.vtp).
import { SceneNode } from '../core/index.ts';
import { linear, looseGeometry, makeFaces, type Layer } from './faces.ts';
import type { ModelMesh, ModelReader } from './load.ts';
import { childrenOf, parseXML, type Xml } from './xml.ts';
import { inflate } from './zip.ts';

type Numbers = ArrayLike<number>;
interface Data { points: Numbers; cells: Partial<Record<'verts' | 'lines' | 'strips' | 'polys', Numbers>>; layers: Record<'point' | 'cell', { normals?: Numbers; colors?: Numbers; size?: number; uvs?: Numbers; scalars?: Numbers }> }
const TYPES: Readonly<Record<string, readonly [size: number, get: 'getInt8']>> = Object.fromEntries(([['char Int8', 1, 'getInt8'], ['unsigned_char UInt8', 1, 'getUint8'], ['short Int16', 2, 'getInt16'], ['unsigned_short UInt16', 2, 'getUint16'], ['int Int32 vtktypeint32', 4, 'getInt32'], ['unsigned_int UInt32', 4, 'getUint32'], ['float Float32', 4, 'getFloat32'], ['double Float64', 8, 'getFloat64'], ['long Int64 vtkIdType vtktypeint64', 8, 'getBigInt64'], ['unsigned_long UInt64', 8, 'getBigUint64']] as const).flatMap(([names, size, get]) => `${names} ${names.toLowerCase()}`.split(' ').map((n) => [n, [size, get as 'getInt8']])));
const numbersOf = (bytes: Uint8Array, type: string, count: number, little: boolean): Float64Array => { const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), [size, get] = TYPES[type] ?? TYPES['float']!; return Float64Array.from({ length: count }, (_, i) => Number((v[get] as (o: number, l: boolean) => number | bigint)(i * size, little))); };

const old = (file: Uint8Array): Data => {
	let at = 0;
	const text = new TextDecoder('latin1'), line = (): string | undefined => { if (at >= file.length) return undefined; const end = file.indexOf(10, at), out = text.decode(file.subarray(at, end < 0 ? file.length : end)); at = end < 0 ? file.length : end + 1; return out.trim(); };
	line(), line();
	const ascii = line()?.toUpperCase() !== 'BINARY', data: Data = { points: [], cells: {}, layers: { point: {}, cell: {} } };
	const get = (type: string, count: number): Float64Array => {
		if (!ascii) { const size = (TYPES[type] ?? TYPES['float']!)[0] * count; return numbersOf(file.subarray(at, (at += size)), type, count, false); }
		const out = new Float64Array(count);
		for (let i = 0; i < count; ) { while (file[at]! <= 32) at++; const from = at; while (file[at]! > 32) at++; if (from === at) break; out[i++] = +text.decode(file.subarray(from, at)); }
		return out;
	};
	let where: 'point' | 'cell' = 'point', count = 0;
	for (let raw = line(); raw !== undefined; raw = line()) {
		const w = raw.split(/\s+/), key = w[0]!.toUpperCase(), to = data.layers[where];
		if (key === 'DATASET' && !/^(POLYDATA|UNSTRUCTURED_GRID)$/i.test(w[1]!)) throw new Error(`ather3d: VTK files with a ${w[1]} can't be read`);
		else if (key === 'POINTS') data.points = get(w[2]!.toLowerCase(), +w[1]! * 3);
		else if (/^(VERTICES|LINES|POLYGONS|TRIANGLE_STRIPS|CELLS)$/.test(key)) {
			const name = ({ VERTICES: 'verts', LINES: 'lines', TRIANGLE_STRIPS: 'strips' } as const)[key] ?? 'polys', [a, b] = [+w[1]!, +w[2]!], mark = at, next = line() ?? '';
			// Files of version 5 have where each cell ends, then its points; older ones how many it has before them.
			if (/^OFFSETS/i.test(next)) { const ends = get(next.split(/\s+/)[1]!.toLowerCase(), a); at = file[at] === 10 ? at + 1 : at; const all = get((line() ?? '').split(/\s+/)[1]!.toLowerCase(), b); data.cells[name] = Array.from(ends).slice(1).flatMap((end, i) => [end - ends[i]!, ...all.slice(ends[i]!, end)]); }
			else (at = mark), (data.cells[name] = get('int', b));
		} else if (key === 'CELL_TYPES') {
			const kinds = get('int', +w[1]!), all = data.cells.polys ?? [], polys: number[] = [], lines: number[] = [], faces: Readonly<Record<number, readonly (readonly number[])[]>> = { 10: [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]], 12: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], 13: [[0, 1, 2], [3, 5, 4], [0, 3, 4, 1], [1, 4, 5, 2], [2, 5, 3, 0]], 14: [[0, 3, 2, 1], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]] };
			// Of solids, only the faces that no two share show.
			const outer = new Map<string, number[] | null>();
			for (let i = 0, o = 0; i < kinds.length; o += all[o]! + 1, i++) { const own = Array.from({ length: all[o]! }, (_, k) => all[o + 1 + k]!); if (faces[kinds[i]!]) for (const f of faces[kinds[i]!]!) { const face = f.map((k) => own[k]!), id = [...face].sort((a, b) => a - b).join(); outer.set(id, outer.has(id) ? null : face); } else if (kinds[i] === 3 || kinds[i] === 4) lines.push(own.length, ...own); else if (kinds[i] === 5 || kinds[i] === 7 || kinds[i] === 9) polys.push(own.length, ...own); }
			for (const face of outer.values()) if (face) polys.push(face.length, ...face);
			data.cells = { polys, lines };
			// The cells have faces of their own now, so what is told for each has no place.
			if (outer.size) data.layers.cell = {};
		} else if (key === 'POINT_DATA' || key === 'CELL_DATA') (where = key === 'POINT_DATA' ? 'point' : 'cell'), (count = +w[1]!);
		else if (key === 'NORMALS') to.normals = get(w[2]!.toLowerCase(), count * 3);
		else if (key === 'COLOR_SCALARS') { const size = +w[2]!; to.size = size; to.colors = ascii ? get('float', count * size) : get('unsigned_char', count * size).map((x) => x / 255); }
		else if (key === 'TEXTURE_COORDINATES') { const n = +w[2]!, all = get(w[3]!.toLowerCase(), count * n); to.uvs = Float64Array.from({ length: count * 2 }, (_, i) => all[(i >> 1) * n + (i & 1)] ?? 0); }
		else if (key === 'SCALARS') { const n = +(w[3] ?? 1); if (/^LOOKUP_TABLE/i.test(text.decode(file.subarray(at, at + 12)))) line(); const all = get(w[2]!.toLowerCase(), count * n); if (n === 1) to.scalars ??= all; }
		else if (key === 'VECTORS') get(w[2]!.toLowerCase(), count * 3);
		else if (key === 'TENSORS') get(w[2]!.toLowerCase(), count * 9);
		else if (key === 'LOOKUP_TABLE') get(ascii ? 'float' : 'unsigned_char', +w[2]! * 4);
		else if (key === 'FIELD') for (let i = +w[2]!; i > 0; ) { const l = line(); if (l === undefined) break; if (!l) continue; const [, parts, many, type] = l.split(/\s+/); get(type!.toLowerCase(), +parts! * +many!), i--; }
		else if (key === 'METADATA') while (line());
	}
	return data;
};

const fresh = async (file: Uint8Array): Promise<Data> => {
	// What comes after `_` is raw, and isn't XML.
	const latin = new TextDecoder('latin1').decode(file), cut = /<AppendedData[^>]*encoding="(\w+)"[^>]*>\s*_/.exec(latin), xml = parseXML(cut ? `${latin.slice(0, cut.index)}</VTKFile>` : latin), top = childrenOf(xml, 'VTKFile')[0], little = top?.attrs['byte_order'] !== 'BigEndian', head = top?.attrs['header_type'] ?? 'UInt32', packed = top?.attrs['compressor'];
	const piece = childrenOf(childrenOf(top, 'PolyData')[0], 'Piece'), data: Data = { points: [], cells: {}, layers: { point: {}, cell: {} } };
	if (!piece.length) throw new Error('ather3d: this VTK file has no PolyData, the kind that can be read');
	if (packed && packed !== 'vtkZLibDataCompressor') throw new Error(`ather3d: VTK files packed by ${packed} can't be read`);
	const bytesOf = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
	const read = async (x: Xml | undefined): Promise<Numbers> => {
		if (!x) return [];
		const type = x.attrs['type']!, size = TYPES[type]?.[0] ?? 4, wide = TYPES[head]![0];
		if (x.attrs['format'] === 'ascii') return Float64Array.from(x.text.trim().split(/\s+/).filter(Boolean), Number);
		const raw = cut?.[1] === 'raw' && x.attrs['format'] === 'appended', from = +(x.attrs['offset'] ?? 0), text = x.attrs['format'] === 'appended' ? latin.slice(cut!.index + cut![0].length + from) : x.text.replace(/\s/g, '');
		const take = (start: number, length: number, skip: number): Uint8Array => { const o = Math.ceil(skip / 3) * 4; return raw ? file.subarray(cut!.index + cut![0].length + from + start, cut!.index + cut![0].length + from + start + length) : bytesOf(text.slice(skip ? o : 0, (skip ? o : 0) + Math.ceil((start - skip + length) / 3) * 4)).subarray(start - skip, start - skip + length); };
		if (!packed) { const [n = 0] = numbersOf(take(0, wide, 0), head, 1, little); return numbersOf(take(wide, n, 0), type, Math.floor(n / size), little); }
		const [blocks = 0] = numbersOf(take(0, wide, 0), head, 1, little), ahead = (3 + blocks) * wide, sizes = numbersOf(take(0, ahead, 0), head, 3 + blocks, little).slice(3), parts: Uint8Array[] = [];
		let at = ahead;
		// The sizes are encoded apart from what they are of.
		for (const n of sizes) parts.push(await inflate(take(at, n, ahead), 'deflate')), (at += n);
		const all = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
		parts.reduce((o, p) => (all.set(p, o), o + p.length), 0);
		return numbersOf(all, type, Math.floor(all.length / size), little);
	};
	const points: number[] = [], add = (to: number[] | undefined, more: Numbers): number[] => { const out = to ?? []; for (let i = 0; i < more.length; i++) out.push(more[i]!); return out; };
	for (const p of piece) {
		const base = points.length / 3, arrays = (name: string): Xml[] => childrenOf(childrenOf(p, name)[0], 'DataArray');
		add(points, await read(arrays('Points')[0]));
		for (const [tag, name] of [['Verts', 'verts'], ['Lines', 'lines'], ['Strips', 'strips'], ['Polys', 'polys']] as const) {
			const all = arrays(tag), ends = await read(all.find((a) => a.attrs['Name'] === 'offsets')), to = await read(all.find((a) => a.attrs['Name'] === 'connectivity')), out = (data.cells[name] ??= []) as number[];
			for (let i = 0, o = 0; i < ends.length; o = ends[i++]!) { out.push(ends[i]! - o); for (let k = o; k < ends[i]!; k++) out.push(to[k]! + base); }
		}
		for (const [tag, where] of [['PointData', 'point'], ['CellData', 'cell']] as const) {
			const box = childrenOf(p, tag)[0], to = data.layers[where];
			for (const a of arrays(tag)) {
				const n = +(a.attrs['NumberOfComponents'] ?? 1), name = a.attrs['Name'];
				if (name && name === box?.attrs['Normals']) to.normals = add(to.normals as number[], await read(a));
				else if (name && name === box?.attrs['TCoords'] && n === 2) to.uvs = add(to.uvs as number[], await read(a));
				else if ((n === 3 || n === 4) && a.attrs['type'] === 'UInt8') (to.size = n), (to.colors = add(to.colors as number[], Array.from(await read(a), (x) => x / 255)));
				else if (n === 1 && name === box?.attrs['Scalars']) to.scalars = add(to.scalars as number[], await read(a));
			}
		}
	}
	return { ...data, points };
};

/** VTK's polygons, lines and points (`.vtk`, `.vtp`), for `loadModel()`, with their normals and colors; numbers told for each point or cell show from blue to red. Of volumes of cells, their outside. */
export const vtk: ModelReader = async (file) => {
	const { points, cells, layers: { point, cell } } = /^\s*</.test(new TextDecoder('latin1').decode(file.subarray(0, 64))) ? await fresh(file) : old(file), root = new SceneNode(), meshes: ModelMesh[] = [];
	const split = (list: Numbers = []): number[][] => { const out: number[][] = []; for (let i = 0; i < list.length; i += list[i]! + 1) out.push(Array.from({ length: list[i]! }, (_, k) => list[i + 1 + k]!)); return out; };
	const [verts, lines, polys, strips] = [cells.verts, cells.lines, cells.polys, cells.strips].map(split) as [number[][], number[][], number[][], number[][]];
	const faces = [...polys.map((c, i) => ({ c, cell: verts.length + lines.length + i })), ...strips.flatMap((s, i) => s.slice(2).map((c, k) => ({ c: k & 1 ? [s[k + 1]!, s[k]!, c] : [s[k]!, s[k + 1]!, c], cell: verts.length + lines.length + polys.length + i })))];
	/** From blue over white to red, as ParaView shows numbers. */
	const heat = (all: Numbers): Float32Array => { const [low, high] = Array.from(all).reduce(([a, b], x) => [Math.min(a!, x), Math.max(b!, x)], [Infinity, -Infinity]) as [number, number]; return Float32Array.from({ length: all.length * 3 }, (_, i) => { const t = (all[Math.floor(i / 3)]! - low) / (high - low || 1), [a, b, c] = [[0.23, 0.3, 0.75], [0.87, 0.87, 0.87], [0.71, 0.016, 0.15]].map((rgb) => rgb[i % 3]!) as [number, number, number]; return linear(t < 0.5 ? a + (b - a) * t * 2 : b + (c - b) * (t * 2 - 1)); }); };
	const from = point.colors || point.scalars ? point : cell, data = from.colors ? Float32Array.from(from.colors, (x, i) => (i % from.size! < 3 ? linear(x) : x)) : from.scalars && heat(from.scalars), size = from.colors ? from.size! : 3;
	const layer = (own: Numbers | undefined, n: number): Layer | undefined => (own?.length ? { data: own, size: n } : undefined), add = (geometry: ModelMesh['geometry']): void => { const node = new SceneNode(); root.add(node); meshes.push({ node, geometry }); };
	if (faces.length) add(makeFaces({ points, corners: faces.flatMap((f) => f.c), sizes: faces.map((f) => f.c.length), normals: layer(point.normals, 3) ?? (cell.normals ? { data: cell.normals, size: 3, at: (_, __, f) => faces[f]!.cell } : undefined), uvs: point.uvs ? [{ data: point.uvs, size: 2 }] : [], colors: data && { data, size, at: (_, p, f) => (from === point ? p : faces[f]!.cell) } })[0]!.geometry);
	const loose = (topology: 'points' | 'lines', list: number[][], first: number): void => {
		const own: number[] = [], paint: number[] = [];
		list.forEach((c, i) => (topology === 'points' ? c : c.slice(1).flatMap((p, k) => [c[k]!, p])).forEach((p) => { for (let k = 0; k < 3; k++) own.push(points[p * 3 + k]!); if (data) { const o = (from === point ? p : first + i) * size; for (let k = 0; k < 4; k++) paint.push(k < size ? data[o + k]! : 1); } }));
		if (own.length) add(looseGeometry(topology, new Float32Array(own), data && new Float32Array(paint)));
	};
	loose('points', !faces.length && !lines.length && !verts.length ? Array.from({ length: points.length / 3 }, (_, i) => [i]) : verts, 0);
	loose('lines', lines, verts.length);
	return { root, meshes };
};
