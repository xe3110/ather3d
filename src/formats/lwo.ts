// LightWave objects (.lwo), of version 6 and later, and those before.
import { SceneNode, type GeometryData, type MaterialData } from '../core/index.ts';
import { creased } from './creases.ts';
import { linear, makeFaces, type Layer } from './faces.ts';
import type { Placing } from './lwo-place.ts';
import type { MapKey, ModelMap, ModelMaterial, ModelMesh, ModelReader } from './load.ts';

const MAPS: Readonly<Record<string, MapKey>> = { C: 'baseColorTexture', B: 'bumpTexture', L: 'emissiveTexture' };

/** LightWave objects, for `loadModel()`: layers, surfaces, pictures by UVs or thrown onto them, vertex colors, smoothing angles and subdivision. */
export const lwo: ModelReader = async (file, { warn, subdivide, read, camera }) => {
	const v = new DataView(file.buffer, file.byteOffset, file.byteLength), latin = new TextDecoder('latin1'), id = (at: number): string => latin.decode(file.subarray(at, at + 4)), kind = id(8);
	if (id(0) !== 'FORM' || !/^LWO[B23]$/.test(kind)) throw new Error('ather3d: not a LightWave object');
	const old = kind === 'LWOB', u16 = (at: number): number => v.getUint16(at), f32 = (at: number): number => v.getFloat32(at);
	/** A string, and where the next thing is: they take an even number of bytes. */
	const string = (at: number): [string, number] => { const end = file.indexOf(0, at), text = latin.decode(file.subarray(at, end)); return [text, at + text.length + 2 - (text.length & 1)]; };
	/** A number of 2 or 4 bytes, and where the next thing is. */
	const index = (at: number): [number, number] => (file[at] === 255 && !old ? [v.getUint32(at) & 0xffffff, at + 4] : [u16(at), at + 2]);
	const chunks = (from: number, end: number, small: boolean, see: (id: string, at: number, end: number) => void): void => { while (from + 6 <= end) { const size = small ? u16(from + 4) : v.getUint32(from + 4), at = from + (small ? 6 : 8); see(id(from), at, Math.min(end, at + size)); from = at + size + (size & 1); } };
	const three = (at: number): number[] => [f32(at), f32(at + 4), f32(at + 8)], placing = (how: number): Placing => ({ how, axis: 0, center: [0, 0, 0], size: [1, 1, 1], turn: [0, 0, 0], times: [1, 1] });
	/** Whether a picture may end at its edges: those that go round something go on. */
	const around = ({ how }: Placing): boolean => how !== 1 && how !== 2;
	/** Whether there is a camera to throw it from, if it takes one. */
	const thrown = (how: number): boolean => { if (how !== 4 || camera) return true; warn('LightWave pictures thrown from the camera are left out: give loadModel() a camera for them'); return false; };
	interface Part { name: string; parent: number; number: number; pivot: number[]; points: number[]; polys: { smooth: boolean; faces: number[][]; tags: number[] }[]; maps: { kind: string; name: string; size: number; at: Map<number, number[]>; own: Map<string, number[]> }[] }
	const parts: Part[] = [], tags: string[] = [], pictures = new Map<number, string>(), looks = new Map<string, { look: ModelMaterial; angle: number; uv: string | Placing | undefined; colors: string | undefined; bake?: ((g: GeometryData, pivot: readonly number[]) => Promise<{ look: ModelMaterial; geometry: GeometryData }>) | undefined }>();
	const part = (): Part => { if (!parts.length) parts.push({ name: '', parent: -1, number: 0, pivot: [0, 0, 0], points: [], polys: [], maps: [] }); return parts.at(-1)!; };
	const surface = (at: number, end: number): void => {
		const [name, after] = string(at), data: { -readonly [K in keyof MaterialData]?: MaterialData[K] } = {}, maps: Partial<Record<MapKey, ModelMap>> = {};
		let color = [0.8, 0.8, 0.8], glow = 0, clear = 0, gloss = 0.4, diffuse = 1, angle = 0, uv: string | Placing | undefined, colors: string | undefined, layer: { to: MapKey | undefined; place: Placing } | undefined;
		const put = (to: MapKey, way: string | Placing, picture: ModelMap): void => { if (JSON.stringify((uv ??= way)) === JSON.stringify(way)) maps[to] = picture; else warn('LightWave surfaces with pictures placed in several ways have only those placed as the first'); };
		chunks(old ? after : string(after)[1], end, true, (key, o, stop) => {
			const one = (): number => (old ? u16(o) / 256 : f32(o));
			if (key === 'COLR') color = [0, 1, 2].map((k) => linear(old ? file[o + k]! / 255 : f32(o + k * 4)));
			else if (key === 'DIFF') diffuse = one();
			else if (key === 'LUMI') glow = one();
			else if (key === 'TRAN') clear = one();
			else if (key === 'GLOS') gloss = old ? Math.log2(Math.max(1, u16(o))) / 10 : one();
			else if (key === 'SIDE') data.doubleSided = u16(o) === 3;
			else if (key === 'FLAG' && old) { if (u16(o) & 256) data.doubleSided = true; if (u16(o) & 4) angle ||= 1.56; }
			else if (key === 'SMAN') angle = f32(o);
			else if (key === 'VCOL') colors = string(o + (index(o + 4)[1] - o) + 4)[0];
			else if (old && /^.TEX$/.test(key)) {
				const how = ['Planar', 'Cylind', 'Spher', 'Cubic', 'Front'].findIndex((n) => string(o)[0].startsWith(n));
				if (how < 0) warn(`the ${string(o)[0]} of a LightWave surface is left out: only pictures can be read`);
				layer = { to: how < 0 || !thrown(how) ? undefined : MAPS[key[0]!], place: placing(how) };
			} else if (layer && key === 'TFLG') layer.place.axis = Math.max(0, [1, 2, 4].findIndex((bit) => u16(o) & bit));
			else if (layer && key === 'TSIZ') layer.place.size = three(o);
			else if (layer && key === 'TCTR') layer.place.center = three(o);
			else if (layer && /^TFP[01]$/.test(key) && f32(o)) layer.place.times[+key[3]!] = f32(o);
			else if (layer && key === 'TWRP' && layer.to && maps[layer.to]) maps[layer.to] = { ...maps[layer.to]!, clamp: around(layer.place) && u16(o) !== 1 };
			else if (layer?.to && key === 'TIMG' && string(o)[0][0] !== '(') put(layer.to, layer.place, { file: pathOf(string(o)[0].replace(/ \(sequence\)$/, '')) });
			else if (key === 'BLOK' && id(o) === 'IMAP') {
				// Its own header comes first: what it is for, and whether it is on.
				let what = 'COLR', on = true, clip = -1, map: string | undefined;
				const head = o + 6 + u16(o + 4);
				chunks(string(o + 6)[1], head, true, (k, a) => { if (k === 'CHAN') what = id(a); else if (k === 'ENAB') on = !!u16(a); });
				const place = placing(0);
				let clamp = false;
				chunks(head, stop, true, (k, a) => { if (k === 'IMAG') clip = index(a)[0]; else if (k === 'VMAP') map = string(a)[0]; else if (k === 'WRAP') clamp = u16(a) !== 1;
					else if (k === 'PROJ') place.how = u16(a);
					else if (k === 'AXIS') place.axis = u16(a);
					else if (/^WRP[WH]$/.test(k)) place.times[+(k === 'WRPH')] = f32(a);
					else if (k === 'TMAP') chunks(a, a + u16(a - 2), true, (t, b) => { if (t === 'CNTR') place.center = three(b); else if (t === 'SIZE') place.size = three(b); else if (t === 'ROTA') place.turn = three(b); });
				});
				const to = what === 'DIFF' ? undefined : MAPS[what[0]!], picture = pictures.get(clip);
				if (!on || !to || !picture || maps[to]) return;
				if (map === undefined && !thrown(place.how)) return;
				if (map === undefined && place.how === 4) Object.assign(place, placing(4));
				put(to, map ?? place, { file: picture, clamp: clamp && (map !== undefined || around(place)) });
			}
		});
		data.baseColor = [...((maps.baseColorTexture ? [1, 1, 1] : color.map((c) => c * diffuse)) as [number, number, number]), 1 - clear];
		if (clear > 0) data.alphaMode = 'blend';
		if (glow) data.emissiveFactor = color.map((c) => c * glow) as [number, number, number];
		data.roughness = Math.sqrt(2 / (2 ** (gloss * 10 + 2) + 2));
		looks.set(name, { look: { name, data, maps }, angle, uv, colors });
	};
	const surfaces: [number, number][] = [], forms: [number, number][] = [], pathOf = (path: string): string => path.replace(/^(\w\w+):(?!\/\/)/, '$1/');
	chunks(12, file.length, false, (key, at, end) => {
		if (key === 'TAGS' || key === 'SRFS') while (at < end) { const [name, next] = string(at); tags.push(name), (at = next); }
		else if (key === 'LAYR') { const [name, next] = string(at + 16); parts.push({ name, number: u16(at), pivot: [f32(at + 4), f32(at + 8), -f32(at + 12)], parent: next + 2 <= end ? v.getInt16(next) : -1, points: [], polys: [], maps: [] }); }
		// Z runs the other way here.
		else if (key === 'PNTS') { const to = part().points; for (let o = at; o + 12 <= end; o += 12) to.push(f32(o), f32(o + 4), -f32(o + 8)); }
		else if (key === 'POLS') {
			const how = old ? 'FACE' : id(at), faces: number[][] = [], own: number[] = [];
			if (!/^(FACE|PTCH|SUBD)$/.test(how)) { part().polys.push({ smooth: false, faces, tags: own }); return; }
			for (let o = old ? at : at + 4; o < end; ) {
				const n = u16(o) & 1023, face: number[] = [];
				o += 2;
				for (let i = 0; i < n; i++) { const [p, next] = index(o); face.push(p), (o = next); }
				// Seen from the front, corners go clockwise in LightWave.
				faces.push(face.reverse());
				if (old) { const tag = v.getInt16(o); o += 2; own.push(Math.abs(tag) - 1); if (tag < 0) o += 2; }
			}
			part().polys.push({ smooth: how !== 'FACE', faces, tags: own });
		} else if (key === 'PTAG' && id(at) === 'SURF') { const to = part().polys.at(-1); for (let o = at + 4; o < end; ) { const [face, next] = index(o); if (to) to.tags[face] = u16(next); o = next + 2; } }
		else if (key === 'VMAP' || key === 'VMAD') {
			const how = id(at), size = u16(at + 4), [name, next] = string(at + 6), { maps, polys } = part();
			let to = maps.find((m) => m.kind === how && m.name === name);
			if (!to) maps.push((to = { kind: how, name, size, at: new Map(), own: new Map() }));
			for (let o = next; o < end; o += size * 4) { let [p, on] = index(o), face = -1; if (key === 'VMAD') [face, on] = index(on); o = on; const n = Array.from({ length: size }, (_, k) => f32(on + k * 4)); if (face < 0) to.at.set(p, n); else to.own.set(`${polys.length - 1} ${face} ${p}`, n); }
		} else if (key === 'CLIP' && !old) chunks(at + 4, end, true, (k, o) => { if (k === 'STIL') pictures.set(v.getUint32(at), pathOf(string(o)[0])); });
		else if (key === 'SURF') surfaces.push([at, end]);
		else if (key === 'FORM' && /^(CLIP|SURF)$/.test(id(at))) forms.push([at, end]);
	});
	for (const [at, end] of surfaces) surface(at, end);
	if (forms.length) for (const [name, look] of await (await import('./lwo3.ts')).nodeLooks(file, forms, string, linear, pathOf, thrown, warn)) looks.set(name, look);
	const smoother = subdivide && parts.some((p) => p.polys.some((q) => q.smooth && q.faces.length)) ? await import('./subdivide.ts') : undefined;
	const ways = [...looks.values()].flatMap((l) => (typeof l.uv === 'object' ? [l.uv.how] : [])), thrower = ways.includes(4) ? await import('./lwo-camera.ts') : undefined;
	const placer = ways.some((how) => how !== 4) ? await import('./lwo-place.ts') : undefined;
	const root = new SceneNode(), meshes: ModelMesh[] = [], nodes = parts.map(({ name }) => new SceneNode({ name }));
	const bakes: Promise<void>[] = [];
	parts.forEach(({ parent, pivot, points, polys, maps }, i) => {
		const over = parts.findIndex((p) => p.number === parent && p !== parts[i]), base = parts[over]?.pivot ?? [0, 0, 0];
		(nodes[over] ?? root).add(nodes[i]!.setPosition(pivot[0]! - base[0]!, pivot[1]! - base[1]!, pivot[2]! - base[2]!));
		const placed = points.map((x, k) => x - pivot[k % 3]!);
		polys.forEach(({ smooth, faces, tags: own }, set) => own.length || faces.length ? [...new Set(faces.map((_, f) => own[f] ?? -1))].forEach((tag) => {
			const mine = faces.flatMap((face, f) => ((own[f] ?? -1) === tag && face.length > 2 ? [{ face, f }] : []));
			if (!mine.length) return;
			const { look, angle = 0, uv, colors, bake } = looks.get(tags[tag]!) ?? {}, corners = mine.flatMap((m) => m.face), sizes = mine.map((m) => m.face.length), of = mine.flatMap(({ face, f }) => face.map(() => f));
			const layer = (how: RegExp, name: string | undefined, or: number): Layer | undefined => { const map = maps.find((m) => how.test(m.kind) && m.name === name); return map && { size: map.size, at: (corner) => corner, data: corners.flatMap((p, c) => map.own.get(`${set} ${of[c]} ${p}`) ?? map.at.get(p) ?? new Array<number>(map.size).fill(or)) }; };
			const far = typeof uv === 'object' && uv.how === 4, map = far ? undefined : typeof uv === 'object' ? { size: 2, at: (corner: number) => corner, data: placer!.placeUVs(points, corners, sizes, uv) } : layer(/^TXUV$/, uv ?? maps.find((m) => m.kind === 'TXUV')?.name, 0), paint = colors === undefined ? undefined : layer(/^RGB/, colors, 1), cage = { points: placed, corners, sizes, uvs: map ? [map] : [], colors: paint && { ...paint, data: Array.from(paint.data, (x, k) => (k % paint.size < 3 ? linear(x) : x)) } };
			const round = smooth && smoother?.subdivide({ count: placed.length / 3, sizes, corners }, Math.min(3, subdivide));
			const [made] = makeFaces(round ? smoother!.smoothFaces(round, cage, sizes) : { ...cage, ...(angle ? { normals: creased(placed, corners, sizes, angle) } : { smooth: () => +smooth }) }), node = new SceneNode({ name: tags[tag] ?? '' });
			if (!made) return;
			nodes[i]!.add(node);
			const geometry = far ? thrower!.throwUVs(made.geometry, camera!, pivot) : made.geometry, at = meshes.push({ node, geometry, material: look }) - 1;
			if (bake) bakes.push(bake(geometry, pivot).then((b) => void (meshes[at] = { node, geometry: b.geometry, material: b.look })));
		}) : undefined);
	});
	await Promise.all(bakes);
	// Paths start at the folder that the one of objects is in, however deep this one is.
	return { root, meshes, read: (path) => read(path).catch((error) => read(`../${path}`).catch(() => read(`../../${path}`)).catch(() => { throw error; })) };
};
