// The demo routes' people: scanned-looking avatars with real faces, hands and clothes, in one skin each, and
// motion-captured clips that fit all of them (assets/people/, made by scripts/bake-people.mjs from Microsoft Rocketbox).
import { SceneGraph, SceneNode, type SkeletonData } from '../src/core/index.ts';
import { subclip, type AnimationClip, type KeyframeTrack } from '../src/animation/index.ts';
import { loadGLB } from '../src/gltf/index.ts';
import { asset } from './place.ts';
import type { Stage } from './stage.ts';

export type Joints = Record<string, SceneNode>;
export interface Person {
	readonly root: SceneNode;
	readonly joints: Joints;
	readonly skin: SkeletonData;
	readonly meshes: SceneNode[];
	remove(): void;
}

export const PEOPLE = ['f14', 'm08', 'f09', 'm06', 'f17', 'm12'] as const;
const files = new Map<string, Promise<ArrayBuffer>>();
/** A person's or the motions' file, fetched once. */
export const peopleFile = (id: string): Promise<ArrayBuffer> => files.get(id) ?? files.set(id, asset(`people/${id}.glb`)).get(id)!;

const byName = (nodes: readonly SceneNode[]): Joints => Object.fromEntries(nodes.map((n) => [n.name, n]));

/** Person `look` (of `PEOPLE`, over again past the last), standing at `x` and facing +Z. They blink. */
export async function addPerson(stage: Stage, look: number, x = 0): Promise<Person> {
	const file = await loadGLB(await peopleFile(PEOPLE[look % PEOPLE.length]!), stage.scene, stage.renderer, { castShadow: true, receiveShadow: true });
	const { root } = file, skin = file.skins[0]!, joints = byName(skin.joints), meshes: SceneNode[] = [];
	const walk = (n: SceneNode): void => {
		if (n.attachment?.kind === 'mesh') meshes.push(n);
		n.children.forEach(walk);
	};
	walk(root);
	root.setPosition(x, 0, 0);
	let gone = false, next = 1 + look * 0.7, clock = 0;
	stage.onFrame((dt) => {
		if (gone) return;
		clock += dt;
		// A blink: down and up in a sixth of a second, every few seconds.
		const t = (clock - next) / 0.17, shut = t > 0 && t < 1 ? Math.sin(t * Math.PI) : 0;
		if (t >= 1) next = clock + 2 + ((clock * 7919) % 3);
		for (const lid of [joints['LeftLid']!, joints['RightLid']!]) lid.setQuaternion(Math.sin(shut * 0.28), 0, 0, Math.cos(shut * 0.28));
	});
	const remove = (): void => {
		if (gone) return;
		gone = true;
		file.dispose();
	};
	stage.keep(remove);
	return { root, joints, skin, meshes, remove };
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

/** The first `seconds` of a clip, eased back to its start so that it loops. */
export const opening = (clip: AnimationClip, seconds: number): AnimationClip => subclip(clip, clip.name, 0, seconds);

const quat = (axis: readonly number[], angle: number): number[] => [...axis.map((v) => v * Math.sin(angle / 2)), Math.cos(angle / 2)];
const times = (a: number[], b: number[]): number[] => [
	a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!,
	a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!,
	a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!,
	a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!,
];

/** Three seconds of exercise with few keys: a twist to the left, a bend to the right, then an arm up in a stretch. */
export function routineClip(j: Joints): AnimationClip {
	const at = new Float32Array([0, 0.75, 1.5, 2.25, 3]);
	const turn = (joint: string, angles: ReadonlyArray<readonly [number, number, number]>): KeyframeTrack => ({
		target: j[joint]!,
		path: 'rotation',
		times: at,
		values: new Float32Array(angles.flatMap(([x, y, z]) => times(times(quat([1, 0, 0], x), quat([0, 1, 0], y)), quat([0, 0, 1], z)))),
		interpolation: 'LINEAR',
	});
	return {
		name: 'Routine',
		duration: 3,
		tracks: [
			turn('Spine', [[0, 0, 0], [0, 0.2, 0.04], [0, -0.05, -0.16], [-0.06, 0, 0], [0, 0, 0]]),
			turn('Spine1', [[0, 0, 0], [0, 0.25, 0.04], [0, -0.05, -0.18], [-0.08, 0, 0], [0, 0, 0]]),
			turn('Chest', [[0, 0, 0], [0, 0.25, 0], [0, 0, -0.16], [-0.08, 0, 0], [0, 0, 0]]),
			turn('Neck', [[0, 0, 0], [0.05, 0.2, 0], [0.05, 0, -0.1], [-0.15, 0, 0], [0, 0, 0]]),
			turn('Head', [[0, 0, 0], [0, 0.2, 0], [0, 0, -0.08], [-0.15, 0, 0], [0, 0, 0]]),
			turn('LeftShoulder', [[0, 0, 0], [0, 0, 0.05], [0, 0, 0.3], [0, 0, 0.25], [0, 0, 0]]),
			turn('LeftArm', [[0, 0, 0], [-0.9, 0, 0.2], [-0.2, 0, 2.1], [-0.5, 0, 1.9], [0, 0, 0]]),
			turn('LeftForeArm', [[-0.05, 0, 0], [-1.1, 0, 0], [-0.3, 0, 0], [-0.2, 0, 0], [-0.05, 0, 0]]),
			turn('RightArm', [[0, 0, 0], [0.3, 0, -0.3], [0, 0, -0.1], [0.2, 0, -0.35], [0, 0, 0]]),
			turn('RightForeArm', [[-0.05, 0, 0], [-0.4, 0, 0], [-0.1, 0, 0], [-0.3, 0, 0], [-0.05, 0, 0]]),
		],
	};
}
