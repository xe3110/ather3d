// Builds clustered lighting's cell lists on the GPU (WebGPU compute). Loaded on demand (./clustered-lights.ts), the
// first time a WebGPU renderer draws with clusters. Imports nothing, so it shares no module with the code loaded up
// front. It makes the very table the CPU builder makes, in a buffer, and copies it into the light table's texture, so
// the lit shaders are the same either way.

/** The parts of the WebGPU device used here. */
interface Device {
	readonly queue: { writeBuffer(b: unknown, offset: number, data: ArrayBufferView): void; submit(c: readonly unknown[]): void };
	createBuffer(d: { label: string; size: number; usage: number }): { destroy(): void };
	createShaderModule(d: { label: string; code: string }): unknown;
	createComputePipelineAsync(d: Record<string, unknown>): Promise<{ getBindGroupLayout(i: number): unknown }>;
	createBindGroup(d: { layout: unknown; entries: Array<{ binding: number; resource: unknown }> }): unknown;
	createCommandEncoder(d: { label: string }): {
		beginComputePass(): { setPipeline(p: unknown): void; setBindGroup(i: number, g: unknown): void; dispatchWorkgroups(n: number): void; end(): void };
		clearBuffer(b: unknown, offset: number, size: number): void;
		copyBufferToTexture(from: Record<string, unknown>, to: Record<string, unknown>, size: Record<string, number>): void;
		finish(): unknown;
	};
}

// Each light sets its bit in the cells it reaches (a light without a range, in the last cell's only, which every cell
// adds to its own), then each cell lists its bits: in light order, and at the cost of the cells the lights reach, not of
// every light for every cell. `list` holds the table's floats from its first header texel. After the header and the cells come the indices of
// every light, 0 to n - 1, which a cell points to when the lists run out of room, and then the cells' lists.
const WGSL = `struct Params { rows: array<vec4f, 4>, grid: vec4f, range: vec4f, n: u32, first: u32, room: u32, lights: u32 }
struct Masks { next: atomic<u32>, bits: array<atomic<u32>> }
@group(0) @binding(0) var lights: texture_2d<f32>;
@group(0) @binding(1) var<uniform> P: Params;
@group(0) @binding(2) var<storage, read_write> masks: Masks;
@group(0) @binding(3) var<storage, read_write> list: array<f32>;
fn texel(i: u32) -> vec4f { return textureLoad(lights, vec2u(i & 1023u, i >> 10u), 0); }
fn put(cell: u32, i: u32) { atomicOr(&masks.bits[cell * ((P.n + 31u) / 32u) + i / 32u], 1u << (i & 31u)); }
fn slice(d: f32) -> u32 {
  let s = select(d - P.range.x, log(max(d, P.range.x) / P.range.x), P.grid.w > 0.5) * P.range.z;
  return u32(clamp(s, 0.0, P.grid.z - 1.0));
}
@compute @workgroup_size(64) fn reach(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= P.n) { return; }
  if (i == 0u) {
    for (var k = 0u; k < 16u; k++) { list[k] = P.rows[k >> 2u][k & 3u]; }
    for (var k = 0u; k < 4u; k++) { list[16u + k] = P.grid[k]; list[20u + k] = P.range[k]; }
  }
  list[P.first + i] = f32(i);
  let a = texel(i * 4u);
  // Rect lights, after the others, have it in place of a type; a directional light (type 0) has none.
  let r = select(select(texel(i * 4u + 1u).w, 0.0, a.w < 0.5), a.w, i >= P.lights);
  if (r <= 0.0) { put(u32(P.range.w), i); return; }
  var lo = vec2f(1e30);
  var hi = vec2f(-1e30);
  for (var k = 0u; k < 8u; k++) {
    let p = vec4f(a.xyz + r * (vec3f(vec3u(k, k >> 1u, k >> 2u) & vec3u(1u)) * 2.0 - 1.0), 1.0);
    let w = dot(P.rows[3], p);
    if (w <= 1e-6) { lo = vec2f(-1.0); hi = vec2f(1.0); break; }
    let s = vec2f(dot(P.rows[0], p), dot(P.rows[1], p)) / w;
    lo = min(lo, s);
    hi = max(hi, s);
  }
  let K = select(P.rows[2], P.rows[3], P.grid.w > 0.5);
  let d = dot(K, vec4f(a.xyz, 1.0));
  let e = r * length(K.xyz);
  if (any(hi < vec2f(-1.0)) || any(lo > vec2f(1.0)) || (P.grid.w > 0.5 && d + e <= 0.0)) { return; }
  let g = vec2u(P.grid.xy);
  let t0 = vec2u(clamp((lo * 0.5 + 0.5) * P.grid.xy, vec2f(0.0), P.grid.xy - 1.0));
  let t1 = vec2u(clamp((hi * 0.5 + 0.5) * P.grid.xy, vec2f(0.0), P.grid.xy - 1.0));
  let z1 = slice(d + e);
  for (var z = slice(d - e); z <= z1; z++) {
    for (var y = t0.y; y <= t1.y; y++) { for (var x = t0.x; x <= t1.x; x++) { put((z * g.y + y) * g.x + x, i); } }
  }
}
fn word(k: u32, w: u32) -> u32 {
  let W = (P.n + 31u) / 32u;
  return atomicLoad(&masks.bits[k * W + w]) | atomicLoad(&masks.bits[u32(P.range.w) * W + w]);
}
@compute @workgroup_size(64) fn cells(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x;
  if (k > u32(P.range.w)) { return; }
  let W = (P.n + 31u) / 32u;
  var count = 0u;
  for (var w = 0u; w < W; w++) { count += countOneBits(word(k, w)); }
  let at = atomicAdd(&masks.next, count);
  let fits = at + count <= P.room;
  let first = P.first + select(0u, P.n + at, fits);
  list[24u + k * 2u] = f32(first);
  list[25u + k * 2u] = f32(select(P.n, count, fits));
  if (!fits) { return; }
  var o = first;
  for (var w = 0u; w < W; w++) {
    for (var m = word(k, w); m != 0u; m &= m - 1u) { list[o] = f32(w * 32u + countTrailingZeros(m)); o++; }
  }
}`;

/** Most rows of the light table: what every WebGPU device's 2D textures have. */
const MAX_ROWS = 8192;

export interface ClusterBuilder {
	/**
	 * Plans a frame's table for `n` lights, the ones past `lights` rect lights, from row `row` of the light table: its rows, or 0 when it can't fit.
	 * `perCell` is the lights a cell has room for on average (cells share their room).
	 */
	plan(row: number, n: number, cells: number, perCell: number, lights?: number): number;
	/** Fills the planned rows of `texture` (which holds the lights already): the header is the table's first 24 floats. */
	build(texture: { createView(): unknown }, header: Float32Array): void;
}

/** Compiles the builder on `device`. Rejects if the device refuses its shader. */
export async function createClusterBuilder(dev: unknown): Promise<ClusterBuilder> {
	const device = dev as Device;
	const module = device.createShaderModule({ label: 'ather3d:clusters', code: WGSL });
	const [reach, cells] = await Promise.all(['reach', 'cells'].map((entryPoint) => device.createComputePipelineAsync({ label: `ather3d:clusters:${entryPoint}`, layout: 'auto', compute: { module, entryPoint } })));
	/** A buffer that grows to the size asked for. */
	const buffer = (label: string, usage: number) => {
		let b: { destroy(): void } | undefined, size = 0;
		return (need: number): object => {
			if (need > size) b?.destroy(), (b = device.createBuffer({ label: `ather3d:clusters:${label}`, size: (size = 2 ** Math.ceil(Math.log2(need))), usage }));
			return b!;
		};
	};
	// Usages: 0x8 copy destination, 0x4 copy source, 0x40 uniform, 0x80 storage.
	const params = buffer('params', 0x48), masks = buffer('masks', 0x88), list = buffer('list', 0x84);
	const p = new Float32Array(28), ints = new Uint32Array(p.buffer);
	let row = 0, rows = 0, cellCount = 0;
	return {
		plan(at, n, count, perCell, lights = n) {
			const first = (6 + Math.ceil(count / 2)) * 4;
			const most = (MAX_ROWS - at) * 4096 - first - n;
			// Too many lights for the table, or for the masks in the largest buffer every device binds.
			if (most < 0 || count * n > 2 ** 29) return 0;
			const room = Math.min(count * Math.min(n, perCell), most);
			ints.set([n, first, room, lights], 24);
			(row = at), (cellCount = count);
			return (rows = Math.ceil((first + n + room) / 4096));
		},
		build(texture, header) {
			p.set(header);
			const P = params(112), maskBytes = 4 + cellCount * Math.ceil(ints[24]! / 32) * 4, B = masks(maskBytes), L = list(rows * 16384);
			device.queue.writeBuffer(P, 0, p);
			const encoder = device.createCommandEncoder({ label: 'ather3d:clusters' });
			encoder.clearBuffer(B, 0, maskBytes);
			const run = (pipeline: typeof reach, resources: unknown[], first: number, count: number): void => {
				const pass = encoder.beginComputePass();
				pass.setPipeline(pipeline);
				pass.setBindGroup(0, device.createBindGroup({ layout: pipeline!.getBindGroupLayout(0), entries: resources.map((resource, i) => ({ binding: first + i, resource })) }));
				pass.dispatchWorkgroups(Math.ceil(count / 64));
				pass.end();
			};
			const shared = [{ buffer: P }, { buffer: B }, { buffer: L }];
			run(reach, [texture.createView(), ...shared], 0, ints[24]!);
			run(cells, shared, 1, cellCount);
			encoder.copyBufferToTexture({ buffer: L, bytesPerRow: 16384 }, { texture, origin: { x: 0, y: row } }, { width: 1024, height: rows });
			device.queue.submit([encoder.finish()]);
		},
	};
}
