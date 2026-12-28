// Makes the demo site's animals (assets/nature/<animal>.glb) from Fur Loop (CC0, https://github.com/offbyone1/fur-loop):
// the models as they are, with real eyes where theirs are only painted on,
// moist noses, and a mane and tail of hair for the horse. The results are committed; run this only to change them:
//   node scripts/bake-animals.mjs <folder with <animal>.glb>
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pixels, webp } from './bake-glb.mjs';

const src = process.argv[2];
if (!src) throw new Error('usage: node scripts/bake-animals.mjs <source folder>');
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/nature');

/**
 * Where the left eye is painted (up, forward), its radius, how much of the ball stands out, and how wide and high the pupil and
 * iris are, as fractions of the radius. Colors are linear.
 */
const EYES = {
	'red-deer': { y: 1.552, z: 0.984, r: 0.023, out: 0.42, pupil: [0.42, 0.26], iris: 0.78, color: [0.05, 0.022, 0.008] },
	'draft-horse': { y: 1.96, z: 1.378, r: 0.027, out: 0.42, pupil: [0.46, 0.26], iris: 0.8, color: [0.045, 0.02, 0.008] },
	'farm-dog': { y: 0.741, z: 0.543, r: 0.0115, out: 0.42, pupil: [0.3, 0.3], iris: 0.66, color: [0.11, 0.045, 0.014] },
	crow: { y: 0.3006, z: 0.137, r: 0.0058, out: 0.45, pupil: [0.45, 0.45], iris: 0.8, color: [0.035, 0.018, 0.009] },
};
/** How far forward a nose or beak starts, and its roughness. */
const NOSES = { 'red-deer': [1.168, 0.38], 'farm-dog': [0.64, 0.32], crow: [0.162, 0.4] };
const unit = (v) => v.map((x) => x / (Math.hypot(...v) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * Math.min(1, Math.max(0, t)));

/** Numbers from 0 to 1 that look random and are the same every time. */
const dice = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** A lock of dark hair, root at the top, its strands parting toward the tip. */
function hairPicture(size) {
	const random = dice(11), alpha = new Float32Array(size * size), light = new Float32Array(size * size);
	for (let h = 0; h < 46; h++) {
		const x = (0.12 + random() * 0.76) * size, lean = (random() - 0.5) * size * 0.16, wave = (random() - 0.5) * size * 0.05, turn = random() * 6, length = size * (0.55 + 0.44 * random() ** 0.6), tone = 0.55 + random() * 0.9, width = 0.7 + random() * 1.3;
		for (let y = 0; y < length; y++) {
			const s = y / length, cx = x + lean * s * s + wave * Math.sin(turn + s * 4) * s, w = width * (1 - s * s) + 0.35;
			for (let i = Math.max(0, Math.floor(cx - w - 1)); i <= Math.min(size - 1, cx + w + 1); i++) {
				const a = Math.min(1, Math.max(0, w + 0.5 - Math.abs(i - cx))), at = y * size + i;
				if (a > 0.3) light[at] = tone * (1 - 0.35 * Math.abs(i - cx) / w);
				alpha[at] = Math.max(alpha[at], a);
			}
		}
	}
	const data = Buffer.alloc(size * size * 4);
	for (let i = 0; i < size * size; i++) data.set([36, 28, 24].map((v) => Math.min(255, Math.round(v * (light[i] || 0.8)))).concat(Math.round(alpha[i] * 255)), i * 4);
	return data;
}

/** The horse's mane, forelock and tail, as locks of hair that lie on it and move with the joints under them. */
function horseHair(json, read, P, I) {
	const body = json.meshes[0].primitives[0], J = read(body.attributes.JOINTS_0), W = read(body.attributes.WEIGHTS_0), full = W.constructor === Float32Array ? 1 : W.constructor === Uint8Array ? 255 : 65535, inverse = read(json.skins[0].inverseBindMatrices);
	const named = (n) => json.skins[0].joints.findIndex((k) => json.nodes[k].name === n), random = dice(5);
	const place = (j) => { const m = inverse.subarray(j * 16, j * 16 + 16), l = m[0] ** 2 + m[1] ** 2 + m[2] ** 2; return [0, 1, 2].map((r) => -(m[r * 4] * m[12] + m[r * 4 + 1] * m[13] + m[r * 4 + 2] * m[14]) / l); };
	const out = { position: [], normal: [], uv: [], joints: [], weights: [], index: [] };
	/** A lock along `points` (each a place `p`, an outward direction `n` and joint weights `w`), as wide as `width`. */
	const lock = (points, width) => {
		const from = out.position.length / 3, flip = random() < 0.5;
		points.forEach(({ p, n, w }, i) => {
			const a = points[Math.max(0, i - 1)].p, b = points[Math.min(points.length - 1, i + 1)].p, s = i / (points.length - 1), across = unit(cross(n, b.map((v, k) => v - a[k]))), half = (width / 2) * (1 - 0.3 * s);
			const top = [...w].sort((x, y) => y[1] - x[1]).slice(0, 4), sum = top.reduce((q, x) => q + x[1], 0), bytes = [0, 1, 2, 3].map((k) => Math.round(((top[k]?.[1] ?? 0) / sum) * 255));
			bytes[0] += 255 - bytes.reduce((x, y) => x + y, 0);
			for (const side of [-1, 1]) {
				out.position.push(...p.map((v, k) => v + across[k] * half * side));
				// Rounded, as the coat under it is, and turned up a little: hair passes light on.
				out.normal.push(...unit(n.map((v, k) => v + across[k] * 0.35 * side + (k === 1 ? 0.35 : 0))));
				out.uv.push((side > 0) === flip ? 1 : 0, s);
				for (let k = 0; k < 4; k++) out.joints.push(top[k]?.[0] ?? 0), out.weights.push(bytes[k]);
			}
			if (i) { const q = from + i * 2; for (const t of [[q - 2, q, q + 1], [q - 2, q + 1, q - 1]]) out.index.push(...t, t[0], t[2], t[1]); }
		});
	};
	/** The farthest point of the body along axis `k` (toward `sign`) at the other two coordinates. */
	const surface = (k, sign, q) => {
		const [u, v] = [(k + 1) % 3, (k + 2) % 3];
		let best = null;
		for (let t = 0; t < I.length; t += 3) {
			const [a, b, c] = [I[t], I[t + 1], I[t + 2]], X = (i, m) => P[i * 3 + m], d = (X(b, u) - X(a, u)) * (X(c, v) - X(a, v)) - (X(b, v) - X(a, v)) * (X(c, u) - X(a, u));
			if (Math.abs(d) < 1e-12) continue;
			const s = ((q[u] - X(a, u)) * (X(c, v) - X(a, v)) - (q[v] - X(a, v)) * (X(c, u) - X(a, u))) / d, r = ((X(b, u) - X(a, u)) * (q[v] - X(a, v)) - (X(b, v) - X(a, v)) * (q[u] - X(a, u))) / d;
			if (s < 0 || r < 0 || s + r > 1) continue;
			const at = X(a, k) * (1 - s - r) + X(b, k) * s + X(c, k) * r;
			if (best && (at - best.at) * sign <= 0) continue;
			const w = new Map();
			for (const [i, f] of [[a, 1 - s - r], [b, s], [c, r]]) for (let m = 0; m < 4; m++) w.set(J[i * 4 + m], (w.get(J[i * 4 + m]) ?? 0) + (W[i * 4 + m] / full) * f);
			best = { at, w };
		}
		return best;
	};
	// The mane: roots along the crest, falling down the neck on both sides, most of it on the right.
	const STEPS = 6;
	for (let i = 0; i < 74; i++) {
		const side = i % 3 ? -1 : 1, z = 0.56 + ((i + random() * 0.8) / 74) * 0.66, x = side * (0.004 + random() * 0.02), root = surface(1, 1, [x, 0, z]);
		if (!root) continue;
		const length = (0.3 + random() * 0.13) * Math.min(1, 0.55 + (z - 0.56) * 2), points = [{ p: [x, root.at + 0.006, z], n: unit([side * 0.6, 1, 0]), w: root.w }];
		let last = root.w, px = x;
		for (let s = 1; s <= STEPS; s++) {
			const f = s / STEPS, y = root.at + 0.012 - length * f, zz = z - 0.05 * f + 0.02 * Math.sin(f * 5 + i), hit = surface(0, side, [0, y, zz]);
			if (hit) (px = hit.at + side * (0.014 + random() * 0.012)), (last = hit.w);
			points.push({ p: [px, y, zz], n: unit([side, 0.25, 0]), w: last });
		}
		lock(points, 0.075 + random() * 0.035);
	}
	// The forelock, between the ears and down the forehead.
	for (let i = 0; i < 16; i++) {
		const x = (random() - 0.5) * 0.1, z0 = 1.25 + random() * 0.03, root = surface(1, 1, [x, 0, z0]), points = [{ p: [x, root.at + 0.004, z0], n: [0, 1, 0], w: new Map([[named('Head'), 1]]) }];
		for (let s = 1, length = 0.16 + random() * 0.17; s <= STEPS; s++) {
			const f = s / STEPS, y = root.at + 0.01 - length * f, hit = surface(2, 1, [x * (1 + f * 0.3), y, 0]);
			points.push({ p: [x * (1 + f * 0.3), y, (hit?.at ?? points.at(-1).p[2]) + 0.008 + (i % 4) * 0.004], n: unit([x * 4, 0.3, 1]), w: points[0].w });
		}
		lock(points, 0.045);
	}
	// The tail: around the dock, down past its end.
	const chain = [2, 3, 4, 5, 6, 7].map((n) => named(`Tail${n}`)), spine = chain.map(place);
	spine.push([0, spine.at(-1)[1] - 0.17, spine.at(-1)[2] - 0.02], [0, spine.at(-1)[1] - 0.34, spine.at(-1)[2] - 0.03]);
	for (let i = 0; i < 64; i++) {
		const a = i * 2.39996, inner = 0.55 + 0.5 * random(), out2 = [Math.cos(a), 0, Math.sin(a)], start = Math.floor(random() ** 1.6 * 3.2), stop = spine.length - (random() < 0.3 ? 2 : 1), points = [];
		for (let s = start; s <= stop; s++) {
			const f = (s - start) / Math.max(1, stop - start), wide = inner * (0.075 + 0.075 * Math.sin(Math.PI * Math.min(1, 0.15 + f * 0.85)) - 0.045 * f), p = spine[s];
			points.push({ p: [p[0] + out2[0] * wide, p[1] + (s === start ? 0.03 : 0), p[2] + out2[2] * wide * 0.9], n: unit([out2[0], 0.1, out2[2]]), w: new Map([[chain[Math.min(s, chain.length - 1)], 1]]) });
		}
		lock(points, 0.085 + random() * 0.03);
	}
	return out;
}

for (const [animal, eye] of Object.entries(EYES)) {
	const file = readFileSync(path.join(src, `${animal}.glb`)), length = file.readUInt32LE(12), json = JSON.parse(file.subarray(20, 20 + length)), start = 28 + length, bin = file.subarray(start, start + file.readUInt32LE(20 + length));
	const read = (i) => {
		const a = json.accessors[i], v = json.bufferViews[a.bufferView], Type = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType], per = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type], step = v.byteStride ?? per * Type.BYTES_PER_ELEMENT, result = new Type(a.count * per);
		for (let k = 0; k < a.count; k++) { const at = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + k * step; result.set(new Type(bin.buffer.slice(at, at + per * Type.BYTES_PER_ELEMENT)), k * per); }
		return result;
	};
	const body = json.meshes[0].primitives[0], P = read(body.attributes.POSITION), I = read(body.indices), head = json.skins[0].joints.findIndex((k) => json.nodes[k].name === 'Head');
	const position = [], normal = [], color = [], index = [];
	for (const side of [1, -1]) {
		// Where a line from the side meets the head, and which way the head faces around there.
		let hit = 0;
		const around = [0, 0, 0];
		for (let t = 0; t < I.length; t += 3) {
			const [a, b, c] = [0, 1, 2].map((k) => P.subarray(I[t + k] * 3, I[t + k] * 3 + 3)), n = cross([0, 1, 2].map((k) => b[k] - a[k]), [0, 1, 2].map((k) => c[k] - a[k]));
			const near = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
			if (near[0] * side > 0 && n[0] * side > 0 && Math.hypot(near[1] - eye.y, near[2] - eye.z) < eye.r * 2.2) for (let k = 0; k < 3; k++) around[k] += n[k];
			if (Math.abs(n[0]) < 1e-12) continue;
			const w = [[b, c], [c, a], [a, b]].map(([p, q]) => ((p[1] - eye.y) * (q[2] - eye.z) - (p[2] - eye.z) * (q[1] - eye.y)) / n[0]);
			if (w.some((v) => v < 0)) continue;
			const x = w[0] * a[0] + w[1] * b[0] + w[2] * c[0];
			if (x * side > hit * side) hit = x;
		}
		if (!hit) throw new Error(`${animal}: no head at its eye`);
		const front = unit(around), right = unit(cross([0, 1, 0], front)), up = cross(front, right), middle = [hit, eye.y, eye.z].map((v, k) => v - front[k] * eye.r * (1 - eye.out)), from = position.length / 3, RINGS = 11, AROUND = 22;
		for (let i = 0; i <= RINGS; i++) for (let j = 0; j <= AROUND; j++) {
			const a = (i / RINGS) * 1.45, b = (j / AROUND) * Math.PI * 2, x = Math.sin(a) * Math.cos(b), y = Math.sin(a) * Math.sin(b), n = [0, 1, 2].map((k) => right[k] * x + up[k] * y + front[k] * Math.cos(a));
			position.push(...n.map((v, k) => middle[k] + v * eye.r));
			normal.push(...n);
			// A pupil (a lying oval in hoofed animals), an iris darker at its rim and streaked, and a dark white.
			const p = Math.hypot(x / eye.pupil[0], y / eye.pupil[1]), r = Math.hypot(x, y) / eye.iris, streak = 0.85 + 0.3 * Math.abs(Math.sin(j * 5.1));
			let c = mix([0.002, 0.002, 0.003], eye.color.map((v) => v * streak * (1.25 - y)), (p - 0.9) * 5);
			c = mix(c, [0.006, 0.004, 0.003], (r - 0.8) * 5);
			color.push(...c, 1);
			if (i < RINGS && j < AROUND) { const q = from + i * (AROUND + 1) + j, d = q + AROUND + 1; index.push(q, d, d + 1, q, d + 1, q + 1); }
		}
		console.log(animal, side > 0 ? 'left' : 'right', 'eye at', middle.map((v) => v.toFixed(3)).join(), 'facing', front.map((v) => v.toFixed(2)).join());
	}
	const nose = NOSES[animal], hair = animal === 'draft-horse' && horseHair(json, read, P, I);
	const parts = [bin], count = position.length / 3;
	let size = bin.length;
	const accessor = (array, type, per, extra = {}, byteStride) => {
		const bytes = Buffer.from(array.buffer), pad = -size & 3;
		parts.push(Buffer.alloc(pad), bytes);
		json.bufferViews.push({ buffer: 0, byteOffset: size + pad, byteLength: bytes.length, ...(byteStride ? { byteStride } : {}) });
		size += pad + bytes.length;
		json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: { Int8Array: 5120, Uint8Array: 5121, Int16Array: 5122, Uint16Array: 5123, Float32Array: 5126 }[array.constructor.name], count: array.length / per, type, ...extra });
		return json.accessors.length - 1;
	};
	const bounds = (f, from = position) => [0, 1, 2].map((k) => { let b = Math.fround(from[k]); for (let i = 0; i < from.length / 3; i++) b = f(b, Math.fround(from[i * 3 + k])); return b; });
	for (const k of ['extensionsUsed', 'extensionsRequired']) json[k] = [...new Set([...(json[k] ?? []), 'KHR_mesh_quantization'])];
	json.materials.push({ name: 'Eyes', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.08 } });
	json.meshes[0].primitives.push({
		material: json.materials.length - 1,
		indices: accessor(Uint16Array.from(index), 'SCALAR', 1),
		attributes: {
			POSITION: accessor(Float32Array.from(position), 'VEC3', 3, { min: bounds(Math.min), max: bounds(Math.max) }),
			NORMAL: accessor(Int8Array.from({ length: count * 4 }, (_, i) => (i % 4 < 3 ? Math.round(normal[(i >> 2) * 3 + (i % 4)] * 127) : 0)), 'VEC3', 4, { normalized: true }, 4),
			COLOR_0: accessor(Uint16Array.from(color, (v) => Math.round(v * 65535)), 'VEC4', 4, { normalized: true }),
			JOINTS_0: accessor(Uint8Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : head)), 'VEC4', 4),
			WEIGHTS_0: accessor(Uint8Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 255)), 'VEC4', 4, { normalized: true }),
		},
	});
	if (nose) {
		// The same surface and pictures, with a sheen.
		const wet = [], dry = [];
		for (let t = 0; t < I.length; t += 3) (I.subarray(t, t + 3).every((i) => P[i * 3 + 2] > nose[0]) ? wet : dry).push(...I.subarray(t, t + 3));
		const skin = json.materials[body.material], Type = I.constructor === Uint32Array ? Uint32Array : Uint16Array;
		// The rest keeps its place in the file.
		const v = json.bufferViews[json.accessors[body.indices].bufferView], at = (v.byteOffset ?? 0) + (json.accessors[body.indices].byteOffset ?? 0);
		parts[0] = Buffer.from(bin);
		parts[0].set(Buffer.from(Type.from(dry).buffer), at);
		json.accessors[body.indices].count = dry.length;
		delete json.accessors[body.indices].min, delete json.accessors[body.indices].max;
		json.materials.push({ ...skin, name: 'Nose', pbrMetallicRoughness: { ...skin.pbrMetallicRoughness, roughnessFactor: nose[1] } });
		json.meshes[0].primitives.push({ ...body, indices: accessor(Uint16Array.from(wet), 'SCALAR', 1), material: json.materials.length - 1 });
		console.log(animal, 'nose', wet.length / 3, 'triangles');
	}
	if (hair) {
		const image = webp([pixels(hairPicture(256), 256, 'hair')], 'null', 60, 'hair', true), pad = -size & 3, n = hair.position.length / 3;
		parts.push(Buffer.alloc(pad), image);
		json.bufferViews.push({ buffer: 0, byteOffset: size + pad, byteLength: image.length });
		size += pad + image.length;
		json.images.push({ bufferView: json.bufferViews.length - 1, mimeType: 'image/webp', name: 'hair' });
		json.textures.push({ sampler: 0, extensions: { EXT_texture_webp: { source: json.images.length - 1 } } });
		// It takes the place of the few coarse tufts the model has.
		const tufts = json.meshes[0].primitives.findIndex((p) => /FurCards/.test(json.materials[p.material].name));
		json.materials.push({ name: 'Hair', alphaMode: 'MASK', alphaCutoff: 0.4, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.62, baseColorTexture: { index: json.textures.length - 1 } } });
		json.meshes[0].primitives[tufts] = {
			material: json.materials.length - 1,
			indices: accessor(Uint16Array.from(hair.index), 'SCALAR', 1),
			attributes: {
				POSITION: accessor(Float32Array.from(hair.position), 'VEC3', 3, { min: bounds(Math.min, hair.position), max: bounds(Math.max, hair.position) }),
				NORMAL: accessor(Int8Array.from({ length: n * 4 }, (_, i) => (i % 4 < 3 ? Math.round(hair.normal[(i >> 2) * 3 + (i % 4)] * 127) : 0)), 'VEC3', 4, { normalized: true }, 4),
				TEXCOORD_0: accessor(Uint16Array.from(hair.uv, (v) => Math.round(Math.min(1, Math.max(0, v)) * 65535)), 'VEC2', 2, { normalized: true }),
				JOINTS_0: accessor(Uint8Array.from(hair.joints), 'VEC4', 4),
				WEIGHTS_0: accessor(Uint8Array.from(hair.weights), 'VEC4', 4, { normalized: true }),
			},
		};
		console.log(animal, 'hair', hair.index.length / 6, 'triangles, picture', (image.length / 1024).toFixed(0), 'KB');
	}
	const pad = -size & 3;
	parts.push(Buffer.alloc(pad));
	json.buffers[0].byteLength = size += pad;
	let text = Buffer.from(JSON.stringify(json));
	text = Buffer.concat([text, Buffer.alloc(-text.length & 3, 32)]);
	const top = Buffer.alloc(20), mid = Buffer.alloc(8);
	[0x46546c67, 2, 28 + text.length + size, text.length, 0x4e4f534a].forEach((v, i) => top.writeUInt32LE(v, i * 4));
	mid.writeUInt32LE(size, 0), mid.writeUInt32LE(0x004e4942, 4);
	writeFileSync(path.join(out, `${animal}.glb`), Buffer.concat([top, text, mid, ...parts]));
	console.log(`${animal}.glb: ${((28 + text.length + size) / 1024).toFixed(0)} KB, ${((28 + text.length + size - file.length) / 1024).toFixed(0)} KB more`);
}
