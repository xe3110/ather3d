import { SceneNode, type CameraAttachment, type SceneGraph } from '../core/index.ts';
import { createMat4, type Mat4 } from '../math/index.ts';
import type { FrameStats, Renderer } from '../renderer/index.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

// Minimal structural WebXR interfaces (keeps ather3d zero-dependency without @types/webxr).
export type XRSessionMode = 'inline' | 'immersive-vr' | 'immersive-ar';
export type XRReferenceSpaceType = 'viewer' | 'local' | 'local-floor' | 'bounded-floor' | 'unbounded';

export interface XRRigidTransformLike {
	readonly position: { readonly x: number; readonly y: number; readonly z: number };
	readonly orientation: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
	readonly matrix: Float32Array;
}

export interface XRViewportLike {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface XRViewLike {
	readonly eye: 'none' | 'left' | 'right';
	readonly projectionMatrix: Float32Array;
	readonly transform: XRRigidTransformLike;
}

export interface XRViewerPoseLike {
	readonly transform: XRRigidTransformLike;
	readonly views: readonly XRViewLike[];
}

export interface XRPoseLike {
	readonly transform: XRRigidTransformLike;
}

export interface XRInputSourceLike {
	readonly handedness: 'none' | 'left' | 'right';
	readonly targetRayMode: 'gaze' | 'tracked-pointer' | 'screen' | 'transient-pointer';
	readonly targetRaySpace: unknown;
	readonly gripSpace?: unknown;
}

export interface XRWebGLLayerLike {
	readonly framebuffer: WebGLFramebuffer | null;
	readonly framebufferWidth: number;
	readonly framebufferHeight: number;
	getViewport(view: XRViewLike): XRViewportLike | null;
}

/** A GPU texture an `XRGPUBinding` sub-image hands out (a `GPUTexture`). */
export interface XRGPUTextureLike {
	readonly width: number;
	readonly height: number;
	createView(desc?: Record<string, unknown>): unknown;
}

/** One eye's part of a WebGPU projection layer (`XRGPUSubImage`). */
export interface XRGPUSubImageLike {
	readonly colorTexture: XRGPUTextureLike;
	readonly depthStencilTexture?: XRGPUTextureLike | null;
	readonly viewport: XRViewportLike;
	/** The view of `colorTexture` (and `depthStencilTexture`) this eye draws into: its array layer, if any. */
	getViewDescriptor?(): Record<string, unknown>;
}

/** The WebXR/WebGPU binding (`XRGPUBinding`): projection layers backed by GPU textures. */
export interface XRGPUBindingLike {
	createProjectionLayer(init: { colorFormat: string; depthStencilFormat?: string }): unknown;
	getViewSubImage(layer: unknown, view: XRViewLike): XRGPUSubImageLike;
}

export interface XRFrameLike {
	readonly session: XRSessionLike;
	getViewerPose(referenceSpace: unknown): XRViewerPoseLike | null;
	getPose?(space: unknown, baseSpace: unknown): XRPoseLike | null;
}

export interface XRSessionLike {
	readonly renderState?: { readonly baseLayer?: XRWebGLLayerLike | null; readonly depthNear?: number; readonly depthFar?: number };
	readonly inputSources?: Iterable<XRInputSourceLike>;
	updateRenderState?(state: { baseLayer?: XRWebGLLayerLike; layers?: unknown[]; depthNear?: number; depthFar?: number }): void;
	requestReferenceSpace(type: XRReferenceSpaceType): Promise<unknown>;
	requestAnimationFrame(callback: (time: number, frame: XRFrameLike) => void): number;
	cancelAnimationFrame?(handle: number): void;
	addEventListener?(type: string, listener: (event: unknown) => void): void;
	removeEventListener?(type: string, listener: (event: unknown) => void): void;
	end(): Promise<void>;
}

export interface XRSystemLike {
	isSessionSupported(mode: XRSessionMode): Promise<boolean>;
	requestSession(mode: XRSessionMode, init?: { requiredFeatures?: string[]; optionalFeatures?: string[] }): Promise<XRSessionLike>;
}

export interface XRSessionOptions {
	readonly referenceSpace?: XRReferenceSpaceType;
	readonly requiredFeatures?: readonly string[];
	readonly optionalFeatures?: readonly string[];
	readonly depthNear?: number;
	readonly depthFar?: number;
	/** Optional pre-created `XRWebGLLayer` (otherwise created automatically on WebGL 2 when `XRWebGLLayer` exists). */
	readonly baseLayer?: XRWebGLLayerLike;
	/**
	 * WebGPU: an `XRGPUBinding` for the session (otherwise created from the backend's device when `XRGPUBinding`
	 * exists). The device's adapter must be XR-compatible: `new WebGPUBackend(canvas, { xrCompatible: true })`.
	 */
	readonly gpuBinding?: XRGPUBindingLike;
}

export type XREventType = 'sessionstart' | 'sessionend' | 'select' | 'selectstart' | 'selectend' | 'squeeze' | 'inputsourceschange';

/**
 * Converts an OpenGL `[-1, 1]` NDC projection matrix (as WebXR `XRView.projectionMatrix` provides on WebGL)
 * to WebGPU `[0, 1]` standard-Z or reverse-Z `[1, 0]` clip space. Preserves asymmetric stereo frustums.
 * `zeroToOne`: the matrix is already `[0, 1]` (WebGPU sessions), so only reverse-Z changes it.
 */
export function xrProjectionToClipSpace(out: Mat4, xrProj: Float32Array, reverseZ: boolean, zeroToOne = false): Mat4 {
	out.set(xrProj);
	if (zeroToOne) {
		if (reverseZ) for (let c = 2; c < 16; c += 4) out[c] = xrProj[c + 1]! - xrProj[c]!;
	} else if (reverseZ) {
		out[2] = 0.5 * (xrProj[3]! - xrProj[2]!);
		out[6] = 0.5 * (xrProj[7]! - xrProj[6]!);
		out[10] = 0.5 * (xrProj[11]! - xrProj[10]!);
		out[14] = 0.5 * (xrProj[15]! - xrProj[14]!);
	} else {
		out[2] = 0.5 * (xrProj[2]! + xrProj[3]!);
		out[6] = 0.5 * (xrProj[6]! + xrProj[7]!);
		out[10] = 0.5 * (xrProj[10]! + xrProj[11]!);
		out[14] = 0.5 * (xrProj[14]! + xrProj[15]!);
	}
	return out;
}

/**
 * Zero-dependency WebXR session, stereo multi-view rendering, and controller pose manager.
 * Lives in `ather3d/xr`, so apps that don't use WebXR carry none of its code.
 */
export class WebXRManager implements Disposable {
	readonly renderer: Renderer;
	private _session: XRSessionLike | null = null;
	private _refSpace: unknown = null;
	private _baseLayer: XRWebGLLayerLike | null = null;
	/** WebGPU: the binding, its projection layer, and a depth texture when the layer has none. */
	private _gpu: { binding: XRGPUBindingLike; layer: unknown; depth: { tex: XRGPUTextureLike; w: number; h: number } | null } | null = null;
	private _loopCallback: ((time: number, frame: XRFrameLike | null) => void) | null = null;
	private _rafHandle = 0;
	private _xrRafHandle = 0;
	private _running = false;
	private _disposed = false;
	private readonly _projScratch = createMat4();
	private readonly _eyeWorld = createMat4();
	private readonly _controllers = new Map<string, SceneNode>();
	private readonly _listeners = new Map<XREventType, Set<(event: unknown) => void>>();
	private readonly _sessionBindings: Array<{ readonly type: string; readonly fn: (e: unknown) => void }> = [];

	constructor(renderer: Renderer) {
		this.renderer = renderer;
	}

	get session(): XRSessionLike | null {
		return this._session;
	}

	get referenceSpace(): unknown {
		return this._refSpace;
	}

	get isPresenting(): boolean {
		return this._session !== null;
	}

	/**
	 * Whether `proj` maps depth to `[0, 1]` (WebGPU sessions) rather than `[-1, 1]`: the near plane each reading gives
	 * is compared with the session's `depthNear`.
	 */
	private static _zeroToOne(m: Float32Array, near: number): boolean {
		const m10 = m[10]!, m14 = m[14]!;
		return Math.abs(m14 / m10 - near) < Math.abs(m14 / (m10 - 1) - near);
	}

	/** Controller `SceneNode`s keyed by handedness (`'left'`, `'right'`, `'none:0'`), updated each XR frame. */
	get controllers(): ReadonlyMap<string, SceneNode> {
		return this._controllers;
	}

	on(type: XREventType, listener: (event: unknown) => void): () => void {
		let set = this._listeners.get(type);
		if (!set) {
			set = new Set();
			this._listeners.set(type, set);
		}
		set.add(listener);
		return () => set!.delete(listener);
	}

	private _emit(type: XREventType, event: unknown): void {
		const set = this._listeners.get(type);
		if (!set) return;
		for (const fn of set) fn(event);
	}

	async isSupported(mode: XRSessionMode = 'immersive-vr', xr?: XRSystemLike): Promise<boolean> {
		const sys = xr ?? (typeof navigator !== 'undefined' ? (navigator as unknown as { xr?: XRSystemLike }).xr : undefined);
		// WebGPU presents through an XRGPUBinding projection layer, which not every browser has.
		if (!sys || (this.renderer.backend.kind === 'webgpu' && !(globalThis as { XRGPUBinding?: unknown }).XRGPUBinding)) return false;
		try {
			return await sys.isSessionSupported(mode);
		} catch {
			return false;
		}
	}

	async enterSession(mode: XRSessionMode = 'immersive-vr', options: XRSessionOptions = {}, xr?: XRSystemLike): Promise<XRSessionLike> {
		const sys = xr ?? (typeof navigator !== 'undefined' ? (navigator as unknown as { xr?: XRSystemLike }).xr : undefined);
		if (!sys) throw new Error('ather3d/xr: WebXR (navigator.xr) is not available in this environment.');
		const init: { requiredFeatures?: string[]; optionalFeatures?: string[] } = {};
		if (options.requiredFeatures) init.requiredFeatures = [...options.requiredFeatures];
		// A WebGPU session must ask for it, or its projection matrices and layers are WebGL's.
		if (this.renderer.backend.kind === 'webgpu' && mode !== 'inline' && !init.requiredFeatures?.includes('webgpu')) init.requiredFeatures = [...(init.requiredFeatures ?? []), 'webgpu'];
		if (options.optionalFeatures) init.optionalFeatures = [...options.optionalFeatures];
		const session = await sys.requestSession(mode, init);
		await this.attachSession(session, options);
		return session;
	}

	async attachSession(session: XRSessionLike, options: XRSessionOptions = {}): Promise<void> {
		if (this._session) await this.exitSession();
		this._session = session;

		const backend = this.renderer.backend as unknown as { kind: string; _device?: unknown; _format?: string; _stencil?: string };
		if (backend.kind === 'webgpu' && !options.baseLayer) {
			const Ctor = (globalThis as unknown as { XRGPUBinding?: new (s: XRSessionLike, device: unknown) => XRGPUBindingLike }).XRGPUBinding;
			const binding = options.gpuBinding ?? (Ctor && backend._device ? new Ctor(session, backend._device) : null);
			if (!binding) {
				this._session = null;
				await session.end();
				throw new Error('ather3d/xr: this browser has no WebXR/WebGPU binding (XRGPUBinding); use the WebGL 2 backend for XR here');
			}
			// The canvas format, which the renderer's pipelines draw in; depth as theirs, too.
			const gpuLayer = binding.createProjectionLayer({ colorFormat: backend._format ?? 'bgra8unorm', depthStencilFormat: backend._stencil ?? 'depth32float' });
			this._gpu = { binding, layer: gpuLayer, depth: null };
			session.updateRenderState?.({
				layers: [gpuLayer],
				...(options.depthNear !== undefined ? { depthNear: options.depthNear } : {}),
				...(options.depthFar !== undefined ? { depthFar: options.depthFar } : {}),
			});
			await this._finishAttach(session, options);
			return;
		}

		let layer = options.baseLayer ?? session.renderState?.baseLayer ?? null;
		if (!layer && this.renderer.backend.kind === 'webgl2') {
			const gl = (this.renderer.backend as unknown as { _gl?: WebGL2RenderingContext & { makeXRCompatible?(): Promise<void> } })._gl;
			const XRWebGLLayerCtor = (globalThis as unknown as { XRWebGLLayer?: new (s: XRSessionLike, ctx: WebGL2RenderingContext, init?: object) => XRWebGLLayerLike }).XRWebGLLayer;
			if (gl && XRWebGLLayerCtor) {
				if (typeof gl.makeXRCompatible === 'function') await gl.makeXRCompatible();
				layer = new XRWebGLLayerCtor(session, gl, { stencil: !!backend._stencil });
			}
		}
		if (!layer) {
			this._session = null;
			await session.end();
			throw new Error('ather3d/xr: no XRWebGLLayer in this environment; pass options.baseLayer');
		}
		this._baseLayer = layer;
		if (typeof session.updateRenderState === 'function') {
			session.updateRenderState({
				...(layer ? { baseLayer: layer } : {}),
				...(options.depthNear !== undefined ? { depthNear: options.depthNear } : {}),
				...(options.depthFar !== undefined ? { depthFar: options.depthFar } : {}),
			});
		}
		await this._finishAttach(session, options);
	}

	private async _finishAttach(session: XRSessionLike, options: XRSessionOptions): Promise<void> {
		this._refSpace = await session.requestReferenceSpace(options.referenceSpace ?? 'local-floor');

		const bind = (type: XREventType): void => {
			const fn = (e: unknown): void => {
				if (type === 'sessionend') this._cleanupSession();
				this._emit(type, e);
			};
			const eventName = type === 'sessionend' ? 'end' : type;
			session.addEventListener?.(eventName, fn);
			this._sessionBindings.push({ type: eventName, fn });
		};
		bind('sessionend');
		bind('select');
		bind('selectstart');
		bind('selectend');
		bind('squeeze');
		bind('inputsourceschange');

		this._emit('sessionstart', { session });
		if (this._loopCallback) this._startLoop();
	}

	async exitSession(): Promise<void> {
		const s = this._session;
		if (!s) return;
		this._cleanupSession();
		await s.end();
	}

	private _cleanupSession(): void {
		const s = this._session;
		if (!s) return;
		if (this._xrRafHandle && s.cancelAnimationFrame) s.cancelAnimationFrame(this._xrRafHandle);
		this._xrRafHandle = 0;
		for (const b of this._sessionBindings) s.removeEventListener?.(b.type, b.fn);
		this._sessionBindings.length = 0;
		this._session = null;
		this._refSpace = null;
		this._baseLayer = null;
		(this._gpu?.depth?.tex as { destroy?(): void } | undefined)?.destroy?.();
		this._gpu = null;
	}

	/** Starts or stops the render loop, automatically switching between `session.requestAnimationFrame` and `requestAnimationFrame`. */
	setAnimationLoop(callback: ((time: number, frame: XRFrameLike | null) => void) | null): void {
		this._loopCallback = callback;
		if (!callback) {
			this._running = false;
			if (this._rafHandle && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._rafHandle);
			if (this._xrRafHandle && this._session?.cancelAnimationFrame) this._session.cancelAnimationFrame(this._xrRafHandle);
			this._rafHandle = 0;
			this._xrRafHandle = 0;
			return;
		}
		this._startLoop();
	}

	private _startLoop(): void {
		this._running = true;
		if (this._session) {
			const tickXR = (time: number, frame: XRFrameLike): void => {
				if (!this._running || !this._loopCallback) return;
				this._loopCallback(time, frame);
				if (this._running && this._session) {
					this._xrRafHandle = this._session.requestAnimationFrame(tickXR);
				}
			};
			this._xrRafHandle = this._session.requestAnimationFrame(tickXR);
		} else if (typeof requestAnimationFrame === 'function') {
			const tick = (time: number): void => {
				if (!this._running || !this._loopCallback || this._session) return;
				this._loopCallback(time, null);
				if (this._running && !this._session) {
					this._rafHandle = requestAnimationFrame(tick);
				}
			};
			this._rafHandle = requestAnimationFrame(tick);
		}
	}

	/** Updates controller `SceneNode` poses from `frame` and adds any newly discovered controllers to `scene` (if provided). */
	updateControllers(frame: XRFrameLike, scene?: SceneGraph): void {
		if (!this._refSpace || !frame.getPose || !frame.session.inputSources) return;
		let idx = 0;
		for (const src of frame.session.inputSources) {
			const key = src.handedness === 'none' ? `none:${idx}` : src.handedness;
			idx++;
			let node = this._controllers.get(key);
			if (!node) {
				node = new SceneNode({ name: `XRController:${key}` });
				this._controllers.set(key, node);
				scene?.add(node);
			}
			const pose = frame.getPose(src.gripSpace ?? src.targetRaySpace, this._refSpace);
			if (pose) {
				const { position: p, orientation: q } = pose.transform;
				node.setPosition(p.x, p.y, p.z);
				node.setQuaternion(q.x, q.y, q.z, q.w);
				node.visible = true;
			} else {
				node.visible = false;
			}
		}
	}

	/**
	 * Renders all `XRView` eyes in `frame` (stereo VR or mono AR) with exact asymmetric XR projection
	 * matrices and per-eye viewports, composing into the active XR framebuffer / canvas.
	 */
	renderXR(
		scene: SceneGraph,
		frame: XRFrameLike,
		options: { readonly near?: number; readonly far?: number; readonly reverseZ?: boolean } = {},
	): FrameStats {
		if (!this._refSpace) throw new Error('ather3d/xr: no active XR reference space; call attachSession() or enterSession() first.');
		this.updateControllers(frame, scene);
		const viewerPose = frame.getViewerPose(this._refSpace);
		if (!viewerPose || viewerPose.views.length === 0) {
			return { visitedNodes: 0, culledNodes: 0, shadowDrawCalls: 0, drawCalls: 0, triangles: 0, gpuBytes: this.renderer.backend.allocatedBytes + scene.registry.allocatedBytes, gpuDeformedMeshes: 0, cpuDeformedMeshes: 0 };
		}

		const layer = this._baseLayer ?? frame.session.renderState?.baseLayer ?? null;
		const useReverseZ = (options.reverseZ ?? true) && this.renderer.backend.kind !== 'webgl2';
		const cam: CameraAttachment = {
			kind: 'camera',
			fovRad: Math.PI / 2,
			near: options.near ?? 0.1,
			far: options.far ?? 1000,
			reverseZ: useReverseZ,
		};

		let totalVisited = 0;
		let totalCulled = 0;
		let totalShadowDraws = 0;
		let totalDraws = 0;
		let totalTris = 0;
		let totalGpuDef = 0;
		let totalCpuDef = 0;

		const canvas = (this.renderer.backend as unknown as { canvas?: { width: number; height: number } }).canvas;
		const totalW = layer?.framebufferWidth ?? canvas?.width ?? 1024;
		const totalH = layer?.framebufferHeight ?? canvas?.height ?? 512;
		const viewCount = viewerPose.views.length;

		const gpu = this._gpu;
		const near = frame.session.renderState?.depthNear ?? 0.1;
		let lastColor: unknown = null, lastLayer: unknown = null;
		const prevTarget = this.renderer._target;
		try {
			for (let i = 0; i < viewCount; i++) {
				const view = viewerPose.views[i]!;
				if (gpu) {
					const sub = gpu.binding.getViewSubImage(gpu.layer, view);
					const vd = sub.getViewDescriptor?.() ?? {};
					const color = sub.colorTexture;
					let depthTex = sub.depthStencilTexture ?? null;
					let depthDesc: Record<string, unknown> | undefined = vd;
					if (!depthTex) {
						const d = this._gpuDepth(color.width, color.height);
						depthTex = d;
						depthDesc = undefined;
					}
					// Each new texture or array layer starts cleared; a second eye side by side in the same one keeps the first.
					const fresh = color !== lastColor || vd.baseArrayLayer !== lastLayer;
					lastColor = color;
					lastLayer = vd.baseArrayLayer;
					const v = sub.viewport;
					this._eyeWorld.set(view.transform.matrix);
					const proj = xrProjectionToClipSpace(this._projScratch, view.projectionMatrix, useReverseZ, WebXRManager._zeroToOne(view.projectionMatrix, near));
					this.renderer._target = {
						pass: { label: `XRView:${view.eye}:${i}`, viewport: [v.x, v.y, v.width, v.height], clearDepth: fresh, colorView: color.createView(vd), depthView: depthTex.createView(depthDesc) },
						flip: false,
						keepBg: true,
						projection: proj,
						again: i > 0,
					};
					const s = this.renderer._render(scene, this._eyeWorld, cam, v.width / Math.max(1, v.height));
					totalVisited += s.visitedNodes;
					totalCulled += s.culledNodes;
					totalShadowDraws += s.shadowDrawCalls;
					totalDraws += s.drawCalls;
					totalTris += s.triangles;
					if (i === 0) (totalGpuDef = s.gpuDeformedMeshes), (totalCpuDef = s.cpuDeformedMeshes);
					continue;
				}
				const vp: XRViewportLike = layer?.getViewport(view) ?? {
					x: Math.floor((i * totalW) / viewCount),
					y: 0,
					width: Math.floor(totalW / viewCount),
					height: totalH,
				};
				this._eyeWorld.set(view.transform.matrix);
				// The renderer works in [0, 1] depth on both backends (its frustum culling too), so convert on WebGL 2 as well:
				// passed as is, XR's [-1, 1] projection would cull anything nearer than about twice the near plane.
				const proj = xrProjectionToClipSpace(this._projScratch, view.projectionMatrix, useReverseZ);

				this.renderer._target = {
					pass: {
						label: `XRView:${view.eye}:${i}`,
						viewport: [vp.x, vp.y, vp.width, vp.height],
						clearDepth: i === 0,
						...(layer?.framebuffer !== undefined ? { framebuffer: layer.framebuffer } : {}),
					},
					flip: false,
					keepBg: true,
					projection: proj,
					again: i > 0,
				};
				const s = this.renderer._render(scene, this._eyeWorld, cam, vp.width / Math.max(1, vp.height));
				totalVisited += s.visitedNodes;
				totalCulled += s.culledNodes;
				totalShadowDraws += s.shadowDrawCalls;
				totalDraws += s.drawCalls;
				totalTris += s.triangles;
				if (i === 0) (totalGpuDef = s.gpuDeformedMeshes), (totalCpuDef = s.cpuDeformedMeshes);
			}
		} finally {
			this.renderer._target = prevTarget;
		}

		return {
			visitedNodes: totalVisited,
			culledNodes: totalCulled,
			shadowDrawCalls: totalShadowDraws,
			drawCalls: totalDraws,
			triangles: totalTris,
			gpuBytes: this.renderer.backend.allocatedBytes + scene.registry.allocatedBytes,
			gpuDeformedMeshes: totalGpuDef,
			cpuDeformedMeshes: totalCpuDef,
		};
	}

	/** A `depth32float` texture of `w` × `h` for a WebGPU layer that brings no depth of its own. */
	private _gpuDepth(w: number, h: number): XRGPUTextureLike {
		const g = this._gpu!;
		if (g.depth && g.depth.w === w && g.depth.h === h) return g.depth.tex;
		(g.depth?.tex as { destroy?(): void } | undefined)?.destroy?.();
		const device = (this.renderer.backend as unknown as { _device: { createTexture(d: Record<string, unknown>): XRGPUTextureLike } })._device;
		const tex = device.createTexture({ label: 'ather3d:xrDepth', size: { width: w, height: h }, format: 'depth32float', usage: 0x10 });
		g.depth = { tex, w, h };
		return tex;
	}

	dispose(): void {
		if (this._disposed) return;
		this._disposed = true;
		this.setAnimationLoop(null);
		if (this._session) void this.exitSession();
		this._controllers.clear();
		this._listeners.clear();
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}
