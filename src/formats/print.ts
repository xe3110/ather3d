// 3MF and AMF: what 3D printers are given.
import { SceneNode, type SceneNodeOptions } from '../core/index.ts';
import { createMat4, multiplyMat4 } from '../math/index.ts';
import { linear, makeFaces } from './faces.ts';
import type { ModelMaterial, ModelMesh, ModelReader } from './load.ts';
import { place, turnAxis } from './pose.ts';
import { child, childrenOf, parseXML, type Xml } from './xml.ts';
import { unzip } from './zip.ts';

const METERS: Readonly<Record<string, number>> = { micron: 1e-6, millimeter: 1e-3, centimeter: 0.01, inch: 0.0254, foot: 0.3048, feet: 0.3048, meter: 1 };
/** `#RRGGBB` or `#RRGGBBAA`, as linear numbers. */
const hex = (text = '#fff'): number[] => [1, 3, 5, 7].map((at) => { const c = parseInt(text.slice(at, at + 2), 16) / 255; return Number.isNaN(c) ? 1 : at < 7 ? linear(c) : c; });
const add = (parent: SceneNode, options: SceneNodeOptions = {}): SceneNode => {
	const node = new SceneNode(options);
	parent.add(node);
	return node;
};

/** 3MF models, for `loadModel()`: objects and their parts, in the colors, materials and pictures their triangles have. */
export const threemf: ModelReader = async (file, { warn }) => {
	const files = unzip(file), text = new TextDecoder(), root = new SceneNode(), meshes: ModelMesh[] = [];
	const find = (name: string): string | undefined => { const path = name.replace(/^\//, '').toLowerCase(); return [...files.keys()].find((k) => k.toLowerCase() === path); };
	const read = async (name: string): Promise<Uint8Array> => {
		const path = find(name);
		if (!path) throw new Error(`the 3MF file has no ${name}`);
		return files.get(path)!();
	};
	const rels = childrenOf(child(parseXML(text.decode(await read('_rels/.rels').catch(() => new Uint8Array()))), 'Relationships'), 'Relationship');
	const main = rels.find((r) => r.attrs['Type']?.endsWith('/3dmodel'))?.attrs['Target'] ?? '3D/3dmodel.model';
	// Objects may be in files of their own, each with its own numbers.
	const parts = new Map<string, Promise<{ top: Xml; byId: Map<string, Xml> }>>();
	const open = (name: string): Promise<{ top: Xml; byId: Map<string, Xml> }> => {
		let part = parts.get(name);
		if (!part) parts.set(name, (part = read(name).then((bytes) => {
			const top = child(parseXML(text.decode(bytes)), 'model')!;
			return { top, byId: new Map(child(top, 'resources')?.children.map((c) => [c.attrs['id']!, c])) };
		})));
		return part;
	};
	const made = new Map<Xml, Omit<ModelMesh, 'node'>[]>(), looks = new Map<Xml, ModelMaterial>();
	const lookOf = (picture: Xml | undefined): ModelMaterial | undefined => {
		const file = picture?.attrs['path'];
		if (file && !looks.has(picture)) looks.set(picture, { name: file, data: { roughness: 0.7 }, maps: { baseColorTexture: { file, clamp: /clamp|none/.test(picture.attrs['tilestyleu'] ?? '') } } });
		return picture && looks.get(picture);
	};
	const show = (node: SceneNode, shapes: readonly Omit<ModelMesh, 'node'>[]): void => shapes.forEach((shape, i) => meshes.push({ node: i ? add(node) : node, ...shape }));
	const put = (node: SceneNode, transform?: string): SceneNode => {
		const n = transform?.trim().split(/\s+/).map(Number);
		return n?.length === 12 ? place(node, createMat4().map((_, i) => (i % 4 === 3 ? +(i === 15) : n[(i >> 2) * 3 + (i % 4)]!))) : node;
	};
	const build = async (path: string, id: string, parent: SceneNode, transform: string | undefined, depth = 0): Promise<void> => {
		const { byId } = await open(path), object = byId.get(id);
		if (!object || depth > 32) return;
		const node = put(add(parent, { name: object.attrs['name'] ?? '' }), transform), mesh = child(object, 'mesh');
		for (const part of childrenOf(child(object, 'components'), 'component')) await build(part.attrs['path'] ?? path, part.attrs['objectid']!, node, part.attrs['transform'], depth + 1);
		if (!mesh) return void (child(object, 'components') || warn('3MF volumes given by formulas or pictures are left out'));
		if (made.has(object)) return show(node, made.get(object)!);
		const points = childrenOf(child(mesh, 'vertices'), 'vertex').flatMap(({ attrs: a }) => [+a['x']!, +a['y']!, +a['z']!]), triangles = childrenOf(child(mesh, 'triangles'), 'triangle');
		const corners: number[] = [], colors: number[] = [], uvs: number[] = [], pictures: string[] = [''], groups: number[] = [];
		let painted = false;
		for (const { attrs: a } of triangles) {
			corners.push(+a['v1']!, +a['v2']!, +a['v3']!);
			const own = a['pid'] !== undefined || a['p1'] !== undefined, from = byId.get(a['pid'] ?? object.attrs['pid'] ?? ''), first = own ? a['p1'] : object.attrs['pindex'];
			let picture = '';
			for (const which of [first, a['p2'] ?? first, a['p3'] ?? first]) {
				let source = from, index = +(which ?? 0), color = [1, 1, 1, 1], uv = [0, 0];
				if (source?.tag === 'compositematerials') {
					// A mix: the colors of its bases, in their shares.
					const base = byId.get(source.attrs['matid']!), use = source.attrs['matindices']?.trim().split(/\s+/) ?? [], shares = source.children[index]?.attrs['values']?.trim().split(/\s+/).map(Number) ?? [], all = shares.reduce((s, x) => s + x, 0) || 1;
					color = [0, 1, 2, 3].map((k) => shares.reduce((s, x, i) => s + (x / all) * hex(base?.children[+use[i]!]?.attrs['displaycolor'])[k]!, 0));
					painted = true;
					source = undefined;
				} else if (source?.tag === 'multiproperties') {
					// Layers over one another: the last that has a picture or a color shows.
					const ids = source.attrs['pids']!.trim().split(/\s+/), at = source.children[index]?.attrs['pindices']?.trim().split(/\s+/) ?? [];
					const top = ids.map((x, i) => [byId.get(x), +(at[i] ?? 0)] as const).filter(([x]) => x).sort(([x], [y]) => +(x!.tag === 'texture2dgroup') - +(y!.tag === 'texture2dgroup')).pop();
					[source, index] = [top?.[0], top?.[1] ?? 0];
				}
				const item = source?.children[index]?.attrs;
				if (source?.tag === 'texture2dgroup') (picture = source.attrs['texid']!), (uv = [+(item?.['u'] ?? 0), +(item?.['v'] ?? 0)]);
				else if (item && (item['displaycolor'] ?? item['color'])) (color = hex(item['displaycolor'] ?? item['color'])), (painted = true);
				colors.push(...color);
				uvs.push(...uv);
			}
			let group = pictures.indexOf(picture);
			if (group < 0) group = pictures.push(picture) - 1;
			groups.push(group);
		}
		const at = (corner: number): number => corner;
		// Printers' models are made of flat faces: a corner is sharp from every side.
		made.set(object, makeFaces({ points, corners, smooth: () => 0, colors: painted ? { data: colors, size: 4, at } : undefined, uvs: pictures.length > 1 ? [{ data: uvs, size: 2, at }] : [], group: (face) => groups[face]! })
			.map(({ group, geometry }) => ({ geometry, material: lookOf(byId.get(pictures[group]!)) })));
		const lattice = child(mesh, 'beamlattice'), beams = childrenOf(child(lattice, 'beams'), 'beam');
		if (lattice && beams.length) made.get(object)!.push(...makeFaces((await import('./lattice.ts')).latticeFaces(points, lattice, beams)).map(({ geometry }) => ({ geometry, material: undefined })));
		show(node, made.get(object)!);
	};
	const { top } = await open(main);
	for (const { attrs: a } of childrenOf(child(top, 'build'), 'item')) if (a['printable'] !== '0') await build(a['path'] ?? main, a['objectid']!, root, a['transform']);
	return { root, meshes, up: 'z', meters: METERS[top.attrs['unit'] ?? 'millimeter'] ?? 1e-3, read };
};

/** AMF models, for `loadModel()`: volumes, colors and constellations, from text or zipped files. */
export const amf: ModelReader = async (file, { warn }) => {
	if (file[0] === 80 && file[1] === 75) file = await [...unzip(file).values()][0]!();
	const top = child(parseXML(new TextDecoder().decode(file)), 'amf');
	if (!top) throw new Error('ather3d: not an AMF file');
	const root = new SceneNode(), meshes: ModelMesh[] = [], num = (of: Xml | undefined, tag: string, or = 0): number => +(child(of, tag)?.text ?? or) || 0;
	const colorOf = (of: Xml | undefined): number[] | undefined => {
		const c = child(of, 'color');
		if (c && ['r', 'g', 'b'].some((k) => Number.isNaN(+child(c, k)!.text))) return void warn('AMF colors given by formulas are left out');
		return c && [...['r', 'g', 'b'].map((k) => linear(num(c, k))), num(c, 'a', 1)];
	};
	const paints = new Map(childrenOf(top, 'material').map((m) => [m.attrs['id'], colorOf(m)])), objects = new Map<string, ModelMesh['geometry'][]>(), names = new Map<string, string>();
	for (const object of childrenOf(top, 'object')) {
		const own = colorOf(object), shapes: ModelMesh['geometry'][] = [];
		names.set(object.attrs['id']!, childrenOf(object, 'metadata').find((m) => m.attrs['type'] === 'name')?.text ?? '');
		for (const mesh of childrenOf(object, 'mesh')) {
			const vertices = childrenOf(child(mesh, 'vertices'), 'vertex'), points = vertices.flatMap((x) => { const c = child(x, 'coordinates'); return [num(c, 'x'), num(c, 'y'), num(c, 'z')]; }), each = vertices.map(colorOf);
			const corners: number[] = [], colors: number[] = [];
			let painted = false;
			for (const volume of childrenOf(mesh, 'volume')) {
				const all = colorOf(volume) ?? paints.get(volume.attrs['materialid']) ?? own;
				for (const t of childrenOf(volume, 'triangle')) {
					const face = colorOf(t);
					for (const k of ['v1', 'v2', 'v3']) {
						const p = num(t, k), color = face ?? each[p] ?? all;
						painted ||= !!color;
						corners.push(p);
						colors.push(...(color ?? [0.8, 0.8, 0.8, 1]));
					}
				}
			}
			for (const { geometry } of makeFaces({ points, corners, smooth: () => 0, colors: painted ? { data: colors, size: 4, at: (corner) => corner } : undefined })) shapes.push(geometry);
		}
		objects.set(object.attrs['id']!, shapes);
	}
	const show = (id: string, parent: SceneNode): SceneNode => {
		const node = add(parent, { name: names.get(id) ?? '' });
		objects.get(id)?.forEach((geometry, i) => meshes.push({ node: i ? add(node) : node, geometry, material: undefined }));
		return node;
	};
	const groups = childrenOf(top, 'constellation');
	for (const group of groups) for (const one of childrenOf(group, 'instance')) {
		const m = [2, 1, 0].reduce((a, k) => multiplyMat4(createMat4(), a, turnAxis(k, num(one, ['rx', 'ry', 'rz'][k]!))), createMat4());
		m.set([num(one, 'deltax'), num(one, 'deltay'), num(one, 'deltaz')], 12);
		place(show(one.attrs['objectid']!, root), m);
	}
	if (!groups.length) for (const id of objects.keys()) show(id, root);
	return { root, meshes, up: 'z', meters: METERS[top.attrs['unit'] ?? 'millimeter'] ?? 1e-3 };
};
