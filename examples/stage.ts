// What the demo routes stand on: a canvas with a renderer, a camera to orbit with, an animation mixer, and either a plain
// floor under a lamp or a photographed place (place.ts, which loads on demand).
import { SceneGraph, SceneNode, pbrMaterial, type GeometryData, type MaterialData, type ResourceHandle } from '../src/core/index.ts';
import { WebGL2Backend, WebGPUBackend, type GraphicsBackend } from '../src/hal/index.ts';
import { Renderer, createBoxGeometry, registerMaterial, uploadGeometry } from '../src/renderer/index.ts';
import { OrbitController, panZoom } from '../src/controls/index.ts';
import { AnimationMixer } from '../src/animation/index.ts';
import type { PlaceName } from './place.ts';

type Vec3 = [number, number, number];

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
	/** Four arrows over the scene, on touch screens only: `onMove` gets right and forward, −1 to 1. Returns what removes them. */
	pad(onMove: (x: number, y: number) => void): () => void;
}

/** The height of the view, as an angle: `fov`, and more on a tall, narrow screen, so that as much is seen from side to side. */
export const fitFov = (fov: number, aspect: number): number => 2 * Math.atan(Math.tan(fov / 2) * Math.min(1.7, Math.max(1, 1.15 / aspect)));

/** Where the orbiting camera starts: how far from `target`, and its angles around and from straight up. */
export interface StageView {
	readonly radius: number;
	readonly target: Vec3;
	readonly theta?: number;
	readonly phi?: number;
}

export interface Stage {
	readonly renderer: Renderer;
	readonly scene: SceneGraph;
	readonly mixer: AnimationMixer;
	readonly backendKind: string;
	/** The orbiting camera. */
	readonly camera: SceneNode;
	readonly orbit: OrbitController;
	material(label: string, data: MaterialData): ResourceHandle<MaterialData>;
	geometry(label: string, data: GeometryData): ResourceHandle<GeometryData>;
	onFrame(fn: (dt: number) => void): void;
	/** Runs after every `onFrame()`, when all stand where they should: for `embody()`. */
	onPose(fn: (dt: number) => void): void;
	/** Looks through `camera` (a node with a camera attachment), or back through the orbiting one with `null`. */
	view(camera: SceneNode | null): void;
	/** The canvas's width over its height. */
	aspect(): number;
	/** Draws each frame with `fn` (post-processing, say) instead of `renderer.render()`; `null` goes back. */
	renderWith(fn: ((camera: SceneNode, aspect: number) => void) | null): void;
	/** Runs `release` when the stage goes. */
	keep(release: () => void): void;
	dispose(): void;
}

export async function createStage(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', view: StageView, options: { xrCompatible?: boolean; place?: PlaceName; /** `false`: the route brings its own `panZoom()`. */ pan?: false } = {}): Promise<Stage> {
	const backend: GraphicsBackend = preferred === 'webgpu' && 'gpu' in navigator ? new WebGPUBackend(canvas, { xrCompatible: !!options.xrCompatible }) : new WebGL2Backend(canvas);
	const renderer = new Renderer({ backend, shadowMapSize: options.place ? 2048 : 1024, shadowType: 'pcf-soft', ...(options.place ? { ambientIntensity: 0 } : {}) });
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
	const camera = new SceneNode({ name: 'Camera', attachment: { kind: 'camera', fovRad: (45 * Math.PI) / 180, near: 0.1, far: 100, reverseZ: true } });
	scene.add(camera);
	// A photographed place, or a plain floor under a lamp.
	const limits = options.place ? await (await import('./place.ts')).addPlace({ scene, renderer, material, geometry, keep: (release) => void handles.push({ release }) }, options.place) : null;
	if (!limits) {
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
		scene.add(floor).add(hemi).add(sun);
	}
	const finish = options.place ? (await import('./finish.ts')).createFinish(renderer, canvas) : null;
	const orbit = new OrbitController(camera, canvas, { radius: view.radius, minRadius: 0.6, theta: view.theta ?? 0.3, phi: view.phi ?? (limits ? 1.4 : 1.2), target: view.target, ...(limits ? { maxRadius: limits.maxRadius } : {}) });
	const pan = options.pan === false ? null : panZoom(orbit, canvas), lens = camera.attachment as { fovRad: number };
	const mixer = new AnimationMixer();
	const callbacks: Array<(dt: number) => void> = [], poses: Array<(dt: number) => void> = [];
	let viewCamera = camera;
	let custom: ((camera: SceneNode, aspect: number) => void) | null = null;
	let last = performance.now();
	let raf = 0;
	const frame = (now: number): void => {
		const dt = Math.min(0.1, (now - last) / 1000);
		last = now;
		mixer.update(dt);
		for (const fn of callbacks) fn(dt);
		for (const fn of poses) fn(dt);
		// In a place, the camera stays above its ground.
		if (limits) orbit.phi = Math.min(orbit.phi, Math.acos(Math.max(-1, (0.12 - orbit.target[1]) / orbit.radius)));
		// Nor does it slide out of it.
		if (limits) for (let k = 0; k < 3; k++) orbit.target[k] = Math.max(view.target[k]! - 1.5, Math.min(view.target[k]! + 1.5, orbit.target[k]!));
		const aspect = (canvas.width || 1) / (canvas.height || 1);
		lens.fovRad = fitFov(Math.PI / 4, aspect);
		orbit.update();
		if (custom) custom(viewCamera, aspect);
		else (finish ?? renderer).render(scene, viewCamera, aspect);
		raf = requestAnimationFrame(frame);
	};
	raf = requestAnimationFrame(frame);
	return {
		renderer,
		scene,
		mixer,
		backendKind: backend.kind,
		camera,
		orbit,
		material,
		geometry,
		keep: (release) => void handles.push({ release }),
		onFrame: (fn) => void callbacks.push(fn),
		onPose: (fn) => void poses.push(fn),
		view: (n) => void (viewCamera = n ?? camera),
		aspect: () => (canvas.width || 1) / (canvas.height || 1),
		renderWith: (fn) => void (custom = fn),
		dispose() {
			cancelAnimationFrame(raf);
			pan?.dispose();
			orbit.dispose();
			mixer.dispose();
			finish?.dispose();
			for (const h of handles) h.release();
			scene.dispose();
			renderer.dispose();
		},
	};
}
