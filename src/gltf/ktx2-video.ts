// Textures that play a KTX2 video (Basis Universal, ETC1S or UASTC), as Three.js's KTX2Loader can't. The transcoder loads
// on demand, as it does for KHR_texture_basisu.
import type { ResourceHandle, SceneGraph, TextureData } from '../core/index.ts';
import { adoptTexture, uploadedTexture, type Renderer } from '../renderer/index.ts';

export interface KTX2VideoOptions extends Pick<TextureData, 'magFilter' | 'minFilter' | 'wrapS' | 'wrapT'> {
	/** Frames per second. Default: what the file says, or 30. */
	readonly frameRate?: number;
	/** Starts over after the last frame (the default). `false`: stays on it. */
	readonly loop?: boolean;
	/** The pixels are colors. Default: what the file says. */
	readonly srgb?: boolean;
	/**
	 * Mipmaps, so a small or distant screen doesn't shimmer. A file that holds them always uses them; for others, `true`
	 * makes them, with the frames as uncompressed RGBA (4 times the GPU memory, and more work each frame).
	 */
	readonly mipmaps?: boolean;
	/**
	 * Decodes in a Web Worker, so the page doesn't stall: `update()` then shows its frame a moment later. Where a worker
	 * can't start, frames are decoded on the page.
	 */
	readonly worker?: boolean;
	readonly label?: string;
}

export interface KTX2Video extends Disposable {
	/** Use it like any texture: `baseColorTexture: video.texture`. */
	readonly texture: ResourceHandle<TextureData>;
	readonly frames: number;
	/** In seconds. */
	readonly duration: number;
	/** Shows the frame for `time` seconds from the start. Call it before each `render()`; it does nothing while the frame stays the same. */
	update(time: number): void;
	/** Lets go of the texture (materials that use it keep the last frame until they do too). */
	dispose(): void;
}

/**
 * A texture that plays the KTX2 video in `bytes`. It stays compressed on the GPU (BC7, ASTC or ETC2, for sizes that are
 * multiples of 4), needs no `<video>`, and shows any frame on demand: going on to the next is quickest. Its frames are
 * decoded on this thread, or in a worker (`worker`). A file of one picture works too.
 */
export async function createKTX2Video(scene: SceneGraph, renderer: Renderer, bytes: Uint8Array, options: KTX2VideoOptions = {}): Promise<KTX2Video> {
	const [{ readKTX2 }, { transcodeBasis, basisTranscoder }] = await Promise.all([import('./ktx2.ts'), import('./basis.ts')]);
	const info = readKTX2(bytes);
	const { frameRate = info.frameRate ?? 30, loop = true, srgb = info.srgb, mipmaps, worker: wanted, label = 'ktx2-video', ...sampler } = options;
	const { backend } = renderer, frames = info.layers ?? 1;
	const make = !!mipmaps && info.levels < 2;
	const formats = (['bc7-rgba-unorm', 'astc-4x4-unorm', 'etc2-rgba8unorm'] as const).filter((f) => !make && backend.compressedTextureFormats.has(f));
	const state = { frame: 0 };
	const read = (): TextureData => transcodeBasis(bytes, info, formats, state);
	const first = read();
	const data: TextureData = { ...first, ...sampler, format: (srgb ? `${first.format}-srgb` : first.format) as TextureData['format'], generateMipmaps: make };
	const levels = [...(first.mipmaps ?? [])];
	const write = (next: TextureData): void => {
		const ref = uploadedTexture(data);
		// `levels` is the texture's own list, which is uploaded with the first level.
		levels.splice(0, levels.length, ...(next.mipmaps ?? []));
		if (ref) backend.writeTexture(ref, next.data, info.width, info.height);
	};

	let live = true;
	let worker: Worker | undefined, busy = false, sent = 0, url: string | undefined;
	const stop = (): void => {
		worker?.terminate();
		worker = undefined;
		if (url) URL.revokeObjectURL(url);
	};
	/** Decodes and shows `state.frame`: here, or in the worker, which takes the latest one asked for when it is free. */
	const show = (): void => {
		if (!worker) return write(read());
		if (busy) return;
		busy = true;
		worker.postMessage((sent = state.frame));
	};
	if (wanted && typeof Worker !== 'undefined') {
		try {
			const { zstdDecoder } = await import('../renderer/zstd.ts');
			// The transcoder is sent as source text. If that fails (a page that refuses `blob:` workers), it runs here.
			url = URL.createObjectURL(new Blob([`const t = (${basisTranscoder})((${zstdDecoder})()), state = { frame: 0 };\nlet a;\nonmessage = ({ data: m }) => { if (m.length) return void (a = m); state.frame = m; const out = t(...a, state); postMessage(out, [...new Set([out.data, ...(out.mipmaps ?? [])].map((d) => d.buffer))]); };`], { type: 'text/javascript' }));
			worker = new Worker(url);
			worker.onmessage = ({ data: next }: MessageEvent<TextureData>) => {
				busy = false;
				if (!live) return;
				write(next);
				if (sent !== state.frame) show();
			};
			worker.onerror = (e) => {
				e.preventDefault();
				stop();
				if (live) show();
			};
			worker.postMessage([bytes, info, formats]);
		} catch {
			stop();
		}
	}

	const size = data.data.byteLength * (make ? 4 / 3 : 1) + levels.reduce((n, l) => n + l.byteLength, 0);
	const gpu = backend.createTexture({ ...data, label, usage: 'sampled', initialData: data.data, ...(levels.length ? { mipLevels: levels } : {}) });
	const texture = adoptTexture(scene, renderer, label, data, gpu, size, () => write(read()));
	const dispose = (): void => {
		stop();
		if (live) texture.release();
		live = false;
	};
	return {
		texture,
		frames,
		duration: frames / frameRate,
		update(time) {
			// The small step keeps a time of exactly n frames on frame n.
			const at = Math.floor(time * frameRate + 1e-6);
			const frame = loop ? ((at % frames) + frames) % frames : Math.max(0, Math.min(frames - 1, at));
			if (!live || frame === state.frame) return;
			state.frame = frame;
			show();
		},
		dispose,
		[Symbol.dispose]: dispose,
	};
}
