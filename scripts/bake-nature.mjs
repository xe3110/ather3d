// Makes the demo site's plants and rocks (assets/nature/plants.glb) from Poly Haven models (CC0, https://polyhaven.com),
// and copies its animals (assets/nature/<animal>.glb) from Fur Loop (CC0, https://github.com/offbyone1/fur-loop).
// The results are committed; run this only to change them:
//   node scripts/bake-nature.mjs <folder with plants/<model>/ (1k glTF, and alpha.png) and animals/*.glb>
// Needs ffmpeg and cwebp. Each plant bends to +X with its morph target "bend", so that wind can move it.
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { glb, webp } from './bake-glb.mjs';

const src = process.argv[2];
if (!src) throw new Error('usage: node scripts/bake-nature.mjs <source folder>');
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/nature');
mkdirSync(out, { recursive: true });

/**
 * Model, texture size, how far its normals turn up (thin leaves pass light on), what its sRGB color is multiplied by, and which
 * of its meshes to take. Leaves have both sides, with the same normals: a double-sided material would turn them down.
 */
const PLANTS = [
	{ model: 'grass_medium_01', size: 1024, up: 0.8, tint: [1.22, 1.32, 1.12], take: ['tall_a', 'tall_b', 'tall_c', 'small_b', 'mid_b'] },
	{ model: 'celandine_01', size: 512, up: 0.6, tint: [1.13, 1.13, 1.05], take: ['_a_', '_b_', '_e_'] },
	{ model: 'dandelion_01', size: 512, up: 0.6, tint: [1.13, 1.13, 1.05], take: ['_c_', '_d_'] },
	{ model: 'rock_moss_set_01', size: 1024, up: 0, take: ['rock03'] },
];

const { json, view, accessor, write } = glb();
json.extensionsUsed = json.extensionsRequired = ['KHR_mesh_quantization', 'EXT_texture_webp'];
Object.assign(json, { images: [], textures: [], materials: [], meshes: [], samplers: [{ magFilter: 9729, minFilter: 9987 }] });
const texture = (bytes) => {
	json.images.push({ bufferView: view(bytes), mimeType: 'image/webp' });
	json.textures.push({ sampler: 0, extensions: { EXT_texture_webp: { source: json.images.length - 1 } } });
	return { index: json.textures.length - 1 };
};

for (const { model, size, up, tint, take } of PLANTS) {
	const dir = path.join(src, 'plants', model), gltf = JSON.parse(readFileSync(path.join(dir, `${model}.gltf`), 'utf8')), bin = readFileSync(path.join(dir, gltf.buffers[0].uri));
	const read = (i) => {
		const a = gltf.accessors[i], v = gltf.bufferViews[a.bufferView], Type = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType], n = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
		if (v.byteStride) throw new Error(`${model}: interleaved data`);
		const at = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
		return new Type(bin.buffer.slice(at, at + n * Type.BYTES_PER_ELEMENT));
	};
	const image = (map) => path.join(dir, `textures/${model}_${map}_1k.jpg`), scale = `scale=${size}:${size}:flags=area`;
	json.materials.push(
		up
			? { name: model, alphaMode: 'MASK', alphaCutoff: 0.25, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.75, baseColorTexture: texture(webp([image('diff'), path.join(dir, 'alpha.png')], `[0]${scale},colorchannelmixer=rr=${tint[0]}:gg=${tint[1]}:bb=${tint[2]}[c];[1]format=gray,${scale}[a];[c][a]alphamerge`, 72, model, true)) } }
			: { name: model, normalTexture: texture(webp([image('nor_gl')], scale, 78, `${model}-n`)), pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.9, baseColorTexture: texture(webp([image('diff')], scale, 74, `${model}-c`)) } },
	);
	for (const name of take) {
		const mesh = gltf.meshes[gltf.nodes.find((n) => n.name.includes(name) && n.mesh !== undefined).mesh], p = mesh.primitives[0];
		const position = read(p.attributes.POSITION), normal = read(p.attributes.NORMAL), uv = read(p.attributes.TEXCOORD_0), count = position.length / 3;
		let height = 0;
		for (let i = 0; i < count; i++) height = Math.max(height, position[i * 3 + 1]);
		const bend = new Float32Array(count * 3), normals = new Int8Array(count * 4), uvs = new Float32Array(uv);
		for (let i = 0; i < count; i++) {
			const h = Math.max(0, position[i * 3 + 1]) / height, push = h * h * height;
			bend.set([push * 0.6, -push * 0.2, 0], i * 3);
			const n = [normal[i * 3] * (1 - up), normal[i * 3 + 1] * (1 - up) + up, normal[i * 3 + 2] * (1 - up)], l = Math.hypot(...n) || 1;
			normals.set(n.map((v) => Math.round((v / l) * 127)), i * 4);
		}
		const front = Array.from(read(p.indices)), sides = up ? front.concat(front.map((_, i) => front[i - (i % 3) + ((3 - (i % 3)) % 3)])) : front;
		const bounds = (a, f) => [0, 1, 2].map((k) => { let b = a[k]; for (let i = 0; i < count; i++) b = f(b, a[i * 3 + k]); return b; });
		const vec = (a) => accessor(a, 'VEC3', { min: bounds(a, Math.min), max: bounds(a, Math.max) });
		json.meshes.push({
			name: `${model.split('_')[0]}_${name.replaceAll('_', '')}`,
			primitives: [{
				material: json.materials.length - 1,
				indices: accessor(Uint16Array.from(sides), 'SCALAR'),
				attributes: { POSITION: vec(position), NORMAL: accessor(normals, 'VEC3', { normalized: true }, { byteStride: 4 }), TEXCOORD_0: accessor(uvs, 'VEC2') },
				...(up ? { targets: [{ POSITION: vec(bend) }] } : {}),
			}],
		});
		json.scenes[0].nodes.push(json.nodes.length);
		json.nodes.push({ name: json.meshes.at(-1).name, mesh: json.meshes.length - 1 });
		console.log(json.meshes.at(-1).name, count, 'vertices', gltf.accessors[p.indices].count / 3, 'triangles, height', height.toFixed(2));
	}
}
write(path.join(out, 'plants.glb'));
for (const a of ['red-deer', 'draft-horse', 'farm-dog', 'crow']) copyFileSync(path.join(src, 'animals', `${a}.glb`), path.join(out, `${a}.glb`));
