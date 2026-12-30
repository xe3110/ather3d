// The demo site's particles route (/particles/): fire and smoke, snow by the hundred thousand on the GPU, balls that
// pile up and are pushed about, and sparks that bounce.
import { SceneNode, pbrMaterial, unlitMaterial } from '../src/core/index.ts';
import { additiveBlend, createBoxGeometry, createSphereGeometry, uploadTexture } from '../src/renderer/index.ts';
import { bounceAhead, bounceOff, bumpEachOther, createGPUParticles, createParticles, farthestFirst, glowTexture, meshCollider, movingCollider, planeCollider, sphereCollider, type Particles } from '../src/particles/index.ts';
import { createConeGeometry, createCylinderGeometry, createTorusGeometry } from '../src/shapes/index.ts';
import { Raycaster } from '../src/spatial/index.ts';
import { createStage, type DemoUI } from './stage.ts';

export async function mountParticlesDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const stage = await createStage(canvas, preferred, { radius: 9, target: [0, 1.4, 0], theta: 0.4, phi: 1.25 });
	const { scene, renderer, camera } = stage;
	const glow = uploadTexture(scene, renderer, 'Glow', glowTexture());
	stage.keep(() => glow.release());
	/** A ball as it looks in the sun, for sprites, which take no light themselves. */
	const shaded = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), pen = shaded.getContext('2d')!, shine = pen.createRadialGradient(40, 18, 2, 32, 32, 34);
	for (const [at, color] of [[0, '#fff'], [0.12, '#ff9a78'], [0.45, '#d8452a'], [0.85, '#7c1c10'], [1, '#4a120c']] as const) shine.addColorStop(at, color);
	pen.fillStyle = shine;
	pen.arc(32, 32, 31, 0, Math.PI * 2);
	pen.fill();
	const round = uploadTexture(scene, renderer, 'Shaded ball', { width: 64, height: 64, format: 'rgba8unorm-srgb', data: new Uint8Array(pen.getImageData(0, 0, 64, 64).data.buffer), generateMipmaps: true });
	stage.keep(() => round.release());
	const stone = stage.material('Stone', pbrMaterial({ baseColor: [0.36, 0.35, 0.34, 1], roughness: 0.9 })), wood = stage.material('Wood', pbrMaterial({ baseColor: [0.23, 0.1, 0.04, 1], roughness: 0.85 })), roof = stage.material('Roof', pbrMaterial({ baseColor: [0.35, 0.09, 0.06, 1], roughness: 0.8 })), steel = stage.material('Steel', pbrMaterial({ baseColor: [0.62, 0.66, 0.72, 1], metallic: 0.9, roughness: 0.3 }));
	const box = stage.geometry('Box', createBoxGeometry(1)), log = stage.geometry('Log', createCylinderGeometry(0.09, 0.11, 1.3, 14)), peak = stage.geometry('Peak', createConeGeometry(1.75, 1.2, 4)), ball = stage.geometry('Ball', createSphereGeometry(1, 40, 28)), ring = stage.geometry('Ring', createTorusGeometry(0.9, 0.16));
	const raycaster = new Raycaster();
	type Part = NonNullable<ConstructorParameters<typeof SceneNode>[0]>;
	const solid = (geometry: typeof box, material: typeof stone, at: Part): SceneNode => new SceneNode({ ...at, attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true } });

	let set = new SceneNode(), flying: Particles[] = [], move: (dt: number) => void = () => {}, note = '', cost = 0;
	const clear = (): void => {
		for (const p of flying) p.dispose();
		flying = [];
		set.parent?.remove(set);
		scene.add((set = new SceneNode({ name: 'Set' })));
		move = () => {};
	};
	const scenes: Array<[label: string, make: () => void]> = [
		['Fire & smoke', () => {
			for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2, tilt = 0.95; set.add(solid(log, wood, { position: [Math.cos(a) * 0.32, 0.32, Math.sin(a) * 0.32], quaternion: [Math.sin(a) * -Math.sin(tilt / 2), 0, Math.cos(a) * Math.sin(tilt / 2), Math.cos(tilt / 2)] })); }
			for (let i = 0; i < 11; i++) { const a = (i / 11) * Math.PI * 2; set.add(solid(ball, stone, { position: [Math.cos(a) * 1.05, 0.12, Math.sin(a) * 1.05], scale: [0.24, 0.17 + 0.05 * (i % 3), 0.22] })); }
			const light = new SceneNode({ name: 'Firelight', position: [0, 1, 0], attachment: { kind: 'point-light', color: [1, 0.5, 0.16], intensity: 14, range: 9, castShadow: false } });
			set.add(light);
			const smoke = createParticles(scene, renderer, { max: 260, rate: 26, life: [3, 5], origin: [0, 1.4, 0], radius: 0.22, spread: 0.2, speed: [0.7, 1.1], gravity: [0.12, 0.1, 0], spin: [-0.5, 0.5], angle: [0, 6], sizes: [0.5, 1.3, 2.2], colors: [[0.2, 0.19, 0.2, 0], [0.17, 0.17, 0.18, 0.2], [0.2, 0.2, 0.22, 0]], material: unlitMaterial({ baseColorTexture: glow }) });
			const fire = createParticles(scene, renderer, { max: 500, rate: 190, life: [0.6, 1.25], origin: [0, 0.3, 0], radius: 0.34, spread: 0.18, speed: [1, 2.1], gravity: [0, 0.7, 0], sizes: [0.75, 0.6, 0.12], colors: [[1, 0.42, 0.08, 0.5], [1, 0.2, 0.03, 0.4], [0.7, 0.04, 0, 0]], material: unlitMaterial({ baseColorTexture: glow, blend: additiveBlend }) });
			const sparks = createParticles(scene, renderer, { max: 200, rate: 18, life: [1, 2.4], origin: [0, 0.6, 0], radius: 0.3, spread: 0.6, speed: [1.6, 3.2], gravity: [0.2, -0.5, 0], drag: 0.6, sizes: [0.05, 0.03], colors: [[1, 0.65, 0.2, 1], [1, 0.25, 0.03, 0]], material: unlitMaterial({ baseColorTexture: glow, blend: additiveBlend }) });
			flying = [smoke, fire, sparks];
			let t = 0;
			move = (dt) => {
				t += dt;
				(light.attachment as { intensity: number }).intensity = 13 + 3 * Math.sin(t * 11) * Math.sin(t * 7.3) + 2 * Math.sin(t * 23);
				smoke.update(dt, farthestFirst(camera));
				fire.update(dt);
				sparks.update(dt);
			};
			note = 'fire and sparks add their light; smoke hides what is behind it';
		}],
		['Snow, 100,000', () => {
			const house = new SceneNode({ name: 'House' });
			house.add(solid(box, wood, { position: [0, 0.75, 0], scale: [2.2, 1.5, 2.2] })).add(solid(peak, roof, { position: [0, 2.1, 0], quaternion: [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)] }));
			set.add(house);
			set.updateWorldMatrices();
			const snow = createGPUParticles(scene, renderer, { max: 100_000, rate: 9_000, life: [9, 13], origin: [0, 9, 0], radius: 8, direction: [0.15, -1, 0], spread: 0.25, speed: [0.9, 1.7], sizes: [0.045, 0.045, 0.045, 0.03], colors: [[0.95, 0.97, 1, 0], [0.95, 0.97, 1, 1], [0.95, 0.97, 1, 1], [0.95, 0.97, 1, 1], [0.95, 0.97, 1, 0]], material: unlitMaterial({ baseColorTexture: glow, alphaMode: 'mask', alphaCutoff: 0.3 }), collide: bounceAhead([planeCollider(), meshCollider(raycaster, house)], { bounce: 0, friction: 1 }) });
			flying = [snow];
			move = (dt) => snow.update(dt);
			note = 'each flake is written once, and lands on the roof';
		}],
		['Pile of balls', () => {
			const paddle = solid(box, steel, { name: 'Paddle', position: [0, 0.35, 0], scale: [5.4, 0.7, 0.16] });
			for (const [x, z, w, d] of [[0, 3, 6.3, 0.3], [0, -3, 6.3, 0.3], [3, 0, 0.3, 5.7], [-3, 0, 0.3, 5.7]] as const) set.add(solid(box, stone, { position: [x, 0.3, z], scale: [w, 0.6, d] }));
			set.add(paddle);
			set.updateWorldMatrices();
			const walls = [planeCollider(), planeCollider([1, 0, 0], -2.85), planeCollider([-1, 0, 0], -2.85), planeCollider([0, 0, 1], -2.85), planeCollider([0, 0, -1], -2.85), movingCollider(paddle, meshCollider(raycaster, paddle))];
			const balls = createParticles(scene, renderer, { max: 900, rate: 90, life: 1e6, origin: [0, 5, 0], radius: 1.4, direction: [0, -1, 0], speed: [0, 1], gravity: [0, -9.8, 0], scale: [0.75, 1.25], sizes: [0.26], colors: [[1, 1, 1, 1]], material: unlitMaterial({ baseColorTexture: round, alphaMode: 'mask', alphaCutoff: 0.5 }), collide: bounceOff(walls, { bounce: 0.35, friction: 0.25 }), together: bumpEachOther({ bounce: 0.3 }) });
			flying = [balls];
			let t = 0;
			move = (dt) => {
				t += dt;
				const a = t * 0.7;
				paddle.setQuaternion(0, Math.sin(a / 2), 0, Math.cos(a / 2));
				balls.update(dt);
			};
			note = 'they push each other apart, and the paddle pushes them';
		}],
		['Bouncing sparks', () => {
			const hoop = solid(ring, steel, { position: [0, 2.2, 0] });
			set.add(hoop).add(solid(ball, stone, { position: [-1.7, 0.6, 0.4], scale: [0.9, 0.9, 0.9] }));
			set.updateWorldMatrices();
			const sparks = createParticles(scene, renderer, { max: 3000, rate: 700, life: [2, 3.6], origin: [0, 4.3, 0], radius: 0.05, direction: [0, 1, 0], spread: 0.5, speed: [1.2, 3], gravity: [0, -7, 0], sizes: [0.1, 0.07, 0.03], colors: [[1, 0.85, 0.5, 1], [1, 0.45, 0.1, 1], [0.6, 0.06, 0.01, 0]], material: unlitMaterial({ baseColorTexture: glow, blend: additiveBlend }), collide: bounceOff([planeCollider(), sphereCollider([-1.7, 0.6, 0.4], 1.8), movingCollider(hoop, meshCollider(raycaster, hoop))], { bounce: 0.6, friction: 0.05, radius: 0.2 }) });
			flying = [sparks];
			let t = 0;
			move = (dt) => {
				t += dt;
				const a = Math.PI / 2 + Math.sin(t) * 0.5;
				hoop.setQuaternion(Math.sin(a / 2), 0, 0, Math.cos(a / 2));
				sparks.update(dt);
			};
			note = 'off the floor, a ball, and a hoop that tilts';
		}],
	];
	const lamps = scene.root.children.filter((n) => n.name === 'Sun' || n.name === 'Sky');
	let wait = 0;
	clear();
	ui.choice(scenes.map(([label]) => label), (i) => {
		clear();
		// Fire at night, sparks at dusk, the others by day.
		for (const { attachment } of lamps) if (attachment && 'intensity' in attachment) (attachment as { intensity: number }).intensity = (attachment.kind === 'directional-light' ? 3 : 0.5) * [0.07, 1, 1, 0.3][i]!;
		scene.background = i % 3 ? [0.055, 0.075, 0.105] : [0.008, 0.011, 0.02];
		scenes[i]![1]();
		cost = wait = 0;
	});
	ui.button('Burst', () => flying.at(-1)?.emit(200));
	let on = true;
	ui.button('Flowing', (b) => {
		on = !on;
		b.setAttribute('aria-pressed', String(on));
		for (const p of flying) (rates.get(p) ?? rates.set(p, p.settings.rate).get(p)), (p.settings.rate = on ? rates.get(p)! : 0);
	}, true);
	const rates = new WeakMap<Particles, number>();
	stage.onFrame((dt) => {
		const from = performance.now();
		move(dt);
		cost += (performance.now() - from - cost) * 0.05;
		if ((wait -= dt) > 0) return;
		wait = 0.25;
		ui.status(`${flying.reduce((n, p) => n + p.count, 0).toLocaleString('en')} alive, ${cost.toFixed(1)} ms of script a frame: ${note}`);
	});
	ui.info(
		`<p><code>createParticles()</code> and <code>createGPUParticles()</code> draw a whole system in one call, as sprites that face you or as any shape. The second writes each particle only once, when it is born, and the vertex shader does the rest.</p>` +
			`<details><summary>More about it</summary>` +
			`<p>They <b>bounce</b> off planes, balls and any mesh, moving or not, and <code>bumpEachOther()</code> makes them pile up. Each of these is a function of its own that apps without it don't carry.</p></details>`,
	);
	return {
		backendKind: stage.backendKind,
		dispose() {
			for (const p of flying) p.dispose();
			stage.dispose();
		},
	};
}
