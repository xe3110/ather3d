// Short examples of the engine's features, for agents: `search_api` of @ather3d/mcp hands them out. They are
// type-checked with everything else. Each begins at `// @recipe name: what it shows`, and gets the imports it uses.
import { SceneNode, pbrMaterial, unlitMaterial, type GeometryData, type ResourceHandle, type SceneGraph } from '../src/core/index.ts';
import type { Quat, Vec3 } from '../src/math/index.ts';
import { ball, box, capsule, createCar, createCloth, createPhysics, createRemotePhysics, createSoftBody, createWalker, around, castRay, mesh, servePhysics } from '../src/physics/index.ts';
import { buildNavMesh, createCrowd } from '../src/nav/index.ts';
import { aimAt, createIK } from '../src/ik/index.ts';
import { createListener } from '../src/audio/index.ts';
import { bakeLight, createLiveLight } from '../src/bake/index.ts';
import { canCompute, createCompute, storage } from '../src/compute/index.ts';
import { cutSolid } from '../src/solids/index.ts';
import { runScripts, type Scripts } from '../src/scripts/index.ts';
import { registerMaterial, uploadGeometry, useOcclusionCulling, useOIT, useStencil, type Renderer } from '../src/renderer/index.ts';
import { PostProcessor, lensFlarePass, volumetricPass } from '../src/postprocessing/index.ts';
import { createIcosahedronGeometry } from '../src/shapes/index.ts';
import { button, createPanel, label, textBox } from '../src/ui/index.ts';
import { createEditor, keyTool, playTool, publishTool, roomChannel, shareTool, solidTool } from '../src/editor/index.ts';
import { serveRooms } from '../src/host/index.ts';

// @recipe physics: boxes that fall on a floor, a hinge, a knock, and what touched
export function dropCrates(floor: SceneNode, crates: SceneNode[], door: SceneNode): (seconds: number) => void {
	const world = createPhysics();
	world.add(floor, { kind: 'fixed', shape: around(floor) });
	const bodies = crates.map((n) => world.add(n, { shape: around(n), density: 300 }));
	world.join(world.add(door, { shape: around(door), mass: 20 }), null, { kind: 'hinge', at: [1, 1, 0], axis: [0, 1, 0], min: 0, max: 1.6 });
	bodies[0]?.push([0, 0, -200]);
	world.onTouch = (a, b, { speed }) => speed > 2 && console.log(a.node.name, 'hit', b.node.name, speed);
	// Once a frame, before rendering.
	return (seconds) => world.update(seconds);
}

// @recipe ray: the nearest body ahead, for shots and line of sight
export function shoot(world: ReturnType<typeof createPhysics>, from: Vec3, way: Vec3): void {
	const hit = castRay(world, from, way, 100);
	hit?.body.push([way[0] * 5, way[1] * 5, way[2] * 5], hit.at);
}

// @recipe car: a car with four wheels, driven by keys
export function drive(world: ReturnType<typeof createPhysics>, chassis: SceneNode, wheels: SceneNode[], keys: Set<string>): (seconds: number) => void {
	const body = world.add(chassis, { shape: box([1.8, 0.6, 4]), mass: 1200 });
	const car = createCar(world, body, { wheels: wheels.map((node, i) => ({ node, at: [i % 2 ? 0.85 : -0.85, -0.1, i < 2 ? 1.3 : -1.3], radius: 0.35, steers: i < 2, drives: i >= 2 })) });
	return (seconds) => {
		car.drive({ throttle: +keys.has('KeyW') - +keys.has('KeyS'), steer: +keys.has('KeyA') - +keys.has('KeyD'), brake: +keys.has('Space') }, seconds);
		world.update(seconds);
	};
}

// @recipe walker: someone who walks, climbs steps and jumps
export function walk(world: ReturnType<typeof createPhysics>, person: SceneNode, way: () => [number, number], jump: () => boolean): (seconds: number) => void {
	const walker = createWalker(world, world.add(person, { shape: capsule(0.3, 1.8), upright: true, mass: 70 }), { speed: 4, jump: 1 });
	return (seconds) => {
		walker.walk(way(), seconds, jump());
		world.update(seconds);
	};
}

// @recipe cloth: a tablecloth that falls on what is there
export function layCloth(scene: SceneGraph, renderer: Renderer, world: ReturnType<typeof createPhysics>): (seconds: number) => void {
	const cloth = createCloth(scene, renderer, { shape: (u, v) => [u * 3 - 1.5, 2, v * 3 - 1.5], across: 32, down: 32, world });
	return (seconds) => {
		world.update(seconds);
		cloth.update(seconds);
	};
}

// @recipe physics-worker: thousands of bodies in a worker, so that the page stays smooth
export function manyBodies(balls: SceneNode[], ground: SceneNode): (seconds: number) => void {
	// physics-worker.ts holds only: import { servePhysics } from 'ather3d/physics'; servePhysics();
	const world = createRemotePhysics(new Worker(new URL('./physics-worker.ts', import.meta.url), { type: 'module' }));
	if (ground.attachment?.kind === 'mesh') world.add(ground, { kind: 'fixed', shape: mesh(ground.attachment.geometry.value) });
	for (const n of balls) world.add(n, { shape: ball(0.5) });
	return (seconds) => world.update(seconds);
}
export const inTheWorker = (): void => servePhysics();

// @recipe crowd: walkers that find their way and keep clear of one another
export function crowd(scene: SceneGraph, people: SceneNode[], goal: Vec3): (seconds: number) => void {
	const nav = buildNavMesh(scene.root, { radius: 0.4, height: 1.8, filter: (n) => !people.includes(n) }), all = createCrowd(nav, { speed: 1.5 });
	const movers = people.map((n) => all.add([...n.position]));
	for (const m of movers) m.go(goal);
	return (seconds) => {
		all.update(seconds);
		movers.forEach((m, i) => people[i]!.setPosition(...m.position));
	};
}

// @recipe inverse-kinematics: a hand that follows a target, and a head that looks at it
export function reachFor(hand: SceneNode, head: SceneNode, target: SceneNode): () => void {
	const arm = createIK(hand, { bones: 2, pole: [0, 0, -5] });
	// After the animation, before rendering.
	return () => {
		arm.solve([...target.position]);
		aimAt(head, [...target.position], { max: 1.2 });
	};
}

// @recipe sound: a sound that comes from where a node is
export async function hum(camera: SceneNode, engine: SceneNode, url: string): Promise<() => void> {
	const ears = createListener(camera), sound = ears.sound(engine, await ears.load(url), { loop: true, near: 2, far: 60 });
	// Browsers let it be heard once the page was clicked.
	sound.play();
	return () => ears.update();
}

// @recipe baked-light: soft indoor light that costs nothing each frame, and probes for what moves
export async function bakeRoom(scene: SceneGraph, renderer: Renderer, moving: ReadonlySet<SceneNode>): Promise<void> {
	const bake = await bakeLight(scene, renderer, { texels: 12, samples: 128, bounces: 3, sky: [0.4, 0.55, 0.8], filter: (n) => !moving.has(n) });
	bake.probes([-4, 0.5, -4], [4, 2.5, 4], 1.5);
}

// @recipe live-light: bounced light that follows lights and doors as they move
export function liveRoom(scene: SceneGraph, renderer: Renderer, door: SceneNode): () => void {
	const light = createLiveLight(scene, renderer, { min: [-4, 0, -4], max: [4, 3, 4], spacing: 1, moves: (n) => n === door });
	// Once a frame, before rendering. After adding or repainting meshes: light.refresh().
	return () => light.update();
}

// @recipe draw-less-draw-right: hidden meshes left out, and see-through ones right in any order
export function drawing(): void {
	useOcclusionCulling();
	useOIT();
}

// @recipe cut-hole: a doorway cut out of a wall
export function doorway(scene: SceneGraph, renderer: Renderer, wall: SceneNode, door: SceneNode): void {
	if (wall.attachment?.kind !== 'mesh') return;
	using geometry = uploadGeometry(scene, renderer, 'WallWithDoor', cutSolid(wall, door));
	wall.attach({ ...wall.attachment, geometry });
}

// @recipe compute: numbers worked out by the GPU
export async function squares(renderer: Renderer, numbers: Float32Array): Promise<Float32Array | null> {
	if (!canCompute(renderer)) return null;
	const data = storage(renderer, numbers);
	const shader = await createCompute(renderer, { buffers: { data }, code: '@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { if (id.x < arrayLength(&data)) { data[id.x] *= data[id.x]; } }' });
	shader.run(Math.ceil(numbers.length / 64));
	const result = (await data.read()) as Float32Array;
	data.dispose();
	return result;
}

// @recipe scripts: behavior given to nodes by name, with values set in the editor or by an agent
export function behave(scene: SceneGraph): (seconds: number) => void {
	const scripts: Scripts = {
		spin: {
			values: { speed: 1 },
			start: (node, { speed }) => (_dt, seconds) => {
				const a = (seconds * Number(speed)) / 2, turn: Quat = [0, Math.sin(a), 0, Math.cos(a)];
				node.setQuaternion(...turn);
			},
		},
	};
	// Nodes that have it: node.extras = { scripts: [{ name: 'spin', values: { speed: 2 } }] }
	return runScripts(scene, scripts);
}

// @recipe editor: the scene editor in your page, shared with others and published as a site
export function edit(scene: SceneGraph, renderer: Renderer, camera: SceneNode, canvas: HTMLCanvasElement): void {
	createEditor(scene, renderer, camera, canvas, { tools: [playTool({}), solidTool(), keyTool(), shareTool(roomChannel('ws://localhost:8787/rooms/kitchen')), publishTool('http://localhost:8787')] });
}

// @recipe host: a server for shared editing, on your own machine (Node)
export async function host(key: string): Promise<void> {
	await serveRooms({ folder: './rooms', port: 8787, key });
}

// @recipe soft-body: a ball of jelly that falls, flattens and wobbles
export function dropJelly(scene: SceneGraph, renderer: Renderer, world: ReturnType<typeof createPhysics>): (seconds: number) => void {
	const from = new SceneNode({ position: [0, 3, 0] });
	from.updateWorldMatrices();
	const jelly = createSoftBody(scene, renderer, { geometry: createIcosahedronGeometry(0.5, 6), matrix: from.worldMatrix, world, stiffness: 0.1 });
	scene.add(new SceneNode({ attachment: { kind: 'mesh', geometry: jelly.geometry, material: registerMaterial(scene, 'Jelly', pbrMaterial({ baseColor: [0.8, 0.1, 0.2, 1] })), castShadow: true, receiveShadow: true } }));
	return (seconds) => {
		world.update(seconds);
		jelly.update(seconds);
	};
}

// @recipe panel: words, a text box and a button on a panel in the scene
export function askName(scene: SceneGraph, renderer: Renderer, canvas: HTMLElement, camera: SceneNode, start: (name: string) => void): () => void {
	const name = textBox({ placeholder: 'Your name', maxLength: 24 });
	const panel = createPanel(scene, renderer, { width: 1.6, controls: [label('Who is playing?'), name, button('Start', () => start(name.value))] });
	panel.node.setPosition(0, 1.5, -2);
	panel.attach(canvas, camera);
	return () => panel.dispose();
}

// @recipe haze: light shafts in dusty air, and a flare around the sun
export function addHaze(renderer: Renderer, sun: SceneNode, width: number, height: number): PostProcessor {
	// Draw with its `render(scene, camera)` in place of the renderer's.
	return new PostProcessor(renderer, { width, height }).addPass(volumetricPass({ density: 0.02 })).addPass(lensFlarePass({ light: sun }));
}

// @recipe stencil: something seen only through a hole. Call useStencil() before the renderer's init()
export function lookThrough(scene: SceneGraph, hole: ResourceHandle<GeometryData>, inside: ResourceHandle<GeometryData>): void {
	useStencil();
	const add = (geometry: ResourceHandle<GeometryData>, material: ReturnType<typeof unlitMaterial>, order: number): void => void scene.add(new SceneNode({ attachment: { kind: 'mesh', geometry, material: registerMaterial(scene, 'Hole', material), castShadow: false, receiveShadow: false, order } }));
	add(hole, unlitMaterial({ stencil: { pass: 'replace', hidden: true }, depthWrite: false }), -1);
	add(inside, pbrMaterial({ stencil: { compare: 'equal' } }), 0);
}
