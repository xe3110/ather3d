// Copying video frames, canvases and images straight into a GPU texture, for createLiveTexture() and the Three.js
// importer's videos. It imports only types: a module shared with the renderer would move into the code an app loads up
// front, so its two helpers are handed over.
import type { TextureData } from '../core/index.ts';
import type { GPUTextureRef } from '../hal/index.ts';
import type { LiveTextureSource } from './live-texture.ts';
import type { Renderer } from './index.ts';

/** The parts of the two backends a copy needs. */
interface Internals {
	readonly _device?: { readonly queue: { copyExternalImageToTexture(from: { source: unknown }, to: { texture: unknown }, size: { width: number; height: number }): void } } | null;
	readonly _gpuTextures?: ReadonlyMap<number, unknown>;
	readonly _gl?: WebGL2RenderingContext | null;
	readonly _glTextures?: ReadonlyMap<number, WebGLTexture>;
}

/** An empty GPU texture for `t`, which a copy can write (WebGPU copies images only into render attachments). */
const allocate = (renderer: Renderer, t: TextureData): GPUTextureRef => {
	const { data: _d, mipmaps: _m, generateMipmaps: _g, cube: _c, ...rest } = t;
	return renderer.backend.createTexture({ ...rest, label: 'ather3d:live', usage: 'render-target' });
};

export type LiveFrames = ReturnType<typeof createLiveFrames>;

export function createLiveFrames(uploadedTexture: (t: TextureData) => GPUTextureRef | undefined, readoptTexture: (renderer: Renderer, t: TextureData, ref: GPUTextureRef) => void) {
	/** Copies `source`'s current picture into `t`'s GPU texture, made again when the size changed. */
	function copyFrame(renderer: Renderer, t: TextureData, source: LiveTextureSource): void {
		const s = source as { videoWidth?: number; videoHeight?: number; displayWidth?: number; displayHeight?: number; naturalWidth?: number; naturalHeight?: number; width: number; height: number; readyState?: number };
		const width = s.videoWidth ?? s.displayWidth ?? s.naturalWidth ?? s.width;
		const height = s.videoHeight ?? s.displayHeight ?? s.naturalHeight ?? s.height;
		let ref = uploadedTexture(t);
		if (!ref || !width || !height || (s.readyState ?? 2) < 2) return;
		if (ref.descriptor.label !== 'ather3d:live' || t.width !== width || t.height !== height) {
			Object.assign(t, { width, height });
			readoptTexture(renderer, t, (ref = allocate(renderer, t)));
		}
		const { _device: device, _gpuTextures: textures, _gl: gl, _glTextures: glTextures } = renderer.backend as unknown as Internals;
		if (gl) {
			gl.bindTexture(gl.TEXTURE_2D, glTextures!.get(ref.id) ?? null);
			gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
		} else if (device) {
			const copy = (from: unknown): void => device.queue.copyExternalImageToTexture({ source: from }, { texture: textures!.get(ref!.id) }, { width, height });
			try {
				copy(source);
			} catch (e) {
				// Browsers whose WebGPU doesn't take this kind of source: through a canvas (a cross-origin source still throws).
				if (!(e instanceof TypeError)) throw e;
				const canvas = new OffscreenCanvas(width, height);
				canvas.getContext('2d')!.drawImage(source as CanvasImageSource, 0, 0);
				copy(canvas);
			}
		}
	}

	/** Keeps the uploaded texture `t` showing `video`, until it is released or the returned function is called. */
	function playInto(renderer: Renderer, t: TextureData, video: HTMLVideoElement): () => void {
		let on = true;
		let last = -1;
		const perFrame = !!(video as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback;
		const next = (): void => void (perFrame ? video.requestVideoFrameCallback(frame) : requestAnimationFrame(frame));
		const frame = (): void => {
			if (!on || !uploadedTexture(t)) return;
			next();
			if (perFrame || video.currentTime !== last) copyFrame(renderer, t, video);
			last = video.currentTime;
		};
		copyFrame(renderer, t, video);
		next();
		return () => void (on = false);
	}

	return { copyFrame, playInto };
}
