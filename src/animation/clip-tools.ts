// Clip editing: cutting a clip to a time range, Three.js's "smooth" keyframes, and playing one clip on other
// hierarchies (Three.js AnimationUtils.subclip, InterpolateSmooth and AnimationObjectGroup).
import type { MeshAttachment, SceneNode } from '../core/index.ts';
import { evaluateTrack, trackStride, valuesPerKey, type AnimationClip, type KeyframeTrack, type PropertyBindingTarget } from './index.ts';

/** Index `lo` of the keys around `time` (`times[lo] <= time < times[lo + 1]`), for `times[0] < time < times[n - 1]`. */
function intervalAt(times: Float32Array, time: number): number {
	let lo = 0;
	let hi = times.length - 1;
	while (lo + 1 < hi) {
		const mid = (lo + hi) >>> 1;
		if (times[mid]! <= time) lo = mid;
		else hi = mid;
	}
	return lo;
}

/**
 * A cubic-spline track's curve at `time`, unnormalized, and its slope (per second): what a key placed there
 * needs to keep the curve exactly as it was. Before the first key and after the last the curve is flat.
 */
function cubicAt(track: KeyframeTrack, stride: number, time: number, value: Float32Array, slope: Float32Array): void {
	const { times, values } = track;
	const n = times.length;
	slope.fill(0);
	if (n === 1 || time <= times[0]! || time >= times[n - 1]!) {
		const k = n === 1 || time <= times[0]! ? 0 : n - 1;
		value.set(values.subarray((k * 3 + 1) * stride, (k * 3 + 2) * stride));
		return;
	}
	const lo = intervalAt(times, time);
	const t0 = times[lo]!, dt = times[lo + 1]! - t0;
	const s = (time - t0) / dt, s2 = s * s, s3 = s2 * s;
	const v0 = (lo * 3 + 1) * stride, b0 = (lo * 3 + 2) * stride, a1 = (lo + 1) * 3 * stride, v1 = ((lo + 1) * 3 + 1) * stride;
	for (let c = 0; c < stride; c++) {
		const p0 = values[v0 + c]!, m0 = values[b0 + c]! * dt, p1 = values[v1 + c]!, m1 = values[a1 + c]! * dt;
		value[c] = (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * m1;
		slope[c] = ((6 * s2 - 6 * s) * p0 + (3 * s2 - 4 * s + 1) * m0 + (-6 * s2 + 6 * s) * p1 + (3 * s2 - 2 * s) * m1) / dt;
	}
}

function subTrack(track: KeyframeTrack, start: number, end: number): KeyframeTrack {
	const { times, values } = track;
	const n = times.length;
	const stride = trackStride(track);
	if (n === 0 || stride === 0) return track;
	// Your own interpolant: keep every key, moved to the cut's start. The cut plays only times inside it, where the
	// curve is the same as before, so it is exact whatever the interpolant draws.
	if (typeof track.interpolation === 'object') return { ...track, times: track.times.map((t) => t - start) } as KeyframeTrack;
	const cubic = track.interpolation === 'CUBICSPLINE';
	const size = cubic ? 3 * stride : stride;
	const outTimes: number[] = [];
	const outValues: number[] = [];
	const value = new Float32Array(stride), slope = new Float32Array(stride);
	// A key at `time` that keeps the curve as it is: its value there (and, on a cubic spline, its slope as both tangents).
	const boundary = (time: number): void => {
		outTimes.push(time - start);
		if (cubic) {
			cubicAt(track, stride, time, value, slope);
			outValues.push(...slope, ...value, ...slope);
		} else {
			evaluateTrack(track, time, value);
			outValues.push(...value);
		}
	};
	let first = 0;
	while (first < n && times[first]! < start) first++;
	let last = n - 1;
	while (last >= 0 && times[last]! > end) last--;
	if (first >= n || times[first]! !== start) boundary(start);
	const copied = outTimes.length;
	for (let k = first; k <= last; k++) {
		outTimes.push(times[k]! - start);
		for (let c = 0; c < size; c++) outValues.push(values[k * size + c]!);
	}
	if (cubic && last >= first) {
		// Past the track's own first or last key the curve is flat, so the key that now has a neighbor there gets a
		// flat tangent on that side (a first key's in-tangent and a last key's out-tangent are otherwise unused).
		if (start < times[0]! && first === 0) outValues.fill(0, copied * size, copied * size + stride);
		if (end > times[n - 1]! && last === n - 1) outValues.fill(0, outValues.length - stride, outValues.length);
	}
	if (end > start && (last < 0 || times[last]! !== end)) boundary(end);
	return { ...track, times: new Float32Array(outTimes), values: new Float32Array(outValues) } as KeyframeTrack;
}

/**
 * The part of `clip` from `startSeconds` to `endSeconds`, starting at 0 (Three.js `AnimationUtils.subclip`, in
 * seconds instead of frames). Each track gets a key at both ends that keeps its curve exactly as it was, so the
 * cut plays the same motion with no jump at either end (Three.js keeps only the keys inside the range, so a
 * clip cut between keys starts and ends at the wrong pose). Rotations stay on the same arc, and cubic splines
 * keep their shape. A track with your own `Interpolant` keeps all its keys, moved to start at the cut, so its
 * curve is exact too.
 */
export function subclip(clip: AnimationClip, name: string, startSeconds: number, endSeconds: number): AnimationClip {
	if (!(endSeconds >= startSeconds)) throw new RangeError(`ather3d: subclip: end (${endSeconds}) is before start (${startSeconds})`);
	return {
		name,
		duration: endSeconds - startSeconds,
		tracks: clip.tracks.map((t) => subTrack(t, startSeconds, endSeconds)),
		...(clip.blendMode ? { blendMode: clip.blendMode } : {}),
	};
}

/** How a smooth curve leaves its first key and reaches its last. */
export type SmoothEnding = 'zero-slope' | 'zero-curvature' | 'wrap';

/**
 * `track`'s keys joined by Three.js's smooth curve (`InterpolateSmooth`, its `CubicInterpolant`), as a
 * `CUBICSPLINE` track: each key's slope is set from its neighbors, so the motion has no corners. The curve
 * between two keys is Three.js's exactly; only its ends differ, because Three.js changes them with the loop mode
 * as a clip plays, while here `ending` sets them once:
 *  - `'zero-slope'` (default): the motion eases in at the first key and out at the last. (Three.js's own "zero
 *    slope" ending is flat at the start only: at the end it leaves half the last interval's slope.)
 *  - `'zero-curvature'`: a natural spline, which leaves the ends at speed.
 *  - `'wrap'`: for a clip that loops, whose first and last keys hold the same value: it runs through the loop
 *    point with no change in speed.
 *
 * Rotations work too (Three.js can't smooth quaternion tracks): keys are first put on the same side of the
 * sphere, so the curve never takes the long way round. A track that is already `CUBICSPLINE`, or has your own
 * `Interpolant`, is returned as is.
 */
export function smoothTrack<T extends KeyframeTrack>(track: T, ending: SmoothEnding = 'zero-slope'): T {
	if (track.interpolation === 'CUBICSPLINE' || typeof track.interpolation === 'object') return track;
	const { times } = track;
	const n = times.length;
	const stride = trackStride(track);
	const v = new Float32Array(track.values.subarray(0, n * stride));
	if (track.path === 'rotation')
		for (let k = 1; k < n; k++) {
			let dot = 0;
			for (let c = 0; c < 4; c++) dot += v[(k - 1) * 4 + c]! * v[k * 4 + c]!;
			if (dot < 0) for (let c = 0; c < 4; c++) v[k * 4 + c] = -v[k * 4 + c]!;
		}
	const out = new Float32Array(n * 3 * stride);
	for (let k = 0; k < n; k++) out.set(v.subarray(k * stride, (k + 1) * stride), (k * 3 + 1) * stride);
	for (let i = 0; i + 1 < n; i++) {
		const t0 = times[i]!, t1 = times[i + 1]!, dt = t1 - t0;
		if (!(dt > 0)) continue;
		// The neighbors Three.js's CubicInterpolant uses, and the ones each ending stands in for them.
		let iP = i - 1, tP = times[i - 1]!, iN = i + 2, tN = times[i + 2]!;
		if (i === 0) {
			if (ending === 'wrap') [iP, tP] = [n - 2, t0 + times[n - 2]! - times[n - 1]!];
			else [iP, tP] = ending === 'zero-slope' ? [i + 1, 2 * t0 - t1] : [i + 1, t1];
		}
		if (i + 2 >= n) {
			if (ending === 'wrap') [iN, tN] = [1, t1 + times[1]! - times[0]!];
			else [iN, tN] = ending === 'zero-slope' ? [i, 2 * t1 - t0] : [i, t0];
		}
		const wP = (dt / 2) / (t0 - tP), wN = (dt / 2) / (tN - t1);
		for (let c = 0; c < stride; c++) {
			const vP = v[iP * stride + c]!, v0 = v[i * stride + c]!, v1 = v[(i + 1) * stride + c]!, vN = v[iN * stride + c]!;
			// The curve's slope at each end of the interval: out of key i, into key i + 1 (per second).
			out[(i * 3 + 2) * stride + c] = (-wP * vP + (wP - 0.5) * v0 + 0.5 * v1) / dt;
			out[(i + 1) * 3 * stride + c] = (-0.5 * v0 + (0.5 - wN) * v1 + wN * vN) / dt;
		}
	}
	return { ...track, values: out, interpolation: 'CUBICSPLINE' };
}

/** Where `node` sits under `root`: each step's child index and name, from the top; `null` if it isn't under `root`. */
function pathFrom(root: SceneNode, node: SceneNode): Array<readonly [number, string]> | null {
	const steps: Array<readonly [number, string]> = [];
	for (let n: SceneNode | null = node; n !== root; n = n.parent) {
		if (!n?.parent) return null;
		steps.push([n.parent.children.indexOf(n), n.name]);
	}
	return steps.reverse();
}

function findByName(root: SceneNode, name: string): SceneNode | null {
	for (const child of root.children) {
		if (child.name === name) return child;
		const found = findByName(child, name);
		if (found) return found;
	}
	return null;
}

/** The node at `path` under `root`: the child at the same index if its name matches, else the first one of that name. */
function follow(root: SceneNode, path: ReadonlyArray<readonly [number, string]>): SceneNode | null {
	let node: SceneNode = root;
	for (const [index, name] of path) {
		const same = node.children[index];
		const next = same && same.name === name ? same : (node.children.find((c) => c.name === name) ?? findByName(node, name));
		if (!next) return null;
		node = next;
	}
	return node;
}

/**
 * `clip`, made to animate `target`'s hierarchy instead of `source`'s: each node track moves to the node at the
 * same place under `target` (the child at the same index with the same name, else the first node of that name
 * below). Use it to play one clip on copies of a character, such as a crowd loaded from one file. Tracks of nodes
 * `target` lacks are left out; property tracks (materials, lights, your own objects) and tracks of nodes outside
 * `source` are kept as they are, so copies share those.
 */
export function retargetClip(clip: AnimationClip, source: SceneNode, target: SceneNode, name = clip.name): AnimationClip {
	const tracks: KeyframeTrack[] = [];
	for (const t of clip.tracks) {
		if (t.path === 'property') {
			tracks.push(t);
			continue;
		}
		const path = pathFrom(source, t.target);
		if (!path) {
			tracks.push(t);
			continue;
		}
		const node = follow(target, path);
		if (node) tracks.push({ ...t, target: node });
	}
	return { name, duration: clip.duration, tracks, ...(clip.blendMode ? { blendMode: clip.blendMode } : {}) };
}

/**
 * One clip that animates every hierarchy in `targets` the way `clip` animates `source` (Three.js
 * `AnimationObjectGroup`): play it with one action, and every member moves in step, with one time, weight and
 * fade. Members may differ: each takes the tracks of the nodes it has (see `retargetClip`). Property tracks are
 * kept once.
 */
export function groupClip(clip: AnimationClip, source: SceneNode, targets: readonly SceneNode[], name = clip.name): AnimationClip {
	const tracks: KeyframeTrack[] = [];
	const shared = new Set<KeyframeTrack>();
	for (const target of targets)
		for (const t of retargetClip(clip, source, target).tracks) {
			// Tracks kept as they are (properties, nodes outside `source`) come back for every member: keep them once.
			if (clip.tracks.includes(t)) {
				if (shared.has(t)) continue;
				shared.add(t);
			}
			tracks.push(t);
		}
	return { name, duration: clip.duration, tracks, ...(clip.blendMode ? { blendMode: clip.blendMode } : {}) };
}

/** The clip called `name` among `clips` (or an object's `animations`), else `null` (Three.js `AnimationClip.findByName`). */
export function findClip(clips: readonly AnimationClip[] | { readonly animations: readonly AnimationClip[] }, name: string): AnimationClip | null {
	const list = 'animations' in clips ? clips.animations : clips;
	return list.find((c) => c.name === name) ?? null;
}

/** `clip`, its duration set to where its last key is (Three.js `resetDuration()`). */
export function resetDuration(clip: AnimationClip): AnimationClip {
	let end = 0;
	for (const t of clip.tracks) if (t.times.length > 0) end = Math.max(end, t.times[t.times.length - 1]!);
	return { ...clip, duration: end };
}

/**
 * `clip` without anything before 0 or after its duration (Three.js `trim()`). Unlike Three.js, which drops the keys
 * outside, a track cut between keys gets a key at the cut that keeps its curve (see `subclip`).
 */
export function trimClip(clip: AnimationClip): AnimationClip {
	return subclip(clip, clip.name, 0, clip.duration);
}

/**
 * What is wrong with `clip`, as one message per problem; an empty list means it plays as meant (Three.js
 * `validate()`, which returns only true or false). Checks each track's keys: some exist, their times are numbers in
 * order, and there are as many values as they need, all of them numbers.
 */
export function validateClip(clip: AnimationClip): string[] {
	const problems: string[] = [];
	if (!(clip.duration >= 0)) problems.push(`duration ${clip.duration} is not a time`);
	clip.tracks.forEach((t, k) => {
		const label = `track ${k} (${t.path === 'property' ? t.target.property : `${t.target.name || 'node'} ${t.path}`})`;
		const n = t.times.length;
		if (n === 0) return void problems.push(`${label} has no keys`);
		const stride = trackStride(t);
		const want = n * stride * valuesPerKey(t);
		if (stride > 0 && t.values.length !== want) problems.push(`${label} has ${t.values.length} values; its ${n} keys need ${want}`);
		for (let i = 0; i < n; i++) {
			if (!Number.isFinite(t.times[i]!)) problems.push(`${label}: key ${i}'s time is not a number`);
			else if (i > 0 && t.times[i]! < t.times[i - 1]!) problems.push(`${label}: key ${i} (${t.times[i]} s) comes before key ${i - 1} (${t.times[i - 1]} s)`);
		}
		const bad = t.values.findIndex((v) => !Number.isFinite(v));
		if (bad >= 0) problems.push(`${label}: value ${bad} is not a number`);
	});
	return problems;
}

/**
 * `clip` with the keys it doesn't need taken out, playing the same motion (Three.js `optimize()`). Three.js drops a
 * key only when it equals both its neighbors. Here a linear key also goes when the line between the keys around it
 * passes through it, such as the middle keys of a steady move, and `tolerance` lets keys go whose removal moves the
 * curve by at most that much (in the track's units; for rotations, in quaternion components). At 0 it allows only
 * float32 rounding. Step tracks lose keys that repeat the value before them. Cubic-spline tracks, and tracks with
 * your own `Interpolant`, are kept as they are. First and last keys always stay.
 */
export function optimizeClip(clip: AnimationClip, tolerance = 0): AnimationClip {
	return { ...clip, tracks: clip.tracks.map((t) => optimizeTrack(t, tolerance)) };
}

function optimizeTrack(track: KeyframeTrack, tolerance: number): KeyframeTrack {
	const { times, values, interpolation } = track;
	const n = times.length;
	const stride = trackStride(track);
	if (n <= 2 || stride === 0 || interpolation === 'CUBICSPLINE' || typeof interpolation === 'object') return track;
	const key = (i: number) => values.subarray(i * stride, (i + 1) * stride);
	const close = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
		let sign = 1;
		if (track.path === 'rotation') {
			let dot = 0;
			for (let c = 0; c < 4; c++) dot += a[c]! * b[c]!;
			if (dot < 0) sign = -1;
		}
		// Plus float32 rounding: a key on the line in exact arithmetic may be off by its last bit.
		for (let c = 0; c < stride; c++) if (Math.abs(a[c]! - sign * b[c]!) > tolerance + 1e-6 * Math.max(1, Math.abs(b[c]!))) return false;
		return true;
	};
	const kept = [0];
	const span = new Float32Array(stride * 2);
	const probe = new Float32Array(Math.max(stride, 4));
	for (let i = 1; i < n - 1; i++) {
		const last = kept[kept.length - 1]!;
		let removable: boolean;
		if (interpolation === 'STEP') removable = close(key(i), key(last));
		else {
			// Without key i, the curve runs straight from the last kept key to key i + 1: every key passed over must lie on it.
			span.set(key(last), 0);
			span.set(key(i + 1), stride);
			const line = { ...track, times: new Float32Array([times[last]!, times[i + 1]!]), values: span } as KeyframeTrack;
			removable = true;
			for (let j = last + 1; j <= i && removable; j++) {
				evaluateTrack(line, times[j]!, probe);
				removable = close(probe, key(j));
			}
		}
		if (!removable) kept.push(i);
	}
	kept.push(n - 1);
	if (kept.length === n) return track;
	const outValues = new Float32Array(kept.length * stride);
	kept.forEach((k, i) => outValues.set(key(k), i * stride));
	return { ...track, times: Float32Array.from(kept, (k) => times[k]!), values: outValues } as KeyframeTrack;
}

/** One morph weight of `node`'s mesh, as a property a track can animate (Three.js `.morphTargetInfluences[name]`). */
function morphWeight(node: SceneNode, i: number): PropertyBindingTarget {
	const weights = (node.attachment as MeshAttachment).morphWeights!;
	return { owner: node, property: `morphTargetInfluences[${i}]`, stride: 1, read: (o) => void (o[0] = weights[i]!), write: (v) => void (weights[i] = v[0]!) };
}

/** The morph target names of `node`'s mesh (`undefined` for one without a name). */
function morphNames(node: SceneNode): Array<string | undefined> {
	const mesh = node.attachment?.kind === 'mesh' ? node.attachment : undefined;
	const targets = mesh?.geometry?.value?.morphTargets ?? [];
	return Array.from({ length: mesh?.morphWeights?.length ?? 0 }, (_, i) => targets[i]?.name);
}

/**
 * A clip that shows each of `node`'s morph targets in turn, `fps` a second, fading from one to the next (Three.js
 * `AnimationClip.CreateFromMorphTargetSequence`). With `loop` (default) it fades from the last back to the first.
 *
 * `targets` (indices or names) picks which targets, in which order; the clip then animates only those, as
 * Three.js does, and leaves the mesh's other weights alone. Without it, the clip runs through all of them.
 */
export function createMorphSequenceClip(name: string, node: SceneNode, fps: number, loop = true, targets?: ReadonlyArray<number | string>): AnimationClip {
	const mesh = node.attachment?.kind === 'mesh' ? node.attachment : undefined;
	const count = mesh?.morphWeights?.length ?? 0;
	if (count === 0) throw new Error(`ather3d: createMorphSequenceClip: node "${node.name}" has no morph weights`);
	if (!(fps > 0)) throw new RangeError(`ather3d: createMorphSequenceClip: fps must be positive, not ${fps}`);
	if (!targets) {
		const frames = loop ? count + 1 : count;
		const values = new Float32Array(frames * count);
		for (let f = 0; f < frames; f++) values[f * count + (f % count)] = 1;
		const times = Float32Array.from({ length: frames }, (_, f) => f / fps);
		return { name, duration: (frames - 1) / fps, tracks: [{ target: node, path: 'weights', times, values, interpolation: 'LINEAR' }] };
	}
	const names = morphNames(node);
	const n = targets.length;
	const tracks: KeyframeTrack[] = targets.map((t, i) => {
		const index = typeof t === 'number' ? t : names.indexOf(t);
		if (!(Number.isInteger(index) && index >= 0 && index < count)) throw new Error(`ather3d: createMorphSequenceClip: node "${node.name}" has no morph target ${JSON.stringify(t)}`);
		// Three.js's keys: off at the target before, on at its own frame, off at the next (in time order).
		const keys = [[(i + n - 1) % n, 0], [i, 1], [(i + 1) % n, 0]].sort((a, b) => a[0]! - b[0]!);
		if (loop && keys[0]![0] === 0) keys.push([n, keys[0]![1]!]);
		return { target: morphWeight(node, index), path: 'property', times: Float32Array.from(keys, (k) => k[0]! / fps), values: Float32Array.from(keys, (k) => k[1]!), interpolation: 'LINEAR' };
	});
	return resetDuration({ name, duration: 0, tracks });
}

/**
 * One clip per sequence of `node`'s morph targets (Three.js `AnimationClip.CreateClipsFromMorphTargetSequences`):
 * targets named like `walk_001`, `walk_002`, … make a clip `walk_` that shows them in turn, `fps` a second (see
 * `createMorphSequenceClip`). Targets are grouped by their name without its trailing number, in the mesh's order;
 * names with no number at the end belong to no sequence. The names come from the loaders (glTF `targetNames`,
 * Three.js morph attribute names).
 */
export function createMorphSequenceClips(node: SceneNode, fps: number, loop = true): AnimationClip[] {
	const groups = new Map<string, number[]>();
	morphNames(node).forEach((name, i) => {
		const m = name !== undefined ? /^([\w-]*?)(\d+)$/.exec(name) : null;
		if (!m) return;
		const list = groups.get(m[1]!) ?? [];
		list.push(i);
		groups.set(m[1]!, list);
	});
	return [...groups].map(([name, list]) => createMorphSequenceClip(name, node, fps, loop, list));
}

/**
 * `track` with its keys `seconds` later (earlier, when negative): Three.js `KeyframeTrack.shift()`. A Bezier
 * track's handles move with their keys.
 */
export function shiftTrack<T extends KeyframeTrack>(track: T, seconds: number): T {
	return seconds === 0 ? track : { ...track, times: track.times.map((t) => t + seconds) };
}

/**
 * `track` played `factor` times as long (0.5: twice as fast): Three.js `KeyframeTrack.scale()`. Unlike Three.js, a
 * cubic spline's tangents are divided by `factor`, as their slopes are per second, so the curve keeps its shape
 * (Three.js leaves them, so a scaled glTF cubic track bulges or flattens). A Bezier track's handles keep their shape.
 */
export function scaleTrack<T extends KeyframeTrack>(track: T, factor: number): T {
	if (!(factor > 0 && Number.isFinite(factor))) throw new RangeError(`ather3d: scaleTrack: factor must be a positive number, not ${factor}`);
	if (factor === 1) return track;
	const times = track.times.map((t) => t * factor);
	if (track.interpolation !== 'CUBICSPLINE') return { ...track, times };
	const stride = trackStride(track);
	const values = track.values.slice();
	for (let k = 0; k < track.times.length; k++)
		for (let c = 0; c < stride; c++) {
			values[k * 3 * stride + c] = values[k * 3 * stride + c]! / factor;
			values[(k * 3 + 2) * stride + c] = values[(k * 3 + 2) * stride + c]! / factor;
		}
	return { ...track, times, values };
}

/** `clip` with every key `seconds` later (earlier, when negative), and its duration as much longer (not below 0). */
export function shiftClip(clip: AnimationClip, seconds: number): AnimationClip {
	return { ...clip, duration: Math.max(0, clip.duration + seconds), tracks: clip.tracks.map((t) => shiftTrack(t, seconds)) };
}

/** `clip` played `factor` times as long (0.5: twice as fast), its duration with it (see `scaleTrack`). */
export function scaleClip(clip: AnimationClip, factor: number): AnimationClip {
	if (!(factor > 0 && Number.isFinite(factor))) throw new RangeError(`ather3d: scaleClip: factor must be a positive number, not ${factor}`);
	return { ...clip, duration: clip.duration * factor, tracks: clip.tracks.map((t) => scaleTrack(t, factor)) };
}
