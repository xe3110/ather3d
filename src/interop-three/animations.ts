// Three.js AnimationClips → ather3d clips, bound to the nodes, materials and lights importThreeScene made.
import type { CameraAttachment, LightAttachment, MaterialData, OrthographicView, SceneNode } from '../core/index.ts';
import {
	bezierInterpolant,
	booleanProperty,
	smoothTrack,
	textProperty,
	trackStride,
	type AnimationClip,
	type Interpolant,
	type InterpolationMode,
	type KeyframeTrack,
	type NodeTrackPath,
	type PropertyBindingTarget,
	type SmoothEnding,
	type TextBindingTarget,
} from '../animation/index.ts';
import { imports, type ImportRecord } from './imported.ts';
import { threeFovRad, type ThreeAnimationClipLike, type ThreeInterpolantFactory, type ThreeKeyframeTrackLike, type ThreeMaterialLike, type ThreeObject3DLike, type ThreeTextureLike, type ThreeTextureState } from './index.ts';

export interface ImportThreeAnimationsOptions {
	/** The Three.js object the tracks name nodes from (Three.js `mixer.clipAction(clip, root)`); default the imported root. */
	readonly root?: ThreeObject3DLike;
	/**
	 * How tracks with Three.js's smooth interpolation (`InterpolateSmooth`) start and end; see `smoothTrack()`.
	 * Three.js changes this as a clip plays (flat for one pass, wrapping while it loops): pick the one that fits
	 * how you play the clip. Default `'zero-slope'`.
	 */
	readonly smoothEnding?: SmoothEnding;
}

export interface SkippedThreeTrack {
	readonly clip: string;
	readonly track: string;
	readonly reason: string;
}

export interface ImportedThreeAnimations {
	readonly clips: AnimationClip[];
	/** Tracks with nothing to animate here, and why (Three.js warns about the ones it can't bind either). */
	readonly skipped: SkippedThreeTrack[];
	/**
	 * Tracks of properties that change nothing ather3d draws (a mesh's `renderOrder`, a material's `wireframe`, a
	 * text field of your own…). They play anyway, onto the Three.js object itself, as they would in Three.js, for
	 * your code to read.
	 */
	readonly onThreeObjects: { readonly clip: string; readonly track: string }[];
}

// Three.js's PropertyBinding.parseTrackName, character for character.
const WC = '[^\\[\\]\\.:\\/]';
const WCOD = '[^\\[\\]:\\/]';
const TRACK_RE = new RegExp(`^((?:${WC}+[\\/:])*)(${WCOD}+)?(?:\\.(${WC}+)(?:\\[(.+)\\])?)?\\.(${WC}+)(?:\\[(.+)\\])?$`);
const OBJECT_NAMES = ['material', 'materials', 'bones', 'map'];
const UNSAFE = ['__proto__', 'constructor', 'prototype'];

interface ParsedTrackName {
	nodeName: string | undefined;
	objectName: string | undefined;
	objectIndex: string | undefined;
	propertyName: string;
	propertyIndex: string | undefined;
}

function parseTrackName(name: string): ParsedTrackName | null {
	const m = TRACK_RE.exec(name);
	if (!m) return null;
	const r: ParsedTrackName = { nodeName: m[2], objectName: m[3], objectIndex: m[4], propertyName: m[5]!, propertyIndex: m[6] };
	const dot = r.nodeName?.lastIndexOf('.') ?? -1;
	if (dot !== -1 && OBJECT_NAMES.includes(r.nodeName!.substring(dot + 1))) {
		r.objectName = r.nodeName!.substring(dot + 1);
		r.nodeName = r.nodeName!.substring(0, dot);
	}
	return r;
}

// Three.js's PropertyBinding.findNode.
function findNode(root: ThreeObject3DLike, name: string | undefined): ThreeObject3DLike | null {
	if (name === undefined || name === '' || name === '.' || name === root.name || name === root.uuid) return root;
	const bone = root.skeleton?.bones.find((b) => b.name === name);
	if (bone) return bone;
	const search = (children: readonly ThreeObject3DLike[]): ThreeObject3DLike | null => {
		for (const c of children) {
			if (c.name === name || c.uuid === name) return c;
			const found = search(c.children);
			if (found) return found;
		}
		return null;
	};
	return search(root.children);
}

function interpolationOf(track: ThreeKeyframeTrackLike): number | 'cubic' | 'custom' {
	const make = track.createInterpolant;
	if (make?.isInterpolantFactoryMethodGLTFCubicSpline) return 'cubic';
	const mode = track.getInterpolation ? track.getInterpolation() : track.interpolation;
	if (mode !== undefined) return mode;
	if (track.getInterpolation && typeof make === 'function') return 'custom';
	const type = track.ValueTypeName ?? track.type;
	return type === 'bool' || type === 'string' ? 2300 : 2301;
}

/**
 * A track's own Three.js interpolant as an ather3d one. It is made over the keys the clip holds, so a cut
 * (`subclip()`) or additive copy (`makeClipAdditive()`) of the clip gets one over its own keys.
 */
function threeInterpolant(src: ThreeKeyframeTrackLike, make: ThreeInterpolantFactory, perKey: number): Interpolant {
	const made = new WeakMap<KeyframeTrack, { evaluate(time: number): ArrayLike<number> }>();
	return {
		name: 'three.js',
		valuesPerKey: perKey,
		interpolate(track, _i, time, out) {
			let it = made.get(track);
			if (!it) {
				const keys = Object.create(src as object, { times: { value: track.times }, values: { value: track.values } }) as ThreeKeyframeTrackLike;
				made.set(track, (it = make.call(keys, new Float32Array(out.length))));
			}
			const r = it.evaluate(time);
			for (let c = 0, s = trackStride(track); c < s; c++) out[c] = r[c]!;
		},
	};
}

/** Per material, the emissive color and intensity Three.js keeps apart and ather3d multiplies into `emissiveFactor`. */
const emissiveStates = new WeakMap<MaterialData, { color: [number, number, number]; intensity: number }>();

function emissiveState(data: MaterialData, src: ThreeMaterialLike) {
	let state = emissiveStates.get(data);
	if (!state) {
		const e = src.emissive;
		state = { color: [e?.r ?? 0, e?.g ?? 0, e?.b ?? 0], intensity: src.emissiveIntensity ?? 1 };
		emissiveStates.set(data, state);
	}
	return state;
}

function target(owner: object, property: string, stride: number, read: (out: Float32Array) => void, write: (v: Float32Array) => void): PropertyBindingTarget {
	return { owner, property, stride, read, write };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Three.js material scalars that import under a name of their own (the rest keep theirs). */
const MATERIAL_SCALARS: Readonly<Record<string, string>> = {
	roughness: 'roughness',
	metalness: 'metallic',
	aoMapIntensity: 'occlusionStrength',
	specularIntensity: 'specularFactor',
	reflectivity: 'envMapReflectivity',
	refractionRatio: 'envMapRefractionRatio',
	alphaTest: 'alphaCutoff',
};
const SAME_NAME = [
	'anisotropy', 'anisotropyRotation', 'attenuationDistance', 'bumpScale', 'clearcoat', 'clearcoatRoughness', 'dispersion',
	'displacementBias', 'displacementScale', 'envMapIntensity', 'ior', 'iridescence', 'iridescenceIOR', 'lightMapIntensity',
	'sheen', 'sheenRoughness', 'shininess', 'thickness', 'transmission',
];
const MATERIAL_COLORS: Readonly<Record<string, string>> = { specular: 'specularColor', sheenColor: 'sheenColor', attenuationColor: 'attenuationColor' };

function materialTarget(data: MaterialData, src: ThreeMaterialLike, prop: string): PropertyBindingTarget | string {
	const m = data as Mutable<MaterialData> & Record<string, unknown>;
	if (prop === 'color')
		return target(data, 'baseColor', 3, (o) => o.set(m.baseColor.slice(0, 3)), (v) => {
			const c = m.baseColor as unknown as number[];
			c[0] = v[0]!, c[1] = v[1]!, c[2] = v[2]!;
		});
	if (prop === 'opacity')
		return target(data, 'opacity', 1, (o) => (o[0] = m.baseColor[3]), (v) => ((m.baseColor as unknown as number[])[3] = v[0]!));
	if (prop === 'emissive' || prop === 'emissiveIntensity') {
		const state = emissiveState(data, src);
		const apply = (): void => {
			const k = state.intensity;
			m.emissiveFactor = [state.color[0] * k, state.color[1] * k, state.color[2] * k];
		};
		return prop === 'emissive'
			? target(data, 'emissive', 3, (o) => o.set(state.color), (v) => ((state.color = [v[0]!, v[1]!, v[2]!]), apply()))
			: target(data, 'emissiveIntensity', 1, (o) => (o[0] = state.intensity), (v) => ((state.intensity = v[0]!), apply()));
	}
	const scalar = MATERIAL_SCALARS[prop] ?? (SAME_NAME.includes(prop) ? prop : undefined);
	if (scalar)
		return target(data, scalar, 1, (o) => (o[0] = (m[scalar] as number | undefined) ?? 0), (v) => (m[scalar] = v[0]!));
	const color = MATERIAL_COLORS[prop];
	if (color)
		return target(data, color, 3, (o) => o.set((m[color] as number[] | undefined) ?? [0, 0, 0]), (v) => (m[color] = [v[0]!, v[1]!, v[2]!]));
	if (prop === 'depthTest' || prop === 'depthWrite' || prop === 'visible') {
		// Unset means the default: depthTest and visible are on; depthWrite is on unless the material blends.
		const on = (): boolean => m[prop] ?? (prop !== 'depthWrite' || m.alphaMode !== 'blend');
		return flag(data, prop, on, (b) => (m[prop] = b));
	}
	if (prop === 'transparent') {
		// Three.js blends a transparent material; otherwise it cuts out with alphaTest, or is opaque.
		return flag(data, prop, () => m.alphaMode === 'blend', (b) => (m.alphaMode = b ? 'blend' : (m.alphaCutoff ?? 0) > 0 ? 'mask' : 'opaque'));
	}
	return `material property "${prop}" has no ather3d counterpart`;
}

/** A true/false target: 1 for true, 0 for false; the mixer never blends it halfway. */
function flag(owner: object, property: string, get: () => boolean, set: (on: boolean) => void): PropertyBindingTarget {
	return { owner, property, stride: 1, discrete: true, read: (o) => void (o[0] = get() ? 1 : 0), write: (v) => set(v[0]! >= 0.5) };
}

function lightTarget(light: LightAttachment, prop: string): PropertyBindingTarget | string {
	const l = light as unknown as Record<string, unknown>;
	const scalar = (key: string, scale = 1) =>
		target(light, key, 1, (o) => (o[0] = ((l[key] as number | undefined) ?? 0) / scale), (v) => (l[key] = v[0]! * scale));
	const color = (key: string) =>
		target(light, key, 3, (o) => o.set(l[key] as number[]), (v) => (l[key] = [v[0]!, v[1]!, v[2]!]));
	const ambient = light.kind === 'ambient-light' || light.kind === 'hemisphere-light';
	switch (prop) {
		case 'intensity':
			// The importer divides ambient and hemisphere light by π, as Three.js's shaders do.
			return scalar('intensity', ambient ? 1 / Math.PI : 1);
		case 'color':
			return light.kind === 'light-probe' ? 'light probes have no color' : color(light.kind === 'hemisphere-light' ? 'skyColor' : 'color');
		case 'groundColor':
			return light.kind === 'hemisphere-light' ? color('groundColor') : 'only hemisphere lights have a ground color';
		case 'distance':
			return 'range' in light ? scalar('range') : `${light.kind} has no distance`;
		case 'angle':
		case 'penumbra':
		case 'decay':
			return prop in light ? scalar(prop) : `${light.kind} has no ${prop}`;
		case 'castShadow':
			return light.kind === 'directional-light' || light.kind === 'point-light' || light.kind === 'spot-light'
				? flag(light, prop, () => !!l[prop], (b) => (l[prop] = b))
				: `${light.kind} casts no shadow`;
		default:
			return `light property "${prop}" has no ather3d counterpart`;
	}
}

const NODE_PATHS: Readonly<Record<string, NodeTrackPath>> = { position: 'translation', quaternion: 'rotation', scale: 'scale' };

/** A vector or color component by Three.js's name for it (`x`…`w`, `r`…`b`) or number. */
function componentIndex(name: string, stride: number): number {
	const named = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2 }[name];
	const i = named ?? Number(name);
	return Number.isInteger(i) && i >= 0 && i < stride ? i : -1;
}

/** One component of `whole`: a track such as `'Box.position[x]'`. */
function componentTarget(whole: PropertyBindingTarget, index: number, label: string): PropertyBindingTarget {
	const all = new Float32Array(whole.stride);
	return target(whole.owner, `${whole.property}[${label}]`, 1, (o) => {
		whole.read(all);
		o[0] = all[index]!;
	}, (v) => {
		whole.read(all);
		all[index] = v[0]!;
		whole.write(all);
	});
}

/** A node's transform as a property target, for tracks of one of its components. */
function nodeVectorTarget(node: SceneNode, path: NodeTrackPath): PropertyBindingTarget | null {
	if (path === 'translation') return target(node, 'position', 3, (o) => o.set(node.position), (v) => void node.setPosition(v[0]!, v[1]!, v[2]!));
	if (path === 'scale') return target(node, 'scale', 3, (o) => o.set(node.scale), (v) => void node.setScale(v[0]!, v[1]!, v[2]!));
	if (path === 'rotation') return target(node, 'quaternion', 4, (o) => o.set(node.quaternion), (v) => void node.setQuaternion(v[0]!, v[1]!, v[2]!, v[3]!));
	return null;
}

/** Three.js's Quaternion.setFromEuler, for all six orders. */
function eulerToQuat(x: number, y: number, z: number, order: string): [number, number, number, number] {
	const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2), s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
	switch (order) {
		case 'YXZ': return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3];
		case 'ZXY': return [s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
		case 'ZYX': return [s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3];
		case 'YZX': return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
		case 'XZY': return [s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3];
		default: return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
	}
}

/** Three.js's Euler.setFromQuaternion (through the rotation matrix, as it does), for all six orders. */
function quatToEuler(q: ArrayLike<number>, order: string): [number, number, number] {
	const [x, y, z, w] = [q[0]!, q[1]!, q[2]!, q[3]!];
	const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - w * z), m13 = 2 * (x * z + w * y);
	const m21 = 2 * (x * y + w * z), m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - w * x);
	const m31 = 2 * (x * z - w * y), m32 = 2 * (y * z + w * x), m33 = 1 - 2 * (x * x + y * y);
	const cl = (v: number) => Math.min(1, Math.max(-1, v));
	const near1 = (v: number) => Math.abs(v) < 0.9999999;
	switch (order) {
		case 'YXZ': { const a = Math.asin(-cl(m23)); return near1(m23) ? [a, Math.atan2(m13, m33), Math.atan2(m21, m22)] : [a, Math.atan2(-m31, m11), 0]; }
		case 'ZXY': { const a = Math.asin(cl(m32)); return near1(m32) ? [a, Math.atan2(-m31, m33), Math.atan2(-m12, m22)] : [a, 0, Math.atan2(m21, m11)]; }
		case 'ZYX': { const b = Math.asin(-cl(m31)); return near1(m31) ? [Math.atan2(m32, m33), b, Math.atan2(m21, m11)] : [0, b, Math.atan2(-m12, m22)]; }
		case 'YZX': { const c = Math.asin(cl(m21)); return near1(m21) ? [Math.atan2(-m23, m22), Math.atan2(-m31, m11), c] : [0, Math.atan2(m13, m33), c]; }
		case 'XZY': { const c = Math.asin(-cl(m12)); return near1(m12) ? [Math.atan2(m32, m22), Math.atan2(m13, m11), c] : [Math.atan2(-m23, m33), 0, c]; }
		default: { const b = Math.asin(cl(m13)); return near1(m13) ? [Math.atan2(-m23, m33), b, Math.atan2(-m12, m11)] : [Math.atan2(m32, m22), b, 0]; }
	}
}

/** Per texture, the values its UV transform is built from (Three.js keeps them on the texture). */
const textureStates = new WeakMap<ThreeTextureLike, ThreeTextureState>();
/** Per camera, Three.js's fov and zoom, which ather3d folds into one field of view. */
const cameraStates = new WeakMap<object, { fov: number; zoom: number }>();

type Bound = ({ path: NodeTrackPath; target?: undefined } | { path?: undefined; target: PropertyBindingTarget }) & { onThree?: boolean };

/** The camera's Three.js box, in the form the renderer reads (a camera made by `importThreeCamera` has one). */
function orthoBox(att: CameraAttachment): { left: number; right: number; top: number; bottom: number; zoom: number } {
	const o = att.ortho as OrthographicView | undefined;
	return o && 'left' in o ? { left: o.left, right: o.right, top: o.top, bottom: o.bottom, zoom: o.zoom ?? 1 } : { left: -1, right: 1, top: 1, bottom: -1, zoom: 1 };
}

/**
 * A property of the Three.js object itself, for a track of something ather3d doesn't draw: played onto it, as
 * Three.js would. Numbers, true/false, text, and vectors and colors (with `fromArray` and `toArray`).
 */
function threeTarget(owner: object, prop: string): PropertyBindingTarget | string {
	const o = owner as Record<string, unknown>;
	if (!(prop in o)) return 'the Three.js object has no such property';
	const v = o[prop];
	if (typeof v === 'boolean') return booleanProperty(o as Record<string, boolean>, prop);
	if (typeof v === 'string') return textProperty(o as Record<string, string>, prop);
	if (typeof v === 'number') return target(owner, prop, 1, (out) => (out[0] = o[prop] as number), (x) => (o[prop] = x[0]!));
	const vec = v as { toArray?: () => number[]; fromArray?: (a: ArrayLike<number>) => unknown } | null;
	if (typeof vec?.toArray === 'function' && typeof vec.fromArray === 'function') {
		const stride = vec.toArray().length;
		return target(owner, prop, stride, (out) => out.set(vec.toArray!().slice(0, stride)), (x) => void vec.fromArray!(x));
	}
	return 'its Three.js value is no number, true/false, text or vector';
}

/** What a track binds to here, as Three.js's PropertyBinding would bind it, or why it can't. */
function bindTrack(
	record: ImportRecord,
	obj: ThreeObject3DLike,
	material: ThreeMaterialLike | undefined,
	texture: ThreeTextureLike | undefined,
	prop: string,
	index: string | undefined,
	type: string | undefined,
): Bound | string {
	const bool = type === 'bool', text = type === 'string';
	// Played onto the Three.js object (or its material or texture), when ather3d has nothing to change for it.
	const onThree = (owner: object, why: string): Bound | string => {
		const t = threeTarget(owner, prop);
		return typeof t === 'string' ? `${why}, and ${t}` : { target: t, onThree: true };
	};
	const whole = ((): Bound | string => {
		if (texture) {
			if (!record.textures.has(texture)) return 'this texture was not imported';
			let st = textureStates.get(texture);
			if (!st) {
				st = { offset: [texture.offset?.x ?? 0, texture.offset?.y ?? 0], repeat: [texture.repeat?.x ?? 1, texture.repeat?.y ?? 1], center: [texture.center?.x ?? 0, texture.center?.y ?? 0], rotation: texture.rotation ?? 0 };
				textureStates.set(texture, st);
			}
			const state = st;
			if (prop === 'rotation') return { target: target(texture, 'rotation', 1, (o) => (o[0] = state.rotation), (v) => ((state.rotation = v[0]!), record.retexture(texture, state))) };
			if (prop === 'offset' || prop === 'repeat' || prop === 'center')
				return { target: target(texture, prop, 2, (o) => o.set(state[prop]), (v) => ((state[prop] = [v[0]!, v[1]!]), record.retexture(texture, state))) };
			return onThree(texture, `texture property "${prop}" has no ather3d counterpart`);
		}
		if (material) {
			const handle = record.materials.get(material);
			// One ather3d doesn't draw (as an old multi-material's): played onto the Three.js material.
			if (!handle) return onThree(material, 'this material was not imported');
			const m = materialTarget(handle.value, material, prop);
			return typeof m === 'string' ? onThree(material, m) : { target: m };
		}
		const node = record.nodes.get(obj);
		if (!node) return 'this object was not imported';
		if (prop === 'visible') return { target: booleanProperty(node, 'visible') };
		if (prop === 'name' && text) return { target: textProperty(node, 'name') };
		const att = node.attachment;
		if ((prop === 'castShadow' || prop === 'receiveShadow') && att?.kind === 'mesh') {
			const a = att as { castShadow: boolean; receiveShadow: boolean };
			return { target: flag(att, prop, () => a[prop], (b) => (a[prop] = b)) };
		}
		if (bool || text) {
			if (att && att.kind !== 'mesh' && att.kind !== 'camera') {
				const l = lightTarget(att, prop);
				if (typeof l !== 'string') return { target: l };
			}
			return onThree(obj, `${bool ? 'true/false' : 'text'} property "${prop}" has no ather3d counterpart`);
		}
		if (prop === 'morphTargetInfluences') {
			const weights = att?.kind === 'mesh' ? att.morphWeights : undefined;
			if (!weights) return 'the object has no morph targets';
			if (index === undefined) return { path: 'weights' };
			const i = obj.morphTargetDictionary?.[index] ?? Number(index);
			return Number.isInteger(i) && i >= 0 && i < weights.length
				? { target: target(node, `morphTargetInfluences[${i}]`, 1, (o) => (o[0] = weights[i]!), (v) => (weights[i] = v[0]!)) }
				: 'no morph target of this name';
		}
		if (NODE_PATHS[prop]) return { path: NODE_PATHS[prop] };
		if (prop === 'rotation') {
			// Euler angles: Three.js interpolates the three angles, then turns them into the rotation.
			const order = obj.rotation?.order ?? 'XYZ';
			return { target: target(node, 'rotation', 3, (o) => o.set(quatToEuler(node.quaternion, order)), (v) => void node.setQuaternion(...eulerToQuat(v[0]!, v[1]!, v[2]!, order))) };
		}
		if (att?.kind === 'camera') {
			const cam = att as Mutable<CameraAttachment>;
			if (prop === 'near' || prop === 'far') return { target: target(att, prop, 1, (o) => (o[0] = cam[prop]), (v) => (cam[prop] = v[0]!)) };
			if (cam.ortho) {
				// The box and zoom, as Three.js's updateProjectionMatrix() reads them.
				if (prop === 'left' || prop === 'right' || prop === 'top' || prop === 'bottom' || prop === 'zoom')
					return { target: target(att, prop, 1, (o) => (o[0] = orthoBox(cam)[prop]), (v) => (cam.ortho = { ...orthoBox(cam), [prop]: v[0]! })) };
			} else {
				let st = cameraStates.get(att);
				if (!st) cameraStates.set(att, (st = { fov: obj.fov ?? 50, zoom: obj.zoom ?? 1 }));
				const state = st;
				if (prop === 'fov' || prop === 'zoom')
					return { target: target(att, prop, 1, (o) => (o[0] = state[prop]), (v) => ((state[prop] = v[0]!), (cam.fovRad = threeFovRad(state.fov, state.zoom)))) };
			}
			return onThree(obj, `camera property "${prop}" has no ather3d counterpart`);
		}
		if (att && att.kind !== 'mesh') {
			const l = lightTarget(att, prop);
			return typeof l !== 'string' ? { target: l } : l.endsWith('counterpart') ? onThree(obj, l) : l;
		}
		return onThree(obj, `"${prop}" has no ather3d counterpart`);
	})();
	if (typeof whole === 'string' || index === undefined || prop === 'morphTargetInfluences') return whole;
	// One component, as 'Box.position[x]' or 'Lamp.color[r]'.
	const vec = whole.target ?? nodeVectorTarget(record.nodes.get(obj)!, whole.path);
	if (!vec) return `"${prop}" has no components`;
	const c = componentIndex(index, vec.stride);
	return c < 0 ? `"${prop}" has no component "${index}"` : { target: componentTarget(vec, c, index), ...(whole.onThree ? { onThree: true } : {}) };
}

/**
 * The animation clips of a scene `importThreeScene()` brought in, as ather3d clips bound to what it made: play
 * them with an `AnimationMixer`. By default the clips are the Three.js root's `animations` (where Three.js's
 * loaders put them). Tracks name their targets as in Three.js (`'Arm.quaternion'`, `'.bones[Hip].position'`,
 * `'Face.morphTargetInfluences[smile]'`, `'Lamp.material.emissiveIntensity'`, …) and resolve the same way.
 *
 * Imported: node position, quaternion, Euler `rotation` (in the object's rotation order; Three.js r188 itself plays
 * these wrongly, as `Euler.fromArray` ignores the mixer's offset), scale and `visible`; morph target weights, all at
 * once or one at a time (by index or name); material colors, opacity, emissive color and intensity and the other
 * numeric properties the importer brings in; texture offset, repeat, center and rotation (the texture's UV
 * transform is rebuilt as Three.js's `updateMatrix()` builds it, on every material using it, even with
 * `matrixAutoUpdate` off, where Three.js would ignore the change); perspective camera fov, zoom, near and far;
 * light intensity, color, ground color, distance, angle, penumbra and decay; and one component of any of these
 * (`'Arm.position[x]'`, `'Lamp.color[r]'`). Additive clips stay additive, and every interpolation keeps its exact
 * curve: step, linear, glTF cubic splines, Three.js's smooth one (see `smoothEnding`), Bezier handles (r188
 * `InterpolateBezier`) and a track's own interpolant (its `createInterpolant`, which the clip calls for each value).
 *
 * True/false and text tracks step, and blend as Three.js blends them (the action with the most weight sets them).
 * Imported: `visible`, a mesh's `castShadow` and `receiveShadow`, a light's `castShadow`, a material's
 * `visible`, `transparent`, `depthTest` and `depthWrite`, and a node's `name`. Orthographic cameras import with
 * their box: their `left`, `right`, `top`, `bottom`, `zoom`, `near` and `far` animate too.
 *
 * A track of anything else the Three.js object has (a number, true/false, text, vector or color that ather3d
 * doesn't draw, such as `renderOrder` or a material's `wireframe`) plays onto that Three.js object, as it would in
 * Three.js, and is listed in `onThreeObjects`. Tracks with nothing to bind to are listed in `skipped`, with why.
 */
export function importThreeAnimations(
	imported: SceneNode,
	clips?: readonly ThreeAnimationClipLike[],
	options: ImportThreeAnimationsOptions = {},
): ImportedThreeAnimations {
	const record = imports.get(imported);
	if (!record) throw new Error('ather3d/interop-three: importThreeAnimations needs a node returned by importThreeScene');
	const root = options.root ?? record.threeRoot;
	const ending = options.smoothEnding ?? 'zero-slope';
	const skipped: SkippedThreeTrack[] = [];
	const onThreeObjects: { clip: string; track: string }[] = [];
	const out: AnimationClip[] = [];
	for (const clip of clips ?? record.threeRoot.animations ?? []) {
		const tracks: KeyframeTrack[] = [];
		let end = 0;
		for (const t of clip.tracks) {
			const skip = (reason: string): void => void skipped.push({ clip: clip.name, track: t.name, reason });
			const parsed = parseTrackName(t.name);
			if (!parsed) {
				skip('Three.js cannot parse this track name');
				continue;
			}
			const { objectName, propertyName, propertyIndex } = parsed;
			let objectIndex: string | undefined = parsed.objectIndex;
			if ([objectName, objectIndex, propertyName, propertyIndex].some((k) => k !== undefined && UNSAFE.includes(k))) {
				skip('Three.js refuses to bind this property');
				continue;
			}
			let obj = findNode(root, parsed.nodeName);
			if (!obj) {
				skip('no object of this name');
				continue;
			}
			let material: ThreeMaterialLike | undefined;
			let texture: ThreeTextureLike | undefined;
			if (objectName === 'bones') {
				obj = obj.skeleton?.bones.find((b) => b.name === objectIndex) ?? (objectIndex !== undefined ? obj.skeleton?.bones[Number(objectIndex)] : undefined) ?? null;
				objectIndex = undefined;
				if (!obj) {
					skip('no bone of this name');
					continue;
				}
			} else if (objectName === 'material') {
				const mats = obj.material;
				material = Array.isArray(mats) ? (objectIndex !== undefined ? mats[Number(objectIndex)] : undefined) : objectIndex === undefined ? mats : undefined;
				if (!material) {
					skip('no material there');
					continue;
				}
			} else if (objectName === 'materials') {
				// The old multi-material: `material.materials`, by index (Three.js still binds it).
				const list = (obj.material as { materials?: readonly ThreeMaterialLike[] } | undefined)?.materials;
				material = objectIndex !== undefined ? list?.[Number(objectIndex)] : undefined;
				if (!material) {
					skip(list ? 'no material there' : 'the object has no material.materials list');
					continue;
				}
			} else if (objectName === 'map') {
				// As Three.js: the object's own map, else its material's.
				const mats = obj.material;
				const single = Array.isArray(mats) ? undefined : (mats as ThreeMaterialLike | undefined);
				texture = (obj as { map?: ThreeTextureLike | null }).map ?? single?.map ?? undefined;
				if (!texture) {
					skip('no texture there');
					continue;
				}
			} else if (objectName !== undefined) {
				skip(`"${objectName}" objects are not supported`);
				continue;
			}
			const type = t.ValueTypeName ?? t.type;
			const bound = bindTrack(record, obj, material, texture, propertyName, propertyIndex, type);
			if (typeof bound === 'string') {
				skip(bound);
				continue;
			}
			const { path, target: boundTarget } = bound;
			if (bound.onThree) onThreeObjects.push({ clip: clip.name, track: t.name });
			const node = boundTarget ? undefined : record.nodes.get(obj)!;
			const times = Float32Array.from(t.times);
			// Text keys become indices into the property's table of texts.
			const text = boundTarget && 'index' in boundTarget ? (boundTarget as TextBindingTarget) : null;
			const values = Float32Array.from(t.values, (v) => (text ? text.index(String(v)) : typeof v === 'boolean' ? (v ? 1 : 0) : Number(v)));
			const discrete = type === 'bool' || type === 'string' || !!boundTarget?.discrete;
			const mode = interpolationOf(t);
			// True/false and text tracks only ever step, as in Three.js.
			let interpolation: InterpolationMode = mode === 'cubic' ? 'CUBICSPLINE' : mode === 2300 || discrete ? 'STEP' : 'LINEAR';
			// Bezier handles (without them, Three.js draws a Bezier track as a linear one).
			if (!discrete && mode === 2303 && t.settings?.inTangents && t.settings.outTangents)
				try {
					interpolation = bezierInterpolant(times, values, t.settings.inTangents, t.settings.outTangents);
				} catch {
					skip('its Bezier handles need two numbers per key and component');
					continue;
				}
			let track: KeyframeTrack = boundTarget
				? { target: boundTarget, path: 'property', times, values, interpolation }
				: { target: node!, path: path!, times, values, interpolation };
			if (!discrete && mode === 'custom') {
				// The track's own interpolant, which may keep more than one value a key.
				const perKey = Math.max(1, Math.round(values.length / Math.max(1, times.length * trackStride(track))));
				track = { ...track, interpolation: threeInterpolant(t, t.createInterpolant as ThreeInterpolantFactory, perKey) };
			}
			// Three.js can't smooth rotations: it plays a smooth quaternion track as a linear one.
			if (mode === 2302 && path !== 'rotation' && !discrete && type !== 'quaternion') track = smoothTrack(track, ending);
			if (times.length > 0) end = Math.max(end, times[times.length - 1]!);
			tracks.push(track);
		}
		out.push({
			name: clip.name,
			// A negative duration means "until the last key", as in Three.js.
			duration: clip.duration !== undefined && clip.duration >= 0 ? clip.duration : end,
			tracks,
			...(clip.blendMode === 2501 ? { blendMode: 'additive' as const } : {}),
		});
	}
	return { clips: out, skipped, onThreeObjects };
}
