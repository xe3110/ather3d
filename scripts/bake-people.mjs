// Makes the demo site's people (assets/people/*.glb) from Microsoft Rocketbox avatars and animations (MIT licence,
// https://github.com/microsoft/Microsoft-Rocketbox). The results are committed; run this only to change them:
//   node scripts/bake-people.mjs <folder with one folder per avatar (.fbx + .tga) and anim/*.fbx>
// Needs ffmpeg and cwebp. Every person gets the same joints, unrotated at rest with the arms down, so that any clip
// fits any person; the shape itself is the avatar's own (its inverse bind matrices take up the difference).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { IRISES, eyePicture, lashPicture, makeEye } from './bake-eyes.mjs';
import { glb, pixels, webp } from './bake-glb.mjs';

const src = process.argv[2];
if (!src) throw new Error('usage: node scripts/bake-people.mjs <source folder> [person …]');
const only = process.argv.slice(3);
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/people');
mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------- FBX

function parseFBX(file) {
	const b = readFileSync(file), big = b.readUInt32LE(23) >= 7500;
	let o = 27;
	const uint = () => ((o += big ? 8 : 4), big ? Number(b.readBigUInt64LE(o - 8)) : b.readUInt32LE(o - 4));
	const arrays = { f: [4, Float32Array], d: [8, Float64Array], l: [8, BigInt64Array], i: [4, Int32Array], b: [1, Uint8Array] };
	const prop = () => {
		const t = String.fromCharCode(b[o++]);
		if (t === 'Y') return (o += 2), b.readInt16LE(o - 2);
		if (t === 'C') return b[o++];
		if (t === 'I') return (o += 4), b.readInt32LE(o - 4);
		if (t === 'F') return (o += 4), b.readFloatLE(o - 4);
		if (t === 'D') return (o += 8), b.readDoubleLE(o - 8);
		if (t === 'L') return (o += 8), Number(b.readBigInt64LE(o - 8));
		if (t === 'S' || t === 'R') {
			const n = b.readUInt32LE(o);
			o += 4 + n;
			return t === 'S' ? b.toString('latin1', o - n, o) : null;
		}
		const [size, Type] = arrays[t], n = b.readUInt32LE(o), packed = b.readUInt32LE(o + 4), length = b.readUInt32LE(o + 8);
		o += 12 + length;
		const data = b.subarray(o - length, o), bytes = new Uint8Array(n * size);
		bytes.set((packed ? inflateSync(data) : data).subarray(0, n * size));
		return new Type(bytes.buffer);
	};
	const node = () => {
		const end = uint(), props = uint();
		uint();
		const length = b[o++], name = b.toString('latin1', o, (o += length));
		if (!end) return null;
		const p = Array.from({ length: props }, prop), c = [];
		while (o < end) {
			const k = node();
			if (!k) break;
			c.push(k);
		}
		o = end;
		return { name, p, c };
	};
	const top = [];
	for (let k; o < b.length && (k = node()); ) top.push(k);
	return top;
}
const kid = (n, name) => n.c.find((k) => k.name === name);

function loadFBX(file) {
	const top = parseFBX(file), objects = new Map(), down = new Map();
	for (const n of top.find((k) => k.name === 'Objects').c)
		objects.set(n.p[0], { id: n.p[0], kind: n.name, label: String(n.p[1]).split('\0')[0], n, props: Object.fromEntries((kid(n, 'Properties70')?.c ?? []).map((q) => [q.p[0], q.p.slice(4)])) });
	for (const { p: [, a, b, via] } of top.find((k) => k.name === 'Connections').c) (down.get(b) ?? down.set(b, []).get(b)).push([a, via]);
	return {
		of: (kind) => [...objects.values()].filter((x) => x.kind === kind),
		children: (id, kind) => (down.get(id) ?? []).map(([a, via]) => ({ ...objects.get(a), via })).filter((x) => x.kind === kind),
	};
}

// ---------------------------------------------------------------- matrices (column-major, as glTF)

const mul = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * b[(i & 12) + k], 0));
const move = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const turn = ([x, y, z], a) => {
	const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
	return [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
};
const euler = ([x, y, z]) => mul(turn([0, 0, 1], (z * Math.PI) / 180), mul(turn([0, 1, 0], (y * Math.PI) / 180), turn([1, 0, 0], (x * Math.PI) / 180)));
const pos = (m) => m.slice(12, 15);
const only3 = (m) => [...m.slice(0, 12), 0, 0, 0, 1];
const inverse = (m) => {
	const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
	return mul(r, move(-m[12], -m[13], -m[14]));
};
const at = (m, p) => [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
const unit = (v) => v.map((x) => x / (Math.hypot(...v) || 1));
/** The shortest turn from one direction to another. */
const between = (a, b) => {
	const u = unit(a), v = unit(b), c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
	return turn(unit(c), Math.atan2(Math.hypot(...c), u[0] * v[0] + u[1] * v[1] + u[2] * v[2]));
};
const quat = ([a, b, c, , d, e, f, , g, h, i]) => {
	const q = [1 + a - e - i, 1 + e - a - i, 1 + i - a - e, 1 + a + e + i], k = q.indexOf(Math.max(...q));
	return unit([[q[0], d + b, g + c, f - h], [d + b, q[1], h + f, g - c], [g + c, h + f, q[2], b - d], [f - h, g - c, b - d, q[3]]][k]);
};

// ---------------------------------------------------------------- the skeleton

/** Joint name → [Rocketbox bone, parent joint]. Rocketbox hangs the thighs and collarbones a joint higher or lower than people do. */
const JOINTS = { Hips: ['Pelvis', null], Spine: ['Spine', 'Hips'], Spine1: ['Spine1', 'Spine'], Chest: ['Spine2', 'Spine1'], Neck: ['Neck', 'Chest'], Head: ['Head', 'Neck'], Jaw: ['MJaw', 'Head'] };
for (const [S, s] of [['Left', 'L'], ['Right', 'R']]) {
	Object.assign(JOINTS, { [`${S}Eye`]: [`${s}Eye`, 'Head'], [`${S}Lid`]: [`${s}EyeBlinkTop`, 'Head'], [`${S}Shoulder`]: [`${s} Clavicle`, 'Chest'], [`${S}Arm`]: [`${s} UpperArm`, `${S}Shoulder`], [`${S}ForeArm`]: [`${s} Forearm`, `${S}Arm`], [`${S}Hand`]: [`${s} Hand`, `${S}ForeArm`] });
	['Thumb', 'Index', 'Middle', 'Ring', 'Little'].forEach((f, i) => [1, 2, 3].forEach((n) => (JOINTS[`${S}${f}${n}`] = [`${s} Finger${i}${n > 1 ? n - 1 : ''}`, n > 1 ? `${S}${f}${n - 1}` : `${S}Hand`])));
	Object.assign(JOINTS, { [`${S}UpLeg`]: [`${s} Thigh`, 'Hips'], [`${S}Leg`]: [`${s} Calf`, `${S}UpLeg`], [`${S}Foot`]: [`${s} Foot`, `${S}Leg`], [`${S}Toe`]: [`${s} Toe0`, `${S}Foot`] });
}
const NAMES = Object.keys(JOINTS);
const bone = (name) => `Bip01 ${JOINTS[name][0]}`;

/** Every bone's bind matrix in metres, and its parent bone. */
function readBind(fbx) {
	const bind = new Map(), up = new Map();
	for (const cluster of fbx.of('Deformer').filter((d) => kid(d.n, 'TransformLink'))) {
		const link = Array.from(kid(cluster.n, 'TransformLink').p[0]);
		for (let i = 12; i < 15; i++) link[i] /= 100;
		bind.set(fbx.children(cluster.id, 'Model')[0].label, link);
	}
	const walk = (id, parent) => fbx.children(id, 'Model').forEach((m) => (up.set(m.label, parent), walk(m.id, m.label)));
	walk(0, null);
	return { bind, up };
}

/** Rest orientation of each joint's bone, the same for everyone: the first person's bind pose with the arms let down. */
function restTurns({ bind }) {
	const rest = new Map(NAMES.map((n) => [n, only3(bind.get(bone(n)))]));
	const below = (n) => NAMES.filter((k) => { for (let j = k; j; j = JOINTS[j][1]) if (j === n) return true; return false; });
	const point = (n, child, to) => {
		// The bone's direction now: its bind direction, turned as the bone has been.
		const offset = at(inverse(bind.get(bone(n))), pos(bind.get(bone(child))));
		const by = between(at(rest.get(n), offset), to);
		for (const k of below(n)) rest.set(k, mul(by, rest.get(k)));
	};
	for (const [S, s] of [['Left', 1], ['Right', -1]]) {
		point(`${S}Arm`, `${S}ForeArm`, [s * 0.13, -1, -0.03]);
		point(`${S}ForeArm`, `${S}Hand`, [s * 0.07, -1, 0.12]);
	}
	return rest;
}

/** Joint positions of one person in that rest pose. */
function restPlaces({ bind }, rest) {
	const place = new Map();
	for (const n of NAMES) {
		const parent = JOINTS[n][1], b = bind.get(bone(n));
		if (!parent) place.set(n, pos(b));
		else place.set(n, at(rest.get(parent), at(inverse(bind.get(bone(parent))), pos(b))).map((v, i) => v + place.get(parent)[i]));
	}
	return place;
}

// ---------------------------------------------------------------- glb

/** A .glb with the joints in it, as nodes. */
function rigged() {
	const { json, view, accessor, write } = glb();
	/** The joints, as nodes; returns the index of each. */
	const skeleton = (place) => {
		const index = new Map();
		for (const n of NAMES) {
			const parent = JOINTS[n][1], p = place.get(n), q = parent ? place.get(parent) : [0, 0, 0];
			index.set(n, json.nodes.length);
			json.nodes.push({ name: n, translation: p.map((v, i) => +(v - q[i]).toFixed(5)) });
			if (parent) (json.nodes[index.get(parent)].children ??= []).push(index.get(n));
		}
		json.scenes[0].nodes.push(index.get('Hips'));
		return index;
	};
	return { json, view, accessor, write, skeleton };
}

// ---------------------------------------------------------------- people

/** Where a color map shows skin (white) and where hair, cloth or lips' and eyes' darkness (black): by the color of the face's middle. */
function skinMask(id, tga) {
	const N = 512, read = (part) => execFileSync('ffmpeg', ['-v', 'error', '-i', tga(part, 'color'), '-vf', `scale=${N}:${N}:flags=area`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 });
	const face = read('head'), look = (d, i) => { const [r, g, b] = [d[i], d[i + 1], d[i + 2]].map((v) => v + 4); return [Math.log(r / g), Math.log(b / g), Math.log(g / 255)]; };
	const middle = [];
	for (let y = N * 0.35; y < N * 0.65; y += 3) for (let x = N * 0.35; x < N * 0.65; x += 3) middle.push(look(face, (Math.floor(y) * N + Math.floor(x)) * 3));
	const skin = [0, 1, 2].map((k) => middle.map((m) => m[k]).sort((a, b) => a - b)[middle.length >> 1]);
	return (part) => {
		const d = part === 'head' ? face : read(part), out = Buffer.alloc(N * N * 4, 255);
		for (let i = 0; i < N * N; i++) {
			const c = look(d, i * 3), off = Math.hypot((c[0] - skin[0]) / 0.2, (c[1] - skin[1]) / 0.24, Math.min(0, c[2] - skin[2]) / 0.75, Math.max(0, c[2] - skin[2]) / 0.6);
			out.fill(255 * Math.min(1, Math.max(0, (1.35 - off) / 0.6)), i * 4, i * 4 + 3);
		}
		return pixels(out, N, `${id}-${part}-skin`);
	};
}

function person(id, rest) {
	const dir = path.join(src, id), files = readdirSync(dir), fbx = loadFBX(path.join(dir, files.find((f) => f.endsWith('.fbx'))));
	const skeleton = readBind(fbx), place = restPlaces(skeleton, rest);
	const { json, view, accessor, write, skeleton: addJoints } = rigged();
	const joints = addJoints(place);

	// Each vertex's weights, those of bones that aren't joints (the face's) going to the nearest one above that is.
	const jointOf = new Map(NAMES.map((n, i) => [bone(n), i]));
	const nearest = (label) => { while (!jointOf.has(label)) label = skeleton.up.get(label) ?? 'Bip01 Pelvis'; return jointOf.get(label); };
	const mesh = fbx.of('Geometry')[0].n, points = kid(mesh, 'Vertices').p[0], weights = Array.from({ length: points.length / 3 }, () => new Map());
	let place0 = null;
	const offset = move(...(fbx.of('Model').find((m) => fbx.children(m.id, 'Geometry').length).props.GeometricTranslation ?? [0, 0, 0]));
	for (const c of fbx.of('Deformer').filter((d) => kid(d.n, 'TransformLink'))) {
		const j = nearest(fbx.children(c.id, 'Model')[0].label), idx = kid(c.n, 'Indexes')?.p[0] ?? [], w = kid(c.n, 'Weights')?.p[0] ?? [];
		// Transform is the mesh in the bone's space: with the bone's own matrix, where the mesh was when bound.
		place0 ??= mul(Array.from(kid(c.n, 'TransformLink').p[0]), mul(Array.from(kid(c.n, 'Transform').p[0]), offset));
		idx.forEach((v, i) => weights[v].set(j, (weights[v].get(j) ?? 0) + w[i]));
	}
	// The lids' joints hold their edges by two thirds, the brows' bones the rest: give them all of it, so that eyes can shut.
	for (const lid of [jointOf.get('Bip01 LEyeBlinkTop'), jointOf.get('Bip01 REyeBlinkTop')]) for (const w of weights) {
		const held = w.get(lid), sum = [...w.values()].reduce((a, b) => a + b, 0);
		if (!held) continue;
		const now = Math.min(1, held / sum / 0.6);
		for (const [j, v] of w) w.set(j, j === lid ? now : held < sum ? (v / (sum - held)) * (1 - now) : 0);
	}
	const layer = (name, values, index) => {
		const l = kid(mesh, name), data = kid(l, values).p[0], ix = kid(l, index)?.p[0], size = name === 'LayerElementUV' ? 2 : 3;
		if (kid(l, 'MappingInformationType').p[0] !== 'ByPolygonVertex') throw new Error(`${id}: ${name} is not per corner`);
		return (corner) => data.subarray((ix ? ix[corner] : corner) * size, ((ix ? ix[corner] : corner) + 1) * size);
	};
	const normal = layer('LayerElementNormal', 'Normals', 'NormalsIndex'), uv = layer('LayerElementUV', 'UV', 'UVIndex');
	const poly = kid(mesh, 'PolygonVertexIndex').p[0], matOf = kid(kid(mesh, 'LayerElementMaterial'), 'Materials').p[0];
	const model = fbx.of('Model').find((m) => fbx.children(m.id, 'Geometry').length), materials = fbx.children(model.id, 'Material').map((m) => m.label.split('_')[1]);
	const eye = [jointOf.get('Bip01 LEye'), jointOf.get('Bip01 REye')], balls = [[], []], skins = [];
	/** Adds a vertex's four heaviest joints. */
	const bind = (prim, w) => {
		const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((s, x) => s + x[1], 0), bytes = top.map((x) => Math.round((x[1] / sum) * 255));
		bytes[0] += 255 - bytes.reduce((a, b) => a + b, 0);
		for (let k = 0; k < 4; k++) prim.joints.push(top[k]?.[0] ?? 0), prim.weights.push(bytes[k] ?? 0);
	};
	const prims = materials.map(() => ({ seen: new Map(), index: [], position: [], normal: [], uv: [], joints: [], weights: [] }));
	for (let c = 0, face = [], f = 0; c < poly.length; c++) {
		face.push(c);
		if (poly[c] >= 0) continue;
		const prim = prims[matOf.length > 1 ? matOf[f] : matOf[0]];
		f++;
		const corners = face.map((corner) => {
			const v = poly[corner] < 0 ? ~poly[corner] : poly[corner];
			return { p: at(place0, points.subarray(v * 3, v * 3 + 3)).map((x) => x / 100), w: weights[v] };
		});
		// The avatar's own eyeballs make way for better ones.
		const ball = eye.findIndex((j) => corners.every(({ w }) => (w.get(j) ?? 0) > 0.95));
		if (ball >= 0) {
			balls[ball].push(...corners.map(({ p }) => p));
			face = [];
			continue;
		}
		if (prim === prims[materials.indexOf('head')]) for (let k = 1; k < corners.length - 1; k++) skins.push([corners[0], corners[k], corners[k + 1]]);
		const ids = face.map((corner) => {
			const v = poly[corner] < 0 ? ~poly[corner] : poly[corner], n = normal(corner), t = uv(corner);
			const key = [v, ...Array.from(n, (x) => Math.round(x * 60)), ...Array.from(t, (x) => Math.round(x * 8192))].join();
			let i = prim.seen.get(key);
			if (i !== undefined) return i;
			prim.seen.set(key, (i = prim.seen.size));
			prim.position.push(...at(place0, points.subarray(v * 3, v * 3 + 3)).map((x) => x / 100));
			prim.normal.push(...unit(at(only3(place0), n)));
			prim.uv.push(t[0], 1 - t[1]);
			bind(prim, weights[v]);
			return i;
		});
		for (let k = 1; k < ids.length - 1; k++) prim.index.push(ids[0], ids[k], ids[k + 1]);
		face = [];
	}

	const eyes = balls.map((ball, i) => makeEye({ ball, skin: skins, side: i ? -1 : 1, joint: eye[i], long: id.startsWith('f') ? 1.35 : 1 }));
	// Their own lashes, coarse cut-outs, go too: what of the loose hair lies this close around an eye.
	const loose = prims[materials.indexOf('opacity')];
	if (loose) {
		const middle = balls.map((b) => [0, 1, 2].map((k) => (Math.min(...b.map((p) => p[k])) + Math.max(...b.map((p) => p[k]))) / 2)), close = (i) => middle.some((m) => Math.hypot(...m.map((v, k) => loose.position[i * 3 + k] - v)) < 0.027);
		const before = loose.index.length;
		loose.index = loose.index.filter((_, i, all) => { const t = i - (i % 3); return ![0, 1, 2].every((k) => close(all[t + k])); });
		console.log(id, (before - loose.index.length) / 3, 'lash triangles replaced');
	};
	for (const [name, part] of [['eyes', 'eyeball'], ['lashes', 'strips']]) {
		const prim = { seen: new Map(), index: [], position: [], normal: [], uv: [], joints: [], weights: [] };
		for (const e of eyes) {
			const from = prim.seen.size;
			for (const { p, n, t, w } of e[part].points) {
				prim.seen.set(prim.seen.size, 0);
				prim.position.push(...p), prim.normal.push(...n), prim.uv.push(...t);
				bind(prim, w);
			}
			prim.index.push(...e[part].index.map((k) => k + from));
		}
		materials.push(name), prims.push(prim);
	}

	// Positions as 16-bit fractions of a box, which the mesh nodes would have to undo; so the inverse bind matrices do.
	const all = prims.flatMap((p) => p.position), S = Math.max(...all.map(Math.abs));
	const inverses = NAMES.flatMap((n) => {
		const skin = mul(mul(move(...place.get(n)), rest.get(n)), inverse(skeleton.bind.get(bone(n))));
		return mul(mul(move(...place.get(n).map((v) => -v)), skin), [S, 0, 0, 0, 0, S, 0, 0, 0, 0, S, 0, 0, 0, 0, 1]);
	});
	json.skins = [{ joints: NAMES.map((n) => joints.get(n)), inverseBindMatrices: accessor(Float32Array.from(inverses), 'MAT4'), skeleton: joints.get('Hips') }];

	// Textures: colour and normals, and roughness made from the specular maps.
	const tga = (part, map) => path.join(dir, files.find((f) => f.endsWith(`_${part}_${map}.tga`)));
	const images = [], skinAt = skinMask(id, tga);
	const texture = (bytes) => {
		json.images = images;
		images.push({ bufferView: view(bytes), mimeType: 'image/webp' });
		(json.textures ??= []).push({ sampler: 0, extensions: { EXT_texture_webp: { source: images.length - 1 } } });
		return { index: images.length - 1 };
	};
	json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
	json.extensionsUsed = json.extensionsRequired = ['KHR_mesh_quantization', 'EXT_texture_webp'];
	json.materials = materials.map((m) => {
		if (m === 'opacity') return { name: 'Hair', alphaMode: 'MASK', alphaCutoff: 0.35, doubleSided: true, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.6, baseColorTexture: texture(webp([tga(m, 'color')], 'scale=1024:1024:flags=area', 76, `${id}-${m}`, true)) } };
		if (m === 'eyes') return { name: 'Eyes', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.06, baseColorTexture: texture(webp([pixels(eyePicture(512, IRISES[id], eyes[0].iris, id.charCodeAt(2) + 7), 512, `${id}-eye`)], 'null', 84, `${id}-eye`)) } };
		if (m === 'lashes') return { name: 'Lashes', alphaMode: 'BLEND', doubleSided: true, pbrMetallicRoughness: { metallicFactor: 1, roughnessFactor: 0.9, baseColorTexture: texture(webp([pixels(lashPicture(512), 512, `${id}-lash`)], 'null', 70, `${id}-lash`, true)) } };
		const head = m === 'head', rough = head ? '235-val*1.15' : '245-val*0.9';
		return {
			name: head ? 'Head' : 'Body',
			normalTexture: texture(webp([tga(m, 'normal')], 'scale=1024:1024:flags=area', head ? 80 : 74, `${id}-${m}-n`)),
			pbrMetallicRoughness: {
				metallicFactor: 0,
				baseColorTexture: texture(webp([tga(m, 'color')], `scale=${head ? '2048:2048' : '1536:1536'}:flags=lanczos`, 74, `${id}-${m}-c`)),
				metallicRoughnessTexture: texture(webp([tga(m, 'specular'), skinAt(m)], `[0]scale=512:512:flags=area,format=gray,lutyuv=y='clip(${rough},60,245)',format=gbrp[g];[1]format=gray,gblur=sigma=2,format=gbrp[r];[g][r]mergeplanes=0x000112:gbrp,lutrgb=b=0`, 70, `${id}-${m}-r`)),
			},
		};
	});
	json.meshes = [{ name: 'Person', primitives: prims.map((p, material) => {
		const count = p.position.length / 3, position = new Int16Array(count * 4), eyes = materials[material] === 'eyes', normals = new (eyes ? Int16Array : Int8Array)(count * 4);
		for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) (position[i * 4 + k] = Math.round((p.position[i * 3 + k] / S) * 32767)), (normals[i * 4 + k] = Math.round(p.normal[i * 3 + k] * (eyes ? 32767 : 127)));
		const bounds = (f) => [0, 1, 2].map((k) => { let b = position[k]; for (let i = 0; i < count; i++) b = f(b, position[i * 4 + k]); return b; });
		return {
			material,
			indices: accessor(Uint16Array.from(p.index), 'SCALAR'),
			attributes: {
				POSITION: accessor(position, 'VEC3', { normalized: true, min: bounds(Math.min), max: bounds(Math.max) }, { byteStride: 8 }),
				NORMAL: accessor(normals, 'VEC3', { normalized: true }, { byteStride: eyes ? 8 : 4 }),
				TEXCOORD_0: accessor(Uint16Array.from(p.uv, (v) => Math.round(Math.min(1, Math.max(0, v)) * 65535)), 'VEC2', { normalized: true }),
				JOINTS_0: accessor(Uint8Array.from(p.joints), 'VEC4'),
				WEIGHTS_0: accessor(Uint8Array.from(p.weights), 'VEC4', { normalized: true }),
			},
		};
	}) }];
	json.scenes[0].nodes.push(json.nodes.length);
	json.nodes.push({ name: 'Person', mesh: 0, skin: 0 });
	console.log(id, 'height', (S * 1).toFixed(3), 'hips', place.get('Hips')[1].toFixed(3), 'triangles', prims.reduce((n, p) => n + p.index.length / 3, 0), 'vertices', prims.reduce((n, p) => n + p.seen.size, 0), materials.join(), 'eye opening', eyes.map((e) => (e.width * 1000).toFixed(1)).join('/'), 'mm');
	write(path.join(out, `${id}.glb`));
}

// ---------------------------------------------------------------- motion

const SECOND = 46186158000;
/** Samples a Rocketbox animation: every joint's turn from its rest, and the hips' path. */
function motion(file, rest, fps) {
	const fbx = loadFBX(file), curves = new Map();
	let end = 0;
	for (const m of fbx.of('Model')) for (const set of fbx.children(m.id, 'AnimationCurveNode')) for (const c of fbx.children(set.id, 'AnimationCurve')) {
		const t = Array.from(kid(c.n, 'KeyTime').p[0], (v) => Number(v) / SECOND);
		end = Math.max(end, t.at(-1));
		curves.set(`${m.id} ${set.via} ${c.via.at(-1)}`, [t, kid(c.n, 'KeyValueFloat').p[0]]);
	}
	const read = (m, what, time) => ['X', 'Y', 'Z'].map((axis, i) => {
		const c = curves.get(`${m.id} ${what} d|${axis}`) ?? curves.get(`${m.id} ${what} ${axis}`);
		if (!c) return m.props[what]?.[i] ?? 0;
		const [t, v] = c, k = Math.max(1, t.findIndex((x) => x >= time));
		return time >= t.at(-1) ? v.at(-1) : v[k - 1] + (v[k] - v[k - 1]) * Math.max(0, (time - t[k - 1]) / (t[k] - t[k - 1]));
	});
	const count = Math.max(2, Math.round(end * fps) + 1), times = Array.from({ length: count }, (_, i) => (end * i) / (count - 1));
	const turns = new Map(NAMES.map((n) => [n, []])), hips = [];
	for (const time of times) {
		const world = new Map(), walk = (id, parent) => fbx.children(id, 'Model').forEach((m) => {
			const local = mul(move(...read(m, 'Lcl Translation', time)), mul(euler(m.props.PreRotation ?? [0, 0, 0]), euler(read(m, 'Lcl Rotation', time))));
			world.set(m.label, mul(parent, local));
			walk(m.id, world.get(m.label));
		});
		walk(0, move(0, 0, 0));
		const now = new Map(NAMES.map((n) => [n, mul(only3(world.get(bone(n))), inverse(rest.get(n)))]));
		for (const n of NAMES) turns.get(n).push(quat(JOINTS[n][1] ? mul(inverse(now.get(JOINTS[n][1])), now.get(n)) : now.get(n)));
		hips.push(pos(world.get(bone('Hips'))).map((v) => v / 100));
	}
	for (const q of turns.values()) for (let i = 1; i < q.length; i++) if (q[i].reduce((s, v, k) => s + v * q[i - 1][k], 0) < 0) q[i] = q[i].map((v) => -v);
	return { times, turns, hips };
}

/** The keys a curve needs to stay within `tolerance` of all of them (Ramer–Douglas–Peucker). */
function needed(times, keys, tolerance) {
	const keep = new Set([0, keys.length - 1]), visit = (a, b) => {
		let worst = tolerance, at = -1;
		for (let i = a + 1; i < b; i++) {
			const f = (times[i] - times[a]) / (times[b] - times[a]), off = Math.hypot(...keys[i].map((v, k) => v - (keys[a][k] + (keys[b][k] - keys[a][k]) * f)));
			if (off > worst) (worst = off), (at = i);
		}
		if (at > 0) keep.add(at), visit(a, at), visit(at, b);
	};
	visit(0, keys.length - 1);
	return [...keep].sort((a, b) => a - b);
}

function motions(clips, rest, place) {
	const { json, accessor, write, skeleton } = rigged(), joints = skeleton(place);
	json.extensionsUsed = json.extensionsRequired = ['KHR_mesh_quantization'];
	json.animations = clips.map(([name, file, fps, tolerance]) => {
		const { times, turns, hips } = motion(path.join(src, 'anim', `${file}.fbx`), rest, fps), animation = { name, channels: [], samplers: [] };
		const add = (joint, path, keys, tol, pack) => {
			let keep = needed(times, keys, tol);
			if (keep.length === 2 && Math.hypot(...keys[0].map((v, i) => v - keys.at(-1)[i])) < tol) keep = [0];
			const input = accessor(Float32Array.from(keep, (i) => times[i]), 'SCALAR', { min: [times[keep[0]]], max: [times[keep.at(-1)]] });
			animation.samplers.push({ input, output: pack(keep.map((i) => keys[i])) });
			animation.channels.push({ sampler: animation.samplers.length - 1, target: { node: joints.get(joint), path } });
		};
		add('Hips', 'translation', hips, 0.0015, (k) => accessor(Float32Array.from(k.flat()), 'VEC3'));
		for (const n of NAMES) if (!/Lid|Eye/.test(n)) add(n, 'rotation', turns.get(n), tolerance, (k) => accessor(Int16Array.from(k.flat(), (v) => Math.round(v * 32767)), 'VEC4', { normalized: true }));
		console.log(name, times.at(-1).toFixed(2), 's, travels', (hips.at(-1)[2] - hips[0][2]).toFixed(3), 'm');
		return animation;
	});
	write(path.join(out, 'motion.glb'));
}

const PEOPLE = ['m06', 'm08', 'f17', 'm12', 'f09', 'f14'];
const first = loadFBX(path.join(src, 'm12', readdirSync(path.join(src, 'm12')).find((f) => f.endsWith('.fbx'))));
const bind = readBind(first), rest = restTurns(bind);
if (!only.length || only.includes('motion'))
	motions(
		[['Walk', 'm_walk_neutral_01', 30, 0.004], ['Walk brisk', 'f_walk_neutral_01', 30, 0.004], ['Idle', 'm_idle_neutral_01', 15, 0.006], ['Idle 2', 'f_idle_neutral_01', 15, 0.006], ['Look around', 'f_idle_look_around_01', 15, 0.006], ['Wave', 'm_wave_01', 30, 0.006], ['Talk', 'm_gestic_talk_neutral_01', 15, 0.01], ['Talk 2', 'f_gestic_talk_neutral_01', 15, 0.01]],
		rest,
		restPlaces(bind, rest),
	);
for (const id of PEOPLE) if (!only.length || only.includes(id)) person(id, rest);
