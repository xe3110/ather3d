export type BackendKind = 'webgpu' | 'webgl2' | 'headless';

export interface BufferDescriptor {
	readonly label: string;
	readonly byteLength: number;
	/** `'vertex-storage'`: a vertex buffer a compute shader can also write (GPU mesh deformation). */
	readonly usage: 'vertex' | 'index' | 'uniform' | 'storage' | 'vertex-storage';
	readonly initialData?: ArrayBufferView;
}

/**
 * GPU block-compressed formats (4x4 texels in 16 bytes), as Basis Universal transcodes to: BC7 on
 * desktop GPUs, ETC2 and ASTC on mobile. `GraphicsBackend.compressedTextureFormats` lists the ones
 * the device can sample.
 */
export type CompressedTextureFormat =
	| 'bc7-rgba-unorm'
	| 'bc7-rgba-unorm-srgb'
	| 'etc2-rgba8unorm'
	| 'etc2-rgba8unorm-srgb'
	| 'astc-4x4-unorm'
	| 'astc-4x4-unorm-srgb';

export function isCompressedFormat(format: string): format is CompressedTextureFormat {
	return format.startsWith('bc7') || format.startsWith('etc2') || format.startsWith('astc');
}

export interface TextureDescriptor {
	readonly label: string;
	readonly width: number;
	readonly height: number;
	readonly format: 'rgba8unorm' | 'rgba8unorm-srgb' | 'rgba16float' | 'rgba32uint' | 'rg16float' | 'rg32uint' | 'depth32float' | CompressedTextureFormat;
	readonly usage: 'sampled' | 'render-target' | 'shadow-map';
	readonly initialData?: ArrayBufferView;
	readonly magFilter?: 'nearest' | 'linear';
	readonly minFilter?: 'nearest' | 'linear';
	readonly wrapS?: 'repeat' | 'clamp-to-edge' | 'mirrored-repeat';
	readonly wrapT?: 'repeat' | 'clamp-to-edge' | 'mirrored-repeat';
	readonly generateMipmaps?: boolean;
	/** Mip levels 1, 2, ... in the texture's format, each half the size of the one before; used instead of `generateMipmaps`. */
	readonly mipLevels?: readonly ArrayBufferView[];
	/**
	 * Six square faces, +X, −X, +Y, −Y, +Z, −Z, one after another in `initialData` and in each of `mipLevels`,
	 * sampled by direction (`texture_cube` / `samplerCube`). Cube textures don't generate their own mips.
	 */
	readonly cube?: boolean | '3d';
	/** Mip levels to allocate for a `render-target` without data (default 1); a pass picks one with `colorMip`. */
	readonly mipLevelCount?: number;
	/**
	 * A `render-target` 2D array of this many layers, without data (`texture_2d_array` / `sampler2DArray`, linear;
	 * `rgba16float`, `rgba8unorm` or `rgba8unorm-srgb`); a pass draws into one with `colorFace`.
	 */
	readonly layers?: number;
	/** Anisotropic filtering samples, up to the backend's `maxAnisotropy` (default 1: off). Applies to linear, mipmapped textures. */
	readonly anisotropy?: number;
}

export interface ShaderDescriptor {
	readonly label: string;
	readonly wgsl: string;
	readonly glslVertex: string;
	readonly glslFragment: string;
}

/** What a blended color or alpha is multiplied by before the two are combined (WebGPU's `GPUBlendFactor` names). */
export type BlendFactor = 'zero' | 'one' | 'src' | 'one-minus-src' | 'src-alpha' | 'one-minus-src-alpha' | 'dst' | 'one-minus-dst' | 'dst-alpha' | 'one-minus-dst-alpha';
export interface BlendComponent {
	readonly srcFactor: BlendFactor;
	readonly dstFactor: BlendFactor;
	/** How the two products combine. `'min'` and `'max'` need both factors `'one'`. */
	readonly operation: 'add' | 'subtract' | 'reverse-subtract' | 'min' | 'max';
}
/** How a pipeline's output (`src`) combines with what is already drawn (`dst`). A WebGPU `GPUBlendState`. */
export interface BlendState {
	readonly color: BlendComponent;
	readonly alpha: BlendComponent;
}
const OVER: BlendState = {
	color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
	alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
};

export interface PipelineTextureSlot {
	/** Canonical material texture slot index (`0..23`; WGSL `@binding(1 + slot * 2)` & `@binding(2 + slot * 2)`). */
	readonly slot: number;
	/** GLSL 300 es `sampler2D` uniform name (for example `'u_baseColorTex'`). */
	readonly glslName: string;
	/** Default 1x1 fallback texture when unbound (`'normal'` for normal maps, `'white'` otherwise). */
	readonly fallback?: 'white' | 'normal';
	/** Declared as a cube texture (`texture_cube<f32>` / `samplerCube`), or a 3D one. */
	readonly cube?: boolean | '3d';
}

export interface PipelineDescriptor {
	readonly label: string;
	readonly shaderId: number;
	readonly cullMode: 'none' | 'back' | 'front';
	/**
	 * What the draws assemble (default: a triangle list). `'line-list'`: each index pair is a 1-pixel line.
	 * `'point-quads'`: each vertex is a point drawn as a quad, the vertex shader placing its 4 corners from the
	 * vertex index (0 to 3, modulo 4): the vertex buffer and the extra attribute buffers step once per instance, so a
	 * draw of `n` points is `drawIndexed(6, n)` with a quad's 6 indices bound. Every point reads the first instance
	 * matrix. `'segment-quads'`: the same, a segment an instance, from buffers that hold each segment's two ends one
	 * after the other (64 bytes of vertex data, and each extra attribute twice): the end's position at location 11, its
	 * UV at 12 and its color at 13; and a fifth extra buffer, the ends' distances along the line (2 floats), at 14.
	 */
	readonly topology?: 'line-list' | 'point-quads' | 'segment-quads';
	/**
	 * Point and segment quads whose corners are vertices: each point or segment is held once per corner (4 times), with
	 * 6 indices a quad, so the vertex attributes step per vertex and the instance matrix per instance. An instanced
	 * mesh's points or segments then draw in one `drawIndexed(6 · count, instances)`.
	 */
	readonly quadCorners?: boolean;
	/** Winding of front faces (default `'ccw'`); `'cw'` for meshes whose world matrix mirrors them. */
	readonly frontFace?: 'cw';
	readonly depthWrite: boolean;
	readonly shadowPass: boolean;
	/**
	 * With `shadowPass`: a material's shadow caster (alpha-tested or displaced), so the material bind group,
	 * its textures and its UV sets are bound too, and `fs_shadow` runs even without a color target.
	 */
	readonly shadowMaterial?: boolean;
	readonly alphaBlend?: boolean;
	/** With `alphaBlend`: how to blend (default: over what is behind, by alpha). */
	readonly blend?: BlendState;
	readonly reverseZ?: boolean;
	readonly hasBaseColorTexture?: boolean;
	readonly hasMetallicRoughnessTexture?: boolean;
	readonly hasNormalTexture?: boolean;
	readonly hasOcclusionTexture?: boolean;
	readonly hasEmissiveTexture?: boolean;
	/** Active material texture bindings declared in the shader (supersedes the 5 `has*Texture` flags when set). */
	readonly materialTextures?: readonly PipelineTextureSlot[];
	/** Whether the vertex shader reads `@location(7) uv1` (`TEXCOORD_1`). Same as bit 1 of `uvSets`. */
	readonly usesUV1?: boolean;
	/**
	 * Extra UV sets the vertex shader reads: bit `k` (1..3) means `TEXCOORD_k` at `@location(6 + k)`. Each set
	 * is its own vertex buffer (2 `float32` per vertex), in slots 2, 3, 4 in set order. Bit 4 means vertex colors
	 * (`COLOR_0`, 4 `float32` per vertex) at `@location(10)`, in the next slot. Bit 5 means `TEXCOORD_4` to
	 * `TEXCOORD_11`, two to each of the 4 `vec4f` at `@location(11)` on, in one buffer (not with `'segment-quads'`).
	 * Bit 6 replaces them all but the colors: `TEXCOORD_1` to `TEXCOORD_16`, two to each of 8 `vec4f` at locations 7 to 9
	 * and 11 to 15, in one buffer. Bit 7 is another vertex buffer (32 bytes a vertex) as `vec4f`s at locations 7 and 8, and
	 * bit 8 other instance matrices, at 11 to 14: what a mesh was a frame ago. Bit 9 makes the colors one an instance.
	 */
	readonly uvSets?: number;
	readonly receiveShadows?: boolean;
	/** Shadow-pass pipelines only: also run `fs_shadow`, writing to a color target of this format. */
	readonly colorTarget?: 'rg16float' | 'rg32uint' | 'rgba16float' | 'rgba32uint' | 'rgba8unorm' | 'rgba8unorm-srgb';
	/**
	 * `false` on a shadow-pass pipeline: no depth attachment or test, and group 0 binds the pass's input texture
	 * (`setFrameUniforms`' map) as in the main pass. On a main-pass pipeline: every fragment is drawn and depth is left alone.
	 */
	readonly depthTest?: boolean;
	/** Main-pass pipelines whose shader blends local light probes: group 2 binding 1 (`u_probeTex`) is the table `setLightProbes()` uploads. */
	readonly localProbes?: boolean;
	/** Main-pass pipelines whose shader blends reflection probes: the table, and at group 2 bindings 2 and 3 (`u_reflTex`) the captures `setLightProbes()` names. */
	readonly reflectionProbes?: boolean;
	/**
	 * Main-pass pipelines whose shader samples lookup textures (`setLookupTexture()`), a bit for each index `i`: group 2
	 * bindings `4 + 2i` and `5 + 2i` (`u_lut<i>`). Rect area lights' table is index 0, light cookies 1.
	 */
	readonly lookupTextures?: number;
}

/** Texels to a row of the local light-probe table (`setLightProbes`). */
const PROBE_TABLE_WIDTH = 1024;

/** A pipeline's extra vertex attributes as a bit mask (bit k = `TEXCOORD_k`, bit 4 = `COLOR_0`, bit 5 = `TEXCOORD_4..11`, bit 6 = `TEXCOORD_1..16`), from `uvSets` and `usesUV1`. */
function uvSetMask(desc: PipelineDescriptor): number {
	const m = (desc.uvSets ?? 0) | (desc.usesUV1 ? 2 : 0);
	return m & (m & 64 ? 592 : 958);
}
/** Floats per vertex of extra attribute `k`: 2 for a UV set, 4 for vertex colors, 16 for the UV sets past 3, 32 for all of them, then 8 and 16. */
const extraSize = (k: number): number => [2, 2, 2, 2, 4, 16, 32, 8, 16][k]!;
/** The locations of the `vec4f`s that hold two UV sets each, for extra attributes past 4. */
const uvPairs = (k: number): number[] => (k === 7 ? [7, 8] : k === 6 ? [7, 8, 9, 11, 12, 13, 14, 15] : [11, 12, 13, 14]);

export interface RenderPassDescriptor {
	readonly label: string;
	readonly kind: 'shadow' | 'main';
	readonly clearColor: [number, number, number, number];
	readonly depthTexture?: GPUTextureRef | null;
	readonly reverseZ?: boolean;
	/** Optional pixel viewport `[x, y, width, height]` (used for shadow-atlas tiles). */
	readonly viewport?: readonly [number, number, number, number];
	/** Whether to clear the depth (and color) attachments at pass start (default `true`; `false` preserves earlier atlas tiles). */
	readonly clearDepth?: boolean;
	/**
	 * A `render-target` texture to draw into, cleared to `clearColor`. Without `depthTexture`, a shadow pass has no
	 * depth. A main pass then draws into it (with its pipelines' `colorTarget` format) and `depthTexture`, not the canvas.
	 */
	readonly colorTexture?: GPUTextureRef | null;
	/** With `colorTexture`: the cube face (0..5), or the array layer, to draw into (default 0). */
	readonly colorFace?: number;
	/** With `colorTexture`: the mip level to draw into (default 0); the pass covers that level. */
	readonly colorMip?: number;
	/** WebGL 2 only: optional external framebuffer (e.g. `XRWebGLLayer.framebuffer`) instead of the default canvas framebuffer. */
	readonly framebuffer?: WebGLFramebuffer | null;
	/** WebGPU only: an external color view to draw into instead of the canvas (an `XRGPUBinding` sub-image), in the canvas format. */
	readonly colorView?: unknown;
	/** WebGPU only, with `colorView`: its `depth32float` view, the size of `colorView`. */
	readonly depthView?: unknown;
}

export interface GPUBufferRef {
	readonly id: number;
	readonly descriptor: BufferDescriptor;
}

export interface GPUTextureRef {
	readonly id: number;
	readonly descriptor: TextureDescriptor;
}

export interface GPUPipelineRef {
	readonly id: number;
	readonly descriptor: PipelineDescriptor;
}

export interface DeviceLostContext {
	readonly reason: 'unknown' | 'destroyed' | 'simulated';
	readonly message: string;
	readonly recoveryAttempt: number;
}

export interface GraphicsBackend {
	readonly kind: BackendKind;
	readonly isLost: boolean;
	readonly recoveryCount: number;
	readonly liveBufferCount: number;
	readonly liveTextureCount: number;
	readonly livePipelineCount: number;
	readonly allocatedBytes: number;
	/** Compressed formats the device can sample (filled in by `init()`; empty on devices with none). */
	readonly compressedTextureFormats: ReadonlySet<CompressedTextureFormat>;
	/** Whether 16-bit float textures can be rendered to (always on WebGPU; WebGL 2 needs `EXT_color_buffer_float`). Filled in by `init()`. */
	readonly floatRenderTargets?: boolean;
	/** Most anisotropic filtering samples a texture can ask for (16 on WebGPU; WebGL 2 needs `EXT_texture_filter_anisotropic`, else 1). Filled in by `init()`. */
	readonly maxAnisotropy?: number;
	/** Largest 2D texture side, in texels (the device's limit; filled in by `init()`). */
	readonly maxTextureSize?: number;
	/** Most layers a 2D texture array can have (the device's limit; filled in by `init()`). */
	readonly maxTextureLayers?: number;
	/**
	 * Most textures one fragment shader can sample (WebGL 2 `MAX_TEXTURE_IMAGE_UNITS`; on WebGPU the smaller of
	 * `maxSampledTexturesPerShaderStage` and `maxSamplersPerShaderStage`, raised to the adapter's own when ather3d
	 * requests the device). At least 16. Filled in by `init()`.
	 */
	readonly maxFragmentTextures?: number;

	init(): Promise<void>;
	createBuffer(desc: BufferDescriptor): GPUBufferRef;
	writeBuffer(ref: GPUBufferRef, data: ArrayBufferView, offsetBytes?: number): void;
	destroyBuffer(ref: GPUBufferRef): void;
	createTexture(desc: TextureDescriptor): GPUTextureRef;
	writeTexture(ref: GPUTextureRef, data: ArrayBufferView, width: number, height: number): void;
	destroyTexture(ref: GPUTextureRef): void;
	createShader(desc: ShaderDescriptor): number;
	createPipeline(desc: PipelineDescriptor): GPUPipelineRef;
	destroyPipeline(ref: GPUPipelineRef): void;

	beginPass(desc: RenderPassDescriptor): void;
	bindPipeline(pipeline: GPUPipelineRef): void;
	setFrameUniforms(data: Float32Array, shadowMap?: GPUTextureRef | null): void;
	/**
	 * `probe`: 4 floats after the matrices (`ObjectUniforms.probe` / `u_objProbe`), for shaders that blend local light
	 * probes: where the draw's list starts in the probe table, and how many it holds.
	 */
	setObjectUniforms(modelMatrix: Float32Array, normalMatrix: Float32Array, probe?: Float32Array): void;
	/**
	 * Uploads the local light-probe table, read by `localProbes` and `reflectionProbes` pipelines: rgba32float texels,
	 * 1024 to a row (so a multiple of 4096 floats), and names the reflection probes' captures (a 2D array), if any.
	 * Call it before the pass that draws with them.
	 */
	setLightProbes(data: Float32Array, reflections?: GPUTextureRef | null): void;
	/**
	 * Uploads the frame's light table (`LIGHT_TABLE_WIDTH` in ather3d/shading): rgba32float texels, 1024 to a row (so
	 * a multiple of 4096 floats), read by every shader that declares it (WGSL group 0 binding 3, GLSL `u_lightData`).
	 * On WebGPU, `rows` keeps that many more rows after them, for a compute pass to fill.
	 */
	setLightData(data: Float32Array, rows?: number): void;
	/** Names the texture `lookupTextures` pipelines sample at `index` (default 0), made with `createTexture()`. */
	setLookupTexture(texture: GPUTextureRef | null, index?: number): void;
	setMaterialUniforms(
		data: Float32Array,
		...textures: ReadonlyArray<GPUTextureRef | null | undefined>
	): void;
	bindGeometry(
		vertexBuffer: GPUBufferRef,
		indexBuffer: GPUBufferRef,
		indexFormat: 'uint16' | 'uint32',
		instanceBuffer?: GPUBufferRef | null,
		/**
		 * `TEXCOORD_1`, `TEXCOORD_2`, `TEXCOORD_3` and `COLOR_0` buffers, read when the pipeline's `uvSets` asks for
		 * them; and, for `'segment-quads'`, the segments' distances along the line.
		 */
		...uvBuffers: ReadonlyArray<GPUBufferRef | null | undefined>
	): void;
	drawIndexed(indexCount: number, instanceCount?: number): void;
	endPass(): void;

	onDeviceLost(handler: (ctx: DeviceLostContext) => void): void;
	recoverFromDeviceLoss(): Promise<number>;
	dispose(): void;
}

export interface RecordedPass {
	readonly label: string;
	readonly kind: 'shadow' | 'main';
	pipelineBinds: number;
	drawCalls: number;
	triangles: number;
}

// Minimal structural WebGPU interfaces (keeps ather3d zero-dependency without @webgpu/types)
export interface GPUQueueLike {
	writeBuffer(buffer: unknown, bufferOffset: number, data: ArrayBufferView, dataOffset?: number, size?: number): void;
	writeTexture(
		destination: { texture: unknown; mipLevel?: number },
		data: ArrayBufferView,
		dataLayout: { bytesPerRow: number; rowsPerImage?: number },
		size: { width: number; height: number; depthOrArrayLayers?: number },
	): void;
	submit(commandBuffers: readonly unknown[]): void;
}

export interface GPUBufferLike {
	destroy(): void;
}

export interface GPUTextureLike {
	createView(desc?: Record<string, unknown>): unknown;
	destroy(): void;
}

export interface GPURenderPassEncoderLike {
	setPipeline(pipeline: unknown): void;
	setBindGroup(index: number, bindGroup: unknown): void;
	setVertexBuffer(slot: number, buffer: unknown): void;
	setIndexBuffer(buffer: unknown, indexFormat: 'uint16' | 'uint32'): void;
	setViewport?(x: number, y: number, width: number, height: number, minDepth: number, maxDepth: number): void;
	drawIndexed(indexCount: number, instanceCount?: number): void;
	end(): void;
}

export interface GPUCommandEncoderLike {
	beginRenderPass(desc: Record<string, unknown>): GPURenderPassEncoderLike;
	finish(): unknown;
}

export interface GPURenderPipelineLike {
	getBindGroupLayout(index: number): unknown;
}

export interface GPUDeviceLike {
	readonly queue: GPUQueueLike;
	readonly features?: { has(name: string): boolean };
	readonly limits?: { readonly maxTextureDimension2D?: number; readonly maxTextureArrayLayers?: number; readonly maxSampledTexturesPerShaderStage?: number; readonly maxSamplersPerShaderStage?: number };
	readonly lost?: Promise<{ reason?: string; message?: string }>;
	createBuffer(desc: { label?: string; size: number; usage: number }): GPUBufferLike;
	createTexture(desc: Record<string, unknown>): GPUTextureLike;
	createSampler(desc: Record<string, unknown>): unknown;
	createShaderModule(desc: { label?: string; code: string }): unknown;
	createRenderPipeline(desc: Record<string, unknown>): GPURenderPipelineLike;
	createBindGroup(desc: { layout: unknown; entries: Array<{ binding: number; resource: unknown }> }): unknown;
	createCommandEncoder(desc?: { label?: string }): GPUCommandEncoderLike;
	destroy?(): void;
}

export interface GPUCanvasContextLike {
	configure(config: { device: GPUDeviceLike; format: string; alphaMode?: string }): void;
	getCurrentTexture(): GPUTextureLike;
}

export interface WebGPUBackendOptions {
	readonly device?: GPUDeviceLike;
	readonly context?: GPUCanvasContextLike;
	readonly format?: string;
	/** Optional factory invoked during `recoverFromDeviceLoss()` to acquire a fresh GPUDevice. */
	readonly requestDevice?: () => Promise<GPUDeviceLike>;
	/**
	 * Recover automatically when `device.lost` fires (default `true`), mirroring WebGL2's
	 * `webglcontextrestored` handling. Needs `requestDevice` when `device` is injected.
	 */
	readonly autoRecover?: boolean;
	/** Request an XR-compatible adapter (`requestAdapter({ xrCompatible: true })`), needed for WebXR sessions on WebGPU (`ather3d/xr`). */
	readonly xrCompatible?: boolean;
}

export interface WebGL2BackendOptions {
	readonly gl?: WebGL2RenderingContext;
}

const GPU_BUF_COPY_SRC = 0x0004;
const GPU_BUF_COPY_DST = 0x0008;
const GPU_BUF_INDEX = 0x0010;
const GPU_BUF_VERTEX = 0x0020;
const GPU_BUF_UNIFORM = 0x0040;
const GPU_BUF_STORAGE = 0x0080;
const GPU_TEX_COPY_DST = 0x0002;
const GPU_TEX_BINDING = 0x0004;
const GPU_TEX_RENDER_ATTACHMENT = 0x0010;

/** WebGPU feature that enables each pair (unorm, srgb) of compressed formats. */
/** @internal */
export const GPU_COMPRESSION_FEATURES: Array<readonly [string, readonly CompressedTextureFormat[]]> = [
	['texture-compression-bc', ['bc7-rgba-unorm', 'bc7-rgba-unorm-srgb']],
	['texture-compression-etc2', ['etc2-rgba8unorm', 'etc2-rgba8unorm-srgb']],
	['texture-compression-astc', ['astc-4x4-unorm', 'astc-4x4-unorm-srgb']],
];

interface GPUAdapterLike {
	readonly features?: { has(name: string): boolean };
	readonly limits?: Readonly<Record<string, number>>;
	requestDevice(desc?: { requiredFeatures?: string[]; requiredLimits?: Record<string, number> }): Promise<GPUDeviceLike>;
}

/**
 * Requests every compressed-texture feature the adapter has, so compressed textures can be sampled, and its own
 * texture and sampler limits per shader stage (16 by default), so materials with many maps fit.
 */
/** What `useStencil()` installs: called with a backend whose device or context is new. */
let _stencil: ((backend: object) => void) | undefined;
/** @internal */
export const setStencilSupport = (f: typeof _stencil): void => void (_stencil = f);

function requestDeviceWithCompression(adapter: GPUAdapterLike): Promise<GPUDeviceLike> {
	const requiredFeatures = GPU_COMPRESSION_FEATURES.map(([f]) => f).filter((f) => adapter.features?.has(f));
	const requiredLimits: Record<string, number> = {};
	for (const k of ['maxSampledTexturesPerShaderStage', 'maxSamplersPerShaderStage']) if ((adapter.limits?.[k] ?? 0) > 16) requiredLimits[k] = adapter.limits![k]!;
	return adapter.requestDevice({ ...(requiredFeatures.length > 0 ? { requiredFeatures } : {}), ...(Object.keys(requiredLimits).length ? { requiredLimits } : {}) });
}

const LEGACY_PIPELINE_TEXTURES: readonly PipelineTextureSlot[] = [
	{ slot: 0, glslName: 'u_baseColorTex', fallback: 'white' },
	{ slot: 1, glslName: 'u_mrTex', fallback: 'white' },
	{ slot: 2, glslName: 'u_normalTex', fallback: 'normal' },
	{ slot: 3, glslName: 'u_occlusionTex', fallback: 'white' },
	{ slot: 4, glslName: 'u_emissiveTex', fallback: 'white' },
];

function pipelineTexturesOf(desc: PipelineDescriptor): readonly PipelineTextureSlot[] {
	if (desc.materialTextures) return desc.materialTextures;
	const out: PipelineTextureSlot[] = [];
	if (desc.hasBaseColorTexture) out.push(LEGACY_PIPELINE_TEXTURES[0]!);
	if (desc.hasMetallicRoughnessTexture) out.push(LEGACY_PIPELINE_TEXTURES[1]!);
	if (desc.hasNormalTexture) out.push(LEGACY_PIPELINE_TEXTURES[2]!);
	if (desc.hasOcclusionTexture) out.push(LEGACY_PIPELINE_TEXTURES[3]!);
	if (desc.hasEmissiveTexture) out.push(LEGACY_PIPELINE_TEXTURES[4]!);
	return out;
}

const IDENTITY_MAT4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function align4(n: number): number {
	return Math.max(4, (n + 3) & ~3);
}

function bytesPerPixel(format: TextureDescriptor['format']): number {
	return format === 'rgba32uint' ? 16 : format === 'rgba16float' ? 8 : 4;
}

/** Bytes in one level of `w` x `h` texels (compressed formats hold 16 bytes per 4x4 block). */
function textureBytes(format: TextureDescriptor['format'], w: number, h: number, cube?: boolean | '3d'): number {
	return (cube ? 6 : 1) * (isCompressedFormat(format) ? Math.ceil(w / 4) * Math.ceil(h / 4) * 16 : w * h * bytesPerPixel(format));
}

function srgbToLinear(s: number): number {
	return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

// Lookup tables built on first use, so mip generation needs no Math.pow per pixel.
// SRGB_TO_LINEAR[c] is the linear value of sRGB byte c. SRGB_BOUNDS[i] is the linear value of
// sRGB (i + 0.5) / 255: the point where rounding switches from byte i to byte i + 1.
let SRGB_TO_LINEAR: Float64Array | null = null;
let SRGB_BOUNDS: Float64Array | null = null;

function srgbTables(): { toLinear: Float64Array; bounds: Float64Array } {
	if (!SRGB_TO_LINEAR || !SRGB_BOUNDS) {
		SRGB_TO_LINEAR = new Float64Array(256);
		SRGB_BOUNDS = new Float64Array(255);
		for (let c = 0; c < 256; c++) SRGB_TO_LINEAR[c] = srgbToLinear(c / 255);
		for (let i = 0; i < 255; i++) SRGB_BOUNDS[i] = srgbToLinear((i + 0.5) / 255);
	}
	return { toLinear: SRGB_TO_LINEAR, bounds: SRGB_BOUNDS };
}

/** Linear [0, 1] to the nearest sRGB byte, by binary search over the rounding bounds (8 steps). */
function linearToSrgbByte(l: number, bounds: Float64Array): number {
	let lo = 0;
	let hi = 255;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (l >= bounds[mid]!) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

function downsampleRgba8(prev: Uint8Array, pw: number, ph: number, isSrgb: boolean): { data: Uint8Array; w: number; h: number } {
	const nw = Math.max(1, pw >> 1);
	const nh = Math.max(1, ph >> 1);
	const next = new Uint8Array(nw * nh * 4);
	const tables = isSrgb ? srgbTables() : null;
	const toLinear = tables?.toLinear;
	const bounds = tables?.bounds;
	for (let y = 0; y < nh; y++) {
		const sy = Math.min(ph - 1, y * 2);
		const sy1 = Math.min(ph - 1, sy + 1);
		for (let x = 0; x < nw; x++) {
			const sx = Math.min(pw - 1, x * 2);
			const sx1 = Math.min(pw - 1, sx + 1);
			const i00 = (sy * pw + sx) * 4;
			const i10 = (sy * pw + sx1) * 4;
			const i01 = (sy1 * pw + sx) * 4;
			const i11 = (sy1 * pw + sx1) * 4;
			const o = (y * nw + x) * 4;
			if (toLinear && bounds) {
				for (let ch = 0; ch < 3; ch++) {
					const avg =
						(toLinear[prev[i00 + ch]!]! +
							toLinear[prev[i10 + ch]!]! +
							toLinear[prev[i01 + ch]!]! +
							toLinear[prev[i11 + ch]!]!) *
						0.25;
					next[o + ch] = linearToSrgbByte(avg, bounds);
				}
			} else {
				next[o] = (prev[i00]! + prev[i10]! + prev[i01]! + prev[i11]! + 2) >> 2;
				next[o + 1] = (prev[i00 + 1]! + prev[i10 + 1]! + prev[i01 + 1]! + prev[i11 + 1]! + 2) >> 2;
				next[o + 2] = (prev[i00 + 2]! + prev[i10 + 2]! + prev[i01 + 2]! + prev[i11 + 2]! + 2) >> 2;
			}
			// Alpha is always linear
			next[o + 3] = (prev[i00 + 3]! + prev[i10 + 3]! + prev[i01 + 3]! + prev[i11 + 3]! + 2) >> 2;
		}
	}
	return { data: next, w: nw, h: nh };
}

const _f32View = new Float32Array(1);
const _u32View = new Uint32Array(_f32View.buffer);

function f32ToF16(val: number): number {
	_f32View[0] = val;
	const x = _u32View[0]!;
	const sign = (x >>> 16) & 0x8000;
	const exp = ((x >>> 23) & 0xff) - 112;
	const mant = x & 0x7fffff;
	if (exp <= 0) {
		if (exp < -10) return sign;
		const m = mant | 0x800000;
		const shift = 14 - exp;
		return sign | ((m >>> shift) + ((m >>> (shift - 1)) & 1));
	}
	if (exp >= 31) return sign | 0x7c00 | (exp === 143 && mant ? 0x200 : 0);
	return sign | (exp << 10) | ((mant >>> 13) + ((mant >>> 12) & 1));
}

function f16ToF32(h: number): number {
	const s = (h & 0x8000) << 16;
	const e = (h >>> 10) & 0x1f;
	const m = h & 0x03ff;
	if (e === 0) return m === 0 ? (s ? -0 : 0) : (s ? -1 : 1) * m * 5.960464477539063e-8;
	if (e === 31) return m ? NaN : s ? -Infinity : Infinity;
	_u32View[0] = s | ((e + 112) << 23) | (m << 13);
	return _f32View[0]!;
}

/** Half floats of `src` (round to nearest even), as `rgba16float` uploads take them. */
export function encodeF16(src: Float32Array): Uint16Array {
	const out = new Uint16Array(src.length);
	for (let i = 0; i < src.length; i++) out[i] = f32ToF16(src[i]!);
	return out;
}

function downsampleRgba32f(prev: Float32Array, pw: number, ph: number): { f32: Float32Array; f16: Uint16Array; w: number; h: number } {
	const nw = Math.max(1, pw >> 1);
	const nh = Math.max(1, ph >> 1);
	const f32 = new Float32Array(nw * nh * 4);
	const f16 = new Uint16Array(nw * nh * 4);
	for (let y = 0; y < nh; y++) {
		const sy = Math.min(ph - 1, y * 2);
		const sy1 = Math.min(ph - 1, sy + 1);
		for (let x = 0; x < nw; x++) {
			const sx = Math.min(pw - 1, x * 2);
			const sx1 = Math.min(pw - 1, sx + 1);
			const i00 = (sy * pw + sx) * 4;
			const i10 = (sy * pw + sx1) * 4;
			const i01 = (sy1 * pw + sx) * 4;
			const i11 = (sy1 * pw + sx1) * 4;
			const o = (y * nw + x) * 4;
			for (let ch = 0; ch < 4; ch++) {
				const avg = (prev[i00 + ch]! + prev[i10 + ch]! + prev[i01 + ch]! + prev[i11 + ch]!) * 0.25;
				f32[o + ch] = avg;
				f16[o + ch] = f32ToF16(avg);
			}
		}
	}
	return { f32, f16, w: nw, h: nh };
}

/**
 * Deterministic headless backend implementing full descriptor retention and
 * device-loss replay for Node unit tests, SSR, and CI verification.
 */
export class HeadlessMockBackend implements GraphicsBackend {
	readonly kind: BackendKind = 'headless';
	readonly recordedPasses: RecordedPass[] = [];
	lastFrameUniforms: Float32Array | null = null;
	lastObjectModelMatrix: Float32Array | null = null;
	lastObjectProbe: Float32Array | null = null;
	lastLightProbes: Float32Array | null = null;
	lastLightData: Float32Array | null = null;
	lastMaterialUniforms: Float32Array | null = null;

	protected _nextId = 1;
	protected _isLost = false;
	protected _recoveryCount = 0;
	protected _allocatedBytes = 0;
	protected _currentPass: RecordedPass | null = null;
	protected _lostHandler: ((ctx: DeviceLostContext) => void) | null = null;

	protected readonly _buffers = new Map<number, BufferDescriptor>();
	protected readonly _ownedBuffers = new Set<number>();
	protected readonly _textures = new Map<number, TextureDescriptor>();
	protected readonly _shaders = new Map<number, ShaderDescriptor>();
	protected readonly _pipelines = new Map<number, PipelineDescriptor>();
	/** Headless: none, unless a test sets them. */
	compressedTextureFormats: ReadonlySet<CompressedTextureFormat> = new Set();
	floatRenderTargets = true;
	maxAnisotropy = 16;
	maxTextureSize = 8192;
	maxTextureLayers = 256;
	maxFragmentTextures = 16;

	get isLost(): boolean {
		return this._isLost;
	}
	get recoveryCount(): number {
		return this._recoveryCount;
	}
	get liveBufferCount(): number {
		return this._buffers.size;
	}
	get liveTextureCount(): number {
		return this._textures.size;
	}
	get livePipelineCount(): number {
		return this._pipelines.size;
	}
	get allocatedBytes(): number {
		return this._allocatedBytes;
	}

	async init(): Promise<void> {
		this._isLost = false;
	}

	createBuffer(desc: BufferDescriptor): GPUBufferRef {
		const id = this._nextId++;
		this._buffers.set(id, desc);
		this._allocatedBytes += desc.byteLength;
		return { id, descriptor: desc };
	}

	writeBuffer(ref: GPUBufferRef, data: ArrayBufferView, offsetBytes = 0): void {
		const existing = this._buffers.get(ref.id);
		if (!existing) return;
		const src = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		if (offsetBytes < 0 || offsetBytes + src.byteLength > existing.byteLength) {
			throw new RangeError(
				`ather3d: writeBuffer out of bounds (offset=${offsetBytes}, writeLength=${src.byteLength}, bufferLength=${existing.byteLength})`,
			);
		}
		let backing: Uint8Array;
		if (this._ownedBuffers.has(ref.id) && existing.initialData instanceof Uint8Array) {
			backing = existing.initialData;
		} else {
			// Copy on first write so the caller's original initialData array is never mutated in place.
			backing = new Uint8Array(existing.byteLength);
			if (existing.initialData) {
				const prev = new Uint8Array(
					existing.initialData.buffer,
					existing.initialData.byteOffset,
					Math.min(existing.byteLength, existing.initialData.byteLength),
				);
				backing.set(prev, 0);
			}
			this._ownedBuffers.add(ref.id);
		}
		backing.set(src, offsetBytes);
		this._buffers.set(ref.id, { ...existing, initialData: backing });
	}

	destroyBuffer(ref: GPUBufferRef): void {
		const existing = this._buffers.get(ref.id);
		if (!existing) return;
		this._buffers.delete(ref.id);
		this._ownedBuffers.delete(ref.id);
		this._allocatedBytes = Math.max(0, this._allocatedBytes - existing.byteLength);
	}

	createTexture(desc: TextureDescriptor): GPUTextureRef {
		const id = this._nextId++;
		this._textures.set(id, desc);
		this._allocatedBytes += textureBytes(desc.format, desc.width, desc.height, desc.cube);
		return { id, descriptor: desc };
	}

	writeTexture(ref: GPUTextureRef, data: ArrayBufferView, width: number, height: number): void {
		const existing = this._textures.get(ref.id);
		if (existing) {
			this._textures.set(ref.id, { ...existing, width, height, initialData: data });
		}
	}

	destroyTexture(ref: GPUTextureRef): void {
		const existing = this._textures.get(ref.id);
		if (!existing) return;
		this._textures.delete(ref.id);
		this._allocatedBytes = Math.max(0, this._allocatedBytes - textureBytes(existing.format, existing.width, existing.height, existing.cube));
	}

	createShader(desc: ShaderDescriptor): number {
		const id = this._nextId++;
		this._shaders.set(id, desc);
		return id;
	}

	createPipeline(desc: PipelineDescriptor): GPUPipelineRef {
		const id = this._nextId++;
		this._pipelines.set(id, desc);
		return { id, descriptor: desc };
	}

	destroyPipeline(ref: GPUPipelineRef): void {
		this._pipelines.delete(ref.id);
	}

	beginPass(desc: RenderPassDescriptor): void {
		// The latest only: an app that never clears them draws for hours.
		if (this.recordedPasses.length > 999) this.recordedPasses.shift();
		this.recordedPasses.push({
			label: desc.label,
			kind: desc.kind,
			pipelineBinds: 0,
			drawCalls: 0,
			triangles: 0,
		});
		this._currentPass = this.recordedPasses[this.recordedPasses.length - 1] ?? null;
	}

	bindPipeline(_pipeline: GPUPipelineRef): void {
		if (this._currentPass) this._currentPass.pipelineBinds += 1;
	}

	setFrameUniforms(data: Float32Array, _shadowMap?: GPUTextureRef | null): void {
		this.lastFrameUniforms = new Float32Array(data);
	}

	setObjectUniforms(modelMatrix: Float32Array, _normalMatrix: Float32Array, probe?: Float32Array): void {
		(this.lastObjectModelMatrix ??= new Float32Array(16)).set(modelMatrix);
		this.lastObjectProbe = probe ? new Float32Array(probe) : null;
	}

	setLightProbes(data: Float32Array, _reflections?: GPUTextureRef | null): void {
		this.lastLightProbes = new Float32Array(data);
	}

	setLightData(data: Float32Array): void {
		this.lastLightData = new Float32Array(data);
	}

	/** The textures `lookupTextures` pipelines sample (`setLookupTexture`). */
	readonly lookupTextures: (GPUTextureRef | null)[] = [];
	setLookupTexture(texture: GPUTextureRef | null, index = 0): void {
		this.lookupTextures[index] = texture;
	}

	setMaterialUniforms(
		data: Float32Array,
		..._textures: ReadonlyArray<GPUTextureRef | null | undefined>
	): void {
		this.lastMaterialUniforms = new Float32Array(data);
	}

	bindGeometry(
		_vertexBuffer: GPUBufferRef,
		_indexBuffer: GPUBufferRef,
		_indexFormat: 'uint16' | 'uint32',
		_instanceBuffer?: GPUBufferRef | null,
		..._uvBuffers: ReadonlyArray<GPUBufferRef | null | undefined>
	): void {}

	drawIndexed(indexCount: number, instanceCount = 1): void {
		if (this._currentPass) {
			this._currentPass.drawCalls += 1;
			this._currentPass.triangles += (indexCount / 3) * instanceCount;
		}
	}

	endPass(): void {
		this._currentPass = null;
	}

	clearRecordedPasses(): void {
		this.recordedPasses.length = 0;
	}

	onDeviceLost(handler: (ctx: DeviceLostContext) => void): void {
		this._lostHandler = handler;
	}

	simulateDeviceLoss(message = 'Simulated GPU reset'): void {
		this._isLost = true;
		this._lostHandler?.({
			reason: 'simulated',
			message,
			recoveryAttempt: this._recoveryCount + 1,
		});
	}

	/** Replays all retained creation descriptors to reconstruct GPU resources after device loss. */
	async recoverFromDeviceLoss(): Promise<number> {
		this._isLost = false;
		this._recoveryCount += 1;
		return this._buffers.size + this._textures.size + this._shaders.size + this._pipelines.size;
	}

	dispose(): void {
		this._buffers.clear();
		this._ownedBuffers.clear();
		this._textures.clear();
		this._shaders.clear();
		this._pipelines.clear();
		this._allocatedBytes = 0;
		this.recordedPasses.length = 0;
	}
}

/** Byte stride between per-draw uniform slots (WebGPU's default `minUniformBufferOffsetAlignment`). */
const UNIFORM_SLOT_BYTES = 256;
/** Slot stride for per-pass `FrameUniforms` in `_frameRing` (a bigger block takes several). */
const FRAME_SLOT_BYTES = 768;

interface UniformSlot {
	readonly buffer: GPUBufferLike;
	readonly offset: number;
	readonly byteLength: number;
}

type BindEntry = { binding: number; resource: unknown };
interface KeptBindGroup {
	readonly slot: UniformSlot;
	readonly rest: readonly BindEntry[];
	readonly group: unknown;
}

/**
 * Growable uniform buffer holding one aligned slot per draw or pass. `queue.writeBuffer` runs
 * before any later-submitted command buffer, so draws/passes in one frame must each read their
 * own slot rather than share a single buffer. Slots gather in memory and go up together (`flush`),
 * before the commands reading them are submitted. Buffers replaced on growth stay alive until reset.
 */
class UniformSlotRing {
	buffer: GPUBufferLike | null = null;
	private _capacity = 0;
	private _cursor = 0;
	private _flushed = 0;
	private _staging = new Float32Array(0);
	private readonly _retired: GPUBufferLike[] = [];

	constructor(
		private readonly _label: string,
		private readonly _slotBytes = UNIFORM_SLOT_BYTES,
		private readonly _initialCapacity = 64,
	) {}

	/** Writes `data` into the next free aligned slot(s) and returns its buffer, byte offset and byte length. */
	write(device: GPUDeviceLike, data: Float32Array): UniformSlot {
		const slots = Math.max(1, Math.ceil(data.byteLength / this._slotBytes));
		if (!this.buffer || this._cursor + slots > this._capacity) {
			this.flush(device);
			if (this.buffer) this._retired.push(this.buffer);
			this._capacity = Math.max(this._initialCapacity, (this._cursor + slots) * 2);
			this._staging = new Float32Array((this._capacity * this._slotBytes) / 4);
			this.buffer = device.createBuffer({
				label: this._label,
				size: this._capacity * this._slotBytes,
				usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST,
			});
		}
		const offset = this._cursor * this._slotBytes;
		this._cursor += slots;
		this._staging.set(data, offset / 4);
		return { buffer: this.buffer, offset, byteLength: data.byteLength };
	}

	/** Uploads the slots written since the last flush: call before submitting the commands that read them. */
	flush(device: GPUDeviceLike): void {
		const at = this._flushed * this._slotBytes, end = this._cursor * this._slotBytes;
		if (end > at) device.queue.writeBuffer(this.buffer, at, this._staging.subarray(at / 4, end / 4));
		this._flushed = this._cursor;
	}

	/** Call after the pass/frame using these slots has been submitted. */
	reset(): void {
		this._cursor = this._flushed = 0;
		for (const b of this._retired) b.destroy();
		this._retired.length = 0;
	}

	/** Forgets all buffers (e.g. after device loss) without destroying them. */
	drop(): void {
		this.buffer = null;
		this._capacity = 0;
		this._cursor = this._flushed = 0;
		this._retired.length = 0;
	}

	destroy(): void {
		this.reset();
		this.buffer?.destroy();
		this.drop();
	}
}

/**
 * Real browser WebGPU backend implementing full command-buffer encoding,
 * shadow + PBR passes, instancing, textures, and `device.lost` descriptor replay.
 */
export class WebGPUBackend extends HeadlessMockBackend {
	override readonly kind: BackendKind = 'webgpu';
	readonly canvas: HTMLCanvasElement;

	private readonly _options: WebGPUBackendOptions;
	private _device: GPUDeviceLike | null = null;
	private _context: GPUCanvasContextLike | null = null;
	private _format = 'bgra8unorm';
	private _depthTex: GPUTextureLike | null = null;
	private _depthW = 0;
	private _depthH = 0;
	private _defaultWhiteTex: GPUTextureLike | null = null;
	private _defaultWhiteView: unknown = null;
	private _defaultNormalTex: GPUTextureLike | null = null;
	private _defaultNormalView: unknown = null;
	private _defaultSampler: unknown = null;
	private _shadowSampler: unknown = null;
	private readonly _frameRing = new UniformSlotRing('ather3d:frameUniforms', FRAME_SLOT_BYTES, 16);
	private _frameSlot: { buffer: GPUBufferLike; offset: number; byteLength: number } | null = null;
	private _activePassKind: 'shadow' | 'main' | null = null;
	private readonly _objRing = new UniformSlotRing('ather3d:objUniforms');
	private readonly _matRing = new UniformSlotRing('ather3d:matUniforms');
	private _objSlot: { buffer: GPUBufferLike; offset: number; byteLength: number } | null = null;
	private _matSlot: { buffer: GPUBufferLike; offset: number; byteLength: number } | null = null;
	private _identityInstanceBuf: GPUBufferLike | null = null;

	private readonly _gpuBuffers = new Map<number, GPUBufferLike>();
	private readonly _gpuTextures = new Map<number, GPUTextureLike>();
	private readonly _gpuTextureViews = new Map<number, unknown>();
	private readonly _gpuTextureMips = new Map<number, number>();
	private readonly _samplerCache = new Map<string, unknown>();
	/** The shaders that read the light table. */
	private readonly _lit = new Set<number>();
	/** Each pipeline's bind groups (index 0 to 2) by uniform slot, reused while they'd hold the same: see `_bindGroup`. */
	private readonly _bindGroups = new Map<number, KeptBindGroup[][]>();
	/** Bind groups 0 and 1 have changed since the last draw. */
	private _stale = true;
	private readonly _gpuShaders = new Map<number, unknown>();
	private readonly _gpuPipelines = new Map<number, GPURenderPipelineLike>();

	private _encoder: GPUCommandEncoderLike | null = null;
	private _pass: GPURenderPassEncoderLike | null = null;
	private _activePipeline: GPUPipelineRef | null = null;
	private _activeShadowMap: GPUTextureRef | null = null;
	private readonly _activeMatTextures: Array<GPUTextureRef | null> = [];
	private readonly _objStaging = new Float32Array(36);
	/** The light-probe table (0) and the light table (1): rgba32float, `PROBE_TABLE_WIDTH` texels to a row. */
	private _tables: Array<{ readonly tex: GPUTextureLike; readonly view: unknown; readonly rows: number } | undefined> = [];
	private _reflView: unknown = null;
	private _emptyArrayView: unknown = null;
	private _clampSampler: unknown = null;
	private _recovering: Promise<number> | null = null;
	private _lastRecoveryError: unknown = null;

	constructor(canvas: HTMLCanvasElement, options: WebGPUBackendOptions = {}) {
		super();
		this.canvas = canvas;
		this._options = options;
	}

	override async init(): Promise<void> {
		if (this._options.device && this._options.context) {
			this._device = this._options.device;
			this._context = this._options.context;
			this._format = this._options.format ?? 'bgra8unorm';
		} else {
			const navGpu = (typeof navigator !== 'undefined' ? (navigator as unknown as { gpu?: {
				requestAdapter(o?: { xrCompatible?: boolean }): Promise<GPUAdapterLike | null>;
				getPreferredCanvasFormat(): string;
			} }).gpu : undefined);
			if (!navGpu) {
				throw new Error('ather3d: WebGPU is unavailable; explicitly construct WebGL2Backend instead.');
			}
			const adapter = await navGpu.requestAdapter(this._options.xrCompatible ? { xrCompatible: true } : undefined);
			if (!adapter) throw new Error('ather3d: Failed to acquire WebGPU adapter.');
			this._device = await requestDeviceWithCompression(adapter);
			const ctx = this.canvas.getContext('webgpu') as unknown as GPUCanvasContextLike | null;
			if (!ctx) throw new Error('ather3d: Failed to acquire WebGPU canvas context.');
			this._context = ctx;
			this._format = navGpu.getPreferredCanvasFormat();
		}

		this._context.configure({ device: this._device, format: this._format, alphaMode: 'opaque' });
		this._initInternalResources();
		this._watchDeviceLost();
		await super.init();
	}

	private _watchDeviceLost(): void {
		const watchedDevice = this._device;
		watchedDevice?.lost?.then((info) => {
			if (this._device !== watchedDevice) return;
			if (info?.reason === 'destroyed') return;
			this._isLost = true;
			this._lostHandler?.({
				reason: 'unknown',
				message: info?.message ?? 'WebGPU device lost',
				recoveryAttempt: this._recoveryCount + 1,
			});
			if (this._options.autoRecover !== false && this._canAcquireDevice()) {
				this.recoverFromDeviceLoss().catch((err: unknown) => {
					this._lastRecoveryError = err;
				});
			}
		});
	}

	/** The in-flight recovery (automatic or manual), or `null` when none is running. */
	get recovery(): Promise<number> | null {
		return this._recovering;
	}

	/** The error from the most recent failed automatic recovery, cleared on success. */
	get lastRecoveryError(): unknown {
		return this._lastRecoveryError;
	}

	private _canAcquireDevice(): boolean {
		if (this._options.requestDevice) return true;
		if (this._options.device) return false;
		return typeof navigator !== 'undefined' && 'gpu' in navigator;
	}

	private _initInternalResources(): void {
		const device = this._device;
		if (!device) return;
		_stencil?.(this);
		this._frameRing.drop();
		this._frameSlot = null;
		this._objRing.drop();
		this._matRing.drop();
		this._objSlot = null;
		this._matSlot = null;
		this._reflView = this._emptyArrayView = this._clampSampler = null;
		this._tables = [];
		this._identityInstanceBuf = device.createBuffer({ label: 'ather3d:identityInst', size: 64, usage: GPU_BUF_VERTEX | GPU_BUF_COPY_DST });
		device.queue.writeBuffer(this._identityInstanceBuf, 0, IDENTITY_MAT4);

		this.maxTextureSize = device.limits?.maxTextureDimension2D ?? 8192;
		this.maxTextureLayers = device.limits?.maxTextureArrayLayers ?? 256;
		this.maxFragmentTextures = Math.max(16, Math.min(device.limits?.maxSampledTexturesPerShaderStage ?? 16, device.limits?.maxSamplersPerShaderStage ?? 16));
		const formats = new Set<CompressedTextureFormat>();
		for (const [feature, list] of GPU_COMPRESSION_FEATURES) if (device.features?.has(feature)) list.forEach((f) => formats.add(f));
		this.compressedTextureFormats = formats;
		this._defaultWhiteTex = device.createTexture({
			label: 'ather3d:white1x1',
			size: { width: 1, height: 1 },
			format: 'rgba8unorm',
			usage: GPU_TEX_BINDING | GPU_TEX_COPY_DST,
		});
		device.queue.writeTexture({ texture: this._defaultWhiteTex }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, { width: 1, height: 1 });
		this._defaultWhiteView = this._defaultWhiteTex.createView();
		this._defaultNormalTex = device.createTexture({
			label: 'ather3d:normal1x1',
			size: { width: 1, height: 1 },
			format: 'rgba8unorm',
			usage: GPU_TEX_BINDING | GPU_TEX_COPY_DST,
		});
		device.queue.writeTexture({ texture: this._defaultNormalTex }, new Uint8Array([128, 128, 255, 255]), { bytesPerRow: 4 }, { width: 1, height: 1 });
		this._defaultNormalView = this._defaultNormalTex.createView();
		this._defaultSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
		this._shadowSampler = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
		this._depthTex = null;
		this._depthW = 0;
		this._depthH = 0;
		this._ensureDepthTexture();
	}

	private _whiteCube: unknown = null;
	private _whiteCubeTex: GPUTextureLike | null = null;
	/** A 1x1 white cube, made on first use, bound to cube slots without a texture. */
	private _whiteCubeView(): unknown {
		const device = this._device;
		if (!this._whiteCube && device) {
			const tex = (this._whiteCubeTex = device.createTexture({ label: 'ather3d:whiteCube', size: { width: 1, height: 1, depthOrArrayLayers: 6 }, format: 'rgba8unorm', usage: GPU_TEX_BINDING | GPU_TEX_COPY_DST }));
			device.queue.writeTexture({ texture: tex }, new Uint8Array(24).fill(255), { bytesPerRow: 4, rowsPerImage: 1 }, { width: 1, height: 1, depthOrArrayLayers: 6 });
			this._whiteCube = tex.createView({ dimension: 'cube' });
		}
		return this._whiteCube;
	}

	private _getSamplerForTexture(ref: GPUTextureRef | null): unknown {
		if (!ref || !this._device) return this._defaultSampler;
		const d = ref.descriptor;
		const mag = d.magFilter ?? 'linear';
		const min = d.minFilter ?? 'linear';
		const wrapS = d.wrapS ?? 'repeat';
		const wrapT = d.wrapT ?? 'repeat';
		const mip = d.generateMipmaps || (d.mipLevels?.length ?? 0) > 0 || (d.mipLevelCount ?? 1) > 1 ? 'linear' : 'nearest';
		// WebGPU allows anisotropy only when every filter is linear.
		const aniso = mag === 'linear' && min === 'linear' && mip === 'linear' ? Math.min(16, Math.max(1, Math.floor(d.anisotropy ?? 1))) : 1;
		const key = `${mag}|${min}|${mip}|${wrapS}|${wrapT}|${aniso}`;
		let sampler = this._samplerCache.get(key);
		if (!sampler) {
			sampler = this._device.createSampler({
				magFilter: mag,
				minFilter: min,
				mipmapFilter: mip,
				addressModeU: wrapS,
				addressModeV: wrapT,
				addressModeW: wrapT,
				maxAnisotropy: aniso,
			});
			this._samplerCache.set(key, sampler);
		}
		return sampler;
	}

	private _ensureDepthTexture(): void {
		const device = this._device;
		if (!device) return;
		const w = Math.max(1, this.canvas.width || 1);
		const h = Math.max(1, this.canvas.height || 1);
		if (this._depthTex && this._depthW === w && this._depthH === h) return;
		this._depthTex?.destroy();
		this._depthW = w;
		this._depthH = h;
		this._depthTex = device.createTexture({
			label: 'ather3d:mainDepth',
			size: { width: w, height: h },
			format: 'depth32float',
			usage: GPU_TEX_RENDER_ATTACHMENT,
		});
	}

	private _allocateGPUBuffer(id: number, desc: BufferDescriptor): void {
		const device = this._device;
		if (!device) return;
		const usageBit =
			// Compute shaders may write any mesh's vertices and instances, and read them back.
			desc.usage.startsWith('vertex') ? GPU_BUF_VERTEX | GPU_BUF_STORAGE | GPU_BUF_COPY_SRC :
			desc.usage === 'index' ? GPU_BUF_INDEX :
			desc.usage === 'uniform' ? GPU_BUF_UNIFORM : GPU_BUF_STORAGE;
		const buf = device.createBuffer({ label: desc.label, size: align4(desc.byteLength), usage: usageBit | GPU_BUF_COPY_DST });
		const data = desc.initialData;
		// WebGPU writes whole 4-byte words: an odd number of 16-bit indices (a mesh of 1, 3, 5… triangles) is padded.
		if (data && data.byteLength % 4 !== 0) {
			const padded = new Uint8Array(align4(data.byteLength));
			padded.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
			device.queue.writeBuffer(buf, 0, padded);
		} else if (data) device.queue.writeBuffer(buf, 0, data);
		this._gpuBuffers.set(id, buf);
	}

	private _uploadTextureWithMips(
		tex: GPUTextureLike,
		format: TextureDescriptor['format'],
		data: ArrayBufferView,
		w: number,
		h: number,
		mipLevelCount: number,
		levels?: readonly ArrayBufferView[],
		layers = 1,
	): void {
		const device = this._device;
		if (!device) return;
		if (isCompressedFormat(format) || levels || layers > 1) {
			// Given levels: each is copied as is. A compressed level's rows are rows of 4x4 blocks, and
			// its copy size is the block-rounded (physical) size, as WebGPU requires.
			const all = [data, ...(levels ?? [])];
			for (let level = 0; level < Math.min(all.length, mipLevelCount); level++) {
				const lw = Math.max(1, w >> level);
				const lh = Math.max(1, h >> level);
				const block = isCompressedFormat(format);
				const raw = all[level]!;
				const upload = format === 'rgba16float' && raw instanceof Float32Array ? encodeF16(raw) : raw;
				device.queue.writeTexture(
					{ texture: tex, mipLevel: level },
					upload,
					block ? { bytesPerRow: Math.ceil(lw / 4) * 16, rowsPerImage: Math.ceil(lh / 4) } : { bytesPerRow: lw * bytesPerPixel(format), rowsPerImage: lh },
					block ? { width: Math.ceil(lw / 4) * 4, height: Math.ceil(lh / 4) * 4 } : { width: lw, height: lh, depthOrArrayLayers: layers },
				);
			}
			return;
		}
		if (format === 'rgba16float') {
			const level0 = data instanceof Float32Array ? encodeF16(data) : data;
			device.queue.writeTexture(
				{ texture: tex, mipLevel: 0 },
				level0,
				{ bytesPerRow: w * 8, rowsPerImage: h },
				{ width: w, height: h },
			);
			if (mipLevelCount > 1) {
				let prev: Float32Array;
				if (data instanceof Float32Array) {
					prev = data;
				} else {
					const u16 = data instanceof Uint16Array ? data : new Uint16Array(data.buffer, data.byteOffset, data.byteLength >> 1);
					prev = new Float32Array(u16.length);
					for (let i = 0; i < u16.length; i++) prev[i] = f16ToF32(u16[i]!);
				}
				let pw = w;
				let ph = h;
				for (let level = 1; level < mipLevelCount; level++) {
					const down = downsampleRgba32f(prev, pw, ph);
					device.queue.writeTexture(
						{ texture: tex, mipLevel: level },
						down.f16,
						{ bytesPerRow: down.w * 8, rowsPerImage: down.h },
						{ width: down.w, height: down.h },
					);
					prev = down.f32;
					pw = down.w;
					ph = down.h;
				}
			}
			return;
		}
		device.queue.writeTexture(
			{ texture: tex, mipLevel: 0 },
			data,
			{ bytesPerRow: w * bytesPerPixel(format), rowsPerImage: h },
			{ width: w, height: h },
		);
		if (mipLevelCount > 1) {
			// Mip chains are only allocated for 8-bit RGBA, so any 8-bit view (e.g. the
			// Uint8ClampedArray from getImageData) is read as raw bytes.
			const isSrgb = format === 'rgba8unorm-srgb';
			let prev = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
			let pw = w;
			let ph = h;
			for (let level = 1; level < mipLevelCount; level++) {
				const down = downsampleRgba8(prev, pw, ph, isSrgb);
				device.queue.writeTexture(
					{ texture: tex, mipLevel: level },
					down.data,
					{ bytesPerRow: down.w * 4, rowsPerImage: down.h },
					{ width: down.w, height: down.h },
				);
				prev = down.data;
				pw = down.w;
				ph = down.h;
			}
		}
	}

	private _allocateGPUTexture(id: number, desc: TextureDescriptor): void {
		const device = this._device;
		if (!device) return;
		const w = Math.max(1, desc.width);
		const h = Math.max(1, desc.height);
		const canMip = desc.format === 'rgba8unorm' || desc.format === 'rgba8unorm-srgb' || desc.format === 'rgba16float';
		const given = desc.mipLevels?.length ?? 0;
		const mipLevelCount =
			given > 0 ? 1 + given : desc.mipLevelCount ?? (desc.generateMipmaps && canMip && !desc.cube ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1);
		const layers = desc.cube ? 6 : desc.layers ?? 1;
		const usage =
			desc.usage === 'shadow-map' ? (GPU_TEX_RENDER_ATTACHMENT | GPU_TEX_BINDING) :
			desc.usage === 'render-target' ? (GPU_TEX_RENDER_ATTACHMENT | GPU_TEX_BINDING | GPU_TEX_COPY_DST) :
			(GPU_TEX_BINDING | GPU_TEX_COPY_DST);
		const tex = device.createTexture({
			label: desc.label,
			size: { width: w, height: h, depthOrArrayLayers: layers },
			mipLevelCount,
			format: desc.format,
			usage,
		});
		if (desc.initialData) {
			this._uploadTextureWithMips(tex, desc.format, desc.initialData, w, h, mipLevelCount, desc.mipLevels, layers);
		}
		this._gpuTextures.set(id, tex);
		this._gpuTextureViews.set(id, tex.createView(desc.cube ? { dimension: 'cube' } : desc.layers ? { dimension: '2d-array' } : undefined));
		this._gpuTextureMips.set(id, mipLevelCount);
	}

	private _allocateGPUPipeline(id: number, desc: PipelineDescriptor): void {
		const device = this._device;
		const module = this._gpuShaders.get(desc.shaderId);
		if (!device || !module) return;

		const segments = desc.topology === 'segment-quads';
		// Point and segment quads step the vertex attributes per instance (a point or a segment an instance) and read
		// one instance matrix, unless their corners are vertices (instanced meshes).
		const quads = (segments || desc.topology === 'point-quads') && !desc.quadCorners;
		const step = quads ? 'instance' : 'vertex';
		const pair = segments ? 2 : 1;
		const instanceLayout = {
			arrayStride: quads ? 0 : 64,
			stepMode: 'instance',
			attributes: [
				{ shaderLocation: 3, offset: 0, format: 'float32x4' },
				{ shaderLocation: 4, offset: 16, format: 'float32x4' },
				{ shaderLocation: 5, offset: 32, format: 'float32x4' },
				{ shaderLocation: 6, offset: 48, format: 'float32x4' },
			],
		};

		const vertexLayout = {
			arrayStride: 32 * pair,
			stepMode: step,
			attributes: [
				{ shaderLocation: 0, offset: 0, format: 'float32x3' },
				{ shaderLocation: 1, offset: 12, format: 'float32x3' },
				{ shaderLocation: 2, offset: 24, format: 'float32x2' },
				...(segments ? [{ shaderLocation: 11, offset: 32, format: 'float32x3' }, { shaderLocation: 12, offset: 56, format: 'float32x2' }] : []),
			],
		};

		const uvLayouts = [1, 2, 3, 4, 5, 6, 7, 8]
			.filter((k) => uvSetMask(desc) & (1 << k))
			.map((k) => ({
				arrayStride: extraSize(k) * 4 * pair,
				stepMode: k > 7 || (k === 4 && desc.uvSets! & 512) ? 'instance' : step,
				attributes: k > 4 ? uvPairs(k).map((shaderLocation, i) => ({ shaderLocation, offset: i * 16, format: 'float32x4' })) : [
					{ shaderLocation: 6 + k, offset: 0, format: k === 4 ? 'float32x4' : 'float32x2' },
					...(segments && k === 4 ? [{ shaderLocation: 13, offset: 16, format: 'float32x4' }] : []),
				],
			}));
		// Segments: both ends' distances along the line.
		if (segments) uvLayouts.push({ arrayStride: 8, stepMode: step, attributes: [{ shaderLocation: 14, offset: 0, format: 'float32x2' }] });

		const pipeline = device.createRenderPipeline({
			label: desc.label,
			layout: 'auto',
			vertex: {
				module,
				entryPoint: desc.shadowPass ? 'vs_shadow' : 'vs_main',
				buffers: desc.shadowPass && !desc.shadowMaterial ? [vertexLayout, instanceLayout] : [vertexLayout, instanceLayout, ...uvLayouts],
			},
			...(desc.shadowPass
				? desc.colorTarget || desc.shadowMaterial
					? { fragment: { module, entryPoint: 'fs_shadow', targets: desc.colorTarget ? [{ format: desc.colorTarget }] : [] } }
					: {}
				: {
						fragment: {
							module,
							entryPoint: 'fs_main',
							targets: [
								{
									format: desc.colorTarget ?? this._format,
									...(desc.alphaBlend ? { blend: desc.blend ?? OVER } : {}),
								},
							],
						},
					}),
			primitive: { topology: desc.topology === 'line-list' ? 'line-list' : 'triangle-list', cullMode: desc.cullMode, frontFace: desc.frontFace ?? 'ccw' },
			...(desc.depthTest === false
				? desc.shadowPass
					? {}
					: { depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'always' } }
				: {
						depthStencil: {
							format: 'depth32float',
							depthWriteEnabled: desc.depthWrite,
							depthCompare: desc.shadowPass ? 'less' : (desc.reverseZ ? 'greater' : 'less'),
						},
					}),
		});
		this._gpuPipelines.set(id, pipeline);
	}

	override createBuffer(desc: BufferDescriptor): GPUBufferRef {
		const ref = super.createBuffer(desc);
		this._allocateGPUBuffer(ref.id, desc);
		return ref;
	}

	override writeBuffer(ref: GPUBufferRef, data: ArrayBufferView, offsetBytes = 0): void {
		super.writeBuffer(ref, data, offsetBytes);
		const buf = this._gpuBuffers.get(ref.id);
		if (!buf || !this._device) return;
		if (offsetBytes % 4 === 0 && data.byteLength % 4 === 0) return this._device.queue.writeBuffer(buf, offsetBytes, data);
		// WebGPU writes whole 4-byte words: widen the write to them, the bytes around it from the buffer's contents
		// as they now stand (kept by the base backend), so none of them change.
		const start = offsetBytes & ~3;
		const words = new Uint8Array(align4(offsetBytes + data.byteLength) - start);
		const kept = this._buffers.get(ref.id)!.initialData!;
		words.set(new Uint8Array(kept.buffer, kept.byteOffset + start, Math.min(words.length, kept.byteLength - start)));
		this._device.queue.writeBuffer(buf, start, words);
	}

	override destroyBuffer(ref: GPUBufferRef): void {
		this._gpuBuffers.get(ref.id)?.destroy();
		this._gpuBuffers.delete(ref.id);
		super.destroyBuffer(ref);
	}

	override createTexture(desc: TextureDescriptor): GPUTextureRef {
		const ref = super.createTexture(desc);
		this._allocateGPUTexture(ref.id, desc);
		return ref;
	}

	override writeTexture(ref: GPUTextureRef, data: ArrayBufferView, width: number, height: number): void {
		super.writeTexture(ref, data, width, height);
		const tex = this._gpuTextures.get(ref.id);
		if (tex && this._device) {
			const mips = this._gpuTextureMips.get(ref.id) ?? 1;
			this._uploadTextureWithMips(tex, ref.descriptor.format, data, width, height, mips, ref.descriptor.mipLevels);
		}
	}

	override destroyTexture(ref: GPUTextureRef): void {
		this._gpuTextures.get(ref.id)?.destroy();
		this._gpuTextures.delete(ref.id);
		this._gpuTextureViews.delete(ref.id);
		this._gpuTextureMips.delete(ref.id);
		super.destroyTexture(ref);
	}

	override createShader(desc: ShaderDescriptor): number {
		const id = super.createShader(desc);
		if (desc.wgsl.includes('var lightData')) this._lit.add(id);
		if (this._device) {
			this._gpuShaders.set(id, this._device.createShaderModule({ label: desc.label, code: desc.wgsl }));
		}
		return id;
	}

	override createPipeline(desc: PipelineDescriptor): GPUPipelineRef {
		const ref = super.createPipeline(desc);
		this._allocateGPUPipeline(ref.id, desc);
		return ref;
	}

	override destroyPipeline(ref: GPUPipelineRef): void {
		this._gpuPipelines.delete(ref.id);
		this._bindGroups.delete(ref.id);
		super.destroyPipeline(ref);
	}

	override beginPass(desc: RenderPassDescriptor): void {
		super.beginPass(desc);
		if (!this._device || !this._context) return;
		this._ensureDepthTexture();
		this._stale = true;
		this._encoder = this._device.createCommandEncoder({ label: desc.label });

		this._activePassKind = desc.kind;
		if (desc.kind === 'shadow') {
			const shadowTex = desc.depthTexture ? this._gpuTextures.get(desc.depthTexture.id) : this._depthTex;
			const load = desc.clearDepth === false ? 'load' : 'clear';
			const c = desc.clearColor;
			const ct = desc.colorTexture;
			const color = !ct
				? null
				: desc.colorFace !== undefined || desc.colorMip !== undefined
					? this._gpuTextures.get(ct.id)?.createView({ dimension: '2d', baseArrayLayer: desc.colorFace ?? 0, arrayLayerCount: 1, baseMipLevel: desc.colorMip ?? 0, mipLevelCount: 1 })
					: this._gpuTextureViews.get(ct.id);
			this._pass = this._encoder.beginRenderPass({
				label: desc.label,
				colorAttachments: color ? [{ view: color, clearValue: { r: c[0], g: c[1], b: c[2], a: c[3] }, loadOp: load, storeOp: 'store' }] : [],
				...(color && !desc.depthTexture
					? {}
					: { depthStencilAttachment: { view: shadowTex?.createView(), depthClearValue: 1.0, depthLoadOp: load, depthStoreOp: 'store' } }),
			});
			if (desc.viewport && typeof this._pass.setViewport === 'function') {
				this._pass.setViewport(desc.viewport[0], desc.viewport[1], desc.viewport[2], desc.viewport[3], 0, 1);
			}
		} else {
			const ct = desc.colorTexture;
			const colorView = desc.colorView
				? desc.colorView
				: ct
				? this._gpuTextures.get(ct.id)?.createView({ dimension: '2d', baseArrayLayer: desc.colorFace ?? 0, arrayLayerCount: 1, baseMipLevel: desc.colorMip ?? 0, mipLevelCount: 1 })
				: this._context.getCurrentTexture().createView();
			const depth = ct && desc.depthTexture ? this._gpuTextures.get(desc.depthTexture.id) : this._depthTex;
			const depthView = desc.colorView ? desc.depthView : depth?.createView();
			const load = desc.clearDepth === false ? 'load' : 'clear';
			this._pass = this._encoder.beginRenderPass({
				label: desc.label,
				colorAttachments: [
					{
						view: colorView,
						clearValue: { r: desc.clearColor[0], g: desc.clearColor[1], b: desc.clearColor[2], a: desc.clearColor[3] },
						loadOp: load,
						storeOp: 'store',
					},
				],
				depthStencilAttachment: {
					view: depthView,
					depthClearValue: desc.reverseZ ? 0.0 : 1.0,
					depthLoadOp: load,
					depthStoreOp: 'store',
				},
			});
			if (desc.viewport && typeof this._pass.setViewport === 'function') {
				this._pass.setViewport(desc.viewport[0], desc.viewport[1], desc.viewport[2], desc.viewport[3], 0, 1);
			}
		}
	}

	override bindPipeline(pipeline: GPUPipelineRef): void {
		super.bindPipeline(pipeline);
		this._activePipeline = pipeline;
		this._stale = true;
		const gpuPipe = this._gpuPipelines.get(pipeline.id);
		if (this._pass && gpuPipe) this._pass.setPipeline(gpuPipe);
	}

	override setFrameUniforms(data: Float32Array, shadowMap?: GPUTextureRef | null): void {
		super.setFrameUniforms(data, shadowMap);
		this._activeShadowMap = shadowMap ?? null;
		this._stale = true;
		if (this._device) {
			const slot = this._frameRing.write(this._device, data);
			this._frameSlot = slot;
		}
	}

	override setObjectUniforms(modelMatrix: Float32Array, normalMatrix: Float32Array, probe?: Float32Array): void {
		super.setObjectUniforms(modelMatrix, normalMatrix, probe);
		if (this._device) {
			this._objStaging.set(modelMatrix, 0);
			this._objStaging.set(normalMatrix, 16);
			if (probe) this._objStaging.set(probe, 32);
			this._objSlot = this._objRing.write(this._device, probe ? this._objStaging : this._objStaging.subarray(0, 32));
		}
	}

	override setLightProbes(data: Float32Array, reflections?: GPUTextureRef | null): void {
		super.setLightProbes(data, reflections);
		const device = this._device;
		if (!device) return;
		this._reflView = reflections ? this._gpuTextureViews.get(reflections.id) ?? null : null;
		this._table(0, data);
	}

	override setLightData(data: Float32Array, rows = 0): void {
		super.setLightData(data);
		this._stale = true;
		if (this._device) this._table(1, data, rows);
	}

	/** Uploads table `i` (`_tables`), growing it to a power of two rows; returns its view. */
	private _table(i: number, data: Float32Array, more = 0): unknown {
		const device = this._device!;
		const filled = Math.ceil(data.length / (PROBE_TABLE_WIDTH * 4)), rows = Math.max(1, filled + more);
		let t = this._tables[i];
		if (!t || rows > t.rows) {
			t?.tex.destroy();
			const tex = device.createTexture({ label: i ? 'ather3d:lights' : 'ather3d:lightProbes', size: { width: PROBE_TABLE_WIDTH, height: 2 ** Math.ceil(Math.log2(rows)) }, format: 'rgba32float', usage: GPU_TEX_BINDING | GPU_TEX_COPY_DST });
			t = this._tables[i] = { tex, view: tex.createView(), rows: 2 ** Math.ceil(Math.log2(rows)) };
		}
		if (data.length) device.queue.writeTexture({ texture: t.tex }, data, { bytesPerRow: PROBE_TABLE_WIDTH * 16 }, { width: PROBE_TABLE_WIDTH, height: filled });
		return t.view;
	}

	override setMaterialUniforms(
		data: Float32Array,
		...textures: ReadonlyArray<GPUTextureRef | null | undefined>
	): void {
		this._stale = true;
		this._activeMatTextures.length = textures.length;
		for (let i = 0; i < textures.length; i++) this._activeMatTextures[i] = textures[i] ?? null;
		if (this._device) {
			this._matSlot = this._matRing.write(this._device, data);
		}
	}

	override bindGeometry(
		vertexBuffer: GPUBufferRef,
		indexBuffer: GPUBufferRef,
		indexFormat: 'uint16' | 'uint32',
		instanceBuffer?: GPUBufferRef | null,
		...uvBuffers: ReadonlyArray<GPUBufferRef | null | undefined>
	): void {
		super.bindGeometry(vertexBuffer, indexBuffer, indexFormat, instanceBuffer, ...uvBuffers);
		if (!this._pass) return;
		const vBuf = this._gpuBuffers.get(vertexBuffer.id);
		const iBuf = this._gpuBuffers.get(indexBuffer.id);
		const instBuf = instanceBuffer ? this._gpuBuffers.get(instanceBuffer.id) : this._identityInstanceBuf;
		if (vBuf) this._pass.setVertexBuffer(0, vBuf);
		if (instBuf) this._pass.setVertexBuffer(1, instBuf);
		const desc = this._activePipeline?.descriptor;
		if (desc && (!desc.shadowPass || desc.shadowMaterial)) {
			let slot = 2;
			for (let k = 1; k < 9; k++) {
				if (!(uvSetMask(desc) & (1 << k))) continue;
				const ref = uvBuffers[k - 1];
				const uBuf = ref ? this._gpuBuffers.get(ref.id) : undefined;
				if (uBuf) this._pass.setVertexBuffer(slot, uBuf);
				slot++;
			}
			// Segments: their distances along the line, after the extra attributes.
			const dist = desc.topology === 'segment-quads' && uvBuffers[4] ? this._gpuBuffers.get(uvBuffers[4].id) : undefined;
			if (dist) this._pass.setVertexBuffer(slot, dist);
		}
		if (iBuf) this._pass.setIndexBuffer(iBuf, indexFormat);
	}

	/** Binds group `i`: a uniform slot, then `rest`. The one made for the same slot is reused if it holds the same. */
	private _bindGroup(pipe: GPURenderPipelineLike, i: number, slot: UniformSlot, rest: readonly BindEntry[]): void {
		const id = this._activePipeline!.id, at = slot.offset / UNIFORM_SLOT_BYTES;
		let groups = this._bindGroups.get(id);
		if (!groups) this._bindGroups.set(id, (groups = [[], [], []]));
		let k = groups[i]![at];
		if (!k || k.slot.buffer !== slot.buffer || k.slot.byteLength !== slot.byteLength || k.rest.length !== rest.length || k.rest.some((e, j) => e.resource !== rest[j]!.resource)) {
			const { buffer, offset, byteLength: size } = slot;
			k = groups[i]![at] = { slot, rest, group: this._device!.createBindGroup({ layout: pipe.getBindGroupLayout(i), entries: [{ binding: 0, resource: { buffer, offset, size } }, ...rest] }) };
		}
		this._pass!.setBindGroup(i, k.group);
	}

	override drawIndexed(indexCount: number, instanceCount = 1): void {
		super.drawIndexed(indexCount, instanceCount);
		if (!this._pass || !this._device || !this._activePipeline) return;
		const gpuPipe = this._gpuPipelines.get(this._activePipeline.id);
		if (!gpuPipe) return;
		const desc = this._activePipeline.descriptor;

		if (this._stale) {
			// Bind group 0: per-pass frame uniforms (+ shadow atlas on main shadow-receiving passes)
			if (!this._frameSlot) return;
			const map = this._activeShadowMap;
			const shadowId = desc.receiveShadows !== false && (desc.shadowPass ? desc.depthTest === false : true) && map ? map.id : 0;
			const g0: BindEntry[] = [];
			if (this._lit.has(desc.shaderId)) g0.push({ binding: 3, resource: this._tables[1]?.view ?? this._table(1, new Float32Array(0)) });
			const sView = shadowId && this._gpuTextureViews.get(shadowId);
			if (sView) {
				g0.push({ binding: 1, resource: sView }, { binding: 2, resource: map!.descriptor.format === 'depth32float' ? this._shadowSampler : this._getSamplerForTexture(map) });
			}
			this._bindGroup(gpuPipe, 0, this._frameSlot, g0);

			// Bind group 1: material uniforms (192 B base + optional UV transforms) + textures with cached views & samplers
			if (!desc.shadowPass || desc.shadowMaterial) {
				if (!this._matSlot) return;
				const g1: BindEntry[] = [];
				const slots = pipelineTexturesOf(desc);
				for (let i = 0; i < slots.length; i++) {
					const s = slots[i]!;
					const ref = this._activeMatTextures[s.slot] ?? null;
					const fallback = s.cube ? this._whiteCubeView() : s.fallback === 'normal' ? this._defaultNormalView : this._defaultWhiteView;
					const view = (ref ? this._gpuTextureViews.get(ref.id) : null) ?? fallback;
					g1.push({ binding: 1 + s.slot * 2, resource: view });
					g1.push({ binding: 2 + s.slot * 2, resource: this._getSamplerForTexture(ref) });
				}
				this._bindGroup(gpuPipe, 1, this._matSlot, g1);
			}
			this._stale = false;
		}

		// Bind group 2: per-object modelMatrix + normalMatrix (+ the draw's local-probe list, and the probe table)
		if (!this._objSlot) return;
		const g2: BindEntry[] = [];
		if (desc.localProbes || desc.reflectionProbes) {
			g2.push({ binding: 1, resource: this._tables[0]?.view ?? this._table(0, new Float32Array(0)) });
		}
		if (desc.reflectionProbes) {
			if (!this._emptyArrayView) {
				this._emptyArrayView = this._device.createTexture({ label: 'ather3d:noReflections', size: { width: 1, height: 1, depthOrArrayLayers: 1 }, format: 'rgba16float', usage: GPU_TEX_BINDING }).createView({ dimension: '2d-array' });
				this._clampSampler = this._device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
			}
			g2.push({ binding: 2, resource: this._reflView ?? this._emptyArrayView }, { binding: 3, resource: this._clampSampler });
		}
		for (let i = 0, m = desc.lookupTextures ?? 0; m >> i; i++) {
			const t = m & (1 << i) ? this.lookupTextures[i] ?? null : undefined;
			// Whole numbers are read as they are, without a sampler.
			if (t !== undefined) g2.push({ binding: 4 + 2 * i, resource: (t && this._gpuTextureViews.get(t.id)) ?? this._defaultWhiteView }, ...(t?.descriptor.format === 'rgba32uint' ? [] : [{ binding: 5 + 2 * i, resource: this._getSamplerForTexture(t) }]));
		}
		this._bindGroup(gpuPipe, 2, this._objSlot, g2);

		this._pass.drawIndexed(indexCount, instanceCount);
	}

	override endPass(): void {
		if (this._pass && this._encoder && this._device) {
			this._pass.end();
			for (const r of [this._frameRing, this._objRing, this._matRing]) r.flush(this._device);
			this._device.queue.submit([this._encoder.finish()]);
		}
		// Slots may be reused only after the commands reading them were submitted.
		this._objRing.reset();
		this._matRing.reset();
		if (this._activePassKind === 'main') {
			this._frameRing.reset();
			this._frameSlot = null;
		}
		this._activePassKind = null;
		this._objSlot = null;
		this._matSlot = null;
		this._pass = null;
		this._encoder = null;
		super.endPass();
	}

	/**
	 * Acquires a fresh GPUDevice and replays every retained descriptor onto it. Concurrent calls
	 * share one recovery. Throws after a real loss when no new device can be acquired, since the
	 * lost device cannot be reused.
	 */
	override recoverFromDeviceLoss(): Promise<number> {
		if (!this._recovering) {
			this._recovering = this._recover().then(
				(n) => {
					this._recovering = null;
					this._lastRecoveryError = null;
					return n;
				},
				(err: unknown) => {
					this._recovering = null;
					throw err;
				},
			);
		}
		return this._recovering;
	}

	private async _recover(): Promise<number> {
		if (this._isLost && !this._canAcquireDevice()) {
			throw new Error(
				'ather3d: WebGPU device lost and no replacement can be acquired; pass options.requestDevice alongside an injected device.',
			);
		}
		// Acquire a fresh GPUDevice rather than reusing the dead device
		if (this._options.requestDevice) {
			this._device = await this._options.requestDevice();
		} else if (!this._options.device) {
			const navGpu = (typeof navigator !== 'undefined' ? (navigator as unknown as { gpu?: {
				requestAdapter(o?: { xrCompatible?: boolean }): Promise<GPUAdapterLike | null>;
			} }).gpu : undefined);
			if (navGpu) {
				const adapter = await navGpu.requestAdapter(this._options.xrCompatible ? { xrCompatible: true } : undefined);
				if (!adapter) throw new Error('ather3d: Failed to re-acquire WebGPU adapter after device loss.');
				this._device = await requestDeviceWithCompression(adapter);
			}
		}

		this._gpuBuffers.clear();
		this._gpuTextures.clear();
		this._gpuTextureViews.clear();
		this._gpuTextureMips.clear();
		this._samplerCache.clear();
		this._bindGroups.clear();
		this._gpuShaders.clear();
		this._gpuPipelines.clear();
		this._whiteCube = this._whiteCubeTex = null;

		if (this._device && this._context) {
			this._context.configure({ device: this._device, format: this._format, alphaMode: 'opaque' });
		}
		this._initInternalResources();
		this._watchDeviceLost();

		for (const [id, d] of this._buffers) this._allocateGPUBuffer(id, d);
		for (const [id, d] of this._textures) this._allocateGPUTexture(id, d);
		if (this._device) {
			for (const [id, d] of this._shaders) {
				this._gpuShaders.set(id, this._device.createShaderModule({ label: d.label, code: d.wgsl }));
			}
		}
		for (const [id, d] of this._pipelines) this._allocateGPUPipeline(id, d);
		return super.recoverFromDeviceLoss();
	}

	override dispose(): void {
		for (const b of this._gpuBuffers.values()) b.destroy();
		for (const t of this._gpuTextures.values()) t.destroy();
		this._depthTex?.destroy();
		this._defaultWhiteTex?.destroy();
		this._defaultNormalTex?.destroy();
		this._whiteCubeTex?.destroy();
		this._frameRing.destroy();
		this._objRing.destroy();
		this._matRing.destroy();
		this._identityInstanceBuf?.destroy();
		this._gpuBuffers.clear();
		this._gpuTextures.clear();
		this._gpuTextureViews.clear();
		this._gpuTextureMips.clear();
		this._samplerCache.clear();
		this._bindGroups.clear();
		this._gpuShaders.clear();
		this._gpuPipelines.clear();
		super.dispose();
	}
}

interface GLProgramEntry {
	readonly program: WebGLProgram;
	readonly locations: Map<string, WebGLUniformLocation | null>;
	/** The material uniforms the program reads: location, offset and size in the material's floats, and what it holds now. */
	material?: Array<readonly [WebGLUniformLocation, number, number, number[]]>;
}

/** The material's floats in order (see `MaterialUniforms` in ather3d/shading), as the GLSL names them; `:n` takes n of them. */
const MATERIAL_UNIFORMS =
	'baseColor:4 metallic roughness ior transmission emissive:3 alphaCutoff specularColor:3 shininess sheenColor:3 sheen clearcoat clearcoatRoughness sheenRoughness iridescence toonSteps rimStrength iridescenceIOR normalScale custom0:4 occlusionStrength normalSignY clearcoatNormalScale specularFactor attenuationColor:3 invAttenuationDist thickness dispersion anisotropy anisotropyRotation iridescenceThicknessMin iridescenceThicknessMax lightMapIntensity bumpScale displacementScale displacementBias envMapIntensity envMapRotation reflectivity refractionRatio pointSize rotation dashSize gapSize dashScale dashOffset';

/**
 * Real browser WebGL 2 backend sharing the exact `GraphicsBackend` contract,
 * with GLSL 300 es compilation, shadow FBOs, instanced attributes, and context-loss recovery.
 */
export class WebGL2Backend extends HeadlessMockBackend {
	override readonly kind: BackendKind = 'webgl2';
	readonly canvas: HTMLCanvasElement;

	private readonly _options: WebGL2BackendOptions;
	private _gl: WebGL2RenderingContext | null = null;
	private _shadowFBO: WebGLFramebuffer | null = null;
	private _defaultWhiteTex: WebGLTexture | null = null;
	private _defaultNormalTex: WebGLTexture | null = null;
	private _identityInstanceBuf: WebGLBuffer | null = null;

	private readonly _glBuffers = new Map<number, WebGLBuffer>();
	private readonly _glTextures = new Map<number, WebGLTexture>();
	private readonly _glPrograms = new Map<number, GLProgramEntry>();

	private _activeProgram: GLProgramEntry | null = null;
	private _activePipeline: GPUPipelineRef | null = null;
	private _activeIndexType = 0x1403; // UNSIGNED_SHORT
	private _activeShadowMap: GPUTextureRef | null = null;
	private readonly _activeMatTextures: Array<GPUTextureRef | null> = [];
	/** The textures bound have changed since the last draw. */
	private _stale = true;

	private readonly _onContextLost = (e: Event): void => {
		e.preventDefault();
		this._isLost = true;
		this._lostHandler?.({
			reason: 'unknown',
			message: 'WebGL2 context lost',
			recoveryAttempt: this._recoveryCount + 1,
		});
	};

	private readonly _onContextRestored = (): void => {
		void this.recoverFromDeviceLoss();
	};

	constructor(canvas: HTMLCanvasElement, options: WebGL2BackendOptions = {}) {
		super();
		this.canvas = canvas;
		this._options = options;
	}

	override async init(): Promise<void> {
		const gl =
			this._options.gl ??
			(this.canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, stencil: !!_stencil }) as WebGL2RenderingContext | null);
		if (!gl) {
			throw new Error('ather3d: Failed to acquire WebGL 2 context.');
		}
		this._gl = gl;
		this._initInternalResources();
		if (typeof this.canvas.addEventListener === 'function') {
			this.canvas.addEventListener('webglcontextlost', this._onContextLost);
			this.canvas.addEventListener('webglcontextrestored', this._onContextRestored);
		}
		await super.init();
	}

	/** GL internal format of each compressed format the context supports (extensions are per context, so re-read after a restore). */
	private _glCompressed = new Map<CompressedTextureFormat, number>();
	private _nearestDepth = false;

	private _initInternalResources(): void {
		const gl = this._gl;
		if (!gl) return;
		_stencil?.(this);
		this._glCompressed = new Map();
		const exts: ReadonlyArray<readonly [string, CompressedTextureFormat, number, CompressedTextureFormat, number]> = [
			['EXT_texture_compression_bptc', 'bc7-rgba-unorm', 0x8e8c, 'bc7-rgba-unorm-srgb', 0x8e8d],
			['WEBGL_compressed_texture_etc', 'etc2-rgba8unorm', 0x9278, 'etc2-rgba8unorm-srgb', 0x9279],
			['WEBGL_compressed_texture_astc', 'astc-4x4-unorm', 0x93b0, 'astc-4x4-unorm-srgb', 0x93d0],
		];
		for (const [name, unorm, unormGL, srgb, srgbGL] of exts) {
			if (!gl.getExtension(name)) continue;
			this._glCompressed.set(unorm, unormGL);
			this._glCompressed.set(srgb, srgbGL);
		}
		this.compressedTextureFormats = new Set(this._glCompressed.keys());
		this.floatRenderTargets = !!(gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float'));
		// Apple's GPUs filter 32-bit depths where they filter 32-bit floats.
		this._nearestDepth = !gl.getExtension('OES_texture_float_linear');
		const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
		this.maxAnisotropy = aniso ? Math.max(1, gl.getParameter(0x84ff) as number) : 1;
		this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
		this.maxTextureLayers = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number;
		this.maxFragmentTextures = Math.max(16, gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) as number);
		this._shadowFBO = gl.createFramebuffer();
		this._identityInstanceBuf = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, this._identityInstanceBuf);
		gl.bufferData(gl.ARRAY_BUFFER, IDENTITY_MAT4, gl.STATIC_DRAW);

		this._defaultWhiteTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this._defaultWhiteTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

		this._defaultNormalTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this._defaultNormalTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 255, 255]));
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	}

	private _allocateGLBuffer(id: number, desc: BufferDescriptor): void {
		const gl = this._gl;
		if (!gl) return;
		const buf = gl.createBuffer();
		if (!buf) return;
		const target = desc.usage === 'index' ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
		gl.bindBuffer(target, buf);
		if (desc.initialData) gl.bufferData(target, desc.initialData, gl.STATIC_DRAW);
		else gl.bufferData(target, desc.byteLength, gl.DYNAMIC_DRAW);
		this._glBuffers.set(id, buf);
	}

	private _allocateGLTexture(id: number, desc: TextureDescriptor): void {
		const gl = this._gl;
		if (!gl) return;
		const tex = gl.createTexture();
		if (!tex) return;
		if (desc.cube) {
			this._allocateGLCube(tex, desc);
			this._glTextures.set(id, tex);
			return;
		}
		if (desc.layers) {
			const A = gl.TEXTURE_2D_ARRAY;
			gl.bindTexture(A, tex);
			const half = desc.format === 'rgba16float';
			const levels = desc.mipLevelCount ?? 1, wrap = desc.wrapS === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
			gl.texStorage3D(A, levels, half ? gl.RGBA16F : desc.format === 'rgba8unorm-srgb' ? gl.SRGB8_ALPHA8 : gl.RGBA8, desc.width, desc.height, desc.layers);
			for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(A, k!, v!);
			this._anisotropy(A, desc);
			this._glTextures.set(id, tex);
			return;
		}
		gl.bindTexture(gl.TEXTURE_2D, tex);

		const wrap = (w?: TextureDescriptor['wrapS']): number =>
			w === 'clamp-to-edge' ? gl.CLAMP_TO_EDGE : w === 'mirrored-repeat' ? gl.MIRRORED_REPEAT : gl.REPEAT;
		const mag = desc.magFilter === 'nearest' ? gl.NEAREST : gl.LINEAR;

		if (desc.format === 'depth32float') {
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, desc.width, desc.height, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, desc.usage === 'shadow-map' ? gl.COMPARE_REF_TO_TEXTURE : gl.NONE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mag);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		} else if (isCompressedFormat(desc.format)) {
			const internal = this._glCompressed.get(desc.format);
			const levels = [desc.initialData, ...(desc.mipLevels ?? [])];
			if (internal !== undefined && desc.initialData) {
				levels.forEach((data, level) => gl.compressedTexImage2D(gl.TEXTURE_2D, level, internal, Math.max(1, desc.width >> level), Math.max(1, desc.height >> level), 0, data!));
			}
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels.length - 1);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels.length > 1 ? gl.LINEAR_MIPMAP_LINEAR : desc.minFilter === 'nearest' ? gl.NEAREST : gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap(desc.wrapS));
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap(desc.wrapT));
		} else {
			const rg = desc.format === 'rg16float';
			const rgInt = desc.format === 'rg32uint';
			const uint = rgInt || desc.format === 'rgba32uint';
			const internalFmt = rgInt ? gl.RG32UI : uint ? gl.RGBA32UI : desc.format === 'rgba8unorm-srgb' ? gl.SRGB8_ALPHA8 : desc.format === 'rgba16float' ? gl.RGBA16F : rg ? gl.RG16F : gl.RGBA8;
			const srcType =
				desc.format === 'rgba16float' || rg
					? (desc.initialData instanceof Float32Array ? gl.FLOAT : gl.HALF_FLOAT)
					: uint ? gl.UNSIGNED_INT : gl.UNSIGNED_BYTE;
			const fmt = rg ? gl.RG : rgInt ? gl.RG_INTEGER : uint ? gl.RGBA_INTEGER : gl.RGBA;
			const canAutoMip = !!desc.generateMipmaps && (desc.format !== 'rgba16float' || this.floatRenderTargets);
			gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, desc.width, desc.height, 0, fmt, srcType, desc.initialData ?? null);
			const given: ReadonlyArray<ArrayBufferView | null> = desc.mipLevels ?? new Array((desc.mipLevelCount ?? 1) - 1).fill(null);
			given.forEach((data, i) => gl.texImage2D(gl.TEXTURE_2D, i + 1, internalFmt, Math.max(1, desc.width >> (i + 1)), Math.max(1, desc.height >> (i + 1)), 0, fmt, srcType, data));
			if (given.length > 0) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, given.length);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, given.length > 0 || canAutoMip ? gl.LINEAR_MIPMAP_LINEAR : desc.minFilter === 'nearest' ? gl.NEAREST : gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap(desc.wrapS));
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap(desc.wrapT));
			if (canAutoMip && desc.initialData && given.length === 0) gl.generateMipmap(gl.TEXTURE_2D);
			if ((given.length > 0 || canAutoMip) && desc.magFilter !== 'nearest' && desc.minFilter !== 'nearest') this._anisotropy(gl.TEXTURE_2D, desc);
		}
		this._glTextures.set(id, tex);
	}

	/** Uploads each face of each given level (or allocates `mipLevelCount` empty levels for a render target). */
	private _allocateGLCube(tex: WebGLTexture, desc: TextureDescriptor): void {
		const gl = this._gl!;
		const C = gl.TEXTURE_CUBE_MAP;
		gl.bindTexture(C, tex);
		const half = desc.format === 'rgba16float';
		const internal = half ? gl.RGBA16F : desc.format === 'rgba8unorm-srgb' ? gl.SRGB8_ALPHA8 : gl.RGBA8;
		const levels = desc.initialData ? [desc.initialData, ...(desc.mipLevels ?? [])] : [], count = levels.length || (desc.mipLevelCount ?? 1);
		// What is drawn into gets all its levels at once: phones keep a texture made level by level less reliably.
		if (!levels.length) gl.texStorage2D(C, count, internal, desc.width, desc.width);
		levels.forEach((data, level) => {
			const w = Math.max(1, desc.width >> level);
			const type = !half ? gl.UNSIGNED_BYTE : data instanceof Float32Array ? gl.FLOAT : gl.HALF_FLOAT;
			for (let f = 0; f < 6; f++) {
				const n = w * w * 4;
				gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, level, internal, w, w, 0, gl.RGBA, type, (data as Uint8Array).subarray(f * n, (f + 1) * n));
			}
		});
		gl.texParameteri(C, gl.TEXTURE_MAX_LEVEL, count - 1);
		gl.texParameteri(C, gl.TEXTURE_MAG_FILTER, desc.magFilter === 'nearest' ? gl.NEAREST : gl.LINEAR);
		gl.texParameteri(C, gl.TEXTURE_MIN_FILTER, count > 1 ? gl.LINEAR_MIPMAP_LINEAR : desc.minFilter === 'nearest' ? gl.NEAREST : gl.LINEAR);
		for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(C, p, gl.CLAMP_TO_EDGE);
		if (count > 1 && desc.magFilter !== 'nearest' && desc.minFilter !== 'nearest') this._anisotropy(C, desc);
	}

	/** Sets `TEXTURE_MAX_ANISOTROPY_EXT` on the bound texture when one is asked for and supported. */
	private _anisotropy(target: number, desc: TextureDescriptor): void {
		const a = Math.min(this.maxAnisotropy, Math.floor(desc.anisotropy ?? 1));
		if (a > 1) this._gl!.texParameterf(target, 0x84fe, a);
	}

	private _whiteCubeGL: WebGLTexture | null = null;
	private _tablesGL: Array<{ readonly tex: WebGLTexture; rows: number } | undefined> = [];
	/** Reads the shadow map's depths unfiltered and uncompared (`u_shadowDepth`, rect area lights' soft shadows). */
	private _rawDepthSampler: WebGLSampler | null = null;
	private _reflGL: WebGLTexture | null = null;

	override setLightProbes(data: Float32Array, reflections?: GPUTextureRef | null): void {
		super.setLightProbes(data, reflections);
		const gl = this._gl;
		if (!gl) return;
		this._reflGL = reflections ? this._glTextures.get(reflections.id) ?? null : null;
		this._tableGL(0, data);
	}

	override setLightData(data: Float32Array): void {
		super.setLightData(data);
		this._tableGL(1, data);
	}

	/** Uploads table `i` (`_tablesGL`: the light-probe table, then the light table), growing it to a power of two rows. */
	private _tableGL(i: number, data: Float32Array): WebGLTexture | null {
		const gl = this._gl;
		if (!gl) return null;
		const rows = Math.max(1, Math.ceil(data.length / (PROBE_TABLE_WIDTH * 4)));
		let t = this._tablesGL[i];
		if (!t) t = this._tablesGL[i] = { tex: gl.createTexture()!, rows: 0 };
		gl.bindTexture(gl.TEXTURE_2D, t.tex);
		if (rows > t.rows) {
			t.rows = 2 ** Math.ceil(Math.log2(rows));
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, PROBE_TABLE_WIDTH, t.rows, 0, gl.RGBA, gl.FLOAT, null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		}
		if (data.length) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PROBE_TABLE_WIDTH, rows, gl.RGBA, gl.FLOAT, data);
		return t.tex;
	}
	/** A 1x1 white cube, made on first use, bound to cube slots without a texture. */
	private _whiteCube(): WebGLTexture | null {
		if (!this._whiteCubeGL && this._gl) {
			this._whiteCubeGL = this._gl.createTexture();
			if (this._whiteCubeGL) {
				this._allocateGLCube(this._whiteCubeGL, { label: '', width: 1, height: 1, format: 'rgba8unorm', usage: 'sampled', cube: true, initialData: new Uint8Array(24).fill(255) });
			}
		}
		return this._whiteCubeGL;
	}

	private _compileGLProgram(id: number, desc: ShaderDescriptor): void {
		const gl = this._gl;
		if (!gl) return;
		const compile = (type: number, src: string): WebGLShader => {
			const sh = gl.createShader(type);
			if (!sh) throw new Error(`ather3d/webgl2: failed to create shader "${desc.label}"`);
			// Unless told otherwise, phones give integers 16 bits and what samplers read half floats' precision.
			gl.shaderSource(sh, src.replace('precision highp float;', `$&\nprecision highp int;\nprecision highp sampler2D;\nprecision highp samplerCube;${this._nearestDepth ? '\n#define NEAREST_DEPTH' : ''}`));
			gl.compileShader(sh);
			if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
				const log = gl.getShaderInfoLog(sh) ?? 'unknown compile error';
				gl.deleteShader(sh);
				throw new Error(`ather3d/webgl2: shader "${desc.label}" compile failed: ${log}`);
			}
			return sh;
		};
		const vs = compile(gl.VERTEX_SHADER, desc.glslVertex);
		const fs = compile(gl.FRAGMENT_SHADER, desc.glslFragment);
		const program = gl.createProgram();
		if (!program) throw new Error(`ather3d/webgl2: failed to create program "${desc.label}"`);
		gl.attachShader(program, vs);
		gl.attachShader(program, fs);
		gl.linkProgram(program);
		gl.deleteShader(vs);
		gl.deleteShader(fs);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			const log = gl.getProgramInfoLog(program) ?? 'unknown link error';
			gl.deleteProgram(program);
			throw new Error(`ather3d/webgl2: program "${desc.label}" link failed: ${log}`);
		}
		this._glPrograms.set(id, { program, locations: new Map() });
	}

	private _loc(entry: GLProgramEntry, name: string): WebGLUniformLocation | null {
		let loc = entry.locations.get(name);
		if (loc === undefined && this._gl) {
			loc = this._gl.getUniformLocation(entry.program, name);
			entry.locations.set(name, loc);
		}
		return loc ?? null;
	}

	override createBuffer(desc: BufferDescriptor): GPUBufferRef {
		const ref = super.createBuffer(desc);
		this._allocateGLBuffer(ref.id, desc);
		return ref;
	}

	override writeBuffer(ref: GPUBufferRef, data: ArrayBufferView, offsetBytes = 0): void {
		super.writeBuffer(ref, data, offsetBytes);
		const gl = this._gl;
		const buf = this._glBuffers.get(ref.id);
		if (!gl || !buf) return;
		const target = ref.descriptor.usage === 'index' ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
		gl.bindBuffer(target, buf);
		gl.bufferSubData(target, offsetBytes, data);
	}

	override destroyBuffer(ref: GPUBufferRef): void {
		const buf = this._glBuffers.get(ref.id);
		if (buf && this._gl) {
			this._gl.deleteBuffer(buf);
			// An optional attribute left on without its buffer would fail every later draw, even one that doesn't read it.
			for (let i = 7; i < 16; i++) this._gl.disableVertexAttribArray(i);
		}
		this._glBuffers.delete(ref.id);
		super.destroyBuffer(ref);
	}

	override createTexture(desc: TextureDescriptor): GPUTextureRef {
		const ref = super.createTexture(desc);
		this._allocateGLTexture(ref.id, desc);
		return ref;
	}

	override writeTexture(ref: GPUTextureRef, data: ArrayBufferView, width: number, height: number): void {
		super.writeTexture(ref, data, width, height);
		const gl = this._gl;
		const tex = this._glTextures.get(ref.id);
		if (!gl || !tex) return;
		gl.bindTexture(gl.TEXTURE_2D, tex);
		const internal = isCompressedFormat(ref.descriptor.format) ? this._glCompressed.get(ref.descriptor.format) : undefined;
		if (internal !== undefined) {
			[data, ...(ref.descriptor.mipLevels ?? [])].forEach((d, i) => gl.compressedTexSubImage2D(gl.TEXTURE_2D, i, 0, 0, Math.max(1, width >> i), Math.max(1, height >> i), internal, d));
			return;
		}
		const srcType =
			ref.descriptor.format === 'rgba16float'
				? (data instanceof Float32Array ? gl.FLOAT : gl.HALF_FLOAT)
				: gl.UNSIGNED_BYTE;
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, srcType, data);
		if (ref.descriptor.generateMipmaps && (ref.descriptor.format !== 'rgba16float' || this.floatRenderTargets)) {
			gl.generateMipmap(gl.TEXTURE_2D);
		}
	}

	override destroyTexture(ref: GPUTextureRef): void {
		const tex = this._glTextures.get(ref.id);
		if (tex && this._gl) this._gl.deleteTexture(tex);
		this._glTextures.delete(ref.id);
		super.destroyTexture(ref);
	}

	override createShader(desc: ShaderDescriptor): number {
		const id = super.createShader(desc);
		this._compileGLProgram(id, desc);
		return id;
	}

	override beginPass(desc: RenderPassDescriptor): void {
		super.beginPass(desc);
		this._stale = true;
		const gl = this._gl;
		if (!gl) return;
		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LEQUAL);
		gl.depthMask(true);

		const target = desc.depthTexture ?? desc.colorTexture;
		if ((desc.kind === 'shadow' || desc.colorTexture) && target) {
			const tex = (ref?: GPUTextureRef | null): WebGLTexture | null => (ref ? this._glTextures.get(ref.id) ?? null : null);
			gl.bindFramebuffer(gl.FRAMEBUFFER, this._shadowFBO);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex(desc.depthTexture), 0);
			const mip = desc.colorMip ?? 0;
			if (desc.colorTexture?.descriptor.layers) {
				gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex(desc.colorTexture), mip, desc.colorFace ?? 0);
			} else {
				const colorTarget = desc.colorTexture?.descriptor.cube ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + (desc.colorFace ?? 0) : gl.TEXTURE_2D;
				gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, colorTarget, tex(desc.colorTexture), mip);
			}
			const w = Math.max(1, target.descriptor.width >> mip);
			const h = Math.max(1, target.descriptor.height >> mip);
			const color = !!desc.colorTexture;
			gl.colorMask(color, color, color, color);
			if (desc.clearDepth !== false) {
				const c = desc.clearColor;
				gl.viewport(0, 0, w, h);
				gl.clearDepth(1.0);
				gl.clearColor(c[0], c[1], c[2], c[3]);
				const uint = color && desc.colorTexture!.descriptor.format.endsWith('uint');
				if (uint) gl.clearBufferuiv(gl.COLOR, 0, c);
				gl.clear(gl.DEPTH_BUFFER_BIT | (color && !uint ? gl.COLOR_BUFFER_BIT : 0));
			}
			if (desc.viewport) {
				gl.viewport(desc.viewport[0], desc.viewport[1], desc.viewport[2], desc.viewport[3]);
			} else {
				gl.viewport(0, 0, w, h);
			}
		} else {
			gl.bindFramebuffer(gl.FRAMEBUFFER, desc.framebuffer ?? null);
			gl.colorMask(true, true, true, true);
			const w = Math.max(1, this.canvas.width || 1);
			const h = Math.max(1, this.canvas.height || 1);
			if (desc.clearDepth !== false) {
				gl.viewport(0, 0, w, h);
				gl.clearColor(desc.clearColor[0], desc.clearColor[1], desc.clearColor[2], desc.clearColor[3]);
				gl.clearDepth(1.0);
				gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			}
			if (desc.viewport) {
				gl.viewport(desc.viewport[0], desc.viewport[1], desc.viewport[2], desc.viewport[3]);
			} else {
				gl.viewport(0, 0, w, h);
			}
		}
	}

	override bindPipeline(pipeline: GPUPipelineRef): void {
		super.bindPipeline(pipeline);
		this._stale = true;
		this._activePipeline = pipeline;
		const gl = this._gl;
		const prog = this._glPrograms.get(pipeline.descriptor.shaderId);
		if (!gl || !prog) return;
		this._activeProgram = prog;
		gl.useProgram(prog.program);
		gl.depthMask(pipeline.descriptor.depthWrite);
		if (pipeline.descriptor.depthTest === false) gl.disable(gl.DEPTH_TEST);
		else gl.enable(gl.DEPTH_TEST);

		gl.frontFace(pipeline.descriptor.frontFace ? gl.CW : gl.CCW);
		if (pipeline.descriptor.cullMode === 'none') {
			gl.disable(gl.CULL_FACE);
		} else {
			gl.enable(gl.CULL_FACE);
			gl.cullFace(pipeline.descriptor.cullMode === 'front' ? gl.FRONT : gl.BACK);
		}

		if (pipeline.descriptor.alphaBlend) {
			gl.enable(gl.BLEND);
			const { color, alpha } = pipeline.descriptor.blend ?? OVER;
			// WebGPU's names are WebGL's in lower case, but for `src` and `dst` (`SRC_COLOR`), and `FUNC_` before all but min and max.
			const name = (s: string): number => (gl as unknown as Record<string, number>)[s.replace(/(src|dst)$/, '$1-color').replace(/^(add|sub|rev)/, 'func-$1').replaceAll('-', '_').toUpperCase()]!;
			gl.blendEquationSeparate(name(color.operation), name(alpha.operation));
			gl.blendFuncSeparate(name(color.srcFactor), name(color.dstFactor), name(alpha.srcFactor), name(alpha.dstFactor));
		} else {
			gl.disable(gl.BLEND);
		}

		if (this.lastFrameUniforms) this._uploadFrameUniformsGL(this.lastFrameUniforms);
	}

	private _uploadFrameUniformsGL(data: Float32Array): void {
		const gl = this._gl;
		const p = this._activeProgram;
		if (!gl || !p) return;
		const vp = this._loc(p, 'u_viewProj');
		if (vp) gl.uniformMatrix4fv(vp, false, data.subarray(0, 16));
		const lvp = this._loc(p, 'u_lightViewProj');
		if (lvp) gl.uniformMatrix4fv(lvp, false, data.subarray(16, 32));
		// Offsets follow FRAME_LAYOUT in ather3d/shading.
		const v3 = (name: string, o: number): void => {
			const l = this._loc(p, name);
			if (l) gl.uniform3f(l, data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0);
		};
		const f1 = (name: string, o: number): void => {
			const l = this._loc(p, name);
			if (l) gl.uniform1f(l, data[o] ?? 0);
		};
		v3('u_cameraPos', 32);
		f1('u_lightCount', 35);
		v3('u_ambientColor', 36);
		f1('u_shadowBias', 39);
		v3('u_skyColor', 40);
		f1('u_shadowLight', 43);
		v3('u_groundColor', 44);
		f1('u_shadowFilter', 47);
		const sp = this._loc(p, 'u_shadowParams');
		if (sp) gl.uniform4f(sp, data[48] ?? 0, data[49] ?? 0, data[50] ?? 0, data[51] ?? 0);
		// The vec4s from u_cameraRight on, one after another (u_fx: fog, exposure and clipping planes, once an effect is installed).
		let o = 52;
		for (const [name, n] of [['u_cameraRight', 4], ['u_cameraUp', 4], ['u_probe', 36], ['u_viewport', 4], ['u_lightTable', 4], ['u_fx', 36]] as const) {
			const l = this._loc(p, name);
			if (l && data.length >= o + n) gl.uniform4fv(l, data.subarray(o, o + n));
			o += n;
		}
	}

	override setFrameUniforms(data: Float32Array, shadowMap?: GPUTextureRef | null): void {
		super.setFrameUniforms(data, shadowMap);
		this._stale = true;
		this._activeShadowMap = shadowMap ?? null;
		this._uploadFrameUniformsGL(data);
	}

	override setObjectUniforms(modelMatrix: Float32Array, normalMatrix: Float32Array, probe?: Float32Array): void {
		super.setObjectUniforms(modelMatrix, normalMatrix, probe);
		const gl = this._gl;
		const p = this._activeProgram;
		if (!gl || !p) return;
		const mm = this._loc(p, 'u_modelMatrix');
		if (mm) gl.uniformMatrix4fv(mm, false, modelMatrix);
		const nm = this._loc(p, 'u_normalMatrix');
		if (nm) gl.uniformMatrix4fv(nm, false, normalMatrix);
		const op = probe && this._loc(p, 'u_objProbe');
		if (op) gl.uniform4fv(op, probe!);
	}

	override setMaterialUniforms(
		data: Float32Array,
		...textures: ReadonlyArray<GPUTextureRef | null | undefined>
	): void {
		this._stale = true;
		this._activeMatTextures.length = textures.length;
		for (let i = 0; i < textures.length; i++) this._activeMatTextures[i] = textures[i] ?? null;
		const gl = this._gl;
		const p = this._activeProgram;
		if (!gl || !p) return;
		if (!p.material) {
			p.material = [];
			let o = 0;
			for (const u of MATERIAL_UNIFORMS.split(' ')) {
				const [name, n = 1] = u.split(':'), l = this._loc(p, `u_${name}`);
				if (l) p.material.push([l, o, +n, []]);
				o += +n;
			}
		}
		for (const [l, o, n, held] of p.material) {
			let same = true;
			for (let i = 0; i < n; i++) if (held[i] !== data[o + i]) (held[i] = data[o + i]!), (same = false);
			if (same) continue;
			if (n === 1) gl.uniform1f(l, held[0]!);
			else if (n === 3) gl.uniform3f(l, held[0]!, held[1]!, held[2]!);
			else gl.uniform4f(l, held[0]!, held[1]!, held[2]!, held[3]!);
		}
		if (data.length > 60) {
			// The UV transforms, then any local clipping planes (one array, as the shaders declare it).
			const uvt = this._loc(p, 'u_uvTransforms');
			if (uvt) gl.uniform4fv(uvt, data.subarray(60));
		}
	}

	override bindGeometry(
		vertexBuffer: GPUBufferRef,
		indexBuffer: GPUBufferRef,
		indexFormat: 'uint16' | 'uint32',
		instanceBuffer?: GPUBufferRef | null,
		...uvBuffers: ReadonlyArray<GPUBufferRef | null | undefined>
	): void {
		super.bindGeometry(vertexBuffer, indexBuffer, indexFormat, instanceBuffer, ...uvBuffers);
		const gl = this._gl;
		if (!gl) return;
		const vBuf = this._glBuffers.get(vertexBuffer.id);
		const iBuf = this._glBuffers.get(indexBuffer.id);
		const desc = this._activePipeline?.descriptor;
		// Point and segment quads: one point or segment an instance, and every one reads the first instance matrix
		// (unless their corners are vertices: instanced meshes).
		const segments = desc?.topology === 'segment-quads';
		const step = (segments || desc?.topology === 'point-quads') && !desc?.quadCorners ? 1 : 0;
		const pair = segments ? 2 : 1;
		const attrib = (loc: number, size: number, stride: number, offset: number, each = step): void => {
			gl.enableVertexAttribArray(loc);
			gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
			gl.vertexAttribDivisor(loc, each);
		};
		if (vBuf) {
			gl.bindBuffer(gl.ARRAY_BUFFER, vBuf);
			attrib(0, 3, 32 * pair, 0);
			attrib(1, 3, 32 * pair, 12);
			attrib(2, 2, 32 * pair, 24);
			// A segment's end.
			if (segments) attrib(11, 3, 64, 32), attrib(12, 2, 64, 56);
		}
		if (!segments) for (const loc of [11, 12, 13, 14, 15]) gl.disableVertexAttribArray(loc);
		const instBuf = instanceBuffer ? this._glBuffers.get(instanceBuffer.id) : this._identityInstanceBuf;
		if (instBuf) {
			gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
			// Always per-instance: the 64-byte identity buffer holds exactly one mat4 for a single
			// instance, so a per-vertex divisor (0) would read past it for every vertex. Point quads, one
			// point an instance, all read the first one.
			for (let col = 0; col < 4; col++) {
				const loc = 3 + col;
				gl.enableVertexAttribArray(loc);
				gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 64, col * 16);
				gl.vertexAttribDivisor(loc, step ? 2 ** 30 : 1);
			}
		}
		for (let k = 1; k < 9; k++) {
			if (!desc || (desc.shadowPass && !desc.shadowMaterial) || !(uvSetMask(desc) & (1 << k))) continue;
			const ref = uvBuffers[k - 1];
			const uBuf = ref ? this._glBuffers.get(ref.id) : undefined;
			if (uBuf) {
				gl.bindBuffer(gl.ARRAY_BUFFER, uBuf);
				if (k > 4) uvPairs(k).forEach((loc, i) => attrib(loc, 4, extraSize(k) * 4, i * 16, k > 7 ? 1 : step));
				else attrib(6 + k, extraSize(k), extraSize(k) * 4 * pair, 0, k === 4 && desc.uvSets! & 512 ? 1 : step);
				if (segments && k === 4) attrib(13, 4, 32, 16);
			} else if (k < 5) {
				// No buffer: UVs read (0, 0) and vertex colors white.
				gl.disableVertexAttribArray(6 + k);
				if (k === 4) gl.vertexAttrib4f(10, 1, 1, 1, 1);
				else gl.vertexAttrib2f(6 + k, 0, 0);
				if (segments && k === 4) gl.disableVertexAttribArray(13), gl.vertexAttrib4f(13, 1, 1, 1, 1);
			}
		}
		// Segments: both ends' distances along the line (0 without them).
		const dist = segments && uvBuffers[4] ? this._glBuffers.get(uvBuffers[4].id) : undefined;
		if (dist) gl.bindBuffer(gl.ARRAY_BUFFER, dist), attrib(14, 2, 8, 0);
		else if (segments) gl.disableVertexAttribArray(14), gl.vertexAttrib2f(14, 0, 0);
		if (iBuf) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iBuf);
		this._activeIndexType = indexFormat === 'uint32' ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
	}

	override drawIndexed(indexCount: number, instanceCount = 1): void {
		super.drawIndexed(indexCount, instanceCount);
		const gl = this._gl;
		const p = this._activeProgram;
		if (!gl || !p || !this._activePipeline) return;
		const desc = this._activePipeline.descriptor;

		let unit = 0;
		let dLoc: WebGLUniformLocation | false | null | undefined;
		if (this._stale) {
			if (this._activeShadowMap && (!desc.shadowPass || desc.depthTest === false)) {
				const sLoc = this._loc(p, 'u_shadowMap');
				const sTex = this._glTextures.get(this._activeShadowMap.id);
				if (sLoc && sTex) {
					gl.activeTexture(gl.TEXTURE0);
					gl.bindTexture(this._activeShadowMap.descriptor.cube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, sTex);
					gl.uniform1i(sLoc, 0);
				}
			}
			unit = 1;
			if (!desc.shadowPass || desc.shadowMaterial) {
				const slots = pipelineTexturesOf(desc);
				for (let i = 0; i < slots.length; i++) {
					const s = slots[i]!;
					const loc = this._loc(p, s.glslName);
					const ref = this._activeMatTextures[s.slot] ?? null;
					const fallback = s.cube ? this._whiteCube() : s.fallback === 'normal' ? this._defaultNormalTex : this._defaultWhiteTex;
					const tex = (ref ? this._glTextures.get(ref.id) : null) ?? fallback;
					if (loc && tex) {
						gl.activeTexture(gl.TEXTURE0 + unit);
						gl.bindTexture(s.cube === '3d' ? gl.TEXTURE_3D : s.cube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, tex);
						gl.uniform1i(loc, unit);
						unit++;
					}
				}
			}

			for (let i = 0; i < 2; i++) {
				const loc = (i || desc.localProbes || desc.reflectionProbes) && this._loc(p, i ? 'u_lightData' : 'u_probeTex');
				if (!loc) continue;
				gl.activeTexture(gl.TEXTURE0 + unit);
				gl.bindTexture(gl.TEXTURE_2D, this._tablesGL[i]?.tex ?? this._tableGL(i, new Float32Array(0)));
				gl.uniform1i(loc, unit++);
			}
			const rLoc = desc.reflectionProbes && this._loc(p, 'u_reflTex');
			if (rLoc) {
				gl.activeTexture(gl.TEXTURE0 + unit);
				gl.bindTexture(gl.TEXTURE_2D_ARRAY, this._reflGL);
				gl.uniform1i(rLoc, unit++);
			}
			for (let i = 0, m = desc.lookupTextures ?? 0; m >> i; i++) {
				const loc = m & (1 << i) && this._loc(p, `u_lut${i}`);
				if (!loc) continue;
				const t = this.lookupTextures[i];
				gl.activeTexture(gl.TEXTURE0 + unit);
				gl.bindTexture(t?.descriptor.layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, (t && this._glTextures.get(t.id)) ?? null);
				gl.uniform1i(loc, unit++);
			}
			// The same depth texture on a second unit, with a sampler that turns its comparison off.
			dLoc = this._activeShadowMap && !desc.shadowPass && this._loc(p, 'u_shadowDepth');
			if (dLoc) {
				if (!this._rawDepthSampler) {
					const s = (this._rawDepthSampler = gl.createSampler());
					gl.samplerParameteri(s, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
					gl.samplerParameteri(s, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
					gl.samplerParameteri(s, gl.TEXTURE_COMPARE_MODE, gl.NONE);
				}
				gl.activeTexture(gl.TEXTURE0 + unit);
				gl.bindTexture(gl.TEXTURE_2D, this._glTextures.get(this._activeShadowMap!.id) ?? null);
				gl.bindSampler(unit, this._rawDepthSampler);
				gl.uniform1i(dLoc, unit);
			}
			// The sampler comes off after the draw, so the next one puts it back.
			this._stale = !!dLoc;
		}

		gl.drawElementsInstanced(desc.topology === 'line-list' ? gl.LINES : gl.TRIANGLES, indexCount, this._activeIndexType, 0, instanceCount);
		if (dLoc) gl.bindSampler(unit, null);
	}

	override endPass(): void {
		if (this._gl) this._gl.bindFramebuffer(this._gl.FRAMEBUFFER, null);
		super.endPass();
	}

	override async recoverFromDeviceLoss(): Promise<number> {
		this._glBuffers.clear();
		this._glTextures.clear();
		this._glPrograms.clear();
		this._whiteCubeGL = this._reflGL = null;
		this._rawDepthSampler = null;
		this._tablesGL = [];
		this._initInternalResources();
		for (const [id, d] of this._buffers) this._allocateGLBuffer(id, d);
		for (const [id, d] of this._textures) this._allocateGLTexture(id, d);
		for (const [id, d] of this._shaders) this._compileGLProgram(id, d);
		return super.recoverFromDeviceLoss();
	}

	override dispose(): void {
		if (typeof this.canvas.removeEventListener === 'function') {
			this.canvas.removeEventListener('webglcontextlost', this._onContextLost);
			this.canvas.removeEventListener('webglcontextrestored', this._onContextRestored);
		}
		if (this._gl) {
			for (const b of this._glBuffers.values()) this._gl.deleteBuffer(b);
			for (const t of this._glTextures.values()) this._gl.deleteTexture(t);
			for (const p of this._glPrograms.values()) this._gl.deleteProgram(p.program);
			if (this._shadowFBO) this._gl.deleteFramebuffer(this._shadowFBO);
			if (this._defaultWhiteTex) this._gl.deleteTexture(this._defaultWhiteTex);
			if (this._defaultNormalTex) this._gl.deleteTexture(this._defaultNormalTex);
			if (this._whiteCubeGL) this._gl.deleteTexture(this._whiteCubeGL);
			if (this._identityInstanceBuf) this._gl.deleteBuffer(this._identityInstanceBuf);
		}
		this._glBuffers.clear();
		this._glTextures.clear();
		this._glPrograms.clear();
		super.dispose();
	}
}
