// Collada (.dae), and the .kmz files that hold one: SketchUp, Blender, and many tools before glTF.
import { SceneNode, type GeometryData, type MaterialData, type NodeAttachment, type SkeletonData } from '../core/index.ts';
import { createMat4, lookAtMat4, invertMat4, multiplyMat4, quatFromAxisAngle, composeTRS, type Mat4, type Quat, type Vec3 } from '../math/index.ts';
import { linear, looseGeometry, makeFaces, type Layer } from './faces.ts';
import type { MapKey, Model, ModelMap, ModelMaterial, ModelMesh, ModelReader, ModelSource } from './load.ts';
import { bake, clipOf, fill, follow, place } from './pose.ts';
import { child, childrenOf, numbers, parseXML, type Xml } from './xml.ts';
import { unzip } from './zip.ts';

interface Source {
	readonly data: ArrayLike<number>;
	readonly names: readonly string[];
	readonly stride: number;
}
interface Input extends Source {
	readonly semantic: string;
	readonly offset: number;
	readonly set: number;
	readonly from: string;
}
interface Channel {
	readonly animation: Xml;
	readonly target: string;
	/** Which of the target's numbers it moves, or all of them from the first. */
	readonly part: number | undefined;
	readonly times: ArrayLike<number>;
	readonly at: (time: number) => number[];
}
/** What a node's `<rotate>`, `<matrix>` and others say, to be worked out again as they move. */
interface Step {
	readonly tag: string;
	readonly sid: string | undefined;
	readonly values: number[];
}
interface Part {
	readonly symbol: string;
	readonly geometry: GeometryData;
	readonly from: Uint32Array;
}

/** Every element of that name in `x`, however deep. */
const all = (x: Xml | undefined, tag: string): Xml[] => x?.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...all(c, tag)]) ?? [];
const rowsToColumns = (m: ArrayLike<number>): Mat4 => createMat4().map((_, i) => m[(i % 4) * 4 + (i >> 2)]!);
const matrixOf = (steps: readonly Step[], moved?: ReadonlyMap<Step, readonly number[]>): Mat4 => steps.reduce((m, step) => {
	const v = moved?.get(step) ?? step.values, one = createMat4(), q: Quat = [0, 0, 0, 1];
	if (step.tag === 'matrix') one.set(rowsToColumns(v));
	else if (step.tag === 'lookat') invertMat4(one, lookAtMat4(createMat4(), v.slice(0, 3) as Vec3, v.slice(3, 6) as Vec3, v.slice(6, 9) as Vec3));
	else composeTRS(one, step.tag === 'translate' ? (v as Vec3) : [0, 0, 0], step.tag === 'rotate' ? quatFromAxisAngle(q, v.slice(0, 3) as Vec3, (v[3]! * Math.PI) / 180) : q, step.tag === 'scale' ? (v as Vec3) : [1, 1, 1]);
	return multiplyMat4(createMat4(), m, one);
}, createMat4());

/** Collada models, for `loadModel()`: with skins, morph targets, animation, materials and pictures. */
export const collada: ModelReader = (file: Uint8Array, { warn }: ModelSource): Model => {
	const top = child(parseXML(new TextDecoder().decode(file)), 'COLLADA'), byId = new Map<string, Xml>();
	if (!top) throw new Error('ather3d: not a Collada file');
	const index = (x: Xml): void => {
		// Some programs give the same id to a node and its geometry, or to a geometry and its effect.
		if (x.attrs['id']) byId.set(`${x.tag} ${x.attrs['id']}`, x);
		x.children.forEach(index);
	};
	index(top);
	const find = (tag: string, url = ''): Xml | undefined => byId.get(`${tag} ${url.replace(/^#/, '')}`);

	const sources = new Map<Xml, Source>();
	const sourceOf = (url: string): Source => {
		const x = find('source', url);
		let out = x && sources.get(x);
		if (out) return out;
		const words = x?.children.find((c) => /Name_array|IDREF_array/.test(c.tag));
		out = { data: Float32Array.from(numbers(child(x, 'float_array')?.text)), names: words?.text.trim().split(/\s+/) ?? [], stride: +(child(x, 'technique_common', 'accessor')?.attrs['stride'] ?? 1) };
		if (x) sources.set(x, out);
		return out;
	};
	const inputsOf = (x: Xml | undefined): Input[] => childrenOf(x, 'input').map(({ attrs: a }) => ({ ...sourceOf(a['source']!), semantic: a['semantic']!, offset: +(a['offset'] ?? 0), set: +(a['set'] ?? 0), from: a['source']! }));

	// Materials.
	const materials = new Map<string, ModelMaterial | undefined>(), pictures = new Map<string, ModelMap>();
	const materialOf = (url: string | undefined): ModelMaterial | undefined => {
		if (!url || materials.has(url)) return materials.get(url!);
		const material = find('material', url), effect = find('effect', child(material, 'instance_effect')?.attrs['url']), profile = child(effect, 'profile_COMMON'), technique = child(profile, 'technique');
		const params = new Map(all(effect, 'newparam').map((p) => [p.attrs['sid'], p])), look = technique?.children.find((c) => /phong|blinn|lambert|constant/.test(c.tag));
		const picture = (of: Xml | undefined): ModelMap | undefined => {
			const texture = child(of, 'texture')?.attrs['texture'];
			if (!texture) return undefined;
			const sampler = child(params.get(texture), 'sampler2D'), surface = child(params.get(child(sampler, 'source')?.text.trim()), 'surface');
			const image = find('image', child(sampler, 'instance_image')?.attrs['url'] ?? child(surface, 'init_from')?.text.trim() ?? texture), from = child(image, 'init_from'), name = (child(from, 'ref') ?? from)?.text.trim(), clamp = child(sampler, 'wrap_s')?.text.trim() === 'CLAMP';
			const uv = child(of, 'texture', 'extra', 'technique'), number = (tag: string, or: number): number => +(child(uv, tag)?.text ?? or), [w, h] = [number('repeatU', 1), number('repeatV', 1)];
			if (!name) return undefined;
			const key = `${name} ${clamp} ${w} ${h}`;
			if (!pictures.has(key)) pictures.set(key, { file: name, clamp, transform: w === 1 && h === 1 ? undefined : { matrix: [w, 0, 0, h, 0, 1 - h] } });
			return pictures.get(key);
		};
		const color = (tag: string): number[] | undefined => {
			const c = child(look, tag, 'color') ?? child(params.get(child(look, tag, 'param')?.attrs['ref']), 'float4');
			return c && numbers(c.text).map((n, k) => (k < 3 ? linear(n) : n));
		};
		const number = (tag: string): number | undefined => { const x = child(look, tag, 'float') ?? child(params.get(child(look, tag, 'param')?.attrs['ref']), 'float'); return x && +x.text; };
		const maps: Partial<Record<MapKey, ModelMap | undefined>> = { baseColorTexture: picture(child(look, 'diffuse')) ?? (look?.tag === 'constant' ? picture(child(look, 'emission')) : undefined) }, plain = look?.tag === 'constant';
		const [r, g, b] = maps.baseColorTexture ? [1, 1, 1] : color(plain ? 'emission' : 'diffuse') ?? [0.8, 0.8, 0.8], shine = number('shininess'), clear = child(look, 'transparent'), through = color('transparent'), much = number('transparency') ?? 1;
		// How clear it is, in the ways the format has; one that comes to nothing is a program that meant the other.
		const mode = clear?.attrs['opaque'] ?? 'A_ONE', of = mode.startsWith('RGB') ? 0.2126 * (through?.[0] ?? 1) + 0.7152 * (through?.[1] ?? 1) + 0.0722 * (through?.[2] ?? 1) : (through?.[3] ?? 1), part = mode.endsWith('ZERO') ? 1 - of * much : of * much;
		const alpha = (through || child(look, 'transparency')) && part > 0 ? Math.min(1, part) : 1, cut = picture(clear);
		const data: { -readonly [K in keyof MaterialData]?: MaterialData[K] } = { baseColor: [r!, g!, b!, alpha], roughness: look?.tag === 'lambert' || !shine ? 1 : Math.sqrt(2 / ((shine <= 1 ? shine * 128 : shine) + 2)) };
		if (alpha < 1) data.alphaMode = 'blend';
		if (cut && cut === maps.baseColorTexture) data.alphaMode = 'mask';
		else if (cut) maps.alphaTexture = cut;
		if (!plain) {
			const glow = color('emission');
			maps.emissiveTexture = picture(child(look, 'emission'));
			if (glow?.slice(0, 3).some((c) => c)) data.emissiveFactor = glow.slice(0, 3) as [number, number, number];
			const bump = all(effect, 'bump')[0];
			maps[bump?.attrs['bumptype'] === 'NORMALMAP' ? 'normalTexture' : 'bumpTexture'] = picture(bump);
		}
		if (all(effect, 'double_sided').some((x) => x.text.trim() === '1')) data.doubleSided = true;
		const out = { name: material?.attrs['name'] ?? url, data, maps, unlit: plain };
		materials.set(url, out);
		return out;
	};

	// Geometry.
	const pointsOf = (geometry: Xml | undefined): ArrayLike<number> => inputsOf(child(geometry, 'mesh', 'vertices')).find((i) => i.semantic === 'POSITION')?.data ?? [];
	const partsOf = (geometry: Xml | undefined): Part[] => {
		const mesh = child(geometry, 'mesh') ?? child(geometry, 'convex_mesh');
		return mesh?.children.flatMap((x): Part[] => {
			const line = /^line/.test(x.tag);
			if (!line && !/^(triangles|polylist|polygons|tristrips|trifans)$/.test(x.tag)) return [];
			const own = inputsOf(x), at = own.find((i) => i.semantic === 'VERTEX')?.offset ?? 0, step = Math.max(...own.map((i) => i.offset)) + 1;
			const inputs = [...own, ...inputsOf(child(mesh, 'vertices')).map((i) => ({ ...i, offset: at }))], points = inputs.find((i) => i.semantic === 'POSITION')?.data ?? [];
			// A polygon with holes keeps its outline.
			const runs = [...childrenOf(x, 'p'), ...childrenOf(x, 'ph').map((ph) => child(ph, 'p')!)].map((p) => numbers(p.text));
			let rows: number[] = [], sizes: number[] | undefined;
			if (x.tag === 'polylist') (rows = runs.flat()), (sizes = numbers(child(x, 'vcount')?.text));
			else if (x.tag === 'polygons') (rows = runs.flat()), (sizes = runs.map((r) => r.length / step));
			else if (x.tag === 'triangles' || x.tag === 'lines') rows = runs.length > 1 ? runs.flat() : runs[0] ?? [];
			else for (const run of runs) for (let i = line ? 1 : 2; i < run.length / step; i++) {
				const corners = line ? [i - 1, i] : x.tag === 'trifans' ? [0, i - 1, i] : i & 1 ? [i - 1, i - 2, i] : [i - 2, i - 1, i];
				for (const c of corners) for (let k = 0; k < step; k++) rows.push(run[c * step + k]!);
			}
			const corners = Uint32Array.from({ length: rows.length / step }, (_, i) => rows[i * step + at]!), symbol = x.attrs['material'] ?? '';
			if (!corners.length || !points.length) return [];
			if (line) return [{ symbol, geometry: looseGeometry('lines', Float32Array.from(points), undefined, [...corners]), from: new Uint32Array(0) }];
			const layer = (i: Input | undefined, size: number, change = (n: number): number => n): Layer | undefined => i?.data.length ? {
				size, at: (corner) => rows[corner * step + i.offset]!,
				data: i.stride === size && size < 3 ? i.data : Float32Array.from({ length: (i.data.length / i.stride) * size }, (_, k) => change(i.data[Math.floor(k / size) * i.stride + (k % size)]!)),
			} : undefined;
			const get = (semantic: string): Input[] => inputs.filter((i) => i.semantic === semantic).sort((a, b) => a.set - b.set), paint = get('COLOR')[0];
			return makeFaces({ points, corners, sizes, smooth: () => 0, normals: layer(get('NORMAL')[0], 3), uvs: get('TEXCOORD').slice(0, 2).map((i) => layer(i, 2)).filter((l) => l !== undefined), colors: layer(paint, 3, linear) }).map(({ geometry: g, from }) => ({ symbol, geometry: g, from }));
		}) ?? [];
	};
	const plain = new Map<Xml, Part[]>();
	const shapeOf = (geometry: Xml | undefined): Part[] => {
		if (!geometry) return [];
		if (!plain.has(geometry)) plain.set(geometry, partsOf(geometry));
		return plain.get(geometry)!;
	};

	// Nodes.
	const root = new SceneNode(), meshes: ModelMesh[] = [], later: (() => void)[] = [], steps = new Map<SceneNode, Step[]>(), byNode = new Map<string, SceneNode[]>(), sids = new Map<SceneNode, string | undefined>();
	const morphs = new Map<string, { node: SceneNode; weights: Float32Array }[]>();
	const named = (name: string, tops: readonly SceneNode[]): SceneNode | undefined => {
		const look = (n: SceneNode): SceneNode | undefined => { if (sids.get(n) === name) return n; for (const c of n.children) { const f = look(c); if (f) return f; } return undefined; };
		for (const t of [...tops, root]) { const f = look(t); if (f) return f; }
		return byNode.get(name)?.[0];
	};
	const show = (node: SceneNode, x: Xml): void => {
		let shape = find('controller', x.attrs['url']) ?? find('geometry', x.attrs['url']), skin: Xml | undefined, morph: Xml | undefined;
		for (let i = 0; shape?.tag === 'controller' && i < 4; i++) {
			const inner = shape.children.find((c) => c.tag === 'skin' || c.tag === 'morph');
			if (inner?.tag === 'skin') skin = inner;
			else morph = inner;
			shape = find('controller', inner?.attrs['source']) ?? find('geometry', inner?.attrs['source']);
		}
		let parts = shapeOf(shape), skeleton: SkeletonData | undefined, weights: Float32Array | undefined;
		if (skin) {
			const joints = inputsOf(child(skin, 'joints')), names = joints.find((i) => i.semantic === 'JOINT')?.names ?? [], inverse = joints.find((i) => i.semantic === 'INV_BIND_MATRIX')?.data ?? [];
			const box = child(skin, 'vertex_weights'), inputs = inputsOf(box), [j, w] = ['JOINT', 'WEIGHT'].map((s) => inputs.find((i) => i.semantic === s)!), step = Math.max(...inputs.map((i) => i.offset)) + 1, v = numbers(child(box, 'v')?.text), pairs: [number, number][][] = [];
			let o = 0;
			// Joint -1 is the mesh itself: the last.
			for (const n of numbers(child(box, 'vcount')?.text)) pairs.push(Array.from({ length: n }, () => { const at = o++ * step, joint = v[at + j!.offset]!; return [joint < 0 ? names.length : joint, w!.data[v[at + w!.offset]!]!]; }));
			const bind = child(skin, 'bind_shape_matrix'), shift = bind ? rowsToColumns(numbers(bind.text)) : createMat4(), binds = new Float32Array((names.length + 1) * 16), tops = childrenOf(x, 'skeleton').flatMap((s) => byNode.get(s.text.trim().slice(1)) ?? []);
			names.forEach((_, i) => binds.set(multiplyMat4(createMat4(), rowsToColumns(Array.from(inverse).slice(i * 16, i * 16 + 16)), shift), i * 16));
			binds.set(createMat4(), names.length * 16);
			skeleton = { inverseBindMatrices: binds, joints: [...names.map((name) => named(name, tops) ?? (warn(`the model has no joint "${name}"`), node)), node] };
			parts = parts.map((p) => ({ ...p, geometry: { ...p.geometry, ...follow(p.from, pairs, names.length) } }));
		}
		if (morph) {
			const inputs = inputsOf(child(morph, 'targets')), targets = inputs.find((i) => i.semantic === 'MORPH_TARGET')?.names ?? [], start = inputs.find((i) => i.semantic === 'MORPH_WEIGHT'), base = pointsOf(shape), relative = morph.attrs['method'] === 'RELATIVE';
			const moves = targets.map((name) => ({ name: find('geometry', name)?.attrs['name'] ?? name, to: pointsOf(find('geometry', name)) }));
			parts = parts.map((p) => ({ ...p, geometry: { ...p.geometry, morphTargets: moves.map(({ name, to }) => ({ name, positions: Float32Array.from({ length: p.from.length * 3 }, (_, i) => { const at = p.from[Math.floor(i / 3)]! * 3 + (i % 3); return (to[at] ?? 0) - (relative ? 0 : base[at]!); }) })) } }));
			weights = Float32Array.from(targets, (_, i) => start?.data[i] ?? 0);
			const source = find('source', start?.from), ids = [source?.attrs['id'], child(source, 'float_array')?.attrs['id']];
			for (const id of ids) if (id) morphs.set(id, morphs.get(id) ?? []);
			later.push(() => at.forEach((n) => ids.forEach((id) => id && morphs.get(id)!.push(n))));
		}
		const bound = new Map(all(child(x, 'bind_material'), 'instance_material').map((m) => [m.attrs['symbol'], m.attrs['target']])), at: { node: SceneNode; weights: Float32Array }[] = [];
		parts.forEach(({ symbol, geometry }) => {
			let own = node;
			if (parts.length > 1 || node.children.length || meshes.some((m) => m.node === node)) node.add((own = new SceneNode({ name: shape?.attrs['name'] ?? '' })));
			const each = weights?.slice();
			if (each) at.push({ node: own, weights: each });
			meshes.push({ node: own, geometry, material: materialOf(bound.get(symbol) ?? (find('material', symbol) && symbol)), skin: skeleton, morphWeights: each });
		});
	};
	const lightOf = (x: Xml | undefined): NodeAttachment | undefined => {
		const kind = child(x, 'technique_common')?.children[0], n = (name: string, or: number): number => numbers(child(kind, name)?.text)[0] ?? or, [r = 1, g = 1, b = 1] = numbers(child(kind, 'color')?.text), color: Vec3 = [r, g, b], direction: Vec3 = [0, 0, -1];
		if (!kind || kind.tag === 'ambient') return kind && { kind: 'ambient-light', color, intensity: Math.PI };
		if (kind.tag === 'directional') return { kind: 'directional-light', color, intensity: Math.PI, direction, castShadow: false };
		// Weaker by the distance, or its square, or not at all.
		const [far2, far1] = [n('quadratic_attenuation', 0), n('linear_attenuation', 0)], reach = { intensity: Math.PI / (far2 || far1 || n('constant_attenuation', 1) || 1), decay: far2 ? 2 : far1 ? 1 : 0 }, whole = n('falloff_angle', 180);
		return kind.tag === 'spot' && whole < 180 ? { kind: 'spot-light', color, ...reach, direction, castShadow: false, angle: (whole * Math.PI) / 360, penumbra: Math.min(1, n('falloff_exponent', 0)) } : { kind: 'point-light', color, ...reach };
	};
	const cameraOf = (x: Xml | undefined): NodeAttachment | undefined => {
		const kind = child(x, 'optics', 'technique_common')?.children[0], n = (name: string): number | undefined => numbers(child(kind, name)?.text)[0], wide = n('aspect_ratio') ?? 1.5;
		if (!kind) return undefined;
		const tall = (key: string): number => n(`y${key}`) ?? NaN, angle = tall('fov') || 2 * Math.atan(Math.tan(((n('xfov') ?? 60) * Math.PI) / 360) / wide) * (180 / Math.PI);
		return { kind: 'camera', near: n('znear') ?? 0.1, far: n('zfar') ?? 1000, reverseZ: true, fovRad: (angle * Math.PI) / 180, ...(kind.tag === 'orthographic' ? { ortho: { halfHeight: tall('mag') || (n('xmag') ?? 1) / wide } } : {}) };
	};
	const build = (x: Xml, parent: SceneNode, depth = 0): void => {
		const list = x.children.filter((c) => /^(matrix|translate|rotate|scale|lookat)$/.test(c.tag)).map((c): Step => ({ tag: c.tag, sid: c.attrs['sid'], values: numbers(c.text) }));
		const node = place(new SceneNode({ name: x.attrs['name'] ?? x.attrs['id'] ?? '' }), matrixOf(list)), id = x.attrs['id'] ?? '';
		parent.add(node);
		steps.set(node, list);
		sids.set(node, x.attrs['sid']);
		byNode.set(id, [...(byNode.get(id) ?? []), node]);
		for (const c of childrenOf(x, 'node')) build(c, node, depth);
		for (const c of childrenOf(x, 'instance_node')) { const to = find('node', c.attrs['url']); if (to && depth < 32) build(to, node, depth + 1); }
		for (const [c, light] of childrenOf(x, 'instance_light', 'instance_camera').map((c) => [c, c.tag === 'instance_light'] as const)) {
			const what = find(light ? 'light' : 'camera', c.attrs['url']), held = light ? lightOf(what) : cameraOf(what);
			if (held) node.add(new SceneNode({ name: what!.attrs['name'] ?? what!.attrs['id'] ?? '', attachment: held }));
		}
		// Skins look for joints among all nodes.
		for (const c of childrenOf(x, 'instance_geometry', 'instance_controller')) later.push(() => show(node, c));
	};
	const scene = find('visual_scene', child(top, 'scene', 'instance_visual_scene')?.attrs['url']) ?? child(top, 'library_visual_scenes', 'visual_scene');
	for (const x of childrenOf(scene, 'node')) build(x, root);
	for (let i = 0; i < later.length; i++) later[i]!();

	// Animation.
	const channels = childrenOf(top, 'library_animations').flatMap((l) => all(l, 'animation')).flatMap((animation) => childrenOf(animation, 'channel').map((c): Channel => {
		const inputs = inputsOf(find('sampler', c.attrs['source'])), get = (semantic: string): Input | undefined => inputs.find((i) => i.semantic === semantic), times = get('INPUT')?.data ?? [], out = get('OUTPUT') ?? { data: [], stride: 1 }, how = get('INTERPOLATION')?.names ?? [], [before, after] = [get('IN_TANGENT'), get('OUT_TANGENT')], n = out.stride;
		const [, target, member, a, b] = /^([^.(]*)(?:\.(\w+))?(?:\((\d+)\))?(?:\((\d+)\))?$/.exec(c.attrs['target']!) ?? [], part = member ? ({ X: 0, Y: 1, Z: 2, ANGLE: 3 } as Record<string, number>)[member] : b ? +a! + +b * 4 : a ? +a : undefined;
		return { animation, target: target!, part, times, at: (t) => {
			let i = times.length - 1;
			while (i > 0 && times[i]! > t) i--;
			const from = times[i]!, to = times[i + 1], u = to === undefined || t <= from ? 0 : (t - from) / (to - from), kind = how[i];
			return Array.from({ length: n }, (_, k) => {
				const p = out.data[i * n + k]!, q = out.data[(i + 1) * n + k]!;
				if (!u || kind === 'STEP') return p;
				if (kind !== 'BEZIER' || after?.stride !== n * 2 || before?.stride !== n * 2) return p + (q - p) * u;
				// Its handles are points in time and value: find where along the curve this time is.
				const h = (i * n + k) * 2, g = h + n * 2, mix = (w: number, x0: number, x1: number, x2: number, x3: number): number => { const v = 1 - w; return v * v * v * x0 + 3 * v * v * w * x1 + 3 * v * w * w * x2 + w * w * w * x3; };
				let lo = 0, hi = 1;
				for (let r = 0; r < 24; r++) { const mid = (lo + hi) / 2; if (mix(mid, from, after.data[h]!, before.data[g]!, to!) < t) lo = mid; else hi = mid; }
				return mix(lo, p, after.data[h + 1]!, before.data[g + 1]!, q);
			});
		} };
	}));
	const clip = (name: string, used: readonly Channel[], start = 0, end = Infinity): ReturnType<typeof clipOf> => {
		const moved = new Map<SceneNode, { step: Step; channel: Channel }[]>(), faces = new Map<{ node: SceneNode; weights: Float32Array }, Channel[]>();
		for (const channel of used) {
			const [id, ...path] = channel.target.split('/'), sid = path.at(-1);
			for (const node of byNode.get(id!) ?? []) {
				const step = steps.get(node)!.find((s) => s.sid === sid);
				if (step) moved.set(node, [...(moved.get(node) ?? []), { step, channel }]);
			}
			for (const m of morphs.get(id!) ?? morphs.get(sid ?? '') ?? []) faces.set(m, [...(faces.get(m) ?? []), channel]);
		}
		/** Whole matrices go from key to key; the rest, which may turn far or along a curve, get steps between. */
		const timesOf = (list: readonly Channel[], whole = false): number[] => {
			const keys = [...list.flatMap((c) => Array.from(c.times)), ...(end < Infinity ? [start, end] : [])].filter((t) => t >= start && t <= end);
			return whole ? [...new Set(keys)].sort((a, b) => a - b) : fill(keys);
		};
		const apply = (values: number[], c: Channel, t: number): number[] => { c.at(t).forEach((x, k) => (values[(c.part ?? 0) + k] = x)); return values; };
		const tracks = [...moved].flatMap(([node, list]) => bake(node, timesOf(list.map((l) => l.channel), list.every(({ step, channel }) => step.tag === 'matrix' && channel.part === undefined)), (t) => {
			const now = new Map<Step, number[]>();
			for (const { step, channel } of list) now.set(step, apply(now.get(step) ?? [...step.values], channel, t));
			return matrixOf(steps.get(node)!, now);
		}));
		for (const [{ node, weights }, list] of faces) {
			const times = timesOf(list);
			if (times.length) tracks.push({ target: node, path: 'weights', times: new Float32Array(times), values: Float32Array.from(times.flatMap((t) => list.reduce((w, c) => apply(w, c, t), [...weights]))), interpolation: 'LINEAR' });
		}
		return clipOf(name, start ? tracks.map((t) => ({ ...t, times: t.times.map((x) => x - start) })) : tracks);
	};
	const clips = childrenOf(child(top, 'library_animation_clips'), 'animation_clip');
	const animations = clips.length ? clips.flatMap((c) => {
		const used = childrenOf(c, 'instance_animation').map((i) => find('animation', i.attrs['url'])).filter((x) => x !== undefined), whole = new Set(used.flatMap((x) => [x, ...all(x, 'animation')]));
		return clip(c.attrs['name'] ?? c.attrs['id'] ?? 'clip', channels.filter((ch) => whole.has(ch.animation)), +(c.attrs['start'] ?? 0), +(c.attrs['end'] ?? Infinity));
	}) : clip('animation', channels);
	const asset = child(top, 'asset');
	return { root, meshes, animations, up: { X_UP: 'x', Z_UP: 'z' }[child(asset, 'up_axis')?.text.trim() ?? ''] as 'x' | undefined ?? 'y', meters: +(child(asset, 'unit')?.attrs['meter'] ?? 1) || 1 };
};

/** KMZ models, for `loadModel()`: the Collada model in the archive, with its pictures. */
export const kmz: ModelReader = async (file, source) => {
	const files = unzip(file), text = new TextDecoder(), kml = files.get('doc.kml'), names = [...files.keys()];
	const href = kml && all(parseXML(text.decode(await kml())), 'Model').map((m) => child(m, 'Link', 'href')?.text.trim())[0], main = names.find((n) => n === href) ?? names.find((n) => /\.dae$/i.test(n));
	if (!main) throw new Error('ather3d: the KMZ file has no Collada model');
	return { ...(await collada(await files.get(main)!(), source)), read: async (name) => {
		const path = new URL(name, `zip://a/${main}`).pathname.slice(1), found = files.get(decodeURIComponent(path)) ?? files.get(path);
		if (!found) throw new Error(`the KMZ file has no ${name}`);
		return found();
	} };
};
