// The demo routes' people: scanned-looking avatars with real faces, hands and clothes, in one skin each, and
// motion-captured clips that fit all of them (assets/people/, made by scripts/bake-people.mjs from Microsoft Rocketbox).
import { SceneGraph, SceneNode, skinMaterial, unlitMaterial, type SkeletonData } from '../src/core/index.ts';
import { embody, shiftTrack, smoothTrack, subclip, type AnimationClip, type Embodiment, type KeyframeTrack } from '../src/animation/index.ts';
import { loadGLB } from '../src/gltf/index.ts';
import { uploadTexture } from '../src/renderer/index.ts';
import { asset } from './place.ts';
import type { Stage } from './stage.ts';

export type Joints = Record<string, SceneNode>;
export interface Person {
	readonly root: SceneNode;
	readonly joints: Joints;
	readonly skin: SkeletonData;
	readonly meshes: SceneNode[];
	/** What makes the clips they play their own. */
	readonly body: Embodiment;
	remove(): void;
}

export const PEOPLE = ['f14', 'm08', 'f09', 'm06', 'f17', 'm12'] as const;
/** How far down the upper lids are, in radians: at rest (the avatars were made with theirs wide open), and shut. */
const LID = { f: 0.05, m: 0.02 }, SHUT = { f: 0.56, m: 0.49 };
/** The radius of an eyeball, in metres. */
const EYE = { f: 0.0155, m: 0.0178 };
const files = new Map<string, Promise<ArrayBuffer>>();
/** A person's or the motions' file, fetched once. */
export const peopleFile = (id: string): Promise<ArrayBuffer> => files.get(id) ?? files.set(id, asset(`people/${id}.glb`)).get(id)!;

const byName = (nodes: readonly SceneNode[]): Joints => Object.fromEntries(nodes.map((n) => [n.name, n]));

/** A soft spot of sky, as an eye mirrors it: a square facing +Z, 1 across. */
function spark(stage: Stage): Pick<Extract<SceneNode['attachment'], { kind: 'mesh' }>, 'geometry' | 'material'> {
	const N = 32, data = new Uint8Array(N * N * 4).fill(255);
	for (let i = 0; i < N * N; i++) {
		const x = ((i % N) + 0.5) / N - 0.5, y = (Math.floor(i / N) + 0.5) / N - 0.5, r = (Math.abs(x * 2) ** 3 + Math.abs(y * 2.4) ** 3) ** (1 / 3);
		data[i * 4 + 3] = 200 * Math.min(1, Math.max(0, (0.95 - r) / 0.55));
	}
	const texture = uploadTexture(stage.scene, stage.renderer, 'Spark', { width: N, height: N, format: 'rgba8unorm-srgb', data });
	stage.keep(() => texture.release());
	return {
		geometry: stage.geometry('Spark', { positions: new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), indices: new Uint16Array([0, 1, 2, 0, 2, 3]), bounds: { min: [-0.5, -0.5, 0], max: [0.5, 0.5, 0] } }),
		material: stage.material('Spark', unlitMaterial({ baseColor: [0.86, 0.92, 1, 1], baseColorTexture: texture, alphaMode: 'blend' })),
	};
}

/** Person `look` (of `PEOPLE`, over again past the last), standing at `x` and facing +Z. They blink. */
export async function addPerson(stage: Stage, look: number, x = 0): Promise<Person> {
	const file = await loadGLB(await peopleFile(PEOPLE[look % PEOPLE.length]!), stage.scene, stage.renderer, { castShadow: true, receiveShadow: true });
	const { root } = file, skin = file.skins[0]!, joints = byName(skin.joints), meshes: SceneNode[] = [];
	const walk = (n: SceneNode): void => {
		if (n.attachment?.kind === 'mesh') {
			// The lashes and the shade of the lids are see-through, too fine to cast a shadow.
			const { alphaMode, metallicRoughnessTexture } = n.attachment.material.value;
			if (alphaMode === 'blend') n.attachment = { ...n.attachment, castShadow: false, receiveShadow: false };
			// A shadow map is too coarse for the edge of a lid; the shade drawn there stands in for it.
			else if (alphaMode === 'opaque' && !metallicRoughnessTexture) n.attachment = { ...n.attachment, receiveShadow: false };
			// Faces and hands; the roughness texture tells them from hair and clothes.
			else if (metallicRoughnessTexture) n.attachment = { ...n.attachment, material: stage.material('Skin', skinMaterial(n.attachment.material.value)) };
			meshes.push(n);
		}
		n.children.forEach(walk);
	};
	walk(root);
	root.setPosition(x, 0, 0);
	const sex = PEOPLE[look % PEOPLE.length]![0] as 'f' | 'm';
	let gone = false, next = 1 + look * 0.7, clock = 0;
	// What they look at: a point ahead of them, or whoever is watching, held while the head moves. Eyes jump; they don't glide.
	const eyes = [joints['LeftEye']!, joints['RightEye']!], lids = [joints['LeftLid']!, joints['RightLid']!], head = joints['Head']!;
	// A lid slides over the ball, so it turns around the eye's middle, not around its own joint.
	const rest = lids.map((lid, i) => lid.position.map((v, k) => v - eyes[i]!.position[k]!)), close = (i: number, angle: number): void => {
		const [x, y, z] = rest[i]! as [number, number, number], e = eyes[i]!.position, c = Math.cos(angle), s = Math.sin(angle);
		lids[i]!.setPosition(e[0]! + x, e[1]! + y * c - z * s, e[2]! + y * s + z * c);
		lids[i]!.setQuaternion(Math.sin(angle / 2), 0, 0, Math.cos(angle / 2));
	};
	const now = [[0, 0], [0, 0]], point: [number, number, number] = [0, 0, 0];
	let until = 0, watching = false, seed = look * 97 + 13;
	const random = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
	/** Where `p` (in the world) is from joint `j`: how far to its left and up, in radians. */
	const toward = (j: SceneNode, p: ArrayLike<number>): [left: number, up: number] => {
		const m = j.worldMatrix, h = head.worldMatrix, d = [0, 1, 2].map((k) => p[k]! - m[12 + k]!), along = (c: number): number => d[0]! * h[c]! + d[1]! * h[c + 1]! + d[2]! * h[c + 2]!;
		return [Math.atan2(along(0), along(8)), Math.atan2(along(4), Math.hypot(along(0), along(8)))];
	};
	const choose = (): void => {
		const [left, up] = toward(head, stage.camera.worldMatrix.subarray(12, 15));
		watching = Math.abs(left) < 0.35 && Math.abs(up) < 0.25 && random() < 0.6;
		until = clock + (watching ? 1.2 + random() * 2.6 : 0.5 + random() * 1.6);
		const m = head.worldMatrix, a = (random() - 0.5) * 0.36, b = (random() - 0.6) * 0.14;
		for (let k = 0; k < 3; k++) point[k] = m[12 + k]! + 3 * (m[8 + k]! + a * m[k]! + b * m[4 + k]!);
	};
	// The edge of the open sky ahead of them, mirrored in each cornea, where the watcher sees it.
	const sky = spark(stage), sparks = eyes.map((_, i) => new SceneNode({ name: `Spark ${i}`, scale: [0.0024, 0.0024, 1], attachment: { kind: 'mesh', ...sky, castShadow: false, receiveShadow: false } }));
	for (const s of sparks) stage.scene.add(s);
	const shine = (eye: SceneNode, s: SceneNode, size: number): void => {
		const m = eye.worldMatrix, h = head.worldMatrix, c = stage.camera.worldMatrix, flat = Math.hypot(h[8]!, h[10]!) || 1, unit = (v: number[]): number[] => v.map((x) => x / (Math.hypot(...v) || 1));
		// The cornea is part of a smaller ball, in front of the eye's middle; it mirrors where it faces halfway between the two.
		const middle = [0, 1, 2].map((k) => m[12 + k]! + m[8 + k]! * size * 0.43), view = unit(middle.map((v, k) => c[12 + k]! - v)), light = unit([h[8]! / flat - h[0]! * 0.35, 0.5, h[10]! / flat - h[2]! * 0.35]), n = unit(view.map((v, k) => v + light[k]!));
		s.visible = n[0]! * m[8]! + n[1]! * m[9]! + n[2]! * m[10]! > 0.78;
		s.setPosition(...(middle.map((v, k) => v + n[k]! * (size * 0.625 + 0.0003)) as [number, number, number]));
		const l = Math.hypot(1 + n[2]!, n[1]!, n[0]!) || 1;
		s.setQuaternion(-n[1]! / l, n[0]! / l, 0, (1 + n[2]!) / l);
	};
	stage.onFrame((dt) => {
		if (gone) return;
		clock += dt;
		// A blink: shut in a twentieth of a second, open again in three, every few seconds.
		const t = (clock - next) / 0.22, shut = t > 0 && t < 1 ? (t < 0.3 ? Math.sin((t / 0.3) * (Math.PI / 2)) : (1 + Math.cos(((t - 0.3) / 0.7) * Math.PI)) / 2) : 0;
		if (t >= 1) next = clock + 1.6 + random() * 3.6;
		const target = watching ? stage.camera.worldMatrix.subarray(12, 15) : point, [left, up] = toward(head, target);
		if (clock > until || Math.abs(left) > 0.45 || Math.abs(up) > 0.35) choose();
		eyes.forEach((eye, i) => {
			const want = toward(eye, target), at = now[i]!, ease = 1 - Math.exp(-dt * 45);
			for (const k of [0, 1] as const) at[k]! += (Math.min(0.42, Math.max(-0.42, want[k])) - at[k]!) * ease;
			const y = at[0]! / 2, x = -at[1]! / 2;
			eye.setQuaternion(Math.sin(x) * Math.cos(y), Math.cos(x) * Math.sin(y), -Math.sin(x) * Math.sin(y), Math.cos(x) * Math.cos(y));
			// The lid goes along with the eye, up and down.
			const lid = (LID[sex] + Math.max(-0.12, -at[1]! * 0.6)) * (1 - shut) + SHUT[sex] * shut;
			shine(eye, sparks[i]!, EYE[sex]);
			close(i, lid);
		});
	});
	// Everyone has a build and habits of their own; eyes and lids are moved above.
	const legs = (['Left', 'Right'] as const).map((s) => [joints[`${s}UpLeg`]!, joints[`${s}Leg`]!, joints[`${s}Foot`]!] as const);
	const body = embody(root, { seed: 1000 + look, joints: skin.joints.filter((j) => !/Eye|Lid|Jaw/.test(j.name)), legs });
	stage.onPose((dt) => void (gone || body.update(dt)));
	const remove = (): void => {
		if (gone) return;
		gone = true;
		for (const s of sparks) s.parent?.remove(s);
		file.dispose();
	};
	stage.keep(remove);
	return { root, joints, skin, meshes, body, remove };
}

export interface Motions {
	/** The skeleton the clips are made for; it is never shown. Pass it to `retargetClip()` and `groupClip()`. */
	readonly source: SceneNode;
	clip(name: 'Walk' | 'Walk brisk' | 'Idle' | 'Idle 2' | 'Look around' | 'Wave' | 'Talk' | 'Talk 2'): AnimationClip;
	/** How fast a walk covers ground, in m/s: its clip walks on the spot. */
	speed(name: 'Walk' | 'Walk brisk'): number;
}

export async function loadMotions(stage: Stage): Promise<Motions> {
	const scene = new SceneGraph(), file = await loadGLB(await peopleFile('motion'), scene, stage.renderer);
	stage.keep(() => (file.dispose(), scene.dispose()));
	const speeds = new Map<string, number>(), clips = new Map<string, AnimationClip>();
	for (const clip of file.animations) {
		// Take the way travelled out of the hips' path: whoever plays the clip moves the person.
		const tracks = clip.tracks.map((t): KeyframeTrack => {
			if (t.path !== 'translation' || !clip.name.startsWith('Walk')) return t;
			const values = Float32Array.from(t.values), n = t.times.length, speed = (values[(n - 1) * 3 + 2]! - values[2]!) / clip.duration;
			speeds.set(clip.name, speed);
			const start = values[2]! + (speed * clip.duration) / 2;
			for (let i = 0; i < n; i++) values[i * 3 + 2]! -= start + speed * (t.times[i]! - clip.duration / 2);
			return { ...t, values };
		});
		clips.set(clip.name, { ...clip, tracks });
	}
	return { source: file.root, clip: (name) => clips.get(name)!, speed: (name) => speeds.get(name)! };
}

/** The part of a clip that moves the upper body, for playing over another clip. */
export const upperBody = (clip: AnimationClip): AnimationClip => ({ ...clip, tracks: clip.tracks.filter((t) => t.path !== 'property' && /^(Right(Shoulder|Arm|ForeArm|Hand|Thumb|Index|Middle|Ring|Little)|Neck|Head)/.test(t.target.name)) });

/** A looping clip begun at another moment, `share` of the way through it: so that a crowd isn't in step. */
export function fromPhase(clip: AnimationClip, share: number): AnimationClip {
	const cut = clip.duration * (share - Math.floor(share));
	if (cut < 0.01) return clip;
	const [late, early] = [subclip(clip, clip.name, cut, clip.duration), subclip(clip, clip.name, 0, cut)];
	return {
		...clip,
		tracks: late.tracks.map((a, i): KeyframeTrack => {
			const b = shiftTrack(early.tracks[i]!, clip.duration - cut + 0.001), join = <T extends Float32Array>(x: T, y: T): Float32Array => Float32Array.from([...x, ...y]);
			return { ...a, times: join(a.times, b.times), values: join(a.values, b.values) } as KeyframeTrack;
		}),
	};
}

/** The first `seconds` of a clip, eased back to its start so that it loops. */
export const opening = (clip: AnimationClip, seconds: number): AnimationClip => subclip(clip, clip.name, 0, seconds);

/** Three seconds of one person's captured wave, cut down to five poses with a smooth curve through them. */
export function routineClip(motions: Motions): AnimationClip {
	const wave = motions.clip('Wave'), KEYS = [0, 0.75, 1.5, 2.25, 3];
	return {
		name: 'Routine',
		duration: 3,
		tracks: wave.tracks.map((t): KeyframeTrack => {
			const size = t.values.length / t.times.length, values = KEYS.flatMap((key) => {
				// The last pose is the first again, so that the whole loops.
				const time = ((key % 3) / 3) * wave.duration, next = Math.max(1, t.times.findIndex((v) => v >= time)), k = t.times.length < 2 || time >= t.times.at(-1)! ? t.times.length - 1 : next;
				const a = Math.max(0, k - 1), f = k === a ? 0 : Math.min(1, Math.max(0, (time - t.times[a]!) / (t.times[k]! - t.times[a]!)));
				const v = Array.from({ length: size }, (_, i) => t.values[a * size + i]! + (t.values[k * size + i]! - t.values[a * size + i]!) * f), l = t.path === 'rotation' ? Math.hypot(...v) : 1;
				return v.map((x) => x / l);
			});
			return smoothTrack({ ...t, times: new Float32Array(KEYS), values: new Float32Array(values), interpolation: 'LINEAR' } as KeyframeTrack, 'wrap');
		}),
	};
}
