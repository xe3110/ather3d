// Clips to and from JSON, in the format Three.js's AnimationClip.toJSON() writes and AnimationClip.parse() reads.
import type { MeshAttachment, SceneNode } from '../core/index.ts';
import { evaluateTrack, trackStride, type AnimationClip, type KeyframeTrack, type PropertyBindingTarget } from './index.ts';
import { booleanProperty, textProperty, type TextBindingTarget } from './discrete.ts';
import { bezierInterpolant } from './bezier.ts';
import { smoothTrack, type SmoothEnding } from './clip-tools.ts';

/** One track of a clip's JSON (Three.js `KeyframeTrack.toJSON()`). */
export interface AnimationTrackJSON {
	/** What it animates, as Three.js names it: `'Arm.quaternion'`, `'Face.morphTargetInfluences[2]'`, … */
	name: string;
	times: number[];
	/** Numbers; true/false for `'bool'` tracks; text for `'string'` ones. */
	values: (number | boolean | string)[];
	/** `'vector'`, `'quaternion'`, `'number'`, `'color'`, `'bool'` or `'string'`. */
	type: string;
	/**
	 * `2300` step, `2302` smooth, `2303` Bezier (with `settings`), `'CUBICSPLINE'` (an ather3d extension; Three.js has
	 * no code for it); absent: linear.
	 */
	interpolation?: number | 'CUBICSPLINE';
	/** A Bezier track's handles: `[time, value]` per key and component. */
	settings?: { inTangents: number[]; outTangents: number[] };
}

/** A clip's JSON (Three.js `AnimationClip.toJSON()`). */
export interface AnimationClipJSON {
	name: string;
	/** In seconds; negative: until the last key. */
	duration: number;
	tracks: AnimationTrackJSON[];
	/** `2500` normal, `2501` additive. */
	blendMode?: number;
	uuid?: string;
}

export interface SkippedJSONTrack {
	/** The track's index in the clip, or its name in the JSON. */
	readonly track: number | string;
	readonly reason: string;
}

export interface ClipToJSONOptions {
	/**
	 * Cubic-spline tracks: `'keep'` (default) writes them exactly, marked `'CUBICSPLINE'`, which `clipFromJSON` reads
	 * and Three.js can't. `'resample'` writes them as linear keys `fps` times a second, which Three.js reads too.
	 * Tracks with your own `Interpolant` are always written that way (JSON can't hold one).
	 */
	readonly cubic?: 'keep' | 'resample';
	/** Keys a second for `cubic: 'resample'` (default 30). */
	readonly fps?: number;
	/** A Three.js track name for a property track (such as `'Lamp.intensity'`); without one, property tracks are skipped. */
	readonly nameProperty?: (target: PropertyBindingTarget) => string | undefined;
}

const PATH_NAMES = { translation: 'position', rotation: 'quaternion', scale: 'scale', weights: 'morphTargetInfluences' } as const;
const PATH_TYPES = { translation: 'vector', rotation: 'quaternion', scale: 'vector', weights: 'number' } as const;
const RESERVED = /[[\].:/]/;
// Property tracks of a node that clipFromJSON (and Three.js) read back: visible, name, and one morph weight by index;
// and of its mesh: castShadow and receiveShadow.
const NODE_PROPERTY = /^(visible|name|morphTargetInfluences\[\d+\])$/;
const MESH_PROPERTY = /^(castShadow|receiveShadow)$/;

/** The first node called `name` under `root`, depth first, as Three.js's PropertyBinding.findNode looks it up. */
function findNode(root: SceneNode, name: string | undefined): SceneNode | null {
	if (name === undefined || name === '' || name === '.' || name === root.name) return root;
	for (const c of root.children) {
		if (c.name === name) return c;
		const found = findNode(c, name);
		if (found) return found;
	}
	return null;
}

/** `x` if it is `root` or a node under it, or the node under `root` whose mesh `x` is (found by identity, so that any owner object can be asked about). */
function holder(root: SceneNode, x: unknown, mesh: boolean): SceneNode | undefined {
	if (mesh ? root.attachment === x : root === x) return root;
	for (const c of root.children) {
		const h = holder(c, x, mesh);
		if (h) return h;
	}
	return undefined;
}

function isUnder(root: SceneNode, node: SceneNode): boolean {
	for (let n: SceneNode | null = node; n; n = n.parent) if (n === root) return true;
	return false;
}

/**
 * `clip` as JSON that Three.js's `AnimationClip.parse()` reads, and `clipFromJSON()`: node tracks are named by their
 * node's name under `root` (the root itself by an empty name), as Three.js names them. Tracks whose node has no name
 * Three.js could bind to (none, a reserved character in it, or another node of that name found first under
 * `root`), and property tracks without `nameProperty` (other than a node's `visible`, `name` and one morph weight,
 * and its mesh's `castShadow` and `receiveShadow`, which `clipFromJSON()` makes), are left out and listed in
 * `skipped`. True/false and text tracks are written as Three.js writes them (`true`/`false`, and the texts).
 */
export function clipToJSON(clip: AnimationClip, root: SceneNode, options: ClipToJSONOptions = {}): { json: AnimationClipJSON; skipped: SkippedJSONTrack[] } {
	const skipped: SkippedJSONTrack[] = [];
	const tracks: AnimationTrackJSON[] = [];
	clip.tracks.forEach((t, k) => {
		let name: string | undefined;
		let type: string;
		const own = t.path === 'property' ? t.target.owner : undefined;
		const prop = t.path === 'property' ? t.target.property : '';
		const holderNode = t.path !== 'property' ? undefined : NODE_PROPERTY.test(prop) ? holder(root, own, false) : MESH_PROPERTY.test(prop) ? holder(root, own, true) : undefined;
		if (t.path === 'property' && !holderNode) {
			name = options.nameProperty?.(t.target);
			if (!name) return void skipped.push({ track: k, reason: 'a property track needs a name from nameProperty' });
			type = 'strings' in t.target ? 'string' : t.target.discrete ? 'bool' : t.target.stride === 1 ? 'number' : 'vector';
		} else {
			const node = t.path === 'property' ? holderNode! : t.target;
			if (!isUnder(root, node)) return void skipped.push({ track: k, reason: `node "${node.name}" is not under the root` });
			const nodeName = node === root ? '' : node.name;
			if (node !== root && (!nodeName || RESERVED.test(nodeName)))
				return void skipped.push({ track: k, reason: nodeName ? `node "${nodeName}" has a character track names reserve ([ ] . : /)` : 'its node has no name' });
			if (findNode(root, nodeName) !== node) return void skipped.push({ track: k, reason: `another node called "${nodeName}" comes first under the root` });
			if (t.path === 'property') {
				name = `${nodeName}.${t.target.property}`;
				type = prop === 'name' ? 'string' : prop.startsWith('morph') ? 'number' : 'bool';
			} else {
				name = `${nodeName}.${PATH_NAMES[t.path]}`;
				type = PATH_TYPES[t.path];
			}
		}
		let times = Array.from(t.times);
		let values = Array.from(t.values);
		let interpolation: AnimationTrackJSON['interpolation'];
		const custom = typeof t.interpolation === 'object';
		if (t.interpolation === 'STEP') interpolation = 2300;
		else if (t.interpolation === 'CUBICSPLINE' || custom) {
			// JSON can't hold your own Interpolant, so its curve is always written as linear keys on it.
			if ((options.cubic === 'resample' || custom) && t.times.length > 0) {
				const fps = options.fps ?? 30;
				const start = t.times[0]!, end = t.times[t.times.length - 1]!;
				const count = Math.max(2, Math.ceil((end - start) * fps) + 1);
				const stride = trackStride(t);
				const out = new Float32Array(Math.max(stride, 4));
				times = [];
				values = [];
				for (let i = 0; i < count; i++) {
					const time = i === count - 1 ? end : start + i / fps;
					evaluateTrack(t, time, out);
					times.push(time);
					values.push(...out.subarray(0, stride));
				}
			} else interpolation = 'CUBICSPLINE';
		}
		const strings = t.path === 'property' && 'strings' in t.target ? (t.target as TextBindingTarget).strings : null;
		const out = strings ? values.map((v) => strings[Math.round(v)] ?? '') : type === 'bool' ? values.map((v) => v >= 0.5) : values;
		tracks.push({ name, times, values: out, type, ...(interpolation !== undefined ? { interpolation } : {}) });
	});
	return { json: { name: clip.name, duration: clip.duration, tracks, blendMode: clip.blendMode === 'additive' ? 2501 : 2500 }, skipped };
}

// Three.js's PropertyBinding.parseTrackName.
const WC = '[^\\[\\]\\.:\\/]';
const WCOD = '[^\\[\\]:\\/]';
const TRACK_RE = new RegExp(`^((?:${WC}+[\\/:])*)(${WCOD}+)?(?:\\.(${WC}+)(?:\\[(.+)\\])?)?\\.(${WC}+)(?:\\[(.+)\\])?$`);

/**
 * A clip from JSON that Three.js's `AnimationClip.toJSON()` or `clipToJSON()` wrote, bound to the nodes under `root`
 * by their names, as Three.js binds them. It reads node position, quaternion and scale, morph target weights (all
 * of them, or one by index), `visible` and `name`, and a mesh's `castShadow` and `receiveShadow`, with every
 * interpolation: step, linear, smooth (with `smoothEnding`), Bezier (r188 `InterpolateBezier`) and cubic splines. Tracks of materials, lights and textures need what `importThreeAnimations()` knows about an
 * imported scene; here they are skipped, and listed in `skipped` with the reason.
 */
export function clipFromJSON(json: AnimationClipJSON, root: SceneNode, options: { readonly smoothEnding?: SmoothEnding } = {}): { clip: AnimationClip; skipped: SkippedJSONTrack[] } {
	const skipped: SkippedJSONTrack[] = [];
	const tracks: KeyframeTrack[] = [];
	let end = 0;
	for (const t of json.tracks ?? []) {
		const skip = (reason: string): void => void skipped.push({ track: t.name, reason });
		const m = TRACK_RE.exec(t.name);
		if (!m) {
			skip('Three.js cannot parse this track name');
			continue;
		}
		let [nodeName, objectName, objectIndex, prop, index] = [m[2], m[3], m[4], m[5]!, m[6]];
		const dot = nodeName?.lastIndexOf('.') ?? -1;
		if (dot !== -1 && ['material', 'materials', 'bones', 'map'].includes(nodeName!.substring(dot + 1))) {
			objectName = nodeName!.substring(dot + 1);
			nodeName = nodeName!.substring(0, dot);
		}
		let node = findNode(root, nodeName);
		if (node && objectName === 'bones') node = objectIndex !== undefined ? findNode(node, objectIndex) : null;
		else if (objectName !== undefined) {
			skip(`"${objectName}" tracks need importThreeAnimations() and the scene it imported`);
			continue;
		}
		if (!node) {
			skip('no node of this name');
			continue;
		}
		const target = node;
		const times = Float32Array.from(t.times);
		if (t.type === 'string') {
			if (prop !== 'name' || index !== undefined) {
				skip(`text property "${prop}" needs importThreeAnimations() and the scene it imported`);
				continue;
			}
			const name = textProperty(target, 'name');
			tracks.push({ target: name, path: 'property', times, values: Float32Array.from(t.values, (v) => name.index(String(v))), interpolation: 'STEP' });
			if (times.length > 0) end = Math.max(end, times[times.length - 1]!);
			continue;
		}
		const values = Float32Array.from(t.values, (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : Number(v)));
		const mode = t.interpolation;
		const bool = t.type === 'bool';
		let interpolation: KeyframeTrack['interpolation'] = mode === 'CUBICSPLINE' ? 'CUBICSPLINE' : mode === 2300 || bool ? 'STEP' : 'LINEAR';
		// Bezier handles (without them, Three.js draws a Bezier track as a linear one).
		if (mode === 2303 && !bool && t.settings?.inTangents && t.settings.outTangents)
			try {
				interpolation = bezierInterpolant(times, values, t.settings.inTangents, t.settings.outTangents);
			} catch {
				skip('its Bezier handles need two numbers per key and component');
				continue;
			}
		let track: KeyframeTrack;
		if (prop === 'position' || prop === 'quaternion' || prop === 'scale') {
			if (index !== undefined) {
				skip('tracks of one component need importThreeAnimations()');
				continue;
			}
			track = { target, path: prop === 'position' ? 'translation' : prop === 'quaternion' ? 'rotation' : 'scale', times, values, interpolation };
		} else if (prop === 'morphTargetInfluences') {
			const weights = target.attachment?.kind === 'mesh' ? target.attachment.morphWeights : undefined;
			if (!weights) {
				skip('the node has no morph weights');
				continue;
			}
			if (index === undefined) track = { target, path: 'weights', times, values, interpolation };
			else {
				// By name (the targets' names, as Three.js's morphTargetDictionary), else by number.
				const named = (target.attachment as MeshAttachment).geometry?.value?.morphTargets?.findIndex((m) => m.name === index) ?? -1;
				const i = named >= 0 ? named : Number(index);
				if (!(Number.isInteger(i) && i >= 0 && i < weights.length)) {
					skip(`no morph target ${index}`);
					continue;
				}
				track = { target: { owner: target, property: `morphTargetInfluences[${i}]`, stride: 1, read: (o) => void (o[0] = weights[i]!), write: (v) => void (weights[i] = v[0]!) }, path: 'property', times, values, interpolation };
			}
		} else if (prop === 'visible') {
			track = { target: booleanProperty(target, 'visible'), path: 'property', times, values, interpolation: 'STEP' };
		} else if (MESH_PROPERTY.test(prop) && target.attachment?.kind === 'mesh') {
			track = { target: booleanProperty(target.attachment as { castShadow: boolean; receiveShadow: boolean }, prop as 'castShadow'), path: 'property', times, values, interpolation: 'STEP' };
		} else {
			skip(`"${prop}" needs importThreeAnimations() and the scene it imported`);
			continue;
		}
		// Three.js can't smooth rotations: it plays a smooth quaternion track as a linear one.
		if (mode === 2302 && t.type !== 'quaternion' && t.type !== 'bool') track = smoothTrack(track, options.smoothEnding);
		if (times.length > 0) end = Math.max(end, times[times.length - 1]!);
		tracks.push(track);
	}
	const clip: AnimationClip = {
		name: json.name,
		duration: json.duration >= 0 ? json.duration : end,
		tracks,
		...(json.blendMode === 2501 ? { blendMode: 'additive' as const } : {}),
	};
	return { clip, skipped };
}

/** One key of the old JSON format's hierarchy: a time and any of the bone's position, rotation and scale. */
export interface LegacyAnimationKey {
	time: number;
	pos?: number[];
	/** A quaternion, `[x, y, z, w]`. */
	rot?: number[];
	scl?: number[];
	/** The morph targets this key shows. */
	morphTargets?: string[];
	/** The one morph target this key shows. */
	morphTarget?: string;
}

/** A clip in Three.js's old JSON model format (what `AnimationClip.parseAnimation()` read, before Three.js removed it). */
export interface LegacyAnimationJSON {
	name?: string;
	fps?: number;
	/** In seconds; absent: until the last key. */
	length?: number;
	blendMode?: number;
	/** Per bone, in the order of the model's bones: its keys. */
	hierarchy?: ReadonlyArray<{ keys?: readonly LegacyAnimationKey[] }>;
}

/**
 * A clip of Three.js's old JSON model format, turned into the JSON `clipFromJSON()` reads (Three.js
 * `AnimationClip.parseAnimation()`, which Three.js has since removed). `bones` are the model's bones, in order (its
 * `bones` list, or names): hierarchy entry `h` animates `bones[h]`, which `clipFromJSON()` then finds by name under
 * its root. Entries whose keys list morph targets become one weight track per target: 1 at the keys that show
 * it, 0 at the others, on the mesh named `options.mesh` (default: `clipFromJSON()`'s root). Three.js's own code for
 * those threw (it read past the last key) and named the tracks `morphTargetInfluence`, which binds to nothing.
 */
export function clipJSONFromLegacy(animation: LegacyAnimationJSON, bones: ReadonlyArray<string | { readonly name?: string }>, options: { readonly mesh?: string } = {}): AnimationClipJSON {
	const tracks: AnimationTrackJSON[] = [];
	(animation.hierarchy ?? []).forEach((entry, h) => {
		const keys = entry.keys ?? [];
		if (keys.length === 0) return;
		if (keys[0]!.morphTargets) {
			const names = new Set(keys.flatMap((k) => k.morphTargets ?? []));
			for (const name of names)
				tracks.push({
					name: `${options.mesh ?? ''}.morphTargetInfluences[${name}]`,
					times: keys.map((k) => k.time),
					values: keys.map((k) => ((k.morphTarget ?? (k.morphTargets?.includes(name) ? name : undefined)) === name ? 1 : 0)),
					type: 'number',
				});
			return;
		}
		const bone = bones[h];
		const boneName = typeof bone === 'string' ? bone : bone?.name;
		if (boneName === undefined) return;
		for (const [key, prop, type] of [['pos', 'position', 'vector'], ['rot', 'quaternion', 'quaternion'], ['scl', 'scale', 'vector']] as const) {
			const withValue = keys.filter((k) => k[key] !== undefined);
			if (withValue.length > 0) tracks.push({ name: `${boneName}.${prop}`, times: withValue.map((k) => k.time), values: withValue.flatMap((k) => k[key]!), type });
		}
	});
	return { name: animation.name || 'default', duration: animation.length || -1, tracks, ...(animation.blendMode !== undefined ? { blendMode: animation.blendMode } : {}) };
}
