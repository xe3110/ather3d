// exportGLB(): a scene as one binary glTF file, the inverse of loadGLB(). Runs in browsers and in Node. Pictures are
// written as PNG with the platform's own compressor, so no encoder is bundled.
import type { GeometryData, LightAttachment, MaterialData, MeshAttachment, SceneNode, SkeletonData, TextureData } from '../core/index.ts';
import type { AnimationClip } from '../animation/index.ts';
import { encodePNG } from '../formats/png.ts';
import { createMat4, decomposeTRS, invertMat4, transformDirection, type Quat, type Vec3 } from '../math/index.ts';

export interface ExportGLBOptions {
	/** Clips to write with the scene: their moves, turns, scales and morph weights. */
	readonly animations?: readonly AnimationClip[];
	/** Called for each thing glTF has no place for, or only comes near (default `console.warn`). */
	readonly onWarning?: (message: string) => void;
}

type Json = Record<string, unknown>;
type Numbers = Float32Array | Uint16Array | Uint32Array;

const FILTERS = { nearest: 9728, linear: 9729 } as const;
const WRAPS: Readonly<Record<string, number>> = { repeat: 10497, 'clamp-to-edge': 33071, 'mirrored-repeat': 33648 };
/** Physical materials' extensions: each is written when its first field is on. Fields are `[glTF name, material field]`; textures end in `Texture`. */
const EXTENSIONS: readonly (readonly [name: string, on: keyof MaterialData, off: number, ...fields: (readonly [string, keyof MaterialData])[]])[] = [
	['clearcoat', 'clearcoat', 0, ['clearcoatFactor', 'clearcoat'], ['clearcoatRoughnessFactor', 'clearcoatRoughness'], ['clearcoatTexture', 'clearcoatTexture'], ['clearcoatRoughnessTexture', 'clearcoatRoughnessTexture'], ['clearcoatNormalTexture', 'clearcoatNormalTexture']],
	['sheen', 'sheen', 0, ['sheenColorFactor', 'sheenColor'], ['sheenRoughnessFactor', 'sheenRoughness'], ['sheenColorTexture', 'sheenColorTexture'], ['sheenRoughnessTexture', 'sheenRoughnessTexture']],
	['ior', 'ior', 1.5, ['ior', 'ior']],
	['transmission', 'transmission', 0, ['transmissionFactor', 'transmission'], ['transmissionTexture', 'transmissionTexture']],
	['volume', 'thickness', 0, ['thicknessFactor', 'thickness'], ['thicknessTexture', 'thicknessTexture'], ['attenuationDistance', 'attenuationDistance'], ['attenuationColor', 'attenuationColor']],
	['iridescence', 'iridescence', 0, ['iridescenceFactor', 'iridescence'], ['iridescenceIor', 'iridescenceIOR'], ['iridescenceTexture', 'iridescenceTexture'], ['iridescenceThicknessTexture', 'iridescenceThicknessTexture']],
	['anisotropy', 'anisotropy', 0, ['anisotropyStrength', 'anisotropy'], ['anisotropyRotation', 'anisotropyRotation'], ['anisotropyTexture', 'anisotropyTexture']],
	['dispersion', 'dispersion', 0, ['dispersion', 'dispersion']],
];
/** The turn that takes local -Z, which glTF lights shine along, to `d`. */
const aim = (d: Vec3): Quat => {
	const len = Math.hypot(...d) || 1, [x, y, z] = d.map((v) => v / len) as Vec3;
	if (z > 0.999999) return [0, 1, 0, 0];
	const s = Math.hypot(y, x, 1 - z);
	return [y / s, -x / s, 0, (1 - z) / s];
};

/**
 * Writes `root` and what is under it (a scene's `scene.root`, or any node) as a `.glb` file: meshes with their skins,
 * morph targets, vertex colors and instances, lines, points, materials, textures, lights, cameras and `animations`.
 * Hidden nodes are left out. Save it with `new Blob([bytes], { type: 'model/gltf-binary' })`.
 */
export async function exportGLB(root: SceneNode, options: ExportGLBOptions = {}): Promise<Uint8Array> {
	const said = new Set<string>();
	const warn = (message: string): void => {
		if (!said.has(message)) said.add(message), (options.onWarning ?? ((m) => console.warn(`ather3d/gltf: ${m}`)))(message);
	};
	const doc: Json = { asset: { version: '2.0', generator: 'ather3d' }, scene: 0 };
	const used = new Set<string>();
	/** Adds to one of the document's lists; returns its index. */
	const push = (list: string, item: unknown, to: Json = doc): number => ((to[list] ??= []) as unknown[]).push(item) - 1;
	/** Makes each thing once: `make`'s index for `key` the first time, the same after. */
	const seen = new Map<unknown, number>();
	const once = (key: unknown, make: () => number): number => seen.get(key) ?? (seen.set(key, make()), seen.get(key)!);

	const chunks: Uint8Array[] = [];
	let bytes = 0;
	const view = (data: ArrayBufferView): number => {
		const at = bytes, padded = new Uint8Array((data.byteLength + 3) & ~3);
		padded.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
		chunks.push(padded);
		bytes += padded.length;
		return push('bufferViews', { buffer: 0, byteOffset: at, byteLength: data.byteLength });
	};
	const accessor = (data: Numbers, size: number, range = false): number =>
		once(data, () => {
			const min = new Array<number>(size).fill(Infinity), max = new Array<number>(size).fill(-Infinity);
			if (range) data.forEach((v, i) => ((min[i % size] = Math.min(min[i % size]!, v)), (max[i % size] = Math.max(max[i % size]!, v))));
			return push('accessors', {
				bufferView: view(data),
				componentType: data instanceof Float32Array ? 5126 : data instanceof Uint32Array ? 5125 : 5123,
				count: data.length / size,
				type: size === 16 ? 'MAT4' : size === 1 ? 'SCALAR' : `VEC${size}`,
				...(range ? { min, max } : {}),
			});
		});
	/** `n` of every `stride` numbers, from the one at `from`. */
	const columns = <A extends Numbers>(a: A, stride: number, from: number, n: number): A =>
		stride === n ? a : (a.filter((_, i) => i % stride >= from && i % stride < from + n) as A);

	const pictures: Promise<void>[] = [];
	const texture = (tex: TextureData, name: string): number | undefined => {
		if (!(tex.data instanceof Uint8Array) || !tex.format.startsWith('rgba8') || tex.cube || tex.data.length < tex.width * tex.height * 4) return void warn(`${name}: only 8-bit RGBA pictures can be written, so this one is left out`);
		return once(tex, () => {
			const image: Json = { mimeType: 'image/png' };
			pictures.push(encodePNG(tex.width, tex.height, tex.data as Uint8Array).then((png) => void (image['bufferView'] = view(png))));
			const { magFilter = 'linear', minFilter = 'linear', wrapS = 'repeat', wrapT = 'repeat' } = tex;
			const sampler = { magFilter: FILTERS[magFilter as 'linear'], minFilter: FILTERS[minFilter as 'linear'] + (tex.generateMipmaps || tex.mipmaps ? (minFilter === 'nearest' ? 256 : 258) : 0), wrapS: WRAPS[wrapS], wrapT: WRAPS[wrapT] };
			return push('textures', { source: push('images', image), sampler: once(JSON.stringify(sampler), () => push('samplers', sampler)) });
		});
	};
	const extend = (to: Json, name: string, value: object): void => {
		used.add(name);
		to['extensions'] = { ...(to['extensions'] as object), [name]: value };
	};
	/** A texture field as glTF's `textureInfo`. */
	const info = (mat: MaterialData, field: string, more: Json = {}, tex = (mat[field as 'baseColorTexture'])?.value): Json | undefined => {
		const index = tex && texture(tex, field);
		if (index === undefined) return undefined;
		const slot = field === 'metallicRoughnessTexture' ? 'mr' : field.slice(0, -7);
		const { matrix, texCoord, ...transform } = mat.textureTransforms?.[slot as 'baseColor'] ?? {};
		if (matrix) warn(`${field}: a texture transform given as a matrix can't be written`);
		const out: Json = { index, ...(texCoord ? { texCoord } : {}), ...more };
		if (Object.keys(transform).length) extend(out, 'KHR_texture_transform', transform);
		return out;
	};
	const material = (mat: MaterialData): number =>
		once(mat, () => {
			const shading = mat.shading ?? 'pbr', unlit = shading === 'unlit', matte = !unlit && shading !== 'pbr' && shading !== 'physical';
			if (matte) warn(`${shading} materials are written as physically based ones, which look a little different`);
			if (mat.blend) warn('blend modes are written as plain blending');
			// Roughness and metalness maps of their own share glTF's one, in green and blue.
			const { roughnessTexture: r, metalnessTexture: m } = mat;
			const a = (r ?? m)?.value, b = (m ?? r)?.value;
			let packed: TextureData | undefined;
			if (a && b && !mat.metallicRoughnessTexture) {
				if (a === b && r && m) packed = a;
				else if (a.data instanceof Uint8Array && a.width === b.width && a.height === b.height) packed = { ...a, format: 'rgba8unorm', data: a.data.map((v, i) => (i % 4 === 1 ? (r ? v : 255) : i % 4 === 2 ? (m ? (b.data[i] as number) : 255) : 255)) };
				else warn('roughness and metalness maps of different sizes can\'t be written');
			}
			const strength = Math.max(1, ...(mat.emissiveFactor ?? []));
			const out: Json = {
				pbrMetallicRoughness: {
					baseColorFactor: mat.baseColor,
					metallicFactor: matte || unlit ? 0 : mat.metallic,
					roughnessFactor: shading === 'phong' ? Math.sqrt(2 / ((mat.shininess ?? 30) + 2)) : matte || unlit ? 1 : mat.roughness,
					baseColorTexture: info(mat, 'baseColorTexture'),
					metallicRoughnessTexture: packed ? info(mat, r ? 'roughnessTexture' : 'metalnessTexture', {}, packed) : info(mat, 'metallicRoughnessTexture'),
				},
				normalTexture: info(mat, 'normalTexture', { scale: mat.normalScale }),
				occlusionTexture: info(mat, 'occlusionTexture', { strength: mat.occlusionStrength }),
				emissiveTexture: info(mat, 'emissiveTexture'),
				emissiveFactor: mat.emissiveFactor?.map((v) => v / strength) ?? (mat.emissiveTexture ? [1, 1, 1] : undefined),
				...(mat.doubleSided ? { doubleSided: true } : {}),
				...(mat.alphaMode === 'blend' || mat.blend ? { alphaMode: 'BLEND' } : mat.alphaMode === 'mask' ? { alphaMode: 'MASK', alphaCutoff: mat.alphaCutoff ?? 0.5 } : {}),
			};
			for (const field of ['alphaTexture', 'bumpTexture', 'displacementTexture', 'lightMapTexture'] as const) if (mat[field]) warn(`glTF has no ${field}`);
			if (strength > 1) extend(out, 'KHR_materials_emissive_strength', { emissiveStrength: strength });
			if (unlit) extend(out, 'KHR_materials_unlit', {});
			if (shading === 'physical') {
				if (mat.anisotropy && !mat.normalTexture) warn('anisotropy without a normal map has no direction in other viewers');
				for (const [name, on, off, ...fields] of EXTENSIONS) {
					if ((mat[on] ?? off) === off) continue;
					const ext: Json = {};
					for (const [to, from] of fields) ext[to] = from.endsWith('Texture') ? info(mat, from, from === 'clearcoatNormalTexture' ? { scale: mat.clearcoatNormalScale } : {}) : mat[from] === Infinity ? undefined : mat[from];
					if (name === 'sheen') ext['sheenColorFactor'] = (mat.sheenColor ?? [1, 1, 1]).map((v) => v * mat.sheen!);
					if (name === 'iridescence') [ext['iridescenceThicknessMinimum'], ext['iridescenceThicknessMaximum']] = mat.iridescenceThicknessRange ?? [];
					extend(out, `KHR_materials_${name}`, ext);
				}
				if ((mat.specularFactor ?? 1) !== 1 || mat.specularColor?.some((v) => v !== 1) || mat.specularTexture || mat.specularColorTexture)
					extend(out, 'KHR_materials_specular', { specularFactor: mat.specularFactor, specularColorFactor: mat.specularColor, specularTexture: info(mat, 'specularTexture'), specularColorTexture: info(mat, 'specularColorTexture') });
			}
			return push('materials', out);
		});

	/** One for each geometry's arrays, however many materials draw it. */
	const layouts = new Map<GeometryData, Json>();
	const attributesOf = (g: GeometryData): Json => {
		let out = layouts.get(g);
		if (out) return out;
		out = { POSITION: accessor(g.positions, 3, true) };
		if (!g.topology || g.topology === 'triangles') out['NORMAL'] = accessor(g.normals, 3);
		[g.uvs, g.uvs1, g.uvs2, g.uvs3].forEach((uv, k) => uv && (out![`TEXCOORD_${k}`] = accessor(uv, 2)));
		for (const [all, first, n] of [[g.moreUVs, 4, 8], [g.allUVs, 1, 16]] as const) for (let k = 0; all && k < n; k++) out[`TEXCOORD_${first + k}`] = accessor(columns(all, n * 2, k * 2, 2), 2);
		layouts.set(g, out);
		return out;
	};
	const mesh = (name: string, { geometry, material: mat }: MeshAttachment): number => {
		const g = geometry.value, topology = g.topology ?? 'triangles';
		const key = `${once(g, () => seen.size)}/${material(mat.value)}`;
		return once(key, () => {
			const attributes: Json = { ...attributesOf(g) };
			if (g.colors && mat.value.vertexColors === true) attributes['COLOR_0'] = accessor(g.colors, 4);
			const perVertex = ((g.joints?.length ?? 0) * 3) / g.positions.length;
			for (let k = 0; k < perVertex / 4; k++) {
				attributes[`JOINTS_${k}`] = accessor(columns(g.joints!, perVertex, k * 4, 4), 4);
				attributes[`WEIGHTS_${k}`] = accessor(columns(g.weights!, perVertex, k * 4, 4), 4);
			}
			const targets = g.morphTargets?.map((t) => ({
				...(t.positions ? { POSITION: accessor(t.positions, 3, true) } : {}),
				...(t.normals ? { NORMAL: accessor(t.normals, 3) } : {}),
				...(t.colors && attributes['COLOR_0'] !== undefined ? { COLOR_0: accessor(t.colors, 4) } : {}),
			}));
			return push('meshes', {
				name,
				primitives: [{ attributes, material: material(mat.value), ...(topology === 'points' ? { mode: 0 } : { indices: accessor(g.indices, 1), ...(topology === 'lines' ? { mode: 1 } : {}) }), ...(targets?.length ? { targets } : {}) }],
				...(targets?.length ? { extras: { targetNames: g.morphTargets!.map((t, i) => t.name ?? `${i}`) } } : {}),
			});
		});
	};

	const nodes = new Map<SceneNode, number>();
	const skins: [Json, SkeletonData][] = [];
	const light = (node: SceneNode, out: Json, l: LightAttachment): void => {
		const type = l.kind.slice(0, -6);
		if (l.kind !== 'point-light' && l.kind !== 'directional-light' && l.kind !== 'spot-light') return warn(`glTF has no ${type} lights`);
		const spec: Json = { type, color: l.color, intensity: l.intensity };
		if (l.kind !== 'directional-light' && l.range) spec['range'] = l.range;
		if (l.kind === 'spot-light') spec['spot'] = { outerConeAngle: l.angle ?? Math.PI / 6, innerConeAngle: (l.angle ?? Math.PI / 6) * (1 - (l.penumbra ?? 0)) };
		const ref = { light: push('lights', spec, (((doc['extensions'] ??= {}) as Json)['KHR_lights_punctual'] ??= {}) as Json) };
		let to: Vec3 = [0, 0, -1];
		if (l.kind !== 'point-light') {
			if (l.direction) to = l.direction;
			else {
				// Aimed at a point of the world: as seen from the node, however it is turned.
				const m = node.worldMatrix, target = l.target ?? [0, 0, 0], back = createMat4();
				const way = [0, 1, 2].map((k) => target[k]! - m[12 + k]!) as Vec3;
				invertMat4(back, m);
				transformDirection(to, back, Math.hypot(...way) < 1e-4 ? [0, -1, 0] : way);
			}
		}
		const [x, y, z, w] = aim(to);
		if (Math.abs(w) > 0.999999) return extend(out, 'KHR_lights_punctual', ref);
		const child: Json = { name: `${node.name} aim`, rotation: [x, y, z, w] };
		extend(child, 'KHR_lights_punctual', ref);
		push('children', push('nodes', child), out);
	};
	const visit = (node: SceneNode): number | undefined => {
		if (!node.visible || node.layerMask === 0n) return undefined;
		const index = push('nodes', {}), a = node.attachment;
		nodes.set(node, index);
		const out = (doc['nodes'] as Json[])[index]!;
		Object.assign(out, { name: node.name, translation: [...node.position], rotation: [...node.quaternion], scale: [...node.scale], ...(node.extras ? { extras: node.extras } : {}) });
		if (a?.kind === 'mesh') {
			if (a.geometry.value.topology === 'sprite') warn('glTF has no sprites');
			else {
				out['mesh'] = mesh(node.name, a);
				if (a.morphWeights?.length) out['weights'] = [...a.morphWeights];
				if (a.skin) skins.push([out, a.skin]);
				if (a.instanceColors) warn('glTF has no colors for instances');
				const instances = a.placed?.() ?? a.instances;
				if (instances) {
					const n = a.drawRange?.[0] ?? instances.length / 16;
					const move = new Float32Array(n * 3), turn = new Float32Array(n * 4), size = new Float32Array(n * 3);
					const p: Vec3 = [0, 0, 0], q: Quat = [0, 0, 0, 1], s: Vec3 = [1, 1, 1];
					for (let i = 0; i < n; i++) decomposeTRS(instances.subarray(i * 16, i * 16 + 16) as never, p, q, s), move.set(p, i * 3), turn.set(q, i * 4), size.set(s, i * 3);
					if (n) extend(out, 'EXT_mesh_gpu_instancing', { attributes: { TRANSLATION: accessor(move, 3), ROTATION: accessor(turn, 4), SCALE: accessor(size, 3) } });
				}
			}
		} else if (a?.kind === 'camera') {
			// A box given by its height alone is as wide as the canvas makes it: written square.
			const o = a.ortho && ('halfHeight' in a.ortho ? { left: -a.ortho.halfHeight, right: a.ortho.halfHeight, bottom: -a.ortho.halfHeight, top: a.ortho.halfHeight } : a.ortho), zoom = (o as { zoom?: number } | undefined)?.zoom ?? 1;
			out['camera'] = push('cameras', o
				? { type: 'orthographic', orthographic: { xmag: (o.right - o.left) / 2 / zoom, ymag: (o.top - o.bottom) / 2 / zoom, znear: a.near, zfar: a.far } }
				: { type: 'perspective', perspective: { yfov: a.fovRad, znear: a.near, ...(a.far < Infinity ? { zfar: a.far } : {}) } });
		} else if (a) light(node, out, a as LightAttachment);
		for (const child of node.children) {
			const c = visit(child);
			if (c !== undefined) push('children', c, out);
		}
		return index;
	};

	let top = root;
	while (top.parent) top = top.parent;
	top.updateWorldMatrices();
	const roots = (root.parent ? [root] : root.children).map(visit).filter((i) => i !== undefined);
	push('scenes', roots.length ? { nodes: roots } : {});

	for (const [out, skin] of skins) {
		const joints = skin.joints.map((j) => nodes.get(j));
		if (joints.includes(undefined)) warn('a skin is left out: some of its joints are not in what is written');
		else out['skin'] = once(skin, () => push('skins', { joints, ...(skin.inverseBindMatrices ? { inverseBindMatrices: accessor(skin.inverseBindMatrices, 16) } : {}), ...(nodes.has(skin.skeletonRoot!) ? { skeleton: nodes.get(skin.skeletonRoot!) } : {}) }));
		if (skin.bindMatrix) warn('glTF has no fixed bind matrices for skins');
	}
	for (const clip of options.animations ?? []) {
		const channels: Json[] = [], samplers: Json[] = [];
		for (const { target, path, times, values, interpolation } of clip.tracks) {
			const node = path === 'property' ? undefined : nodes.get(target as SceneNode);
			if (node === undefined || typeof interpolation === 'object') warn(`clip "${clip.name}": tracks of properties, of nodes that aren't written and with curves of their own are left out`);
			else if (times.length) channels.push({ sampler: samplers.push({ input: accessor(times, 1, true), output: accessor(values, path === 'weights' ? 1 : path === 'rotation' ? 4 : 3), interpolation }) - 1, target: { node, path } });
		}
		if (channels.length) push('animations', { name: clip.name, channels, samplers });
	}
	await Promise.all(pictures);

	if (doc['extensions']) used.add('KHR_lights_punctual');
	if (used.size) doc['extensionsUsed'] = [...used];
	if (bytes) doc['buffers'] = [{ byteLength: bytes }];
	const text = new TextEncoder().encode(JSON.stringify(doc)), json = new Uint8Array((text.length + 3) & ~3).fill(32);
	json.set(text);
	const file = new Uint8Array(20 + json.length + (bytes ? 8 + bytes : 0)), dv = new DataView(file.buffer);
	[0x46546c67, 2, file.length, json.length, 0x4e4f534a].forEach((v, i) => dv.setUint32(i * 4, v, true));
	file.set(json, 20);
	if (bytes) {
		let at = 20 + json.length;
		dv.setUint32(at, bytes, true);
		dv.setUint32(at + 4, 0x004e4942, true);
		at += 8;
		for (const c of chunks) file.set(c, at), (at += c.length);
	}
	return file;
}
