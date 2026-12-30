// Gaussian splats: captures of real places and things, as clouds of soft ellipsoids. On WebGPU and WebGL 2 alike, each
// splat is fetched from a texture by its number, so that putting them in order again sends only 4 bytes a splat.
import { SceneNode, unlitMaterial, type GeometryData, type MaterialData, type SceneGraph } from '../core/index.ts';
import type { GPUTextureRef } from '../hal/index.ts';
import type { AABB } from '../math/index.ts';
import { registerMaterial, uploadGeometry, type Renderer } from '../renderer/index.ts';
import { effects, FRAME_LAYOUT, type PrimitiveVertexCode, type RenderEffect } from '../shading/index.ts';
import { toWGSL } from '../shading/dual.ts';
import type { SplatData, SplatReader } from './read.ts';

export { ksplat, splat, splatPLY, spz, type SplatData, type SplatReader } from './read.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface SplatOptions {
	/** Called each time the splats are in a new order: for apps that render only when something changes. */
	readonly onSort?: () => void;
	/** The splats were trained to look right from afar (Mip-Splatting): thin ones fade instead of growing to a pixel. Default: as the file says, where it can (SPZ), or not. */
	readonly antialiased?: boolean | undefined;
}
export interface LoadSplatsOptions extends SplatOptions {
	readonly signal?: AbortSignal;
	/** Turns the cloud over, so that its Y runs up. Default: for all but SPZ files, whose Y should run up already; not all of them keep to that. */
	readonly turnOver?: boolean;
}
export interface Splats extends Disposable {
	/** Draws them. Already in the scene: move it, turn it, or put it under another node. */
	readonly node: SceneNode;
	readonly count: number;
	dispose(): void;
}

/** Splats an instance: as many as a matrix has numbers. */
const EACH = 16, WIDTH = 2048;

/** The numbers of the points of `p`, farthest along (x, y, z) first. Its text also runs in a worker, so it uses nothing from outside. */
const inOrder = (p: Float32Array, x: number, y: number, z: number, out: Float32Array): Float32Array => {
	const n = p.length / 3, far = new Float32Array(n), starts = new Uint32Array(65537);
	let lo = Infinity, hi = -Infinity;
	for (let i = 0; i < n; i++) {
		const d = (far[i] = p[i * 3]! * x + p[i * 3 + 1]! * y + p[i * 3 + 2]! * z);
		if (d < lo) lo = d;
		if (d > hi) hi = d;
	}
	const by = 65535 / (hi - lo || 1), slots = new Uint16Array(n);
	for (let i = 0; i < n; i++) starts[(slots[i] = ((hi - far[i]!) * by) | 0) + 1]!++;
	for (let i = 0; i < 65536; i++) starts[i + 1]! += starts[i]!;
	for (let i = 0; i < n; i++) out[starts[slots[i]!]!++] = i;
	return out;
};

interface Cloud {
	readonly textures: readonly GPUTextureRef[];
	readonly renderer: Renderer;
	readonly scene: SceneGraph;
	readonly degree: number;
	readonly fine: boolean;
	sort(right: Float32Array, up: Float32Array): void;
}
const clouds = new Map<MaterialData, Cloud>();

const TERMS = [0, 3, 8, 15];
// A splat's outline on the screen comes from how the screen moves as the point does (`jx` and `jy`, in pixels), so any
// camera, orthographic too, and any scale of the node will do.
const vertexCode = (degree: number, fine: boolean): PrimitiveVertexCode => (wgsl) => {
	const [vertex, model, view, screen, clip, out, color, floats, float, snorm] = wgsl
		? ['i32(vi)', 'obj.modelMatrix', 'frame.viewProj', 'frame.viewport', 'out.clipPos', 'out.', 'out.color', 'bitcast<vec3>', 'bitcast<f32>', 'unpack2x16snorm']
		: ['gl_VertexID', 'u_modelMatrix', 'u_viewProj', 'u_viewport', 'gl_Position', 'v_', 'v_color', 'uintBitsToFloat', 'uintBitsToFloat', 'unpackSnorm2x16'];
	const fetch = (name: string, from: number, at: string): string => (wgsl ? `let ${name} = textureLoad(splats${from}, ivec2((${at}) & ${WIDTH - 1}, (${at}) >> 11), 0);` : `uvec4 ${name} = texelFetch(u_lut${from}, ivec2((${at}) & ${WIDTH - 1}, (${at}) >> 11), 0);`);
	/** Four bytes, each a share of 1 (WebGL 2 has no function for it). */
	const bytes = (word: string): string => (wgsl ? `unpack4x8unorm(${word})` : `(vec4(uvec4(${word}, ${word} >> 8, ${word} >> 16, ${word} >> 24) & 255u) / 255.0)`);
	const code = `int vert = ${vertex};
  int quad = vert >> 2;
  int corner = vert & 3;
  mat4 order = instMat;
  float id = order[quad >> 2][quad & 3];
  int at = int(max(id, 0.0));
  ${fetch('t0', 2, 'at * 2')}
  ${fetch('t1', 2, 'at * 2 + 1')}
  mat4 whole = ${view} * ${model};
  vec4 worldP = ${model} * vec4(${floats}(t0.xyz), 1.0);
  vec4 c = ${view} * worldP;
  mat4 rows = transpose(whole);
  vec2 a = ${snorm}(t1.x);
  vec2 b = ${snorm}(t1.y);
  vec2 d = ${snorm}(t1.z);
  float size = ${float}(t1.w);
  vec2 nd = c.xy / c.w;
  vec3 jx = (rows[0].xyz - nd.x * rows[3].xyz) * (${screen}.x * 0.5 / c.w);
  vec3 jy = (rows[1].xyz - nd.y * rows[3].xyz) * (${screen}.y * 0.5 / c.w);
  mat3 shape = mat3(vec3(a, b.x), vec3(a.y, b.y, d.x), vec3(b.x, d));
  vec3 cx = shape * jx * size;
  vec3 cy = shape * jy * size;
  float xx = dot(jx, cx) + ${fine ? 0.1 : 0.3};
  float xy = dot(jx, cy);
  float yy = dot(jy, cy) + ${fine ? 0.1 : 0.3};
  float mid = (xx + yy) * 0.5;
  float far = length(vec2((xx - yy) * 0.5, xy));
  vec2 axis = vec2(1.0, 0.0);
  if (abs(xy) > 1e-6 * mid) { axis = normalize(vec2(xy, mid + far - xx)); } else if (yy > xx) { axis = vec2(0.0, 1.0); }
  vec2 q = vec2(-2.83, -2.83);
  if (corner == 1 || corner == 2) { q.x = 2.83; }
  if (corner >= 2) { q.y = 2.83; }
  vec2 off = min(sqrt(mid + far), 1024.0) * q.x * axis + min(sqrt(max(mid - far, 0.1)), 1024.0) * q.y * vec2(-axis.y, axis.x);
  ${clip} = vec4(c.xy + off * 2.0 / ${screen}.xy * c.w, c.zw);
  if (id < 0.0 || c.w < 1e-6 || max(abs(nd.x), abs(nd.y)) > 1.5) { ${clip} = vec4(2.0, 2.0, 2.0, 1.0); }
  ${out}worldPos = worldP.xyz;
  ${out}normal = vec3(0.0, 0.0, 1.0);
  ${out}uv = q;
  ${color} = ${bytes('t0.w')};${fine ? `
  ${color} = vec4(${color}.rgb, ${color}.a * sqrt(max((xx - 0.1) * (yy - 0.1) - xy * xy, 0.0) / (xx * yy - xy * xy)));` : ''}`;
	// What the color gains with the side the splat is seen from: real spherical harmonics, as polynomials.
	const side = !degree ? '' : `
  vec4 way = transpose(${model}) * vec4(worldP.xyz - ${wgsl ? 'frame.' : 'u_'}cameraPos, 0.0);
  vec3 w = normalize(way.xyz);
  float x = w.x;
  float y = w.y;
  float z = w.z;
${Array.from({ length: degree }, (_, i) => `  ${fetch(`m${i}`, 3, `at * ${degree} + ${i}`)}`).join('\n')}
  vec3 more = vec3(0.0, 0.0, 0.0);
${['-0.4886025 * y', '0.4886025 * z', '-0.4886025 * x', '1.0925484 * x * y', '-1.0925484 * y * z', '0.3153916 * (3.0 * z * z - 1.0)', '-1.0925484 * x * z', '0.5462742 * (x * x - y * y)', '-0.5900436 * y * (3.0 * x * x - y * y)', '2.8906114 * x * y * z', '-0.4570458 * y * (5.0 * z * z - 1.0)', '0.3731764 * z * (5.0 * z * z - 3.0)', '-0.4570458 * x * (5.0 * z * z - 1.0)', '1.4453057 * z * (x * x - y * y)', '-0.5900436 * x * (x * x - 3.0 * y * y)'].slice(0, TERMS[degree]).map((basis, k) => `  more += vec3(${[0, 1, 2].map((ch) => { const n = k * 3 + ch; return `m${n >> 4}b${(n >> 2) & 3}.${'xyzw'[n & 3]}`; }).join(', ')}) * (${basis});`).join('\n')}
  ${color} = vec4(${color}.rgb + more, ${color}.a);`.replace('  vec3 more =', `${Array.from({ length: degree * 4 }, (_, n) => `  vec4 m${n >> 2}b${n & 3} = ${bytes(`m${n >> 2}.${'xyzw'[n & 3]}`)} * (255.0 / 127.5) - vec4(1.0, 1.0, 1.0, 1.0);`).join('\n')}\n  vec3 more =`);
	return wgsl ? { decl: ', @builtin(vertex_index) vi: u32', body: toWGSL(code + side).replaceAll('ivec2', 'vec2i') } : { decl: `\nuniform vec4 u_viewport;${degree ? '\nuniform vec3 u_cameraPos;' : ''}${[2, 3].slice(0, degree ? 2 : 1).map((i) => `\nuniform highp usampler2D u_lut${i};`).join('')}`, body: code + side };
};

const effect: RenderEffect = {
	frame(fu, scene) {
		const { cameraRight, cameraUp } = FRAME_LAYOUT;
		// Only the clouds this camera sees: other scenes have their own cameras, or are gone.
		for (const c of clouds.values()) if (c.scene === scene) c.sort(fu.subarray(cameraRight, cameraRight + 3), fu.subarray(cameraUp, cameraUp + 3));
	},
	draw: (mat, caster) => {
		const cloud = caster ? undefined : clouds.get(mat);
		return cloud ? [`splat${cloud.degree}${cloud.fine}`, { vertexCode: vertexCode(cloud.degree, cloud.fine), splats: cloud.degree } as object, cloud.degree ? 12 : 4] : null;
	},
	// Each cloud's own textures, just before it draws.
	pack(mat, _, end) {
		const cloud = clouds.get(mat);
		cloud?.textures.forEach((t, i) => cloud.renderer.backend.setLookupTexture(t, 2 + i));
		return end;
	},
	// Colors as the capture has them, with no tone curve, thinning out from the middle.
	post(src, wgsl, graph) {
		const { splats, hdrOutput } = graph as typeof graph & { splats?: number };
		if (splats === undefined) return src;
		const tint = wgsl ? 'in.color' : 'v_color', uv = wgsl ? 'in.uv' : 'v_uv', out = `vec4${wgsl ? 'f' : ''}(${hdrOutput && hdrOutput !== 'srgb' ? `pow(max(${tint}.rgb, vec3${wgsl ? 'f' : ''}(0.0)), vec3${wgsl ? 'f' : ''}(2.2))` : `${tint}.rgb`}, ${tint}.a * exp(-0.5 * dot(${uv}, ${uv})))`;
		src = src.replace(wgsl ? /return vec4f\([^\n]*, albedo\.a\);/ : /fragColor = vec4\([^\n]*, albedo\.a\);/, `if (dot(${uv}, ${uv}) > 8.0) { discard; }\n  ${wgsl ? 'return' : 'fragColor ='} ${out};`);
		return wgsl ? src + [2, 3].slice(0, splats ? 2 : 1).map((i) => `\n@group(2) @binding(${4 + 2 * i}) var splats${i}: texture_2d<u32>;`).join('') : src;
	},
};

/** Adds a cloud of splats to `scene`. They draw as what is see-through does, after solid meshes and hidden by them. */
export function createSplats(scene: SceneGraph, renderer: Renderer, { count, positions, shapes, colors, harmonics, degree = 0, antialiased }: SplatData, options: SplatOptions = {}): Splats {
	if (!effects.includes(effect)) effects.push(effect);
	const rows = Math.ceil((count * 2) / WIDTH), data = new Uint32Array(rows * WIDTH * 4), floats = new Float32Array(data.buffer), shorts = new Int16Array(data.buffer), bytes = new Uint8Array(data.buffer);
	const box: AABB = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
	for (let i = 0; i < count; i++) {
		const o = i * 8, top = Math.max(shapes[i * 6]!, shapes[i * 6 + 3]!, shapes[i * 6 + 5]!) || 1e-20, r = Math.sqrt(top) * 3;
		for (let k = 0; k < 3; k++) {
			const p = (floats[o + k] = positions[i * 3 + k]!);
			(box.min[k] = Math.min(box.min[k]!, p - r)), (box.max[k] = Math.max(box.max[k]!, p + r));
		}
		for (let k = 0; k < 4; k++) bytes[(o + 3) * 4 + k] = colors[i * 4 + k]!;
		for (let k = 0; k < 6; k++) shorts[(o + 4) * 2 + k] = Math.round((shapes[i * 6 + k]! / top) * 32767);
		floats[o + 7] = top;
	}
	const upload = (label: string, initialData: Uint32Array): GPUTextureRef => renderer.backend.createTexture({ label: `ather3d:${label}`, width: WIDTH, height: initialData.length / WIDTH / 4, format: 'rgba32uint', usage: 'sampled', magFilter: 'nearest', minFilter: 'nearest', initialData });
	const textures = [upload('splats', data)];
	if (degree) {
		const more = new Uint32Array(Math.ceil((count * degree) / WIDTH) * WIDTH * 4);
		new Uint8Array(more.buffer).set(harmonics!);
		textures.push(upload('splatSides', more));
	}

	// Squares by the batch; what says which splat each is, is in the instance's matrix.
	const batches = Math.ceil(count / EACH), instances = new Float32Array(batches * EACH).fill(-1), indices = new Uint16Array(EACH * 6);
	for (let q = 0; q < EACH; q++) indices.set([0, 1, 2, 0, 2, 3].map((k) => q * 4 + k), q * 6);
	const shape: GeometryData = { positions: new Float32Array(EACH * 12), normals: new Float32Array(EACH * 12), indices, bounds: box };
	const geometry = uploadGeometry(scene, renderer, 'Splats', shape), look = registerMaterial(scene, 'Splats', unlitMaterial({ alphaMode: 'blend', vertexColors: true, doubleSided: true, fog: false })), mat = look.value;
	const node = new SceneNode({ name: 'Splats', attachment: { kind: 'mesh', geometry, material: look, castShadow: false, receiveShadow: false, instances, instanceBounds: box, placed: () => new Float32Array(0) } });
	scene.add(node);

	const take = (order: Float32Array): void => {
		instances.set(order);
		renderer.backend.writeBuffer(renderer._getOrCreateInstanceBuffer(instances), instances);
		options.onSort?.();
	};
	let last: number[] | undefined, busy = false, gone = false, worker: Worker | undefined;
	const makeWorker = (): void => {
		try {
			const url = URL.createObjectURL(new Blob([`const f=${inOrder};let p;onmessage=({data:d})=>{if(d.p)p=d.p;else{const o=f(p,...d);postMessage(o,[o.buffer])}}`], { type: 'text/javascript' }));
			worker = new Worker(url);
			URL.revokeObjectURL(url);
			worker.onmessage = ({ data: order }: MessageEvent<Float32Array>) => { busy = false; if (!gone && !renderer._disposed) take(order); };
			// Pages that allow no workers of this kind sort for themselves.
			worker.onerror = () => { (worker = undefined), (busy = false), (last = undefined); };
			worker.postMessage({ p: positions });
		} catch {
			worker = undefined;
		}
	};
	if (typeof Worker !== 'undefined') makeWorker();
	clouds.set(mat, { textures, renderer, scene, degree, fine: options.antialiased ?? antialiased ?? false, sort([rx, ry, rz], [ux, uy, uz]) {
		if (busy || !node.visible) return;
		// Straight ahead, as the cloud's own space has it.
		const w = node.worldMatrix, f = [uy! * rz! - uz! * ry!, uz! * rx! - ux! * rz!, ux! * ry! - uy! * rx!], d = [0, 4, 8].map((c) => w[c]! * f[0]! + w[c + 1]! * f[1]! + w[c + 2]! * f[2]!), long = Math.hypot(...d) || 1, way = d.map((x) => x / long) as [number, number, number];
		if (last && way[0] * last[0]! + way[1] * last[1]! + way[2] * last[2]! > 0.9998) return;
		const first = !last;
		last = way;
		if (worker && !first) (busy = true), worker.postMessage([...way, new Float32Array(count)]);
		else take(inOrder(positions, ...way, new Float32Array(count)));
	} });
	const dispose = (): void => {
		if (gone) return;
		gone = true;
		worker?.terminate();
		clouds.delete(mat);
		node.parent?.remove(node);
		node.dispose();
		textures.forEach((t) => renderer.backend.destroyTexture(t));
		look.release();
		geometry.release();
	};
	return { node, count, dispose, [DISPOSE_SYMBOL]: dispose };
}

/** Fetches a file of splats and adds it to `scene`: `loadSplats('garden.spz', spz, scene, renderer)`. */
export async function loadSplats(url: string | URL, format: SplatReader, scene: SceneGraph, renderer: Renderer, options: LoadSplatsOptions = {}): Promise<Splats> {
	const response = await fetch(url, options.signal ? { signal: options.signal } : {});
	if (!response.ok) throw new Error(`ather3d: ${url} answered ${response.status}`);
	const data = await format(new Uint8Array(await response.arrayBuffer()));
	options.signal?.throwIfAborted();
	const splats = createSplats(scene, renderer, data, options);
	if (options.turnOver ?? data.down) splats.node.setQuaternion(1, 0, 0, 0);
	return splats;
}
