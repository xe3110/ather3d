// Compute shaders of an app's own (WebGPU): WGSL over buffers named by the app, whose declarations are written for it.
// The buffers can be a mesh's vertices or instances, so what a shader computes is drawn without passing the CPU.
import type { GeometryData, ResourceHandle, TextureData } from '../core/index.ts';
import type { GPUBufferRef, GPUTextureRef } from '../hal/index.ts';
import { uploadedGeometry, uploadedTexture, type Renderer } from '../renderer/index.ts';

type Data = Float32Array | Uint32Array | Int32Array;
type Scalar = 'f32' | 'u32' | 'i32';
/** A buffer's elements. `Vertex`: `{ x, y, z, nx, ny, nz, u, v: f32 }`. `atomic<…>` can be counted in by many at once. */
export type ElementType = Scalar | 'vec2f' | 'vec4f' | 'vec2u' | 'vec4u' | 'vec2i' | 'vec4i' | 'mat4x4f' | 'Vertex' | 'atomic<u32>' | 'atomic<i32>';
const SIZE: Record<string, number> = { f32: 1, u32: 1, i32: 1, 'atomic<u32>': 1, 'atomic<i32>': 1, mat4x4f: 16, Vertex: 8 };
const sizeOf = (t: ElementType): number => SIZE[t] ?? +t[3]!;

/** @internal The parts of the WebGPU backend used here. */
interface Backend { readonly _device: GPUDevice | null; readonly _gpuBuffers: Map<number, GPUBuffer>; readonly _gpuTextures: Map<number, GPUTexture> }
const inner = (r: Renderer): Backend => r.backend as unknown as Backend;
/** Whether the renderer can run compute shaders: only on WebGPU. */
export const canCompute = (renderer: Renderer): boolean => renderer.backend.kind === 'webgpu' && !!inner(renderer)._device;
const deviceOf = (r: Renderer): GPUDevice => {
	if (!canCompute(r)) throw new Error('ather3d: compute shaders need WebGPU, and this renderer has none: ask canCompute() first');
	return inner(r)._device!;
};

export interface StorageBuffer {
	readonly type: ElementType;
	/** How many elements. */
	readonly length: number;
	/** What the GPU holds now: a `Uint32Array` or `Int32Array` for whole numbers. Waits for the shaders already started. */
	read(): Promise<Data>;
	/** Replaces elements, from the `at`th on. */
	write(data: Data, at?: number): void;
	/** Copies it into a texture of the renderer's, whose pixels its rows are: a `u32` each for `rgba8unorm` (`pack4x8unorm()`). The width must be a multiple of 64. */
	copyTo(texture: ResourceHandle<TextureData>): void;
	/** Frees it, if it is one of `storage()`. */
	dispose(): void;
	/** @internal */
	readonly _ref: () => GPUBufferRef;
}

function wrap(renderer: Renderer, type: ElementType, floats: number, ref: () => GPUBufferRef, dispose = (): void => {}): StorageBuffer {
	const of = (): GPUBuffer => inner(renderer)._gpuBuffers.get(ref().id)!;
	return {
		type,
		length: floats / sizeOf(type),
		_ref: ref,
		dispose,
		async read() {
			const d = deviceOf(renderer), size = floats * 4, to = d.createBuffer({ size, usage: 9 }), e = d.createCommandEncoder();
			e.copyBufferToBuffer(of(), 0, to, 0, size);
			d.queue.submit([e.finish()]);
			await to.mapAsync(1);
			const bytes = to.getMappedRange().slice(0);
			to.destroy();
			return new (/u32|\du/.test(type) ? Uint32Array : /i32|\di/.test(type) ? Int32Array : Float32Array)(bytes);
		},
		write(data, at = 0) {
			renderer.backend.writeBuffer(ref(), data, at * sizeOf(type) * 4);
		},
		copyTo(texture) {
			const d = deviceOf(renderer), { width, height, format } = texture.value, e = d.createCommandEncoder();
			e.copyBufferToTexture({ buffer: of(), bytesPerRow: width * (format === 'rgba16float' ? 8 : 4) }, { texture: textureOf(renderer, texture) }, { width, height });
			d.queue.submit([e.finish()]);
		},
	};
}
const textureOf = (r: Renderer, t: ResourceHandle<TextureData>): GPUTexture => {
	const ref: GPUTextureRef | undefined = uploadedTexture(t.value);
	if (!ref) throw new Error('ather3d: the texture is not uploaded');
	return inner(r)._gpuTextures.get(ref.id)!;
};

/** A buffer for compute shaders: of `data`, or of so many elements of zeros. */
export function storage(renderer: Renderer, data: Data | number, type: ElementType = data instanceof Uint32Array ? 'u32' : data instanceof Int32Array ? 'i32' : 'f32'): StorageBuffer {
	deviceOf(renderer);
	const n = typeof data === 'number' ? data * sizeOf(type) : data.length, ref = renderer.backend.createBuffer({ label: 'ather3d:storage', byteLength: n * 4, usage: 'vertex-storage', ...(typeof data === 'number' ? {} : { initialData: data }) });
	return wrap(renderer, type, n, () => ref, () => renderer.backend.destroyBuffer(ref));
}

/**
 * An uploaded geometry's vertices, as `array<Vertex>`. The CPU's copy stays as it was, for rays and culling: give the geometry `bounds` that
 * hold wherever the shader may move them.
 */
export const verticesOf = (renderer: Renderer, geometry: ResourceHandle<GeometryData>): StorageBuffer =>
	wrap(renderer, 'Vertex', (geometry.value.positions.length / 3) * 8, () => {
		const b = uploadedGeometry(geometry.value);
		if (!b) throw new Error('ather3d: the geometry is not uploaded');
		return b.vertexBuffer;
	});

/**
 * A mesh's `instances` as `array<mat4x4f>`, or its `instanceColors` as `array<vec4f>`: give that array itself. The GPU's
 * copy is kept until `dispose()`, also while the mesh is out of sight. Give the mesh `instanceBounds`, as the CPU no longer knows where they are.
 */
export const instancesOf = (renderer: Renderer, instances: Float32Array, type: 'mat4x4f' | 'vec4f' = 'mat4x4f'): StorageBuffer =>
	wrap(renderer, type, instances.length, () => renderer._getOrCreateInstanceBuffer(instances, true), () => renderer._getOrCreateInstanceBuffer(instances, false));

type UniformValue = number | readonly number[] | Float32Array;
export interface ComputeOptions<U extends Record<string, UniformValue>> {
	/**
	 * WGSL with an entry point `main`. The `buffers`, `textures` (`texture_2d<f32>`, for `textureLoad()`) and `uniforms` (`u.name`) are declared already, by their names here.
	 */
	readonly code: string;
	readonly buffers?: Readonly<Record<string, StorageBuffer>>;
	readonly textures?: Readonly<Record<string, ResourceHandle<TextureData>>>;
	/** Values at the start: a number is an `f32`, 2 to 4 of them a vector, 16 a matrix. */
	readonly uniforms?: U;
}
export interface Compute<U extends Record<string, UniformValue>> {
	/** Runs `x` × `y` × `z` workgroups (not threads: divide by the shader's `@workgroup_size`), with these uniforms from now on. */
	run(x: number, y?: number, z?: number, uniforms?: Partial<Record<keyof U, UniformValue>>): void;
}

/** Compiles a compute shader. It fails with the compiler's message where the code has an error, and without WebGPU. */
export async function createCompute<U extends Record<string, UniformValue> = Record<string, UniformValue>>(renderer: Renderer, { code, buffers = {}, textures = {}, uniforms }: ComputeOptions<U>): Promise<Compute<U>> {
	const names = Object.keys(buffers), maps = Object.keys(textures), fields: [string, string, number, number][] = [];
	let end = 0;
	for (const [name, v] of Object.entries(uniforms ?? {})) {
		const n = typeof v === 'number' ? 1 : v.length, align = n === 1 ? 1 : n === 2 ? 2 : 4;
		if (![1, 2, 3, 4, 16].includes(n)) throw new Error(`ather3d: uniform "${name}" has ${n} numbers: 1 to 4, or 16`);
		end = Math.ceil(end / align) * align;
		fields.push([name, n === 1 ? 'f32' : n === 16 ? 'mat4x4f' : `vec${n}f`, end, n]);
		end += n;
	}
	const U0 = names.length + maps.length, values = new Float32Array(Math.ceil(end / 4) * 4 || 4);
	const set = (all: Readonly<Record<string, UniformValue | undefined>>): void => {
		for (const [name, , at] of fields) {
			const v = all[name];
			if (v !== undefined) values.set(typeof v === 'number' ? [v] : v, at);
		}
	};
	set(uniforms ?? {});
	const head = [
		...names.map((n, i) => `@group(0) @binding(${i}) var<storage, read_write> ${n}: array<${buffers[n]!.type}>;`),
		...maps.map((n, i) => `@group(0) @binding(${names.length + i}) var ${n}: texture_2d<f32>;`),
		fields.length ? `struct Uniforms { ${fields.map(([n, t]) => `${n}: ${t}`).join(', ')} }\n@group(0) @binding(${U0}) var<uniform> u: Uniforms;` : '',
		names.some((n) => buffers[n]!.type === 'Vertex') ? 'struct Vertex { x: f32, y: f32, z: f32, nx: f32, ny: f32, nz: f32, u: f32, v: f32 }' : '',
	].join('\n') + '\n';
	interface Made { device: GPUDevice; layout: GPUBindGroupLayout; pipe: GPUComputePipeline; block: GPUBuffer }
	const parts = (device: GPUDevice) => {
		const layout = device.createBindGroupLayout({ entries: [...names.map((_, i) => ({ binding: i, visibility: 4, buffer: { type: 'storage' as const } })), ...maps.map((_, i) => ({ binding: names.length + i, visibility: 4, texture: { sampleType: 'unfilterable-float' as const } })), ...(fields.length ? [{ binding: U0, visibility: 4, buffer: {} }] : [])] });
		const module = device.createShaderModule({ code: head + code });
		return { device, layout, module, block: device.createBuffer({ size: values.byteLength, usage: 0x48 }), desc: { layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: 'main' } } };
	};
	const device = deviceOf(renderer), lines = head.split('\n').length - 1;
	// What is wrong with the code is thrown, and not logged as well.
	device.pushErrorScope('validation');
	const first = parts(device);
	void device.popErrorScope();
	const errors = (await first.module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
	if (errors.length) throw new Error(`ather3d: compute shader: ${errors.map((m) => `line ${m.lineNum - lines}: ${m.message}`).join('\n')}`);
	let made: Made = { ...first, pipe: await device.createComputePipelineAsync(first.desc) };
	return {
		run(x, y = 1, z = 1, now) {
			const device = deviceOf(renderer);
			// After a lost device, on the new one.
			if (made.device !== device) {
				const p = parts(device);
				made = { ...p, pipe: device.createComputePipeline(p.desc) };
			}
			if (now) set(now);
			if (fields.length) device.queue.writeBuffer(made.block, 0, values);
			const { _gpuBuffers: all } = inner(renderer), e = device.createCommandEncoder(), pass = e.beginComputePass();
			pass.setPipeline(made.pipe);
			pass.setBindGroup(0, device.createBindGroup({ layout: made.layout, entries: [...names.map((n, i) => ({ binding: i, resource: { buffer: all.get(buffers[n]!._ref().id)! } })), ...maps.map((n, i) => ({ binding: names.length + i, resource: textureOf(renderer, textures[n]!).createView() })), ...(fields.length ? [{ binding: U0, resource: { buffer: made.block } }] : [])] }));
			pass.dispatchWorkgroups(x, y, z);
			pass.end();
			device.queue.submit([e.finish()]);
		},
	};
}
