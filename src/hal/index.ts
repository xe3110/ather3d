export type BackendKind = 'webgpu' | 'webgl2' | 'headless';

export interface BufferDescriptor {
	readonly label: string;
	readonly byteLength: number;
	readonly usage: 'vertex' | 'index' | 'uniform' | 'storage';
	readonly initialData?: ArrayBufferView;
}

export interface TextureDescriptor {
	readonly label: string;
	readonly width: number;
	readonly height: number;
	readonly format: 'rgba8unorm' | 'rgba8unorm-srgb' | 'rgba16float' | 'depth32float';
	readonly usage: 'sampled' | 'render-target' | 'shadow-map';
	readonly initialData?: ArrayBufferView;
	readonly magFilter?: 'nearest' | 'linear';
	readonly minFilter?: 'nearest' | 'linear';
	readonly wrapS?: 'repeat' | 'clamp-to-edge' | 'mirrored-repeat';
	readonly wrapT?: 'repeat' | 'clamp-to-edge' | 'mirrored-repeat';
	readonly generateMipmaps?: boolean;
}

export interface ShaderDescriptor {
	readonly label: string;
	readonly wgsl: string;
	readonly glslVertex: string;
	readonly glslFragment: string;
}

export interface PipelineDescriptor {
	readonly label: string;
	readonly shaderId: number;
	readonly cullMode: 'none' | 'back' | 'front';
	readonly depthWrite: boolean;
	readonly shadowPass: boolean;
	readonly alphaBlend?: boolean;
	readonly reverseZ?: boolean;
	readonly hasBaseColorTexture?: boolean;
	readonly hasMetallicRoughnessTexture?: boolean;
	readonly receiveShadows?: boolean;
}

export interface RenderPassDescriptor {
	readonly label: string;
	readonly kind: 'shadow' | 'main';
	readonly clearColor: [number, number, number, number];
	readonly depthTexture?: GPUTextureRef | null;
	readonly reverseZ?: boolean;
	/** Optional pixel viewport `[x, y, width, height]` (used for shadow-atlas tiles). */
	readonly viewport?: readonly [number, number, number, number];
	/** Whether to clear the depth attachment at pass start (default `true`; `false` preserves earlier atlas tiles). */
	readonly clearDepth?: boolean;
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
	setObjectUniforms(modelMatrix: Float32Array, normalMatrix: Float32Array): void;
	setMaterialUniforms(
		data: Float32Array,
		baseColorTex?: GPUTextureRef | null,
		mrTex?: GPUTextureRef | null,
	): void;
	bindGeometry(
		vertexBuffer: GPUBufferRef,
		indexBuffer: GPUBufferRef,
		indexFormat: 'uint16' | 'uint32',
		instanceBuffer?: GPUBufferRef | null,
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
	createView(): unknown;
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
}

export interface WebGL2BackendOptions {
	readonly gl?: WebGL2RenderingContext;
}

const GPU_BUF_COPY_DST = 0x0008;
const GPU_BUF_INDEX = 0x0010;
const GPU_BUF_VERTEX = 0x0020;
const GPU_BUF_UNIFORM = 0x0040;
const GPU_BUF_STORAGE = 0x0080;
const GPU_TEX_COPY_DST = 0x0002;
const GPU_TEX_BINDING = 0x0004;
const GPU_TEX_RENDER_ATTACHMENT = 0x0010;

const IDENTITY_MAT4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function align4(n: number): number {
	return Math.max(4, (n + 3) & ~3);
}

function bytesPerPixel(format: TextureDescriptor['format']): number {
	return format === 'rgba16float' ? 8 : 4;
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

/**
 * Deterministic headless backend implementing full descriptor retention and
 * device-loss replay for Node unit tests, SSR, and CI verification.
 */
export class HeadlessMockBackend implements GraphicsBackend {
	readonly kind: BackendKind = 'headless';
	readonly recordedPasses: RecordedPass[] = [];
	lastFrameUniforms: Float32Array | null = null;
	lastObjectModelMatrix: Float32Array | null = null;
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
		this._allocatedBytes += desc.width * desc.height * bytesPerPixel(desc.format);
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
		this._allocatedBytes = Math.max(0, this._allocatedBytes - existing.width * existing.height * bytesPerPixel(existing.format));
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

	setObjectUniforms(modelMatrix: Float32Array, _normalMatrix: Float32Array): void {
		this.lastObjectModelMatrix = new Float32Array(modelMatrix);
	}

	setMaterialUniforms(
		data: Float32Array,
		_baseColorTex?: GPUTextureRef | null,
		_mrTex?: GPUTextureRef | null,
	): void {
		this.lastMaterialUniforms = new Float32Array(data);
	}

	bindGeometry(
		_vertexBuffer: GPUBufferRef,
		_indexBuffer: GPUBufferRef,
		_indexFormat: 'uint16' | 'uint32',
		_instanceBuffer?: GPUBufferRef | null,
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
/** Exact byte size of `FrameUniforms` (`FRAME_LAYOUT.size * 4` = 372 * 4 = 1488 bytes). */
const FRAME_UBO_BYTES = 1488;
/** 256-byte-aligned slot stride for per-pass `FrameUniforms` slots in `_frameRing`. */
const FRAME_SLOT_BYTES = Math.ceil(FRAME_UBO_BYTES / UNIFORM_SLOT_BYTES) * UNIFORM_SLOT_BYTES;

/**
 * Growable uniform buffer holding one aligned slot per draw or pass. `queue.writeBuffer` runs
 * before any later-submitted command buffer, so draws/passes in one frame must each read their
 * own slot rather than share a single buffer. Buffers replaced on growth stay alive until reset.
 */
class UniformSlotRing {
	buffer: GPUBufferLike | null = null;
	private _capacity = 0;
	private _cursor = 0;
	private readonly _retired: GPUBufferLike[] = [];

	constructor(
		private readonly _label: string,
		private readonly _slotBytes = UNIFORM_SLOT_BYTES,
		private readonly _initialCapacity = 64,
	) {}

	/** Writes `data` into the next free slot and returns its buffer, byte offset, and whether the backing buffer changed. */
	write(device: GPUDeviceLike, data: ArrayBufferView): { buffer: GPUBufferLike; offset: number; reallocated: boolean } {
		let reallocated = false;
		if (!this.buffer || this._cursor >= this._capacity) {
			if (this.buffer) this._retired.push(this.buffer);
			this._capacity = Math.max(this._initialCapacity, this._capacity * 2);
			this.buffer = device.createBuffer({
				label: this._label,
				size: this._capacity * this._slotBytes,
				usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST,
			});
			reallocated = true;
		}
		const offset = this._cursor++ * this._slotBytes;
		device.queue.writeBuffer(this.buffer, offset, data);
		return { buffer: this.buffer, offset, reallocated };
	}

	/** Call after the pass/frame using these slots has been submitted. */
	reset(): void {
		this._cursor = 0;
		for (const b of this._retired) b.destroy();
		this._retired.length = 0;
	}

	/** Forgets all buffers (e.g. after device loss) without destroying them. */
	drop(): void {
		this.buffer = null;
		this._capacity = 0;
		this._cursor = 0;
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
	private _defaultSampler: unknown = null;
	private _shadowSampler: unknown = null;
	private readonly _frameRing = new UniformSlotRing('ather3d:frameUniforms', FRAME_SLOT_BYTES, 16);
	private _frameSlot: { buffer: GPUBufferLike; offset: number } | null = null;
	private _activePassKind: 'shadow' | 'main' | null = null;
	private readonly _objRing = new UniformSlotRing('ather3d:objUniforms');
	private readonly _matRing = new UniformSlotRing('ather3d:matUniforms');
	private _objSlot: { buffer: GPUBufferLike; offset: number } | null = null;
	private _matSlot: { buffer: GPUBufferLike; offset: number } | null = null;
	private _identityInstanceBuf: GPUBufferLike | null = null;

	private readonly _gpuBuffers = new Map<number, GPUBufferLike>();
	private readonly _gpuTextures = new Map<number, GPUTextureLike>();
	private readonly _gpuTextureViews = new Map<number, unknown>();
	private readonly _gpuTextureMips = new Map<number, number>();
	private readonly _samplerCache = new Map<string, unknown>();
	private readonly _frameBindGroups = new Map<string, unknown>();
	private readonly _gpuShaders = new Map<number, unknown>();
	private readonly _gpuPipelines = new Map<number, GPURenderPipelineLike>();

	private _encoder: GPUCommandEncoderLike | null = null;
	private _pass: GPURenderPassEncoderLike | null = null;
	private _activePipeline: GPUPipelineRef | null = null;
	private _activeShadowMap: GPUTextureRef | null = null;
	private _activeBaseTex: GPUTextureRef | null = null;
	private _activeMRTex: GPUTextureRef | null = null;
	private readonly _objStaging = new Float32Array(32);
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
				requestAdapter(): Promise<{ requestDevice(): Promise<GPUDeviceLike> } | null>;
				getPreferredCanvasFormat(): string;
			} }).gpu : undefined);
			if (!navGpu) {
				throw new Error('ather3d: WebGPU is unavailable; explicitly construct WebGL2Backend instead.');
			}
			const adapter = await navGpu.requestAdapter();
			if (!adapter) throw new Error('ather3d: Failed to acquire WebGPU adapter.');
			this._device = await adapter.requestDevice();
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
		this._frameRing.drop();
		this._frameSlot = null;
		this._objRing.drop();
		this._matRing.drop();
		this._objSlot = null;
		this._matSlot = null;
		this._identityInstanceBuf = device.createBuffer({ label: 'ather3d:identityInst', size: 64, usage: GPU_BUF_VERTEX | GPU_BUF_COPY_DST });
		device.queue.writeBuffer(this._identityInstanceBuf, 0, IDENTITY_MAT4);

		this._defaultWhiteTex = device.createTexture({
			label: 'ather3d:white1x1',
			size: { width: 1, height: 1 },
			format: 'rgba8unorm',
			usage: GPU_TEX_BINDING | GPU_TEX_COPY_DST,
		});
		device.queue.writeTexture({ texture: this._defaultWhiteTex }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, { width: 1, height: 1 });
		this._defaultWhiteView = this._defaultWhiteTex.createView();
		this._defaultSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
		this._shadowSampler = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
		this._depthTex = null;
		this._depthW = 0;
		this._depthH = 0;
		this._ensureDepthTexture();
	}

	private _getSamplerForTexture(ref: GPUTextureRef | null): unknown {
		if (!ref || !this._device) return this._defaultSampler;
		const d = ref.descriptor;
		const mag = d.magFilter ?? 'linear';
		const min = d.minFilter ?? 'linear';
		const wrapS = d.wrapS ?? 'repeat';
		const wrapT = d.wrapT ?? 'repeat';
		const mip = d.generateMipmaps ? 'linear' : 'nearest';
		const key = `${mag}|${min}|${mip}|${wrapS}|${wrapT}`;
		let sampler = this._samplerCache.get(key);
		if (!sampler) {
			sampler = this._device.createSampler({
				magFilter: mag,
				minFilter: min,
				mipmapFilter: mip,
				addressModeU: wrapS,
				addressModeV: wrapT,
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
			desc.usage === 'vertex' ? GPU_BUF_VERTEX :
			desc.usage === 'index' ? GPU_BUF_INDEX :
			desc.usage === 'uniform' ? GPU_BUF_UNIFORM : GPU_BUF_STORAGE;
		const buf = device.createBuffer({ label: desc.label, size: align4(desc.byteLength), usage: usageBit | GPU_BUF_COPY_DST });
		if (desc.initialData) device.queue.writeBuffer(buf, 0, desc.initialData);
		this._gpuBuffers.set(id, buf);
	}

	private _uploadTextureWithMips(
		tex: GPUTextureLike,
		format: TextureDescriptor['format'],
		data: ArrayBufferView,
		w: number,
		h: number,
		mipLevelCount: number,
	): void {
		const device = this._device;
		if (!device) return;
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
		const isRgba8 = desc.format === 'rgba8unorm' || desc.format === 'rgba8unorm-srgb';
		const mipLevelCount = desc.generateMipmaps && isRgba8 ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
		const usage =
			desc.usage === 'shadow-map' ? (GPU_TEX_RENDER_ATTACHMENT | GPU_TEX_BINDING) :
			desc.usage === 'render-target' ? (GPU_TEX_RENDER_ATTACHMENT | GPU_TEX_BINDING | GPU_TEX_COPY_DST) :
			(GPU_TEX_BINDING | GPU_TEX_COPY_DST);
		const tex = device.createTexture({
			label: desc.label,
			size: { width: w, height: h },
			mipLevelCount,
			format: desc.format,
			usage,
		});
		if (desc.initialData) {
			this._uploadTextureWithMips(tex, desc.format, desc.initialData, w, h, mipLevelCount);
		}
		this._gpuTextures.set(id, tex);
		this._gpuTextureViews.set(id, tex.createView());
		this._gpuTextureMips.set(id, mipLevelCount);
	}

	private _allocateGPUPipeline(id: number, desc: PipelineDescriptor): void {
		const device = this._device;
		const module = this._gpuShaders.get(desc.shaderId);
		if (!device || !module) return;

		const instanceLayout = {
			arrayStride: 64,
			stepMode: 'instance',
			attributes: [
				{ shaderLocation: 3, offset: 0, format: 'float32x4' },
				{ shaderLocation: 4, offset: 16, format: 'float32x4' },
				{ shaderLocation: 5, offset: 32, format: 'float32x4' },
				{ shaderLocation: 6, offset: 48, format: 'float32x4' },
			],
		};

		const vertexLayout = {
			arrayStride: 32,
			stepMode: 'vertex',
			attributes: [
				{ shaderLocation: 0, offset: 0, format: 'float32x3' },
				{ shaderLocation: 1, offset: 12, format: 'float32x3' },
				{ shaderLocation: 2, offset: 24, format: 'float32x2' },
			],
		};

		const pipeline = device.createRenderPipeline({
			label: desc.label,
			layout: 'auto',
			vertex: {
				module,
				entryPoint: desc.shadowPass ? 'vs_shadow' : 'vs_main',
				buffers: [vertexLayout, instanceLayout],
			},
			...(desc.shadowPass
				? {}
				: {
						fragment: {
							module,
							entryPoint: 'fs_main',
							targets: [
								{
									format: this._format,
									...(desc.alphaBlend
										? {
												blend: {
													color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
													alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
												},
											}
										: {}),
								},
							],
						},
					}),
			primitive: { topology: 'triangle-list', cullMode: desc.cullMode },
			depthStencil: {
				format: 'depth32float',
				depthWriteEnabled: desc.depthWrite,
				depthCompare: desc.shadowPass ? 'less' : (desc.reverseZ ? 'greater' : 'less'),
			},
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
		if (buf && this._device) this._device.queue.writeBuffer(buf, offsetBytes, data);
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
			this._uploadTextureWithMips(tex, ref.descriptor.format, data, width, height, mips);
		}
	}

	override destroyTexture(ref: GPUTextureRef): void {
		this._gpuTextures.get(ref.id)?.destroy();
		this._gpuTextures.delete(ref.id);
		this._gpuTextureViews.delete(ref.id);
		this._gpuTextureMips.delete(ref.id);
		this._frameBindGroups.clear();
		super.destroyTexture(ref);
	}

	override createShader(desc: ShaderDescriptor): number {
		const id = super.createShader(desc);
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
		this._frameBindGroups.clear();
		super.destroyPipeline(ref);
	}

	override beginPass(desc: RenderPassDescriptor): void {
		super.beginPass(desc);
		if (!this._device || !this._context) return;
		this._ensureDepthTexture();
		this._encoder = this._device.createCommandEncoder({ label: desc.label });

		this._activePassKind = desc.kind;
		if (desc.kind === 'shadow') {
			const shadowTex = desc.depthTexture ? this._gpuTextures.get(desc.depthTexture.id) : this._depthTex;
			this._pass = this._encoder.beginRenderPass({
				label: desc.label,
				colorAttachments: [],
				depthStencilAttachment: {
					view: shadowTex?.createView(),
					depthClearValue: 1.0,
					depthLoadOp: desc.clearDepth === false ? 'load' : 'clear',
					depthStoreOp: 'store',
				},
			});
			if (desc.viewport && typeof this._pass.setViewport === 'function') {
				this._pass.setViewport(desc.viewport[0], desc.viewport[1], desc.viewport[2], desc.viewport[3], 0, 1);
			}
		} else {
			const colorView = this._context.getCurrentTexture().createView();
			this._pass = this._encoder.beginRenderPass({
				label: desc.label,
				colorAttachments: [
					{
						view: colorView,
						clearValue: { r: desc.clearColor[0], g: desc.clearColor[1], b: desc.clearColor[2], a: desc.clearColor[3] },
						loadOp: 'clear',
						storeOp: 'store',
					},
				],
				depthStencilAttachment: {
					view: this._depthTex?.createView(),
					depthClearValue: desc.reverseZ ? 0.0 : 1.0,
					depthLoadOp: 'clear',
					depthStoreOp: 'store',
				},
			});
		}
	}

	override bindPipeline(pipeline: GPUPipelineRef): void {
		super.bindPipeline(pipeline);
		this._activePipeline = pipeline;
		const gpuPipe = this._gpuPipelines.get(pipeline.id);
		if (this._pass && gpuPipe) this._pass.setPipeline(gpuPipe);
	}

	override setFrameUniforms(data: Float32Array, shadowMap?: GPUTextureRef | null): void {
		super.setFrameUniforms(data, shadowMap);
		this._activeShadowMap = shadowMap ?? null;
		if (this._device) {
			const slot = this._frameRing.write(this._device, data);
			if (slot.reallocated) this._frameBindGroups.clear();
			this._frameSlot = slot;
		}
	}

	override setObjectUniforms(modelMatrix: Float32Array, normalMatrix: Float32Array): void {
		super.setObjectUniforms(modelMatrix, normalMatrix);
		if (this._device) {
			this._objStaging.set(modelMatrix, 0);
			this._objStaging.set(normalMatrix, 16);
			this._objSlot = this._objRing.write(this._device, this._objStaging);
		}
	}

	override setMaterialUniforms(
		data: Float32Array,
		baseColorTex?: GPUTextureRef | null,
		mrTex?: GPUTextureRef | null,
	): void {
		super.setMaterialUniforms(data, baseColorTex, mrTex);
		this._activeBaseTex = baseColorTex ?? null;
		this._activeMRTex = mrTex ?? null;
		if (this._device) {
			this._matSlot = this._matRing.write(this._device, data);
		}
	}

	override bindGeometry(
		vertexBuffer: GPUBufferRef,
		indexBuffer: GPUBufferRef,
		indexFormat: 'uint16' | 'uint32',
		instanceBuffer?: GPUBufferRef | null,
	): void {
		super.bindGeometry(vertexBuffer, indexBuffer, indexFormat, instanceBuffer);
		if (!this._pass) return;
		const vBuf = this._gpuBuffers.get(vertexBuffer.id);
		const iBuf = this._gpuBuffers.get(indexBuffer.id);
		const instBuf = instanceBuffer ? this._gpuBuffers.get(instanceBuffer.id) : this._identityInstanceBuf;
		if (vBuf) this._pass.setVertexBuffer(0, vBuf);
		if (instBuf) this._pass.setVertexBuffer(1, instBuf);
		if (iBuf) this._pass.setIndexBuffer(iBuf, indexFormat);
	}

	override drawIndexed(indexCount: number, instanceCount = 1): void {
		super.drawIndexed(indexCount, instanceCount);
		if (!this._pass || !this._device || !this._activePipeline) return;
		const gpuPipe = this._gpuPipelines.get(this._activePipeline.id);
		if (!gpuPipe) return;
		const desc = this._activePipeline.descriptor;

		// Bind group 0: per-pass frame uniforms (+ shadow atlas on main shadow-receiving passes), cached per (pipeline, shadowMap, slotOffset)
		if (!this._frameSlot) return;
		const shadowId = !desc.shadowPass && desc.receiveShadows !== false && this._activeShadowMap ? this._activeShadowMap.id : 0;
		const g0Key = `${this._activePipeline.id}|${shadowId}|${this._frameSlot.offset}`;
		let g0 = this._frameBindGroups.get(g0Key);
		if (!g0) {
			const g0Entries: Array<{ binding: number; resource: unknown }> = [
				{ binding: 0, resource: { buffer: this._frameSlot.buffer, offset: this._frameSlot.offset, size: FRAME_UBO_BYTES } },
			];
			if (shadowId !== 0) {
				const sView = this._gpuTextureViews.get(shadowId);
				if (sView) {
					g0Entries.push({ binding: 1, resource: sView });
					g0Entries.push({ binding: 2, resource: this._shadowSampler });
				}
			}
			g0 = this._device.createBindGroup({ layout: gpuPipe.getBindGroupLayout(0), entries: g0Entries });
			this._frameBindGroups.set(g0Key, g0);
		}
		this._pass.setBindGroup(0, g0);

		// Bind group 1: material uniforms (128 B std140/WGSL) + textures with per-texture cached views & samplers
		if (!desc.shadowPass) {
			if (!this._matSlot) return;
			const g1Entries: Array<{ binding: number; resource: unknown }> = [
				{ binding: 0, resource: { buffer: this._matSlot.buffer, offset: this._matSlot.offset, size: 128 } },
			];
			if (desc.hasBaseColorTexture) {
				const view = (this._activeBaseTex ? this._gpuTextureViews.get(this._activeBaseTex.id) : null) ?? this._defaultWhiteView;
				g1Entries.push({ binding: 1, resource: view });
				g1Entries.push({ binding: 2, resource: this._getSamplerForTexture(this._activeBaseTex) });
			}
			if (desc.hasMetallicRoughnessTexture) {
				const view = (this._activeMRTex ? this._gpuTextureViews.get(this._activeMRTex.id) : null) ?? this._defaultWhiteView;
				g1Entries.push({ binding: 3, resource: view });
				g1Entries.push({ binding: 4, resource: this._getSamplerForTexture(this._activeMRTex) });
			}
			this._pass.setBindGroup(1, this._device.createBindGroup({ layout: gpuPipe.getBindGroupLayout(1), entries: g1Entries }));
		}

		// Bind group 2: per-object modelMatrix + normalMatrix
		if (!this._objSlot) return;
		this._pass.setBindGroup(
			2,
			this._device.createBindGroup({
				layout: gpuPipe.getBindGroupLayout(2),
				entries: [{ binding: 0, resource: { buffer: this._objSlot.buffer, offset: this._objSlot.offset, size: 128 } }],
			}),
		);

		this._pass.drawIndexed(indexCount, instanceCount);
	}

	override endPass(): void {
		if (this._pass && this._encoder && this._device) {
			this._pass.end();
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
				requestAdapter(): Promise<{ requestDevice(): Promise<GPUDeviceLike> } | null>;
			} }).gpu : undefined);
			if (navGpu) {
				const adapter = await navGpu.requestAdapter();
				if (!adapter) throw new Error('ather3d: Failed to re-acquire WebGPU adapter after device loss.');
				this._device = await adapter.requestDevice();
			}
		}

		this._gpuBuffers.clear();
		this._gpuTextures.clear();
		this._gpuTextureViews.clear();
		this._gpuTextureMips.clear();
		this._samplerCache.clear();
		this._frameBindGroups.clear();
		this._gpuShaders.clear();
		this._gpuPipelines.clear();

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
		this._frameRing.destroy();
		this._objRing.destroy();
		this._matRing.destroy();
		this._identityInstanceBuf?.destroy();
		this._gpuBuffers.clear();
		this._gpuTextures.clear();
		this._gpuTextureViews.clear();
		this._gpuTextureMips.clear();
		this._samplerCache.clear();
		this._frameBindGroups.clear();
		this._gpuShaders.clear();
		this._gpuPipelines.clear();
		super.dispose();
	}
}

interface GLProgramEntry {
	readonly program: WebGLProgram;
	readonly locations: Map<string, WebGLUniformLocation | null>;
}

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
	private _identityInstanceBuf: WebGLBuffer | null = null;

	private readonly _glBuffers = new Map<number, WebGLBuffer>();
	private readonly _glTextures = new Map<number, WebGLTexture>();
	private readonly _glPrograms = new Map<number, GLProgramEntry>();

	private _activeProgram: GLProgramEntry | null = null;
	private _activePipeline: GPUPipelineRef | null = null;
	private _activeIndexType = 0x1403; // UNSIGNED_SHORT
	private _activeShadowMap: GPUTextureRef | null = null;
	private _activeBaseTex: GPUTextureRef | null = null;
	private _activeMRTex: GPUTextureRef | null = null;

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
			(this.canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true }) as WebGL2RenderingContext | null);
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

	private _initInternalResources(): void {
		const gl = this._gl;
		if (!gl) return;
		this._shadowFBO = gl.createFramebuffer();
		this._identityInstanceBuf = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, this._identityInstanceBuf);
		gl.bufferData(gl.ARRAY_BUFFER, IDENTITY_MAT4, gl.STATIC_DRAW);

		this._defaultWhiteTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this._defaultWhiteTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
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
		gl.bindTexture(gl.TEXTURE_2D, tex);

		const wrap = (w?: TextureDescriptor['wrapS']): number =>
			w === 'clamp-to-edge' ? gl.CLAMP_TO_EDGE : w === 'mirrored-repeat' ? gl.MIRRORED_REPEAT : gl.REPEAT;
		const mag = desc.magFilter === 'nearest' ? gl.NEAREST : gl.LINEAR;
		const min = desc.generateMipmaps ? gl.LINEAR_MIPMAP_LINEAR : desc.minFilter === 'nearest' ? gl.NEAREST : gl.LINEAR;

		if (desc.format === 'depth32float') {
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, desc.width, desc.height, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		} else {
			const internalFmt = desc.format === 'rgba8unorm-srgb' ? gl.SRGB8_ALPHA8 : desc.format === 'rgba16float' ? gl.RGBA16F : gl.RGBA8;
			const srcType =
				desc.format === 'rgba16float'
					? (desc.initialData instanceof Float32Array ? gl.FLOAT : gl.HALF_FLOAT)
					: gl.UNSIGNED_BYTE;
			gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, desc.width, desc.height, 0, gl.RGBA, srcType, desc.initialData ?? null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap(desc.wrapS));
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap(desc.wrapT));
			if (desc.generateMipmaps && desc.initialData) gl.generateMipmap(gl.TEXTURE_2D);
		}
		this._glTextures.set(id, tex);
	}

	private _compileGLProgram(id: number, desc: ShaderDescriptor): void {
		const gl = this._gl;
		if (!gl) return;
		const compile = (type: number, src: string): WebGLShader => {
			const sh = gl.createShader(type);
			if (!sh) throw new Error(`ather3d/webgl2: failed to create shader "${desc.label}"`);
			gl.shaderSource(sh, src);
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
		if (buf && this._gl) this._gl.deleteBuffer(buf);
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
		const srcType =
			ref.descriptor.format === 'rgba16float'
				? (data instanceof Float32Array ? gl.FLOAT : gl.HALF_FLOAT)
				: gl.UNSIGNED_BYTE;
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, srcType, data);
		if (ref.descriptor.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D);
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
		const gl = this._gl;
		if (!gl) return;
		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LEQUAL);
		gl.depthMask(true);

		if (desc.kind === 'shadow' && desc.depthTexture) {
			const shadowTex = this._glTextures.get(desc.depthTexture.id) ?? null;
			gl.bindFramebuffer(gl.FRAMEBUFFER, this._shadowFBO);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
			const w = desc.depthTexture.descriptor.width;
			const h = desc.depthTexture.descriptor.height;
			gl.colorMask(false, false, false, false);
			if (desc.clearDepth !== false) {
				gl.viewport(0, 0, w, h);
				gl.clearDepth(1.0);
				gl.clear(gl.DEPTH_BUFFER_BIT);
			}
			if (desc.viewport) {
				gl.viewport(desc.viewport[0], desc.viewport[1], desc.viewport[2], desc.viewport[3]);
			} else {
				gl.viewport(0, 0, w, h);
			}
		} else {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.colorMask(true, true, true, true);
			gl.viewport(0, 0, Math.max(1, this.canvas.width || 1), Math.max(1, this.canvas.height || 1));
			gl.clearColor(desc.clearColor[0], desc.clearColor[1], desc.clearColor[2], desc.clearColor[3]);
			gl.clearDepth(1.0);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		}
	}

	override bindPipeline(pipeline: GPUPipelineRef): void {
		super.bindPipeline(pipeline);
		this._activePipeline = pipeline;
		const gl = this._gl;
		const prog = this._glPrograms.get(pipeline.descriptor.shaderId);
		if (!gl || !prog) return;
		this._activeProgram = prog;
		gl.useProgram(prog.program);
		gl.depthMask(pipeline.descriptor.depthWrite);

		if (pipeline.descriptor.cullMode === 'none') {
			gl.disable(gl.CULL_FACE);
		} else {
			gl.enable(gl.CULL_FACE);
			gl.cullFace(pipeline.descriptor.cullMode === 'front' ? gl.FRONT : gl.BACK);
		}

		if (pipeline.descriptor.alphaBlend) {
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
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
		const lights = this._loc(p, 'u_lights');
		if (lights && data.length >= 180) gl.uniform4fv(lights, data.subarray(52, 180));
		const sm = this._loc(p, 'u_shadowMatrices');
		if (sm && data.length >= 308) gl.uniformMatrix4fv(sm, false, data.subarray(180, 308));
		const sr = this._loc(p, 'u_shadowRects');
		if (sr && data.length >= 340) gl.uniform4fv(sr, data.subarray(308, 340));
		const sme = this._loc(p, 'u_shadowMeta');
		if (sme && data.length >= 372) gl.uniform4fv(sme, data.subarray(340, 372));
	}

	override setFrameUniforms(data: Float32Array, shadowMap?: GPUTextureRef | null): void {
		super.setFrameUniforms(data, shadowMap);
		this._activeShadowMap = shadowMap ?? null;
		this._uploadFrameUniformsGL(data);
	}

	override setObjectUniforms(modelMatrix: Float32Array, normalMatrix: Float32Array): void {
		super.setObjectUniforms(modelMatrix, normalMatrix);
		const gl = this._gl;
		const p = this._activeProgram;
		if (!gl || !p) return;
		const mm = this._loc(p, 'u_modelMatrix');
		if (mm) gl.uniformMatrix4fv(mm, false, modelMatrix);
		const nm = this._loc(p, 'u_normalMatrix');
		if (nm) gl.uniformMatrix4fv(nm, false, normalMatrix);
	}

	override setMaterialUniforms(
		data: Float32Array,
		baseColorTex?: GPUTextureRef | null,
		mrTex?: GPUTextureRef | null,
	): void {
		super.setMaterialUniforms(data, baseColorTex, mrTex);
		this._activeBaseTex = baseColorTex ?? null;
		this._activeMRTex = mrTex ?? null;
		const gl = this._gl;
		const p = this._activeProgram;
		if (!gl || !p) return;
		const bc = this._loc(p, 'u_baseColor');
		if (bc) gl.uniform4f(bc, data[0] ?? 1, data[1] ?? 1, data[2] ?? 1, data[3] ?? 1);
		const met = this._loc(p, 'u_metallic');
		if (met) gl.uniform1f(met, data[4] ?? 0);
		const rgh = this._loc(p, 'u_roughness');
		if (rgh) gl.uniform1f(rgh, data[5] ?? 0.5);
		const ior = this._loc(p, 'u_ior');
		if (ior) gl.uniform1f(ior, data[6] ?? 1.5);
		const tr = this._loc(p, 'u_transmission');
		if (tr) gl.uniform1f(tr, data[7] ?? 0);
		const em = this._loc(p, 'u_emissive');
		if (em) gl.uniform3f(em, data[8] ?? 0, data[9] ?? 0, data[10] ?? 0);
		const ac = this._loc(p, 'u_alphaCutoff');
		if (ac) gl.uniform1f(ac, data[11] ?? 0.5);
		const sp = this._loc(p, 'u_specularColor');
		if (sp) gl.uniform3f(sp, data[12] ?? 1, data[13] ?? 1, data[14] ?? 1);
		const sh = this._loc(p, 'u_shininess');
		if (sh) gl.uniform1f(sh, data[15] ?? 32);
		const shc = this._loc(p, 'u_sheenColor');
		if (shc) gl.uniform3f(shc, data[16] ?? 1, data[17] ?? 1, data[18] ?? 1);
		const shn = this._loc(p, 'u_sheen');
		if (shn) gl.uniform1f(shn, data[19] ?? 0);
		const cc = this._loc(p, 'u_clearcoat');
		if (cc) gl.uniform1f(cc, data[20] ?? 0);
		const ccr = this._loc(p, 'u_clearcoatRoughness');
		if (ccr) gl.uniform1f(ccr, data[21] ?? 0.1);
		const shr = this._loc(p, 'u_sheenRoughness');
		if (shr) gl.uniform1f(shr, data[22] ?? 0.5);
		const iri = this._loc(p, 'u_iridescence');
		if (iri) gl.uniform1f(iri, data[23] ?? 0);
		const ts = this._loc(p, 'u_toonSteps');
		if (ts) gl.uniform1f(ts, data[24] ?? 4);
		const rim = this._loc(p, 'u_rimStrength');
		if (rim) gl.uniform1f(rim, data[25] ?? 0);
		const irior = this._loc(p, 'u_iridescenceIOR');
		if (irior) gl.uniform1f(irior, data[26] ?? 1.3);
		const c0 = this._loc(p, 'u_custom0');
		if (c0) gl.uniform4f(c0, data[28] ?? 0, data[29] ?? 0, data[30] ?? 0, data[31] ?? 0);
	}

	override bindGeometry(
		vertexBuffer: GPUBufferRef,
		indexBuffer: GPUBufferRef,
		indexFormat: 'uint16' | 'uint32',
		instanceBuffer?: GPUBufferRef | null,
	): void {
		super.bindGeometry(vertexBuffer, indexBuffer, indexFormat, instanceBuffer);
		const gl = this._gl;
		if (!gl) return;
		const vBuf = this._glBuffers.get(vertexBuffer.id);
		const iBuf = this._glBuffers.get(indexBuffer.id);
		if (vBuf) {
			gl.bindBuffer(gl.ARRAY_BUFFER, vBuf);
			gl.enableVertexAttribArray(0);
			gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
			gl.vertexAttribDivisor(0, 0);
			gl.enableVertexAttribArray(1);
			gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
			gl.vertexAttribDivisor(1, 0);
			gl.enableVertexAttribArray(2);
			gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
			gl.vertexAttribDivisor(2, 0);
		}
		const instBuf = instanceBuffer ? this._glBuffers.get(instanceBuffer.id) : this._identityInstanceBuf;
		if (instBuf) {
			gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
			// Always per-instance: the 64-byte identity buffer holds exactly one mat4 for a single
			// instance, so a per-vertex divisor (0) would read past it for every vertex.
			for (let col = 0; col < 4; col++) {
				const loc = 3 + col;
				gl.enableVertexAttribArray(loc);
				gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 64, col * 16);
				gl.vertexAttribDivisor(loc, 1);
			}
		}
		if (iBuf) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iBuf);
		this._activeIndexType = indexFormat === 'uint32' ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
	}

	override drawIndexed(indexCount: number, instanceCount = 1): void {
		super.drawIndexed(indexCount, instanceCount);
		const gl = this._gl;
		const p = this._activeProgram;
		if (!gl || !p || !this._activePipeline) return;
		const desc = this._activePipeline.descriptor;

		if (!desc.shadowPass) {
			if (this._activeShadowMap) {
				const sLoc = this._loc(p, 'u_shadowMap');
				const sTex = this._glTextures.get(this._activeShadowMap.id);
				if (sLoc && sTex) {
					gl.activeTexture(gl.TEXTURE0);
					gl.bindTexture(gl.TEXTURE_2D, sTex);
					gl.uniform1i(sLoc, 0);
				}
			}
			if (desc.hasBaseColorTexture) {
				const bLoc = this._loc(p, 'u_baseColorTex');
				const bTex = (this._activeBaseTex ? this._glTextures.get(this._activeBaseTex.id) : null) ?? this._defaultWhiteTex;
				if (bLoc && bTex) {
					gl.activeTexture(gl.TEXTURE1);
					gl.bindTexture(gl.TEXTURE_2D, bTex);
					gl.uniform1i(bLoc, 1);
				}
			}
			if (desc.hasMetallicRoughnessTexture) {
				const mLoc = this._loc(p, 'u_mrTex');
				const mTex = (this._activeMRTex ? this._glTextures.get(this._activeMRTex.id) : null) ?? this._defaultWhiteTex;
				if (mLoc && mTex) {
					gl.activeTexture(gl.TEXTURE2);
					gl.bindTexture(gl.TEXTURE_2D, mTex);
					gl.uniform1i(mLoc, 2);
				}
			}
		}

		gl.drawElementsInstanced(gl.TRIANGLES, indexCount, this._activeIndexType, 0, instanceCount);
	}

	override endPass(): void {
		if (this._gl) this._gl.bindFramebuffer(this._gl.FRAMEBUFFER, null);
		super.endPass();
	}

	override async recoverFromDeviceLoss(): Promise<number> {
		this._glBuffers.clear();
		this._glTextures.clear();
		this._glPrograms.clear();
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
			if (this._identityInstanceBuf) this._gl.deleteBuffer(this._identityInstanceBuf);
		}
		this._glBuffers.clear();
		this._glTextures.clear();
		this._glPrograms.clear();
		super.dispose();
	}
}
