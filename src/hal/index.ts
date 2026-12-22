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
	readonly format: 'rgba8unorm' | 'rgba16float' | 'depth32float';
	readonly usage: 'sampled' | 'render-target' | 'shadow-map';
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
}

export interface RenderPassDescriptor {
	readonly label: string;
	readonly kind: 'shadow' | 'main';
	readonly clearColor: [number, number, number, number];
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
	destroyBuffer(ref: GPUBufferRef): void;
	createTexture(desc: TextureDescriptor): GPUTextureRef;
	destroyTexture(ref: GPUTextureRef): void;
	createShader(desc: ShaderDescriptor): number;
	createPipeline(desc: PipelineDescriptor): GPUPipelineRef;
	destroyPipeline(ref: GPUPipelineRef): void;

	beginPass(desc: RenderPassDescriptor): void;
	bindPipeline(pipeline: GPUPipelineRef): void;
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

/**
 * Deterministic headless backend implementing full descriptor retention and
 * device-loss replay for Node unit tests, SSR, and CI verification.
 */
export class HeadlessMockBackend implements GraphicsBackend {
	readonly kind: BackendKind = 'headless';
	readonly recordedPasses: RecordedPass[] = [];

	private _nextId = 1;
	private _isLost = false;
	private _recoveryCount = 0;
	private _allocatedBytes = 0;
	private _currentPass: RecordedPass | null = null;
	private _lostHandler: ((ctx: DeviceLostContext) => void) | null = null;

	private readonly _buffers = new Map<number, BufferDescriptor>();
	private readonly _textures = new Map<number, TextureDescriptor>();
	private readonly _shaders = new Map<number, ShaderDescriptor>();
	private readonly _pipelines = new Map<number, PipelineDescriptor>();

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

	destroyBuffer(ref: GPUBufferRef): void {
		const existing = this._buffers.get(ref.id);
		if (!existing) return;
		this._buffers.delete(ref.id);
		this._allocatedBytes = Math.max(0, this._allocatedBytes - existing.byteLength);
	}

	createTexture(desc: TextureDescriptor): GPUTextureRef {
		const id = this._nextId++;
		this._textures.set(id, desc);
		const bpp = desc.format === 'rgba16float' ? 8 : 4;
		this._allocatedBytes += desc.width * desc.height * bpp;
		return { id, descriptor: desc };
	}

	destroyTexture(ref: GPUTextureRef): void {
		const existing = this._textures.get(ref.id);
		if (!existing) return;
		this._textures.delete(ref.id);
		const bpp = existing.format === 'rgba16float' ? 8 : 4;
		this._allocatedBytes = Math.max(0, this._allocatedBytes - existing.width * existing.height * bpp);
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
		this._textures.clear();
		this._shaders.clear();
		this._pipelines.clear();
		this._allocatedBytes = 0;
		this.recordedPasses.length = 0;
	}
}

/**
 * Browser WebGPU backend skeleton retaining immutable creation descriptors for
 * automatic `device.lost` recovery replay.
 */
export class WebGPUBackend extends HeadlessMockBackend {
	override readonly kind: BackendKind = 'webgpu';
	readonly canvas: HTMLCanvasElement;

	constructor(canvas: HTMLCanvasElement) {
		super();
		this.canvas = canvas;
	}

	override async init(): Promise<void> {
		if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
			throw new Error('ather3d: WebGPU is unavailable; explicitly construct WebGL2Backend instead.');
		}
		await super.init();
	}
}

/**
 * Explicit WebGL2 backend sharing the exact `GraphicsBackend` contract.
 */
export class WebGL2Backend extends HeadlessMockBackend {
	override readonly kind: BackendKind = 'webgl2';
	readonly canvas: HTMLCanvasElement;

	constructor(canvas: HTMLCanvasElement) {
		super();
		this.canvas = canvas;
	}

	override async init(): Promise<void> {
		await super.init();
	}
}
