// Clustered lighting: what useClusteredLighting() installs. Each frame the view is cut into a grid of cells (screen
// tiles × depth slices), and each cell lists the lights that can reach it: the point, spot and rect lights whose range
// meets it, and every light without a range (directional lights, and others with `range` 0). The lit
// shaders then shade each pixel with its cell's lights only, so a light costs only the pixels it can reach. The lists
// go in the light table after the shadow tiles, so they take no texture unit of their own. On WebGPU a compute pass
// makes them (./cluster-compute.ts, loaded on demand); on WebGL 2, and until that has loaded, the CPU does.
import type { ClusterBuilder } from './cluster-compute.ts';
import { effects, FRAME_LAYOUT, type RenderEffect } from './index.ts';

const LIT = ['pbr', 'physical', 'skin', 'phong', 'lambert', 'toon'];

/**
 * The grid's 6 header texels, from `lightTable.z`: the camera's view-projection rows 0 to 3, `[tiles x, tiles y,
 * slices, perspective]` and `[depth from, depth to, slices per unit (of log depth when perspective), the cell of
 * points past the grid's depth]`. Then 2 cells a texel, `[first entry, entries]` each; then the entries, 4 a texel:
 * the cells' light indices, ascending (rect lights come after the others). Entries count from the header's first texel. Depth is the clip `w` (view
 * depth) of a perspective camera and the clip `z` of an orthographic one.
 */
function helper(wgsl: boolean): string {
	if (wgsl)
		return `fn clusterOf(p: vec3f) -> vec3u {
  let n = u32(frame.lightCount) + u32(frame.fx[8].y);
  let c = u32(frame.lightTable.z);
  if (c == 0u) { return vec3u(0u, n, 0u); }
  let q = vec4f(p, 1.0);
  let g = lightTexel(c + 4u);
  let s = lightTexel(c + 5u);
  let w = select(1.0, dot(lightTexel(c + 3u), q), g.w > 0.5);
  let d = select(dot(lightTexel(c + 2u), q), w, g.w > 0.5);
  let xy = vec2f(dot(lightTexel(c), q), dot(lightTexel(c + 1u), q)) / w;
  if (w <= 0.0 || any(abs(xy) > vec2f(1.0))) { return vec3u(0u, n, 0u); }
  var k = u32(s.w);
  if (d < s.y) {
    let z = u32(clamp(select(d - s.x, log(max(d, 1e-30) / s.x), g.w > 0.5) * s.z, 0.0, g.z - 1.0));
    let t = min(vec2u((xy * 0.5 + 0.5) * g.xy), vec2u(g.xy) - 1u);
    k = (z * u32(g.y) + t.y) * u32(g.x) + t.x;
  }
  let h = lightTexel(c + 6u + k / 2u);
  let o = select(h.xy, h.zw, (k & 1u) == 1u);
  return vec3u(u32(o.x), u32(o.y), 1u);
}
fn clusterLight(e: u32) -> u32 { return u32(lightTexel(u32(frame.lightTable.z) + (e >> 2u))[e & 3u]); }`;
	return `ivec3 clusterOf(vec3 p) {
  int n = int(u_lightCount) + int(u_fx[8].y);
  int c = int(u_lightTable.z);
  if (c == 0) return ivec3(0, n, 0);
  vec4 q = vec4(p, 1.0);
  vec4 g = lightTexel(c + 4);
  vec4 s = lightTexel(c + 5);
  float w = g.w > 0.5 ? dot(lightTexel(c + 3), q) : 1.0;
  float d = g.w > 0.5 ? w : dot(lightTexel(c + 2), q);
  vec2 xy = vec2(dot(lightTexel(c), q), dot(lightTexel(c + 1), q)) / w;
  if (w <= 0.0 || any(greaterThan(abs(xy), vec2(1.0)))) return ivec3(0, n, 0);
  int k = int(s.w);
  if (d < s.y) {
    int z = int(clamp((g.w > 0.5 ? log(max(d, 1e-30) / s.x) : d - s.x) * s.z, 0.0, g.z - 1.0));
    ivec2 t = min(ivec2((xy * 0.5 + 0.5) * g.xy), ivec2(g.xy) - 1);
    k = (z * int(g.y) + t.y) * int(g.x) + t.x;
  }
  vec4 h = lightTexel(c + 6 + k / 2);
  vec2 o = (k & 1) == 1 ? h.zw : h.xy;
  return ivec3(int(o.x), int(o.y), 1);
}
int clusterLight(int e) { return int(lightTexel(int(u_lightTable.z) + (e >> 2))[e & 3]); }`;
}

/** The light loop, what goes before the sum it adds to, and what it becomes. It stops at the first rect light, where their loop (./rect-lights.ts) goes on. */
const LOOP = {
	wgsl: ['  for (var li = 0u; li < u32(frame.lightCount); li = li + 1u) {', '  let cl = clusterOf(in.worldPos);\n  var lk = 0u;\n', '  for (; lk < cl.y; lk = lk + 1u) {\n    let li = select(lk, clusterLight(cl.x + lk), cl.z == 1u);\n    if (li >= u32(frame.lightCount)) { break; }'],
	glsl: ['  for (int li = 0; li < int(u_lightCount); li++) {', '  ivec3 cl = clusterOf(v_worldPos);\n  int lk = 0;\n', '  for (; lk < cl.y; lk++) {\n    int li = cl.z == 1 ? clusterLight(cl.x + lk) : lk;\n    if (li >= int(u_lightCount)) break;'],
} as const;

let grid: readonly [number, number, number] = [16, 9, 24];
let minLights = 8;
let gpu = true;
/** Each WebGPU device's list builder; `null` while it loads, or if the device refused it. */
const builders = new WeakMap<object, ClusterBuilder | null>();

/** The compute builder for `device`, once it is ready. */
function builderOf(device: object | null | undefined): ClusterBuilder | null | undefined {
	if (!gpu || !device || !('createComputePipelineAsync' in device)) return null;
	if (!builders.has(device)) {
		builders.set(device, null);
		import('./cluster-compute.ts').then((m) => m.createClusterBuilder(device)).then(
			(b) => builders.set(device, b),
			(e) => console.warn('ather3d: light clusters stay on the CPU:', e),
		);
	}
	return builders.get(device);
}
/** Each cell's entries so far, and where each ranged light's cells are, reused from frame to frame. */
let counts = new Uint32Array(0);
let cursor = new Uint32Array(0);
let boxes = new Int32Array(0);
let kinds = new Uint8Array(0);

const clusterEffect: RenderEffect = {
	post(src, wgsl, graph) {
		const [from, before, to] = LOOP[wgsl ? 'wgsl' : 'glsl'];
		const at = src.indexOf(from), sum = src.lastIndexOf(wgsl ? '  var direct = ' : '  vec3 direct = ', at);
		if (!graph.clustered || at < 0) return src;
		const body = src.slice(0, sum) + before + src.slice(sum, at) + to + src.slice(at + from.length);
		if (wgsl) return `${body}\n${helper(true)}`;
		const main = body.lastIndexOf('void main()');
		return `${body.slice(0, main)}${helper(false)}\n${body.slice(main)}`;
	},
	frame(fu, _scene, _settings, lights) {
		// The lights, then the rect lights, whose effect ran before this one.
		const n = lights.lightCount + fu[FRAME_LAYOUT.effects + 33]!;
		if (n < minLights) return;
		const [X, Y, Z] = grid;
		const N = X * Y * Z;
		const table = lights.table;
		/** How far light `i` reaches from its position: 0 without a range. */
		const reach = (i: number): number => (i < lights.lightCount ? +(table[i * 16 + 3]! >= 0.5) * table[i * 16 + 7]! : table[i * 16 + 3]!);
		// The camera's view-projection, column-major: row r is m[r], m[4 + r], m[8 + r], m[12 + r].
		const m = fu.subarray(FRAME_LAYOUT.viewProj, FRAME_LAYOUT.viewProj + 16);
		const persp = Math.abs(m[3]!) + Math.abs(m[7]!) + Math.abs(m[11]!) > 1e-12;
		const K = persp ? 3 : 2;
		const dot = (r: number, x: number, y: number, z: number): number => m[r]! * x + m[4 + r]! * y + m[8 + r]! * z + m[12 + r]!;
		const len = (r: number): number => Math.hypot(m[r]!, m[4 + r]!, m[8 + r]!);
		// The side planes of the view (unit normals), and how far a sphere of radius 1 reaches in depth.
		const planes = [0, 1].flatMap((r) => [1, -1].map((f) => {
			const q = [0, 4, 8, 12].map((c) => m[3 + c]! + f * m[r + c]!), l = Math.hypot(q[0]!, q[1]!, q[2]!) || 1;
			return q.map((v) => v / l);
		}));
		const perUnit = len(K);
		// The depths the lights on screen reach. 1: a light in some cells; 2: no range, so in every cell; 0: it lights no pixel.
		let lo = Infinity, hi = -Infinity, all = 0;
		if (kinds.length < n) (kinds = new Uint8Array(n * 2)), (boxes = new Int32Array(n * 12));
		for (let i = 0; i < n; i++) {
			const o = i * 16, r = reach(i);
			if (!(r > 0)) {
				kinds[i] = 2;
				all++;
				continue;
			}
			const x = table[o]!, y = table[o + 1]!, z = table[o + 2]!, d = dot(K, x, y, z), e = r * perUnit;
			kinds[i] = 0;
			if ((persp && d + e <= 0) || planes.some((q) => q[0]! * x + q[1]! * y + q[2]! * z + q[3]! < -r)) continue;
			kinds[i] = 1;
			lo = Math.min(lo, d - e);
			hi = Math.max(hi, d + e);
		}
		// No light on screen has a range: every pixel loops over all of them, as without clusters.
		if (hi === -Infinity) return;
		// A perspective camera's log slices start in front of it: a thousandth of the way to the farthest light's reach.
		if (persp) lo = Math.max(lo, hi * 1e-3);
		if (!(hi > lo)) hi = lo + 1;
		const scale = persp ? Z / Math.log(hi / lo) : Z / (hi - lo);
		const head = new Float32Array([0, 1, 2, 3].flatMap((r) => [m[r]!, m[4 + r]!, m[8 + r]!, m[12 + r]!]).concat(X, Y, Z, +persp, lo, hi, scale, N));
		const backend = lights.backend as unknown as { readonly _device?: object; readonly _tables: ReadonlyArray<{ readonly tex: { createView(): unknown } }> };
		const builder = builderOf(backend._device);
		if (builder) {
			const at = lights.append(0), rows = builder.plan(at / 1024, n, N + 1, 128 + all, lights.lightCount);
			if (rows) {
				lights.compute(rows, () => builder.build(backend._tables[1]!.tex, head));
				fu[FRAME_LAYOUT.lightTable + 2] = at;
				return;
			}
		}
		const slice = (d: number): number => Math.min(Z - 1, Math.max(0, Math.floor((persp ? Math.log(Math.max(d, lo) / lo) : d - lo) * scale)));
		const tile = (v: number, T: number): number => Math.min(T - 1, Math.max(0, Math.floor((v * 0.5 + 0.5) * T)));
		if (counts.length < N + 1) (counts = new Uint32Array(N + 1)), (cursor = new Uint32Array(N + 1));
		counts.fill(all, 0, N + 1);
		for (let i = 0; i < n; i++) {
			if (kinds[i] !== 1) continue;
			// Its screen rectangle: its sphere's box's corners'.
			const o = i * 16, r = reach(i), d = dot(K, table[o]!, table[o + 1]!, table[o + 2]!), e = r * perUnit;
			let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
			for (let k = 0; k < 8; k++) {
				const x = table[o]! + (k & 1 ? r : -r), y = table[o + 1]! + (k & 2 ? r : -r), z = table[o + 2]! + (k & 4 ? r : -r);
				const w = dot(3, x, y, z);
				if (w <= 1e-6) {
					x0 = y0 = -1;
					x1 = y1 = 1;
					break;
				}
				const sx = dot(0, x, y, z) / w, sy = dot(1, x, y, z) / w;
				(x0 = Math.min(x0, sx)), (x1 = Math.max(x1, sx)), (y0 = Math.min(y0, sy)), (y1 = Math.max(y1, sy));
			}
			const q = i * 6, u0 = (boxes[q] = tile(x0, X)), u1 = (boxes[q + 1] = tile(x1, X)), v0 = (boxes[q + 2] = tile(y0, Y)), v1 = (boxes[q + 3] = tile(y1, Y)), z1 = (boxes[q + 5] = slice(d + e));
			for (let z = (boxes[q + 4] = slice(d - e)); z <= z1; z++) for (let y = v0; y <= v1; y++) for (let x = u0; x <= u1; x++) counts[(z * Y + y) * X + x]!++;
		}
		const header = Math.ceil((N + 1) / 2);
		let total = 0;
		for (let k = 0; k <= N; k++) total += counts[k]!;
		const start = lights.append(6 + header + Math.ceil(total / 4));
		const t = lights.table, c0 = start * 4;
		t.set(head, c0);
		let e = (6 + header) * 4;
		for (let k = 0; k <= N; k++) {
			const at = c0 + 24 + k * 2;
			(t[at] = cursor[k] = e), (t[at + 1] = counts[k]!);
			e += counts[k]!;
		}
		// In light order, so each cell adds its lights up in the order the full loop does.
		for (let i = 0; i < n; i++) {
			const q = i * 6, u0 = boxes[q]!, u1 = boxes[q + 1]!, v0 = boxes[q + 2]!, v1 = boxes[q + 3]!, z1 = boxes[q + 5]!;
			if (kinds[i] === 2) for (let k = 0; k <= N; k++) t[c0 + cursor[k]!++] = i;
			else if (kinds[i]) for (let z = boxes[q + 4]!; z <= z1; z++) for (let y = v0; y <= v1; y++) for (let x = u0; x <= u1; x++) t[c0 + cursor[(z * Y + y) * X + x]!++] = i;
		}
		fu[FRAME_LAYOUT.lightTable + 2] = start;
	},
	draw(mat, caster) {
		return !caster && LIT.includes(mat.shading ?? 'pbr') ? ['L', { clustered: true }] : null;
	},
};

/**
 * Enables clustered lighting: each frame the view is cut into cells (screen tiles × depth slices) and each pixel is
 * shaded with only the lights that can reach its cell, so scenes with many point and spot lights that each light a
 * small part of the view stay fast. Lights without a `range` (directional lights, and point, spot and rect area lights
 * with `range` 0) reach every cell; `useLightCutoff()` gives those that can have a range one. Frames with fewer than `minLights` lights (default 8) loop over all of them, as they do
 * without this. `grid` sets the cells: tiles across, tiles down, depth slices (default 16 × 9 × 24). On WebGPU a compute pass makes the lists, with code loaded on demand (the CPU makes them until it
 * has loaded, on WebGL 2, and with `compute: false`). Until this is called, every pixel loops over every light, and
 * this code is left out of the bundle.
 */
export function useClusteredLighting(options: { readonly grid?: readonly [number, number, number]; readonly minLights?: number; readonly compute?: boolean } = {}): void {
	if (options.grid) grid = [0, 1, 2].map((k) => Math.max(1, Math.floor(options.grid![k]!))) as unknown as readonly [number, number, number];
	minLights = options.minLights ?? minLights;
	gpu = options.compute ?? gpu;
	if (!effects.includes(clusterEffect)) effects.push(clusterEffect);
}
