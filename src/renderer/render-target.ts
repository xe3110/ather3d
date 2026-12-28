// Offscreen render targets: a scene drawn into a texture that materials can sample (mirrors, portals, screens) or
// that post-processing reads. Tree-shaken out of apps that never create one.
import type { ResourceHandle, SceneGraph, SceneNode, TextureData, TextureFilter, TextureWrap } from '../core/index.ts';
import type { GPUTextureRef } from '../hal/index.ts';
import type { Mat4 } from '../math/index.ts';
import { registerHdrOutput } from '../shading/index.ts';
import { adoptTexture, readoptTexture, type FrameStats, type Renderer } from './index.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface RenderTargetOptions {
	readonly width: number;
	readonly height: number;
	/**
	 * `'rgba8unorm'` (default): tone-mapped color in an sRGB texture, which materials sample as any color texture.
	 * `'rgba16float'`: linear HDR, for post-processing (8-bit where the backend can't render to float textures).
	 */
	readonly format?: 'rgba8unorm' | 'rgba16float';
	/** A depth buffer, for drawing 3D scenes (default `true`). */
	readonly depth?: boolean;
	readonly label?: string;
	readonly magFilter?: TextureFilter;
	readonly minFilter?: TextureFilter;
	readonly wrapS?: TextureWrap;
	readonly wrapT?: TextureWrap;
}

/** An offscreen color texture with an optional depth buffer. Implements `Symbol.dispose` (`using`). */
export interface RenderTarget extends Disposable {
	readonly width: number;
	readonly height: number;
	readonly format: 'rgba8unorm' | 'rgba16float';
	/** The color texture, for materials. The same handle for the target's whole life, also across `resize()`. */
	readonly texture: ResourceHandle<TextureData>;
	/** The color texture on the GPU (it changes on `resize()`). */
	readonly gpuTexture: GPUTextureRef;
	/** The depth texture (`null` with `depth: false`). */
	readonly depthTexture: GPUTextureRef | null;
	/** Reallocates the textures at a new size; materials using `texture` see the new ones. */
	resize(width: number, height: number): void;
	dispose(): void;
}

// The output line without gamma (tone-mapped, for sRGB targets) or without tone mapping either (linear HDR).
/** @internal */
export const linearOutput = (body: string, _wgsl: boolean, toneMapped: boolean): string =>
	body.replace(/srgbOut\(acesToneMap\(hdr\)\)/g, toneMapped ? 'acesToneMap(hdr)' : 'hdr');

/** Creates an offscreen `RenderTarget`, released with `dispose()`. Draw into it with `renderToTarget()`. */
export function createRenderTarget(scene: SceneGraph, renderer: Renderer, options: RenderTargetOptions): RenderTarget {
	registerHdrOutput(linearOutput);
	const backend = renderer.backend;
	const label = options.label ?? 'RenderTarget';
	const format = options.format === 'rgba16float' && backend.floatRenderTargets !== false ? 'rgba16float' : 'rgba8unorm';
	const gpuFormat = format === 'rgba16float' ? 'rgba16float' : 'rgba8unorm-srgb';
	const sampling = { magFilter: options.magFilter ?? 'linear', minFilter: options.minFilter ?? 'linear', wrapS: options.wrapS ?? 'clamp-to-edge', wrapT: options.wrapT ?? 'clamp-to-edge' } as const;
	let width = Math.max(1, Math.floor(options.width));
	let height = Math.max(1, Math.floor(options.height));
	const color = (): GPUTextureRef => backend.createTexture({ label: `${label}:color`, width, height, format: gpuFormat, usage: 'render-target', ...sampling });
	const depth = (): GPUTextureRef | null => (options.depth !== false ? backend.createTexture({ label: `${label}:depth`, width, height, format: 'depth32float', usage: 'render-target', magFilter: 'nearest', minFilter: 'nearest' }) : null);
	let gpuTexture = color();
	let depthTexture = depth();
	// One TextureData for the target's life: resizing updates its size and points it at the new texture.
	const data: { -readonly [K in keyof TextureData]: TextureData[K] } = { width, height, format: gpuFormat, data: new Uint8Array(0), ...sampling };
	const texture = adoptTexture(scene, renderer, `${label}:texture`, data, gpuTexture, width * height * (format === 'rgba16float' ? 8 : 4));
	let disposed = false;
	const target: RenderTarget = {
		get width() {
			return width;
		},
		get height() {
			return height;
		},
		format,
		texture,
		get gpuTexture() {
			return gpuTexture;
		},
		get depthTexture() {
			return depthTexture;
		},
		resize(w, h) {
			w = Math.max(1, Math.floor(w));
			h = Math.max(1, Math.floor(h));
			if (disposed || (w === width && h === height)) return;
			(width = w), (height = h), (data.width = w), (data.height = h);
			readoptTexture(renderer, data, (gpuTexture = color()));
			if (depthTexture) backend.destroyTexture(depthTexture);
			depthTexture = depth();
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			texture.release();
			if (depthTexture) backend.destroyTexture(depthTexture);
			depthTexture = null;
		},
		[DISPOSE_SYMBOL]() {
			target.dispose();
		},
	};
	return target;
}

/**
 * Draws `scene` from `cameraNode` into `target`: linear HDR into an `'rgba16float'` one, tone-mapped color into an
 * `'rgba8unorm'` one. Its texture reads top row first on both backends (`flipY: false` keeps WebGL 2's bottom-up rows).
 */
export function renderToTarget(
	renderer: Renderer,
	scene: SceneGraph,
	cameraNode: SceneNode,
	target: RenderTarget,
	aspect = target.width / target.height,
	options?: {
		readonly flipY?: boolean;
		/** Changes the camera's projection before it is used. */
		readonly adjust?: (projection: Mat4) => void;
	},
): FrameStats {
	const cam = cameraNode.attachment;
	if (cam?.kind !== 'camera') throw new Error('ather3d: cameraNode must have a camera attachment');
	const flip = options?.flipY !== false && renderer.backend.kind === 'webgl2';
	const prev = renderer._target;
	renderer._target = {
		pass: { label: 'RenderTargetPass', colorTexture: target.gpuTexture, depthTexture: target.depthTexture },
		flip,
		adjust(P) {
			options?.adjust?.(P);
			if (flip) for (const i of [5, 9, 13]) P[i] = -P[i]!;
		},
		format: target.format === 'rgba16float' ? 'rgba16float' : 'rgba8unorm-srgb',
		keepBg: true,
	};
	try {
		return renderer._render(scene, cameraNode.worldMatrix, cam, aspect);
	} finally {
		renderer._target = prev;
	}
}
