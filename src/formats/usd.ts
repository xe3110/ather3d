// USD: text and compact files, and the .usdz archives that iPhones, Macs and Reality Composer save.
import type { KeyframeTrack } from '../animation/index.ts';
import { SceneNode, type MaterialData, type SkeletonData } from '../core/index.ts';
import { composeTRS, createMat4, invertMat4, multiplyMat4, type Mat4, type Quat, type Vec3 } from '../math/index.ts';
import { looseGeometry, makeFaces, type Faces, type Layer, type Meshed } from './faces.ts';
import type { MapKey, ModelMap, ModelMaterial, ModelMesh, ModelReader } from './load.ts';
import type { GraphNode } from './mtlx.ts';
import { bake, clipOf, fill, follow, place, turnAxis } from './pose.ts';
import { unzip } from './zip.ts';

/** @internal */
export type Fields = Record<string, unknown>;
/** @internal Variants are among the kids, as `{set=variant}`. */
export interface Prim {
	fields: Fields;
	props: Map<string, Fields>;
	kids: Map<string, Prim>;
}
/** @internal */
export interface Refer {
	readonly file: string;
	readonly path: string;
	/** Where in time it goes, and how much slower. */
	readonly offset?: number;
	readonly scale?: number;
}
/** @internal */
export interface Samples {
	readonly times: number[];
	readonly values: unknown[];
}
type Numbers = ArrayLike<number>;

/** `strong` with what only `weak` says. */
const merge = (strong: Prim, weak: Prim): Prim => {
	const fields = (a: Fields, b: Fields): Fields => ({ ...b, ...a });
	const props = new Map(strong.props), kids = new Map(strong.kids);
	for (const [name, prop] of weak.props) props.set(name, fields(props.get(name) ?? {}, prop));
	for (const [name, kid] of weak.kids) kids.set(name, kids.has(name) ? merge(kids.get(name)!, kid) : kid);
	const out = fields(strong.fields, weak.fields), [a, b] = [strong, weak].map((p) => p.fields['specifier'] as number | undefined);
	// Something defined stays so, whoever goes over it.
	if (a !== undefined || b !== undefined) out['specifier'] = a === 0 || b === 0 ? 0 : a ?? b;
	const pick = [weak, strong].map((p) => p.fields['variantSelection'] as Fields | undefined);
	if (pick[0] || pick[1]) out['variantSelection'] = { ...pick[0], ...pick[1] };
	return { fields: out, props, kids };
};
/** A prim from under `from` as one under `to`: what it points at moves with it, and what `at` says of its times. */
const move = (prim: Prim, from: string, to: string, at?: (time: number) => number): Prim => {
	const path = (p: string): string => (p === from || p.startsWith(from === '/' ? '/' : `${from}/`) || p.startsWith(`${from}.`) ? to + p.slice(from === '/' ? 0 : from.length) : p);
	return {
		fields: Object.fromEntries(Object.entries(prim.fields).map(([k, v]) => [k, k === 'inheritPaths' || k === 'specializes' ? (v as string[]).map(path) : v])),
		props: new Map([...prim.props].map(([name, prop]) => [name, { ...prop, ...(at && samplesOf(prop) ? { timeSamples: { ...samplesOf(prop)!, times: samplesOf(prop)!.times.map(at) } } : {}), ...Object.fromEntries(['connectionPaths', 'targetPaths'].filter((k) => prop[k]).map((k) => [k, (prop[k] as string[]).map(path)])) }])),
		kids: new Map([...prim.kids].map(([name, kid]) => [name, move(kid, from, to, at)])),
	};
};
/** A file named in another, by its place next to that one. */
const join = (from: string, to: string): string => [...from.split('/').slice(0, -1), ...to.split('/')].reduce((path: string[], part) => {
	if (part === '..' && path.length && path.at(-1) !== '..') path.pop();
	else if (part && part !== '.') path.push(part);
	return path;
}, []).join('/');
const primAt = (root: Prim, path: string): Prim | undefined => path.split('/').reduce((p: Prim | undefined, name) => (name ? p?.kids.get(name) : p), root);

/** Between two samples, number by number. */
const between = (a: unknown, b: unknown, u: number): unknown => typeof a === 'number' && typeof b === 'number' ? a + (b - a) * u
	: u && a && b && typeof a === 'object' && typeof (a as number[])[0] === 'number' && (a as number[]).length === (b as number[]).length ? Array.from(a as number[], (x, i) => x + ((b as number[])[i]! - x) * u) : a;
const samplesOf = (prop: Fields | undefined): Samples | undefined => { const s = prop?.['timeSamples'] as Samples | undefined; return s?.times.length ? s : undefined; };
/** What a property is at a time; without one, as it is at rest. */
const valueAt = (prop: Fields | undefined, time?: number): unknown => {
	const s = samplesOf(prop);
	if (!s || (time === undefined && prop!['default'] !== undefined)) return prop?.['default'];
	const t = time ?? s.times[0]!;
	let i = s.times.length - 1;
	while (i > 0 && s.times[i]! > t) i--;
	const from = s.times[i]!, to = s.times[i + 1];
	return to === undefined || t <= from ? s.values[i] : between(s.values[i], s.values[i + 1], (t - from) / (to - from));
};
const targetsOf = (prop: Fields | undefined): readonly string[] => (prop?.['targetPaths'] ?? prop?.['connectionPaths'] ?? []) as string[];

const rateOf = (layer: Prim): number => (layer.fields['timeCodesPerSecond'] ?? layer.fields['framesPerSecond'] ?? 24) as number;
/** The times, in seconds, of what a layer of that rate refers to. */
const shiftOf = ({ offset = 0, scale = 1 }: Refer, rate: number): ((time: number) => number) | undefined => (offset || scale !== 1 ? (t) => t * scale + offset / rate : undefined);

/** Reads a layer and what it refers to, as one tree. */
const compose = async (main: string, read: (name: string) => Promise<Uint8Array>, warn: (message: string) => void): Promise<Prim> => {
	const layers = new Map<string, Promise<Prim>>();
	const open = (name: string, depth = 0): Promise<Prim> => {
		let layer = layers.get(name);
		if (!layer) layers.set(name, (layer = (async () => {
			const file = await read(name), resolve = (to: string): string => (/^(\w\w+:|\/)/.test(to) || !to ? to : join(name, to));
			if (new TextDecoder('latin1').decode(file.subarray(0, 8)) === 'PXR-USDC') return (await import('./usdc.ts')).readBinary(file, resolve);
			const text = new TextDecoder().decode(file);
			if (!/^\s*#usda/.test(text)) throw new Error(`ather3d: ${name || 'this'} is not a USD file`);
			return (await import('./usda.ts')).readText(text, resolve);
		})().then(async (own) => {
			// Each layer counts time at a rate of its own: seconds, from here on.
			const rate = rateOf(own), tick = (p: Prim): void => {
				for (const prop of p.props.values()) { const s = samplesOf(prop); if (s) prop['timeSamples'] = { ...s, times: s.times.map((t) => t / rate) }; }
				p.kids.forEach(tick);
			};
			tick(own);
			for (const under of (own.fields['subLayers'] ?? []) as Refer[]) {
				if (depth < 16) own = merge(own, await open(under.file, depth + 1).then((layer) => move(layer, '/', '/', shiftOf(under, rate)), (e: Error) => (warn(`a layer is left out: ${e.message}`), { fields: {}, props: new Map(), kids: new Map() })));
			}
			return own;
		})));
		return layer;
	};
	const settle = async (prim: Prim, path: string, layer: Prim, picks: Fields, depth: number): Promise<Prim> => {
		const { references = [], payload = [], inheritPaths = [], specializes = [] } = prim.fields as Record<string, readonly unknown[]>;
		let out = prim;
		const chosen = { ...(prim.fields['variantSelection'] as Fields | undefined), ...picks };
		/** What the chosen variants add, and those within them. */
		const choose = (): void => {
			for (let more = true; more; ) {
				more = false;
				for (const [name, kid] of out.kids) {
					const [, set, variant] = /^\{(.*?)=(.*)\}$/.exec(name) ?? [];
					if (set === undefined) continue;
					out = { ...out, kids: new Map([...out.kids].filter(([k]) => k !== name)) };
					if ((chosen[set] ?? (out.fields['variantSelection'] as Fields | undefined)?.[set]) === variant) (out = merge(out, kid)), (more = true);
				}
			}
		};
		choose();
		const later = out === prim ? { references, payload } : (out.fields as { references?: Refer[]; payload?: Refer[] });
		if (depth < 32) {
			for (const from of [...inheritPaths, ...specializes] as string[]) {
				const base = primAt(layer, from);
				if (base) out = merge(out, move(await settle(base, from, layer, chosen, depth + 1), from, path));
			}
			for (const refer of [...(later.references ?? []), ...(later.payload ?? [])] as Refer[]) {
				const { file, path: at } = refer;
				const other = file ? await open(file).catch((e: Error) => void warn(`${path} is left out: ${e.message}`)) : layer;
				const from = at || `/${(other?.fields['defaultPrim'] as string | undefined) ?? other?.kids.keys().next().value ?? ''}`, base = other && primAt(other, from);
				if (base) out = merge(out, move(await settle(base, from, other, chosen, depth + 1), from, path, shiftOf(refer, rateOf(layer))));
			}
		}
		const kids = new Map<string, Prim>();
		for (const [name, kid] of out.kids) kids.set(name, await settle(kid, `${path === '/' ? '' : path}/${name}`, layer, {}, depth + 0));
		const { references: _, payload: __, inheritPaths: ___, specializes: ____, ...fields } = out.fields;
		return { ...out, fields, kids };
	};
	const top = await open(main);
	return settle(top, '/', top, {}, 0);
};

/** The edges and points of a cage that stay sharp. */
const edges = (get: (name: string) => unknown, corners: Numbers): { creases: [number, number, number][]; spikes: Map<number, number> } => {
	const all = (name: string): number[] => Array.from((get(name) ?? []) as Numbers), at = all('creaseIndices'), sharp = all('creaseSharpnesses'), lengths = all('creaseLengths'), each = sharp.length !== lengths.length, creases: [number, number, number][] = [], of = new Map<number, number>();
	const hard = (s = 0): number => (s >= 10 ? Infinity : s);
	let i = 0;
	lengths.forEach((n, c) => { for (let k = 1; k < n; k++) creases.push([at[i + k - 1]!, at[i + k]!, hard(sharp[each ? creases.length : c])]); i += n; });
	const spikes = new Map(all('cornerIndices').map((p, k) => [p, hard(all('cornerSharpnesses')[k])]));
	// The corners of an open sheet stay where they are.
	for (let c = 0; c < corners.length; c++) of.set(corners[c]!, (of.get(corners[c]!) ?? 0) + 1);
	if ((get('interpolateBoundary') ?? 'edgeAndCorner') === 'edgeAndCorner') for (const [p, n] of of) if (n === 1) spikes.set(p, Infinity);
	return { creases, spikes };
};

/** USD models, for `loadModel()`: `.usdz`, `.usd`, `.usdc` and `.usda`, with the files they refer to, the variants they choose, skins, blend shapes, animation, lights and cameras. */
export const usd: ModelReader = async (file, { read: fetched, warn, subdivide }) => {
	const zip = file[0] === 80 && file[1] === 75 ? unzip(file) : null;
	const main = zip ? [...zip.keys()].find((name) => /\.usd[ac]?$/i.test(name)) : '';
	if (main === undefined) throw new Error('ather3d: the USDZ file has no USD file in it');
	const read = async (name: string): Promise<Uint8Array> => {
		if (name === main && !zip) return file;
		const inside = zip?.get(name);
		return inside ? inside() : fetched(name);
	};
	const stage = await compose(main, read, warn), root = new SceneNode(), meshes: ModelMesh[] = [], tracks: KeyframeTrack[] = [];
	const propAt = (path: string): Fields | undefined => { const dot = path.lastIndexOf('.'); return primAt(stage, path.slice(0, dot))?.props.get(path.slice(dot + 1)); };

	// What only some files have loads for those.
	const kinds = new Set<unknown>(), seek = (p: Prim): void => { kinds.add(p.fields['typeName']).add(`${valueAt(p.props.get('info:id'))}`.slice(0, 3)), p.kids.forEach(seek); }, has = (what: RegExp): boolean => [...kinds].some((k) => what.test(`${k}`));
	seek(stage);
	const smoothed = (p: Prim): boolean => { const how = valueAt(p.props.get('subdivisionScheme')); return subdivide > 0 && (how === 'catmullClark' || (how === undefined && !p.props.has('normals') && !p.props.has('primvars:normals'))); }, any = (p: Prim): boolean => (p.fields['typeName'] === 'Mesh' && smoothed(p)) || [...p.kids.values()].some(any);
	const [shown, lit, curves, nurbs, mtlx, smoother] = await Promise.all([
		has(/^(Cube|Sphere|Cylinder|Cone|Capsule)$/) ? import('./usd-shapes.ts') : undefined, has(/Light(_1)?$|^Camera$/) ? import('./usd-lights.ts') : undefined, has(/^(Basis|Nurbs)Curves$/) ? import('./usd-curves.ts') : undefined,
		has(/^Nurbs/) ? import('./nurbs.ts') : undefined, has(/^ND_$/) ? import('./mtlx.ts') : undefined, any(stage) ? import('./subdivide.ts') : undefined,
	]);

	// Materials.
	/** Where a property's value comes from: itself, or what it is connected to, however far. */
	const source = (path: string, depth = 0): { path: string; prop: Fields | undefined } => {
		const prop = propAt(path), [to] = (prop?.['connectionPaths'] ?? []) as string[];
		return to && depth < 16 ? source(to, depth + 1) : { path, prop };
	};
	/** A shader of MaterialX, as `mtlx.ts` asks of it. */
	const nodeAt = (path: string): GraphNode => ({
		kind: mtlx!.kindOf(`${valueAt(primAt(stage, path)?.props.get('info:id'))}`),
		input(name) {
			const [own, about] = name.split(':'), { path: at, prop } = source(`${path}.inputs:${own}`), dot = at.lastIndexOf('.outputs:');
			return about ? (prop?.['colorSpace'] as string | undefined) : dot > 0 && valueAt(prop) === undefined ? { node: nodeAt(at.slice(0, dot)), out: at.slice(dot + 9) } : (valueAt(prop) as number | undefined);
		},
	});
	const materials = new Map<string, ModelMaterial & { uv: string | undefined }>();
	const materialOf = (path: string | undefined): (ModelMaterial & { uv: string | undefined }) | undefined => {
		const prim = path && primAt(stage, path);
		if (!prim) return undefined;
		let out = materials.get(path);
		if (out) return out;
		const input = (shader: string, name: string): { path: string; value: unknown } => { const s = source(`${shader}.inputs:${name}`); return { path: s.path, value: valueAt(s.prop) }; };
		const shaders = [...prim.props.keys()].filter((k) => /^outputs:(\w+:)?surface$/.test(k)).map((k) => source(`${path}.${k}`).path.replace(/\.[^/]*$/, '')), shader = shaders.find((p) => valueAt(primAt(stage, p)?.props.get('info:id')) === 'UsdPreviewSurface'), rich = !shader && mtlx && shaders.map(nodeAt).find((n) => mtlx.isSurface(n.kind));
		if (rich) {
			materials.set(path, (out = mtlx.surfaceOf(path.split('/').pop()!, rich, warn)));
			return out;
		}
		const maps: Partial<Record<MapKey, ModelMap>> = {}, data: { -readonly [K in keyof MaterialData]?: MaterialData[K] } = {};
		let uv: string | undefined;
		if (shader) {
			const picture = (name: string): { map: ModelMap; scale: Numbers | undefined; from: string } | undefined => {
				const { path: at } = input(shader, name), texture = at.replace(/\.[^/]*$/, ''), name2 = input(texture, 'file').value;
				if (typeof name2 !== 'string' || !name2 || texture === shader) return undefined;
				// Its place in the picture may be moved on the way.
				let st = input(texture, 'st').path.replace(/\.[^/]*$/, ''), transform: ModelMap['transform'];
				if (valueAt(primAt(stage, st)?.props.get('info:id')) === 'UsdTransform2d') {
					const [w, h] = (input(st, 'scale').value ?? [1, 1]) as number[], [x, y] = (input(st, 'translation').value ?? [0, 0]) as number[], a = (((input(st, 'rotation').value ?? 0) as number) * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)];
					// Both V's run down here, where USD's run up.
					if (w !== 1 || h !== 1 || x || y || a) transform = { matrix: [c * w!, -s * w!, s * h!, c * h!, x! - s * h!, 1 - y! - c * h!] };
					st = input(st, 'in').path.replace(/\.[^/]*$/, '');
				}
				const reader = input(st, 'varname').value;
				if (typeof reader === 'string') uv ??= reader;
				return { map: { file: name2, clamp: /clamp|black/.test(`${input(texture, 'wrapS').value}`), transform }, scale: input(texture, 'scale').value as Numbers | undefined, from: at.slice(texture.length + 1) };
			};
			const number = (name: string, or: number): number => { const v = input(shader, name).value; return typeof v === 'number' ? v : or; };
			const color = (name: string, or: number): [number, number, number] => { const v = input(shader, name).value; return Array.isArray(v) ? (v.slice(0, 3) as [number, number, number]) : [or, or, or]; };
			const slot = (name: string, key: MapKey): ReturnType<typeof picture> => { const p = picture(name); if (p) maps[key] = p.map; return p; };
			const base = slot('diffuseColor', 'baseColorTexture'), glow = slot('emissiveColor', 'emissiveTexture'), clear = picture('opacity'), cut = number('opacityThreshold', 0), alpha = clear ? 1 : number('opacity', 1);
			const tint = base ? base.scale ?? [1, 1, 1] : color('diffuseColor', 0.18), light = glow ? Array.from(glow.scale ?? [1, 1, 1]).slice(0, 3) : color('emissiveColor', 0);
			data.baseColor = [tint[0]!, tint[1]!, tint[2]!, alpha];
			if (light.some((c) => c)) data.emissiveFactor = light as [number, number, number];
			data.alphaMode = cut > 0 ? 'mask' : clear || alpha < 1 ? 'blend' : 'opaque';
			if (cut > 0) data.alphaCutoff = cut;
			if (clear && !(clear.from === 'outputs:a' && clear.map.file === base?.map.file)) maps.alphaTexture = clear.map;
			data.roughness = slot('roughness', 'roughnessTexture')?.scale?.[1] ?? (maps.roughnessTexture ? 1 : number('roughness', 0.5));
			data.metallic = slot('metallic', 'metalnessTexture')?.scale?.[2] ?? (maps.metalnessTexture ? 1 : number('metallic', 0));
			slot('normal', 'normalTexture');
			slot('occlusion', 'occlusionTexture');
		} else warn(`the material ${path} has neither a UsdPreviewSurface nor a MaterialX surface that can be read`);
		materials.set(path, (out = { name: path.split('/').pop()!, data, maps, uv }));
		return out;
	};

	// Where nodes are.
	const matrixAt = (prim: Prim, time?: number): Mat4 => {
		let m = createMat4();
		for (const name of (valueAt(prim.props.get('xformOpOrder')) ?? []) as string[]) {
			const back = name.startsWith('!invert!'), op = name.replace('!invert!', ''), kind = op.split(':')[1], v = valueAt(prim.props.get(op), time), one = createMat4();
			if (v === undefined) continue;
			if (kind === 'transform') one.set(v as Numbers);
			else if (kind === 'translate') one.set(v as Numbers, 12);
			else if (kind === 'scale') [0, 1, 2].forEach((k) => (one[k * 5] = (v as Numbers)[k]!));
			else if (kind === 'orient') { const q = v as number[], n = Math.hypot(...q) || 1; composeTRS(one, [0, 0, 0], q.map((x) => x / n) as Quat, [1, 1, 1]); }
			else for (const axis of kind!.slice(6)) one.set(multiplyMat4(createMat4(), turnAxis('XYZ'.indexOf(axis), typeof v === 'number' ? v : (v as Numbers)['XYZ'.indexOf(axis)]!), one));
			if (back) invertMat4(one, one.slice());
			m = multiplyMat4(createMat4(), m, one);
		}
		return m;
	};

	// Skeletons.
	interface Rig {
		readonly joints: readonly string[];
		readonly nodes: readonly SceneNode[];
		readonly binds: Numbers;
		readonly motion: Prim | undefined;
	}
	const nodes = new Map<string, SceneNode>(), rigs = new Map<string, Rig>(), later: (() => void)[] = [];
	const rigOf = (path: string, motionPath: string | undefined): Rig | undefined => {
		const prim = primAt(stage, path), under = nodes.get(path);
		if (!prim || !under) return undefined;
		let rig = rigs.get(path);
		if (rig) return rig;
		const joints = (valueAt(prim.props.get('joints')) ?? []) as string[], rest = valueAt(prim.props.get('restTransforms')) as Numbers | undefined, binds = (valueAt(prim.props.get('bindTransforms')) ?? rest ?? []) as Numbers, by = new Map<string, SceneNode>();
		const made = joints.map((joint, i) => {
			const cut = joint.lastIndexOf('/'), node = new SceneNode({ name: joint.slice(cut + 1) });
			if (rest) place(node, Array.from(rest).slice(i * 16, i * 16 + 16));
			// Parents come before what hangs from them.
			(by.get(joint.slice(0, Math.max(0, cut))) ?? under).add(node);
			by.set(joint, node);
			return node;
		});
		const motion = primAt(stage, targetsOf(prim.props.get('skel:animationSource'))[0] ?? motionPath ?? '//none');
		rigs.set(path, (rig = { joints, nodes: made, binds, motion }));
		if (motion?.fields['typeName'] !== 'SkelAnimation') return rig;
		const moved = (valueAt(motion.props.get('joints')) ?? joints) as string[];
		for (const [name, track, n] of [['translations', 'translation', 3], ['rotations', 'rotation', 4], ['scales', 'scale', 3]] as const) {
			const prop = motion.props.get(name), s = samplesOf(prop), still = prop?.['default'] as Numbers | undefined;
			moved.forEach((joint, i) => {
				const target = by.get(joint);
				if (!target) return;
				const part = (v: unknown): number[] => Array.from(v as Numbers).slice(i * n, i * n + n);
				if (!s && still) { const v = part(still); if (n === 4) target.setQuaternion(...(v as Quat)); else if (track === 'scale') target.setScale(...(v as Vec3)); else target.setPosition(...(v as Vec3)); }
				if (s) tracks.push({ target, path: track, times: new Float32Array(s.times), values: Float32Array.from(s.values.flatMap(part)), interpolation: 'LINEAR' });
			});
		}
		return rig;
	};

	// Geometry.
	/** A property of points, corners or faces, as something `makeFaces()` can read. */
	const layerOf = (prim: Prim, name: string, size: number, or = 'constant'): Layer | undefined => {
		const prop = prim.props.get(name), data = valueAt(prop) as Numbers | undefined, how = (prop?.['interpolation'] as string | undefined) ?? or, index = valueAt(prim.props.get(`${name}:indices`)) as Numbers | undefined;
		return data?.length ? { data, size, at: (corner, point, face) => { const k = how === 'faceVarying' ? corner : how === 'uniform' ? face : how === 'constant' ? 0 : point; return index?.length ? index[k]! : k; } } : undefined;
	};
	const colorsOf = (prim: Prim): Layer | undefined => {
		const color = layerOf(prim, 'primvars:displayColor', 3), alpha = layerOf(prim, 'primvars:displayOpacity', 1);
		if (!color || !alpha) return color;
		// Color and alpha may each have a way of their own: worked out corner by corner.
		const seen: number[] = [];
		return { size: 4, data: seen, at: (corner, point, face) => { const [c, a] = [color.at!(corner, point, face) * 3, alpha.at!(corner, point, face)]; return seen.push(color.data[c]!, color.data[c + 1]!, color.data[c + 2]!, alpha.data[a] ?? 1) / 4 - 1; } };
	};
	interface Bound {
		readonly material?: string | undefined;
		readonly skeleton?: string | undefined;
		readonly motion?: string | undefined;
	}
	const boundOf = (prim: Prim, from: Bound): Bound => ({
		material: targetsOf(prim.props.get('material:binding') ?? prim.props.get('material:binding:preview'))[0] ?? from.material,
		skeleton: targetsOf(prim.props.get('skel:skeleton'))[0] ?? from.skeleton,
		motion: targetsOf(prim.props.get('skel:animationSource'))[0] ?? from.motion,
	});
	const lookOf = (prim: Prim, path: string | undefined): ModelMaterial | undefined => {
		const look = materialOf(path), sides = !!valueAt(prim.props.get('doubleSided'));
		if (!look || !sides) return look ?? (sides ? DOUBLE : undefined);
		const key = `${path} 2`;
		if (!materials.has(key)) materials.set(key, { ...look, data: { ...look.data, doubleSided: true } });
		return materials.get(key);
	};
	const DOUBLE: ModelMaterial = { name: 'plain', data: { baseColor: [0.8, 0.8, 0.8, 1], roughness: 0.7, doubleSided: true } }, PAINTED: ModelMaterial = { name: 'plain', data: { roughness: 0.7, doubleSided: true } };
	const show = (prim: Prim, node: SceneNode, bound: Bound): void => {
		const get = (name: string): unknown => valueAt(prim.props.get(name)), points = get('points') as Numbers | undefined, sizes = get('faceVertexCounts') as Numbers | undefined, corners = valueAt(prim.props.get('faceVertexIndices')) as Numbers | undefined;
		if (!points?.length || !sizes || !corners?.length) return;
		const subsets = [...prim.kids].filter(([, k]) => k.fields['typeName'] === 'GeomSubset' && (valueAt(k.props.get('elementType')) ?? 'face') === 'face' && targetsOf(k.props.get('material:binding')).length), of = new Int32Array(sizes.length);
		subsets.forEach(([, k], i) => Array.from((valueAt(k.props.get('indices')) ?? []) as Numbers, (face) => (of[face] = i + 1)));
		Array.from((valueAt(prim.props.get('holeIndices')) ?? []) as Numbers, (face) => (of[face] = -1));
		const looks = [bound.material, ...subsets.map(([, k]) => boundOf(k, bound).material)], uvName = looks.map((m) => materialOf(m)?.uv).find((n) => n && prim.props.has(`primvars:${n}`));
		const uvNames = [uvName && `primvars:${uvName}`, ...[...prim.props].filter(([n, p]) => /^primvars:[^:]+$/.test(n) && /^(texCoord|float)2/.test(`${p['typeName']}`)).map(([n]) => n)].filter((n, i, all) => n && all.indexOf(n) === i).slice(0, 2) as string[];
		const cage: Faces = {
			points, sizes, corners, group: (face) => of[face]!, flip: valueAt(prim.props.get('orientation')) === 'leftHanded',
			normals: layerOf(prim, 'primvars:normals', 3) ?? layerOf(prim, 'normals', 3, 'vertex'), uvs: uvNames.map((n) => layerOf(prim, n, 2)).filter((l) => l !== undefined), colors: colorsOf(prim),
		};
		const smooth = smoother && smoothed(prim) ? smoother.subdivide({ count: points.length / 3, sizes, corners, ...edges(get, corners) }, Math.min(3, subdivide)) : undefined, parts = makeFaces(smooth ? smoother!.smoothFaces(smooth, cage, sizes) : cage);
		const shapes = targetsOf(prim.props.get('skel:blendShapeTargets')).map((p) => primAt(stage, p)), shapeNames = (valueAt(prim.props.get('skel:blendShapes')) ?? []) as string[];
		const [moves, turns] = ['offsets', 'normalOffsets'].map((name) => shapes.map((shape) => {
			const offsets = (valueAt(shape?.props.get(name)) ?? []) as Numbers, to = valueAt(shape?.props.get('pointIndices')) as Numbers | undefined, all = new Float32Array(points.length);
			for (let i = 0; i < offsets.length; i++) all[(to ? to[Math.floor(i / 3)]! : Math.floor(i / 3)) * 3 + (i % 3)] = offsets[i]!;
			return offsets.length || name === 'offsets' ? smooth?.points(all, 3) ?? all : undefined;
		})) as [Float32Array[], (Float32Array | undefined)[]], pick = (m: Float32Array, from: Uint32Array): Float32Array => Float32Array.from({ length: from.length * 3 }, (_, k) => m[from[Math.floor(k / 3)]! * 3 + (k % 3)]!);
		parts.forEach(({ group, geometry, from }: Meshed, index) => {
			let own = node, shape = geometry, skin: SkeletonData | undefined, weights: Float32Array | undefined;
			if (index) node.add((own = new SceneNode({ name: node.name })));
			const rig = bound.skeleton ? rigOf(bound.skeleton, bound.motion) : undefined, joints = prim.props.get('primvars:skel:jointIndices'), which = valueAt(joints) as Numbers | undefined, much = valueAt(prim.props.get('primvars:skel:jointWeights')) as Numbers | undefined;
			if (rig && which && much) {
				const rigid = joints!['interpolation'] === 'constant', n = rigid ? which.length : which.length / (points.length / 3), names = valueAt(prim.props.get('skel:joints')) as string[] | undefined, shift = Float32Array.from((valueAt(prim.props.get('primvars:skel:geomBindTransform')) ?? createMat4()) as Numbers);
				const pairs = Array.from({ length: points.length / 3 }, (_, p) => Array.from({ length: n }, (_, k) => { const at = (rigid ? 0 : p * n) + k, j = which[at]!; return [names ? rig.joints.indexOf(names[j]!) : j, much[at]!] as const; }));
				const inverse = new Float32Array(rig.joints.length * 16);
				rig.joints.forEach((_, j) => { const back = createMat4(); invertMat4(back, Float32Array.from(Array.from(rig.binds).slice(j * 16, j * 16 + 16))); inverse.set(multiplyMat4(createMat4(), back, shift), j * 16); });
				skin = { joints: rig.nodes, inverseBindMatrices: inverse };
				shape = { ...shape, ...follow(from, smooth?.bones(pairs) ?? pairs) };
			}
			if (moves.length) {
				shape = { ...shape, morphTargets: moves.map((m, i) => ({ name: shapeNames[i] ?? `${i}`, positions: pick(m, from), ...(turns[i] ? { normals: pick(turns[i]!, from) } : {}) })) };
				weights = new Float32Array(moves.length);
				const motion = rig?.motion ?? (bound.motion ? primAt(stage, bound.motion) : undefined), order = (valueAt(motion?.props.get('blendShapes')) ?? []) as string[], prop = motion?.props.get('blendShapeWeights'), s = samplesOf(prop);
				const weigh = (v: unknown): number[] => shapeNames.map((name) => (v as Numbers | undefined)?.[order.indexOf(name)] ?? 0);
				weights.set(weigh(valueAt(prop)));
				if (s) tracks.push({ target: own, path: 'weights', times: new Float32Array(s.times), values: Float32Array.from(s.values.flatMap(weigh)), interpolation: 'LINEAR' });
			}
			meshes.push({ node: own, geometry: shape, material: lookOf(prim, looks[group]) ?? undefined, skin, morphWeights: weights });
		});
	};
	const visit = (prim: Prim, path: string, parent: SceneNode, from: Bound, prototype = false): SceneNode | undefined => {
		const { specifier, active, typeName: type } = prim.fields as { specifier?: number; active?: boolean; typeName?: string }, purpose = valueAt(prim.props.get('purpose'));
		if ((specifier && !prototype) || (active !== undefined && !active) || purpose === 'guide' || purpose === 'proxy' || /^(Material|Shader|NodeGraph|GeomSubset|SkelAnimation|BlendShape)$/.test(type ?? '')) return undefined;
		const node = new SceneNode({ name: path.split('/').pop()!, visible: valueAt(prim.props.get('visibility')) !== 'invisible' }), bound = boundOf(prim, from);
		parent.add(node);
		nodes.set(path, node);
		place(node, matrixAt(prim));
		const ops = ((valueAt(prim.props.get('xformOpOrder')) ?? []) as string[]).map((n) => n.replace('!invert!', '')), moving = ops.filter((n) => samplesOf(prim.props.get(n))), times = moving.flatMap((n) => samplesOf(prim.props.get(n))!.times);
		if (times.length) tracks.push(...bake(node, moving.some((n) => n.includes(':rotate')) ? fill(times) : [...new Set(times)].sort((a, b) => a - b), (t) => matrixAt(prim, t)));
		const round = type && shown?.shapeOf(type, (name, or) => (valueAt(prim.props.get(name)) as number | undefined) ?? or, valueAt(prim.props.get('axis')) as string | undefined);
		// Skins need their skeletons' nodes, which may come after.
		if (type === 'Mesh') later.push(() => show(prim, node, bound));
		else if (round) meshes.push({ node, geometry: makeFaces({ ...round, normals: { data: round.normals, size: 3 }, colors: colorsOf(prim) })[0]!.geometry, material: lookOf(prim, bound.material) });
		else if (type === 'Points') {
			const points = valueAt(prim.props.get('points')) as Numbers | undefined, color = colorsOf(prim), one = points && Float32Array.from(points);
			if (one?.length) meshes.push({ node, geometry: looseGeometry('points', one, color && Float32Array.from({ length: (one.length / 3) * 4 }, (_, i) => (i % 4 < color.size ? color.data[color.at!(0, i >> 2, 0) * color.size + (i % 4)] ?? 1 : 1))), material: color ? PAINTED : lookOf(prim, bound.material) });
		} else if (type === 'PointInstancer') {
			const kinds = targetsOf(prim.props.get('prototypes')), which = (valueAt(prim.props.get('protoIndices')) ?? []) as Numbers, at = (valueAt(prim.props.get('positions')) ?? []) as Numbers, turn = valueAt(prim.props.get('orientations')) as Numbers | undefined, size = valueAt(prim.props.get('scales')) as Numbers | undefined;
			const hidden = new Set(Array.from((valueAt(prim.props.get('invisibleIds')) ?? []) as Numbers));
			kinds.forEach((kind, k) => {
				const spots = Array.from(which, (w, i) => (w === k && !hidden.has(i) ? i : -1)).filter((i) => i >= 0), proto = primAt(stage, kind);
				if (!proto || !spots.length) return;
				later.push(() => {
					// Built apart, then each of its meshes drawn once for all its places.
					const apart = new SceneNode(), first = meshes.length, todo = later.length;
					visit(proto, kind, apart, bound, true);
					while (later.length > todo) later.splice(todo, 1)[0]!();
					apart.updateWorldMatrices();
					for (const mesh of meshes.splice(first)) {
						const own = new SceneNode({ name: mesh.node.name }), all = new Float32Array(spots.length * 16), m = createMat4();
						spots.forEach((i, s) => {
							const get = (a: Numbers | undefined, n: number, or: number[]): number[] => (a ? Array.from({ length: n }, (_, c) => a[i * n + c]!) : or);
							composeTRS(m, get(at, 3, [0, 0, 0]) as Vec3, get(turn, 4, [0, 0, 0, 1]) as Quat, get(size, 3, [1, 1, 1]) as Vec3);
							all.set(multiplyMat4(createMat4(), m, mesh.node.worldMatrix), s * 16);
						});
						node.add(own);
						meshes.push({ ...mesh, node: own, instances: all });
					}
				});
			});
			return node;
		} else if (type === 'BasisCurves' || type === 'NurbsCurves') {
			const { points, lines, from } = curves!.curvesOf((name) => valueAt(prim.props.get(name)), type === 'NurbsCurves' ? nurbs!.alongCurve : undefined), color = colorsOf(prim);
			if (lines.length) meshes.push({ node, geometry: looseGeometry('lines', points, color && Float32Array.from({ length: from.length * 4 }, (_, i) => { const [c, p] = from[i >> 2]!; return i % 4 < color.size ? color.data[color.at!(p, p, c) * color.size + (i % 4)] ?? 1 : 1; }), lines), material: color ? PAINTED : lookOf(prim, bound.material) });
		} else if (type === 'NurbsPatch') {
			const get = (name: string): Numbers => (valueAt(prim.props.get(name)) ?? []) as Numbers, own = get('points'), weights = get('pointWeights'), one = (name: string): number => (valueAt(prim.props.get(name)) ?? 0) as number, color = colorsOf(prim);
			if (get('trimCurve:counts').length) warn(`the USD surface ${path} is drawn whole: what trims it is left out`);
			if (own.length) {
				const { normals, uvs, ...faces } = nurbs!.overSurface(Array.from({ length: (own.length / 3) * 4 }, (_, i) => { const w = weights[i >> 2] ?? 1; return i % 4 < 3 ? own[(i >> 2) * 3 + (i % 4)]! * w : w; }), one('uVertexCount'), [one('uOrder') - 1, one('vOrder') - 1], [get('uKnots'), get('vKnots')]);
				meshes.push({ node, geometry: makeFaces({ ...faces, flip: valueAt(prim.props.get('orientation')) === 'leftHanded', normals: { data: normals, size: 3 }, uvs: [{ data: uvs, size: 2 }], colors: color && { ...color, at: () => color.at!(0, 0, 0) } })[0]!.geometry, material: lookOf(prim, bound.material) });
			}
		} else if (type && lit && /Light(_1)?$|^Camera$/.test(type)) node.attach(lit.attachmentOf(type, (name) => valueAt(prim.props.get(name)), warn) ?? null);
		if (type === 'Skeleton') later.push(() => void rigOf(path, bound.motion));
		for (const [name, kid] of prim.kids) visit(kid, `${path}/${name}`, node, bound);
		return node;
	};
	for (const [name, prim] of stage.kids) visit(prim, `/${name}`, root, {});
	while (later.length) later.shift()!();
	return { root, meshes, animations: clipOf('animation', tracks), up: stage.fields['upAxis'] === 'Z' ? 'z' : 'y', meters: (stage.fields['metersPerUnit'] as number | undefined) ?? 0.01, read };
};
