// The demo site's rendering route (/rendering/): fog, clipping planes, tone mapping, a render target, post-processing
// and WebXR, each switched on and off from the panel.
import { SceneNode, pbrMaterial, unlitMaterial, type ClipPlane, type GeometryData, type MaterialData, type MeshAttachment, type ResourceHandle, type ToneMapping } from '../src/core/index.ts';
import { createBoxGeometry, createRenderTarget, createSphereGeometry, renderToTarget } from '../src/renderer/index.ts';
import { useClippingPlanes, useFog, useRectAreaLights, useRectAreaLightShadows, useToneMapping } from '../src/shading/index.ts';
import { PostProcessor, bloomPass, depthOfFieldPass, fxaaPass, motionBlurPass, outlinePass, smaaPass, ssaoPass, ssrPass, taaPass, toneMapPass, vignettePass } from '../src/postprocessing/index.ts';
import { WebXRManager } from '../src/xr/index.ts';
import { createStage, type DemoUI } from './animation-demos.ts';

export const RENDERING_DEMO = {
	id: 'rendering',
	title: 'Fog, clipping, tone mapping & more',
	blurb: 'Fog, global and local clipping planes with capped cuts, a rect area light, eight tone-mapping curves, a render target shown on a screen, post-processing (bloom, ambient occlusion, reflections, depth of field, motion blur, outlines, and three kinds of antialiasing), and WebXR.',
} as const;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const mutable = (h: ResourceHandle<MaterialData>): Mutable<MaterialData> => h.value as Mutable<MaterialData>;
type Vec3 = [number, number, number];

const BG: Vec3 = [0.055, 0.075, 0.105];
const TONES: readonly ToneMapping[] = ['aces', 'aces-filmic', 'agx', 'neutral', 'reinhard', 'cineon', 'linear', 'none'];

export async function mountRenderingDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	useFog();
	useClippingPlanes();
	useToneMapping();
	// The rect light's code loads on demand; waiting for it shows the light from the first frame.
	await Promise.all([useRectAreaLights(), useRectAreaLightShadows()]);
	const stage = await createStage(canvas, preferred, { radius: 14, target: [0, 1.5, -2] }, { xrCompatible: true });
	const { scene, renderer } = stage;
	scene.background = BG;

	const add = (name: string, geometry: GeometryData, material: ResourceHandle<MaterialData>, position: Vec3, scale: Vec3 = [1, 1, 1], castShadow = true): SceneNode => {
		const node = new SceneNode({ name, position, scale, attachment: { kind: 'mesh', geometry: stage.geometry(name, geometry), material, castShadow, receiveShadow: true } });
		scene.add(node);
		return node;
	};
	const box = createBoxGeometry(1);

	// A long ground and two rows of pillars running into the distance, for the fog to swallow.
	const groundMat = stage.material('Ground', pbrMaterial({ baseColor: [0.32, 0.34, 0.38, 1], roughness: 0.9 }));
	add('Ground', box, groundMat, [0, -0.21, -30], [120, 0.2, 120], false);
	for (let i = 0; i < 14; i++) {
		const z = 2 - i * 4.5;
		const tint: [number, number, number, number] = [0.35 + 0.4 * ((i * 37) % 10) / 10, 0.4, 0.75 - 0.4 * ((i * 53) % 10) / 10, 1];
		const m = stage.material(`Pillar ${i}`, pbrMaterial({ baseColor: tint, roughness: 0.6 }));
		add(`Pillar L${i}`, box, m, [-4.5, 2, z], [1, 4, 1]);
		add(`Pillar R${i}`, box, m, [4.5, 2, z], [1, 4, 1]);
	}

	// A metal sphere with a turning bite cut out by its own clipping plane (its shadow cut too), capped so it stays solid.
	const sphereMat = stage.material('Cut sphere', pbrMaterial({ baseColor: [1, 0.55, 0.2, 1], metallic: 0.7, roughness: 0.3, clipShadows: true, clipCaps: true }));
	add('Cut sphere', createSphereGeometry(1.4), sphereMat, [0, 1.5, 0]);

	// Glowing spheres brighter than white: what tone mapping compresses and bloom spreads.
	const glow = (name: string, color: Vec3, position: Vec3) => add(name, createSphereGeometry(0.35), stage.material(name, pbrMaterial({ baseColor: [0, 0, 0, 1], emissiveFactor: color })), position, [1, 1, 1], false);
	glow('Glow warm', [3, 1.1, 0.25], [-2.4, 0.6, 2.2]);
	glow('Glow cool', [0.25, 0.9, 3], [2.4, 0.6, 2.2]);
	const orbiter = glow('Glow green', [0.4, 2.6, 0.6], [0, 3.4, 0]);

	// A warm softbox: a rect area light facing the sphere, with a glowing panel where it is. Its light, its
	// rectangular highlight on the metal sphere and its soft shadows follow the panel's shape.
	const at: Vec3 = [3.1, 2.2, 1.2];
	const yaw = Math.atan2(at[0], at[2]); // turns its -Z toward the sphere
	const softbox = new SceneNode({ name: 'Softbox', position: at, quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], attachment: { kind: 'rect-area-light', color: [1, 0.78, 0.55], intensity: 8, width: 2.4, height: 1.5, castShadow: true } });
	softbox.add(new SceneNode({ name: 'Softbox panel', position: [0, 0, 0.03], scale: [2.4, 1.5, 0.05], attachment: { kind: 'mesh', geometry: stage.geometry('Softbox panel', box), material: stage.material('Softbox panel', unlitMaterial({ baseColor: [2.5, 1.95, 1.4, 1] })), castShadow: false, receiveShadow: false } }));
	scene.add(softbox);

	// A screen showing the scene from overhead, drawn into a render target each frame.
	const target = createRenderTarget(scene, renderer, { width: 512, height: 288, label: 'Overhead' });
	const top = new SceneNode({ name: 'Overhead camera', position: [0, 22, -8], quaternion: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true } });
	scene.add(top);
	const screen = add('Screen', box, stage.material('Screen', unlitMaterial({ baseColor: [1, 1, 1, 1], baseColorTexture: target.texture, toneMapped: false })), [0, 3.2, -7], [4.8, 2.7, 0.05], false);
	const frame = add('Screen frame', box, stage.material('Screen frame', pbrMaterial({ baseColor: [0.05, 0.05, 0.06, 1], roughness: 0.4 })), [0, 3.2, -7.06], [5.1, 3, 0.05]);

	const floorMat = (scene.root.children.find((n) => n.name === 'Floor')!.attachment as MeshAttachment).material;

	// State the panel changes.
	let pp: PostProcessor | null = null;
	/** The passes that are on, by their buttons' labels. */
	const post = new Set<string>();
	let smoothing = 0;
	let tv = true;
	let localClip = true;
	const buildPost = (): void => {
		pp?.dispose();
		pp = null;
		// Reflections need something smooth to show in.
		for (const m of [groundMat, floorMat]) mutable(m).roughness = post.has('Reflections') ? 0.15 : 0.9;
		if (!post.size && !smoothing) return;
		pp = new PostProcessor(renderer, { width: canvas.width, height: canvas.height, hdr: true });
		if (post.has('Ambient occlusion')) pp.addPass(ssaoPass({ radius: 1 }));
		if (post.has('Reflections')) pp.addPass(ssrPass({ intensity: 2 }));
		if (smoothing === 3) pp.addPass(taaPass());
		if (post.has('Motion blur')) pp.addPass(motionBlurPass({ shutter: 1 }));
		if (post.has('Depth of field')) pp.addPass(depthOfFieldPass({ focus: 14, aperture: 0.03 }));
		if (post.has('Bloom')) pp.addPass(bloomPass({ threshold: 1, strength: 0.8 }));
		pp.addPass(toneMapPass({ toneMapping: renderer.toneMapping ?? 'aces', exposure: renderer.toneMappingExposure ?? 1 }));
		if (smoothing === 1) pp.addPass(fxaaPass());
		if (smoothing === 2) pp.addPass(smaaPass());
		if (post.has('Outline')) pp.addPass(outlinePass({ nodes: [frame], hiddenColor: [0.2, 0.5, 1] }));
		if (post.has('Vignette')) pp.addPass(vignettePass({ offset: 0.55, darkness: 0.6 }));
	};

	// Motion: the sphere's plane turns, the green light circles.
	let time = 0;
	const animate = (dt: number): void => {
		time += dt;
		const a = time * 0.7;
		// Keeps the side away from a point that circles the sphere's rim: a bite 0.6 deep turns round it.
		const n: ClipPlane = [-Math.cos(a), 0, -Math.sin(a), 0.8];
		mutable(sphereMat).clippingPlanes = localClip ? [n] : [];
		orbiter.setPosition(Math.cos(time * 0.9) * 2.6, 3.4, Math.sin(time * 0.9) * 2.6);
	};
	stage.onFrame(animate);

	const draw = (camera: SceneNode, aspect: number): void => {
		screen.visible = frame.visible = tv;
		if (tv) {
			// The screen can't show itself while it is being drawn into.
			screen.visible = false;
			renderToTarget(renderer, scene, top, target);
			screen.visible = true;
		}
		if (pp) {
			pp.resize(canvas.width, canvas.height);
			pp.render(scene, camera, aspect);
		} else renderer.render(scene, camera, aspect);
	};
	stage.renderWith(draw);

	// The panel.
	ui.choice(['No fog', 'Linear fog', 'Exp² fog'], (i) => {
		scene.fog = i === 0 ? null : i === 1 ? { kind: 'linear', color: BG, near: 8, far: 45 } : { kind: 'exp2', color: BG, density: 0.045 };
	});
	ui.row();
	ui.button('Local clip (sphere)', (b) => b.setAttribute('aria-pressed', String((localClip = !localClip))), true);
	ui.button('Global clip (y ≤ 2.5)', (b) => {
		const on = !renderer.clippingPlanes?.length;
		renderer.clippingPlanes = on ? [[0, -1, 0, 2.5]] : [];
		b.setAttribute('aria-pressed', String(on));
	}, false);
	ui.row();
	ui.choice(TONES, (i) => {
		renderer.toneMapping = TONES[i]!;
		buildPost();
	});
	ui.row();
	ui.choice(['Exposure 1', 'Exposure 0.5', 'Exposure 2'], (i) => {
		renderer.toneMappingExposure = [1, 0.5, 2][i]!;
		buildPost();
	});
	ui.row();
	for (const name of ['Bloom', 'Ambient occlusion', 'Reflections', 'Depth of field', 'Motion blur', 'Outline', 'Vignette'])
		ui.button(name, (b) => {
			if (!post.delete(name)) post.add(name);
			b.setAttribute('aria-pressed', String(post.has(name)));
			buildPost();
		}, false);
	ui.row();
	ui.choice(['No post antialiasing', 'FXAA', 'SMAA', 'Temporal'], (i) => {
		smoothing = i;
		buildPost();
	});
	ui.row();
	ui.button('Render-target screen', (b) => b.setAttribute('aria-pressed', String((tv = !tv))), true);
	ui.button('Rect light', (b) => b.setAttribute('aria-pressed', String((softbox.visible = !softbox.visible))), true);

	// WebXR: offered only where the browser can start a session on this backend.
	const xr = new WebXRManager(renderer);
	let last = 0;
	xr.on('sessionend', () => {
		xr.setAnimationLoop(null);
		stage.renderWith(draw);
		ui.status('Left VR.');
	});
	void xr.isSupported('immersive-vr').then((ok) => {
		if (!ok) return ui.status(`WebXR VR isn't available in this browser on ${stage.backendKind}.`);
		ui.button('Enter VR', async () => {
			try {
				await xr.enterSession('immersive-vr', { referenceSpace: 'local-floor' });
				stage.renderWith(() => {}); // the headset's frames draw the scene now
				xr.setAnimationLoop((t, xrFrame) => {
					animate(last ? Math.min(0.1, (t - last) / 1000) : 0);
					last = t;
					if (xrFrame) xr.renderXR(scene, xrFrame);
				});
			} catch (err) {
				ui.status(`Couldn't start VR: ${err instanceof Error ? err.message : String(err)}`);
			}
		});
	});

	ui.info(
		`<p><b>Fog</b> fades the pillars into the sky color by distance from the camera: linear from 8 to 45 units, or exp² at density 0.045.</p>` +
			`<p><b>Clipping:</b> the orange sphere has its own turning plane, which cuts its shadow too (<code>clipShadows</code>), and a lid closes the cut (<code>clipCaps</code>); the global plane cuts every material above y = 2.5 but never shadows.</p>` +
			`<p><b>Tone mapping</b> compresses the glowing spheres, which are many times brighter than white. <b>Post-processing</b> renders in HDR and runs the passes that are switched on: ambient occlusion where the pillars meet the ground, reflections in the ground (made smooth for it), depth of field focused 14 units away, motion blur on what turns and circles, an outline around the screen (blue where something hides it), and antialiasing.</p>` +
			`<p>The <b>rect light</b> is a softbox: soft light shaped by the panel, a rectangular highlight on the metal sphere, and soft shadows that sharpen where objects meet the ground.</p>` +
			`<p>The <b>screen</b> shows the scene from overhead, drawn into a render target every frame. <b>Enter VR</b> appears where the browser supports WebXR on this backend.</p>`,
	);

	return {
		backendKind: stage.backendKind,
		dispose() {
			xr.dispose();
			pp?.dispose();
			target.dispose();
			stage.dispose();
		},
	};
}
