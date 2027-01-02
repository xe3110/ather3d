// The demo site's effects route (/effects/): light shafts in haze, a lens flare, a 3D texture, stencils, and a panel with
// buttons and a text box that stands in the scene.
import { SceneNode, customMaterial, pbrMaterial, unlitMaterial, type GeometryData, type MaterialData, type ResourceHandle } from '../src/core/index.ts';
import { quatFromAxisAngle, type Quat, type Vec3 } from '../src/math/index.ts';
import { PostProcessor, lensFlarePass, toneMapPass, volumetricPass } from '../src/postprocessing/index.ts';
import { createBoxGeometry, createSphereGeometry, createVolumeTexture, useStencil } from '../src/renderer/index.ts';
import { add, clamp, dot, f32, lightDir, mix, sampleTexture, scale, swizzle1, vec3f, vec4FromVec3, worldNormal, worldPos } from '../src/shading/index.ts';
import { createDiscGeometry, createDodecahedronGeometry, createIcosahedronGeometry, createOctahedronGeometry, createTorusGeometry } from '../src/shapes/index.ts';
import { button, createPanel, label, textBox } from '../src/ui/index.ts';
import { createStage, type DemoUI } from './stage.ts';

const turned = (axis: Vec3, a: number): Quat => quatFromAxisAngle([0, 0, 0, 1], axis, a);

/** Veins of marble, `n` cells a side, which join at opposite sides. */
function marble(n: number): Uint8Array {
	let seed = 5;
	const grain = Float32Array.from({ length: 4096 }, () => (seed = (seed * 16807) % 2147483647) / 2147483647);
	const smooth = (t: number): number => t * t * (3 - 2 * t), data = new Uint8Array(n ** 3);
	/** Noise of `cells` lumps a side. */
	const noise = (x: number, y: number, z: number, cells: number): number => {
		const at = [x, y, z].map((v) => (v / n) * cells), low = at.map(Math.floor), part = at.map((v, k) => smooth(v - low[k]!));
		let sum = 0;
		for (let c = 0; c < 8; c++) {
			const on = [c & 1, (c >> 1) & 1, c >> 2], [i, j, k] = low.map((v, a) => (v + on[a]!) % cells) as Vec3;
			sum += grain[(i + j * 16 + k * 256) & 4095]! * part.reduce((w, p, a) => w * (on[a] ? p : 1 - p), 1);
		}
		return sum;
	};
	for (let z = 0, o = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const rough = noise(x, y, z, 4) + noise(x, y, z, 8) / 2 + noise(x, y, z, 16) / 4;
		data[o++] = 255 * Math.abs(Math.sin(((x + y) / n) * 2 * Math.PI + rough * 5)) ** 0.6;
	}
	return data;
}

export async function mountEffectsDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	// Before the stage starts its renderer.
	useStencil();
	const stage = await createStage(canvas, preferred, { radius: 11, target: [0, 1.6, 0] }), { scene, renderer, camera, orbit } = stage;
	const find = (name: string): SceneNode => scene.root.children.find((n) => n.name === name)!;
	const sun = find('Sun'), noon = [...sun.position] as Vec3, shadow = (sun.attachment as { shadow: { extent: number; intensity: number } }).shadow, sky = find('Sky').attachment as { intensity: number }, blue = scene.background!;
	const paint = (name: string, baseColor: MaterialData['baseColor'], more: Partial<MaterialData> = {}): ResourceHandle<MaterialData> => stage.material(name, pbrMaterial({ baseColor, metallic: 0, roughness: 0.5, ...more }));
	const cube = stage.geometry('Cube', createBoxGeometry(1)), orb = stage.geometry('Orb', createSphereGeometry(0.5, 40, 24)), ring = stage.geometry('Ring', createTorusGeometry(1.25, 0.12, 20, 64)), disc = stage.geometry('Disc', createDiscGeometry(1.25, 0, 64));
	const solids = [createDodecahedronGeometry(0.8), createIcosahedronGeometry(0.8), createOctahedronGeometry(0.9)].map((g, i) => stage.geometry(`Solid ${i}`, g));
	const stone = paint('Stone', [0.45, 0.43, 0.4, 1], { roughness: 0.9 }), gold = paint('Gold', [0.9, 0.6, 0.2, 1], { metallic: 0.9, roughness: 0.3 });

	let group = new SceneNode(), stop: (() => void)[] = [], frame: (dt: number, t: number) => void = () => {}, time = 0;
	const mesh = (geometry: ResourceHandle<GeometryData>, material: ResourceHandle<MaterialData>, position: Vec3, size: Vec3 = [1, 1, 1], quaternion: Quat = [0, 0, 0, 1], order = 0, shadow = true): SceneNode => {
		const n = new SceneNode({ position, scale: size, quaternion, attachment: { kind: 'mesh', geometry, material, castShadow: shadow, receiveShadow: shadow, order } });
		group.add(n);
		return n;
	};
	const look = (theta: number, phi: number, radius: number, y = 1.6): void => void (Object.assign(orbit, { theta, phi, radius }), orbit.target.splice(0, 3, 0, y, 0));
	const clear = (): void => {
		for (const s of stop.splice(0)) s();
		group.parent?.remove(group);
		group.dispose();
		scene.root.add((group = new SceneNode()));
		frame = () => {};
		time = 0;
		stage.renderWith(null);
		sun.setPosition(...noon);
		Object.assign(shadow, { extent: 8, intensity: 0.8 });
		sky.intensity = 0.5;
		scene.background = blue;
	};
	/** Draws through passes that work on the light before tone mapping. */
	const through = (pass: Parameters<PostProcessor['addPass']>[0]): void => {
		const post = new PostProcessor(renderer, { width: canvas.width || 1, height: canvas.height || 1, hdr: true }).addPass(pass).addPass(toneMapPass({ toneMapping: 'aces' }));
		stage.renderWith((eye, aspect) => (post.resize(canvas.width || 1, canvas.height || 1), post.render(scene, eye, aspect)));
		stop.push(() => post.dispose());
	};

	const haze = (): void => {
		look(0.16, 1.46, 10, 2.1);
		sky.intensity = 0.12;
		// Past the shadow map all is lit: the air up to the camera too.
		Object.assign(shadow, { extent: 16, intensity: 1 });
		scene.background = [0.012, 0.016, 0.025];
		// A wall with tall, narrow openings.
		for (let i = 0; i < 5; i++) mesh(cube, stone, [-4.8 + i * 2.4, 2, -3], [1.8, 4, 0.5]);
		mesh(cube, stone, [0, 7, -3], [16, 6, 0.5]);
		for (const x of [-7.2, 7.2]) mesh(cube, stone, [x, 2, -3], [1.8, 4, 0.5]);
		const solid = mesh(solids[0]!, gold, [0, 1.6, 0.4]);
		through(volumetricPass({ density: 0.035, anisotropy: 0.4, distance: 22, falloff: 0.1, color: [3.4, 2.9, 2.2] }));
		frame = (_dt, t) => {
			sun.setPosition(3.5 * Math.sin(0.5 + t * 0.25), 3.6, -8);
			solid.setQuaternion(...turned([0.3, 0.9, 0.3], t * 0.4));
		};
		ui.status('The sun shines through a wall’s openings into dusty air, as shafts that turn with it.');
	};
	const flare = (): void => {
		look(0.12, 1.5, 10, 2);
		sky.intensity = 0.25;
		scene.background = [0.03, 0.05, 0.1];
		sun.setPosition(-2, 2.9, -14);
		const moons = [0, 1, 2].map((i) => mesh(i ? solids[i]! : orb, i ? gold : stone, [0, 2, -2], i ? [0.7, 0.7, 0.7] : [1.6, 1.6, 1.6]));
		through(lensFlarePass({ light: sun, color: [1, 0.85, 0.65], size: 0.12 }));
		frame = (_dt, t) => moons.forEach((m, i) => m.setPosition(3.4 * Math.sin(t * 0.4 + i * 2.1), 2.9 + 0.9 * Math.cos(t * 0.3 + i * 2), -2 - i * 0.5).setQuaternion(...turned([0, 1, 0], t * 0.5)));
		ui.status('The flare dims as something passes in front of the sun, and goes when you turn away.');
	};
	let block: ResourceHandle<MaterialData> | null = null;
	const volume = (): void => {
		look(0.3, 1.25, 8.5, 1.3);
		if (!block) {
			const veins = createVolumeTexture(scene, renderer, { width: 64, height: 64, depth: 64, data: marble(64), wrap: 'repeat' });
			stage.keep(() => veins.dispose());
			// Where a point is in the world says where it is in the block of marble.
			const vein = swizzle1(sampleTexture('baseColor', scale(worldPos(), f32(0.4)) as never), 'x');
			const lit = add(f32(0.3), clamp(dot(worldNormal(), lightDir()), 0, 1));
			const color = vec4FromVec3(scale(mix(vec3f(0.1, 0.16, 0.2), vec3f(0.85, 0.83, 0.78), vein), lit), f32(1));
			block = stage.material('Marble', { ...customMaterial({ kind: 'graph', key: 'marble-block', color }), baseColorTexture: veins.texture });
		}
		const all = [mesh(solids[0]!, block, [-2.3, 1.3, 0], [1.25, 1.25, 1.25]), mesh(ring, block, [0, 1.3, 0], [0.75, 0.75, 2.4]), mesh(orb, block, [2.3, 1.3, 0], [2, 2, 2])];
		frame = (_dt, t) => all.forEach((n, i) => n.setQuaternion(...turned([0.2, 0.95, 0.2], t * (0.25 + i * 0.05))));
		ui.status('Cut from one block of 64 × 64 × 64 cells: the veins run through the shapes as they turn.');
	};
	const gates = (): void => {
		look(0, 1.35, 9, 1.6);
		const backs: [number, number, number, number][] = [[0.95, 0.5, 0.18, 1], [0.1, 0.3, 0.75, 1]], spinning: SceneNode[] = [];
		backs.forEach((back, i) => {
			const x = i ? 1.4 : -1.4, ref = i + 1, stencil = { compare: 'equal', ref } as const;
			mesh(ring, gold, [x, 1.6, 1]);
			// The hole is not seen: it marks where what is behind it may be drawn.
			mesh(disc, stage.material(`Hole ${i}`, unlitMaterial({ stencil: { pass: 'replace', ref, hidden: true }, depthWrite: false })), [x, 1.6, 1], undefined, undefined, -1, false);
			mesh(cube, stage.material(`Wall ${i}`, unlitMaterial({ baseColor: back, stencil })), [0, 2, -3.5], [16, 9, 0.1], undefined, 0, false);
			// Both stand in the same place.
			spinning.push(mesh(solids[i]!, paint(`Inside ${i}`, i ? [0.95, 0.85, 0.3, 1] : [0.3, 0.08, 0.35, 1], { stencil }), [0, 1.9, -1.2], [2.2, 2.2, 2.2], undefined, 0, false));
		});
		frame = (_dt, t) => spinning.forEach((n) => n.setQuaternion(...turned([0.3, 0.9, 0.2], t * 0.5)));
		ui.status('Two things stand in one place. Each is seen only through its own ring: turn to look from both.');
	};
	const controls = (): void => {
		// On a phone held upright, the panel stands below, as wide as the screen.
		const tall = canvas.width < canvas.height * 1.1;
		look(0.15, 1.35, tall ? 5.6 : 6.5, tall ? 1.7 : 1.5);
		const colors: [string, MaterialData['baseColor']][] = [['Gold', [0.9, 0.6, 0.2, 1]], ['Sea', [0.05, 0.4, 0.5, 1]], ['Rose', [0.8, 0.15, 0.3, 1]]], m = paint('Shown', colors[0]![1], { roughness: 0.3 });
		const solid = mesh(solids[0]!, m, tall ? [0, 3, -0.6] : [1.5, 1.5, 0]);
		let speed = 0.5, at = 0, angle = 0;
		const title = label('Hello!'), name = textBox({ placeholder: 'Type your name', maxLength: 16, onChange: (v: string) => void panel.set(title, { text: v ? `Hello, ${v}!` : 'Hello!' }) });
		const panel = createPanel(scene, renderer, {
			width: 2.2,
			controls: [
				title,
				name,
				button('Another color', () => void ((m.value as { baseColor: MaterialData['baseColor'] }).baseColor = colors[(at = (at + 1) % colors.length)]![1])),
				button('Stop', (b) => ((speed = speed ? 0 : 0.5), panel.set(b, { label: speed ? 'Stop' : 'Turn' }))),
			],
		});
		panel.node.setPosition(tall ? 0 : -1, tall ? 1.1 : 1.6, tall ? 1 : 0.3).setQuaternion(...turned([0, 1, 0], tall ? 0.1 : 0.2));
		const off = panel.attach(canvas, camera);
		stop.push(() => (off(), panel.dispose()));
		frame = (dt) => solid.setQuaternion(...turned([0.2, 0.95, 0.1], (angle += dt * speed)));
		ui.status('Click the buttons, or the box to type in it. Drag beside the panel to turn the view.');
	};

	const scenes = [haze, flare, volume, gates, controls];
	ui.choice(['Haze', 'Lens flare', '3D texture', 'Stencils', 'Panel'], (i) => (clear(), scenes[i]!()));
	stage.onFrame((dt) => frame(dt, (time += dt)));
	ui.info(
		'<p><b>Haze</b> (<code>volumetricPass()</code>) and the <b>lens flare</b> (<code>lensFlarePass()</code>) are passes of <code>ather3d/postprocessing</code>, which follow the scene’s own lights.</p>' +
			'<p>A <b>3D texture</b> (<code>createVolumeTexture()</code>) has depth: smoke, scans, or stone. <b>Stencils</b> (<code>useStencil()</code>) let one thing decide where another is drawn.</p>' +
			'<p>The <b>panel</b> (<code>ather3d/ui</code>) is part of the scene: it takes mouse, touch and typing, and a headset’s controllers.</p>',
	);
	return {
		backendKind: stage.backendKind,
		dispose() {
			clear();
			stage.dispose();
		},
	};
}
