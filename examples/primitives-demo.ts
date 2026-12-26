// The demo site's primitives route (/primitives/): lines, points and sprites, drawn, lit by shadows, and picked.
import { SceneNode, pbrMaterial, type GeometryData, type MaterialData, type ResourceHandle } from '../src/core/index.ts';
import { createSphereGeometry, uploadTexture } from '../src/renderer/index.ts';
import { useMeshDeformation } from '../src/animation/index.ts';
import { lineGeometry, lineMaterial, pointsGeometry, pointsMaterial, spriteGeometry, spriteMaterial } from '../src/primitives/index.ts';
import { Raycaster, type RaycastHit } from '../src/spatial/index.ts';
import { createStage, type DemoUI } from './animation-demos.ts';

export const PRIMITIVES_DEMO = {
	id: 'primitives',
	title: 'Lines, points & sprites',
	blurb: 'Wide, dashed and world-unit lines, instanced point clouds and sprites, with their shadows, a morphing line, and picking by click.',
} as const;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const mutable = (h: ResourceHandle<MaterialData>): Mutable<MaterialData> => h.value as Mutable<MaterialData>;

/** HSV hue `h` (0–1) at full saturation, as linear RGB. */
const hue = (h: number): [number, number, number] => {
	const c = (k: number) => Math.max(0, Math.min(1, Math.abs(((h * 6 + k) % 6) - 3) - 1));
	return [c(0), c(4), c(2)].map((v) => v ** 2.2) as [number, number, number];
};

/** A soft round dot, white, its alpha falling off to the edge: what the sprites draw. */
function glowTexture(size = 64): { width: number; height: number; format: 'rgba8unorm-srgb'; data: Uint8Array } {
	const data = new Uint8Array(size * size * 4);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
			const a = Math.max(0, 1 - r) ** 1.6;
			data.set([255, 255, 255, Math.round(a * 255)], (y * size + x) * 4);
		}
	}
	return { width: size, height: size, format: 'rgba8unorm-srgb', data };
}

export async function mountPrimitivesDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	useMeshDeformation();
	const stage = await createStage(canvas, preferred, { radius: 13, target: [0, 1.4, 0] });
	const { scene } = stage;
	const add = (name: string, geometry: GeometryData, material: ResourceHandle<MaterialData>, extra: { position?: [number, number, number]; castShadow?: boolean; instances?: Float32Array; morphWeights?: Float32Array } = {}): SceneNode => {
		const node = new SceneNode({
			name,
			position: extra.position ?? [0, 0, 0],
			attachment: {
				kind: 'mesh',
				geometry: stage.geometry(name, geometry),
				material,
				castShadow: extra.castShadow ?? true,
				receiveShadow: false,
				...(extra.instances ? { instances: extra.instances } : {}),
				...(extra.morphWeights ? { morphWeights: extra.morphWeights } : {}),
			},
		});
		scene.add(node);
		return node;
	};

	// A helix 6 pixels wide, its colors running round the hue wheel.
	const turns = 4, steps = 480;
	const helix: number[] = [], helixColors: number[] = [];
	for (let i = 0; i <= steps; i++) {
		const t = i / steps, a = t * turns * Math.PI * 2;
		helix.push(Math.cos(a) * 1.6, 0.4 + t * 3, Math.sin(a) * 1.6);
		helixColors.push(...hue(t));
	}
	const helixMat = stage.material('Helix', lineMaterial({ lineWidth: 6, vertexColors: true }));
	add('Helix', lineGeometry(helix, 'strip', { colors: helixColors }), helixMat);

	// A dashed ring round it, its dashes marching (dashOffset).
	const ring: number[] = [];
	for (let i = 0; i < 160; i++) {
		const a = (i / 160) * Math.PI * 2;
		ring.push(Math.cos(a) * 3.4, 0.06, Math.sin(a) * 3.4);
	}
	const ringMat = stage.material('Ring', lineMaterial({ baseColor: [1, 0.72, 0.18, 1], lineWidth: 4, dashSize: 0.35, gapSize: 0.25 }));
	add('Ring', lineGeometry(ring, 'loop'), ringMat, { castShadow: false });

	// A path 0.12 world units wide, which thins with distance as a real ribbon would.
	const path: number[] = [];
	for (let i = 0; i <= 120; i++) {
		const x = -5.5 + (i / 120) * 11;
		path.push(x, 0.35 + 0.25 * Math.sin(x * 1.3), -4.6 + 0.4 * Math.cos(x * 0.9));
	}
	add('Path', lineGeometry(path, 'strip'), stage.material('Path', lineMaterial({ baseColor: [0.3, 0.95, 0.5, 1], lineWidth: 0.12, worldUnits: true })));

	// A wave its morph target bends: a wide line that follows its morph weight.
	const wave: number[] = [], bend: number[] = [];
	for (let i = 0; i <= 100; i++) {
		const x = -4 + i * 0.08;
		wave.push(x, 1, 3.9);
		bend.push(0, 0.9 * Math.sin(x * 1.4), 0);
	}
	const waveWeights = new Float32Array([0]);
	const waveGeometry: GeometryData = { ...lineGeometry(wave, 'strip'), morphTargets: [{ positions: new Float32Array(bend) }] };
	add('Wave', waveGeometry, stage.material('Wave', lineMaterial({ baseColor: [0.25, 0.8, 1, 1], lineWidth: 5 })), { morphWeights: waveWeights });

	// A point cloud drawn three times (instances), each point shrinking with distance.
	let seed = 11;
	const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
	const cloud: number[] = [], cloudColors: number[] = [];
	while (cloud.length < 1500 * 3) {
		const [x, y, z] = [rnd(), rnd(), rnd()];
		if (x * x + y * y + z * z > 1) continue;
		cloud.push(x * 0.8, y * 0.8, z * 0.8);
		cloudColors.push(...hue(0.55 + 0.25 * (y + 1) * 0.5));
	}
	const instances = new Float32Array(48);
	[[-4.2, 1.6, 0.4], [0, 4.6, 0], [4.2, 1.6, -0.4]].forEach(([x, y, z], k) => instances.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x!, y!, z!, 1], k * 16));
	const clouds = add('Clouds', pointsGeometry(cloud, { colors: cloudColors }), stage.material('Clouds', pointsMaterial({ pointSize: 0.07, vertexColors: true })), { instances });

	// Sprites: soft dots that always face the camera, blended.
	const glow = uploadTexture(scene, stage.renderer, 'Glow', glowTexture());
	const sprite = spriteGeometry();
	const sprites = [[-2.4, 3.6, 2.2, [1, 0.45, 0.3]], [2.6, 2.9, 2.0, [0.5, 0.6, 1]], [0.4, 0.5, -2.6, [1, 0.9, 0.4]]] as const;
	sprites.forEach(([x, y, z, color], k) => {
		const node = add(`Sprite ${k + 1}`, sprite, stage.material(`Sprite ${k + 1}`, spriteMaterial({ baseColorTexture: glow, baseColor: [...color, 1] })), { position: [x, y, z], castShadow: false });
		node.setScale(0.9, 0.9, 0.9);
	});

	// Picking: a click casts a ray from the camera; lines are hit by their drawn width.
	const marker = add('Marker', createSphereGeometry(0.08), stage.material('Marker', pbrMaterial({ baseColor: [1, 1, 1, 1], emissiveFactor: [1, 1, 1] })), { castShadow: false });
	marker.visible = false;
	const raycaster = new Raycaster();
	raycaster.camera = stage.camera;
	raycaster.params.line.threshold = 0.02;
	raycaster.params.points.threshold = 0.04;
	const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
	const pick = (clientX: number, clientY: number): void => {
		const rect = canvas.getBoundingClientRect();
		const cam = stage.camera, m = cam.worldMatrix, att = cam.attachment;
		if (att?.kind !== 'camera') return;
		const tan = Math.tan(att.fovRad / 2), aspect = rect.width / rect.height;
		const nx = ((clientX - rect.left) / rect.width) * 2 - 1, ny = 1 - ((clientY - rect.top) / rect.height) * 2;
		const [cx, cy] = [nx * tan * aspect, ny * tan];
		const dir: [number, number, number] = [0, 1, 2].map((r) => m[r]! * cx + m[4 + r]! * cy - m[8 + r]!) as [number, number, number];
		const len = Math.hypot(...dir);
		raycaster.viewportHeight = canvas.height;
		marker.visible = false;
		scene.update();
		hit.node = null;
		hit.distance = Infinity;
		const found = raycaster.raycastNodeFirst(scene.root, { origin: [m[12]!, m[13]!, m[14]!], direction: [dir[0] / len, dir[1] / len, dir[2] / len] }, hit);
		// The raycaster filled it in (TypeScript still sees the null set above).
		const node = hit.node as SceneNode | null;
		if (!found || !node || node.name === 'Floor') {
			ui.status(found ? 'Hit: the floor. Click a line, a point or a sprite.' : 'Nothing there. Click a line, a point or a sprite.');
			return;
		}
		marker.visible = true;
		marker.setPosition(hit.point[0], hit.point[1], hit.point[2]);
		const what =
			hit.primitive === 'line' ? `segment from vertex ${hit.index}` : hit.primitive === 'point' ? `point ${hit.index}${hit.instanceIndex !== undefined && hit.instanceIndex >= 0 ? ` of cloud ${hit.instanceIndex + 1}` : ''}` : hit.primitive === 'sprite' ? `UV (${hit.u.toFixed(2)}, ${hit.v.toFixed(2)})` : `triangle ${hit.triangleIndex}`;
		ui.status(`Hit: ${node.name} (${hit.primitive}), ${what}, ${hit.distance.toFixed(2)} away`);
	};
	let down: { x: number; y: number } | null = null;
	const onDown = (e: PointerEvent) => void (down = { x: e.clientX, y: e.clientY });
	const onUp = (e: PointerEvent) => {
		if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) pick(e.clientX, e.clientY);
		down = null;
	};
	canvas.addEventListener('pointerdown', onDown);
	canvas.addEventListener('pointerup', onUp);

	// Motion: the dashes march, the wave bends, the clouds turn.
	let march = true, bending = true, time = 0;
	stage.onFrame((dt) => {
		time += dt;
		if (march) mutable(ringMat).dashOffset = -time * 0.6;
		if (bending) waveWeights[0] = Math.sin(time * 1.6);
		// Turning the node turns its instances round the helix.
		clouds.setQuaternion(0, Math.sin(time * 0.15), 0, Math.cos(time * 0.15));
	});

	// The first is chosen at once: the helix starts 6 pixels wide.
	ui.choice(['Helix 6 px', 'Helix 12 px', 'Helix 3 px'], (i) => void (mutable(helixMat).lineWidth = [6, 12, 3][i]!));
	ui.button('Dashes march', (b) => b.setAttribute('aria-pressed', String((march = !march))), true);
	ui.button('Wave bends', (b) => b.setAttribute('aria-pressed', String((bending = !bending))), true);
	ui.status('Click a line, a point or a sprite to pick it.');
	ui.info(
		`<p>The <b>helix</b> is a line 6 pixels wide with round ends and vertex colors; the <b>ring</b> is dashed (its dashes march by <code>dashOffset</code>); the green <b>path</b> is 0.12 world units wide, so it thins with distance; the blue <b>wave</b> is a wide line that follows its morph target.</p>` +
			`<p>The <b>clouds</b> are one point geometry drawn as three instances, and the glowing dots are <b>sprites</b>. Lines and points cast shadows as wide as they are drawn.</p>` +
			`<p><b>Click</b> to pick: lines are hit by their drawn width in pixels (<code>raycaster.viewportHeight</code>), points within the threshold, and sprites on their quad, all through the BVH.</p>`,
	);

	return {
		backendKind: stage.backendKind,
		dispose() {
			canvas.removeEventListener('pointerdown', onDown);
			canvas.removeEventListener('pointerup', onUp);
			glow.release();
			stage.dispose();
		},
	};
}
