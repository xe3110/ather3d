// FBX, binary and text: what Maya, 3ds Max, Blender, Mixamo and most game tools exchange.
import type { KeyframeTrack } from '../animation/index.ts';
import { SceneNode, type MaterialData, type MorphTarget, type SkeletonData } from '../core/index.ts';
import { createMat4, invertMat4, multiplyMat4, type Mat4, type Vec3 } from '../math/index.ts';
import { linear, looseGeometry, makeFaces, type Faces, type Layer, type Meshed } from './faces.ts';
import type { MapKey, ModelMap, ModelMaterial, ModelMesh, ModelReader } from './load.ts';
import { bake, clipOf, fill, follow, place, turnAxis } from './pose.ts';
import { inflate } from './zip.ts';

/** @internal */
export type Value = number | string | ArrayLike<number>;
/** @internal */
export interface Entry {
	readonly name: string;
	props: Value[];
	kids: Entry[];
}
interface Thing {
	readonly id: Value;
	readonly kind: string;
	readonly name: string;
	readonly type: string;
	readonly entry: Entry;
	readonly props: ReadonlyMap<string, readonly Value[]>;
}

const ARRAYS: Readonly<Record<string, readonly [size: number, cast: (buffer: ArrayBuffer) => ArrayLike<number>]>> = {
	f: [4, (b) => new Float32Array(b)], d: [8, (b) => new Float64Array(b)], i: [4, (b) => new Int32Array(b)], l: [8, (b) => Float64Array.from(new BigInt64Array(b), Number)], b: [1, (b) => new Uint8Array(b)], c: [1, (b) => new Uint8Array(b)],
};
const readBinary = async (file: Uint8Array): Promise<Entry[]> => {
	const v = new DataView(file.buffer, file.byteOffset, file.byteLength), wide = v.getUint32(23, true) >= 7500, jobs: Promise<void>[] = [], text = new TextDecoder();
	let at = 27;
	const size = (): number => { const n = wide ? Number(v.getBigUint64(at, true)) : v.getUint32(at, true); at += wide ? 8 : 4; return n; };
	const block = (end: number): Entry[] => {
		const list: Entry[] = [];
		while (at < end) {
			const stop = size(), count = size();
			size();
			const name = text.decode(file.subarray(at + 1, (at += 1 + file[at]!)));
			if (!stop) break;
			const entry: Entry = { name, props: [], kids: [] };
			for (let i = 0; i < count; i++) {
				const type = String.fromCharCode(file[at++]!), o = at, array = ARRAYS[type];
				if (type === 'S' || type === 'R') {
					const bytes = file.subarray(o + 4, (at += 4 + v.getUint32(o, true)));
					entry.props.push(type === 'R' ? bytes : text.decode(bytes));
				} else if (array) {
					const packed = v.getUint32(o + 4, true), length = packed ? v.getUint32(o + 8, true) : v.getUint32(o, true) * array[0], data = file.subarray(o + 12, (at += 12 + length));
					entry.props.push([]);
					if (packed) jobs.push(inflate(data, 'deflate').then((b) => void (entry.props[i] = array[1](b.buffer as ArrayBuffer))));
					else entry.props[i] = array[1](data.slice().buffer);
				} else {
					const [n, value] = type === 'Y' ? [2, v.getInt16(o, true)] : type === 'I' ? [4, v.getInt32(o, true)] : type === 'F' ? [4, v.getFloat32(o, true)] : type === 'D' ? [8, v.getFloat64(o, true)] : type === 'L' ? [8, Number(v.getBigInt64(o, true))] : [1, file[o]!];
					at += n;
					entry.props.push(value);
				}
			}
			entry.kids = block(stop);
			at = stop;
			list.push(entry);
		}
		return list;
	};
	const all = block(file.length - 160);
	await Promise.all(jobs);
	return all;
};
const readText = (source: string): Entry[] => {
	const words = /;.*|"([^"]*)"|([A-Za-z_]\w*):|([{}])|([^\s,{}";]+)/g;
	const block = (): Entry[] => {
		const list: Entry[] = [];
		for (let m = words.exec(source); m; m = words.exec(source)) {
			const [, string, key, brace, word] = m, entry = list.at(-1);
			if (key) list.push({ name: key, props: [], kids: [] });
			else if (brace === '}') break;
			else if (brace && entry) {
				entry.kids = block();
				// Long lists are in a block of their own.
				if (entry.kids[0]?.name === 'a') entry.props = [entry.kids[0].props as number[]];
			} else if (string !== undefined) entry?.props.push(string);
			else if (word && word[0] !== '*') entry?.props.push(Number.isNaN(+word) ? word : +word);
		}
		return list;
	};
	return block();
};

const kid = (entry: Entry | undefined, name: string): Entry | undefined => entry?.kids.find((k) => k.name === name);
const list = (entry: Entry | undefined, name: string): ArrayLike<number> | undefined => {
	const props = kid(entry, name)?.props;
	return typeof props?.[0] === 'object' ? props[0] : (props as number[] | undefined);
};
const propsOf = (entry: Entry | undefined): Map<string, Value[]> => new Map(kid(entry, 'Properties70')?.kids.map((p) => [p.props[0] as string, p.props.slice(4)]));

/** The order X, Y and Z turn in, by its number. */
const ORDERS = ['012', '021', '120', '102', '201', '210', '012'];
const SECOND = 46186158000;
const MAPS: readonly (readonly [RegExp, MapKey])[] = [
	[/^DiffuseColor$|base_?color(_?map)?$|TEX_color_map$/i, 'baseColorTexture'], [/^NormalMap$|normal(Camera|_?map)$/i, 'normalTexture'], [/^Bump$|bump_?map$/i, 'bumpTexture'],
	[/^EmissiveColor$|emi(ssive|ssion|t)(_?color)?(_?map)?$/i, 'emissiveTexture'], [/metal(ness|lic)(_?map)?$/i, 'metalnessTexture'], [/roughness(_?map)?$/i, 'roughnessTexture'], [/TEX_ao_map$|occlusion(_?map)?$/i, 'occlusionTexture'],
	[/^Transparen/, 'alphaTexture'],
];

/** FBX models, for `loadModel()`: version 6 (2006) and later, with skins, blend shapes, animation, materials, pictures, lights and cameras. */
export const fbx: ModelReader = async (file, { warn, subdivide }) => {
	let top = new TextDecoder('latin1').decode(file.subarray(0, 18)) === 'Kaydara FBX Binary' ? await readBinary(file) : readText(new TextDecoder().decode(file));
	const find = (name: string): Entry | undefined => top.find((e) => e.name === name), version = kid(find('FBXHeaderExtension'), 'FBXVersion')?.props[0] as number;
	if (version >= 6000 && version < 7000) top = (await import('./fbx6.ts')).fromVersion6(top);
	if (!version) throw new Error('ather3d: not an FBX file');
	if (version < 6000) throw new Error(`ather3d: this FBX file is of version ${version / 1000}; save it as 6 or later`);

	const things = new Map<Value, Thing>(), down = new Map<Value, (readonly [Thing, string])[]>(), up = new Map<Value, (readonly [Value, string])[]>();
	for (const entry of find('Objects')?.kids ?? []) {
		const [id, label, type] = entry.props as [Value, string, string];
		things.set(id, { id, kind: entry.name, name: `${label}`.split('\0')[0]!.replace(/^\w+::/, ''), type, entry, props: propsOf(entry) });
	}
	for (const { props } of find('Connections')?.kids ?? []) {
		const [, from, to, via = ''] = props as [string, Value, Value, string?], thing = things.get(from);
		if (!thing) continue;
		down.set(to, [...(down.get(to) ?? []), [thing, via]]);
		up.set(from, [...(up.get(from) ?? []), [to, via]]);
	}
	const under = (of: Thing | undefined, kind: string, type?: string): Thing[] => (down.get(of?.id ?? 0) ?? []).filter(([t]) => t.kind === kind && (!type || t.type === type)).map(([t]) => t);
	const triple = (of: Thing, name: string, or = 0): number[] => [...((of.props.get(name) as number[] | undefined) ?? [or, or, or])];
	const number = (of: Thing, name: string): number | undefined => of.props.get(name)?.[0] as number | undefined;

	// Materials.
	const pictures = new Map<Thing, ModelMap | undefined>(), materials = new Map<Thing, ModelMaterial>();
	const pictureOf = (texture: Thing): ModelMap | undefined => {
		if (texture.kind === 'LayeredTexture') return under(texture, 'Texture').map(pictureOf)[0];
		if (pictures.has(texture)) return pictures.get(texture);
		const name = (e: Entry | undefined): string | undefined => ['RelativeFilename', 'FileName', 'Filename'].map((n) => kid(e, n)?.props[0] as string | undefined).find((s) => s);
		const video = under(texture, 'Video')[0]?.entry, content = kid(video, 'Content')?.props[0], path = name(texture.entry) ?? name(video);
		const [x, y] = triple(texture, 'Translation'), [w, h] = triple(texture, 'Scaling', 1);
		const out = path ? {
			file: path,
			bytes: content instanceof Uint8Array && content.length ? content : typeof content === 'string' && content ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0)) : undefined,
			clamp: number(texture, 'WrapModeU') === 1,
			transform: x || y || w !== 1 || h !== 1 ? { matrix: [w!, 0, 0, h!, x!, 1 - h! - y!] as const } : undefined,
		} : undefined;
		pictures.set(texture, out);
		return out;
	};
	const materialOf = (m: Thing): ModelMaterial => {
		let out = materials.get(m);
		if (out) return out;
		const named = (re: RegExp): Value[] | undefined => [...m.props].find(([k]) => re.test(k))?.[1] as Value[] | undefined;
		const color = (base: string, re?: RegExp): number[] => {
			const factor = number(m, `${base}Factor`) ?? 1;
			return ((m.props.get(`${base}Color`) ?? (re && named(re)) ?? [1, 1, 1]) as number[]).slice(0, 3).map((c) => linear(c) * factor);
		};
		const maps: Partial<Record<MapKey, ModelMap>> = {};
		for (const [t, via] of down.get(m.id) ?? []) {
			const slot = MAPS.find(([re]) => re.test(via))?.[1], picture = slot && pictureOf(t);
			if (picture) maps[slot] ??= picture;
		}
		// A connected picture stands in for the color.
		const [r, g, b] = maps.baseColorTexture ? Array<number>(3).fill(number(m, 'DiffuseFactor') ?? 1) : color('Diffuse', /\|base_?color$/i);
		const clear = triple(m, 'TransparentColor', 1), sheer = number(m, 'Opacity') ?? 1 - (number(m, 'TransparencyFactor') ?? 0) * (clear.reduce((s, c) => s + c, 0) / 3);
		// Nobody means nothing at all: some programs write it so.
		const alpha = sheer > 0 ? sheer : 1;
		const shine = number(m, 'ShininessExponent') ?? number(m, 'Shininess'), matte = /lambert/i.test(`${kid(m.entry, 'ShadingModel')?.props[0]}`);
		const glow = m.props.has('EmissiveColor') ? color('Emissive') : maps.emissiveTexture ? undefined : [0, 0, 0];
		const rough = (named(/\|(specularR|r)oughness$/i)?.[0] as number | undefined) ?? (matte ? 1 : Math.sqrt(2 / ((shine ?? 20) + 2))), data: { -readonly [K in keyof MaterialData]?: MaterialData[K] } = { baseColor: [r!, g!, b!, alpha] };
		if (alpha < 1) data.alphaMode = 'blend';
		// Its own picture's alpha, as most see-through ones have it.
		if (maps.alphaTexture && maps.alphaTexture.file === maps.baseColorTexture?.file) delete maps.alphaTexture, (data.alphaMode ??= 'mask');
		if (!maps.roughnessTexture) data.roughness = rough;
		if (!maps.metalnessTexture) data.metallic = (named(/\|metal(ness|lic)$/i)?.[0] as number | undefined) ?? 0;
		if (glow?.some((c) => c)) data.emissiveFactor = maps.emissiveTexture ? [1, 1, 1] : (glow as [number, number, number]);
		materials.set(m, (out = { name: m.name, data, maps }));
		return out;
	};

	// Geometry.
	const layerOf = (element: Entry | undefined, values: string, indices: string, size: number, change?: (n: number, k: number) => number): Layer | undefined => {
		const data = list(element, values), by = kid(element, 'MappingInformationType')?.props[0], index = `${kid(element, 'ReferenceInformationType')?.props[0]}` === 'Direct' ? undefined : list(element, indices);
		return data?.length ? {
			data: change ? Array.from(data, (n, i) => change(n, i % size)) : data, size,
			at: (corner, point, face) => { const k = by === 'ByPolygonVertex' ? corner : by === 'ByPolygon' ? face : by === 'AllSame' ? 0 : point; return index?.length ? index[k]! : k; },
		} : undefined;
	};
	interface Shape {
		readonly parts: Meshed[];
		readonly channels: Thing[];
		readonly clusters: Thing[];
	}
	const shapes = new Map<Thing, Shape>(), all = [...things.values()].filter((t) => t.kind === 'Geometry');
	const curved = all.some((g) => g.type.startsWith('Nurb')) ? await import('./nurbs.ts') : undefined, isCage = (g: Thing): boolean => subdivide > 0 && kid(g.entry, 'Smoothness')?.props[0] === 2, smoother = all.some(isCage) ? await import('./subdivide.ts') : undefined;
	/** Smooth shapes, and lines: what has no polygons of its own. */
	const plainOf = ({ entry }: Thing): Meshed[] => {
		const raw = list(entry, 'Points') ?? [], line = (positions: Float32Array, indices?: readonly number[]): Meshed[] => [{ group: 0, geometry: looseGeometry('lines', positions, undefined, indices ?? Array.from({ length: positions.length / 3 - 1 }, (_, i) => [i, i + 1]).flat()), from: new Uint32Array(0) }];
		const ends = list(entry, 'PointsIndex');
		if (ends) return line(Float32Array.from(raw), Array.from(ends).flatMap((k, i, on) => (k < 0 || i + 1 === on.length ? [] : [k, on[i + 1]! < 0 ? ~on[i + 1]! : on[i + 1]!])));
		const order = Array.from(list(entry, 'NurbsSurfaceOrder') ?? list(entry, 'Order') ?? []), [ku, kv] = [list(entry, 'KnotVector') ?? list(entry, 'KnotVectorU') ?? [], list(entry, 'KnotVectorV')], [across, down] = kv ? Array.from(list(entry, 'Dimensions') ?? []) : [raw.length / 4, 1];
		// One that closes on itself goes on with its first points.
		const [wide, high] = [ku.length - order[0]!, kv ? kv.length - order[1]! : 1], points: number[] = [];
		for (let j = 0; j < high; j++) for (let i = 0; i < wide; i++) { const o = ((j % down!) * across! + (i % across!)) * 4, w = raw[o + 3]!; points.push(raw[o]! * w, raw[o + 1]! * w, raw[o + 2]! * w, w); }
		if (!(points.length && points.every(Number.isFinite))) return [];
		if (!kv) return line(curved!.alongCurve(points, order[0]! - 1, ku));
		const { normals, uvs, ...faces } = curved!.overSurface(points, wide, [order[0]! - 1, order[1]! - 1], [ku, kv]);
		return makeFaces({ ...faces, normals: { data: normals, size: 3 }, uvs: [{ data: uvs, size: 2 }] });
	};
	const shapeOf = (g: Thing): Shape => {
		let out = shapes.get(g);
		if (out) return out;
		if (g.type !== 'Mesh') {
			shapes.set(g, (out = { parts: plainOf(g), channels: [], clusters: [] }));
			return out;
		}
		const { entry } = g, points = list(entry, 'Vertices') ?? [], ends = list(entry, 'PolygonVertexIndex') ?? [], sizes: number[] = [];
		let first = 0;
		// The last corner of each polygon is turned below zero.
		const corners = Array.from(ends, (k, i) => { if (k < 0) sizes.push(i + 1 - first), (first = i + 1); return k < 0 ? ~k : k; });
		const layer = (name: string): Entry | undefined => kid(entry, `LayerElement${name}`), looks = layerOf(layer('Material'), 'Materials', '', 1), round = layerOf(layer('Smoothing'), 'Smoothing', '', 1);
		const faces: Faces = {
			points, corners, sizes,
			normals: layerOf(layer('Normal'), 'Normals', 'NormalsIndex', 3),
			uvs: entry.kids.filter((k) => k.name === 'LayerElementUV').slice(0, 2).map((k) => layerOf(k, 'UV', 'UVIndex', 2)).filter((l) => l !== undefined),
			colors: layerOf(layer('Color'), 'Colors', 'ColorIndex', 4, (n, k) => (k < 3 ? linear(n) : n)),
			group: looks && ((face) => Math.max(0, looks.data[looks.at!(0, 0, face)] ?? 0)),
			smooth: round && kid(layer('Smoothing'), 'MappingInformationType')?.props[0] === 'ByPolygon' ? (face) => round.data[face] ?? 0 : undefined,
		};
		const sharp = layer('EdgeCrease'), starts = list(entry, 'Edges') ?? [], polygon = sizes.flatMap((n, f) => new Array<number>(n).fill(f)), firsts = sizes.map(((sum) => (n: number) => (sum += n) - n)(0));
		const smooth = isCage(g) ? smoother!.subdivide({ count: points.length / 3, sizes, corners, creases: Array.from(list(sharp, 'EdgeCrease') ?? [], (s, i) => { const at = starts[i]!, f = polygon[at]!; return [corners[at]!, corners[at + 1 < firsts[f]! + sizes[f]! ? at + 1 : firsts[f]!]!, s >= 1 ? Infinity : s * 10] as const; }) }, Math.min(3, subdivide)) : undefined;
		const parts = makeFaces(smooth ? smoother!.smoothFaces(smooth, faces, sizes) : faces), refit = (moves: Float32Array): Float32Array => smooth?.points(moves, 3) ?? moves;
		const channels = under(g, 'Deformer', 'BlendShape').flatMap((d) => under(d, 'Deformer', 'BlendShapeChannel')), pairs: [number, number][][] = [];
		const targets = channels.map((c): [string, Float32Array, Float32Array | undefined] => {
			// The last is the whole of it: those before are its stages.
			const shape = under(c, 'Geometry').at(-1)?.entry, which = list(shape, 'Indexes') ?? [], spread = (to: ArrayLike<number>): Float32Array => {
				const moves = new Float32Array(points.length);
				Array.from(which, (p, i) => { for (let k = 0; k < 3; k++) moves[p * 3 + k] = to[i * 3 + k]!; });
				return refit(moves);
			}, turns = list(shape, 'Normals');
			return [c.name, spread(list(shape, 'Vertices') ?? []), turns?.length === which.length * 3 && Array.from(turns).some((n) => n) ? spread(turns) : undefined];
		});
		const clusters = under(g, 'Deformer', 'Skin').flatMap((d) => under(d, 'Deformer', 'Cluster')).filter((c) => under(c, 'Model').length);
		clusters.forEach(({ entry: c }, joint) => {
			const weights = list(c, 'Weights') ?? [];
			Array.from(list(c, 'Indexes') ?? [], (p, i) => (pairs[p] ??= []).push([joint, weights[i]!]));
		});
		const bones = smooth?.bones(Array.from({ length: points.length / 3 }, (_, i) => pairs[i])) ?? Array.from({ length: points.length / 3 }, (_, i) => pairs[i]), pick = (moves: Float32Array, { from }: Meshed): Float32Array => Float32Array.from({ length: from.length * 3 }, (_, i) => moves[from[Math.floor(i / 3)]! * 3 + (i % 3)]!);
		const full = parts.map((part): Meshed => ({ ...part, geometry: {
			...part.geometry,
			...(clusters.length ? follow(part.from, bones, clusters.length) : {}),
			...(targets.length ? { morphTargets: targets.map(([name, moves, turns]): MorphTarget => ({ name, positions: pick(moves, part), ...(turns ? { normals: pick(turns, part) } : {}) })) } : {}),
		} }));
		shapes.set(g, (out = { parts: full, channels, clusters }));
		return out;
	};

	// Nodes.
	const multiply = (...all: Mat4[]): Mat4 => all.reduce((a, b) => multiplyMat4(createMat4(), a, b));
	const shift = (v: readonly number[], sign = 1): Mat4 => { const m = createMat4(); m.set(v.map((x) => x * sign), 12); return m; };
	const size = (v: readonly number[]): Mat4 => createMat4().map((x, i) => (i % 5 || i === 15 ? x : v[i / 5]!));
	const turn = (v: readonly number[], order = 0): Mat4 => multiply(...[...ORDERS[order]!].reverse().map((axis) => turnAxis(+axis, v[+axis]!)));
	const parentOf = (m: Thing): Thing | undefined => up.get(m.id)?.map(([to]) => things.get(to)).find((t) => t?.kind === 'Model');
	/** `over`: how its parent is scaled, for one that doesn't take that on (Maya's segment scale compensation). */
	const localOf = (m: Thing, t = triple(m, 'Lcl Translation'), r = triple(m, 'Lcl Rotation'), s = triple(m, 'Lcl Scaling', 1), over = parentOf(m) && triple(parentOf(m)!, 'Lcl Scaling', 1)): Mat4 => {
		const free = !number(m, 'RotationActive'), rp = triple(m, 'RotationPivot'), sp = triple(m, 'ScalingPivot'), post = createMat4();
		if (!free) invertMat4(post, turn(triple(m, 'PostRotation')));
		return multiply(shift(t), ...(over && number(m, 'InheritType') === 2 ? [size(over.map((x) => 1 / (x || 1)))] : []), shift(triple(m, 'RotationOffset')), shift(rp), free ? turn(r) : multiply(turn(triple(m, 'PreRotation')), turn(r, number(m, 'RotationOrder')), post), shift(rp, -1), shift(triple(m, 'ScalingOffset')), shift(sp), size(s), shift(sp, -1));
	};
	const root = new SceneNode(), nodes = new Map<Value, SceneNode>([[0, root]]), meshes: ModelMesh[] = [], morphed = new Map<Thing, { node: SceneNode; weights: Float32Array; index: number }[]>();
	const models = [...things.values()].filter((t) => t.kind === 'Model');
	for (const m of models) nodes.set(m.id, place(new SceneNode({ name: m.name }), localOf(m)));
	for (const m of models) (nodes.get(up.get(m.id)?.find(([to]) => nodes.has(to))?.[0] ?? 0) ?? root).add(nodes.get(m.id)!);
	for (const m of models) for (const g of under(m, 'Geometry')) {
		if (!/^(Mesh|Nurbs(Curve|Surface)|Line)$/.test(g.type)) {
			warn(`FBX shapes of type ${g.type || 'none'} are left out: "${m.name}"`);
			continue;
		}
		const { parts, channels, clusters } = shapeOf(g), node = nodes.get(m.id)!, looks = under(m, 'Material');
		// What moves the shape but not the node's children.
		const own = ['Translation', 'Rotation', 'Scaling'].some((k) => m.props.has(`Geometric${k}`)) ? multiply(shift(triple(m, 'GeometricTranslation')), turn(triple(m, 'GeometricRotation')), size(triple(m, 'GeometricScaling', 1))) : undefined;
		const bones = clusters.map((c) => nodes.get(under(c, 'Model')[0]!.id)!), binds = new Float32Array((bones.length + 1) * 16);
		// The last joint is the mesh itself, for vertices that follow no bone.
		clusters.forEach((c, i) => binds.set(multiply(Float32Array.from(list(c.entry, 'Transform') ?? createMat4()), own ?? createMat4()), i * 16));
		binds.set(own ?? createMat4(), bones.length * 16);
		const skin: SkeletonData | undefined = bones.length ? { joints: [...bones, node], inverseBindMatrices: binds } : undefined, weights = Float32Array.from(channels, (c) => (number(c, 'DeformPercent') ?? (kid(c.entry, 'DeformPercent')?.props[0] as number | undefined) ?? 0) / 100);
		for (const { group, geometry } of parts) {
			let at = node;
			if (own || parts.length > 1) node.add((at = new SceneNode({ name: m.name }))), own && place(at, own);
			const look = looks[Math.min(group, looks.length - 1)], each = weights.slice();
			channels.forEach((c, index) => morphed.set(c, [...(morphed.get(c) ?? []), { node: at, weights: each, index }]));
			meshes.push({ node: at, geometry, material: look && materialOf(look), skin, morphWeights: each.length ? each : undefined });
		}
	}

	// Lights shine down their nodes' Y, and cameras look along X.
	for (const m of models) for (const a of under(m, 'NodeAttribute')) {
		const n = (name: string, or: number): number => number(a, name) ?? or, node = nodes.get(m.id)!, rad = Math.PI / 180;
		if (a.type === 'Light') {
			const kind = n('LightType', 0), color = triple(a, 'Color', 1) as [number, number, number], intensity = (n('Intensity', 100) / 100) * Math.PI, direction: Vec3 = [0, -1, 0], reach = { decay: n('DecayType', 0), range: n('EnableFarAttenuation', 0) ? n('FarAttenuationEnd', 0) : 0 }, outer = Math.min(89.9, n('OuterAngle', n('Cone angle', 45)) / 2);
			node.attach(kind === 1 ? { kind: 'directional-light', color, intensity, direction, castShadow: false } : kind === 2 ? { kind: 'spot-light', color, intensity, direction, castShadow: false, angle: outer * rad, penumbra: 1 - Math.min(1, n('InnerAngle', 0) / 2 / outer), ...reach } : { kind: 'point-light', color, intensity, ...reach });
		} else if (a.type === 'Camera') {
			const mode = n('ApertureMode', 2), wide = n('AspectWidth', 320) / n('AspectHeight', 200), fov = n('FieldOfView', 25.115) * rad;
			node.add(new SceneNode({ name: m.name, quaternion: [0, -Math.SQRT1_2, 0, Math.SQRT1_2], attachment: {
				kind: 'camera', near: n('NearPlane', 10), far: n('FarPlane', 4000), reverseZ: true,
				fovRad: mode === 0 ? n('FieldOfViewY', 40) * rad : mode === 1 ? 2 * Math.atan(Math.tan(fov / 2) / wide) : mode === 3 ? 2 * Math.atan((n('FilmHeight', 0.612) * 12.7) / n('FocalLength', 34.9)) : fov,
				...(n('CameraProjectionType', 0) ? { ortho: { halfHeight: 15 * n('OrthoZoom', 1) } } : {}),
			} }));
		}
	}

	// Animation.
	const curveOf = ({ entry }: Thing): { times: number[]; at: (t: number) => number } => {
		const times = Array.from(list(entry, 'KeyTime') ?? [], (t) => t / SECOND), values = list(entry, 'KeyValueFloat') ?? [], flags: number[] = [], data = list(entry, 'KeyAttrDataFloat') ?? [];
		const kinds = list(entry, 'KeyAttrFlags') ?? [];
		// Keys in a row that are alike share what says how they go on.
		Array.from(list(entry, 'KeyAttrRefCount') ?? [], (n, i) => { while (n-- > 0) flags.push(i); });
		return { times, at: (t) => {
			let i = times.length - 1;
			while (i > 0 && times[i]! > t) i--;
			const a = values[i]!, b = values[i + 1], kind = kinds[flags[i]!] ?? 4, gap = times[i + 1]! - times[i]!;
			if (b === undefined || t <= times[i]!) return a;
			const u = (t - times[i]!) / gap, v = 1 - u, o = flags[i]! * 4;
			if (kind & 2) return kind & 256 ? b : a;
			return kind & 8 ? v * v * (1 + 2 * u) * a + u * u * (3 - 2 * u) * b + u * v * v * gap * data[o]! - u * u * v * gap * data[o + 1]! : a * v + b * u;
		} };
	};
	const timesOf = (curves: readonly ({ times: number[] } | undefined)[]): number[] => fill(curves.flatMap((c) => c?.times ?? []));
	const animations = [...things.values()].filter((t) => t.kind === 'AnimationStack').flatMap((stack) => {
		type Curves = (ReturnType<typeof curveOf> | undefined)[];
		/** What moves each node's place, turn and size: a base layer, and those that add to it or go over it. */
		const moves = new Map<Thing, Record<string, { curves: Curves; mode: number; weight: number }[]>>(), tracks: KeyframeTrack[] = [], faces = new Map<Float32Array, { node: SceneNode; by: Map<number, ReturnType<typeof curveOf>> }>();
		const curves = (n: Thing | undefined): Curves => ['X', 'Y', 'Z'].map((axis) => { const c = (down.get(n?.id ?? '') ?? []).find(([t, via]) => t.kind === 'AnimationCurve' && via === `d|${axis}`)?.[0]; return c && curveOf(c); });
		for (const layer of under(stack, 'AnimationLayer').filter((l) => !number(l, 'Mute'))) for (const n of under(layer, 'AnimationCurveNode')) for (const [to, via] of up.get(n.id) ?? []) {
			const target = things.get(to);
			if (target?.kind === 'Model') {
				const own = moves.get(target) ?? {};
				moves.set(target, own);
				(own[via] ??= []).push({ curves: curves(n), mode: number(layer, 'BlendMode') ?? 0, weight: (number(layer, 'Weight') ?? 100) / 100 });
			}
			else if (target && via === 'DeformPercent') for (const { node, weights, index } of morphed.get(target) ?? []) {
				const c = under(n, 'AnimationCurve')[0];
				if (!faces.has(weights)) faces.set(weights, { node, by: new Map() });
				if (c) faces.get(weights)!.by.set(index, curveOf(c));
			}
		}
		for (const [m, how] of moves) {
			const above = parentOf(m), over = above && moves.get(above);
			const at = (of: Thing, by: typeof how | undefined, via: string, t: number): number[] => triple(of, via, +(via === 'Lcl Scaling')).map((x, k) => (by?.[via] ?? []).reduce((now, { curves: c, mode, weight }, i) => {
				const v = c[k]?.at(t);
				return v === undefined ? now : !i ? v : mode ? now + (v - now) * weight : via === 'Lcl Scaling' ? now * (1 + (v - 1) * weight) : now + v * weight;
			}, x));
			const times = timesOf([...Object.values(how), ...(over && number(m, 'InheritType') === 2 ? [over['Lcl Scaling'] ?? []] : [])].flat().flatMap((l) => l.curves));
			if (times.length) tracks.push(...bake(nodes.get(m.id)!, times, (t) => localOf(m, at(m, how, 'Lcl Translation', t), at(m, how, 'Lcl Rotation', t), at(m, how, 'Lcl Scaling', t), above && at(above, over, 'Lcl Scaling', t))));
		}
		for (const [weights, { node, by }] of faces) {
			const times = timesOf([...by.values()]);
			if (times.length) tracks.push({ target: node, path: 'weights', times: new Float32Array(times), values: Float32Array.from(times.flatMap((t) => Array.from(weights, (w, i) => { const c = by.get(i); return c ? c.at(t) / 100 : w; }))), interpolation: 'LINEAR' });
		}
		return clipOf(stack.name, tracks);
	});
	const settings = propsOf(find('GlobalSettings')), axis = settings.get('UpAxis')?.[0] as number | undefined;
	return { root, meshes, animations, up: (['x', 'y', 'z'] as const)[axis ?? 1] ?? 'y', meters: ((settings.get('UnitScaleFactor')?.[0] as number | undefined) ?? 1) / 100 };
};
