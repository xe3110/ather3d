// Wavefront OBJ models and their MTL materials.
import { SceneNode, pbrMaterial, unlitMaterial, type GeometryData, type MaterialData, type ResourceHandle, type SceneGraph, type TextureData, type TextureTransform } from '../core/index.ts';
import { computeAABBFromPositions } from '../math/index.ts';
import { decodeImageFile } from '../renderer/decode.ts';
import { registerMaterial, uploadGeometry, uploadTexture, type Renderer } from '../renderer/index.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

/** What an OBJ file draws with one material under one name. */
export interface OBJMesh {
	readonly name: string;
	/** Its material's name in the MTL file (`''`: none). */
	readonly material: string;
	readonly geometry: GeometryData;
}

type Triple = readonly [number, number, number];
const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Cuts a polygon, given by its corners' positions, into triangles: ears off one by one, so that hollow ones come out right. */
function triangulate(p: readonly Triple[]): number[] {
	const out: number[] = [], left = p.map((_, i) => i);
	if (p.length > 3) {
		// The polygon's normal (Newell's method) says which corners point outward.
		const n = [0, 0, 0];
		p.forEach((a, i) => {
			const b = p[(i + 1) % p.length]!;
			for (let k = 0; k < 3; k++) n[k]! += (a[(k + 1) % 3]! - b[(k + 1) % 3]!) * (a[(k + 2) % 3]! + b[(k + 2) % 3]!);
		});
		const turn = (a: Triple, b: Triple, c: Triple): number => {
			const u = b.map((v, k) => v - a[k]!), v = c.map((x, k) => x - a[k]!);
			return n[0]! * (u[1]! * v[2]! - u[2]! * v[1]!) + n[1]! * (u[2]! * v[0]! - u[0]! * v[2]!) + n[2]! * (u[0]! * v[1]! - u[1]! * v[0]!);
		};
		for (let i = 0, tries = 0; left.length > 3 && tries < left.length; ) {
			const at = (k: number): number => left[(i + k) % left.length]!;
			const [a, b, c] = [p[at(0)]!, p[at(1)]!, p[at(2)]!];
			const ear = turn(a, b, c) > 0 && left.every((_, k) => k < 3 || !(turn(a, b, p[at(k)]!) >= 0 && turn(b, c, p[at(k)]!) >= 0 && turn(c, a, p[at(k)]!) >= 0));
			if (ear) out.push(at(0), at(1), at(2)), left.splice((i + 1) % left.length, 1), (tries = 0);
			else i++, tries++;
			i %= left.length;
		}
	}
	// The last triangle, or a fan of whatever has no ears (a polygon that crosses itself).
	for (let k = 2; k < left.length; k++) out.push(left[0]!, left[k - 1]!, left[k]!);
	return out;
}

/**
 * Reads the text of an OBJ file into geometry: one mesh for each object or group and material. Reads polygons of any
 * shape, lines, vertex colors, negative indices and, where the file has no normals, smoothing groups. `libraries` are
 * the MTL files it names. Skips free-form curves and points.
 */
export function parseOBJ(text: string): { readonly meshes: readonly OBJMesh[]; readonly libraries: readonly string[] } {
	const v: Triple[] = [], vt: number[][] = [], vn: Triple[] = [], vc: (Triple | undefined)[] = [], libraries: string[] = [];
	interface Part { name: string; material: string; lines: boolean; ids: Map<string, number>; p: number[]; n: number[]; t: number[]; c: number[]; i: number[]; smooth: Map<string, number[]>; soft: string[] }
	const parts = new Map<string, Part>();
	let name = '', material = '', smoothing = '', face = 0;
	const partOf = (lines: boolean): Part => {
		const key = `${name}\n${material}\n${lines}`;
		let part = parts.get(key);
		if (!part) parts.set(key, (part = { name, material, lines, ids: new Map(), p: [], n: [], t: [], c: [], i: [], smooth: new Map(), soft: [] }));
		return part;
	};
	/** An index counts from 1, or, below 0, back from the last. */
	const pick = <T>(list: readonly T[], index: string | undefined): [T | undefined, number] => {
		const k = +(index || 0), at = k < 0 ? list.length + k : k - 1;
		return [list[at], at];
	};
	const vertex = (part: Part, corner: string, flat?: Triple): number => {
		const [a, b, c] = corner.split('/');
		const [position, pi] = pick(v, a), [uv, ti] = pick(vt, b), [normal, ni] = pick(vn, c);
		if (!position) throw new Error(`ather3d: the OBJ file has no vertex ${a}`);
		// A corner without a normal shares its face's, or its smoothing group's.
		const soft = !normal && flat && smoothing ? `${pi},${smoothing}` : '';
		const key = `${pi},${ti},${normal ? ni : soft || `f${flat ? face : 0}`}`;
		let id = part.ids.get(key);
		if (id === undefined) {
			part.ids.set(key, (id = part.p.length / 3));
			part.p.push(...position);
			part.n.push(...(normal ?? flat ?? [0, 0, 0]));
			// V runs up in an OBJ file, and down here.
			part.t.push(uv?.[0] ?? 0, 1 - (uv?.[1] ?? 1));
			part.c.push(...(vc[pi] ?? [1, 1, 1]), 1);
			part.soft[id] = soft;
		}
		return id;
	};
	for (let at = 0; at < text.length; ) {
		let end = text.indexOf('\n', at);
		if (end < 0) end = text.length;
		let line = text.slice(at, end).trim();
		at = end + 1;
		// A backslash carries a line on.
		while (line.endsWith('\\') && at < text.length) {
			end = text.indexOf('\n', at);
			if (end < 0) end = text.length;
			line = `${line.slice(0, -1)} ${text.slice(at, end).trim()}`;
			at = end + 1;
		}
		const [word, ...rest] = line.split(/\s+/), [x, y, z] = rest.map(Number);
		if (word === 'v') {
			// Colors follow the position, or its weight.
			const rgb = rest.length >= 6 ? rest.slice(-3).map((c) => linear(+c)) : undefined;
			vc[v.length] = rgb as Triple | undefined;
			v.push([x!, y!, z!]);
		} else if (word === 'vt') vt.push([x!, y ?? 0]);
		else if (word === 'vn') vn.push([x!, y!, z!]);
		else if (word === 'f' && rest.length > 2) {
			const part = partOf(false), corners = rest.map((c) => pick(v, c.split('/')[0])[0] ?? ([0, 0, 0] as const));
			const triangles = triangulate(corners);
			// The face's normal, as long as twice its area, so that big faces weigh more in smooth ones.
			const n: [number, number, number] = [0, 0, 0];
			corners.forEach((a, i) => {
				const b = corners[(i + 1) % corners.length]!;
				for (let k = 0; k < 3; k++) n[k]! += (a[(k + 1) % 3]! - b[(k + 1) % 3]!) * (a[(k + 2) % 3]! + b[(k + 2) % 3]!);
			});
			face++;
			const ids = rest.map((c) => vertex(part, c, n));
			for (const soft of new Set(ids.map((id) => part.soft[id]!))) {
				if (!soft) continue;
				const sum = part.smooth.get(soft);
				if (sum) n.forEach((c, k) => (sum[k]! += c));
				else part.smooth.set(soft, [...n]);
			}
			for (const k of triangles) part.i.push(ids[k]!);
		} else if (word === 'l') {
			const part = partOf(true), ids = rest.map((c) => vertex(part, c));
			for (let k = 1; k < ids.length; k++) part.i.push(ids[k - 1]!, ids[k]!);
		} else if (word === 'o' || word === 'g') name = rest.join(' ');
		else if (word === 'usemtl') material = rest.join(' ');
		else if (word === 's') smoothing = /^(off|0)?$/.test(rest[0] ?? '') ? '' : rest[0]!;
		else if (word === 'mtllib') libraries.push(rest.join(' '));
	}
	const meshes = [...parts.values()].map((part): OBJMesh => {
		part.soft.forEach((soft, id) => soft && part.smooth.get(soft)!.forEach((c, k) => (part.n[id * 3 + k] = c)));
		const positions = new Float32Array(part.p), normals = new Float32Array(part.n);
		for (let k = 0; k < normals.length; k += 3) {
			const len = Math.hypot(normals[k]!, normals[k + 1]!, normals[k + 2]!) || 1;
			for (let j = 0; j < 3; j++) normals[k + j]! /= len;
		}
		return {
			name: part.name,
			material: part.material,
			geometry: {
				positions,
				normals,
				uvs: new Float32Array(part.t),
				...(vc.some((c) => c) ? { colors: new Float32Array(part.c) } : {}),
				indices: positions.length / 3 > 65535 ? new Uint32Array(part.i) : new Uint16Array(part.i),
				...(part.lines ? { topology: 'lines' as const } : {}),
				bounds: computeAABBFromPositions(positions),
			},
		};
	});
	return { meshes, libraries };
}

/** A texture an MTL file names, and how it lies. */
export interface MTLMap {
	readonly file: string;
	readonly transform?: TextureTransform;
	readonly clamp: boolean;
	/** `-bm`: how strong a bump or normal map is. */
	readonly strength: number;
}
type MapKey = 'baseColorTexture' | 'emissiveTexture' | 'alphaTexture' | 'bumpTexture' | 'normalTexture' | 'roughnessTexture' | 'metalnessTexture';
export interface MTLMaterial {
	/** The material without its textures, as `pbrMaterial()` takes it. */
	readonly material: Partial<MaterialData>;
	readonly maps: Readonly<Partial<Record<MapKey, MTLMap>>>;
}
const MAPS: Readonly<Record<string, MapKey>> = {
	map_kd: 'baseColorTexture', map_ke: 'emissiveTexture', map_d: 'alphaTexture', map_bump: 'bumpTexture', bump: 'bumpTexture',
	norm: 'normalTexture', map_kn: 'normalTexture', map_pr: 'roughnessTexture', map_pm: 'metalnessTexture',
};

/** Reads the text of an MTL file: its materials by name. Shininess becomes roughness; the PBR extension's `Pr` and `Pm` are read as they are. */
export function parseMTL(text: string): Map<string, MTLMaterial> {
	const out = new Map<string, MTLMaterial>();
	let material: { -readonly [K in keyof MaterialData]?: MaterialData[K] } = {}, maps: Partial<Record<MapKey, MTLMap>> = {};
	for (const line of text.split('\n')) {
		const [first, ...rest] = line.trim().split(/\s+/), word = first!.toLowerCase(), x = +rest[0]!;
		const rgb = (): [number, number, number] => [0, 1, 2].map((k) => linear(+(rest[k] ?? rest[0]!))) as [number, number, number];
		if (word === 'newmtl') out.set(rest.join(' '), { material: (material = { baseColor: [1, 1, 1, 1] }), maps: (maps = {}) });
		else if (word === 'kd') material.baseColor = [...rgb(), material.baseColor?.[3] ?? 1];
		else if (word === 'ke') material.emissiveFactor = rgb();
		else if (word === 'ns') material.roughness ??= Math.sqrt(2 / (x + 2));
		else if (word === 'pr') material.roughness = x;
		else if (word === 'pm') material.metallic = x;
		else if (word === 'd' || word === 'tr') {
			// `d` is opacity, and `Tr` its opposite.
			const alpha = word === 'd' ? +rest.at(-1)! : 1 - x, [r, g, b] = material.baseColor ?? [1, 1, 1];
			material.baseColor = [r, g, b, alpha];
			if (alpha < 1) material.alphaMode = 'blend';
		} else if (MAPS[word]) {
			// Options (-s 2 2 1) come before the file's name, which may have spaces.
			const options: Record<string, string[]> = {};
			let k = 0;
			while (rest[k]?.startsWith('-') && k < rest.length - 1) {
				const values: string[] = (options[rest[k++]!.toLowerCase()] = []);
				const words = /^-(clamp|blendu|blendv|cc|imfchan|type)$/i.test(rest[k - 1]!);
				if (words) values.push(rest[k++]!);
				else while (k < rest.length - 1 && values.length < 3 && rest[k] !== '' && !Number.isNaN(+rest[k]!)) values.push(rest[k++]!);
			}
			const [sx = 1, sy = 1] = (options['-s'] ?? []).map(Number), [ox = 0, oy = 0] = (options['-o'] ?? []).map(Number);
			// The file's V runs up, and ours down.
			const transform = options['-s'] || options['-o'] ? { transform: { scale: [sx, sy] as const, offset: [ox, 1 - sy - oy] as const } } : {};
			maps[MAPS[word]!] = { file: rest.slice(k).join(' ').replace(/\\/g, '/'), ...transform, clamp: options['-clamp']?.[0] === 'on', strength: +(options['-bm']?.[0] ?? 1) };
		}
	}
	return out;
}

export interface LoadOBJOptions {
	readonly signal?: AbortSignal;
	readonly castShadow?: boolean;
	readonly receiveShadow?: boolean;
	/** Loads the MTL files and textures, given their names resolved against the OBJ's address (default `fetch`). */
	readonly loadUri?: (uri: string, signal?: AbortSignal) => Promise<Uint8Array>;
	/** For meshes without a material of their own (default: light gray). */
	readonly material?: ResourceHandle<MaterialData>;
	/** Called for each file that can't be read; the model loads without it. Default `console.warn`. */
	readonly onWarning?: (message: string) => void;
}

export interface LoadedOBJ extends Disposable {
	/** The model, added to the scene. */
	readonly root: SceneNode;
	readonly warnings: readonly string[];
	dispose(): void;
}

/** Fetches an OBJ file with its materials and textures, and adds it to `scene`. For a file already in hand, see `parseOBJ()` and `buildOBJ()`. */
export async function loadOBJ(url: string | URL, scene: SceneGraph, renderer: Renderer, options: LoadOBJOptions = {}): Promise<LoadedOBJ> {
	const address = new URL(url, typeof document === 'undefined' ? undefined : document.baseURI).href;
	return buildOBJ(new TextDecoder().decode(await read(address, options)), address, scene, renderer, options);
}

async function read(uri: string, { loadUri, signal }: LoadOBJOptions): Promise<Uint8Array> {
	if (loadUri) return loadUri(uri, signal);
	const response = await fetch(uri, signal ? { signal } : {});
	if (!response.ok) throw new Error(`ather3d: ${uri} answered ${response.status}`);
	return new Uint8Array(await response.arrayBuffer());
}

/** Adds the model in an OBJ file's `text` to `scene`. Its materials and textures are looked up next to `base`, the file's address. */
export async function buildOBJ(text: string, base: string, scene: SceneGraph, renderer: Renderer, options: LoadOBJOptions = {}): Promise<LoadedOBJ> {
	const { signal, castShadow = true, receiveShadow = true } = options;
	const { meshes, libraries } = parseOBJ(text);
	const warnings: string[] = [], held: { release(): void }[] = [];
	const root = new SceneNode({ name: decodeURIComponent(base.split(/[?#]/)[0]!.split('/').pop() || 'obj') });
	/** A file's address, next to the one that names it (or its name as it is, when that has no full address). */
	const resolve = (file: string, from = base): string => {
		try {
			return new URL(file, from).href;
		} catch {
			return file;
		}
	};
	const attempt = async <T>(what: string, fn: () => Promise<T>): Promise<T | undefined> => {
		try {
			return await fn();
		} catch (error) {
			signal?.throwIfAborted();
			const message = `ather3d: the OBJ model draws without ${what}: ${error instanceof Error ? error.message : error}`;
			warnings.push(message);
			(options.onWarning ?? console.warn)(message);
			return undefined;
		}
	};
	const dispose = (): void => {
		root.dispose();
		for (const h of held.splice(0)) h.release();
	};
	try {
		const library = new Map<string, MTLMaterial>();
		for (const file of await Promise.all(libraries.map((f) => attempt(f, () => read(resolve(f), options).then((b) => [f, parseMTL(new TextDecoder().decode(b))] as const)))))
			for (const [name, m] of file?.[1] ?? []) library.set(name, { ...m, maps: Object.fromEntries(Object.entries(m.maps).map(([k, map]) => [k, { ...map, file: resolve(map.file, resolve(file![0])) }])) });

		const used = new Set(meshes.map((m) => m.material));
		const images = new Map<string, Promise<TextureData | undefined>>(), textures = new Map<string, ResourceHandle<TextureData>>();
		const materials = new Map<string, ResourceHandle<MaterialData>>();
		await Promise.all(
			[...library].map(async ([name, { material, maps }]) => {
				if (!used.has(name)) return;
				const data: Record<string, unknown> = { ...material }, transforms: Record<string, TextureTransform> = {};
				await Promise.all(
					Object.entries(maps).map(async ([slot, map]) => {
						let image = images.get(map.file);
						if (!image) images.set(map.file, (image = attempt(map.file, async () => decodeImageFile(await read(map.file, options)))));
						const pixels = await image;
						if (!pixels) return;
						// Colors are sRGB, and the rest plain numbers.
						const format = slot === 'baseColorTexture' || slot === 'emissiveTexture' ? 'rgba8unorm-srgb' : 'rgba8unorm';
						const wrap = map.clamp ? 'clamp-to-edge' : 'repeat', key = `${map.file} ${format} ${wrap}`;
						let texture = textures.get(key);
						if (!texture) textures.set(key, (texture = uploadTexture(scene, renderer, key, { ...pixels, format, wrapS: wrap, wrapT: wrap }))), held.push(texture);
						data[slot] = texture;
						if (map.transform) transforms[slot.replace('Texture', '')] = map.transform;
						if (slot === 'bumpTexture') data['bumpScale'] = map.strength;
						if (slot === 'normalTexture') data['normalScale'] = map.strength;
						// Leaves and fences: cut out, so that they need no sorting.
						if (slot === 'alphaTexture') data['alphaMode'] = 'mask';
						if (slot === 'roughnessTexture') data['roughness'] = 1;
						if (slot === 'metalnessTexture') data['metallic'] = 1;
						if (slot === 'emissiveTexture' && !material.emissiveFactor?.some((c) => c)) data['emissiveFactor'] = [1, 1, 1];
					}),
				);
				if (Object.keys(transforms).length) data['textureTransforms'] = transforms;
				if (meshes.some((m) => m.material === name && m.geometry.colors)) data['vertexColors'] = true;
				const handle = registerMaterial(scene, name, pbrMaterial(data));
				materials.set(name, handle);
				held.push(handle);
			}),
		);
		signal?.throwIfAborted();
		let plain = options.material;
		for (const { name, material, geometry } of meshes) {
			let look = materials.get(material);
			if (!look && !plain) held.push((plain = registerMaterial(scene, 'obj', pbrMaterial({ baseColor: [0.8, 0.8, 0.8, 1], roughness: 0.7, vertexColors: true }))));
			look ??= plain!;
			// Lines have no surface for light to fall on.
			if (geometry.topology) held.push((look = registerMaterial(scene, material || 'obj', unlitMaterial({ baseColor: look.value.baseColor, vertexColors: !!geometry.colors }))));
			const handle = uploadGeometry(scene, renderer, name || 'obj', geometry);
			held.push(handle);
			root.add(new SceneNode({ name, attachment: { kind: 'mesh', geometry: handle, material: look, castShadow, receiveShadow } }));
		}
		scene.root.add(root);
	} catch (error) {
		dispose();
		throw error;
	}
	return { root, warnings, dispose, [DISPOSE_SYMBOL]: dispose };
}
