// The demo site's Gaussian splats route (/splats/): a tree and a galaxy made of soft ellipsoids by code, and the visitor's own captures.
import { SceneNode, pbrMaterial } from '../src/core/index.ts';
import { createSphereGeometry } from '../src/renderer/index.ts';
import { createSplats, type SplatData, type SplatReader, type Splats } from '../src/splats/index.ts';
import { createStage, type DemoUI } from './stage.ts';

type Vec3 = [number, number, number];
/** Gathers splats: where, how long along each of three directions at right angles, and their color. */
function gather(): { add(p: Vec3, way: Vec3, long: number, wide: number, color: readonly [number, number, number, number]): void; data(): SplatData } {
	const positions: number[] = [], shapes: number[] = [], colors: number[] = [];
	return {
		// Long along `way`, and round about it; or flat, when `long` is less than `wide`.
		add(p, way, long, wide, color) {
			const l = Math.hypot(...way) || 1, [x, y, z] = way.map((v) => v / l) as Vec3, a = long * long - wide * wide, b = wide * wide;
			positions.push(...p);
			shapes.push(a * x * x + b, a * x * y, a * x * z, a * y * y + b, a * y * z, a * z * z + b);
			colors.push(...color.map((c) => Math.max(0, Math.min(255, Math.round(c * 255)))));
		},
		data: () => ({ count: positions.length / 3, positions: new Float32Array(positions), shapes: new Float32Array(shapes), colors: new Uint8Array(colors) }),
	};
}
/** The same numbers every time. */
const dice = (seed: number) => (): number => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** A tree in blossom, on a mound of grass. */
function tree(): SplatData {
	const random = dice(7), spread = (): number => random() + random() + random() - 1.5, { add, data } = gather();
	const tips: Vec3[] = [];
	const grow = (p: Vec3, way: Vec3, long: number, thick: number, depth: number): void => {
		const steps = Math.ceil(long / 0.035);
		let at = p, w = way;
		for (let i = 0; i < steps; i++) {
			w = [w[0] + spread() * 0.05, w[1] + spread() * 0.04 + 0.006, w[2] + spread() * 0.05];
			const l = Math.hypot(...w), t = thick * (1 - (0.35 * i) / steps);
			w = [w[0] / l, w[1] / l, w[2] / l];
			at = [at[0] + w[0] * 0.035, at[1] + w[1] * 0.035, at[2] + w[2] * 0.035];
			for (let k = 0; k < 2 + depth; k++) {
				const a = random() * Math.PI * 2, side: Vec3 = [Math.cos(a), 0, Math.sin(a)], lit = 0.55 + 0.3 * side[0] + 0.25 * side[2] + 0.2 * spread();
				add([at[0] + side[0] * t, at[1], at[2] + side[2] * t], w, 0.035, Math.max(0.006, t * 0.4), [0.36 * lit, 0.24 * lit, 0.18 * lit, 0.95]);
			}
		}
		if (depth <= 1) tips.push(at);
		if (!depth) return;
		for (let i = 0, n = depth > 3 ? 4 : 3; i < n; i++) { const a = ((i + random() * 0.7) / n) * Math.PI * 2, out = 0.55 + random() * 0.35; grow(at, [w[0] * 0.6 + Math.cos(a) * out, w[1] * 0.75 + 0.12, w[2] * 0.6 + Math.sin(a) * out], long * (0.62 + random() * 0.15), thick * 0.6, depth - 1); }
	};
	grow([0, 0.12, 0], [0.05, 1, 0], 0.95, 0.11, 4);
	for (const tip of tips)
		for (let i = 0; i < 190; i++) {
			const p: Vec3 = [tip[0] + spread() * 0.3, tip[1] + spread() * 0.22, tip[2] + spread() * 0.3], lit = 0.72 + 0.16 * (p[1] - tip[1]) * 5 + 0.1 * spread(), deep = random();
			add(p, [spread(), spread() + 0.3, spread()], 0.006, 0.019 + random() * 0.012, [Math.min(1, lit * 1.05), lit * (0.6 + 0.25 * deep), lit * (0.7 + 0.18 * deep), 0.85]);
		}
	for (let i = 0; i < 42_000; i++) {
		const a = random() * Math.PI * 2, r = Math.sqrt(random()) * 2.3, x = Math.cos(a) * r, z = Math.sin(a) * r, y = 0.16 * Math.exp(-r * r * 0.5) + 0.02, lit = 0.55 + 0.45 * random(), edge = Math.min(1, (2.35 - r) * 2.5);
		if (random() < 0.09) add([x, y + 0.05, z], [spread(), 1, spread()], 0.005, 0.016, [0.95 * lit + 0.05, 0.68 * lit, 0.76 * lit, 0.9 * edge]);
		else add([x, y + 0.03 * random(), z], [spread() * 0.5, 1, spread() * 0.5], 0.04 + 0.03 * random(), 0.006, [0.24 * lit, 0.46 * lit, 0.14 * lit, 0.9 * edge]);
	}
	return data();
}
/** A galaxy with two arms. */
function galaxy(): SplatData {
	const random = dice(3), spread = (): number => (random() + random() + random() + random() - 2) * 0.7, { add, data } = gather();
	for (let i = 0; i < 90_000; i++) {
		const core = random() < 0.2, x = spread() * 0.5, z = spread() * 0.5, r = core ? Math.hypot(x, z) : 0.2 + 2.4 * random() ** 0.8, a = core ? Math.atan2(z, x) : (i % 2) * Math.PI + r * 2.1 + (spread() * 0.75) / (0.5 + r * 0.4);
		const p: Vec3 = [Math.cos(a) * r, 1.4 + spread() * (core ? 0.26 : 0.07), Math.sin(a) * r], hot = Math.exp(-r * 1.5), pink = random() < 0.05 && !core;
		add(p, [-Math.sin(a), 0, Math.cos(a)], 0.02 + 0.035 * random() * (1 - hot), 0.008 + 0.01 * random(), pink ? [1, 0.35, 0.55, 0.5] : [0.45 + 0.55 * hot + 0.1 * spread(), 0.55 + 0.3 * hot, 1 - 0.4 * hot, 0.28 + 0.35 * random() ** 3]);
	}
	return data();
}

export async function mountSplatsDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const stage = await createStage(canvas, preferred, { radius: 6.5, target: [0, 1.4, 0], theta: 0.4, phi: 1.3 });
	const { scene, renderer } = stage;
	const holder = new SceneNode({ name: 'Splats' }), ball = new SceneNode({ name: 'Ball', scale: [0.28, 0.28, 0.28], attachment: { kind: 'mesh', geometry: stage.geometry('Ball', createSphereGeometry(1, 40, 28)), material: stage.material('Ball', pbrMaterial({ baseColor: [0.9, 0.6, 0.2, 1], metallic: 0.7, roughness: 0.25 })), castShadow: true, receiveShadow: true } });
	scene.add(holder).add(ball);
	let splats: Splats | null = null, turning = true, time = 0;
	const floor = scene.root.children.find((n) => n.name === 'Floor')!;
	const show = (data: SplatData, name: string, space = false): void => {
		floor.visible = !space;
		scene.background = space ? [0.003, 0.004, 0.01] : [0.055, 0.075, 0.105];
		splats?.dispose();
		splats = createSplats(scene, renderer, data);
		if (data.down) splats.node.setQuaternion(1, 0, 0, 0);
		holder.setScale(1, 1, 1).setPosition(0, 0, 0).add(splats.node);
		ui.status(`${name}: ${data.count.toLocaleString('en')} splats`);
	};
	/** Fits a capture by where most of it is, as some splats are always far off. */
	const fit = ({ positions, count, down }: SplatData): void => {
		const range = [0, 1, 2].map((k) => { const all = Float32Array.from({ length: Math.min(count, 50_000) }, (_, i) => positions[Math.floor((i * count) / Math.min(count, 50_000)) * 3 + k]! * (down && k ? -1 : 1)).sort(); return [all[Math.floor(all.length * 0.04)]!, all[Math.floor(all.length * 0.96)]!] as const; });
		const s = 4 / Math.max(...range.map(([a, b]) => b - a), 1e-6), middle = range.map(([a, b]) => (a + b) / 2);
		holder.setScale(s, s, s).setPosition(-middle[0]! * s, 1.4 - middle[1]! * s, -middle[2]! * s);
	};
	ui.choice(['Tree', 'Galaxy'], (i) => show(i ? galaxy() : tree(), i ? 'Galaxy' : 'Tree', !!i));
	const picker = Object.assign(document.createElement('input'), { type: 'file', accept: '.spz,.ply,.splat,.ksplat' });
	const open = async (file: File): Promise<void> => {
		const read = await import('../src/splats/read.ts'), reader = ({ spz: read.spz, ply: read.splatPLY, splat: read.splat, ksplat: read.ksplat } as Record<string, SplatReader | undefined>)[/\.(\w+)$/.exec(file.name)?.[1]?.toLowerCase() ?? ''];
		if (!reader) return ui.status('Captures end in .spz, .ply, .splat or .ksplat.');
		ui.status(`Opening ${file.name}…`);
		try {
			const data = await reader(new Uint8Array(await file.arrayBuffer()));
			show(data, file.name);
			fit(data);
		} catch (error) {
			ui.status(`${file.name} didn't open: ${error instanceof Error ? error.message : String(error)}`);
		}
	};
	picker.onchange = () => void (picker.files?.[0] && open(picker.files[0]));
	ui.button('Open a capture…', () => picker.click());
	ui.button('Ball', (b) => { ball.visible = !ball.visible; b.setAttribute('aria-pressed', String(ball.visible)); }, true);
	ui.button('Turning', (b) => { turning = !turning; b.setAttribute('aria-pressed', String(turning)); }, true);
	const over = (e: DragEvent): void => e.preventDefault();
	const drop = (e: DragEvent): void => { e.preventDefault(); if (e.dataTransfer?.files[0]) void open(e.dataTransfer.files[0]); };
	canvas.addEventListener('dragover', over);
	canvas.addEventListener('drop', drop);
	stage.keep(() => (canvas.removeEventListener('dragover', over), canvas.removeEventListener('drop', drop)));
	stage.onFrame((dt) => {
		time += dt;
		if (turning) stage.orbit.theta += dt * 0.12;
		ball.setPosition(Math.cos(time * 0.7) * 1.3, 1.2 + Math.sin(time * 1.1) * 0.5, Math.sin(time * 0.7) * 1.3);
	});
	ui.info(
		`<p><b>Gaussian splats</b> are how photos of a real place or thing become 3D: a cloud of soft, colored ellipsoids. These two are made by code; <b>open a capture</b> of your own (SPZ, PLY, SPLAT or KSPLAT), or drop it here. It stays on this device.</p>` +
			`<details><summary>More about it</summary>` +
			`<p>They are put in order again as you turn, in a Web Worker, and only 4 bytes a splat go to the GPU. Solid things hide them, and are hidden by them: watch the ball go through.</p></details>`,
	);
	return {
		backendKind: stage.backendKind,
		dispose() {
			splats?.dispose();
			stage.dispose();
		},
	};
}
