// Textures that play animated AVIF files, as Three.js can't. Frames come from the browser's image decoder, or from
// ./av1.ts where there is none; the code for either loads on demand.
import type { ResourceHandle, SceneGraph, TextureData } from '../core/index.ts';
import { adoptTexture, readoptTexture, uploadedTexture, type Renderer } from './index.ts';

export interface AnimatedAVIFOptions extends Pick<TextureData, 'magFilter' | 'minFilter' | 'wrapS' | 'wrapT'> {
	/** Starts over after the last frame, or stays on it. Default: as often as the file says. */
	readonly loop?: boolean;
	/** The pixels are colors (default `true`); `false` for data such as normals or roughness. */
	readonly srgb?: boolean;
	/** `false`: never asks the browser's decoder, so that every device shows the same pixels, but takes longer for them. */
	readonly native?: boolean;
	readonly label?: string;
}

export interface AnimatedAVIF extends Disposable {
	/** Use it like any texture: `baseColorTexture: animation.texture`. It has no mipmaps. */
	readonly texture: ResourceHandle<TextureData>;
	readonly frames: number;
	/** In seconds. Frames can last for different times. */
	readonly duration: number;
	/**
	 * Shows the frame for `time` seconds from the start. Call it before each `render()`; it does nothing while the frame
	 * stays the same. Frames are decoded in the background: the result resolves once this one, or a later one, is shown.
	 */
	update(time: number): Promise<void>;
	/** Lets go of the texture (materials that use it keep the last frame until they do too). */
	dispose(): void;
}

/** The part of the browser's `ImageDecoder` this needs. */
interface NativeDecoder {
	readonly tracks: { readonly ready: Promise<void>; readonly length: number; readonly [i: number]: { readonly frameCount: number; selected: boolean } };
	decode(o: { frameIndex: number }): Promise<{ image: VideoFrame }>;
	close(): void;
}
type Frame = VideoFrame | TextureData;

/**
 * A texture that plays the animated AVIF file in `bytes`, with its transparency. It needs no `<video>` and shows any frame
 * on demand: going on to the next is quickest. A file of one picture works too.
 */
export async function createAnimatedAVIF(scene: SceneGraph, renderer: Renderer, bytes: Uint8Array, options: AnimatedAVIFOptions = {}): Promise<AnimatedAVIF> {
	const tracks = (await import('./avif-track.ts')).readTracks(bytes);
	const { loop, srgb = true, native = true, label = 'animated-avif', ...sampler } = options;
	const times = tracks?.times ?? [0, 0], frames = times.length - 1, duration = times[frames]!, plays = loop === undefined ? (tracks?.plays ?? 1) : loop ? Infinity : 1;
	const Native = native && (globalThis as { ImageDecoder?: new (o: object) => NativeDecoder }).ImageDecoder;
	let decoder: NativeDecoder | undefined, first: Frame | undefined, read!: (i: number) => Promise<Frame>;
	if (Native) {
		try {
			decoder = new Native({ data: bytes, type: 'image/avif' });
			await decoder.tracks.ready;
			// The still picture can be a track of its own.
			const track = Array.from(decoder.tracks as ArrayLike<{ frameCount: number; selected: boolean }>).find((t) => t.frameCount === frames);
			if (track) {
				if (!track.selected) track.selected = true;
				read = async (frameIndex) => (await decoder!.decode({ frameIndex })).image;
				first = await read(0);
			}
		} catch {
			// This browser can't decode it.
		}
		if (!first) decoder?.close(), (decoder = undefined);
	}
	if (!first) {
		const { decodeAVIF, playAVIF } = await import('./avif.ts');
		read = tracks ? await playAVIF(bytes, tracks) : () => decodeAVIF(bytes);
		first = await read(0);
	}
	const copyFrame = decoder && (await import('./live-frames.ts')).createLiveFrames(uploadedTexture, readoptTexture).copyFrame;

	const { data: pixels, width, height } = 'data' in first ? first : { data: Uint8Array.of(0, 0, 0, 0), width: 1, height: 1 };
	const data: TextureData = { ...sampler, width, height, format: srgb ? 'rgba8unorm-srgb' : 'rgba8unorm', data: pixels };
	let live = true, frame = 0, shown = 0, busy: Promise<void> | undefined;
	const write = (f: Frame): void => {
		const ref = live && uploadedTexture(data);
		if ('data' in f) {
			if (ref) renderer.backend.writeTexture(ref, f.data, f.width, f.height);
		} else {
			if (ref) copyFrame!(renderer, data, f);
			f.close();
		}
	};
	/** Decodes and shows the latest frame asked for, until there is no newer one. */
	const show = (): Promise<void> =>
		(busy ??= (async () => {
			try {
				while (live && shown !== frame) {
					const i = frame, f = await read(i);
					write(f);
					shown = i;
				}
			} finally {
				busy = undefined;
			}
		})());
	const texture = adoptTexture(scene, renderer, label, data, renderer.backend.createTexture({ ...data, label, usage: 'sampled', initialData: pixels }), 'data' in first ? pixels.byteLength : first.displayWidth * first.displayHeight * 4, () => {
		shown = -1;
		void show();
	});
	if (!('data' in first)) write(first);
	const dispose = (): void => {
		if (live) texture.release(), decoder?.close();
		live = false;
	};
	return {
		texture,
		frames,
		duration,
		async update(time) {
			const at = (duration && time < duration * plays && (time > 0 || loop) ? ((time % duration) + duration) % duration : time) + 1e-6;
			let i = 0;
			while (i < frames - 1 && times[i + 1]! <= at) i++;
			frame = i;
			if (live && (busy || frame !== shown)) await show();
		},
		dispose,
		[Symbol.dispose]: dispose,
	};
}
