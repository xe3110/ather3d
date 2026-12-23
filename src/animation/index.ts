import { createMat4, invertMat4, multiplyMat4, type Mat4 } from '../math/index.ts';
import type { GeometryData, SceneNode, SkeletonData } from '../core/index.ts';
import { registerMeshDeformer } from '../renderer/index.ts';

export type InterpolationMode = 'STEP' | 'LINEAR' | 'CUBICSPLINE';
export type TrackPath = 'translation' | 'rotation' | 'scale' | 'weights';
export type AnimationLoopMode = 'repeat' | 'once' | 'pingpong';

/** Single animated channel targeting a `SceneNode` transform or morph weights. */
export interface KeyframeTrack {
	readonly target: SceneNode;
	readonly path: TrackPath;
	/** Monotonically increasing keyframe timestamps in seconds. */
	readonly times: Float32Array;
	/** Packed keyframe values (`stride` floats per key, or `3 * stride` for `CUBICSPLINE`: `[inTangent, value, outTangent]`). */
	readonly values: Float32Array;
	readonly interpolation: InterpolationMode;
}

/** Named collection of `KeyframeTrack`s forming a playable animation clip. */
export interface AnimationClip {
	readonly name: string;
	readonly duration: number;
	readonly tracks: readonly KeyframeTrack[];
}

/** Computes the component stride per keyframe value for a track. */
export function trackStride(track: KeyframeTrack): number {
	if (track.path === 'translation' || track.path === 'scale') return 3;
	if (track.path === 'rotation') return 4;
	const n = track.times.length;
	if (n === 0) return 0;
	const factor = track.interpolation === 'CUBICSPLINE' ? 3 : 1;
	return Math.max(1, Math.floor(track.values.length / (n * factor)));
}

function normalizeQuat4(out: Float32Array): void {
	const x = out[0]!, y = out[1]!, z = out[2]!, w = out[3]!;
	const len = Math.hypot(x, y, z, w);
	if (len > 1e-8) {
		out[0] = x / len;
		out[1] = y / len;
		out[2] = z / len;
		out[3] = w / len;
	} else {
		out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1;
	}
}

/**
 * Evaluates a `KeyframeTrack` at `time` (seconds) into `out` (length ≥ `trackStride(track)`).
 * Supports glTF 2.0 `STEP`, `LINEAR` (shortest-arc quaternion slerp for `rotation`), and `CUBICSPLINE`.
 */
export function evaluateTrack(track: KeyframeTrack, time: number, out: Float32Array): void {
	const times = track.times;
	const values = track.values;
	const count = times.length;
	if (count === 0) return;

	const stride = trackStride(track);
	const isCubic = track.interpolation === 'CUBICSPLINE';
	const keyOffset = (k: number): number => (isCubic ? (k * 3 + 1) * stride : k * stride);

	if (count === 1 || time <= times[0]!) {
		const o = keyOffset(0);
		for (let c = 0; c < stride; c++) out[c] = values[o + c]!;
		if (track.path === 'rotation') normalizeQuat4(out);
		return;
	}
	if (time >= times[count - 1]!) {
		const o = keyOffset(count - 1);
		for (let c = 0; c < stride; c++) out[c] = values[o + c]!;
		if (track.path === 'rotation') normalizeQuat4(out);
		return;
	}

	// Binary search for interval [lo, lo + 1] containing `time`
	let lo = 0;
	let hi = count - 1;
	while (lo + 1 < hi) {
		const mid = (lo + hi) >>> 1;
		if (times[mid]! <= time) lo = mid;
		else hi = mid;
	}

	const t0 = times[lo]!;
	const t1 = times[lo + 1]!;
	const dt = t1 - t0;
	const s = dt > 1e-8 ? (time - t0) / dt : 0;

	if (track.interpolation === 'STEP') {
		const o = lo * stride;
		for (let c = 0; c < stride; c++) out[c] = values[o + c]!;
		if (track.path === 'rotation') normalizeQuat4(out);
		return;
	}

	if (isCubic) {
		const v0Off = (lo * 3 + 1) * stride;
		const b0Off = (lo * 3 + 2) * stride;
		const a1Off = ((lo + 1) * 3) * stride;
		const v1Off = ((lo + 1) * 3 + 1) * stride;
		const s2 = s * s;
		const s3 = s2 * s;
		const h00 = 2 * s3 - 3 * s2 + 1;
		const h10 = s3 - 2 * s2 + s;
		const h01 = -2 * s3 + 3 * s2;
		const h11 = s3 - s2;
		for (let c = 0; c < stride; c++) {
			out[c] =
				h00 * values[v0Off + c]! +
				h10 * dt * values[b0Off + c]! +
				h01 * values[v1Off + c]! +
				h11 * dt * values[a1Off + c]!;
		}
		if (track.path === 'rotation') normalizeQuat4(out);
		return;
	}

	// LINEAR
	const o0 = lo * stride;
	const o1 = (lo + 1) * stride;
	if (track.path === 'rotation') {
		let ax = values[o0]!, ay = values[o0 + 1]!, az = values[o0 + 2]!, aw = values[o0 + 3]!;
		let bx = values[o1]!, by = values[o1 + 1]!, bz = values[o1 + 2]!, bw = values[o1 + 3]!;
		let dot = ax * bx + ay * by + az * bz + aw * bw;
		if (dot < 0) {
			dot = -dot;
			bx = -bx; by = -by; bz = -bz; bw = -bw;
		}
		if (dot > 0.9995) {
			out[0] = ax + (bx - ax) * s;
			out[1] = ay + (by - ay) * s;
			out[2] = az + (bz - az) * s;
			out[3] = aw + (bw - aw) * s;
			normalizeQuat4(out);
			return;
		}
		const theta = Math.acos(Math.min(1, dot));
		const sinT = Math.sin(theta);
		const w0 = Math.sin((1 - s) * theta) / sinT;
		const w1 = Math.sin(s * theta) / sinT;
		out[0] = ax * w0 + bx * w1;
		out[1] = ay * w0 + by * w1;
		out[2] = az * w0 + bz * w1;
		out[3] = aw * w0 + bw * w1;
		normalizeQuat4(out);
		return;
	}

	for (let c = 0; c < stride; c++) {
		const v0 = values[o0 + c]!;
		out[c] = v0 + (values[o1 + c]! - v0) * s;
	}
}

/** Playback handle for a single `AnimationClip` managed by an `AnimationMixer`. */
export class AnimationAction {
	readonly clip: AnimationClip;
	time = 0;
	weight = 1;
	timeScale = 1;
	loop: AnimationLoopMode = 'repeat';
	paused = false;
	enabled = false;
	private _pingPongDir = 1;

	constructor(clip: AnimationClip) {
		this.clip = clip;
	}

	play(): this {
		this.enabled = true;
		this.paused = false;
		return this;
	}

	pause(): this {
		this.paused = true;
		return this;
	}

	stop(): this {
		this.enabled = false;
		this.paused = false;
		this.time = 0;
		this._pingPongDir = 1;
		return this;
	}

	reset(): this {
		this.time = 0;
		this._pingPongDir = 1;
		return this;
	}

	/** Advances internal clock by `deltaSeconds` according to `loop` and `timeScale`. */
	advance(deltaSeconds: number): void {
		if (!this.enabled || this.paused) return;
		const dur = this.clip.duration;
		if (dur <= 0) {
			this.time = 0;
			return;
		}
		const step = deltaSeconds * this.timeScale * (this.loop === 'pingpong' ? this._pingPongDir : 1);
		let next = this.time + step;
		if (this.loop === 'once') {
			if (next >= dur) {
				next = dur;
				this.paused = true;
			} else if (next <= 0) {
				next = 0;
				this.paused = true;
			}
		} else if (this.loop === 'repeat') {
			next = ((next % dur) + dur) % dur;
		} else {
			// pingpong
			while (next > dur || next < 0) {
				if (next > dur) {
					next = 2 * dur - next;
					this._pingPongDir = -1;
				} else if (next < 0) {
					next = -next;
					this._pingPongDir = 1;
				}
			}
		}
		this.time = next;
	}
}

/** Blend state for one animated property (a node's translation, rotation, scale or morph weights). */
interface Binding {
	readonly target: SceneNode;
	readonly path: TrackPath;
	/** The property's value before the mixer first touched it; blended in when total weight is below 1. */
	readonly rest: Float32Array;
	readonly values: Float32Array;
	weight: number;
	applied: boolean;
}

function morphWeightsOf(node: SceneNode): Float32Array | undefined {
	if (node.attachment?.kind === 'mesh' && node.attachment.morphWeights) return node.attachment.morphWeights;
	// Multi-primitive glTF nodes attach primitives on direct child nodes (`name:primN`).
	for (let c = 0; c < node.children.length; c++) {
		const ch = node.children[c]!;
		if (ch.attachment?.kind === 'mesh' && ch.attachment.morphWeights) return ch.attachment.morphWeights;
	}
	return undefined;
}

function applyMorphWeights(node: SceneNode, weights: Float32Array): void {
	const write = (dst: Float32Array): void => {
		const n = Math.min(dst.length, weights.length);
		for (let i = 0; i < n; i++) dst[i] = weights[i]!;
	};
	if (node.attachment?.kind === 'mesh' && node.attachment.morphWeights) {
		write(node.attachment.morphWeights);
		return;
	}
	for (let c = 0; c < node.children.length; c++) {
		const ch = node.children[c]!;
		if (ch.attachment?.kind === 'mesh' && ch.attachment.morphWeights) write(ch.attachment.morphWeights);
	}
}

/** Moves `a` toward `b` by `t` in place. Rotations take the shorter way and stay unit length. */
function blendInto(a: Float32Array, b: Float32Array, t: number, rotation: boolean): void {
	let sign = 1;
	if (rotation) {
		const dot = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!;
		if (dot < 0) sign = -1;
	}
	for (let c = 0; c < a.length; c++) a[c] = a[c]! + (b[c]! * sign - a[c]!) * t;
	if (rotation) normalizeQuat4(a);
}

/**
 * Evaluates and blends `AnimationAction`s onto `SceneNode` transforms and morph weights, the way
 * Three.js does: actions on the same property are averaged by weight, a total weight below 1
 * blends toward the property's rest value, and a property no action drives returns to rest.
 */
export class AnimationMixer {
	private readonly _actions = new Map<AnimationClip, AnimationAction>();
	private readonly _bindings = new Map<SceneNode, Map<TrackPath, Binding>>();
	private readonly _bindingList: Binding[] = [];
	private _scratch = new Float32Array(16);

	constructor() {
		useMeshDeformation();
	}

	clipAction(clip: AnimationClip): AnimationAction {
		let action = this._actions.get(clip);
		if (!action) {
			action = new AnimationAction(clip);
			this._actions.set(clip, action);
		}
		return action;
	}

	stopAll(): void {
		for (const a of this._actions.values()) a.stop();
	}

	private _binding(track: KeyframeTrack, stride: number): Binding {
		let byPath = this._bindings.get(track.target);
		if (!byPath) {
			byPath = new Map();
			this._bindings.set(track.target, byPath);
		}
		let b = byPath.get(track.path);
		if (!b) {
			const rest = new Float32Array(stride);
			const t = track.target;
			const src: ArrayLike<number> | undefined =
				track.path === 'translation' ? t.position : track.path === 'rotation' ? t.quaternion : track.path === 'scale' ? t.scale : morphWeightsOf(t);
			if (src) for (let c = 0; c < Math.min(stride, src.length); c++) rest[c] = src[c]!;
			b = { target: t, path: track.path, rest, values: new Float32Array(stride), weight: 0, applied: false };
			byPath.set(track.path, b);
			this._bindingList.push(b);
		}
		return b;
	}

	update(deltaSeconds: number): void {
		const bindings = this._bindingList;
		for (let i = 0; i < bindings.length; i++) bindings[i]!.weight = 0;

		for (const action of this._actions.values()) {
			if (!action.enabled) continue;
			action.advance(deltaSeconds);
			const w = action.weight;
			if (w <= 0) continue;
			for (let i = 0; i < action.clip.tracks.length; i++) {
				const track = action.clip.tracks[i]!;
				const stride = trackStride(track);
				if (stride === 0) continue;
				if (this._scratch.length < stride) this._scratch = new Float32Array(stride);
				const sample = this._scratch.subarray(0, stride);
				evaluateTrack(track, action.time, sample);
				const b = this._binding(track, stride);
				if (b.weight === 0) b.values.set(sample.subarray(0, b.values.length));
				else blendInto(b.values, sample, w / (b.weight + w), track.path === 'rotation');
				b.weight += w;
			}
		}

		for (let i = 0; i < bindings.length; i++) {
			const b = bindings[i]!;
			let v: Float32Array;
			if (b.weight > 0) {
				// Below full weight, the rest value fills the remainder (as in Three.js).
				if (b.weight < 1) blendInto(b.values, b.rest, 1 - b.weight, b.path === 'rotation');
				v = b.values;
				b.applied = true;
			} else if (b.applied) {
				v = b.rest;
				b.applied = false;
			} else {
				continue;
			}
			if (b.path === 'translation') b.target.setPosition(v[0]!, v[1]!, v[2]!);
			else if (b.path === 'scale') b.target.setScale(v[0]!, v[1]!, v[2]!);
			else if (b.path === 'rotation') b.target.setQuaternion(v[0]!, v[1]!, v[2]!, v[3]!);
			else applyMorphWeights(b.target, v);
		}
	}
}

// ---- Linear Blend Skinning & Morph Target Deformation ----

const _invMeshWorld = createMat4();
const _tmpMat = createMat4();
const _ibmView = createMat4();

/**
 * Computes packed joint skinning matrices `inv(meshWorldMatrix) * joint[j].worldMatrix * inverseBindMatrix[j]`
 * per glTF 2.0 §3.7.3.2 into `out` (length ≥ `skin.joints.length * 16`).
 */
export function computeSkinMatrices(skin: SkeletonData, meshWorldMatrix: Mat4, out: Float32Array): Float32Array {
	const ok = invertMat4(_invMeshWorld, meshWorldMatrix);
	const joints = skin.joints;
	const ibms = skin.inverseBindMatrices;
	for (let j = 0; j < joints.length; j++) {
		const jointWorld = joints[j]!.worldMatrix;
		if (ibms && j * 16 + 16 <= ibms.length) {
			_ibmView.set(ibms.subarray(j * 16, j * 16 + 16));
			multiplyMat4(_tmpMat, jointWorld, _ibmView);
		} else {
			_tmpMat.set(jointWorld);
		}
		if (ok) {
			multiplyMat4(_ibmView, _invMeshWorld, _tmpMat);
			out.set(_ibmView, j * 16);
		} else {
			out.set(_tmpMat, j * 16);
		}
	}
	return out;
}

/**
 * Applies morph target deltas (blend shapes) followed by 4-bone Linear Blend Skinning to `geometry`,
 * writing deformed local-space positions and unit normals into `outPositions` and `outNormals`.
 */
export function deformGeometry(
	geometry: GeometryData,
	morphWeights: Float32Array | undefined,
	skin: SkeletonData | undefined,
	meshWorldMatrix: Mat4,
	outPositions: Float32Array,
	outNormals: Float32Array,
	jointMatricesScratch?: Float32Array,
): void {
	const basePos = geometry.positions;
	const baseNrm = geometry.normals;
	outPositions.set(basePos);
	outNormals.set(baseNrm);

	const vertCount = Math.floor(basePos.length / 3);
	let normalsChanged = false;

	// 1. Morph targets (unlimited blend shapes)
	const targets = geometry.morphTargets;
	if (targets && targets.length > 0 && morphWeights && morphWeights.length > 0) {
		const tCount = Math.min(targets.length, morphWeights.length);
		for (let t = 0; t < tCount; t++) {
			const w = morphWeights[t]!;
			if (Math.abs(w) < 1e-6) continue;
			const target = targets[t]!;
			const dp = target.positions;
			if (dp) {
				const n = Math.min(outPositions.length, dp.length);
				for (let i = 0; i < n; i++) outPositions[i] = outPositions[i]! + dp[i]! * w;
			}
			const dn = target.normals;
			if (dn) {
				const n = Math.min(outNormals.length, dn.length);
				for (let i = 0; i < n; i++) outNormals[i] = outNormals[i]! + dn[i]! * w;
				normalsChanged = true;
			}
		}
	}

	// 2. Linear Blend Skinning (4 joints per vertex)
	if (skin && skin.joints.length > 0 && geometry.joints && geometry.weights) {
		const jmLen = skin.joints.length * 16;
		const jm = jointMatricesScratch && jointMatricesScratch.length >= jmLen ? jointMatricesScratch : new Float32Array(jmLen);
		computeSkinMatrices(skin, meshWorldMatrix, jm);

		const joints = geometry.joints;
		const weights = geometry.weights;
		const maxJoint = skin.joints.length - 1;

		for (let v = 0; v < vertCount; v++) {
			const p3 = v * 3;
			const j4 = v * 4;
			const px = outPositions[p3]!, py = outPositions[p3 + 1]!, pz = outPositions[p3 + 2]!;
			const nx = outNormals[p3]!, ny = outNormals[p3 + 1]!, nz = outNormals[p3 + 2]!;

			const w0 = weights[j4]!, w1 = weights[j4 + 1]!, w2 = weights[j4 + 2]!, w3 = weights[j4 + 3]!;
			const wSum = w0 + w1 + w2 + w3;
			if (wSum < 1e-6) continue;
			const invSum = 1 / wSum;

			let rx = 0, ry = 0, rz = 0;
			let rnx = 0, rny = 0, rnz = 0;

			for (let k = 0; k < 4; k++) {
				const wk = weights[j4 + k]! * invSum;
				if (wk === 0) continue;
				const ji = Math.min(joints[j4 + k]!, maxJoint) * 16;
				rx += (jm[ji]! * px + jm[ji + 4]! * py + jm[ji + 8]! * pz + jm[ji + 12]!) * wk;
				ry += (jm[ji + 1]! * px + jm[ji + 5]! * py + jm[ji + 9]! * pz + jm[ji + 13]!) * wk;
				rz += (jm[ji + 2]! * px + jm[ji + 6]! * py + jm[ji + 10]! * pz + jm[ji + 14]!) * wk;
				rnx += (jm[ji]! * nx + jm[ji + 4]! * ny + jm[ji + 8]! * nz) * wk;
				rny += (jm[ji + 1]! * nx + jm[ji + 5]! * ny + jm[ji + 9]! * nz) * wk;
				rnz += (jm[ji + 2]! * nx + jm[ji + 6]! * ny + jm[ji + 10]! * nz) * wk;
			}
			outPositions[p3] = rx;
			outPositions[p3 + 1] = ry;
			outPositions[p3 + 2] = rz;
			outNormals[p3] = rnx;
			outNormals[p3 + 1] = rny;
			outNormals[p3 + 2] = rnz;
		}
		normalsChanged = true;
	}

	if (normalsChanged) {
		for (let i = 0; i < outNormals.length; i += 3) {
			const nx = outNormals[i]!, ny = outNormals[i + 1]!, nz = outNormals[i + 2]!;
			const len = Math.hypot(nx, ny, nz);
			if (len > 1e-6) {
				outNormals[i] = nx / len;
				outNormals[i + 1] = ny / len;
				outNormals[i + 2] = nz / len;
			}
		}
	}
}

/**
 * Lets the renderer deform skinned and morphed meshes (on the CPU, once per frame). `AnimationMixer`
 * and the glTF loader call this for you; call it yourself only when you set `skin` or `morphWeights`
 * on meshes by hand without either. Apps that never call it don't bundle the deformation code.
 */
export function useMeshDeformation(): void {
	registerMeshDeformer(deformGeometry);
}
