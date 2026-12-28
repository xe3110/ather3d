// Textures that show a playing video, a canvas or a camera stream: each new frame goes straight from the source to the
// GPU texture, without reading pixels back.
import type { ResourceHandle, SceneGraph, TextureData } from '../core/index.ts';
import type { LiveFrames } from './live-frames.ts';
import { adoptTexture, readoptTexture, uploadedTexture, type Renderer } from './index.ts';

/** What a live texture can show. */
export type LiveTextureSource = HTMLVideoElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | VideoFrame | HTMLImageElement;

export interface LiveTextureOptions extends Pick<TextureData, 'magFilter' | 'minFilter' | 'wrapS' | 'wrapT'> {
	/** The pixels are colors (default `true`); `false` for data such as normals or roughness. */
	readonly srgb?: boolean;
	readonly label?: string;
}

export interface LiveTexture extends Disposable {
	/** Use it like any texture: `baseColorTexture: live.texture`. Black until the first frame. */
	readonly texture: ResourceHandle<TextureData>;
	/** Resolves once the code that copies frames has loaded and the first picture (if the source has one) is in the texture. */
	readonly ready: Promise<void>;
	/** Copies the source's current picture to the GPU (once `ready`). A `<video>` does this by itself at each new frame. */
	update(): void;
	/** Stops updating and lets go of the texture (materials that use it keep the last frame). */
	dispose(): void;
}

const empty = new Uint8Array(0);

/** Copying frames loads on demand (./live-frames.ts), so that the Three.js importer carries none of it up front. */
const load = async (): Promise<LiveFrames> => (await import('./live-frames.ts')).createLiveFrames(uploadedTexture, readoptTexture);

/** @internal Keeps the uploaded texture `t` showing `video` until it is released. */
export const playVideo = async (renderer: Renderer, t: TextureData, video: HTMLVideoElement): Promise<void> => void (await load()).playInto(renderer, t, video);

/**
 * A texture that shows a `<video>` (a file, a camera or a stream) as it plays, or a canvas or image as of the last
 * `update()`. Row 0 is the picture's top, as in every other texture, and it has no mipmaps. A cross-origin video needs
 * `crossOrigin = 'anonymous'` and CORS headers. `importThreeScene()` makes one for each Three.js `VideoTexture`.
 */
export function createLiveTexture(scene: SceneGraph, renderer: Renderer, source: LiveTextureSource, options: LiveTextureOptions = {}): LiveTexture {
	const { srgb = true, label = 'live', ...sampler } = options;
	const t: TextureData = { ...sampler, width: 1, height: 1, format: srgb ? 'rgba8unorm-srgb' : 'rgba8unorm', data: empty };
	let frames: LiveFrames | undefined, stop: (() => void) | undefined, live = true;
	const update = (): void => frames?.copyFrame(renderer, t, source);
	const texture = adoptTexture(scene, renderer, label, t, renderer.backend.createTexture({ ...t, label, usage: 'sampled', initialData: Uint8Array.of(0, 0, 0, 255) }), 4, update);
	const ready = load().then((f) => {
		if (!live) return;
		frames = f;
		if ('videoWidth' in source) stop = f.playInto(renderer, t, source);
		else update();
	});
	const dispose = (): void => {
		stop?.();
		if (live) texture.release();
		live = false;
	};
	return { texture, ready, update, dispose, [Symbol.dispose]: dispose };
}
