import type { ReflectionProbeAttachment, ResourceHandle, SceneGraph, SceneNode, TextureData } from '../core/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend } from '../hal/index.ts';
import { createMat4 } from '../math/index.ts';
import { createPrefilterShaders, FRAME_LAYOUT, useExtraMaps } from '../shading/index.ts';
import { setReflectionSupport, uploadTexture, type ReflectionProbeSet, type Renderer } from './index.ts';

export interface BakeReflectionOptions {
	/**
	 * Face size of each capture, a power of two from 32 to 512 (default 128). Each halving down to 16 is one
	 * roughness level, so small sizes blur low roughness more. A probe's captures take 3·size+6 by 3·size+8
	 * texels: about 1.2 MB at 128 in `rgba16float`, half that in `rgba8unorm`, and four times as much at twice the size.
	 */
	readonly size?: number;
	/**
	 * How the captures are stored. `rgba16float` (the default where the GPU renders to float textures) keeps any
	 * brightness; `rgba8unorm` (the default elsewhere, e.g. WebGL 2 without `EXT_color_buffer_float`) takes half the
	 * memory and keeps light up to 4 (brighter light is clipped), gamma-encoded so that dark tones keep their detail.
	 */
	readonly format?: 'rgba16float' | 'rgba8unorm';
	/**
	 * Times each probe is captured (default 1). Each capture sees the other probes' reflections from the one before,
	 * so 2 shows mirrors reflecting each other's rooms, 3 the reflections in those. `updateReflectionProbes()` and
	 * live probes add a bounce each time they run.
	 */
	readonly bounces?: number;
	/** Near plane of the capture cameras (default `0.05`). */
	readonly near?: number;
	/** Far plane of the capture cameras (default `1000`). */
	readonly far?: number;
}

interface Slot {
	readonly layer: number;
	readonly x: number;
	readonly y: number;
}

interface Baked {
	readonly backend: GraphicsBackend;
	readonly renderer: Renderer;
	/** The captures, once a probe has a place (see `place()`). */
	atlas: GPUTextureRef | undefined;
	/** Each probe's place in the atlas, and the places no probe holds. */
	readonly slots: Map<SceneNode, Slot>;
	readonly free: Slot[];
	readonly size: number;
	readonly levels: number;
	readonly format: 'rgba16float' | 'rgba8unorm';
	readonly near: number;
	readonly far: number;
	readonly fallback: ResourceHandle<TextureData>;
	readonly shader: number;
	readonly pipe: GPUPipelineRef;
	readonly vb: GPUBufferRef;
	readonly ib: GPUBufferRef;
	/** The capture cube, its mip chain and depth: kept while the scene has live probes, else made for each capture. */
	work: readonly [GPUTextureRef, GPUTextureRef, GPUTextureRef] | undefined;
	/** The backend's `recoveryCount` when last captured: a device loss since then leaves the captures empty. */
	recovery: number;
	busy: boolean;
	/** Probes to capture in a microtask: new ones drawn, live ones drawn, or all after a device loss. */
	readonly due: Set<SceneNode>;
}

const baked = new WeakMap<SceneGraph, Baked>();

// Per cube face (the GPU face order, as faceDir() in the prefilter shader): the directions that texel columns and
// rows run along, and the face's direction. A face's texel (x, y) looks along forward + cx * right + cy * down.
const FACES = [
	[[0, 0, -1], [0, -1, 0], [1, 0, 0]],
	[[0, 0, 1], [0, -1, 0], [-1, 0, 0]],
	[[1, 0, 0], [0, 0, 1], [0, 1, 0]],
	[[1, 0, 0], [0, 0, -1], [0, -1, 0]],
	[[1, 0, 0], [0, -1, 0], [0, 0, 1]],
	[[-1, 0, 0], [0, -1, 0], [0, 0, -1]],
] as const;

/**
 * A probe's captures: level 0's six faces in 3 columns and 2 rows of cells, each face with a one-texel border; the
 * smaller levels side by side under it. Width and height, and where level `k`'s cells start (as reflAt() in the
 * extra-map chunk has it).
 */
const cellSize = (s0: number): [number, number] => [3 * (s0 + 2), 3 * s0 + 8];
const levelAt = (s0: number, k: number): [number, number] => (k === 0 ? [0, 0] : [3 * s0 * (1 - 2 ** (1 - k)) + 6 * (k - 1), 2 * (s0 + 2)]);

/** The scene's baked probes among those drawn: each one's probe-table record. Schedules live and lost ones. */
function probeSet(scene: SceneGraph, probes: readonly SceneNode[]): ReflectionProbeSet | undefined {
	const s = baked.get(scene);
	if (!s) return undefined;
	const lost = s.backend.recoveryCount !== s.recovery;
	if (lost && !s.busy) for (const n of s.slots.keys()) s.due.add(n);
	const records: Float32Array[] = [];
	for (const n of probes) {
		const slot = s.slots.get(n);
		const a = n.attachment as ReflectionProbeAttachment;
		if (!s.busy && (a.live || !slot)) s.due.add(n);
		if (!slot) continue;
		const m = n.worldMatrix;
		// The box's unit axes and half size along each, from the node's world matrix (its rotation and scale).
		const r = new Float32Array(24);
		for (let k = 0; k < 3; k++) {
			const len = Math.hypot(m[4 * k]!, m[4 * k + 1]!, m[4 * k + 2]!) || 1;
			for (let c = 0; c < 3; c++) r[12 + 4 * k + c] = m[4 * k + c]! / len;
			r[4 + k] = (a.size[k]! / 2) * len;
		}
		r.set([m[12]!, m[13]!, m[14]!, slot.layer], 0);
		r[7] = a.blend ?? 1;
		r.set([a.intensity ?? 1, s.size, s.levels, s.format === 'rgba8unorm' ? 1 : 0], 8);
		r[15] = slot.x;
		r[19] = slot.y;
		records.push(r);
	}
	if (s.due.size > 0 && !s.busy) {
		s.busy = true;
		queueMicrotask(() => {
			s.busy = false;
			const due = [...s.due];
			s.due.clear();
			if (baked.get(scene) !== s || s.backend.isLost) return;
			try {
				const nodes = new Set([...due.filter((n) => s.slots.has(n)), ...place(scene, s, due, (n) => n * 2)]);
				capture(scene, s, [...nodes], 1);
			} catch (e) {
				console.warn(e instanceof Error ? e.message : e);
			}
		});
	}
	return records.length ? { atlas: s.atlas!, records, fallback: s.fallback } : undefined;
}

/** Draws `nodes`' captures `bounces` times and prefilters them into their atlas cells. */
function capture(scene: SceneGraph, s: Baked, nodes: readonly SceneNode[], bounces: number): void {
	const { backend: b, renderer, size, levels, format } = s;
	if (nodes.length === 0) return;
	const recovery = b.recoveryCount;
	s.busy = true;
	scene.update();
	const work =
		s.work ??
		([
			b.createTexture({ label: 'ather3d:reflectionCapture', width: size, height: size, format, usage: 'render-target', cube: true }),
			b.createTexture({ label: 'ather3d:reflectionMips', width: size, height: size, format, usage: 'render-target', cube: true, mipLevelCount: Math.log2(size) + 1 }),
			b.createTexture({ label: 'ather3d:reflectionDepth', width: size, height: size, format: 'depth32float', usage: 'shadow-map' }),
		] as const);
	const [cube, chain, depth] = work;
	const fu = new Float32Array(FRAME_LAYOUT.size);
	fu[FRAME_LAYOUT.cameraRight + 2] = format === 'rgba8unorm' ? 1 : 0;
	const identity = createMat4();
	const filter = (src: GPUTextureRef, params: number[], out: GPUTextureRef, face: number, mip: number, cell?: readonly [number, number, number, number]): void => {
		fu.set(params, FRAME_LAYOUT.shadowParams);
		fu[FRAME_LAYOUT.cameraRight] = cell ? cell[0] + 1 : 0;
		fu[FRAME_LAYOUT.cameraRight + 1] = cell ? cell[1] + 1 : 0;
		b.setFrameUniforms(fu, src);
		b.beginPass({ label: 'ather3d:reflectionFilter', kind: 'shadow', clearColor: [0, 0, 0, 0], colorTexture: out, colorFace: face, colorMip: mip, ...(cell ? { viewport: cell, clearDepth: false } : {}) });
		b.bindPipeline(s.pipe);
		b.setObjectUniforms(identity, identity);
		b.bindGeometry(s.vb, s.ib, 'uint16');
		b.drawIndexed(3);
		b.endPass();
	};

	const world = createMat4();
	const webgl = b.kind === 'webgl2';
	const bg = scene.background;
	// The capture keeps a color background linear, and leaves alpha 0 where it saw nothing else (the environment then shows).
	const clearColor: [number, number, number, number] = Array.isArray(bg) ? [bg[0], bg[1], bg[2], 1] : [0, 0, 0, 0];
	try {
		for (let bounce = 0; bounce < bounces; bounce++) {
			for (const n of nodes) {
				const slot = s.slots.get(n)!;
				const p = n.worldMatrix;
				for (let f = 0; f < 6; f++) {
					// Columns: right, up, back, position. Texel rows run down from NDC +1 on WebGPU, up from -1 on WebGL 2.
					const [r, down, fwd] = FACES[f]!;
					world.set([...r, 0, ...down.map((v) => (webgl ? v : -v)), 0, ...fwd.map((v) => -v), 0, p[12]!, p[13]!, p[14]!, 1]);
					// WebGPU's cube faces are mirror images of a camera's view: its faces wind the other way.
					renderer._target = { pass: { label: 'ReflectionCapture', clearColor, colorTexture: cube, colorFace: f, depthTexture: depth }, flip: !webgl, format };
					try {
						renderer._render(scene, world, { kind: 'camera', fovRad: Math.PI / 2, near: s.near, far: s.far, reverseZ: false }, 1);
					} finally {
						renderer._target = undefined;
					}
				}
				// A mip chain of the capture (each texel the average of those under it), for the GGX filter to sample from.
				for (let k = 0; k <= Math.log2(size); k++) for (let f = 0; f < 6; f++) filter(cube, [f, -2, size, size >> k], chain, f, k);
				for (let k = 0; k < levels; k++) {
					const c = size >> k;
					const [x, y] = levelAt(size, k);
					for (let f = 0; f < 6; f++) {
						filter(chain, [f, k / (levels - 1), size, c], s.atlas!, slot.layer, 0, [slot.x + x + (f % 3) * (c + 2), slot.y + y + ((f / 3) | 0) * (c + 2), c + 2, c + 2]);
					}
				}
			}
		}
	} finally {
		s.busy = false;
	}
	const live = [...s.slots.keys()].some((n) => n.attachment?.kind === 'reflection-probe' && n.attachment.live);
	if (live) s.work = work;
	else {
		for (const t of work) b.destroyTexture(t);
		s.work = undefined;
	}
	s.recovery = recovery;
}

/**
 * How `count` captures of `size` lay out: as many to a layer as fit the GPU's largest texture (`gx` × `gy`), past
 * that more layers.
 */
function layout(b: GraphicsBackend, size: number, count: number): { gx: number; gy: number; layers: number } {
	const [cw, ch] = cellSize(size);
	const cols = Math.max(1, Math.floor((b.maxTextureSize ?? 2048) / cw));
	const rows = Math.max(1, Math.floor((b.maxTextureSize ?? 2048) / ch));
	const most = cols * rows * (b.maxTextureLayers ?? 256);
	if (count > most) throw new Error(`ather3d: reflection probes: this GPU fits ${most} probes of size ${size} (got ${count}); bake with a smaller size.`);
	const gx = Math.min(count, cols);
	const gy = Math.min(Math.ceil(count / gx), rows);
	return { gx, gy, layers: Math.ceil(count / (gx * gy)) };
}

/**
 * Gives the probes among `nodes` that have no place in the atlas one: a free one, one of a probe no longer in the
 * scene, or one in a new atlas with room for `room(probes)` (then every probe moves, so is captured again).
 * Returns the probes to capture.
 */
function place(scene: SceneGraph, s: Baked, nodes: readonly SceneNode[], room: (n: number) => number): SceneNode[] {
	const fresh = [...new Set(nodes)].filter((n) => !s.slots.has(n));
	if (fresh.length === 0) return [];
	if (s.free.length < fresh.length) {
		const inScene = new Set<SceneNode>();
		const walk = (n: SceneNode): void => {
			if (n.attachment?.kind === 'reflection-probe') inScene.add(n);
			n.children.forEach(walk);
		};
		walk(scene.root);
		for (const [n, slot] of s.slots) if (!inScene.has(n)) s.slots.delete(n), s.free.push(slot);
	}
	if (s.free.length >= fresh.length) {
		for (const n of fresh) s.slots.set(n, s.free.pop()!);
		return fresh;
	}
	const all = [...s.slots.keys(), ...fresh];
	let g;
	try {
		g = layout(s.backend, s.size, Math.max(all.length, room(all.length)));
	} catch {
		g = layout(s.backend, s.size, all.length);
	}
	const [cw, ch] = cellSize(s.size);
	if (s.atlas) s.backend.destroyTexture(s.atlas);
	s.atlas = s.backend.createTexture({ label: 'ather3d:reflectionProbes', width: g.gx * cw, height: g.gy * ch, format: s.format, usage: 'render-target', layers: g.layers });
	s.slots.clear();
	s.free.length = 0;
	const per = g.gx * g.gy;
	for (let i = g.layers * per - 1; i >= 0; i--) {
		const slot = { layer: Math.floor(i / per), x: ((i % per) % g.gx) * cw, y: Math.floor((i % per) / g.gx) * ch };
		if (i < all.length) s.slots.set(all[i]!, slot);
		else s.free.push(slot);
	}
	return all;
}

function drop(s: Baked): void {
	const b = s.backend;
	if (s.atlas) b.destroyTexture(s.atlas);
	for (const t of s.work ?? []) b.destroyTexture(t);
	b.destroyPipeline(s.pipe);
	b.destroyBuffer(s.vb);
	b.destroyBuffer(s.ib);
}

/**
 * Captures every visible reflection probe of the scene (see `ReflectionProbeAttachment`), so shiny surfaces reflect
 * what is around them. Each probe draws the scene six times from its node's position into an HDR cube (without a
 * background texture: where the capture sees nothing, reflections show `scene.environment`), then prefilters it
 * for roughness on the GPU, as `prefilterEnvironment()` does. Call it once, when the scene is set up (or with no
 * probes yet); calling it again replaces the scene's captures, with new options. From then on, probes added to the
 * scene are captured by themselves after the first frame that draws them, and removed ones give up their place;
 * `updateReflectionProbes()` captures probes again (after the scene changed), and probes marked `live` are captured
 * again every frame they are drawn. After a device loss, probes are captured again by themselves once the scene is drawn.
 *
 * Captures are packed into the layers of a 2D texture array, as many to a layer as fit the GPU's texture size
 * (21 × 20 at the default size on a GPU with 8192-texel textures), so a scene can have that many probes per
 * layer the GPU allows (at least 256). When probes added later don't fit, the atlas doubles its room, and every
 * probe is captured again. Returns the number of probes captured.
 *
 * Apps that never call it leave its code out of their bundle; the shader code that blends the probes is in the
 * extra-map chunk, which it loads first.
 */
export async function bakeReflectionProbes(scene: SceneGraph, renderer: Renderer, options: BakeReflectionOptions = {}): Promise<number> {
	await useExtraMaps();
	const b = renderer.backend;
	const size = options.size ?? 128;
	if (!(size >= 32 && size <= 512 && (size & (size - 1)) === 0)) {
		throw new Error(`ather3d: bakeReflectionProbes size must be a power of two from 32 to 512 (got ${options.size}).`);
	}
	const format = options.format ?? (b.floatRenderTargets === false ? 'rgba8unorm' : 'rgba16float');
	if (format === 'rgba16float' && b.floatRenderTargets === false) {
		throw new Error("ather3d: bakeReflectionProbes format 'rgba16float' needs float render targets (WebGL 2: EXT_color_buffer_float); use 'rgba8unorm'.");
	}
	scene.update();
	const nodes: SceneNode[] = [];
	const walk = (n: SceneNode): void => {
		if (!n.visible) return;
		if (n.attachment?.kind === 'reflection-probe') nodes.push(n);
		n.children.forEach(walk);
	};
	walk(scene.root);

	layout(b, size, nodes.length);
	const old = baked.get(scene);
	if (old) {
		drop(old);
		baked.delete(scene);
	}

	const shader = b.createShader({ label: 'ather3d:prefilter', ...createPrefilterShaders() });
	const fallback = old?.fallback ?? uploadTexture(scene, renderer, 'ather3d:noEnvironment', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array(24), cube: true });
	const s: Baked = {
		backend: b,
		renderer,
		atlas: undefined,
		slots: new Map(),
		free: [],
		size,
		levels: Math.log2(size) - 3,
		format,
		near: options.near ?? 0.05,
		far: options.far ?? 1000,
		fallback,
		shader,
		pipe: b.createPipeline({ label: 'ather3d:reflectionFilter', shaderId: shader, cullMode: 'none', depthWrite: false, shadowPass: true, colorTarget: format, depthTest: false }),
		vb: b.createBuffer({ label: 'ather3d:fullscreenTri', byteLength: 96, usage: 'vertex', initialData: new Float32Array([-1, -1, 0, 0, 0, 0, 0, 0, 3, -1, 0, 0, 0, 0, 0, 0, -1, 3, 0, 0, 0, 0, 0, 0]) }),
		ib: b.createBuffer({ label: 'ather3d:fullscreenTriIdx', byteLength: 8, usage: 'index', initialData: new Uint16Array([0, 1, 2, 0]) }),
		work: undefined,
		recovery: b.recoveryCount,
		busy: false,
		due: new Set(),
	};
	baked.set(scene, s);
	setReflectionSupport(probeSet);
	place(scene, s, nodes, (n) => n);
	capture(scene, s, nodes, Math.max(1, Math.floor(options.bounces ?? 1)));
	return nodes.length;
}

/**
 * Captures the scene's reflection probes again, or those of `probes` (after the scene around them changed, or a
 * probe moved): at once, with the options of the bake. Each capture sees the other probes' last captures. A probe
 * added since the bake is given a place first (probes drawn get one by themselves too, after their first frame).
 * Returns the number captured.
 */
export function updateReflectionProbes(scene: SceneGraph, probes?: readonly SceneNode[]): number {
	const s = baked.get(scene);
	if (!s) throw new Error('ather3d: updateReflectionProbes needs bakeReflectionProbes to run first.');
	if (s.backend.isLost) return 0;
	const visible: SceneNode[] = [];
	const walk = (n: SceneNode): void => {
		if (!n.visible) return;
		if (n.attachment?.kind === 'reflection-probe') visible.push(n);
		n.children.forEach(walk);
	};
	if (!probes) walk(scene.root);
	const nodes = probes ?? visible;
	const bad = nodes.find((n) => n.attachment?.kind !== 'reflection-probe');
	if (bad) throw new Error(`ather3d: updateReflectionProbes: "${bad.name}" is not a reflection probe.`);
	const all = new Set([...nodes, ...place(scene, s, nodes, (n) => n * 2)]);
	capture(scene, s, [...all], 1);
	return all.size;
}
