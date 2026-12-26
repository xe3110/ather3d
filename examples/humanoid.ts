// A procedural human for the demo routes: a 30-joint skeleton with real proportions, a smooth skinned body
// (skin, shirt, trousers, shoes) lofted around it, a face, and clips that move it like a person.
import { SceneNode, pbrMaterial, type GeometryData, type MaterialData, type ResourceHandle, type SkeletonData } from '../src/core/index.ts';
import { createSphereGeometry } from '../src/renderer/index.ts';
import { computeAABBFromPositions } from '../src/math/index.ts';
import type { AnimationClip, KeyframeTrack } from '../src/animation/index.ts';

type V3 = [number, number, number];
type Quat4 = [number, number, number, number];

// ---------------------------------------------------------------- skeleton

/** Each joint: name, parent, rest position (metres, character space: y up, facing +z, its left at +x). */
const sided = (s: 1 | -1, side: string): Array<[string, string, V3]> => [
	[`${side}Shoulder`, 'Chest', [s * 0.045, 1.425, -0.015]],
	[`${side}Arm`, `${side}Shoulder`, [s * 0.18, 1.415, -0.02]],
	[`${side}ForeArm`, `${side}Arm`, [s * 0.225, 1.135, -0.03]],
	[`${side}Hand`, `${side}ForeArm`, [s * 0.255, 0.89, -0.012]],
	[`${side}HandTip`, `${side}Hand`, [s * 0.268, 0.71, 0]],
	[`${side}UpLeg`, 'Hips', [s * 0.092, 0.93, 0]],
	[`${side}Leg`, `${side}UpLeg`, [s * 0.098, 0.51, 0.012]],
	[`${side}Foot`, `${side}Leg`, [s * 0.104, 0.09, -0.012]],
	[`${side}Toe`, `${side}Foot`, [s * 0.11, 0.02, 0.15]],
];
export const HUMAN_BONES: ReadonlyArray<readonly [string, string | null, V3]> = [
	['Hips', null, [0, 0.98, 0]],
	['Spine', 'Hips', [0, 1.1, -0.005]],
	['Chest', 'Spine', [0, 1.27, -0.01]],
	['Neck', 'Chest', [0, 1.47, -0.012]],
	['Head', 'Neck', [0, 1.575, 0]],
	['HeadTop', 'Head', [0, 1.8, 0.005]],
	...sided(1, 'Left'),
	...sided(-1, 'Right'),
];
const BONE_INDEX = new Map(HUMAN_BONES.map(([n], i) => [n, i]));
const REST = new Map(HUMAN_BONES.map(([n, , p]) => [n, p]));

export type HumanJoints = Record<string, SceneNode>;

/** The joint nodes alone, in their rest pose: `root` holds `Hips`. */
export function createHumanJoints(): { root: SceneNode; joints: HumanJoints; list: SceneNode[] } {
	const root = new SceneNode({ name: 'Human' });
	const joints: HumanJoints = {};
	const list: SceneNode[] = [];
	for (const [name, parent, p] of HUMAN_BONES) {
		const pp = parent ? REST.get(parent)! : ([0, 0, 0] as V3);
		const j = new SceneNode({ name, position: [p[0] - pp[0], p[1] - pp[1], p[2] - pp[2]] });
		(parent ? joints[parent]! : root).add(j);
		joints[name] = j;
		list.push(j);
	}
	return { root, joints, list };
}

/** Inverse bind matrices of the rest pose: each joint's rest translation, negated. */
export function humanInverseBindMatrices(): Float32Array {
	const m = new Float32Array(HUMAN_BONES.length * 16);
	HUMAN_BONES.forEach(([, , p], i) => m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16));
	return m;
}

// ---------------------------------------------------------------- body surface

type Weights = Record<string, number>;
interface Key {
	readonly p: V3;
	/** Half-width across the part and half-depth (or height, for feet). */
	readonly r: readonly [number, number];
	readonly w: Weights;
}
interface Loft {
	readonly keys: readonly Key[];
	readonly capStart?: number;
	readonly capEnd?: number;
	readonly sub?: number;
	readonly sides?: number;
}

interface Mesh {
	positions: number[];
	normals: number[];
	joints: number[];
	weights: number[];
	indices: number[];
}
const newMesh = (): Mesh => ({ positions: [], normals: [], joints: [], weights: [], indices: [] });

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
	const l = Math.hypot(...a) || 1;
	return [a[0] / l, a[1] / l, a[2] / l];
};
const mixWeights = (a: Weights, b: Weights, t: number): Weights => {
	const out: Weights = {};
	for (const k in a) out[k] = (out[k] ?? 0) + a[k]! * (1 - t);
	for (const k in b) out[k] = (out[k] ?? 0) + b[k]! * t;
	return out;
};

/** A tube through `keys` with elliptical rings, rounded ends, smooth normals and blended joint weights. */
function loft(mesh: Mesh, spec: Loft): void {
	const { keys, sub = 3, sides = 18 } = spec;
	interface Ring {
		c: V3;
		a: number;
		b: number;
		w: Weights;
		nt: number;
	}
	const main: Ring[] = [];
	for (let k = 0; k < keys.length - 1; k++) {
		const A = keys[k]!, B = keys[k + 1]!;
		for (let s = 0; s < sub; s++) {
			const t = s / sub;
			main.push({ c: add3(A.p, sub3(B.p, A.p), t), a: A.r[0] + (B.r[0] - A.r[0]) * t, b: A.r[1] + (B.r[1] - A.r[1]) * t, w: mixWeights(A.w, B.w, t), nt: 0 });
		}
	}
	const last = keys[keys.length - 1]!;
	main.push({ c: last.p, a: last.r[0], b: last.r[1], w: last.w, nt: 0 });
	const tangentAt = (i: number): V3 => norm(sub3(main[Math.min(i + 1, main.length - 1)]!.c, main[Math.max(i - 1, 0)]!.c));
	const rings: Array<Ring & { t: V3 }> = [];
	const cap = (end: Ring, t: V3, length: number, dir: 1 | -1): Array<Ring & { t: V3 }> => {
		const out: Array<Ring & { t: V3 }> = [];
		for (let i = 1; i <= 4; i++) {
			const ang = (i / 4) * (Math.PI / 2);
			const shrink = i === 4 ? 0.02 : Math.cos(ang);
			out.push({ c: add3(end.c, t, dir * length * Math.sin(ang)), a: end.a * shrink, b: end.b * shrink, w: end.w, nt: dir * Math.sin(ang), t });
		}
		return out;
	};
	if (spec.capStart) rings.push(...cap(main[0]!, tangentAt(0), spec.capStart, -1).reverse());
	main.forEach((r, i) => rings.push({ ...r, t: tangentAt(i) }));
	if (spec.capEnd) rings.push(...cap(main[main.length - 1]!, tangentAt(main.length - 1), spec.capEnd, 1));

	const base = mesh.positions.length / 3;
	for (const r of rings) {
		const ref: V3 = Math.abs(r.t[1]) > 0.5 ? [0, 0, 1] : [0, 1, 0];
		const side = norm(cross(ref, r.t));
		const front = cross(r.t, side);
		const top = Object.entries(r.w).filter(([, v]) => v > 1e-4).sort((x, y) => y[1] - x[1]).slice(0, 4);
		const total = top.reduce((s, [, v]) => s + v, 0);
		const ji = [0, 0, 0, 0], wi = [0, 0, 0, 0];
		top.forEach(([n, v], i) => {
			ji[i] = BONE_INDEX.get(n)!;
			wi[i] = v / total;
		});
		const radial = Math.sqrt(1 - r.nt * r.nt);
		for (let j = 0; j < sides; j++) {
			const phi = (j / sides) * Math.PI * 2;
			const cs = Math.cos(phi), sn = Math.sin(phi);
			mesh.positions.push(...add3(add3(r.c, side, r.a * cs), front, r.b * sn));
			// The ellipse's outward normal (no division, so it holds at the cap's tip), tipped along the tube at the caps.
			const en = norm(add3([side[0] * cs * r.b, side[1] * cs * r.b, side[2] * cs * r.b], front, sn * r.a));
			mesh.normals.push(...norm(add3([en[0] * radial, en[1] * radial, en[2] * radial], r.t, r.nt)));
			mesh.joints.push(...ji);
			mesh.weights.push(...wi);
		}
	}
	const first = mesh.indices.length;
	for (let i = 0; i < rings.length - 1; i++)
		for (let j = 0; j < sides; j++) {
			const a = base + i * sides + j, b = base + (i + 1) * sides + j, c = base + (i + 1) * sides + ((j + 1) % sides), d = base + i * sides + ((j + 1) % sides);
			mesh.indices.push(a, b, c, a, c, d);
		}
	// Wind every triangle outward (double-sided shading flips normals of back faces, so this matters).
	const mid = first + Math.floor((mesh.indices.length - first) / 2 / 3) * 3;
	const v = (k: number): V3 => {
		const i = mesh.indices[k]! * 3;
		return [mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!];
	};
	const fn = cross(sub3(v(mid + 1), v(mid)), sub3(v(mid + 2), v(mid)));
	const i0 = mesh.indices[mid]! * 3;
	if (dot(fn, [mesh.normals[i0]!, mesh.normals[i0 + 1]!, mesh.normals[i0 + 2]!]) < 0)
		for (let k = first; k < mesh.indices.length; k += 3) [mesh.indices[k + 1], mesh.indices[k + 2]] = [mesh.indices[k + 2]!, mesh.indices[k + 1]!];
}

const W = (...pairs: Array<[string, number]>): Weights => Object.fromEntries(pairs);
const one = (bone: string): Weights => ({ [bone]: 1 });

/** The body, by material: skin, shirt, trousers and shoes. */
function buildBody(): Record<'skin' | 'shirt' | 'pants' | 'shoes', Mesh> {
	const skin = newMesh(), shirt = newMesh(), pants = newMesh(), shoes = newMesh();
	// Torso, from the waistband to the neckline.
	loft(shirt, {
		sides: 24,
		capEnd: 0.025,
		keys: [
			{ p: [0, 0.945, 0], r: [0.158, 0.104], w: W(['Hips', 0.65], ['Spine', 0.35]) },
			{ p: [0, 0.975, -0.002], r: [0.151, 0.099], w: W(['Hips', 0.4], ['Spine', 0.6]) },
			{ p: [0, 1.04, -0.004], r: [0.143, 0.094], w: one('Spine') },
			{ p: [0, 1.15, -0.008], r: [0.152, 0.1], w: W(['Spine', 0.55], ['Chest', 0.45]) },
			{ p: [0, 1.26, -0.01], r: [0.168, 0.11], w: one('Chest') },
			{ p: [0, 1.36, -0.012], r: [0.18, 0.105], w: one('Chest') },
			{ p: [0, 1.43, -0.015], r: [0.165, 0.088], w: one('Chest') },
			{ p: [0, 1.465, -0.015], r: [0.085, 0.066], w: W(['Chest', 0.7], ['Neck', 0.3]) },
		],
	});
	// Pelvis.
	loft(pants, {
		sides: 24,
		capStart: 0.03,
		keys: [
			{ p: [0, 0.89, -0.004], r: [0.13, 0.085], w: one('Hips') },
			{ p: [0, 0.925, 0], r: [0.15, 0.098], w: one('Hips') },
			{ p: [0, 0.975, 0], r: [0.136, 0.088], w: W(['Hips', 0.8], ['Spine', 0.2]) },
		],
	});
	// Neck and head.
	loft(skin, {
		keys: [
			{ p: [0, 1.43, -0.014], r: [0.064, 0.06], w: one('Chest') },
			{ p: [0, 1.51, -0.008], r: [0.058, 0.056], w: W(['Neck', 0.7], ['Chest', 0.3]) },
			{ p: [0, 1.6, 0.0], r: [0.056, 0.056], w: W(['Neck', 0.4], ['Head', 0.6]) },
		],
	});
	loft(skin, {
		sides: 28,
		sub: 4,
		capStart: 0.02,
		capEnd: 0.035,
		keys: [
			{ p: [0, 1.6, 0.022], r: [0.055, 0.066], w: one('Head') },
			{ p: [0, 1.635, 0.016], r: [0.078, 0.092], w: one('Head') },
			{ p: [0, 1.69, 0.008], r: [0.089, 0.104], w: one('Head') },
			{ p: [0, 1.745, 0.0], r: [0.085, 0.1], w: one('Head') },
			{ p: [0, 1.775, -0.004], r: [0.066, 0.08], w: one('Head') },
		],
	});
	for (const s of [1, -1] as const) {
		const S = s > 0 ? 'Left' : 'Right';
		const b = (n: string) => `${S}${n}`;
		// Sleeve: shoulder to just above the elbow.
		loft(shirt, {
			capStart: 0.025,
			capEnd: 0.008,
			keys: [
				{ p: [s * 0.15, 1.415, -0.018], r: [0.058, 0.054], w: W(['Chest', 0.4], [b('Arm'), 0.6]) },
				{ p: [s * 0.19, 1.36, -0.021], r: [0.053, 0.05], w: one(b('Arm')) },
				{ p: [s * 0.207, 1.27, -0.025], r: [0.047, 0.046], w: one(b('Arm')) },
				{ p: [s * 0.214, 1.215, -0.027], r: [0.046, 0.045], w: one(b('Arm')) },
			],
		});
		// Bare arm from inside the sleeve to the fingertips.
		loft(skin, {
			capEnd: 0.018,
			keys: [
				{ p: [s * 0.206, 1.26, -0.025], r: [0.039, 0.039], w: one(b('Arm')) },
				{ p: [s * 0.221, 1.16, -0.029], r: [0.035, 0.036], w: W([b('Arm'), 0.75], [b('ForeArm'), 0.25]) },
				{ p: [s * 0.225, 1.135, -0.03], r: [0.035, 0.036], w: W([b('Arm'), 0.5], [b('ForeArm'), 0.5]) },
				{ p: [s * 0.229, 1.1, -0.027], r: [0.037, 0.039], w: W([b('ForeArm'), 0.8], [b('Arm'), 0.2]) },
				{ p: [s * 0.24, 1.02, -0.021], r: [0.035, 0.038], w: one(b('ForeArm')) },
				{ p: [s * 0.252, 0.91, -0.014], r: [0.025, 0.03], w: W([b('ForeArm'), 0.6], [b('Hand'), 0.4]) },
				{ p: [s * 0.256, 0.87, -0.01], r: [0.017, 0.04], w: one(b('Hand')) },
				{ p: [s * 0.261, 0.81, -0.005], r: [0.02, 0.044], w: one(b('Hand')) },
				{ p: [s * 0.266, 0.75, 0], r: [0.015, 0.036], w: one(b('Hand')) },
				{ p: [s * 0.268, 0.72, 0.002], r: [0.011, 0.026], w: one(b('Hand')) },
			],
		});
		// Thumb.
		loft(skin, {
			sides: 10,
			capEnd: 0.01,
			keys: [
				{ p: [s * 0.25, 0.875, 0.018], r: [0.013, 0.013], w: one(b('Hand')) },
				{ p: [s * 0.247, 0.835, 0.038], r: [0.011, 0.011], w: one(b('Hand')) },
				{ p: [s * 0.248, 0.81, 0.046], r: [0.009, 0.009], w: one(b('Hand')) },
			],
		});
		// Trouser leg: hip to ankle.
		loft(pants, {
			capEnd: 0.012,
			keys: [
				{ p: [s * 0.088, 0.95, 0], r: [0.086, 0.09], w: W(['Hips', 0.5], [b('UpLeg'), 0.5]) },
				{ p: [s * 0.093, 0.85, 0.002], r: [0.085, 0.088], w: one(b('UpLeg')) },
				{ p: [s * 0.096, 0.66, 0.008], r: [0.066, 0.069], w: one(b('UpLeg')) },
				{ p: [s * 0.098, 0.55, 0.012], r: [0.054, 0.057], w: W([b('UpLeg'), 0.75], [b('Leg'), 0.25]) },
				{ p: [s * 0.098, 0.51, 0.013], r: [0.052, 0.056], w: W([b('UpLeg'), 0.45], [b('Leg'), 0.55]) },
				{ p: [s * 0.1, 0.42, 0.008], r: [0.053, 0.059], w: one(b('Leg')) },
				{ p: [s * 0.102, 0.25, -0.002], r: [0.044, 0.047], w: one(b('Leg')) },
				{ p: [s * 0.104, 0.11, -0.01], r: [0.038, 0.04], w: W([b('Leg'), 0.85], [b('Foot'), 0.15]) },
			],
		});
		// Shoe, heel to toe.
		loft(shoes, {
			capStart: 0.02,
			capEnd: 0.035,
			keys: [
				{ p: [s * 0.104, 0.062, -0.06], r: [0.042, 0.056], w: W([b('Foot'), 0.8], [b('Leg'), 0.2]) },
				{ p: [s * 0.106, 0.06, 0.0], r: [0.047, 0.056], w: one(b('Foot')) },
				{ p: [s * 0.108, 0.045, 0.07], r: [0.049, 0.04], w: one(b('Foot')) },
				{ p: [s * 0.11, 0.035, 0.145], r: [0.043, 0.029], w: one(b('Foot')) },
			],
		});
	}
	return { skin, shirt, pants, shoes };
}

const toGeometry = (m: Mesh): GeometryData => {
	const positions = new Float32Array(m.positions);
	return {
		positions,
		normals: new Float32Array(m.normals),
		indices: new Uint16Array(m.indices),
		joints: new Uint16Array(m.joints),
		weights: new Float32Array(m.weights),
		bounds: computeAABBFromPositions(positions),
	};
};

let bodyCache: Record<'skin' | 'shirt' | 'pants' | 'shoes', GeometryData> | null = null;
/** The body's four skinned geometries (skin, shirt, trousers, shoes), in the rest pose. */
export function humanBodyGeometry(): Record<'skin' | 'shirt' | 'pants' | 'shoes', GeometryData> {
	if (!bodyCache) {
		const b = buildBody();
		bodyCache = { skin: toGeometry(b.skin), shirt: toGeometry(b.shirt), pants: toGeometry(b.pants), shoes: toGeometry(b.shoes) };
	}
	return bodyCache;
}

/** Rigid parts of the face on the head joint: [material, position (character space), scale]. */
export const FACE: ReadonlyArray<readonly ['hair' | 'eye' | 'pupil' | 'skin' | 'lips', V3, V3]> = [
	['hair', [0, 1.752, -0.012], [0.094, 0.068, 0.11]],
	['hair', [0, 1.7, -0.038], [0.092, 0.088, 0.085]],
	...[1, -1].flatMap((s) => [
		['eye', [s * 0.033, 1.7, 0.088], [0.017, 0.013, 0.012]],
		['pupil', [s * 0.033, 1.7, 0.099], [0.0075, 0.0075, 0.004]],
		['hair', [s * 0.034, 1.722, 0.097], [0.022, 0.0045, 0.006]],
		['skin', [s * 0.088, 1.688, -0.004], [0.012, 0.028, 0.02]],
	] as Array<readonly ['hair' | 'eye' | 'pupil' | 'skin', V3, V3]>),
	['skin', [0, 1.668, 0.104], [0.013, 0.024, 0.02]],
	['lips', [0, 1.628, 0.098], [0.024, 0.0055, 0.01]],
];

// ---------------------------------------------------------------- characters

export interface Human {
	readonly root: SceneNode;
	readonly joints: HumanJoints;
	readonly skin: SkeletonData;
	/** The shirt: the body's main mesh. */
	readonly body: SceneNode;
	readonly meshes: SceneNode[];
}

export interface HumanStage {
	material(label: string, data: MaterialData): ResourceHandle<MaterialData>;
	geometry(label: string, data: GeometryData): ResourceHandle<GeometryData>;
}

export interface HumanLook {
	readonly shirt: [number, number, number];
	readonly skin?: [number, number, number];
	readonly pants?: [number, number, number];
	readonly hair?: [number, number, number];
}

export const SKIN_TONES: Array<[number, number, number]> = [[0.93, 0.73, 0.6], [0.78, 0.55, 0.4], [0.55, 0.36, 0.24], [0.97, 0.8, 0.68], [0.68, 0.46, 0.32], [0.42, 0.27, 0.18], [0.88, 0.66, 0.5]];
export const HAIR_COLORS: Array<[number, number, number]> = [[0.1, 0.07, 0.05], [0.35, 0.2, 0.1], [0.05, 0.04, 0.04], [0.62, 0.45, 0.25], [0.2, 0.12, 0.07], [0.03, 0.03, 0.03], [0.5, 0.25, 0.12]];

const shared = new WeakMap<HumanStage, { body: Record<string, ResourceHandle<GeometryData>>; sphere: ResourceHandle<GeometryData>; fixed: Record<string, ResourceHandle<MaterialData>> }>();

/** A person standing at `x`, added under `parent`. */
export function makeHuman(stage: HumanStage, parent: SceneNode, look: HumanLook, x = 0): Human {
	let s = shared.get(stage);
	if (!s) {
		const g = humanBodyGeometry();
		s = {
			body: Object.fromEntries(Object.entries(g).map(([k, v]) => [k, stage.geometry(`Human ${k}`, v)])),
			sphere: stage.geometry('Human face part', createSphereGeometry(1, 16, 12)),
			fixed: {
				shoes: stage.material('Shoes', pbrMaterial({ baseColor: [0.07, 0.06, 0.055, 1], roughness: 0.45 })),
				eye: stage.material('Eye', pbrMaterial({ baseColor: [0.95, 0.95, 0.93, 1], roughness: 0.2 })),
				pupil: stage.material('Pupil', pbrMaterial({ baseColor: [0.05, 0.04, 0.035, 1], roughness: 0.15 })),
				lips: stage.material('Lips', pbrMaterial({ baseColor: [0.62, 0.3, 0.3, 1], roughness: 0.5 })),
			},
		};
		shared.set(stage, s);
	}
	const id = `${x.toFixed(2)}:${look.shirt.join(',')}`;
	const mats: Record<string, ResourceHandle<MaterialData>> = {
		...s.fixed,
		skin: stage.material(`Skin ${id}`, pbrMaterial({ baseColor: [...(look.skin ?? SKIN_TONES[0]!), 1], roughness: 0.6 })),
		shirt: stage.material(`Shirt ${id}`, pbrMaterial({ baseColor: [...look.shirt, 1], roughness: 0.85 })),
		pants: stage.material(`Pants ${id}`, pbrMaterial({ baseColor: [...(look.pants ?? [0.13, 0.15, 0.22]), 1], roughness: 0.8 })),
		hair: stage.material(`Hair ${id}`, pbrMaterial({ baseColor: [...(look.hair ?? HAIR_COLORS[0]!), 1], roughness: 0.7 })),
	};
	const { root, joints, list } = createHumanJoints();
	root.setPosition(x, 0, 0);
	const skin: SkeletonData = { joints: list, inverseBindMatrices: humanInverseBindMatrices() };
	const meshes: SceneNode[] = [];
	for (const part of ['shirt', 'skin', 'pants', 'shoes'] as const) {
		const n = new SceneNode({ name: `Body ${part}`, attachment: { kind: 'mesh', geometry: s.body[part]!, material: mats[part]!, castShadow: true, receiveShadow: true, skin } });
		root.add(n);
		meshes.push(n);
	}
	const head = REST.get('Head')!;
	for (const [mat, p, scale] of FACE) {
		const n = new SceneNode({ name: `Face ${mat}`, position: sub3(p, head), scale, attachment: { kind: 'mesh', geometry: s.sphere, material: mats[mat]!, castShadow: mat === 'hair', receiveShadow: true } });
		joints.Head!.add(n);
		meshes.push(n);
	}
	parent.add(root);
	return { root, joints, skin, body: meshes[0]!, meshes };
}

// ---------------------------------------------------------------- motion

export const quat = (axis: V3, angle: number): Quat4 => {
	const s = Math.sin(angle / 2), l = Math.hypot(...axis);
	return [(axis[0] / l) * s, (axis[1] / l) * s, (axis[2] / l) * s, Math.cos(angle / 2)];
};
const X: V3 = [1, 0, 0], Y: V3 = [0, 1, 0], Z: V3 = [0, 0, 1];

/** A rotation track: `angles` (radians) about `axis` at `times`. Joints rest unrotated, so this is the whole rotation. */
export function turn(target: SceneNode, axis: V3, times: number[], angles: number[]): KeyframeTrack {
	return { target, path: 'rotation', times: new Float32Array(times), values: new Float32Array(angles.flatMap((a) => quat(axis, a))), interpolation: 'LINEAR' };
}

/**
 * A rotation track from Euler angles per key (x, then y, then z, about the joint's own axes), for joints that
 * bend more than one way at once.
 */
function turnXYZ(target: SceneNode, times: number[], angles: V3[]): KeyframeTrack {
	const mul = (a: Quat4, b: Quat4): Quat4 => [
		a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
		a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
		a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
		a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
	];
	const values = angles.flatMap(([x, y, z]) => mul(mul(quat(X, x), quat(Y, y)), quat(Z, z)));
	return { target, path: 'rotation', times: new Float32Array(times), values: new Float32Array(values), interpolation: 'LINEAR' };
}

const hipsAt = (y: number): number[] => [0, y, 0];

/** Walking in place: a 1.2 s stride, legs, knees and feet in step, arms swinging against them, hips bobbing. */
export function walkClip(j: HumanJoints): AnimationClip {
	const t = [0, 0.3, 0.6, 0.9, 1.2];
	const shift = <T>(a: T[]): T[] => [a[2]!, a[3]!, a[0]!, a[1]!, a[2]!];
	const hip = [-0.42, 0, 0.42, 0, -0.42], knee = [0.08, 0.16, 0.4, 0.95, 0.08], foot = [0.12, -0.16, -0.34, -0.45, 0.12];
	const arm = [0.32, 0, -0.32, 0, 0.32], elbow = [-0.12, -0.2, -0.42, -0.2, -0.12];
	return {
		name: 'Walk',
		duration: 1.2,
		tracks: [
			{ target: j.Hips!, path: 'translation', times: new Float32Array(t), values: new Float32Array([0.965, 0.995, 0.965, 0.995, 0.965].flatMap(hipsAt)), interpolation: 'LINEAR' },
			turn(j.Hips!, Y, t, [0.09, 0, -0.09, 0, 0.09]),
			turn(j.Chest!, Y, t, [-0.14, 0, 0.14, 0, -0.14]),
			turn(j.Spine!, X, t, [0.05, 0.04, 0.05, 0.04, 0.05]),
			turn(j.Neck!, Y, t, [0.05, 0, -0.05, 0, 0.05]),
			turn(j.LeftUpLeg!, X, t, hip),
			turn(j.LeftLeg!, X, t, knee),
			turn(j.LeftFoot!, X, t, foot),
			turn(j.RightUpLeg!, X, t, shift(hip)),
			turn(j.RightLeg!, X, t, shift(knee)),
			turn(j.RightFoot!, X, t, shift(foot)),
			turnXYZ(j.LeftArm!, t, arm.map((a) => [a, 0, 0.06])),
			turnXYZ(j.RightArm!, t, shift(arm).map((a) => [a, 0, -0.06])),
			turn(j.LeftForeArm!, X, t, elbow),
			turn(j.RightForeArm!, X, t, shift(elbow)),
		],
	};
}

/** Standing and breathing, weight shifting from foot to foot, head and arms easing with it. */
export function idleClip(j: HumanJoints): AnimationClip {
	const t = [0, 0.75, 1.5, 2.25, 3];
	return {
		name: 'Idle',
		duration: 3,
		tracks: [
			{ target: j.Hips!, path: 'translation', times: new Float32Array(t), values: new Float32Array([[0, 0.975, 0], [0.025, 0.97, 0], [0, 0.975, 0], [-0.025, 0.97, 0], [0, 0.975, 0]].flat()), interpolation: 'LINEAR' },
			turn(j.Hips!, Z, t, [0, -0.04, 0, 0.04, 0]),
			turn(j.LeftUpLeg!, Z, t, [0, 0.04, 0, -0.04, 0]),
			turn(j.RightUpLeg!, Z, t, [0, 0.04, 0, -0.04, 0]),
			turn(j.LeftLeg!, X, t, [0.06, 0.02, 0.06, 0.12, 0.06]),
			turn(j.RightLeg!, X, t, [0.06, 0.12, 0.06, 0.02, 0.06]),
			turn(j.Spine!, Z, t, [0, 0.05, 0, -0.05, 0]),
			turnXYZ(j.Chest!, t, [[0, 0, 0], [-0.03, 0, 0.02], [0, 0, 0], [-0.03, 0, -0.02], [0, 0, 0]]),
			turnXYZ(j.Neck!, t, [[0, 0.1, 0], [0.04, 0.2, -0.03], [0, -0.1, 0], [0.04, -0.15, 0.03], [0, 0.1, 0]]),
			turnXYZ(j.LeftArm!, t, [[0, 0, 0.08], [0.05, 0, 0.1], [0, 0, 0.08], [-0.04, 0, 0.07], [0, 0, 0.08]]),
			turnXYZ(j.RightArm!, t, [[0, 0, -0.08], [-0.04, 0, -0.07], [0, 0, -0.08], [0.05, 0, -0.1], [0, 0, -0.08]]),
			turn(j.LeftForeArm!, X, t, [-0.15, -0.2, -0.15, -0.12, -0.15]),
			turn(j.RightForeArm!, X, t, [-0.15, -0.12, -0.15, -0.2, -0.15]),
		],
	};
}

/** Raising the right hand and waving, with the head turning toward it, then lowering it. */
export function waveClip(j: HumanJoints): AnimationClip {
	const t = [0, 0.5, 0.8, 1.1, 1.4, 1.7, 2.0, 2.4];
	return {
		name: 'Wave',
		duration: 2.4,
		tracks: [
			turnXYZ(j.RightArm!, t, [[0, 0, -0.08], [-0.2, 0, -2.45], [-0.2, 0, -2.5], [-0.2, 0, -2.45], [-0.2, 0, -2.5], [-0.2, 0, -2.45], [-0.2, 0, -2.45], [0, 0, -0.08]]),
			turn(j.RightForeArm!, Z, t, [0, -0.35, 0.35, -0.35, 0.35, -0.35, -0.2, 0]),
			turn(j.RightHand!, Z, t, [0, -0.15, 0.2, -0.15, 0.2, -0.15, 0, 0]),
			turnXYZ(j.Neck!, t, [[0, 0, 0], [0.05, -0.3, 0.08], [0.05, -0.3, 0.08], [0.05, -0.3, 0.08], [0.05, -0.3, 0.08], [0.05, -0.3, 0.08], [0.05, -0.25, 0.05], [0, 0, 0]]),
			turn(j.Chest!, Z, t, [0, 0.06, 0.07, 0.06, 0.07, 0.06, 0.05, 0]),
			turnXYZ(j.LeftArm!, t, [[0, 0, 0.08], [0.05, 0, 0.12], [0.05, 0, 0.12], [0.05, 0, 0.12], [0.05, 0, 0.12], [0.05, 0, 0.12], [0.05, 0, 0.1], [0, 0, 0.08]]),
			turn(j.LeftForeArm!, X, t, [-0.15, -0.25, -0.25, -0.25, -0.25, -0.25, -0.2, -0.15]),
		],
	};
}

/** A bow from the waist, hands sliding down the thighs. */
export function bowClip(j: HumanJoints): AnimationClip {
	const t = [0, 0.7, 1.1, 1.8];
	return {
		name: 'Bow',
		duration: 1.8,
		tracks: [
			turn(j.Spine!, X, t, [0, 0.45, 0.45, 0]),
			turn(j.Chest!, X, t, [0, 0.35, 0.35, 0]),
			turn(j.Neck!, X, t, [0, 0.25, 0.25, 0]),
			turn(j.Hips!, X, t, [0, 0.15, 0.15, 0]),
			turnXYZ(j.LeftArm!, t, [[0, 0, 0.06], [-0.55, 0, 0.04], [-0.55, 0, 0.04], [0, 0, 0.06]]),
			turnXYZ(j.RightArm!, t, [[0, 0, -0.06], [-0.55, 0, -0.04], [-0.55, 0, -0.04], [0, 0, -0.06]]),
		],
	};
}

/** Three seconds of exercise: a twist to the left, a side bend to the right, then both arms up in a stretch. */
export function routineClip(j: HumanJoints): AnimationClip {
	const t = [0, 0.75, 1.5, 2.25, 3];
	return {
		name: 'Routine',
		duration: 3,
		tracks: [
			turn(j.Hips!, Y, t, [0, 0.4, -0.25, 0, 0]),
			turnXYZ(j.Spine!, t, [[0, 0, 0], [0, 0.35, 0.1], [0, -0.1, -0.35], [-0.12, 0, 0], [0, 0, 0]]),
			turnXYZ(j.Chest!, t, [[0, 0, 0], [0, 0.3, 0], [0, 0, -0.3], [-0.1, 0, 0], [0, 0, 0]]),
			turn(j.Neck!, X, t, [0, 0.1, 0.1, -0.45, 0]),
			turnXYZ(j.LeftArm!, t, [[0, 0, 0.08], [-1.4, 0, 0.3], [0, 0, 2.6], [0, 0, 2.95], [0, 0, 0.08]]),
			turnXYZ(j.RightArm!, t, [[0, 0, -0.08], [-0.2, 0, -1.4], [0, 0, -0.5], [0, 0, -2.95], [0, 0, -0.08]]),
			turn(j.LeftForeArm!, X, t, [-0.1, -1.2, -0.2, 0, -0.1]),
			turn(j.RightForeArm!, Z, t, [0, -0.3, 0, 0, 0]),
			turn(j.LeftLeg!, X, t, [0.04, 0.25, 0.04, 0, 0.04]),
			turn(j.RightLeg!, X, t, [0.04, 0.25, 0.3, 0, 0.04]),
		],
	};
}
