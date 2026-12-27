// The demo site's animation routes (/animation/<id>/): each shows one feature, driven by buttons.
import { SceneGraph, SceneNode, pbrMaterial, unlitMaterial, type GeometryData, type MaterialData, type ResourceHandle } from '../src/core/index.ts';
import { WebGL2Backend, WebGPUBackend, type GraphicsBackend } from '../src/hal/index.ts';
import { Renderer, createBoxGeometry, createSphereGeometry, registerMaterial, uploadGeometry } from '../src/renderer/index.ts';
import { OrbitController } from '../src/controls/index.ts';
import {
	AnimationMixer,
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
import { FACE, HAIR_COLORS, HUMAN_BONES, SKIN_TONES, bowClip, createHumanJoints, humanBodyGeometry, idleClip, makeHuman, routineClip, walkClip, waveClip, type Human, type HumanLook } from './humanoid.ts';

/** The buttons and text a route can put on the page. */
export interface DemoUI {
	/** A button. `pressed` makes it a toggle, shown pressed or not. */
	button(label: string, onClick: (b: HTMLButtonElement) => void, pressed?: boolean): HTMLButtonElement;
	/** Buttons of which one is chosen; `onPick` runs for the first at once. */
	choice(labels: readonly string[], onPick: (index: number) => void): void;
	/** A line break in the button row. */
	row(): void;
	/** The explanation under the buttons (HTML). */
	info(html: string): void;
	/** A short live readout, updated every frame by some routes. */
	status(text: string): void;
}

export const ANIMATION_DEMOS = [
	{ id: 'three-import', title: 'Three.js import', blurb: 'A Three.js skinned mesh, morph targets and clips, brought over by importThreeScene() and importThreeAnimations().' },
	{ id: 'object-group', title: 'Object group', blurb: 'One clip and one action driving a whole crowd (Three.js AnimationObjectGroup), with groupClip() and retargetClip().' },
	{ id: 'subclip', title: 'Subclip', blurb: 'Cutting a clip into parts with subclip(), next to a Three.js-style keys-only cut.' },
	{ id: 'skeleton-helper', title: 'Skeleton helper', blurb: 'Drawing a skeleton\u2019s bones with createSkeletonHelper().' },
	{ id: 'smooth', title: 'Smooth curves', blurb: 'Three.js\u2019s smooth interpolation with smoothTrack(): its three endings, next to step and linear.' },
	{ id: 'clip-tools', title: 'Clip tools & JSON', blurb: 'optimizeClip(), clips to and from Three.js JSON, morph clips with vertex colors by name, scaleClip(), validateClip(), and the mixer\u2019s speed.' },
] as const;
export type AnimationDemoId = (typeof ANIMATION_DEMOS)[number]['id'];

type Vec3 = [number, number, number];
type Quat4 = [number, number, number, number];
const quat = (axis: Vec3, angle: number): Quat4 => {
	const s = Math.sin(angle / 2), l = Math.hypot(...axis);
	return [(axis[0] / l) * s, (axis[1] / l) * s, (axis[2] / l) * s, Math.cos(angle / 2)];
};
const translation = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

// ---------------------------------------------------------------- stage

export interface Stage {
	readonly renderer: Renderer;
	readonly scene: SceneGraph;
	readonly mixer: AnimationMixer;
	readonly backendKind: string;
	/** The orbiting camera. */
	readonly camera: SceneNode;
	material(label: string, data: MaterialData): ResourceHandle<MaterialData>;
	geometry(label: string, data: GeometryData): ResourceHandle<GeometryData>;
	onFrame(fn: (dt: number) => void): void;
	/** Looks through `camera` (a node with a camera attachment), or back through the orbiting one with `null`. */
	view(camera: SceneNode | null): void;
	/** The canvas's width over its height. */
	aspect(): number;
	/** Draws each frame with `fn` (post-processing, say) instead of `renderer.render()`; `null` goes back. */
	renderWith(fn: ((camera: SceneNode, aspect: number) => void) | null): void;
	dispose(): void;
}

export async function createStage(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', view: { radius: number; target: Vec3 }, options: { xrCompatible?: boolean } = {}): Promise<Stage> {
	const backend: GraphicsBackend = preferred === 'webgpu' && 'gpu' in navigator ? new WebGPUBackend(canvas, { xrCompatible: !!options.xrCompatible }) : new WebGL2Backend(canvas);
	const renderer = new Renderer({ backend, shadowMapSize: 1024, shadowType: 'pcf-soft' });
	await renderer.init();
	const scene = new SceneGraph();
	scene.background = [0.055, 0.075, 0.105];
	const handles: Array<{ release(): void }> = [];
	const material = (label: string, data: MaterialData) => {
		const h = registerMaterial(scene, label, data);
		handles.push(h);
		return h;
	};
	const geometry = (label: string, data: GeometryData) => {
		const h = uploadGeometry(scene, renderer, label, data);
		handles.push(h);
		return h;
	};
	const floor = new SceneNode({
		name: 'Floor',
		position: [0, -0.1, 0],
		scale: [16, 0.2, 16],
		attachment: { kind: 'mesh', geometry: geometry('Floor', createBoxGeometry(1)), material: material('Floor', pbrMaterial({ baseColor: [0.32, 0.34, 0.38, 1], roughness: 0.9 })), castShadow: false, receiveShadow: true },
	});
	const hemi = new SceneNode({ name: 'Sky', attachment: { kind: 'hemisphere-light', skyColor: [0.55, 0.68, 0.95], groundColor: [0.25, 0.2, 0.17], intensity: 0.5 } });
	const sun = new SceneNode({
		name: 'Sun',
		position: [5, 9, 6],
		attachment: { kind: 'directional-light', color: [1, 0.96, 0.9], intensity: 3, castShadow: true, shadow: { extent: 8, normalBias: 1.5, intensity: 0.8 } },
	});
	const camera = new SceneNode({ name: 'Camera', attachment: { kind: 'camera', fovRad: (45 * Math.PI) / 180, near: 0.1, far: 100, reverseZ: true } });
	scene.add(floor).add(hemi).add(sun).add(camera);
	const orbit = new OrbitController(camera, canvas, { radius: view.radius, theta: 0.3, phi: 1.2, target: view.target });
	const mixer = new AnimationMixer();
	const callbacks: Array<(dt: number) => void> = [];
	let viewCamera = camera;
	let custom: ((camera: SceneNode, aspect: number) => void) | null = null;
	let last = performance.now();
	let raf = 0;
	const frame = (now: number): void => {
		const dt = Math.min(0.1, (now - last) / 1000);
		last = now;
		mixer.update(dt);
		for (const fn of callbacks) fn(dt);
		orbit.update();
		const aspect = (canvas.width || 1) / (canvas.height || 1);
		if (custom) custom(viewCamera, aspect);
		else renderer.render(scene, viewCamera, aspect);
		raf = requestAnimationFrame(frame);
	};
	raf = requestAnimationFrame(frame);
	return {
		renderer,
		scene,
		mixer,
		backendKind: backend.kind,
		camera,
		material,
		geometry,
		onFrame: (fn) => void callbacks.push(fn),
		view: (n) => void (viewCamera = n ?? camera),
		aspect: () => (canvas.width || 1) / (canvas.height || 1),
		renderWith: (fn) => void (custom = fn),
		dispose() {
			cancelAnimationFrame(raf);
			orbit.dispose();
			mixer.dispose();
			for (const h of handles) h.release();
			scene.dispose();
			renderer.dispose();
		},
	};
}

// ---------------------------------------------------------------- people

type Rig = Human;
const LOOKS: HumanLook[] = [
	{ shirt: [0.85, 0.3, 0.22], skin: SKIN_TONES[0]!, hair: HAIR_COLORS[0]! },
	{ shirt: [0.2, 0.45, 0.8], skin: SKIN_TONES[2]!, hair: HAIR_COLORS[2]!, pants: [0.3, 0.27, 0.22] },
	{ shirt: [0.3, 0.62, 0.32], skin: SKIN_TONES[3]!, hair: HAIR_COLORS[3]! },
	{ shirt: [0.9, 0.75, 0.25], skin: SKIN_TONES[1]!, hair: HAIR_COLORS[1]!, pants: [0.2, 0.2, 0.22] },
	{ shirt: [0.55, 0.32, 0.75], skin: SKIN_TONES[4]!, hair: HAIR_COLORS[4]! },
	{ shirt: [0.25, 0.7, 0.7], skin: SKIN_TONES[5]!, hair: HAIR_COLORS[5]!, pants: [0.35, 0.33, 0.3] },
	{ shirt: [0.92, 0.92, 0.9], skin: SKIN_TONES[6]!, hair: HAIR_COLORS[6]! },
];
const person = (stage: Stage, look: number, x: number): Rig => makeHuman(stage, stage.scene.root, LOOKS[look % LOOKS.length]!, x);

const play = (mixer: AnimationMixer, clip: AnimationClip): AnimationAction => mixer.clipAction(clip).play();

// ---------------------------------------------------------------- /animation/three-import

/** A scene shaped like one Three.js builds: a skinned person, a morphing blob, a lamp, a sign, a cube, a camera, and their clips. */
function threeScene(): ThreeObject3DLike {
	const node = (name: string, extra: Partial<ThreeObject3DLike> = {}, p: Vec3 = [0, 0, 0]): ThreeObject3DLike => ({
		name,
		position: { x: p[0], y: p[1], z: p[2] },
		quaternion: { x: 0, y: 0, z: 0, w: 1 },
		scale: { x: 1, y: 1, z: 1 },
		children: [],
		...extra,
	});
	// A person, as Three.js would hold one: a Bone hierarchy and four SkinnedMeshes sharing its Skeleton (skin,
	// shirt, trousers, shoes) with 8-bit normalized weights, at x = -0.45, and the face as plain meshes on the head bone.
	const X0 = -0.45;
	const boneNodes = new Map<string, ThreeObject3DLike>();
	for (const [name, parent, p] of HUMAN_BONES) {
		const pp = parent ? HUMAN_BONES.find((b) => b[0] === parent)![2] : [0, 0, 0];
		const bone = node(name, { type: 'Bone' }, [p[0] - pp[0]!, p[1] - pp[1]!, p[2] - pp[2]!]);
		boneNodes.set(name, bone);
		if (parent) (boneNodes.get(parent)!.children as ThreeObject3DLike[]).push(bone);
	}
	const armature = node('Armature', { children: [boneNodes.get('Hips')!] }, [X0, 0, 0]);
	const bones = HUMAN_BONES.map(([name]) => boneNodes.get(name)!);
	const skeleton = { bones, boneInverses: HUMAN_BONES.map(([, , p]) => ({ elements: translation(-X0 - p[0], -p[1], -p[2]) })) };
	const colors: Record<string, { r: number; g: number; b: number }> = {
		skin: { r: 0.85, g: 0.62, b: 0.48 },
		shirt: { r: 0.22, g: 0.5, b: 0.9 },
		pants: { r: 0.16, g: 0.16, b: 0.2 },
		shoes: { r: 0.07, g: 0.06, b: 0.055 },
		hair: { r: 0.2, g: 0.12, b: 0.07 },
		eye: { r: 0.95, g: 0.95, b: 0.93 },
		pupil: { r: 0.05, g: 0.04, b: 0.035 },
		lips: { r: 0.62, g: 0.3, b: 0.3 },
	};
	const people = Object.entries(humanBodyGeometry()).map(([part, g]) =>
		node(`Body ${part}`, {
			type: 'SkinnedMesh',
			geometry: {
				attributes: {
					position: { array: g.positions, itemSize: 3 },
					normal: { array: g.normals, itemSize: 3 },
					skinIndex: { array: g.joints!, itemSize: 4 },
					skinWeight: { array: Uint8Array.from(g.weights!, (w) => Math.round(w * 255)), itemSize: 4, normalized: true },
				},
				index: { array: g.indices, itemSize: 1 },
			},
			material: { type: 'MeshStandardMaterial', color: colors[part]!, roughness: part === 'shoes' ? 0.45 : 0.75, metalness: 0 },
			skeleton,
			bindMatrix: { elements: translation(X0, 0, 0) },
			castShadow: true,
			receiveShadow: true,
		}, [X0, 0, 0]),
	);
	const facePart = createSphereGeometry(1, 16, 12);
	const faceGeometry = {
		attributes: { position: { array: facePart.positions, itemSize: 3 }, normal: { array: facePart.normals, itemSize: 3 } },
		index: { array: facePart.indices, itemSize: 1 },
	};
	const headRest = HUMAN_BONES.find((b) => b[0] === 'Head')![2];
	for (const [mat, p, sc] of FACE)
		(boneNodes.get('Head')!.children as ThreeObject3DLike[]).push(
			node(`Face ${mat}`, { geometry: faceGeometry, material: { type: 'MeshStandardMaterial', color: colors[mat]!, roughness: 0.5, metalness: 0 }, scale: { x: sc[0], y: sc[1], z: sc[2] } }, [p[0] - headRest[0], p[1] - headRest[1], p[2] - headRest[2]]),
		);
	// The person's clips, written as Three.js tracks: 'RightArm.quaternion', 'Hips.position', ….
	const { joints: names } = createHumanJoints();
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
		asThree(waveClip(names)),
		asThree(walkClip(names)),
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
	return node('Scene', { children: [armature, ...people, blob, lamp, sign, cube, cam, plan], animations });
}

async function threeImportDemo(stage: Stage, ui: DemoUI): Promise<void> {
	const imported = importThreeScene(threeScene(), stage.scene, { renderer: stage.renderer });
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
	ui.info(
		`<p>The person is four Three.js <code>SkinnedMesh</code>es (skin, shirt, trousers, shoes) sharing one 30-bone <code>Skeleton</code>, with 8-bit weights; the face is plain meshes on the head bone. The blob has two whole-shape morph targets, <i>puff</i> and <i>squash</i>. ` +
			`<code>importThreeScene()</code> brought them over, with the sign, the cube, a <code>PerspectiveCamera</code> and an <code>OrthographicCamera</code>, and <code>importThreeAnimations()</code> converted ${clips.length} clips, binding tracks by their Three.js names. ` +
			`<i>Wave</i> and <i>Walk</i> move the person\u2019s bones (<code>'RightArm.quaternion'</code>, <code>'Hips.position'</code>, \u2026). <i>Glow</i> animates a material and a light, and <i>Bob</i> uses Three.js\u2019s smooth interpolation. ` +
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
	const rigs: Rig[] = [];
	const xs = (count: number) => Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * 0.85);
	// The clip is made for a source skeleton that is never shown; groupClip() copies it onto every person.
	const source = createHumanJoints();
	const motions = [walkClip(source.joints), idleClip(source.joints), bowClip(source.joints)];
	let motion = motions[0]!;
	let group: AnimationClip | null = null;
	let action: AnimationAction | null = null;
	let solo: AnimationAction | null = null;
	const layout = (): void => xs(rigs.length).forEach((x, i) => rigs[i]!.root.setPosition(x, 0, 0));
	const regroup = (): void => {
		const time = action?.time ?? 0, scale = action?.timeScale ?? 1, paused = action?.paused ?? false;
		if (group) stage.mixer.uncacheClip(group);
		group = groupClip(motion, source.root, rigs.map((r) => r.root), `Crowd of ${rigs.length}`);
		action = stage.mixer.clipAction(group).play();
		action.time = time;
		action.timeScale = scale;
		action.paused = paused;
		ui.status(`1 action · ${group.tracks.length} tracks · ${rigs.length} characters · speed ×${scale.toFixed(2)}`);
	};
	const add = (): void => {
		if (rigs.length >= LOOKS.length) return;
		rigs.push(person(stage, rigs.length, 0));
		layout();
		regroup();
	};
	for (let i = 0; i < 5; i++) rigs.push(person(stage, i, 0));
	layout();
	regroup();
	ui.choice(['Walk', 'Stand', 'Bow'], (i) => {
		motion = motions[i]!;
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
	ui.button('Add a character', add);
	ui.button('Remove one', () => {
		if (rigs.length <= 1) return;
		const r = rigs.pop()!;
		stage.scene.root.remove(r.root);
		r.root.dispose();
		layout();
		regroup();
	});
	ui.button('First one waves on their own', (b) => {
		const first = rigs[0]!;
		if (solo) {
			solo.fadeOut(0.3);
			solo = null;
		} else {
			// retargetClip: a clip made for the source skeleton, on one person, as its own action blended over the
			// group's. Weight 6 against the walk's 1 lets the wave win on the joints both animate.
			solo = stage.mixer.clipAction(retargetClip(waveClip(source.joints), source.root, first.root)).reset().play();
			solo.weight = 6;
		}
		b.setAttribute('aria-pressed', String(solo !== null));
	}, false);
	ui.info(
		`<p>Every person walks with one clip through <b>one action</b>, made by <code>groupClip()</code>, the counterpart of Three.js\u2019s <code>AnimationObjectGroup</code>. ` +
			`Pausing, speed and fades apply to the whole crowd at once. Adding or removing a character rebuilds the group clip, and the crowd keeps its place in time.</p>` +
			`<p><code>retargetClip()</code> moves a clip made for one skeleton onto another. Here the first person waves on their own, as a second action blended over the group\u2019s walk.</p>`,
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
	const ours = person(stage, 1, -0.6);
	const theirs = person(stage, 0, 0.6);
	// A three-second routine: a twist, a side bend, then a stretch. Its keys fall between the cut points below.
	const routine = routineClip(ours.joints);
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
		const orange = theirLen > 0 ? `${(playing[1]?.time ?? 0).toFixed(2)} of ${theirLen.toFixed(2)} s` : 'one key kept, so it holds one pose';
		ui.status(`blue: ${ourTime.toFixed(2)} of ${(b - a).toFixed(2)} s · orange: ${orange}`);
	});
	ui.info(
		`<p><b>Blue</b> plays <code>subclip(clip, name, start, end)</code>: each track gets a key at both ends of the cut that keeps the curve as it was, so the cut moves exactly as that part of the whole clip, and loops back to the pose it started at.</p>` +
			`<p><b>Orange</b> does what Three.js\u2019s <code>AnimationUtils.subclip</code> does: it keeps only the keys inside the cut. Here the routine\u2019s keys fall between the cut points, so its cuts start late, end early, and jump when they loop.</p>`,
	);
}

// ---------------------------------------------------------------- /animation/skeleton-helper

async function skeletonHelperDemo(stage: Stage, ui: DemoUI): Promise<void> {
	const rig = person(stage, 3, -0.55);
	const plain = person(stage, 4, 0.55);
	const waving = play(stage.mixer, waveClip(rig.joints));
	const swaying = play(stage.mixer, walkClip(plain.joints));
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
		const v = !rig.body.visible;
		for (const r of [rig, plain]) for (const m of r.meshes) m.visible = v;
		b.setAttribute('aria-pressed', String(v));
	}, true);
	ui.button('Pause', (b) => {
		waving.paused = swaying.paused = !waving.paused;
		b.setAttribute('aria-pressed', String(waving.paused));
	}, false);
	ui.info(
		`<p><code>createSkeletonHelper(scene, renderer, source)</code> draws a bone from each joint to each of its child joints. Its source can be a skin\u2019s joints (left: a person\u2019s 30 joints, from the hips up the spine to the head, out through the shoulders to the hands, and down the legs to the toes) or a node, whose skinned meshes it finds (right, walking).</p>` +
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
	const dense = person(stage, 1, -1.4);
	const lean = person(stage, 2, 0);
	const fromJSON = person(stage, 0, 1.4);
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
		position: [2.35, 0.75, -1.3],
		attachment: { kind: 'mesh', geometry: blobGeo, material: stage.material('Blob', { ...pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.35 }), vertexColors: true }), castShadow: true, receiveShadow: true, morphWeights: new Float32Array(3) },
	});
	stage.scene.add(blob);
	const morphs = createMorphSequenceClips(blob, 1.5)[0]!; // the clip "blob"
	const slowMorphs = scaleClip(morphs, 3); // the same clip, three times as long
	let morphAction = play(stage.mixer, morphs);

	// A 60 fps bake of the wave: what many exporters write. optimizeClip() keeps only the keys the curve needs.
	const baked = bake(walkClip(dense.joints), 60);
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
			`<p><b>Blue</b> plays a walk baked at 60 fps, a key every frame. <b>Green</b> plays <code>optimizeClip(clip, tolerance)</code> of it: it drops each key the curve passes through anyway, ` +
				`checking every key it drops against the line that replaces it, rotations sign-blind (<i>q</i> and \u2212<i>q</i> are one turn). Three.js\u2019s <code>optimize()</code> only drops keys equal to their neighbours, and has no tolerance.</p>` +
				`<p><b>Orange</b> plays the green clip after <code>clipToJSON()</code>, <code>JSON.stringify()</code> and <code>clipFromJSON()</code>: the format Three.js\u2019s <code>AnimationClip.toJSON()</code> writes and <code>AnimationClip.parse()</code> reads, bound by joint names. The first track:</p>` +
				`<pre style="white-space: pre-wrap; word-break: break-all">${escapeHTML(jsonText.slice(0, 220))}\u2026</pre>` +
				`<p>The <b>blob</b> has three morph targets, <i>blob1</i> to <i>blob3</i>, each changing its shape and its vertex colors (the material has <code>vertexColors: true</code>). ` +
				`<code>createMorphSequenceClips(node, fps)</code> (Three.js <code>CreateClipsFromMorphTargetSequences</code>) groups them by name into one clip, <i>blob</i>, that shows them in turn; <i>Slow morphs</i> plays <code>scaleClip(clip, 3)</code> of it. ` +
				`<i>Mixer</i> sets <code>mixer.timeScale</code>, and <i>Each pass 1 s</i> calls <code>action.setDuration()</code>.</p>` +
				`<p><code>validateClip()</code> of the green clip: ${problems.length ? problems.map(escapeHTML).join('; ') : 'no problems'}. Of a broken one:</p>` +
				`<ul>${validateClip(broken).map((p) => `<li>${escapeHTML(p)}</li>`).join('')}</ul>`,
		);
	}
	showInfo();
}

// Each view's target sits left of its scene, so the scene shows to the right of the button panel.
const DEMOS: Record<AnimationDemoId, { view: { radius: number; target: Vec3 }; run: (stage: Stage, ui: DemoUI) => Promise<void> }> = {
	'three-import': { view: { radius: 5.6, target: [-0.9, 1, 0] }, run: threeImportDemo },
	'object-group': { view: { radius: 4.6, target: [-0.85, 0.95, 0] }, run: objectGroupDemo },
	subclip: { view: { radius: 3.4, target: [-0.6, 1.05, 0] }, run: subclipDemo },
	'skeleton-helper': { view: { radius: 3.4, target: [-0.6, 1.05, 0] }, run: skeletonHelperDemo },
	smooth: { view: { radius: 8.5, target: [-1.8, 1, 0] }, run: smoothDemo },
	'clip-tools': { view: { radius: 6, target: [-0.9, 1, 0] }, run: clipToolsDemo },
};

/** Starts the animation route `id` on `canvas`. */
export async function mountAnimationDemo(canvas: HTMLCanvasElement, id: AnimationDemoId, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const demo = DEMOS[id];
	const stage = await createStage(canvas, preferred, demo.view);
	await demo.run(stage, ui);
	return { backendKind: stage.backendKind, dispose: () => stage.dispose() };
}
