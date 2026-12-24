// GPU mesh deformation: morph targets + 4- or 8-joint linear blend skinning, computed once per frame per
// mesh into the same interleaved vertex buffer (position, normal, uv; 32 bytes a vertex) that the
// CPU path in `deformGeometry` fills. WebGPU uses a compute shader; WebGL 2 uses transform feedback.
// Material, shadow and custom shaders are untouched, so every shading model works unchanged.
// Anything the GPU path can't take (the headless backend, a mesh past a device limit) returns
// `false` from `deform`, and the renderer deforms that mesh on the CPU instead.
import { transformAABB, type AABB, type Mat4 } from '../math/index.ts';
import type { GeometryData, SceneNode, SkeletonData } from '../core/index.ts';
import type { GPUBufferRef, GraphicsBackend } from '../hal/index.ts';
import type { GpuMeshDeformer } from '../renderer/index.ts';

type SkinMatrices = (skin: SkeletonData, meshWorldMatrix: Mat4, out: Float32Array) => Float32Array;

const WORKGROUP = 64;
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Bones per vertex in a skinned geometry: `8` when `joints` holds 8 per vertex (`JOINTS_0` + `JOINTS_1`), else `4`. */
export function jointInfluences(geom: GeometryData): 4 | 8 {
	const vc = Math.floor(geom.positions.length / 3);
	return vc > 0 && geom.joints !== undefined && geom.joints.length >= vc * 8 && (geom.weights?.length ?? 0) >= vc * 8 ? 8 : 4;
}

// ---- Conservative bounds ----
//
// A skinned vertex is a weighted average of M_k * p over the joints k that influence it, where p is
// its morphed position. If B_k bounds the morphed positions of every vertex joint k influences,
// each M_k * p lies in M_k(B_k), so the vertex lies in the union of those boxes. B_k is the bind-pose
// box of joint k's vertices, widened by each active morph target's delta range over them.

interface BoundsGroups {
	/** Joint index of each group, or `-1` for vertices that aren't skinned (identity). */
	readonly joint: Int32Array;
	/** Per group: base min (3), base max (3), then per morph target delta min (3) and delta max (3). */
	readonly data: Float32Array;
	readonly targets: number;
}

const _skinnedGroups = new WeakMap<GeometryData, BoundsGroups>();
const _unskinnedGroups = new WeakMap<GeometryData, BoundsGroups>();

function boundsGroups(geom: GeometryData, skinned: boolean): BoundsGroups {
	const cache = skinned ? _skinnedGroups : _unskinnedGroups;
	let g = cache.get(geom);
	if (g) return g;
	const pos = geom.positions;
	const vc = Math.floor(pos.length / 3);
	const targets = geom.morphTargets ?? [];
	const T = targets.length;
	const stride = 6 + 6 * T;
	const joints = geom.joints;
	const weights = geom.weights;
	const K = jointInfluences(geom);
	const index = new Map<number, number>();
	const groupOf = (j: number): number => {
		let i = index.get(j);
		if (i === undefined) {
			i = index.size;
			index.set(j, i);
		}
		return i;
	};
	// Pass 1: which groups exist.
	const members: number[][] = [];
	for (let v = 0; v < vc; v++) {
		const list: number[] = [];
		if (skinned && joints && weights) {
			let sum = 0;
			for (let k = 0; k < K; k++) sum += weights[v * K + k] ?? 0;
			if (sum >= 1e-6) {
				for (let k = 0; k < K; k++) if ((weights[v * K + k] ?? 0) !== 0) list.push(groupOf(joints[v * K + k] ?? 0));
			}
		}
		if (list.length === 0) list.push(groupOf(-1));
		members.push(list);
	}
	const G = index.size;
	const data = new Float32Array(G * stride);
	for (let gi = 0; gi < G; gi++) {
		const o = gi * stride;
		for (let c = 0; c < stride; c += 6) {
			data.fill(Infinity, o + c, o + c + 3);
			data.fill(-Infinity, o + c + 3, o + c + 6);
		}
	}
	// Pass 2: base positions and morph delta ranges per group.
	for (let v = 0; v < vc; v++) {
		const list = members[v]!;
		for (let m = 0; m < list.length; m++) {
			const o = list[m]! * stride;
			for (let c = 0; c < 3; c++) {
				const p = pos[v * 3 + c]!;
				if (p < data[o + c]!) data[o + c] = p;
				if (p > data[o + 3 + c]!) data[o + 3 + c] = p;
			}
			for (let t = 0; t < T; t++) {
				const dp = targets[t]!.positions;
				const to = o + 6 + t * 6;
				for (let c = 0; c < 3; c++) {
					const d = dp?.[v * 3 + c] ?? 0;
					if (d < data[to + c]!) data[to + c] = d;
					if (d > data[to + 3 + c]!) data[to + 3 + c] = d;
				}
			}
		}
	}
	const joint = new Int32Array(G);
	for (const [j, gi] of index) joint[gi] = j;
	g = { joint, data, targets: T };
	cache.set(geom, g);
	return g;
}

const _box: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
const _moved: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
const _jointMat = new Float32Array(16);

/** Writes conservative local-space bounds of the deformed mesh (see the note above) into `out`. */
export function deformedBounds(
	geom: GeometryData,
	activeTargets: Uint32Array,
	activeWeights: Float32Array,
	activeCount: number,
	jointMatrices: Float32Array | null,
	jointCount: number,
	out: AABB,
): AABB {
	const g = boundsGroups(geom, jointMatrices !== null);
	const stride = 6 + 6 * g.targets;
	const G = g.joint.length;
	out.min[0] = out.min[1] = out.min[2] = Infinity;
	out.max[0] = out.max[1] = out.max[2] = -Infinity;
	for (let gi = 0; gi < G; gi++) {
		const o = gi * stride;
		for (let c = 0; c < 3; c++) {
			_box.min[c] = g.data[o + c]!;
			_box.max[c] = g.data[o + 3 + c]!;
		}
		for (let a = 0; a < activeCount; a++) {
			const w = activeWeights[a]!;
			const to = o + 6 + activeTargets[a]! * 6;
			for (let c = 0; c < 3; c++) {
				const lo = g.data[to + c]! * w;
				const hi = g.data[to + 3 + c]! * w;
				_box.min[c] = _box.min[c]! + Math.min(lo, hi);
				_box.max[c] = _box.max[c]! + Math.max(lo, hi);
			}
		}
		const j = g.joint[gi]!;
		if (j < 0 || !jointMatrices) {
			transformAABB(_moved, _box, IDENTITY);
		} else {
			const jo = Math.min(j, jointCount - 1) * 16;
			for (let k = 0; k < 16; k++) _jointMat[k] = jointMatrices[jo + k]!;
			transformAABB(_moved, _box, _jointMat);
		}
		for (let c = 0; c < 3; c++) {
			if (_moved.min[c]! < out.min[c]!) out.min[c] = _moved.min[c]!;
			if (_moved.max[c]! > out.max[c]!) out.max[c] = _moved.max[c]!;
		}
	}
	if (!(out.min[0] <= out.max[0])) {
		out.min[0] = geom.bounds.min[0]; out.min[1] = geom.bounds.min[1]; out.min[2] = geom.bounds.min[2];
		out.max[0] = geom.bounds.max[0]; out.max[1] = geom.bounds.max[1]; out.max[2] = geom.bounds.max[2];
	}
	return out;
}

// ---- Shared per-frame inputs ----

/** Per-node CPU-side scratch: joint matrices and the list of morph targets with a non-zero weight. */
class FrameInputs {
	jointMatrices = new Float32Array(16);
	activeTargets = new Uint32Array(1);
	activeWeights = new Float32Array(1);
	activeCount = 0;
	jointCount = 0;

	update(geom: GeometryData, morphWeights: Float32Array | undefined, skin: SkeletonData | undefined, world: Mat4, skinMatrices: SkinMatrices): void {
		const T = Math.min(geom.morphTargets?.length ?? 0, morphWeights?.length ?? 0);
		if (this.activeTargets.length < T) {
			this.activeTargets = new Uint32Array(T);
			this.activeWeights = new Float32Array(T);
		}
		let n = 0;
		for (let t = 0; t < T; t++) {
			const w = morphWeights![t]!;
			if (Math.abs(w) < 1e-6) continue;
			this.activeTargets[n] = t;
			this.activeWeights[n] = w;
			n++;
		}
		this.activeCount = n;
		this.jointCount = skin ? skin.joints.length : 0;
		if (skin) {
			if (this.jointMatrices.length < this.jointCount * 16) this.jointMatrices = new Float32Array(this.jointCount * 16);
			skinMatrices(skin, world, this.jointMatrices);
		}
	}

	bounds(geom: GeometryData, out: AABB): void {
		deformedBounds(geom, this.activeTargets, this.activeWeights, this.activeCount, this.jointCount > 0 ? this.jointMatrices : null, this.jointCount, out);
	}
}

/**
 * Packs per-vertex inputs: position (3), normal (3), uv (2), then for each set of 4 bones its joints
 * (4, as floats) and weights (4); 1 set for 4 bones per vertex, 2 for 8.
 */
function packVertexInputs(geom: GeometryData, skinned: boolean, withBase: boolean): Float32Array {
	const vc = Math.floor(geom.positions.length / 3);
	const K = jointInfluences(geom);
	const stride = (withBase ? 8 : 0) + (skinned ? K * 2 : 0);
	const out = new Float32Array(Math.max(1, vc * stride));
	const { positions: p, normals: n, uvs, joints, weights } = geom;
	for (let v = 0; v < vc; v++) {
		let o = v * stride;
		if (withBase) {
			out[o] = p[v * 3] ?? 0;
			out[o + 1] = p[v * 3 + 1] ?? 0;
			out[o + 2] = p[v * 3 + 2] ?? 0;
			out[o + 3] = n[v * 3] ?? 0;
			out[o + 4] = n[v * 3 + 1] ?? 1;
			out[o + 5] = n[v * 3 + 2] ?? 0;
			out[o + 6] = uvs?.[v * 2] ?? 0;
			out[o + 7] = uvs?.[v * 2 + 1] ?? 0;
			o += 8;
		}
		if (skinned) {
			for (let set = 0; set < K / 4; set++) {
				for (let k = 0; k < 4; k++) {
					out[o + set * 8 + k] = joints![v * K + set * 4 + k] ?? 0;
					out[o + set * 8 + 4 + k] = weights![v * K + set * 4 + k] ?? 0;
				}
			}
		}
	}
	return out;
}

/** Packs morph deltas per target, then per vertex: position delta (3), normal delta (3), plus `pad` zeros. */
function packMorphDeltas(geom: GeometryData, pad: number): Float32Array {
	const vc = Math.floor(geom.positions.length / 3);
	const targets = geom.morphTargets ?? [];
	const per = 6 + pad;
	const out = new Float32Array(Math.max(1, targets.length * vc * per));
	for (let t = 0; t < targets.length; t++) {
		const dp = targets[t]!.positions;
		const dn = targets[t]!.normals;
		for (let v = 0; v < vc; v++) {
			const o = (t * vc + v) * per;
			for (let c = 0; c < 3; c++) {
				out[o + c] = dp?.[v * 3 + c] ?? 0;
				out[o + (pad > 0 ? 4 : 3) + c] = dn?.[v * 3 + c] ?? 0;
			}
		}
	}
	return out;
}

function isSkinned(geom: GeometryData, skin: SkeletonData | undefined): boolean {
	return skin !== undefined && skin.joints.length > 0 && geom.joints !== undefined && geom.weights !== undefined;
}

// ---- WebGPU: compute shader ----

const GPU_BUF_COPY_DST = 0x0008;
const GPU_BUF_UNIFORM = 0x0040;
const GPU_BUF_STORAGE = 0x0080;

interface GPUBufferX {
	destroy(): void;
}
interface GPUComputePassX {
	setPipeline(p: unknown): void;
	setBindGroup(index: number, group: unknown): void;
	dispatchWorkgroups(x: number): void;
	end(): void;
}
interface GPUComputePipelineX {
	getBindGroupLayout(i: number): unknown;
}
interface GPUDeviceX {
	readonly queue: { writeBuffer(b: unknown, offset: number, data: ArrayBufferView): void; submit(cbs: readonly unknown[]): void };
	readonly limits?: { readonly maxStorageBufferBindingSize?: number; readonly maxComputeWorkgroupsPerDimension?: number };
	createBuffer(d: { label?: string; size: number; usage: number }): GPUBufferX;
	createShaderModule(d: { label?: string; code: string }): unknown;
	createComputePipeline(d: Record<string, unknown>): GPUComputePipelineX;
	createComputePipelineAsync?(d: Record<string, unknown>): Promise<GPUComputePipelineX>;
	createBindGroup(d: { layout: unknown; entries: Array<{ binding: number; resource: unknown }> }): unknown;
	createCommandEncoder(d?: { label?: string }): { beginComputePass(d?: { label?: string }): GPUComputePassX; finish(): unknown };
}
/** The WebGPU backend's own fields this deformer reads (same package, so kept in step with `ather3d/hal`). */
interface WebGPUInternals {
	readonly recoveryCount: number;
	readonly _device: GPUDeviceX | null;
	readonly _gpuBuffers: Map<number, GPUBufferX>;
}

const DEFORM_WGSL = /* wgsl */ `
struct Params { vertexCount: u32, morphCount: u32, jointCount: u32, influences: u32 }
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> vin: array<f32>;
@group(0) @binding(2) var<storage, read> morph: array<f32>;
@group(0) @binding(3) var<storage, read> activeMorphs: array<vec2f>;
@group(0) @binding(4) var<storage, read> joints: array<mat4x4f>;
@group(0) @binding(5) var<storage, read_write> vout: array<f32>;

@compute @workgroup_size(${WORKGROUP})
fn main(@builtin(global_invocation_id) id: vec3u) {
  let v = id.x;
  if (v >= params.vertexCount) { return; }
  let skinned = params.jointCount > 0u;
  let b = v * select(8u, 8u + params.influences * 2u, skinned);
  var p = vec3f(vin[b], vin[b + 1u], vin[b + 2u]);
  var n = vec3f(vin[b + 3u], vin[b + 4u], vin[b + 5u]);
  for (var i = 0u; i < params.morphCount; i++) {
    let a = activeMorphs[i];
    let o = (u32(a.x) * params.vertexCount + v) * 6u;
    p += vec3f(morph[o], morph[o + 1u], morph[o + 2u]) * a.y;
    n += vec3f(morph[o + 3u], morph[o + 4u], morph[o + 5u]) * a.y;
  }
  if (skinned) {
    let sets = params.influences / 4u;
    var s = 0.0;
    for (var k = 0u; k < sets; k++) {
      let wo = b + 12u + k * 8u;
      s += vin[wo] + vin[wo + 1u] + vin[wo + 2u] + vin[wo + 3u];
    }
    if (s >= 1e-6) {
      let last = f32(params.jointCount - 1u);
      var m = mat4x4f();
      for (var k = 0u; k < sets; k++) {
        let o = b + 8u + k * 8u;
        let j = vec4f(vin[o], vin[o + 1u], vin[o + 2u], vin[o + 3u]);
        let wn = vec4f(vin[o + 4u], vin[o + 5u], vin[o + 6u], vin[o + 7u]) / s;
        m += joints[u32(min(j.x, last))] * wn.x + joints[u32(min(j.y, last))] * wn.y
           + joints[u32(min(j.z, last))] * wn.z + joints[u32(min(j.w, last))] * wn.w;
      }
      p = (m * vec4f(p, 1.0)).xyz;
      n = (m * vec4f(n, 0.0)).xyz;
    }
  }
  let len = length(n);
  if (len > 1e-6) { n = n / len; }
  let o = v * 8u;
  vout[o] = p.x; vout[o + 1u] = p.y; vout[o + 2u] = p.z;
  vout[o + 3u] = n.x; vout[o + 4u] = n.y; vout[o + 5u] = n.z;
  vout[o + 6u] = vin[b + 6u]; vout[o + 7u] = vin[b + 7u];
}
`;

interface WebGPUGeometry {
	readonly skinned: boolean;
	readonly influences: number;
	readonly vin: GPUBufferX;
	readonly morph: GPUBufferX | null;
	users: number;
}

interface WebGPUNode {
	readonly geom: GeometryData;
	readonly skinned: boolean;
	readonly g: WebGPUGeometry;
	readonly inputs: FrameInputs;
	readonly params: GPUBufferX;
	readonly paramData: Uint32Array;
	active: GPUBufferX;
	activeCap: number;
	readonly activeData: Float32Array;
	joints: GPUBufferX;
	jointCap: number;
	bindGroup: unknown;
	boundOut: GPUBufferX | null;
}

class WebGPUMeshDeformer implements GpuMeshDeformer {
	private readonly _backend: WebGPUInternals;
	private readonly _skinMatrices: SkinMatrices;
	private _device: GPUDeviceX | null = null;
	private _epoch = -1;
	private _pipeline: GPUComputePipelineX | null = null;
	/** Set when the pipeline failed to build: every mesh is then deformed on the CPU. */
	private _broken = false;
	private _empty: GPUBufferX | null = null;
	private readonly _geoms = new Map<GeometryData, WebGPUGeometry>();
	private readonly _nodes = new Map<SceneNode, WebGPUNode>();
	private _encoder: ReturnType<GPUDeviceX['createCommandEncoder']> | null = null;
	private _pass: GPUComputePassX | null = null;

	constructor(backend: WebGPUInternals, skinMatrices: SkinMatrices) {
		this._backend = backend;
		this._skinMatrices = skinMatrices;
	}

	/**
	 * Returns the device once the pipeline is built on it, or `null` (deform on the CPU) while it is
	 * building or if it failed. After a device loss every old object is dead, so it starts over.
	 */
	private _ready(): GPUDeviceX | null {
		const device = this._backend._device;
		if (!device || this._broken) return null;
		if (device !== this._device || this._epoch !== this._backend.recoveryCount) {
			this._geoms.clear();
			this._nodes.clear();
			this._encoder = null;
			this._pass = null;
			this._pipeline = null;
			this._device = device;
			this._epoch = this._backend.recoveryCount;
			this._empty = device.createBuffer({ label: 'ather3d:deform:empty', size: 64, usage: GPU_BUF_STORAGE });
			const module = device.createShaderModule({ label: 'ather3d:deform', code: DEFORM_WGSL });
			const desc = { label: 'ather3d:deform', layout: 'auto', compute: { module, entryPoint: 'main' } };
			if (device.createComputePipelineAsync) {
				// Async creation reports shader or pipeline errors as a rejection instead of a silent invalid pipeline.
				device.createComputePipelineAsync(desc).then(
					(p) => {
						if (this._device === device) this._pipeline = p;
					},
					() => {
						if (this._device === device) this._broken = true;
					},
				);
			} else {
				this._pipeline = device.createComputePipeline(desc);
			}
		}
		return this._pipeline ? device : null;
	}

	deform(
		node: SceneNode,
		geom: GeometryData,
		_base: GPUBufferRef,
		morphWeights: Float32Array | undefined,
		skin: SkeletonData | undefined,
		world: Mat4,
		out: GPUBufferRef,
		bounds: AABB,
	): boolean {
		const device = this._ready();
		const outBuf = this._backend._gpuBuffers.get(out.id);
		if (!device || !outBuf || out.descriptor.usage !== 'vertex-storage') return false;
		const vc = Math.floor(geom.positions.length / 3);
		const skinned = isSkinned(geom, skin);
		const T = geom.morphTargets?.length ?? 0;
		const maxBinding = device.limits?.maxStorageBufferBindingSize ?? 134217728;
		const maxGroups = device.limits?.maxComputeWorkgroupsPerDimension ?? 65535;
		const K = jointInfluences(geom);
		if (vc === 0 || Math.ceil(vc / WORKGROUP) > maxGroups || vc * (32 + 8 * K) > maxBinding || T * vc * 24 > maxBinding) return false;

		let state = this._nodes.get(node);
		if (state && (state.geom !== geom || state.skinned !== skinned)) {
			this.release(node);
			state = undefined;
		}
		if (!state) {
			let g = this._geoms.get(geom);
			if (g && g.skinned !== skinned) {
				// Another node uses this geometry the other way; keep both by not sharing.
				g = undefined;
			}
			if (!g) {
				const vin = packVertexInputs(geom, skinned, true);
				const vinBuf = device.createBuffer({ label: 'ather3d:deform:vertices', size: vin.byteLength, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
				device.queue.writeBuffer(vinBuf, 0, vin);
				let morphBuf: GPUBufferX | null = null;
				if (T > 0) {
					const md = packMorphDeltas(geom, 0);
					morphBuf = device.createBuffer({ label: 'ather3d:deform:morphs', size: md.byteLength, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
					device.queue.writeBuffer(morphBuf, 0, md);
				}
				g = { skinned, influences: K, vin: vinBuf, morph: morphBuf, users: 0 };
				if (!this._geoms.has(geom)) this._geoms.set(geom, g);
			}
			g.users++;
			const activeCap = Math.max(1, T);
			const jointCap = Math.max(1, skinned ? skin!.joints.length : 1);
			state = {
				geom,
				skinned,
				g,
				inputs: new FrameInputs(),
				params: device.createBuffer({ label: 'ather3d:deform:params', size: 16, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST }),
				paramData: new Uint32Array(4),
				active: device.createBuffer({ label: 'ather3d:deform:active', size: activeCap * 8, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST }),
				activeCap,
				activeData: new Float32Array(activeCap * 2),
				joints: device.createBuffer({ label: 'ather3d:deform:joints', size: jointCap * 64, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST }),
				jointCap,
				bindGroup: null,
				boundOut: null,
			};
			this._nodes.set(node, state);
		}
		const g = state.g;

		const inputs = state.inputs;
		inputs.update(geom, morphWeights, skinned ? skin : undefined, world, this._skinMatrices);
		if (inputs.jointCount > state.jointCap) {
			state.joints.destroy();
			state.jointCap = inputs.jointCount;
			state.joints = device.createBuffer({ label: 'ather3d:deform:joints', size: state.jointCap * 64, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
			state.bindGroup = null;
		}
		for (let a = 0; a < inputs.activeCount; a++) {
			state.activeData[a * 2] = inputs.activeTargets[a]!;
			state.activeData[a * 2 + 1] = inputs.activeWeights[a]!;
		}
		if (inputs.activeCount > 0) device.queue.writeBuffer(state.active, 0, state.activeData.subarray(0, inputs.activeCount * 2));
		if (inputs.jointCount > 0) device.queue.writeBuffer(state.joints, 0, inputs.jointMatrices.subarray(0, inputs.jointCount * 16));
		state.paramData[0] = vc;
		state.paramData[1] = inputs.activeCount;
		state.paramData[2] = inputs.jointCount;
		state.paramData[3] = g.influences;
		device.queue.writeBuffer(state.params, 0, state.paramData);

		if (!state.bindGroup || state.boundOut !== outBuf) {
			state.boundOut = outBuf;
			state.bindGroup = device.createBindGroup({
				layout: this._pipeline!.getBindGroupLayout(0),
				entries: [
					{ binding: 0, resource: { buffer: state.params } },
					{ binding: 1, resource: { buffer: g.vin } },
					{ binding: 2, resource: { buffer: g.morph ?? this._empty! } },
					{ binding: 3, resource: { buffer: state.active } },
					{ binding: 4, resource: { buffer: state.joints } },
					{ binding: 5, resource: { buffer: outBuf, size: vc * 32 } },
				],
			});
		}

		if (!this._pass) {
			this._encoder = device.createCommandEncoder({ label: 'ather3d:deform' });
			this._pass = this._encoder.beginComputePass({ label: 'MeshDeformPass' });
			this._pass.setPipeline(this._pipeline);
		}
		this._pass.setBindGroup(0, state.bindGroup);
		this._pass.dispatchWorkgroups(Math.ceil(vc / WORKGROUP));
		inputs.bounds(geom, bounds);
		return true;
	}

	flush(): void {
		if (!this._pass || !this._encoder || !this._device) return;
		this._pass.end();
		this._device.queue.submit([this._encoder.finish()]);
		this._pass = null;
		this._encoder = null;
	}

	release(node: SceneNode): void {
		const state = this._nodes.get(node);
		if (!state) return;
		this._nodes.delete(node);
		state.params.destroy();
		state.active.destroy();
		state.joints.destroy();
		const g = state.g;
		if (--g.users === 0) {
			g.vin.destroy();
			g.morph?.destroy();
			if (this._geoms.get(state.geom) === g) this._geoms.delete(state.geom);
		}
	}

	dispose(): void {
		this.flush();
		for (const node of [...this._nodes.keys()]) this.release(node);
		this._empty?.destroy();
		this._empty = null;
		this._pipeline = null;
		this._device = null;
	}
}

// ---- WebGL 2: transform feedback ----

/** The WebGL 2 backend's own fields this deformer reads (same package, so kept in step with `ather3d/hal`). */
interface WebGL2Internals {
	readonly recoveryCount: number;
	readonly _gl: WebGL2RenderingContext | null;
	readonly _glBuffers: Map<number, WebGLBuffer>;
}

const DEFORM_GLSL_VS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_joints;
layout(location = 4) in vec4 a_weights;
layout(location = 5) in vec4 a_joints1;
layout(location = 6) in vec4 a_weights1;
uniform sampler2D u_morph;
uniform sampler2D u_active;
uniform sampler2D u_joints;
uniform int u_vertexCount;
uniform int u_morphCount;
uniform int u_jointCount;
uniform int u_influences;
out vec3 v_pos;
out vec3 v_normal;
out vec2 v_uv;
vec4 fetch(sampler2D t, int i) {
  int w = textureSize(t, 0).x;
  return texelFetch(t, ivec2(i % w, i / w), 0);
}
mat4 joint(float j) {
  int i = int(min(j, float(u_jointCount - 1))) * 4;
  return mat4(fetch(u_joints, i), fetch(u_joints, i + 1), fetch(u_joints, i + 2), fetch(u_joints, i + 3));
}
void main() {
  vec3 p = a_pos;
  vec3 n = a_normal;
  for (int i = 0; i < u_morphCount; i++) {
    vec4 a = fetch(u_active, i);
    int o = (int(a.x) * u_vertexCount + gl_VertexID) * 2;
    p += fetch(u_morph, o).xyz * a.y;
    n += fetch(u_morph, o + 1).xyz * a.y;
  }
  if (u_jointCount > 0) {
    bool eight = u_influences == 8;
    vec4 w1 = eight ? a_weights1 : vec4(0.0);
    float s = dot(a_weights, vec4(1.0)) + dot(w1, vec4(1.0));
    if (s >= 1e-6) {
      vec4 w = a_weights / s;
      mat4 m = joint(a_joints.x) * w.x + joint(a_joints.y) * w.y + joint(a_joints.z) * w.z + joint(a_joints.w) * w.w;
      if (eight) {
        w1 /= s;
        m += joint(a_joints1.x) * w1.x + joint(a_joints1.y) * w1.y + joint(a_joints1.z) * w1.z + joint(a_joints1.w) * w1.w;
      }
      p = (m * vec4(p, 1.0)).xyz;
      n = (m * vec4(n, 0.0)).xyz;
    }
  }
  float len = length(n);
  if (len > 1e-6) n /= len;
  v_pos = p;
  v_normal = n;
  v_uv = a_uv;
  gl_PointSize = 1.0;
  gl_Position = vec4(0.0);
}
`;
const DEFORM_GLSL_FS = `#version 300 es
precision mediump float;
out vec4 o_color;
void main() { o_color = vec4(0.0); }
`;

interface FloatTexture {
	readonly tex: WebGLTexture;
	readonly w: number;
	readonly h: number;
	readonly scratch: Float32Array;
}

interface WebGL2Geometry {
	readonly skinned: boolean;
	readonly influences: number;
	readonly vao: WebGLVertexArrayObject;
	readonly baseNative: WebGLBuffer;
	readonly skinBuf: WebGLBuffer | null;
	readonly morph: FloatTexture | null;
	users: number;
}

interface WebGL2Node {
	readonly geom: GeometryData;
	readonly skinned: boolean;
	readonly g: WebGL2Geometry;
	readonly inputs: FrameInputs;
	active: FloatTexture;
	joints: FloatTexture;
}

class WebGL2MeshDeformer implements GpuMeshDeformer {
	private readonly _backend: WebGL2Internals;
	private readonly _skinMatrices: SkinMatrices;
	private _gl: WebGL2RenderingContext | null = null;
	private _epoch = -1;
	private _program: WebGLProgram | null = null;
	private _tf: WebGLTransformFeedback | null = null;
	private _uVertexCount: WebGLUniformLocation | null = null;
	private _uMorphCount: WebGLUniformLocation | null = null;
	private _uJointCount: WebGLUniformLocation | null = null;
	private _uInfluences: WebGLUniformLocation | null = null;
	private _emptyTex: FloatTexture | null = null;
	private _maxTex = 4096;
	private _broken = false;
	private _drew = false;
	private readonly _geoms = new Map<GeometryData, WebGL2Geometry>();
	private readonly _nodes = new Map<SceneNode, WebGL2Node>();

	constructor(backend: WebGL2Internals, skinMatrices: SkinMatrices) {
		this._backend = backend;
		this._skinMatrices = skinMatrices;
	}

	private _ready(): WebGL2RenderingContext | null {
		const gl = this._backend._gl;
		if (!gl || this._broken || gl.isContextLost()) return null;
		if (gl === this._gl && this._epoch === this._backend.recoveryCount) return gl;
		// First use, or the context was restored: everything made on the old one is gone.
		this._geoms.clear();
		this._nodes.clear();
		this._gl = gl;
		this._epoch = this._backend.recoveryCount;
		const compile = (type: number, src: string): WebGLShader | null => {
			const sh = gl.createShader(type);
			if (!sh) return null;
			gl.shaderSource(sh, src);
			gl.compileShader(sh);
			return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
		};
		const vs = compile(gl.VERTEX_SHADER, DEFORM_GLSL_VS);
		const fs = compile(gl.FRAGMENT_SHADER, DEFORM_GLSL_FS);
		const program = gl.createProgram();
		if (!vs || !fs || !program) {
			this._broken = true;
			return null;
		}
		gl.attachShader(program, vs);
		gl.attachShader(program, fs);
		gl.transformFeedbackVaryings(program, ['v_pos', 'v_normal', 'v_uv'], gl.INTERLEAVED_ATTRIBS);
		gl.linkProgram(program);
		gl.deleteShader(vs);
		gl.deleteShader(fs);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			gl.deleteProgram(program);
			this._broken = true;
			return null;
		}
		this._program = program;
		gl.useProgram(program);
		gl.uniform1i(gl.getUniformLocation(program, 'u_morph'), 0);
		gl.uniform1i(gl.getUniformLocation(program, 'u_active'), 1);
		gl.uniform1i(gl.getUniformLocation(program, 'u_joints'), 2);
		this._uVertexCount = gl.getUniformLocation(program, 'u_vertexCount');
		this._uMorphCount = gl.getUniformLocation(program, 'u_morphCount');
		this._uJointCount = gl.getUniformLocation(program, 'u_jointCount');
		this._uInfluences = gl.getUniformLocation(program, 'u_influences');
		this._tf = gl.createTransformFeedback();
		this._maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
		this._emptyTex = this._floatTexture(gl, 1, null);
		return gl;
	}

	/** An RGBA32F texture holding `texels` texels, read with `texelFetch` (float textures can't be filtered). */
	private _floatTexture(gl: WebGL2RenderingContext, texels: number, data: Float32Array | null): FloatTexture {
		const w = Math.max(1, Math.min(texels, Math.min(this._maxTex, 4096)));
		const h = Math.max(1, Math.ceil(texels / w));
		const scratch = new Float32Array(w * h * 4);
		if (data) scratch.set(data.subarray(0, Math.min(data.length, scratch.length)));
		const tex = gl.createTexture()!;
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, scratch);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		return { tex, w, h, scratch };
	}

	private _upload(gl: WebGL2RenderingContext, t: FloatTexture): void {
		gl.bindTexture(gl.TEXTURE_2D, t.tex);
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, t.scratch);
	}

	deform(
		node: SceneNode,
		geom: GeometryData,
		base: GPUBufferRef,
		morphWeights: Float32Array | undefined,
		skin: SkeletonData | undefined,
		world: Mat4,
		out: GPUBufferRef,
		bounds: AABB,
	): boolean {
		const gl = this._ready();
		const outBuf = this._backend._glBuffers.get(out.id);
		const baseBuf = this._backend._glBuffers.get(base.id);
		if (!gl || !outBuf || !baseBuf) return false;
		const vc = Math.floor(geom.positions.length / 3);
		const skinned = isSkinned(geom, skin);
		const T = geom.morphTargets?.length ?? 0;
		const texW = Math.min(this._maxTex, 4096);
		if (vc === 0 || T * vc * 2 > texW * this._maxTex || T * vc * 2 >= 2 ** 31) return false;

		let state = this._nodes.get(node);
		if (state && (state.geom !== geom || state.skinned !== skinned || state.g.baseNative !== baseBuf)) {
			this.release(node);
			state = undefined;
		}
		if (!state) {
			let g = this._geoms.get(geom);
			if (g && (g.skinned !== skinned || g.baseNative !== baseBuf)) g = undefined;
			if (!g) {
				const vao = gl.createVertexArray()!;
				gl.bindVertexArray(vao);
				gl.bindBuffer(gl.ARRAY_BUFFER, baseBuf);
				gl.enableVertexAttribArray(0);
				gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
				gl.enableVertexAttribArray(1);
				gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
				gl.enableVertexAttribArray(2);
				gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
				let skinBuf: WebGLBuffer | null = null;
				const K = jointInfluences(geom);
				if (skinned) {
					skinBuf = gl.createBuffer();
					gl.bindBuffer(gl.ARRAY_BUFFER, skinBuf);
					gl.bufferData(gl.ARRAY_BUFFER, packVertexInputs(geom, true, false), gl.STATIC_DRAW);
					// One joints + weights attribute pair per set of 4 bones (locations 3-4, then 5-6).
					for (let set = 0; set < K / 4; set++) {
						gl.enableVertexAttribArray(3 + set * 2);
						gl.vertexAttribPointer(3 + set * 2, 4, gl.FLOAT, false, K * 8, set * 32);
						gl.enableVertexAttribArray(4 + set * 2);
						gl.vertexAttribPointer(4 + set * 2, 4, gl.FLOAT, false, K * 8, set * 32 + 16);
					}
				}
				gl.bindVertexArray(null);
				gl.bindBuffer(gl.ARRAY_BUFFER, null);
				const morph = T > 0 ? this._floatTexture(gl, T * vc * 2, packMorphDeltas(geom, 2)) : null;
				g = { skinned, influences: K, vao, baseNative: baseBuf, skinBuf, morph, users: 0 };
				if (!this._geoms.has(geom)) this._geoms.set(geom, g);
			}
			g.users++;
			state = {
				geom,
				skinned,
				g,
				inputs: new FrameInputs(),
				active: this._floatTexture(gl, Math.max(1, T), null),
				joints: this._floatTexture(gl, Math.max(1, skinned ? skin!.joints.length : 1) * 4, null),
			};
			this._nodes.set(node, state);
		}

		const inputs = state.inputs;
		inputs.update(geom, morphWeights, skinned ? skin : undefined, world, this._skinMatrices);
		if (inputs.activeCount > 0) {
			const a = state.active.scratch;
			for (let i = 0; i < inputs.activeCount; i++) {
				a[i * 4] = inputs.activeTargets[i]!;
				a[i * 4 + 1] = inputs.activeWeights[i]!;
			}
			this._upload(gl, state.active);
		}
		if (inputs.jointCount > 0) {
			if (inputs.jointCount * 4 > state.joints.w * state.joints.h) {
				gl.deleteTexture(state.joints.tex);
				state.joints = this._floatTexture(gl, inputs.jointCount * 4, null);
			}
			state.joints.scratch.set(inputs.jointMatrices.subarray(0, inputs.jointCount * 16));
			this._upload(gl, state.joints);
		}

		gl.useProgram(this._program);
		gl.uniform1i(this._uVertexCount, vc);
		gl.uniform1i(this._uMorphCount, inputs.activeCount);
		gl.uniform1i(this._uJointCount, inputs.jointCount);
		gl.uniform1i(this._uInfluences, state.g.influences);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, (state.g.morph ?? this._emptyTex!).tex);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, state.active.tex);
		gl.activeTexture(gl.TEXTURE2);
		gl.bindTexture(gl.TEXTURE_2D, state.joints.tex);

		// WebGL forbids a transform-feedback buffer being bound anywhere else while it is written.
		gl.bindBuffer(gl.ARRAY_BUFFER, null);
		gl.bindVertexArray(state.g.vao);
		gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this._tf);
		gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, outBuf);
		gl.enable(gl.RASTERIZER_DISCARD);
		gl.beginTransformFeedback(gl.POINTS);
		gl.drawArrays(gl.POINTS, 0, vc);
		gl.endTransformFeedback();
		gl.disable(gl.RASTERIZER_DISCARD);
		gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
		gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
		gl.bindVertexArray(null);
		this._drew = true;

		inputs.bounds(geom, bounds);
		return true;
	}

	flush(): void {
		const gl = this._gl;
		if (!gl || !this._drew) return;
		this._drew = false;
		// Leave no float texture on a unit the material shaders sample (unit 0 holds the shadow map).
		for (let u = 2; u >= 0; u--) {
			gl.activeTexture(gl.TEXTURE0 + u);
			gl.bindTexture(gl.TEXTURE_2D, null);
		}
	}

	release(node: SceneNode): void {
		const state = this._nodes.get(node);
		if (!state) return;
		this._nodes.delete(node);
		const gl = this._gl;
		if (!gl) return;
		gl.deleteTexture(state.active.tex);
		gl.deleteTexture(state.joints.tex);
		const g = state.g;
		if (--g.users === 0) {
			gl.deleteVertexArray(g.vao);
			if (g.skinBuf) gl.deleteBuffer(g.skinBuf);
			if (g.morph) gl.deleteTexture(g.morph.tex);
			if (this._geoms.get(state.geom) === g) this._geoms.delete(state.geom);
		}
	}

	dispose(): void {
		for (const node of [...this._nodes.keys()]) this.release(node);
		const gl = this._gl;
		if (gl) {
			if (this._program) gl.deleteProgram(this._program);
			if (this._tf) gl.deleteTransformFeedback(this._tf);
			if (this._emptyTex) gl.deleteTexture(this._emptyTex.tex);
		}
		this._program = null;
		this._tf = null;
		this._emptyTex = null;
		this._gl = null;
	}
}

/**
 * Makes the GPU deformer for `backend`: a compute shader on WebGPU, transform feedback on WebGL 2,
 * and `null` (CPU deformation) on the headless backend.
 */
export function createGpuMeshDeformer(backend: GraphicsBackend, skinMatrices: SkinMatrices): GpuMeshDeformer | null {
	if (backend.kind === 'webgpu') return new WebGPUMeshDeformer(backend as unknown as WebGPUInternals, skinMatrices);
	if (backend.kind === 'webgl2') return new WebGL2MeshDeformer(backend as unknown as WebGL2Internals, skinMatrices);
	return null;
}
