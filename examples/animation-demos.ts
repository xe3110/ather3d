// The demo site's animation routes (/animation/<id>/): each shows one feature, driven by buttons.
import { SceneGraph, SceneNode, pbrMaterial, unlitMaterial } from '../src/core/index.ts';
import { createBoxGeometry, createSphereGeometry } from '../src/renderer/index.ts';
import { loadGLB } from '../src/gltf/index.ts';
import {
	type AnimationMixer,
	clipFromJSON,
	clipToJSON,
	createMorphSequenceClips,
	scaleClip,
	createSkeletonHelper,
	evaluateTrack,
	groupClip,
	optimizeClip,
	retargetClip,
	smoothTrack,
	subclip,
	validateClip,
	type AnimationAction,
	type AnimationClip,
	type KeyframeTrack,
	type SkeletonHelper,
} from '../src/animation/index.ts';
import { importThreeAnimations, importThreeScene, type ThreeAnimationClipLike, type ThreeObject3DLike } from '../src/interop-three/index.ts';
import { PEOPLE, addPerson, loadMotions, fromPhase, opening, peopleFile, routineClip, upperBody, type Person } from './people.ts';
import { createStage, type DemoUI, type Stage, type StageView } from './stage.ts';
import type { AnimationDemoId } from './routes.ts';

type Vec3 = [number, number, number];
type Quat4 = [number, number, number, number];
const quat = (axis: Vec3, angle: number): Quat4 => {
	const s = Math.sin(angle / 2), l = Math.hypot(...axis);
	return [(axis[0] / l) * s, (axis[1] / l) * s, (axis[2] / l) * s, Math.cos(angle / 2)];
};
const translation = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

const play = (mixer: AnimationMixer, clip: AnimationClip): AnimationAction => mixer.clipAction(clip).play();

// ---------------------------------------------------------------- /animation/three-import

/** A scene shaped like one Three.js builds: a skinned person, a morphing blob, a lamp, a sign, a cube, a camera, and their clips. */
async function threeScene(stage: Stage): Promise<ThreeObject3DLike> {
	const node = (name: string, extra: Partial<ThreeObject3DLike> = {}, p: Vec3 = [0, 0, 0]): ThreeObject3DLike => ({
		name,
		position: { x: p[0], y: p[1], z: p[2] },
		quaternion: { x: 0, y: 0, z: 0, w: 1 },
		scale: { x: 1, y: 1, z: 1 },
		children: [],
		...extra,
	});
	// A person, as Three.js would hold one: a Bone hierarchy, and one SkinnedMesh per material (body, head, hair, eyes, lashes)
	// sharing its Skeleton, with 8-bit normalized weights and image textures, at x = -0.45.
	const X0 = -0.45;
	const shelf = new SceneGraph(), file = await loadGLB(await peopleFile(PEOPLE[2]), shelf, stage.renderer), skin = file.skins[0]!;
	const boneNodes = new Map<SceneNode, ThreeObject3DLike>();
	for (const j of skin.joints) {
		const [x, y, z] = j.position, bone = node(j.name, { type: 'Bone' }, [x, y, z]);
		boneNodes.set(j, bone);
		(boneNodes.get(j.parent!)?.children as ThreeObject3DLike[] | undefined)?.push(bone);
	}
	const bones = skin.joints.map((j) => boneNodes.get(j)!);
	const armature = node('Armature', { children: [bones[0]!] }, [X0, 0, 0]);
	const skeleton = { bones, boneInverses: bones.map((_, i) => ({ elements: Array.from(skin.inverseBindMatrices!.subarray(i * 16, i * 16 + 16)) })) };
	const people: ThreeObject3DLike[] = [];
	const collect = (n: SceneNode): void => {
		n.children.forEach(collect);
		if (n.attachment?.kind !== 'mesh') return;
		const g = n.attachment.geometry.value, m = n.attachment.material.value;
		const map = (t: typeof m.baseColorTexture) => (t ? { image: { width: t.value.width, height: t.value.height, data: t.value.data as Uint8Array }, flipY: false, generateMipmaps: true, minFilter: 1008 } : null);
		people.push(
			node(`Body ${people.length + 1}`, {
				type: 'SkinnedMesh',
				geometry: {
					attributes: {
						position: { array: g.positions, itemSize: 3 },
						normal: { array: g.normals, itemSize: 3 },
						uv: { array: g.uvs!, itemSize: 2 },
						skinIndex: { array: g.joints!, itemSize: 4 },
						skinWeight: { array: Uint8Array.from(g.weights!, (w) => Math.round(w * 255)), itemSize: 4, normalized: true },
					},
					index: { array: g.indices, itemSize: 1 },
				},
				material: { type: 'MeshStandardMaterial', color: { r: 1, g: 1, b: 1 }, roughness: m.roughness, metalness: m.metallic, map: map(m.baseColorTexture), normalMap: map(m.normalTexture), roughnessMap: map(m.metallicRoughnessTexture), ...(m.alphaMode === 'mask' ? { alphaTest: 0.35, side: 2 } : m.alphaMode === 'blend' ? { transparent: true, depthWrite: false, side: 2 } : {}) },
				skeleton,
				bindMatrix: { elements: translation(0, 0, 0) },
				castShadow: m.alphaMode !== 'blend',
				receiveShadow: true,
			}),
		);
	};
	collect(file.root);
	// The person's clips, written as Three.js tracks: 'RightArm.quaternion', 'Hips.position', ….
	const motions = await loadMotions(stage);
	const asThree = (clip: AnimationClip): ThreeAnimationClipLike => ({
		name: clip.name,
		duration: clip.duration,
		tracks: clip.tracks.map((t) => {
			const target = t.target as SceneNode;
			const path = t.path === 'rotation' ? 'quaternion' : 'position';
			return { name: `${target.name}.${path}`, times: Array.from(t.times), values: Array.from(t.values), interpolation: 2301, type: t.path === 'rotation' ? 'quaternion' : 'vector' };
		}),
	});
	// The blob: a sphere with two whole-shape morph targets (Three.js's default), "puff" and "squash".
	const sphere = createSphereGeometry(0.6, 40, 28);
	const n = sphere.positions.length / 3;
	const puff = new Float32Array(n * 3), squash = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		const [x, y, z] = [sphere.positions[i * 3]!, sphere.positions[i * 3 + 1]!, sphere.positions[i * 3 + 2]!];
		const bump = 1 + 0.35 * Math.max(0, Math.sin(x * 9) * Math.sin(y * 9) * Math.sin(z * 9));
		puff.set([x * bump, y * bump, z * bump], i * 3);
		squash.set([x * 1.4, y * 0.55, z * 1.4], i * 3);
	}
	const blob = node('Blob', {
		geometry: {
			attributes: { position: { array: sphere.positions, itemSize: 3 }, normal: { array: sphere.normals, itemSize: 3 } },
			index: { array: sphere.indices, itemSize: 1 },
			morphAttributes: { position: [{ array: puff, itemSize: 3 }, { array: squash, itemSize: 3 }] },
		},
		material: { type: 'MeshStandardMaterial', color: { r: 0.95, g: 0.5, b: 0.25 }, roughness: 0.35, metalness: 0, emissive: { r: 1, g: 0.35, b: 0.1 }, emissiveIntensity: 0 },
		morphTargetInfluences: [0, 0],
		morphTargetDictionary: { puff: 0, squash: 1 },
		castShadow: true,
		receiveShadow: true,
	}, [1.4, 0.75, 0]);
	const lamp = node('Lamp', { type: 'PointLight', intensity: 2, color: { r: 1, g: 0.8, b: 0.5 }, distance: 9, decay: 2 }, [0.2, 2.4, 1.4]);
	// A sign with a checker texture whose UV transform the clips scroll, turn and stretch.
	const box = createBoxGeometry(1);
	const boxGeometry = {
		attributes: { position: { array: box.positions, itemSize: 3 }, normal: { array: box.normals, itemSize: 3 }, uv: { array: box.uvs!, itemSize: 2 } },
		index: { array: box.indices, itemSize: 1 },
	};
	const checker = new Uint8Array(8 * 8 * 4);
	for (let i = 0; i < 64; i++) checker.set(((i >> 3) + i) % 2 ? [250, 250, 245, 255] : [40, 120, 200, 255], i * 4);
	const sign = node('Sign', {
		geometry: boxGeometry,
		material: { type: 'MeshStandardMaterial', color: { r: 1, g: 1, b: 1 }, roughness: 0.6, metalness: 0, map: { image: { width: 8, height: 8, data: checker }, magFilter: 1003, wrapS: 1000, wrapT: 1000, flipY: false } },
		scale: { x: 2.6, y: 1.5, z: 0.06 },
		castShadow: true,
		receiveShadow: true,
	}, [0, 1.7, -1.8]);
	// A cube turned by an Euler rotation track, in its own rotation order.
	const cube = node('Cube', {
		geometry: boxGeometry,
		// wireframe: a Three.js material property ather3d doesn't draw (the Flags clip plays it onto this object).
		material: { type: 'MeshStandardMaterial', color: { r: 0.55, g: 0.9, b: 0.45 }, roughness: 0.4, metalness: 0.1, ...{ wireframe: false } },
		rotation: { x: 0, y: 0, z: 0, order: 'YXZ' },
		scale: { x: 0.5, y: 0.5, z: 0.5 },
		castShadow: true,
		receiveShadow: true,
	}, [0, 0.35, 1.3]);
	// A Three.js camera, looking at the scene from the front (down -z, as Three.js cameras look).
	const cam = node('Cam', { type: 'PerspectiveCamera', fov: 40, zoom: 1, near: 0.1, far: 60 }, [-0.2, 1.4, 8]);
	// An OrthographicCamera, from the front too: no perspective, so near and far things keep their size.
	const plan = node('Plan', { type: 'OrthographicCamera', left: -2.8, right: 2.8, top: 1.7, bottom: -1.7, zoom: 1, near: 0.1, far: 60 }, [-0.3, 1.2, 8]);

	// Clips as Three.js writes them: track names that bind by name, and Three.js's interpolation codes.
	const track = (name: string, times: number[], values: (number | boolean | string)[], interpolation = 2301, type = 'number') => ({ name, times, values, interpolation, type });
	// A track with an interpolant of its own, as a Three.js KeyframeTrack subclass would have: an elastic pulse
	// that overshoots each key and settles. Three.js asks it for every value, and so does ather3d.
	const elastic = {
		...track('Blob.scale', [0, 1, 2], [1, 1, 1, 1.45, 1.45, 1.45, 1, 1, 1], 2301, 'vector'),
		getInterpolation: () => undefined,
		createInterpolant(this: { times: ArrayLike<number>; values: ArrayLike<number> }, result?: Float32Array) {
			const { times, values } = this;
			const out = result ?? new Float32Array(3);
			return {
				evaluate(t: number) {
					let i = 0;
					while (i < times.length - 2 && t >= times[i + 1]!) i++;
					const s = Math.min(1, Math.max(0, (t - times[i]!) / (times[i + 1]! - times[i]!)));
					const k = s === 0 || s === 1 ? s : 1 - Math.cos(s * Math.PI * 3.5) * Math.exp(-6 * s);
					for (let c = 0; c < 3; c++) out[c] = values[i * 3 + c]! + (values[(i + 1) * 3 + c]! - values[i * 3 + c]!) * k;
					return out;
				},
			};
		},
	};
	const animations: ThreeAnimationClipLike[] = [
		asThree(motions.clip('Wave')),
		asThree(opening(motions.clip('Talk 2'), 9)),
		{
			name: 'Puff',
			duration: 3,
			tracks: [
				track('Blob.morphTargetInfluences[puff]', [0, 0.75, 1.5, 2.25, 3], [0, 1, 0, 0, 0]),
				track('Blob.morphTargetInfluences[squash]', [0, 0.75, 1.5, 2.25, 3], [0, 0, 0, 1, 0]),
			],
		},
		{
			name: 'Glow',
			duration: 2,
			tracks: [
				track('Blob.material.emissiveIntensity', [0, 1, 2], [0, 2.5, 0]),
				track('Blob.material.color', [0, 1, 2], [0.95, 0.5, 0.25, 1, 0.9, 0.5, 0.95, 0.5, 0.25], 2301, 'color'),
				track('Lamp.intensity', [0, 1, 2], [2, 12, 2]),
				track('Lamp.color', [0, 1, 2], [1, 0.8, 0.5, 1, 0.4, 0.2, 1, 0.8, 0.5], 2301, 'color'),
				// A text track: it renames the blob (see the readout).
				track('Blob.name', [0, 1], ['Blob', 'Glowing blob'], 2300, 'string'),
			],
		},
		{
			name: 'Bob (smooth)',
			duration: 2,
			// InterpolateSmooth (2302): four keys, played as Three.js's smooth curve.
			tracks: [track('Blob.position', [0, 0.5, 1, 1.5, 2], [1.4, 0.75, 0, 1.4, 1.5, 0.4, 1.4, 0.75, 0.8, 1.4, 1.5, 0.4, 1.4, 0.75, 0], 2302, 'vector')],
		},
		{
			name: 'Scroll (texture)',
			duration: 4,
			tracks: [
				track('Sign.map.offset', [0, 4], [0, 0, 2, 1], 2301, 'vector'),
				track('Sign.map.rotation', [0, 2, 4], [0, 0.6, 0]),
				track('Sign.map.repeat[x]', [0, 2, 4], [2, 4, 2]),
				track('Sign.map.repeat[y]', [0, 4], [1, 1]),
			],
		},
		{
			name: 'Spin (Euler)',
			duration: 4,
			tracks: [
				// Euler angles, interpolated as angles: the cube turns twice about y while it tips over and back.
				track('Cube.rotation', [0, 2, 4], [0, 0, 0, 0.7, Math.PI * 2, 0, 0, Math.PI * 4, 0], 2301, 'vector'),
				track('Cube.position[y]', [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4], [0.35, 1.1, 0.35, 1.1, 0.35, 1.1, 0.35, 1.1, 0.35], 2302),
				track('Cube.visible', [0, 3.3, 3.5, 3.7], [true, false, true, true], 2300, 'bool'),
			],
		},
		{
			name: 'Flags (true/false, text)',
			duration: 4,
			tracks: [
				// True/false tracks step: the sign's shadow goes and comes back, the cube turns see-through, and the
				// lamp loses its shadow; wireframe has no ather3d counterpart, so it plays onto the Three.js material.
				track('Sign.castShadow', [0, 1, 3], [true, false, true], 2300, 'bool'),
				track('Cube.material.transparent', [0, 2, 4], [false, true, false], 2300, 'bool'),
				track('Cube.material.opacity', [0, 2, 3, 4], [1, 0.35, 0.35, 1]),
				track('Cube.material.wireframe', [0, 2], [false, true], 2300, 'bool'),
				track('Sign.name', [0, 1, 3], ['Sign', 'Sign (no shadow)', 'Sign'], 2300, 'string'),
			],
		},
		{
			name: 'Swing (Bezier)',
			duration: 3,
			// InterpolateBezier (2303, Three.js r188): handles as [time, value] pairs, which pull the cube past each
			// key before it settles there.
			tracks: [
				{
					...track('Cube.position[x]', [0, 1.5, 3], [0, 1.4, 0], 2303),
					settings: { inTangents: [-0.5, 0, 0.6, 2.2, 2.9, 0], outTangents: [0.4, -0.5, 2.4, 1.4, 3.5, 0] },
				},
			],
		},
		{ name: 'Pulse (own interpolant)', duration: 2, tracks: [elastic] },
		{
			name: 'Pan (orthographic)',
			duration: 6,
			tracks: [
				track('Plan.zoom', [0, 3, 6], [1, 1.5, 1]),
				track('Plan.position[x]', [0, 3, 6], [-0.3, 0.6, -0.3]),
			],
		},
		{
			name: 'Zoom (camera)',
			duration: 4,
			tracks: [
				track('Cam.zoom', [0, 2, 4], [1, 2.4, 1]),
				track('Cam.position[x]', [0, 2, 4], [-0.2, 1.2, -0.2]),
			],
		},
	];
	stage.keep(() => (file.dispose(), shelf.dispose()));
	return node('Scene', { children: [armature, ...people, blob, lamp, sign, cube, cam, plan], animations });
}

async function threeImportDemo(stage: Stage, ui: DemoUI): Promise<void> {
	const imported = importThreeScene(await threeScene(stage), stage.scene, { renderer: stage.renderer });
	const { clips, skipped, onThreeObjects } = importThreeAnimations(imported, undefined, { smoothEnding: 'wrap' });
	const actions = new Map<AnimationClip, AnimationAction>();
	const toggle = (clip: AnimationClip, b: HTMLButtonElement): void => {
		const on = b.getAttribute('aria-pressed') !== 'true';
		b.setAttribute('aria-pressed', String(on));
		let a = actions.get(clip);
		if (on) {
			a = stage.mixer.clipAction(clip);
			a.reset().play().fadeIn(0.3);
			actions.set(clip, a);
		} else a?.fadeOut(0.3);
	};
	const buttons = clips.map((clip) => ui.button(`▶ ${clip.name}`, (b) => toggle(clip, b), false));
	ui.row();
	ui.button('Play all', () => buttons.forEach((b, i) => b.getAttribute('aria-pressed') !== 'true' && toggle(clips[i]!, b)));
	ui.button('Stop all', () => buttons.forEach((b, i) => b.getAttribute('aria-pressed') === 'true' && toggle(clips[i]!, b)));
	let bones: SkeletonHelper | null = null;
	ui.button('Bones', (b) => {
		if (bones) {
			bones.dispose();
			bones = null;
		} else bones = createSkeletonHelper(stage.scene, stage.renderer, imported, { color: [1, 0.85, 0.1] });
		b.setAttribute('aria-pressed', String(bones !== null));
	}, false);
	const cam = imported.children.find((n) => n.name === 'Cam') ?? null;
	const plan = imported.children.find((n) => n.name === 'Plan') ?? null;
	const views: Array<[string, SceneNode | null]> = [['Look through its camera', cam], ['Look through its orthographic camera', plan]];
	const viewButtons = views.map(([label, node]) =>
		ui.button(label, (b) => {
			const on = b.getAttribute('aria-pressed') !== 'true';
			for (const other of viewButtons) other.setAttribute('aria-pressed', 'false');
			if (on && node === plan && plan?.attachment?.kind === 'camera') {
				// As a Three.js app sets left and right from the canvas, so the box isn't stretched.
				const o = plan.attachment.ortho as { left: number; right: number; top: number; bottom: number; zoom?: number };
				const half = ((o.top - o.bottom) / 2) * stage.aspect();
				(plan.attachment as { ortho?: unknown }).ortho = { ...o, left: -half, right: half };
			}
			stage.view(on ? node : null);
			b.setAttribute('aria-pressed', String(on));
		}, false),
	);
	const blob = imported.children.find((n) => n.name === 'Blob')!;
	const sign = imported.children.find((n) => n.name === 'Sign')!;
	stage.onFrame(() => {
		const shadow = sign.attachment?.kind === 'mesh' && sign.attachment.castShadow;
		ui.status(`names: "${blob.name}", "${sign.name}" · the sign ${shadow ? 'casts' : 'casts no'} shadow`);
	});
	const skinned = imported.children.flatMap((n) => (n.attachment?.kind === 'mesh' && n.attachment.skin ? [n.attachment.skin] : [])), bodies = skinned.length, bonesOf = skinned[0]?.joints.length ?? 0;
	ui.info(
		`<p>The person is ${bodies} Three.js <code>SkinnedMesh</code>es (body, head and hair, with their textures) sharing one ${bonesOf}-bone <code>Skeleton</code>, with 8-bit weights. The blob has two whole-shape morph targets, <i>puff</i> and <i>squash</i>. ` +
			`<code>importThreeScene()</code> brought them over, with the sign, the cube, a <code>PerspectiveCamera</code> and an <code>OrthographicCamera</code>, and <code>importThreeAnimations()</code> converted ${clips.length} clips, binding tracks by their Three.js names. ` +
			`<i>Wave</i> and <i>Talk 2</i>, both motion captured, move the person\u2019s bones (<code>'RightArm.quaternion'</code>, <code>'Hips.position'</code>, \u2026). <i>Glow</i> animates a material and a light, and <i>Bob</i> uses Three.js\u2019s smooth interpolation. ` +
			`<i>Scroll</i> moves the sign\u2019s texture: <code>map.offset</code>, <code>map.rotation</code> and one component, <code>map.repeat[x]</code>. ` +
			`<i>Spin</i> turns the cube with an Euler <code>rotation</code> track in its <code>'YXZ'</code> order (which Three.js r188 itself plays wrongly), bounces it with <code>position[y]</code> alone, and blinks it with <code>visible</code>. ` +
			`<i>Flags</i> plays true/false and text tracks: the sign\u2019s <code>castShadow</code>, the cube\u2019s <code>material.transparent</code>, and the sign\u2019s <code>name</code>; they step, and blend as Three.js blends them. ` +
			`<i>Swing</i> is a Bezier track (Three.js r188 <code>InterpolateBezier</code>, with handles), and <i>Pulse</i> has an interpolant of its own (<code>createInterpolant</code>), which ather3d calls for every value as Three.js does. ` +
			`<i>Zoom</i> animates the camera\u2019s <code>zoom</code> and <code>position[x]</code>, and <i>Pan</i> the <code>OrthographicCamera</code>\u2019s: look through them to see.</p>` +
			`<p>Played onto the Three.js objects, as Three.js would, since ather3d draws nothing from them: ${onThreeObjects.map((o) => `<code>${o.track}</code>`).join(', ') || 'none'}.</p>` +
			(skipped.length ? `<p>Skipped, with the reason:</p><ul>${skipped.map((s) => `<li><code>${s.track}</code>: ${s.reason}</li>`).join('')}</ul>` : '<p>No track was skipped.</p>'),
	);
	buttons[0]!.click();
}

// ---------------------------------------------------------------- /animation/object-group

async function objectGroupDemo(stage: Stage, ui: DemoUI): Promise<void> {
	// The clips are made for a source skeleton that is never shown; groupClip() copies them onto every person.
	const motions = await loadMotions(stage), source = motions.source;
	const names = ['Walk', 'Idle', 'Look around', 'Talk'] as const;
	const rigs: Person[] = await Promise.all([0, 1, 2, 3, 4].map((i) => addPerson(stage, i)));
	let walking = true, motion = motions.clip('Walk');
	let group: AnimationClip | null = null;
	let action: AnimationAction | null = null;
	let solo: AnimationAction | null = null;
	// They walk in a wide ring, each as far along it as the clip's steps carry them, so that no foot slides.
	const RING = 1.9;
	let way = 0, clock = 0;
	const layout = (): void =>
		rigs.forEach((r, i) => {
			const a = (way + (i / rigs.length) * Math.PI * 2 * RING) / RING;
			// Nobody walks along a drawn line.
			const b = a + (walking ? 0.05 * Math.sin(clock * 0.31 + i * 2.1) : 0), out = RING + 0.09 * Math.sin(clock * 0.23 + i * 4.7) + 0.05 * Math.sin(i * 9.1);
			r.root.setPosition(Math.sin(b) * out, 0, Math.cos(b) * out);
			// Along the ring when they walk; otherwise toward the middle of it, as a group that has stopped to talk.
			const facing = a + (walking ? Math.PI / 2 : Math.PI);
			r.root.setQuaternion(0, Math.sin(facing / 2), 0, Math.cos(facing / 2));
		});
	stage.onFrame((dt) => {
		if (walking && action && !action.paused) clock += dt * action.timeScale, way += dt * motions.speed('Walk') * action.timeScale * action.getEffectiveWeight();
		layout();
	});
	const regroup = (): void => {
		const time = action?.time ?? 0, scale = action?.timeScale ?? 1, paused = action?.paused ?? false;
		if (group) stage.mixer.uncacheClip(group);
		// Each begins at another moment, or they would march.
		group = { ...motion, name: `Crowd of ${rigs.length}`, tracks: rigs.flatMap((r, i) => groupClip(fromPhase(motion, i * 0.618), source, [r.root]).tracks) };
		action = stage.mixer.clipAction(group).play();
		action.time = time;
		action.timeScale = scale;
		action.paused = paused;
		ui.status(`1 action · ${group.tracks.length} tracks · ${rigs.length} characters · speed ×${scale.toFixed(2)}`);
	};
	const add = async (): Promise<void> => {
		if (rigs.length >= 7) return;
		rigs.push(await addPerson(stage, rigs.length));
		regroup();
	};
	regroup();
	ui.choice(['Walk', 'Stand', 'Look around', 'Talk'], (i) => {
		walking = i === 0;
		motion = motions.clip(names[i]!);
		if (action) action.time = 0;
		regroup();
	});
	ui.row();
	ui.button('Pause', (b) => {
		action!.paused = !action!.paused;
		b.setAttribute('aria-pressed', String(action!.paused));
	}, false);
	ui.button('Slower', () => {
		action!.timeScale /= 1.5;
		regroup();
	});
	ui.button('Faster', () => {
		action!.timeScale *= 1.5;
		regroup();
	});
	ui.button('Fade out / in', () => {
		if (action!.weight > 0.5 && action!.enabled) action!.fadeOut(0.6);
		else action!.reset().play().fadeIn(0.6);
	});
	ui.row();
	ui.button('Add a character', () => void add());
	ui.button('Remove one', () => {
		if (rigs.length <= 1) return;
		const r = rigs.pop()!;
		// The group clip lets go of them first.
		regroup();
		r.remove();
	});
	ui.button('One waves on their own', (b) => {
		const first = rigs[0]!;
		if (solo) {
			solo.fadeOut(0.3);
			solo = null;
		} else {
			// retargetClip: a clip made for the source skeleton, on one person, as its own action blended over the
			// group's. It moves the right arm and the head only, and weight 6
			// against the walk's 1 lets it win there.
			solo = stage.mixer.clipAction(retargetClip(upperBody(motions.clip('Wave')), source, first.root)).reset().play();
			solo.weight = 6;
		}
		b.setAttribute('aria-pressed', String(solo !== null));
	}, false);
	ui.info(
		`<p>Every person walks with one clip through <b>one action</b>, made by <code>groupClip()</code>, the counterpart of Three.js\u2019s <code>AnimationObjectGroup</code>. ` +
			`Pausing, speed and fades apply to the whole crowd at once. Adding or removing a character rebuilds the group clip, and the crowd keeps its place in time.</p>` +
			`<p><code>retargetClip()</code> moves a clip made for one skeleton onto another. Here one person waves on their own, as a second action, cut down to the arm and the head, blended over the group\u2019s.</p>` +
			`<p>They share the clip but not the body. <code>embody(root, { seed })</code> gives each a weight, an age, energy, posture and habits, made from one number out of four billion: how far the arms swing, how late the hands follow, how the back is held. No two steps come out alike, and feet stay where they land.</p>`,
	);
}

// ---------------------------------------------------------------- /animation/subclip

/** What Three.js's AnimationUtils.subclip does: keep the keys inside the range, shifted to start at the first kept key. */
function keysOnlyCut(clip: AnimationClip, start: number, end: number): AnimationClip {
	const tracks: KeyframeTrack[] = [];
	let first = Infinity;
	for (const t of clip.tracks) for (const time of t.times) if (time >= start && time < end) first = Math.min(first, time);
	for (const t of clip.tracks) {
		const stride = t.values.length / t.times.length;
		const keep = [...t.times.keys()].filter((k) => t.times[k]! >= start && t.times[k]! < end);
		if (keep.length === 0) continue;
		tracks.push({
			...t,
			times: Float32Array.from(keep, (k) => t.times[k]! - first),
			values: Float32Array.from(keep.flatMap((k) => [...t.values.subarray(k * stride, (k + 1) * stride)])),
		} as KeyframeTrack);
	}
	return { name: `${clip.name} (keys only)`, duration: Math.max(0, ...tracks.map((t) => t.times[t.times.length - 1]!)), tracks };
}

async function subclipDemo(stage: Stage, ui: DemoUI): Promise<void> {
	const [ours, theirs, motions] = await Promise.all([addPerson(stage, 1, -0.55), addPerson(stage, 0, 0.55), loadMotions(stage)]);
	// A three-second wave with few keys, which fall between the cut points below.
	const routine = retargetClip(routineClip(motions), motions.source, ours.root);
	const cuts: Array<[string, number, number]> = [['Whole clip', 0, 3], ['Cut 0.4–1.4 s', 0.4, 1.4], ['Cut 1.1–2.6 s', 1.1, 2.6], ['Cut 2.0–2.9 s', 2.0, 2.9]];
	let playing: AnimationAction[] = [];
	let current: [number, number] = [0, 3];
	ui.choice(cuts.map((c) => c[0]), (i) => {
		const [, a, b] = cuts[i]!;
		current = [a, b];
		for (const p of playing) stage.mixer.uncacheClip(p.clip);
		const cut = subclip(routine, cuts[i]![0], a, b);
		const naive = keysOnlyCut(retargetClip(routine, ours.root, theirs.root), a, b);
		playing = [play(stage.mixer, cut), play(stage.mixer, naive)];
	});
	ui.row();
	ui.button('Show the keys-only cut', (b) => {
		theirs.root.visible = !theirs.root.visible;
		b.setAttribute('aria-pressed', String(theirs.root.visible));
	}, true);
	ui.button('Slow motion', (b) => {
		const slow = playing[0]!.timeScale === 1;
		for (const p of playing) p.timeScale = slow ? 0.3 : 1;
		b.setAttribute('aria-pressed', String(slow));
	}, false);
	stage.onFrame(() => {
		const [a, b] = current;
		const ourTime = playing[0]?.time ?? 0, theirLen = playing[1]?.clip.duration ?? 0;
		const other = theirLen > 0 ? `${(playing[1]?.time ?? 0).toFixed(2)} of ${theirLen.toFixed(2)} s` : 'one key kept, so it holds one pose';
		ui.status(`left: ${ourTime.toFixed(2)} of ${(b - a).toFixed(2)} s · right: ${other}`);
	});
	ui.info(
		`<p>The person on the <b>left</b> plays <code>subclip(clip, name, start, end)</code>: each track gets a key at both ends of the cut that keeps the curve as it was, so the cut moves exactly as that part of the whole clip, and loops back to the pose it started at.</p>` +
			`<p>The one on the <b>right</b> does what Three.js\u2019s <code>AnimationUtils.subclip</code> does: it keeps only the keys inside the cut. Here the routine\u2019s keys fall between the cut points, so its cuts start late, end early, and jump when they loop.</p>`,
	);
}

// ---------------------------------------------------------------- /animation/skeleton-helper

async function skeletonHelperDemo(stage: Stage, ui: DemoUI): Promise<void> {
	const [rig, plain, motions] = await Promise.all([addPerson(stage, 3, -0.5), addPerson(stage, 4, 0.5), loadMotions(stage)]);
	stage.onFrame(() => void ((waving.timeScale = rig.body.tempo), (talking.timeScale = plain.body.tempo)));
	const waving = play(stage.mixer, retargetClip(motions.clip('Wave'), motions.source, rig.root));
	const talking = play(stage.mixer, retargetClip(motions.clip('Talk 2'), motions.source, plain.root));
	const colors: Array<[string, [number, number, number]]> = [['blue', [0.35, 0.65, 1]], ['green', [0.3, 1, 0.45]], ['magenta', [1, 0.3, 0.85]], ['yellow', [1, 0.9, 0.2]]];
	let color = 0, onTop = true, shown = true;
	let helpers: SkeletonHelper[] = [];
	const rebuild = (): void => {
		for (const h of helpers) h.dispose();
		helpers = [rig.skin, plain.root].map((s) => createSkeletonHelper(stage.scene, stage.renderer, s, { color: colors[color]![1], onTop }));
		for (const h of helpers) h.visible = shown;
		ui.status(`${helpers.reduce((n, h) => n + h.bones.length, 0)} bones · ${colors[color]![0]} · ${onTop ? 'on top' : 'hidden by the meshes'}`);
	};
	rebuild();
	ui.button('Bones', (b) => {
		shown = !shown;
		for (const h of helpers) h.visible = shown;
		b.setAttribute('aria-pressed', String(shown));
	}, true);
	ui.button('On top', (b) => {
		onTop = !onTop;
		rebuild();
		b.setAttribute('aria-pressed', String(onTop));
	}, true);
	ui.button('Color', () => {
		color = (color + 1) % colors.length;
		rebuild();
	});
	ui.button('Meshes', (b) => {
		const v = !rig.meshes[0]!.visible;
		for (const r of [rig, plain]) for (const m of r.meshes) m.visible = v;
		b.setAttribute('aria-pressed', String(v));
	}, true);
	ui.button('Pause', (b) => {
		waving.paused = talking.paused = !waving.paused;
		b.setAttribute('aria-pressed', String(waving.paused));
	}, false);
	ui.info(
		`<p><code>createSkeletonHelper(scene, renderer, source)</code> draws a bone from each joint to each of its child joints. Its source can be a skin\u2019s joints (left: a person\u2019s ${rig.skin.joints.length} joints, from the hips up the spine to the head, eyelids and jaw, out through the shoulders to every finger, and down the legs to the toes) or a node, whose skinned meshes it finds (right, talking).</p>` +
			`<p>The bones are nodes under the joints, so they follow the pose with no update call. By default they draw over the meshes (<code>depthTest: false</code>); turn off <i>On top</i> to let the meshes hide them.</p>`,
	);
}

// ---------------------------------------------------------------- /animation/smooth

async function smoothDemo(stage: Stage, ui: DemoUI): Promise<void> {
	const ballGeo = stage.geometry('Ball', createSphereGeometry(0.22, 24, 16));
	const dotGeo = stage.geometry('Dot', createSphereGeometry(0.045, 8, 6));
	const keyGeo = stage.geometry('Key', createBoxGeometry(0.16));
	const ballMat = stage.material('Ball', pbrMaterial({ baseColor: [1, 0.55, 0.2, 1], roughness: 0.3 }));
	const dotMat = stage.material('Dot', unlitMaterial({ baseColor: [0.4, 0.75, 1, 1] }));
	const keyMat = stage.material('Key', unlitMaterial({ baseColor: [1, 1, 1, 1] }));
	const ball = new SceneNode({ name: 'Ball', attachment: { kind: 'mesh', geometry: ballGeo, material: ballMat, castShadow: true, receiveShadow: true } });
	stage.scene.add(ball);
	// Five keys around a loop; the last repeats the first, so 'wrap' can run through it.
	const keys: Vec3[] = [[-2.4, 0.4, 0.8], [-0.8, 2.2, -0.6], [0.9, 0.6, -1.2], [2.4, 1.8, 0.6], [-2.4, 0.4, 0.8]];
	const times = [0, 1, 1.6, 3.2, 4];
	for (const k of keys.slice(0, -1)) stage.scene.add(new SceneNode({ name: 'Key', position: k, attachment: { kind: 'mesh', geometry: keyGeo, material: keyMat, castShadow: false, receiveShadow: false } }));
	const linear: KeyframeTrack = { target: ball, path: 'translation', times: new Float32Array(times), values: new Float32Array(keys.flat()), interpolation: 'LINEAR' };
	const dots = Array.from({ length: 120 }, () => {
		const d = new SceneNode({ name: 'Trail', attachment: { kind: 'mesh', geometry: dotGeo, material: dotMat, castShadow: false, receiveShadow: false } });
		stage.scene.add(d);
		return d;
	});
	// A cube turning through four orientations: Three.js can't smooth rotations; smoothTrack() can.
	const cube = new SceneNode({ name: 'Spinner', position: [0, 1.2, 2.2], attachment: { kind: 'mesh', geometry: stage.geometry('Spinner', createBoxGeometry(0.7)), material: stage.material('Spinner', pbrMaterial({ baseColor: [0.35, 0.8, 0.55, 1], roughness: 0.4 })), castShadow: true, receiveShadow: true } });
	stage.scene.add(cube);
	const spinKeys: Quat4[] = [[0, 0, 0, 1], quat([1, 1, 0], 1.4), quat([0, 1, 1], 2.6), quat([1, 0, 1], -1.2), [0, 0, 0, 1]];
	const spinLinear: KeyframeTrack = { target: cube, path: 'rotation', times: new Float32Array(times), values: new Float32Array(spinKeys.flat()), interpolation: 'LINEAR' };
	let smoothSpin = true;
	let track: KeyframeTrack = linear;
	let action: AnimationAction | null = null;
	const restart = (): void => {
		const time = action?.time ?? 0;
		if (action) stage.mixer.uncacheClip(action.clip);
		const spin = smoothSpin ? smoothTrack(spinLinear) : spinLinear;
		action = stage.mixer.clipAction({ name: 'Path', duration: 4, tracks: [track, spin] }).play();
		action.time = time;
		const p = new Float32Array(3);
		dots.forEach((d, i) => {
			evaluateTrack(track, (i / dots.length) * 4, p);
			d.setPosition(p[0]!, p[1]!, p[2]!);
		});
	};
	const modes: Array<[string, () => KeyframeTrack, string]> = [
		['Step', () => ({ ...linear, interpolation: 'STEP' }), 'jumps from key to key'],
		['Linear', () => linear, 'straight lines, with a corner at every key'],
		['Smooth: zero slope', () => smoothTrack(linear, 'zero-slope'), 'Three.js\u2019s smooth curve; it eases in at the first key and out at the last (Three.js\u2019s own zero-slope end isn\u2019t flat: it keeps half the last interval\u2019s speed)'],
		['Smooth: zero curvature', () => smoothTrack(linear, 'zero-curvature'), 'a natural spline: it leaves the first key and reaches the last at speed'],
		['Smooth: wrap', () => smoothTrack(linear, 'wrap'), 'for a looping clip whose first and last keys match: no change of speed at the loop point'],
	];
	ui.choice(modes.map((m) => m[0]), (i) => {
		track = modes[i]![1]();
		restart();
		ui.status(`${modes[i]![0]}: ${modes[i]![2]}`);
	});
	ui.row();
	ui.button('Smooth rotation', (b) => {
		smoothSpin = !smoothSpin;
		restart();
		b.setAttribute('aria-pressed', String(smoothSpin));
	}, true);
	ui.button('Slow motion', (b) => {
		action!.timeScale = action!.timeScale === 1 ? 0.25 : 1;
		b.setAttribute('aria-pressed', String(action!.timeScale !== 1));
	}, false);
	ui.info(
		`<p>The ball moves through the white keys, and the dots trace its path. <code>smoothTrack(track, ending)</code> turns step or linear keys into Three.js\u2019s smooth curve (<code>InterpolateSmooth</code>) as a cubic-spline track. Between keys it is Three.js\u2019s curve exactly. The ending sets how it starts and ends.</p>` +
			`<p>The green cube turns through four orientations. Three.js can\u2019t smooth rotation tracks; <code>smoothTrack()</code> can. Turn <i>Smooth rotation</i> off to see the linear turn, which changes direction at every key.</p>`,
	);
}

// ---------------------------------------------------------------- /animation/clip-tools

/** `clip` baked to keys `fps` times a second, as exporters often write it. */
function bake(clip: AnimationClip, fps: number): AnimationClip {
	const count = Math.round(clip.duration * fps) + 1;
	const times = Float32Array.from({ length: count }, (_, i) => Math.min(clip.duration, i / fps));
	const out = new Float32Array(4);
	return {
		...clip,
		name: `${clip.name} (baked)`,
		tracks: clip.tracks.map((t) => {
			const stride = t.values.length / t.times.length / (t.interpolation === 'CUBICSPLINE' ? 3 : 1);
			const values = new Float32Array(count * stride);
			times.forEach((time, i) => {
				evaluateTrack(t, time, out);
				values.set(out.subarray(0, stride), i * stride);
			});
			return { ...t, times, values, interpolation: 'LINEAR' } as KeyframeTrack;
		}),
	};
}

const keyCount = (clip: AnimationClip): number => clip.tracks.reduce((n, t) => n + t.times.length, 0);
const escapeHTML = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

async function clipToolsDemo(stage: Stage, ui: DemoUI): Promise<void> {
	const [dense, lean, fromJSON, motions] = await Promise.all([addPerson(stage, 1, -1), addPerson(stage, 2, 0), addPerson(stage, 3, 1), loadMotions(stage)]);
	// The blob: a sphere with three morph targets named blob1 to blob3, each with a shape and a color, played one
	// after another by createMorphSequenceClips(), which groups the targets by name as Three.js does.
	const sphere = createSphereGeometry(0.55, 40, 28);
	const n = sphere.positions.length / 3;
	const shapes = [0, 1, 2].map(() => new Float32Array(n * 3));
	// Vertex colors: a pale lilac, which each target tints (offsets, as RGBA): green, amber, and red spikes.
	const base = new Float32Array(n * 4);
	const tints = [0, 1, 2].map(() => new Float32Array(n * 4));
	for (let i = 0; i < n; i++) {
		const [x, y, z] = [sphere.positions[i * 3]!, sphere.positions[i * 3 + 1]!, sphere.positions[i * 3 + 2]!];
		shapes[0]!.set([x * -0.3, y * 0.8, z * -0.3], i * 3);
		shapes[1]!.set([x * 0.6, y * -0.55, z * 0.6], i * 3);
		const spike = 0.45 * Math.max(0, Math.sin(x * 11) * Math.sin(y * 11) * Math.sin(z * 11));
		shapes[2]!.set([x * spike, y * spike, z * spike], i * 3);
		base.set([0.85, 0.6, 1, 1], i * 4);
		tints[0]!.set([-0.65, 0.25, -0.75, 0], i * 4);
		tints[1]!.set([0.15, 0.05, -0.95, 0], i * 4);
		const tip = Math.min(1, spike * 4);
		tints[2]!.set([0.15 * tip, -0.55 * tip, -0.85 * tip, 0], i * 4);
	}
	const blobGeo = stage.geometry('Morph blob', { ...sphere, colors: base, morphTargets: shapes.map((positions, t) => ({ name: `blob${t + 1}`, positions, colors: tints[t]! })) });
	const blob = new SceneNode({
		name: 'Blob',
		position: [2, 0.75, -1],
		attachment: { kind: 'mesh', geometry: blobGeo, material: stage.material('Blob', { ...pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.35 }), vertexColors: true }), castShadow: true, receiveShadow: true, morphWeights: new Float32Array(3) },
	});
	stage.scene.add(blob);
	const morphs = createMorphSequenceClips(blob, 1.5)[0]!; // the clip "blob"
	const slowMorphs = scaleClip(morphs, 3); // the same clip, three times as long
	let morphAction = play(stage.mixer, morphs);

	// A 60 fps bake of a captured clip: what many exporters write. optimizeClip() keeps only the keys the curve needs.
	const baked = bake(retargetClip(motions.clip('Look around'), motions.source, dense.root), 60);
	// A clip with mistakes, for validateClip().
	const broken: AnimationClip = {
		name: 'broken',
		duration: -1,
		tracks: [{ target: blob, path: 'translation', times: new Float32Array([0, 2, 1]), values: new Float32Array([0, 0, 0, 1, 1, 1]), interpolation: 'LINEAR' }],
	};
	const tolerances = [0, 0.0005, 0.003, 0.02];
	let leanClip = baked, jsonText = '', actions: AnimationAction[] = [];
	const rebuild = (tolerance: number): void => {
		for (const a of actions) stage.mixer.uncacheClip(a.clip);
		leanClip = optimizeClip(retargetClip(baked, dense.root, lean.root), tolerance);
		// Out as Three.js JSON, as text, and back in, bound by name to the third character.
		jsonText = JSON.stringify(clipToJSON(leanClip, lean.root).json);
		const back = clipFromJSON(JSON.parse(jsonText), fromJSON.root).clip;
		actions = [play(stage.mixer, baked), play(stage.mixer, leanClip), play(stage.mixer, back)];
		for (const a of actions) a.time = actions[0]!.time;
		showInfo();
	};
	ui.choice(tolerances.map((t) => (t === 0 ? 'Exact (tolerance 0)' : `Tolerance ${t}`)), (i) => rebuild(tolerances[i]!));
	ui.row();
	const speeds = [1, 0.25, 2];
	ui.choice(speeds.map((v) => `Mixer ${v}\u00d7`), (i) => void (stage.mixer.timeScale = speeds[i]!));
	ui.row();
	ui.button('Each pass 1 s (setDuration)', (b) => {
		const on = b.getAttribute('aria-pressed') !== 'true';
		for (const a of actions) a.setDuration(on ? 1 : a.clip.duration);
		b.setAttribute('aria-pressed', String(on));
	}, false);
	ui.button('Morph sequence', (b) => {
		morphAction.paused = !morphAction.paused;
		b.setAttribute('aria-pressed', String(!morphAction.paused));
	}, true);
	ui.button('Slow morphs (scaleClip \u00d73)', (b) => {
		const slow = b.getAttribute('aria-pressed') !== 'true';
		const from = morphAction, paused = from.paused, share = from.time / from.clip.duration;
		stage.mixer.uncacheClip(from.clip);
		morphAction = play(stage.mixer, slow ? slowMorphs : morphs);
		morphAction.time = share * morphAction.clip.duration;
		morphAction.paused = paused;
		b.setAttribute('aria-pressed', String(slow));
	}, false);
	stage.onFrame(() => {
		const a = actions[0];
		ui.status(`keys: ${keyCount(baked)} baked \u2192 ${keyCount(leanClip)} kept \u00b7 JSON ${(jsonText.length / 1024).toFixed(1)} KB \u00b7 speed ${a ? a.getEffectiveTimeScale() * stage.mixer.timeScale : 0}\u00d7`);
	});
	function showInfo(): void {
		const problems = validateClip(leanClip);
		ui.info(
			`<p>The person on the <b>left</b> plays a motion-captured clip baked at 60 fps, a key every frame. The <b>middle</b> one plays <code>optimizeClip(clip, tolerance)</code> of it: it drops each key the curve passes through anyway, ` +
				`checking every key it drops against the line that replaces it, rotations sign-blind (<i>q</i> and \u2212<i>q</i> are one turn). Three.js\u2019s <code>optimize()</code> only drops keys equal to their neighbours, and has no tolerance.</p>` +
				`<p>The one on the <b>right</b> plays the middle clip after <code>clipToJSON()</code>, <code>JSON.stringify()</code> and <code>clipFromJSON()</code>: the format Three.js\u2019s <code>AnimationClip.toJSON()</code> writes and <code>AnimationClip.parse()</code> reads, bound by joint names. The first track:</p>` +
				`<pre style="white-space: pre-wrap; word-break: break-all">${escapeHTML(jsonText.slice(0, 220))}\u2026</pre>` +
				`<p>The <b>blob</b> has three morph targets, <i>blob1</i> to <i>blob3</i>, each changing its shape and its vertex colors (the material has <code>vertexColors: true</code>). ` +
				`<code>createMorphSequenceClips(node, fps)</code> (Three.js <code>CreateClipsFromMorphTargetSequences</code>) groups them by name into one clip, <i>blob</i>, that shows them in turn; <i>Slow morphs</i> plays <code>scaleClip(clip, 3)</code> of it. ` +
				`<i>Mixer</i> sets <code>mixer.timeScale</code>, and <i>Each pass 1 s</i> calls <code>action.setDuration()</code>.</p>` +
				`<p><code>validateClip()</code> of the middle clip: ${problems.length ? problems.map(escapeHTML).join('; ') : 'no problems'}. Of a broken one:</p>` +
				`<ul>${validateClip(broken).map((p) => `<li>${escapeHTML(p)}</li>`).join('')}</ul>`,
		);
	}
	showInfo();
}

// Each view's target sits left of its scene, so the scene shows to the right of the button panel.
const DEMOS: Record<AnimationDemoId, { view: StageView; run: (stage: Stage, ui: DemoUI) => Promise<void> }> = {
	'three-import': { view: { radius: 5, target: [-0.6, 1, 0] }, run: threeImportDemo },
	'object-group': { view: { radius: 4.6, target: [-0.4, 0.95, 0] }, run: objectGroupDemo },
	subclip: { view: { radius: 3.2, target: [-0.4, 1.05, 0] }, run: subclipDemo },
	'skeleton-helper': { view: { radius: 3, target: [-0.4, 1.05, 0] }, run: skeletonHelperDemo },
	smooth: { view: { radius: 5.4, target: [-0.9, 1, 0] }, run: smoothDemo },
	'clip-tools': { view: { radius: 4.4, target: [-0.6, 1, 0] }, run: clipToolsDemo },
};

/** Starts the animation route `id` on `canvas`. */
export async function mountAnimationDemo(canvas: HTMLCanvasElement, id: AnimationDemoId, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const demo = DEMOS[id];
	const stage = await createStage(canvas, preferred, demo.view, { place: 'plaza' });
	await demo.run(stage, ui);
	return { backendKind: stage.backendKind, dispose: () => stage.dispose() };
}
