import { createMat4, invertMat4, multiplyMat4, type Mat4 } from '../math/index.ts';
import type { GeometryData, SceneNode, SkeletonData } from '../core/index.ts';
import { registerMeshDeformer, type ColorMorpher } from '../renderer/index.ts';
import { createGpuMeshDeformer, jointInfluences } from './gpu-deform.ts';

export { posedCopy, type PosedCopy } from './posed.ts';
export { jointInfluences } from './gpu-deform.ts';
export { bezierInterpolant } from './bezier.ts';
export { booleanProperty, textProperty, textTrack, type BooleanKeys, type StringKeys, type TextBindingTarget } from './discrete.ts';
export {
	createMorphSequenceClip,
	createMorphSequenceClips,
	findClip,
	groupClip,
	optimizeClip,
	resetDuration,
	retargetClip,
	scaleClip,
	scaleTrack,
	shiftClip,
	shiftTrack,
	smoothTrack,
	subclip,
	trimClip,
	validateClip,
	type SmoothEnding,
} from './clip-tools.ts';
export { clipFromJSON, clipJSONFromLegacy, clipToJSON, type AnimationClipJSON, type LegacyAnimationJSON, type LegacyAnimationKey, type AnimationTrackJSON, type ClipToJSONOptions, type SkippedJSONTrack } from './clip-json.ts';
export { embody, type BodyTraits, type Embodiment, type EmbodyOptions } from './embody.ts';
export { createSkeletonHelper, type SkeletonHelper, type SkeletonHelperOptions } from './skeleton-helper.ts';

/**
 * Your own interpolation, for a track whose curve none of the built-in modes draws (Three.js's `Interpolant`
 * subclasses). Set it as a track's `interpolation`; the mixer and `evaluateTrack()` call it for every sample.
 */
export interface Interpolant {
	/** A name for tools and messages (`'bounce'`, …). */
	readonly name?: string;
	/** Values per key, as a multiple of the track's stride (default 1; 3 holds an in-tangent, value and out-tangent, as glTF cubic splines do). */
	readonly valuesPerKey?: number;
	/** Which of a key's `valuesPerKey` blocks is the key's value (default 0; 1 for glTF-style tangents around it). `makeClipAdditive()` changes this block. */
	readonly valueBlock?: number;
	/**
	 * Writes the track's value at `time` into `out` (`trackStride(track)` floats). `time` is within the keys' range
	 * (the mixer clamps it there) and `i` is the key at or before it, so the curve runs from key `i` to key `i + 1`;
	 * at the last key, or on a track of one key, `i` is the last key. Rotations are normalized afterwards.
	 *
	 * Read the keys from `track` itself, not from copies you keep: tools that change keys (`subclip()` moves
	 * their times, `makeClipAdditive()` their values) hand you the changed track.
	 */
	interpolate(track: KeyframeTrack, i: number, time: number, out: Float32Array): void;
}

export type InterpolationMode = 'STEP' | 'LINEAR' | 'CUBICSPLINE' | Interpolant;

/** The values a track stores per key, as a multiple of its stride: 3 for cubic splines, `valuesPerKey` for an `Interpolant`, else 1. */
export function valuesPerKey(track: { readonly interpolation: InterpolationMode }): number {
	const m = track.interpolation;
	return m === 'CUBICSPLINE' ? 3 : typeof m === 'object' ? (m.valuesPerKey ?? 1) : 1;
}
export type NodeTrackPath = 'translation' | 'rotation' | 'scale' | 'weights';
export type TrackPath = NodeTrackPath | 'property';
export type AnimationLoopMode = 'repeat' | 'once' | 'pingpong';
export type AnimationBlendMode = 'normal' | 'additive';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface AnimationLoopEvent {
	readonly type: 'loop';
	readonly action: AnimationAction;
	/** Signed number of loop boundaries crossed this step (`+1` forward, `-1` backward). */
	readonly loopDelta: number;
}

export interface AnimationFinishedEvent {
	readonly type: 'finished';
	readonly action: AnimationAction;
	/** Playback direction when the `'once'` clip reached its end (`1` forward, `-1` reverse). */
	readonly direction: 1 | -1;
}

export type AnimationEvent = AnimationLoopEvent | AnimationFinishedEvent;
export type AnimationEventType = AnimationEvent['type'];
export type AnimationEventListener<T extends AnimationEventType = AnimationEventType> = (
	event: Extract<AnimationEvent, { readonly type: T }>,
) => void;

/** Typed read/write adapter for animating any scalar or vector property (material color, light intensity, camera FOV, etc.). */
export interface PropertyBindingTarget {
	/** Stable identity object for blending multiple actions on the same property (e.g. a material, light, camera, or node). */
	readonly owner: object;
	/** Property identifier unique on `owner` (e.g. `'baseColor'`, `'intensity'`, `'fovRad'`). */
	readonly property: string;
	/** Number of float components (`1` for scalar, `3` for RGB, `4` for RGBA). */
	readonly stride: number;
	/**
	 * `true` for a value that can't be in between (true/false, text, a choice): actions don't average it, the one
	 * with the most weight sets it, and below a total weight of ½ it returns to rest, as Three.js blends its bool and
	 * string tracks. Additive actions set it as normal ones do.
	 */
	readonly discrete?: boolean;
	read(out: Float32Array): void;
	write(value: Float32Array): void;
}

/** Keys of `T` whose value is a number (optional ones included). */
export type NumberKeys<T> = { [K in keyof T]-?: NonNullable<T[K]> extends number ? K : never }[keyof T] & string;
/** Keys of `T` whose value is an array, tuple or typed array of numbers (optional ones included). */
export type NumberArrayKeys<T> = { [K in keyof T]-?: NonNullable<T[K]> extends ArrayLike<number> ? K : never }[keyof T] & string;

/** Creates a typed `PropertyBindingTarget` for any mutable numeric property `owner[key]` (e.g. light intensity, camera FOV, roughness). */
export function scalarProperty<T extends object, K extends NumberKeys<T>>(
	owner: T,
	property: K,
): PropertyBindingTarget {
	const rec = owner as Record<string, number>;
	return {
		owner,
		property,
		stride: 1,
		read(out: Float32Array): void {
			out[0] = rec[property] ?? 0;
		},
		write(value: Float32Array): void {
			rec[property] = value[0]!;
		},
	};
}

/** Creates a typed `PropertyBindingTarget` for any mutable numeric array/tuple/TypedArray property `owner[key]` (e.g. `baseColor`, `emissiveFactor`, `color`, `customParams`). */
export function vectorProperty<T extends object, K extends NumberArrayKeys<T>>(
	owner: T,
	property: K,
	stride: number,
): PropertyBindingTarget {
	const rec = owner as Record<string, { [index: number]: number; length: number } | undefined>;
	return {
		owner,
		property,
		stride,
		read(out: Float32Array): void {
			const arr = rec[property];
			if (!arr) return;
			const n = Math.min(stride, arr.length);
			for (let i = 0; i < n; i++) out[i] = arr[i]!;
		},
		write(value: Float32Array): void {
			const arr = rec[property];
			if (!arr) return;
			const n = Math.min(stride, arr.length);
			for (let i = 0; i < n; i++) arr[i] = value[i]!;
		},
	};
}

/** Single animated channel targeting a `SceneNode` transform or morph weights. */
export interface NodeKeyframeTrack {
	readonly target: SceneNode;
	readonly path: NodeTrackPath;
	/** Monotonically increasing keyframe timestamps in seconds. */
	readonly times: Float32Array;
	/** Packed keyframe values (`stride` floats per key, or `3 * stride` for `CUBICSPLINE`: `[inTangent, value, outTangent]`). */
	readonly values: Float32Array;
	readonly interpolation: InterpolationMode;
}

/** Single animated channel targeting an arbitrary scalar or vector property via `PropertyBindingTarget`. */
export interface PropertyKeyframeTrack {
	readonly target: PropertyBindingTarget;
	readonly path: 'property';
	readonly times: Float32Array;
	readonly values: Float32Array;
	readonly interpolation: InterpolationMode;
}

export type KeyframeTrack = NodeKeyframeTrack | PropertyKeyframeTrack;

/** Named collection of `KeyframeTrack`s forming a playable animation clip. */
export interface AnimationClip {
	readonly name: string;
	readonly duration: number;
	readonly tracks: readonly KeyframeTrack[];
	/** How actions made from this clip blend by default (`makeClipAdditive` sets `'additive'`; default `'normal'`). */
	readonly blendMode?: AnimationBlendMode;
}

/** Computes the component stride per keyframe value for a track. */
export function trackStride(track: KeyframeTrack): number {
	if (track.path === 'property') return track.target.stride;
	if (track.path === 'translation' || track.path === 'scale') return 3;
	if (track.path === 'rotation') return 4;
	const n = track.times.length;
	if (n === 0) return 0;
	return Math.max(1, Math.floor(track.values.length / (n * valuesPerKey(track))));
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
	const mode = track.interpolation;
	if (typeof mode === 'object') {
		// Your own curve: clamp to the keys, find the key at or before, and let it draw.
		const t = Math.min(Math.max(time, times[0]!), times[count - 1]!);
		let lo = 0, hi = count - 1;
		if (t >= times[hi]!) lo = hi;
		else
			while (lo + 1 < hi) {
				const mid = (lo + hi) >>> 1;
				if (times[mid]! <= t) lo = mid;
				else hi = mid;
			}
		mode.interpolate(track, lo, t, out);
		if (track.path === 'rotation') normalizeQuat4(out);
		return;
	}
	const isCubic = mode === 'CUBICSPLINE';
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

function multiplyQuat4(out: Float32Array, a: Float32Array, b: Float32Array): void {
	const ax = a[0]!, ay = a[1]!, az = a[2]!, aw = a[3]!;
	const bx = b[0]!, by = b[1]!, bz = b[2]!, bw = b[3]!;
	out[0] = aw * bx + ax * bw + ay * bz - az * by;
	out[1] = aw * by - ax * bz + ay * bw + az * bx;
	out[2] = aw * bz + ax * by - ay * bx + az * bw;
	out[3] = aw * bw - ax * bx - ay * by - az * bz;
}

interface AdvanceResult {
	loopDelta: number;
	finished: boolean;
	direction: 1 | -1;
}

/** Playback handle for a single `AnimationClip` managed by an `AnimationMixer`. */
export class AnimationAction {
	readonly clip: AnimationClip;
	time = 0;
	weight = 1;
	timeScale = 1;
	loop: AnimationLoopMode = 'repeat';
	/** Total number of full play cycles for `'repeat'` or `'pingpong'` (`Infinity` loops forever). */
	repetitions = Infinity;
	blendMode: AnimationBlendMode = 'normal';
	/** When `true` (default), a finished clip stays paused at its final frame; when `false`, it disables on completion and restores rest pose. */
	clampWhenFinished = true;
	paused = false;
	enabled = false;
	private _pingPongDir: 1 | -1 = 1;
	private _loopCount = 0;
	private _finished = false;
	private _fadeActive = false;
	private _fadeElapsed = 0;
	private _fadeDuration = 0;
	private _fadeFrom = 1;
	private _fadeTo = 1;
	private _stopOnFadeEnd = false;
	private _warpActive = false;
	private _warpElapsed = 0;
	private _warpDuration = 0;
	private _warpFrom = 1;
	private _warpTo = 1;
	private _startAtTime: number | null = null;

	constructor(clip: AnimationClip) {
		this.clip = clip;
		this.blendMode = clip.blendMode ?? 'normal';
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
		this._loopCount = 0;
		this._finished = false;
		this._fadeActive = false;
		this._stopOnFadeEnd = false;
		this._warpActive = false;
		this._startAtTime = null;
		return this;
	}

	reset(): this {
		this.time = 0;
		this._pingPongDir = 1;
		this._loopCount = 0;
		this._finished = false;
		this.paused = false;
		this._startAtTime = null;
		return this;
	}

	/** Sets the loop mode and total number of repetitions (`Infinity` for endless looping). */
	setLoop(mode: AnimationLoopMode, repetitions = Infinity): this {
		this.loop = mode;
		this.repetitions = mode === 'once' ? 1 : repetitions;
		return this;
	}

	/** Matches this action's playback `time` and `timeScale` to `other` (does not alter `weight` or `enabled`). */
	syncWith(other: AnimationAction): this {
		this.time = other.time;
		this.timeScale = other.timeScale;
		return this;
	}

	/** Ramps `timeScale` from its current value down to `0` over `durationSeconds`, then pauses. Set `timeScale` and call `play()` to resume. */
	halt(durationSeconds: number): this {
		return this.warp(this.timeScale, 0, durationSeconds);
	}

	/** @internal Resets playback position for `mixer.setTime()` without changing `enabled` or `weight`. */
	_resetClock(): void {
		this.time = 0;
		this._pingPongDir = 1;
		this._loopCount = 0;
		if (this._finished) {
			this.paused = false;
			this._finished = false;
		}
	}

	/** Schedules playback to begin once `mixer.time >= mixerTimeSeconds`. */
	startAt(mixerTimeSeconds: number): this {
		this._startAtTime = mixerTimeSeconds;
		return this;
	}

	/** Cancels any active weight fade, keeping the current `weight`. */
	stopFading(): this {
		this._fadeActive = false;
		this._stopOnFadeEnd = false;
		return this;
	}

	/**
	 * Starts playing and ramps `weight` to `1` over `durationSeconds`. A stopped action starts from `0`;
	 * one that is still playing (say, halfway through fading out) ramps up from its current weight.
	 */
	fadeIn(durationSeconds: number): this {
		const from = this.enabled ? this.weight : 0;
		this.play();
		if (durationSeconds <= 0) {
			this.weight = 1;
			this._fadeActive = false;
			this._stopOnFadeEnd = false;
			return this;
		}
		this.weight = from;
		this._fadeActive = true;
		this._fadeElapsed = 0;
		this._fadeDuration = durationSeconds;
		this._fadeFrom = from;
		this._fadeTo = 1;
		this._stopOnFadeEnd = false;
		return this;
	}

	/** Ramps `weight` from its current value to `0` over `durationSeconds`, then stops the action. */
	fadeOut(durationSeconds: number): this {
		if (durationSeconds <= 0) {
			this.weight = 0;
			this.stop();
			return this;
		}
		this._fadeActive = true;
		this._fadeElapsed = 0;
		this._fadeDuration = durationSeconds;
		this._fadeFrom = this.weight;
		this._fadeTo = 0;
		this._stopOnFadeEnd = true;
		return this;
	}

	/** Smoothly ramps `timeScale` from `startTimeScale` to `endTimeScale` over `durationSeconds`. */
	warp(startTimeScale: number, endTimeScale: number, durationSeconds: number): this {
		if (durationSeconds <= 0) {
			this.timeScale = endTimeScale;
			this._warpActive = false;
			return this;
		}
		this.timeScale = startTimeScale;
		this._warpActive = true;
		this._warpElapsed = 0;
		this._warpDuration = durationSeconds;
		this._warpFrom = startTimeScale;
		this._warpTo = endTimeScale;
		return this;
	}

	/**
	 * Fades this action out while fading `target` in over `durationSeconds`. A stopped `target` starts
	 * from its beginning; one still playing (a crossfade reversed midway) continues where it is.
	 * Set `warp = true` to phase-sync clip durations.
	 */
	crossFadeTo(target: AnimationAction, durationSeconds: number, warp = false): this {
		this.fadeOut(durationSeconds);
		if (!target.enabled) target.reset();
		target.fadeIn(durationSeconds);
		if (warp && this.clip.duration > 0 && target.clip.duration > 0) {
			const ratio = this.clip.duration / target.clip.duration;
			const startScale = this.timeScale;
			const targetScale = target.timeScale;
			this.warp(startScale, startScale * ratio, durationSeconds);
			target.warp(targetScale / ratio, targetScale, durationSeconds);
		}
		return this;
	}

	/** Fades `source` out while fading this action in over `durationSeconds`. */
	crossFadeFrom(source: AnimationAction, durationSeconds: number, warp = false): this {
		source.crossFadeTo(this, durationSeconds, warp);
		return this;
	}

	/** The clip this action plays (Three.js `getClip()`). */
	getClip(): AnimationClip {
		return this.clip;
	}

	/**
	 * Whether the action is moving its clip now: playing, not paused, not finished, not waiting for `startAt()`, and
	 * with a `timeScale` other than 0 (Three.js `isRunning()`).
	 */
	isRunning(): boolean {
		return this.enabled && !this.paused && !this._finished && this.timeScale !== 0 && this._startAtTime === null;
	}

	/** Whether the action is playing, whatever its state: since `play()`, until `stop()` (Three.js `isScheduled()`). */
	isScheduled(): boolean {
		return this.enabled;
	}

	/** Sets `weight` and cancels any fade (Three.js `setEffectiveWeight()`). */
	setEffectiveWeight(weight: number): this {
		this.stopFading();
		this.weight = weight;
		return this;
	}

	/** The weight the action blends with now, fades included: `weight`, or 0 when it isn't playing (Three.js `getEffectiveWeight()`). */
	getEffectiveWeight(): number {
		return this.enabled ? this.weight : 0;
	}

	/** Sets `timeScale` and cancels any warp (Three.js `setEffectiveTimeScale()`). */
	setEffectiveTimeScale(timeScale: number): this {
		this.stopWarping();
		this.timeScale = timeScale;
		return this;
	}

	/** The speed the action plays at now, warps included: `timeScale`, or 0 while paused (Three.js `getEffectiveTimeScale()`). */
	getEffectiveTimeScale(): number {
		return this.paused ? 0 : this.timeScale;
	}

	/** Sets `timeScale` so that one pass through the clip takes `durationSeconds`, and cancels any warp (Three.js `setDuration()`). */
	setDuration(durationSeconds: number): this {
		return this.setEffectiveTimeScale(durationSeconds > 0 ? this.clip.duration / durationSeconds : 0);
	}

	/** Cancels any `warp()` or `halt()`, keeping the current `timeScale` (Three.js `stopWarping()`). */
	stopWarping(): this {
		this._warpActive = false;
		return this;
	}

	/** Whether this action is waiting on a scheduled `startAt()` timestamp. */
	isWaiting(mixerTime: number): boolean {
		return this._startAtTime !== null && mixerTime < this._startAtTime;
	}

	/** Advances fade, time-scale warp, and playback clock by `deltaSeconds`, writing loop/finish flags into `out`. */
	advance(deltaSeconds: number, mixerTime = Infinity, out?: AdvanceResult): void {
		if (out) {
			out.loopDelta = 0;
			out.finished = false;
			out.direction = 1;
		}
		if (!this.enabled) return;

		// Scheduled delayed start
		if (this._startAtTime !== null) {
			if (mixerTime < this._startAtTime) return;
			// Advance only by the part of this frame after the scheduled start.
			deltaSeconds = Math.min(deltaSeconds, mixerTime - this._startAtTime);
			this._startAtTime = null;
		}

		// Advance weight fade envelope
		if (this._fadeActive) {
			this._fadeElapsed += deltaSeconds;
			const t = this._fadeDuration > 0 ? Math.min(Math.max(this._fadeElapsed / this._fadeDuration, 0), 1) : 1;
			this.weight = this._fadeFrom + (this._fadeTo - this._fadeFrom) * t;
			if (t >= 1) {
				this._fadeActive = false;
				if (this._stopOnFadeEnd) {
					this._stopOnFadeEnd = false;
					this.stop();
					return;
				}
			}
		}

		// Advance timeScale warp envelope
		if (this._warpActive) {
			this._warpElapsed += deltaSeconds;
			const t = this._warpDuration > 0 ? Math.min(Math.max(this._warpElapsed / this._warpDuration, 0), 1) : 1;
			this.timeScale = this._warpFrom + (this._warpTo - this._warpFrom) * t;
			if (t >= 1) {
				this._warpActive = false;
				// As in Three.js, a warp that ends at speed 0 (`halt()`) pauses the action.
				if (this.timeScale === 0) this.paused = true;
			}
		}

		if (this.paused) return;
		const dur = this.clip.duration;
		if (dur <= 0) {
			this.time = 0;
			return;
		}
		const dir: 1 | -1 = (this.timeScale * (this.loop === 'pingpong' ? this._pingPongDir : 1)) < 0 ? -1 : 1;
		const step = deltaSeconds * this.timeScale * (this.loop === 'pingpong' ? this._pingPongDir : 1);
		let next = this.time + step;
		if (this.loop === 'once') {
			if (next >= dur) {
				next = dur;
				this._finished = true;
				if (this.clampWhenFinished) this.paused = true;
				else this.enabled = false;
				if (out) {
					out.finished = true;
					out.direction = 1;
				}
			} else if (next <= 0 && step < 0) {
				next = 0;
				this._finished = true;
				if (this.clampWhenFinished) this.paused = true;
				else this.enabled = false;
				if (out) {
					out.finished = true;
					out.direction = -1;
				}
			}
		} else if (this.loop === 'repeat') {
			if (next >= dur || next < 0) {
				const wraps = Math.floor(next / dur);
				const absWraps = Math.abs(wraps);
				if (Number.isFinite(this.repetitions) && this._loopCount + absWraps >= this.repetitions) {
					// Boundaries crossed on the way to the final one still count as loops.
					const crossed = Math.max(0, Math.floor(this.repetitions) - this._loopCount - 1);
					if (out && crossed > 0) out.loopDelta = wraps > 0 ? crossed : -crossed;
					this._loopCount = Math.floor(this.repetitions);
					this._finished = true;
					next = wraps > 0 ? dur : 0;
					if (this.clampWhenFinished) this.paused = true;
					else this.enabled = false;
					if (out) {
						out.finished = true;
						out.direction = wraps > 0 ? 1 : -1;
					}
				} else {
					this._loopCount += absWraps;
					next = ((next % dur) + dur) % dur;
					if (out && wraps !== 0) {
						out.loopDelta = wraps;
						out.direction = dir;
					}
				}
			}
		} else {
			// pingpong
			let bounces = 0;
			let finished = false;
			let finishDir: 1 | -1 = dir;
			while (next > dur || next < 0) {
				const hitEnd = next > dur;
				this._loopCount += 1;
				if (Number.isFinite(this.repetitions) && this._loopCount >= this.repetitions) {
					next = hitEnd ? dur : 0;
					finished = true;
					this._finished = true;
					finishDir = hitEnd ? 1 : -1;
					if (this.clampWhenFinished) this.paused = true;
					else this.enabled = false;
					break;
				}
				if (hitEnd) {
					next = 2 * dur - next;
					this._pingPongDir = -1;
					bounces += 1;
				} else {
					next = -next;
					this._pingPongDir = 1;
					bounces -= 1;
				}
			}
			if (out) {
				if (bounces !== 0) {
					out.loopDelta = bounces;
					out.direction = this._pingPongDir;
				}
				if (finished) {
					out.finished = true;
					out.direction = finishDir;
				}
			}
		}
		this.time = next;
	}
}

function trackOwner(track: KeyframeTrack): object {
	return track.path === 'property' ? track.target.owner : track.target;
}

function trackKey(track: KeyframeTrack): string {
	return track.path === 'property' ? `prop:${track.target.property}` : track.path;
}

/**
 * Converts a regular `AnimationClip` into an additive clip by subtracting the pose at
 * `referenceTimeSeconds` of `referenceClip` (by default the clip itself, at its start).
 * The result's `blendMode` is `'additive'`, so its actions play as a layer. True/false and text tracks (`discrete`
 * targets) are kept as they are, as Three.js keeps its bool and string tracks.
 */
export function makeClipAdditive(
	clip: AnimationClip,
	referenceTimeSeconds = 0,
	referenceClip: AnimationClip = clip,
): AnimationClip {
	const refMap = new Map<object, Map<string, KeyframeTrack>>();
	for (const rt of referenceClip.tracks) {
		const owner = trackOwner(rt);
		let byKey = refMap.get(owner);
		if (!byKey) {
			byKey = new Map();
			refMap.set(owner, byKey);
		}
		byKey.set(trackKey(rt), rt);
	}

	const tracks: KeyframeTrack[] = clip.tracks.map((track) => {
		const refTrack = refMap.get(trackOwner(track))?.get(trackKey(track)) ?? track;
		const stride = trackStride(track);
		// True/false and text values have no difference to take: an additive action sets them as they are.
		if (stride === 0 || refTrack.times.length === 0 || (track.path === 'property' && track.target.discrete)) return track;

		const refVal = new Float32Array(stride);
		evaluateTrack(refTrack, referenceTimeSeconds, refVal);

		const values = new Float32Array(track.values);
		const keyCount = track.times.length;
		// Each key holds `per` blocks of `stride` values; block `vb` is the key's value (glTF cubic splines: in-tangent,
		// value, out-tangent; an Interpolant says its own).
		const mode = track.interpolation;
		const per = valuesPerKey(track);
		const vb = mode === 'CUBICSPLINE' ? 1 : typeof mode === 'object' ? (mode.valueBlock ?? 0) : 0;

		if (track.path === 'rotation') {
			// Inverse of unit reference quaternion: conjugate (-x, -y, -z, w)
			const invRef = new Float32Array([-refVal[0]!, -refVal[1]!, -refVal[2]!, refVal[3]!]);
			const cur = new Float32Array(4);
			const delta = new Float32Array(4);
			for (let k = 0; k < keyCount; k++)
				for (let blk = 0; blk < per; blk++) {
					// The value is normalized; tangents are derivatives of the curve, so they take the same (linear)
					// left-multiply, unnormalized.
					const off = (k * per + blk) * 4;
					cur.set(values.subarray(off, off + 4));
					multiplyQuat4(delta, invRef, cur);
					if (blk === vb) normalizeQuat4(delta);
					values.set(delta, off);
				}
		} else {
			for (let k = 0; k < keyCount; k++) {
				const off = (k * per + vb) * stride;
				for (let c = 0; c < stride; c++) values[off + c] = values[off + c]! - refVal[c]!;
			}
		}
		return { ...track, values };
	});

	return { name: clip.name, duration: clip.duration, tracks, blendMode: 'additive' };
}

/** Blend state for one animated property (a node's transform/morph weights or an arbitrary `PropertyBindingTarget`). */
interface Binding {
	readonly owner: object;
	readonly key: string;
	readonly node: SceneNode | null;
	readonly propTarget: PropertyBindingTarget | null;
	readonly path: TrackPath;
	/** The property's value before the mixer first touched it; blended in when total weight is below 1. */
	readonly rest: Float32Array;
	readonly values: Float32Array;
	readonly addValues: Float32Array;
	readonly outValues: Float32Array;
	/** True/false, text and other values that can't be in between: the action with the most weight sets them. */
	readonly discrete: boolean;
	weight: number;
	hasAdditive: boolean;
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

function writeBinding(b: Binding, v: Float32Array): void {
	if (b.path === 'property') b.propTarget!.write(v);
	else if (b.path === 'translation') b.node!.setPosition(v[0]!, v[1]!, v[2]!);
	else if (b.path === 'scale') b.node!.setScale(v[0]!, v[1]!, v[2]!);
	else if (b.path === 'rotation') b.node!.setQuaternion(v[0]!, v[1]!, v[2]!, v[3]!);
	else applyMorphWeights(b.node!, v);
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

/** `out = q^t`: the same rotation axis with the angle scaled by `t` (any `t`, including above 1). */
function powQuat4(out: Float32Array, q: Float32Array, t: number): void {
	const sign = q[3]! < 0 ? -1 : 1;
	const half = Math.acos(Math.min(1, q[3]! * sign));
	const s = Math.sin(half);
	if (s < 1e-6) {
		out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1;
		return;
	}
	const k = (Math.sin(half * t) / s) * sign;
	out[0] = q[0]! * k;
	out[1] = q[1]! * k;
	out[2] = q[2]! * k;
	out[3] = Math.cos(half * t);
}

/**
 * Evaluates and blends `AnimationAction`s onto `SceneNode` transforms and morph weights:
 * normal actions average by weight (blending toward rest below weight 1), additive actions layer
 * on top, and `'loop'` / `'finished'` events fire cleanly after each update.
 */
export class AnimationMixer implements Disposable {
	time = 0;
	/** Scales every `update()` step: 0 freezes the whole mixer, 2 plays everything twice as fast (Three.js `mixer.timeScale`). */
	timeScale = 1;
	private readonly _actions = new Map<AnimationClip, AnimationAction>();
	private readonly _bindings = new Map<object, Map<string, Binding>>();
	private readonly _bindingList: Binding[] = [];
	private readonly _listeners = new Map<AnimationEventType, Set<(event: AnimationEvent) => void>>();
	private readonly _pendingEvents: AnimationEvent[] = [];
	private readonly _advScratch: AdvanceResult = { loopDelta: 0, finished: false, direction: 1 };
	private readonly _quatScratch = new Float32Array(4);
	private readonly _quatMulScratch = new Float32Array(4);
	private _scratch = new Float32Array(16);

	constructor() {
		useMeshDeformation();
	}

	/** Number of clips currently cached on this mixer. */
	get cachedClipCount(): number {
		return this._actions.size;
	}

	/** Number of live property bindings currently retained by this mixer. */
	get bindingCount(): number {
		return this._bindingList.length;
	}

	/** Subscribes to `'loop'` or `'finished'` events and returns an unsubscribe callback. */
	on<T extends AnimationEventType>(type: T, listener: AnimationEventListener<T>): () => void {
		let set = this._listeners.get(type);
		if (!set) {
			set = new Set();
			this._listeners.set(type, set);
		}
		set.add(listener as unknown as (event: AnimationEvent) => void);
		return () => this.off(type, listener);
	}

	off<T extends AnimationEventType>(type: T, listener: AnimationEventListener<T>): void {
		this._listeners.get(type)?.delete(listener as unknown as (event: AnimationEvent) => void);
	}

	/**
	 * The action that plays `clip`, made the first time it is asked for. `clip` may also be the name of a clip this
	 * mixer already has an action for (Three.js takes a name too, looking it up on the root's `animations`).
	 */
	clipAction(clip: AnimationClip | string): AnimationAction {
		if (typeof clip === 'string') {
			const found = this.existingAction(clip);
			if (!found) throw new Error(`ather3d: AnimationMixer.clipAction: no clip named "${clip}" has an action yet; pass the clip itself`);
			return found;
		}
		let action = this._actions.get(clip);
		if (!action) {
			action = new AnimationAction(clip);
			this._actions.set(clip, action);
		}
		return action;
	}

	/** The action for `clip` (or for the clip of that name) if this mixer has made one, else `null` (Three.js `existingAction()`). */
	existingAction(clip: AnimationClip | string): AnimationAction | null {
		if (typeof clip !== 'string') return this._actions.get(clip) ?? null;
		for (const [c, a] of this._actions) if (c.name === clip) return a;
		return null;
	}

	stopAll(): void {
		for (const a of this._actions.values()) a.stop();
	}

	/**
	 * Jumps the entire mixer (and every enabled action) to `timeSeconds` from `0` and evaluates poses immediately.
	 */
	setTime(timeSeconds: number): this {
		this.time = 0;
		for (const action of this._actions.values()) {
			action._resetClock();
		}
		// `timeSeconds` is mixer time, so `timeScale` does not apply (in Three.js it does: setTime(1) at timeScale 2 poses 2 s).
		this._step(timeSeconds);
		return this;
	}

	/** Drops any binding not referenced by a currently cached action, freeing removed nodes/objects. */
	private _pruneOrphanBindings(): void {
		const referenced = new Map<object, Set<string>>();
		for (const clip of this._actions.keys()) {
			for (let i = 0; i < clip.tracks.length; i++) {
				const tr = clip.tracks[i]!;
				const owner = trackOwner(tr);
				let keys = referenced.get(owner);
				if (!keys) {
					keys = new Set();
					referenced.set(owner, keys);
				}
				keys.add(trackKey(tr));
			}
		}
		this._bindingList.length = 0;
		for (const [owner, byKey] of this._bindings) {
			const kept = referenced.get(owner);
			for (const [k, b] of byKey) {
				if (kept?.has(k)) {
					this._bindingList.push(b);
					continue;
				}
				// No cached clip drives this property any more: put it back the way the mixer found it.
				if (b.applied) writeBinding(b, b.rest);
				byKey.delete(k);
			}
			if (byKey.size === 0) this._bindings.delete(owner);
		}
	}

	/**
	 * Stops and removes `clip` from the mixer cache and releases the bindings no other cached clip uses.
	 * Released properties return to the value they had before the mixer first animated them.
	 */
	uncacheClip(clip: AnimationClip): void {
		const action = this._actions.get(clip);
		if (!action) return;
		action.stop();
		this._actions.delete(clip);
		this._pruneOrphanBindings();
	}

	/** Alias for `uncacheClip(clip)` matching Three.js naming. */
	uncacheAction(clip: AnimationClip): void {
		this.uncacheClip(clip);
	}

	/**
	 * Stops and removes every clip that animates `owner` (a node, material, light, camera or other
	 * object), then releases the bindings no remaining clip uses. Released properties return to the
	 * value they had before the mixer first animated them.
	 */
	uncacheOwner(owner: object): void {
		this._uncacheOwners(new Set([owner]));
	}

	private _uncacheOwners(owners: ReadonlySet<object>): void {
		for (const [clip, action] of this._actions) {
			if (clip.tracks.some((t) => owners.has(trackOwner(t)))) {
				action.stop();
				this._actions.delete(clip);
			}
		}
		this._pruneOrphanBindings();
	}

	/**
	 * Releases all cached bindings and clips targeting any node inside `root`'s subtree, preventing
	 * a long-lived mixer from retaining removed characters.
	 */
	uncacheRoot(root: SceneNode): void {
		const nodes = new Set<object>();
		const walk = (n: SceneNode): void => {
			nodes.add(n);
			for (let i = 0; i < n.children.length; i++) walk(n.children[i]!);
		};
		walk(root);
		this._uncacheOwners(nodes);
	}

	/** Clears all cached actions, bindings, and listeners. Animated properties return to their rest values. */
	dispose(): void {
		this.stopAll();
		for (const b of this._bindingList) if (b.applied) writeBinding(b, b.rest);
		this._actions.clear();
		this._bindings.clear();
		this._bindingList.length = 0;
		this._listeners.clear();
		this._pendingEvents.length = 0;
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}

	private _binding(track: KeyframeTrack, stride: number): Binding {
		const owner = trackOwner(track);
		const key = trackKey(track);
		let byKey = this._bindings.get(owner);
		if (!byKey) {
			byKey = new Map();
			this._bindings.set(owner, byKey);
		}
		let b = byKey.get(key);
		if (!b) {
			const rest = new Float32Array(stride);
			let node: SceneNode | null = null;
			let propTarget: PropertyBindingTarget | null = null;
			if (track.path === 'property') {
				propTarget = track.target;
				propTarget.read(rest);
			} else {
				node = track.target;
				const src: ArrayLike<number> | undefined =
					track.path === 'translation' ? node.position : track.path === 'rotation' ? node.quaternion : track.path === 'scale' ? node.scale : morphWeightsOf(node);
				if (src) for (let c = 0; c < Math.min(stride, src.length); c++) rest[c] = src[c]!;
			}
			const addValues = new Float32Array(stride);
			if (track.path === 'rotation') addValues[3] = 1;
			b = {
				owner,
				key,
				node,
				propTarget,
				path: track.path,
				rest,
				values: new Float32Array(stride),
				addValues,
				outValues: new Float32Array(stride),
				discrete: propTarget?.discrete === true,
				weight: 0,
				hasAdditive: false,
				applied: false,
			};
			byKey.set(key, b);
			this._bindingList.push(b);
		}
		return b;
	}

	/** Advances every playing action by `deltaSeconds × timeScale` and writes the blended pose. */
	update(deltaSeconds: number): void {
		this._step(deltaSeconds * this.timeScale);
	}

	private _step(deltaSeconds: number): void {
		this.time += deltaSeconds;
		const bindings = this._bindingList;
		for (let i = 0; i < bindings.length; i++) {
			const b = bindings[i]!;
			b.weight = 0;
			b.hasAdditive = false;
			b.addValues.fill(0);
			if (b.path === 'rotation') b.addValues[3] = 1;
		}
		this._pendingEvents.length = 0;
		const hasLoopListeners = (this._listeners.get('loop')?.size ?? 0) > 0;
		const hasFinishListeners = (this._listeners.get('finished')?.size ?? 0) > 0;

		for (const action of this._actions.values()) {
			if (!action.enabled) continue;
			action.advance(deltaSeconds, this.time, this._advScratch);
			if (this._advScratch.loopDelta !== 0 && hasLoopListeners) {
				this._pendingEvents.push({ type: 'loop', action, loopDelta: this._advScratch.loopDelta });
			}
			if (this._advScratch.finished && hasFinishListeners) {
				this._pendingEvents.push({ type: 'finished', action, direction: this._advScratch.direction });
			}
			if (!action.enabled || action.isWaiting(this.time)) continue;
			const w = action.weight;
			if (w <= 0) continue;

			const additiveAction = action.blendMode === 'additive';
			for (let i = 0; i < action.clip.tracks.length; i++) {
				const track = action.clip.tracks[i]!;
				const stride = trackStride(track);
				if (stride === 0) continue;
				if (this._scratch.length < stride) this._scratch = new Float32Array(stride);
				const sample = this._scratch.subarray(0, stride);
				evaluateTrack(track, action.time, sample);
				const b = this._binding(track, stride);
				if (additiveAction && !b.discrete) {
					if (track.path === 'rotation') {
						// Scale the delta rotation's angle by the weight, then compose onto the additive accumulator.
						powQuat4(this._quatScratch, sample, w);
						multiplyQuat4(this._quatMulScratch, b.addValues, this._quatScratch);
						normalizeQuat4(this._quatMulScratch);
						b.addValues.set(this._quatMulScratch);
					} else {
						const n = Math.min(b.addValues.length, sample.length);
						for (let c = 0; c < n; c++) b.addValues[c] = b.addValues[c]! + sample[c]! * w;
					}
					b.hasAdditive = true;
				} else {
					if (b.weight === 0) b.values.set(sample.subarray(0, b.values.length));
					else if (b.discrete) {
						// As Three.js's PropertyMixer selects: an action outweighing all before it sets the value.
						if (w / (b.weight + w) >= 0.5) b.values.set(sample.subarray(0, b.values.length));
					} else blendInto(b.values, sample, w / (b.weight + w), track.path === 'rotation');
					b.weight += w;
				}
			}
		}

		for (let i = 0; i < bindings.length; i++) {
			const b = bindings[i]!;
			let v: Float32Array;
			if (b.weight > 0 || b.hasAdditive) {
				const base = b.outValues;
				if (b.weight > 0) {
					base.set(b.values);
					if (b.weight < 1) {
						if (!b.discrete) blendInto(base, b.rest, 1 - b.weight, b.path === 'rotation');
						else if (b.weight <= 0.5) base.set(b.rest);
					}
				} else {
					base.set(b.rest);
				}
				if (b.hasAdditive) {
					if (b.path === 'rotation') {
						multiplyQuat4(this._quatMulScratch, base, b.addValues);
						normalizeQuat4(this._quatMulScratch);
						base.set(this._quatMulScratch);
					} else {
						for (let c = 0; c < base.length; c++) base[c] = base[c]! + b.addValues[c]!;
					}
				}
				v = base;
				b.applied = true;
			} else if (b.applied) {
				v = b.rest;
				b.applied = false;
			} else {
				continue;
			}
			writeBinding(b, v);
		}

		// Dispatch events after poses are committed so listeners can safely trigger crossfades/stops
		for (let i = 0; i < this._pendingEvents.length; i++) {
			const ev = this._pendingEvents[i]!;
			const set = this._listeners.get(ev.type);
			if (!set) continue;
			for (const fn of [...set]) fn(ev as never);
		}
		this._pendingEvents.length = 0;
	}
}

// ---- Linear Blend Skinning & Morph Target Deformation ----

const _invMeshWorld = createMat4();
const _tmpMat = createMat4();
const _ibmView = createMat4();

const _bindView = createMat4();

/**
 * Computes packed joint skinning matrices `inv(meshWorldMatrix) * joint[j].worldMatrix * inverseBindMatrix[j]`
 * per glTF 2.0 §3.7.3.2 into `out` (length ≥ `skin.joints.length * 16`). With `skin.bindMatrix` (a detached skin),
 * that matrix stands in for `meshWorldMatrix`.
 */
export function computeSkinMatrices(skin: SkeletonData, meshWorldMatrix: Mat4, out: Float32Array): Float32Array {
	if (skin.bindMatrix) _bindView.set(skin.bindMatrix);
	const ok = invertMat4(_invMeshWorld, skin.bindMatrix ? _bindView : meshWorldMatrix);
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
 * Applies morph target deltas (blend shapes) followed by 4- or 8-bone Linear Blend Skinning to `geometry`,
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

	// 2. Linear Blend Skinning (any number of joints per vertex)
	if (skin && skin.joints.length > 0 && geometry.joints && geometry.weights) {
		const jmLen = skin.joints.length * 16;
		const jm = jointMatricesScratch && jointMatricesScratch.length >= jmLen ? jointMatricesScratch : new Float32Array(jmLen);
		computeSkinMatrices(skin, meshWorldMatrix, jm);

		const joints = geometry.joints;
		const weights = geometry.weights;
		const maxJoint = skin.joints.length - 1;
		const K = jointInfluences(geometry);

		for (let v = 0; v < vertCount; v++) {
			const p3 = v * 3;
			const jk = v * K;
			const px = outPositions[p3]!, py = outPositions[p3 + 1]!, pz = outPositions[p3 + 2]!;
			const nx = outNormals[p3]!, ny = outNormals[p3 + 1]!, nz = outNormals[p3 + 2]!;

			let wSum = 0;
			for (let k = 0; k < K; k++) wSum += weights[jk + k] ?? 0;
			if (wSum < 1e-6) continue;
			const invSum = 1 / wSum;

			let rx = 0, ry = 0, rz = 0;
			let rnx = 0, rny = 0, rnz = 0;

			for (let k = 0; k < K; k++) {
				const wk = (weights[jk + k] ?? 0) * invSum;
				if (wk === 0) continue;
				const ji = Math.min(joints[jk + k] ?? 0, maxJoint) * 16;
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
 * A mesh's vertex colors with its morph targets' color deltas weighted in (Three.js `morphAttributes.color`), into
 * `out` (4 floats a vertex). A mesh without `colors` starts from white.
 */
export function morphColors(geometry: GeometryData, morphWeights: ArrayLike<number>, out: Float32Array): void {
	if (geometry.colors) out.set(geometry.colors.subarray(0, out.length));
	else out.fill(1);
	const targets = geometry.morphTargets ?? [];
	for (let t = 0, n = Math.min(targets.length, morphWeights.length); t < n; t++) {
		const w = morphWeights[t]!;
		const dc = targets[t]!.colors;
		if (!dc || w === 0) continue;
		for (let i = 0, m = Math.min(out.length, dc.length); i < m; i++) out[i] = out[i]! + dc[i]! * w;
	}
}

/** Morphs a mesh's vertex colors on the CPU into their own buffer, when the weights changed since last time. */
const morphColorBuffer: ColorMorpher = (backend, entry, geom, weights) => {
	let c = entry.colors;
	if (!c) {
		const vc = Math.floor(geom.positions.length / 3);
		c = entry.colors = { buffer: backend.createBuffer({ label: 'ather3d:morphedColors', byteLength: vc * 16, usage: 'vertex' }), data: new Float32Array(vc * 4), weights: new Float32Array(weights.length).fill(NaN) };
	} else if (c.weights.length === weights.length && c.weights.every((w, i) => w === weights[i])) return;
	if (c.weights.length !== weights.length) c.weights = new Float32Array(weights.length);
	c.weights.set(weights);
	morphColors(geom, weights, c.data);
	backend.writeBuffer(c.buffer, c.data, 0);
};

/**
 * Lets the renderer deform skinned and morphed meshes, once per frame: on the GPU with WebGPU (compute
 * shader) or WebGL 2 (transform feedback), and on the CPU with the headless backend, with
 * `meshDeformation: 'cpu'`, or for a mesh past a GPU limit. Morphed vertex colors are worked out on the CPU,
 * only in frames whose weights changed. `AnimationMixer` and the glTF loader call this for you; call it yourself
 * only when you set `skin` or `morphWeights` on meshes by hand without either. Apps that never call it don't
 * bundle the deformation code.
 */
export function useMeshDeformation(): void {
	registerMeshDeformer(deformGeometry, (backend) => createGpuMeshDeformer(backend, computeSkinMatrices), morphColorBuffer);
}
