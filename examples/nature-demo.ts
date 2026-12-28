// The demo site's nature route (/nature/): a photographed meadow, with grass, flowers and a rock standing in it and moving in the
// wind, and animals that walk, graze and look around. The models are made by scripts/bake-nature.mjs.
import { SceneNode, type GeometryData, type MaterialData, type ResourceHandle } from '../src/core/index.ts';
import { embody, type AnimationAction, type AnimationClip } from '../src/animation/index.ts';
import { composeInstanceMatrices, quatFromAxisAngle, type Quat } from '../src/math/index.ts';
import { loadGLB } from '../src/gltf/index.ts';
import { addPerson, loadMotions } from './people.ts';
import { asset } from './place.ts';
import { createStage, type DemoUI, type Stage } from './stage.ts';

type Vec3 = [number, number, number];

/** Numbers from 0 to 1 that look random and are the same every time. */
function dice(seed: number): () => number {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Plants the meadow; returns what moves it: the wind's strength, from 0 up, and the time. */
async function plant(stage: Stage): Promise<{ blow(time: number, strength: number): void; count: number }> {
	const file = await loadGLB(await asset('nature/plants.glb'), stage.scene, stage.renderer), kinds = new Map<string, { geometry: ResourceHandle<GeometryData>; material: ResourceHandle<MaterialData> }>();
	stage.keep(() => file.dispose());
	const walk = (n: SceneNode, name = n.name): void => {
		if (n.attachment?.kind === 'mesh') kinds.set(name, n.attachment), (n.visible = false);
		n.children.forEach((c) => walk(c, c.name.startsWith('gltf') || !c.name ? name : c.name));
	};
	walk(file.root);
	const random = dice(7), REACH = 12, share = matchMedia('(pointer: coarse)').matches ? 0.35 : 1, STRIPS = 7, patches: Array<{ weights: Float32Array; x: number; sign: number; give: number }> = [];
	let count = 0;
	// Each kind stands in strips across the wind, so that a gust passes through the meadow; in each strip half the
	// plants are turned around, and bend the other way about themselves, to the same side.
	const sow = (kind: string, amount: number, size: readonly [number, number], reach: number, give: number, clump: number, wide = 1): void => {
		const { geometry, material } = kinds.get(kind)!, spots = Array.from({ length: clump }, () => [(random() - 0.5) * 2 * reach, (random() - 0.5) * 2 * reach] as const);
		// Sunlit blades glow, the more of them one looks through; from afar the photo's grass is all glow.
		const [near, far] = [1.3, 2.1].map((k) => stage.material(kind, { ...material.value, baseColor: [k, k * 0.98, k * 0.85, 1] })) as [ResourceHandle<MaterialData>, ResourceHandle<MaterialData>];
		const parts = Array.from({ length: STRIPS * 4 }, (): Array<{ position: Vec3; quaternion: Quat; scale: Vec3 }> => []);
		for (let i = 0; i < amount * share; i++) {
			// Thinner toward the edge, where the photo takes over.
			let x: number, z: number;
			if (clump) {
				const at = spots[Math.floor(random() * clump)]!, r = 0.9 * Math.sqrt(-2 * Math.log(1 - random() * 0.98)) * 0.5, a = random() * Math.PI * 2;
				(x = at[0] + Math.cos(a) * r), (z = at[1] + Math.sin(a) * r);
			} else {
				const r = reach * random() ** 0.72, a = random() * Math.PI * 2;
				(x = Math.cos(a) * r), (z = Math.sin(a) * r);
			}
			const back = random() < 0.5, k = (size[0] + (size[1] - size[0]) * random()) * (1 - 0.6 * Math.min(1, Math.hypot(x, z) / reach) ** 3), q: Quat = [0, 0, 0, 1], strip = Math.min(STRIPS - 1, Math.max(0, Math.floor(((x + REACH) / (2 * REACH)) * STRIPS)));
			quatFromAxisAngle(q, [0, 1, 0], (back ? Math.PI : 0) + (random() - 0.5) * 1.4);
			parts[(Math.hypot(x, z) > 5.5 ? STRIPS * 2 : 0) + strip * 2 + +back]!.push({ position: [x, -0.005, z], quaternion: q, scale: [k * wide * (0.8 + random() * 0.5), k, k * wide * (0.8 + random() * 0.5)] });
		}
		parts.forEach((p, i) => {
			if (!p.length) return;
			const weights = new Float32Array(1);
			stage.scene.add(new SceneNode({ name: `${kind} ${i}`, attachment: { kind: 'mesh', geometry, material: i < STRIPS * 2 ? near : far, castShadow: false, receiveShadow: true, instances: composeInstanceMatrices(p), morphWeights: weights } }));
			patches.push({ weights, x: (((i >> 1) % STRIPS) / STRIPS) * 2 * REACH, sign: i % 2 ? -1 : 1, give });
			count += p.length;
		});
	};
	sow('grass_midb', 1500, [1, 1.7], REACH, 0.8, 0, 1.9);
	sow('grass_smallb', 1300, [1.2, 2], REACH, 0.7, 0, 1.9);
	sow('grass_talla', 2600, [0.6, 1.1], REACH, 1, 0, 2.4);
	sow('grass_tallb', 2600, [0.6, 1.1], REACH, 1, 0, 2.4);
	sow('grass_tallc', 3000, [0.7, 1.3], REACH, 1, 0, 2.4);
	sow('celandine_a', 90, [0.7, 1], 6, 0.5, 9);
	sow('celandine_b', 90, [0.7, 1], 6, 0.5, 9);
	sow('celandine_e', 80, [0.8, 1.1], 6, 0.5, 9);
	sow('dandelion_c', 40, [1, 1.5], 5, 0.5, 14);
	const rock = kinds.get('rock_rock03')!;
	stage.scene.add(new SceneNode({ name: 'Rock', position: [-2.7, -0.12, -2.3], scale: [0.62, 0.62, 0.62], attachment: { kind: 'mesh', geometry: rock.geometry, material: rock.material, castShadow: true, receiveShadow: true } }));
	return {
		count,
		blow(time, strength) {
			for (const p of patches) {
				const gust = 0.45 + 0.35 * Math.sin(time * 0.9 - p.x * 0.55) + 0.2 * Math.sin(time * 0.37 + p.x * 0.2);
				p.weights[0] = p.sign * p.give * strength * (gust * 0.55 + 0.07 * Math.sin(time * 5.3 - p.x * 1.7) * gust);
			}
		},
	};
}

/** What an animal does, over and over: a clip, for some seconds, going forward at some speed (m/s). */
type Step = readonly [clip: string, seconds: number, speed?: number, turn?: number];

async function addAnimal(stage: Stage, id: string, position: Vec3, heading: number, life: readonly Step[], scale = 1): Promise<{ update(dt: number): void; startle(): void }> {
	const { root, animations, dispose } = await loadGLB(await asset(`nature/${id}.glb`), stage.scene, stage.renderer, { castShadow: true, receiveShadow: true }).then((f) => ({ root: f.root, animations: f.animations, dispose: () => f.dispose() }));
	stage.keep(dispose);
	root.setScale(scale, scale, scale);
	// Their pictures show the coat's hairs apart, with the dark between them; light the whole the way a coat is.
	const coats = new Map<MaterialData, ResourceHandle<MaterialData>>(), dress = (n: SceneNode): void => {
		const m = n.attachment?.kind === 'mesh' ? n.attachment.material.value : undefined;
		if (n.attachment?.kind === 'mesh' && m?.baseColorTexture) {
			if (!coats.has(m)) coats.set(m, stage.material('Coat', { ...m, baseColor: [1.7, 1.65, 1.6, 1] }));
			n.attachment = { ...n.attachment, material: coats.get(m)! };
		}
		n.children.forEach(dress);
	};
	dress(root);
	const actions = new Map<string, AnimationAction>(animations.map((c: AnimationClip) => [c.name, stage.mixer.clipAction(c)]));
	// Its neck, ears and tail are its own to move; the legs and the back belong to the clip, which has the hooves on the ground.
	const joints: SceneNode[] = [], find = (n: SceneNode): void => (/^(Neck|Head|Ear|Tail)/.test(n.name) && joints.push(n), n.children.forEach(find));
	find(root);
	const seed = Math.round(position[0] * 991 + position[2] * 7919), body = embody(root, { seed, joints }), random = dice(seed);
	stage.onPose((dt) => body.update(dt));
	let step = 0, left = life[0]![1] * (0.5 + random()), speed = 0, now = actions.get(life[0]![0])!, [x, , z] = position;
	now.play();
	const change = (name: string): void => {
		const next = actions.get(name) ?? now;
		if (next === now) return;
		now.fadeOut(0.5);
		next.reset().play().fadeIn(0.5);
		now = next;
	};
	return {
		update(dt) {
			// It walks as fast as it steps, by its own clock.
			dt *= now.timeScale = body.tempo;
			left -= dt;
			if (left <= 0) {
				step = (step + 1) % life.length;
				// A walk has to come full circle; everything else lasts as long as it likes.
				left = life[step]![1] * (life[step]![2] ? 1 : 0.5 + random() * 1.1);
				change(life[step]![0]);
			}
			const [, , want = 0, turn = 0] = life[step]!;
			speed += (want - speed) * Math.min(1, dt * 4);
			heading += turn * dt * (want ? speed / want : 1);
			x += Math.sin(heading) * speed * dt;
			z += Math.cos(heading) * speed * dt;
			root.setPosition(x, position[1], z);
			root.setQuaternion(0, Math.sin(heading / 2), 0, Math.cos(heading / 2));
		},
		startle() {
			left = 0;
		},
	};
}

export async function mountNatureDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const stage = await createStage(canvas, preferred, { radius: 6, target: [-0.5, 0.85, 0], theta: 0.35, phi: 1.44 }, { place: 'meadow' });
	const full = Math.PI * 2;
	const [meadow, person, motions, ...animals] = await Promise.all([
		plant(stage),
		addPerson(stage, 4, 1.75),
		loadMotions(stage),
		// They go as fast as their steps push back, so that no foot slides. Walking a circle takes 2π ÷ turn seconds, so each comes back to where it grazes.
		addAnimal(stage, 'draft-horse', [-0.2, 0, -1.9], 1.2, [['Eating', 12], ['Idle', 6.6], ['Walk', full / 0.33, 1.27, 0.33]]),
		addAnimal(stage, 'red-deer', [-3.8, 0, -4.6], 0.9, [['Idle', 6.6], ['Eating', 12], ['Idle_2', 6.6]]),
		addAnimal(stage, 'farm-dog', [1.15, 0, 0.75], 0.5, [['Idle', 10], ['Walk', full / 0.62, 0.7, -0.62], ['Idle_2', 6.6]]),
		addAnimal(stage, 'crow', [-2.3, 0, 1.1], 2.2, [['Eating', 8], ['Walk', full / 0.9, 0.3, 0.9], ['Idle', 6]]),
		addAnimal(stage, 'crow', [-1.75, 0, 1.8], -0.8, [['Idle', 3], ['Eating', 8], ['Walk', full / 1.1, 0.3, -1.1]], 0.94),
	]);
	const { retargetClip } = await import('../src/animation/index.ts');
	const standing = stage.mixer.clipAction(retargetClip(motions.clip('Idle 2'), motions.source, person.root)).play();
	person.root.setPosition(1.75, 0, 0.2);
	person.root.setQuaternion(0, Math.sin(-0.35), 0, Math.cos(-0.35));
	const winds = [1, 0.25, 2.2];
	let time = 0, wind = 1, strength = 1;
	ui.choice(['Breeze', 'Still', 'Windy'], (i) => void (wind = winds[i]!));
	ui.button('Next move', () => animals.forEach((a) => a.startle()));
	stage.onFrame((dt) => {
		time += dt;
		strength += (wind - strength) * Math.min(1, dt * 1.5);
		meadow.blow(time, strength);
		standing.timeScale = person.body.tempo;
		for (const a of animals) a.update(dt);
	});
	ui.status(`${meadow.count.toLocaleString('en')} plants · ${animals.length} animals · 1 person`);
	ui.info(
		`<p>The surroundings are one photograph. Its ground is laid flat under the scene, and its own light, the sun apart from the sky, falls on everything, so the shadows run the way the photo\u2019s do.</p>` +
			`<p>The grass and flowers are photoscanned plants drawn with <code>instances</code>; each has a morph target that bends it, and the wind sets its <code>morphWeights</code>. The animals are single skinned meshes whose clips fade into each other.</p>` +
			`<p>Photo and plants: Poly Haven. Animals: Fur Loop. Person: Microsoft Rocketbox.</p>`,
	);
	return { backendKind: stage.backendKind, dispose: () => stage.dispose() };
}
