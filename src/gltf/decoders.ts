// `decodeDraco` / `transcodeBasis` hooks for loadGLB / loadGLTF that decode in Web Workers: with ather3d's own decoders
// (./draco.ts, ./basis.ts), which the loader otherwise runs on the calling thread, or with Google's Draco decoder and
// Binomial's Basis Universal transcoder, whose files the app serves (as for Three.js's DRACOLoader and KTX2Loader).
import type { TextureData } from '../core/index.ts';
import type { CompressedTextureFormat } from '../hal/index.ts';
import type { DracoAttributeRequest, DracoMeshData } from './index.ts';
import type { KTX2Info } from './ktx2.ts';

export interface DecoderOptions {
	/**
	 * To use the WebAssembly decoder instead of ather3d's own: the folder (URL) its files are served from, as Three.js's `setDecoderPath` / `setTranscoderPath`
	 * take. Draco: `draco_wasm_wrapper.js` and `draco_decoder.wasm` (as Google serves them at
	 * `https://www.gstatic.com/draco/versioned/decoders/<version>/`). Basis: `basis_transcoder.js` and
	 * `basis_transcoder.wasm` (from the basis_universal repository, or `three/examples/jsm/libs/basis/`).
	 */
	readonly path?: string;
	/** Other file names in `path`: the script and the `.wasm` it loads. */
	readonly files?: { readonly js: string; readonly wasm: string };
	/**
	 * Or the decoder module itself, already loaded and initialized (such as `await draco3d.createDecoderModule()` from
	 * the `draco3d` package, or `await BASIS()`), which decodes on the calling thread.
	 */
	readonly module?: unknown;
	/**
	 * Web Workers that decode, so the page doesn't stall (default: one fewer than the CPU's cores, from 1 to 4). `0`
	 * decodes on the calling thread. Without `Worker` (or where the page's content security policy refuses workers
	 * made from a `blob:` URL) it decodes on the calling thread.
	 */
	readonly workers?: number;
}

/** A `decodeDraco` hook. `dispose()` stops its workers; it starts them again if used after that. */
export type DracoDecoder = ((data: Uint8Array, attributes: Readonly<Record<string, DracoAttributeRequest>>) => Promise<DracoMeshData>) & Disposable & { dispose(): void };
/** A `transcodeBasis` hook. `dispose()` stops its workers; it starts them again if used after that. */
export type BasisTranscoder = ((ktx2: Uint8Array, info: KTX2Info, formats: readonly CompressedTextureFormat[]) => Promise<TextureData>) & Disposable & { dispose(): void };

// The two decode functions below also run in the workers, as their source text: each must use only its arguments
// and the language's own globals.

/** Decodes one Draco mesh or point cloud with an initialized Draco decoder module. */
function dracoDecode(draco: any, data: Uint8Array, attributes: Readonly<Record<string, DracoAttributeRequest>>): DracoMeshData {
	const arrays = { Float32Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Uint32Array };
	const types = { Float32Array: draco.DT_FLOAT32, Int8Array: draco.DT_INT8, Uint8Array: draco.DT_UINT8, Int16Array: draco.DT_INT16, Uint16Array: draco.DT_UINT16, Uint32Array: draco.DT_UINT32 };
	const decoder = new draco.Decoder();
	const mesh = decoder.GetEncodedGeometryType(data) === draco.TRIANGULAR_MESH;
	const geometry = mesh ? new draco.Mesh() : new draco.PointCloud();
	try {
		const status = mesh ? decoder.DecodeArrayToMesh(data, data.byteLength, geometry) : decoder.DecodeArrayToPointCloud(data, data.byteLength, geometry);
		if (!status.ok() || !geometry.ptr) throw new Error(`ather3d/gltf: Draco decoding failed: ${status.error_msg()}`);
		const out: Record<string, DracoMeshData['attributes'][string]> = {};
		for (const name of Object.keys(attributes)) {
			const { id, type, itemSize } = attributes[name]!;
			const Arr = arrays[type];
			const attribute = decoder.GetAttributeByUniqueId(geometry, id);
			if (!attribute.ptr) continue;
			const count = geometry.num_points() * itemSize;
			const bytes = count * Arr.BYTES_PER_ELEMENT;
			const ptr = draco._malloc(bytes);
			try {
				decoder.GetAttributeDataArrayForAllPoints(geometry, attribute, types[type], bytes, ptr);
				out[name] = new Arr(draco.HEAPF32.buffer, ptr, count).slice();
			} finally {
				draco._free(ptr);
			}
		}
		if (!mesh) return { attributes: out };
		const n = geometry.num_faces() * 3;
		const ptr = draco._malloc(n * 4);
		try {
			decoder.GetTrianglesUInt32Array(geometry, n * 4, ptr);
			return { indices: new Uint32Array(draco.HEAPF32.buffer, ptr, n).slice(), attributes: out };
		} finally {
			draco._free(ptr);
		}
	} finally {
		draco.destroy(geometry);
		draco.destroy(decoder);
	}
}

/** Transcodes one KTX2 texture, every mip level, to the best of `formats` (or RGBA8 when it is empty). */
function basisTranscode(basis: any, ktx2: Uint8Array, info: KTX2Info, formats: readonly CompressedTextureFormat[]): TextureData {
	// Basis Universal's transcoder_texture_format numbers.
	const codes: Partial<Record<CompressedTextureFormat, number>> = { 'bc7-rgba-unorm': 6, 'astc-4x4-unorm': 10, 'etc2-rgba8unorm': 1 };
	const format = formats.find((f) => codes[f] !== undefined);
	const target = format ? codes[format]! : 13;
	const file = new basis.KTX2File(ktx2);
	try {
		if (!file.isValid() || !file.startTranscoding()) throw new Error('ather3d/gltf: not a KTX2 file the Basis transcoder reads');
		const levels: Uint8Array[] = [];
		for (let level = 0; level < info.levels; level++) {
			const dst = new Uint8Array(file.getImageTranscodedSizeInBytes(level, 0, 0, target));
			if (!file.transcodeImage(dst, level, 0, 0, target, 0, -1, -1)) throw new Error(`ather3d/gltf: Basis transcoding failed at mip level ${level}`);
			levels.push(dst);
		}
		return { width: info.width, height: info.height, format: format ?? 'rgba8unorm', data: levels[0]!, ...(levels.length > 1 ? { mipmaps: levels.slice(1) } : {}) };
	} finally {
		file.close();
		file.delete();
	}
}

/** The buffers a result can hand back to the page without copying. */
function buffersOf(v: unknown, out: ArrayBuffer[] = []): ArrayBuffer[] {
	if (ArrayBuffer.isView(v)) {
		if (v.buffer instanceof ArrayBuffer && !out.includes(v.buffer)) out.push(v.buffer);
	} else if (v && typeof v === 'object') for (const x of Object.values(v)) buffersOf(x, out);
	return out;
}

interface Spec {
	readonly name: string;
	/** The global the decoder's script defines. */
	readonly global: string;
	readonly files: { readonly js: string; readonly wasm: string };
	/** Starts the decoder from its factory and the `.wasm` bytes; its source also runs in the workers. */
	readonly init: (factory: any, wasmBinary: ArrayBuffer) => Promise<unknown>;
	readonly run: (lib: any, ...args: any[]) => any;
	/** ather3d's own decoder, and an expression that makes it in a worker. */
	readonly own: () => Promise<readonly [decode: (...args: any[]) => unknown, source: string]>;
}

// Draco's module has a `then` that resolves to itself, so it is awaited through `onModuleLoaded` (as Three.js does).
const DRACO: Spec = {
	name: 'Draco decoder',
	global: 'DracoDecoderModule',
	files: { js: 'draco_wasm_wrapper.js', wasm: 'draco_decoder.wasm' },
	init: function dracoInit(f: any, wasmBinary: ArrayBuffer): Promise<unknown> {
		return new Promise((resolve) => void f({ wasmBinary, onModuleLoaded: (m: any) => (delete m.then, resolve(m)) }));
	},
	run: dracoDecode,
	own: async () => {
		const { decodeDraco, dracoDecoder } = await import('./draco.ts');
		return [decodeDraco, `(${dracoDecoder})()`];
	},
};
const BASIS: Spec = {
	name: 'Basis transcoder',
	global: 'BASIS',
	files: { js: 'basis_transcoder.js', wasm: 'basis_transcoder.wasm' },
	init: function basisInit(f: any, wasmBinary: ArrayBuffer): Promise<unknown> {
		return f({ wasmBinary }).then((m: any) => (m.initializeBasis(), m));
	},
	run: basisTranscode,
	own: async () => {
		const [{ basisTranscoder, transcodeBasis }, { zstdDecoder }] = await Promise.all([import('./basis.ts'), import('../renderer/zstd.ts')]);
		return [transcodeBasis, `(${basisTranscoder})((${zstdDecoder})())`];
	},
};

const base = (path: string): string => {
	const p = path.endsWith('/') ? path : `${path}/`;
	try {
		return new URL(p, (globalThis as { location?: { href: string } }).location?.href).href;
	} catch {
		return p;
	}
};

/** Runs a classic script (the decoders aren't modules) on this thread and returns the global it defines. */
async function loadScript(url: string, global: string): Promise<unknown> {
	const g = globalThis as unknown as Record<string, unknown> & { importScripts?: (u: string) => void; document?: Document };
	if (!g[global]) {
		if (typeof g.importScripts === 'function') g.importScripts(url);
		else if (g.document) {
			await new Promise<void>((resolve, reject) => {
				const s = g.document!.createElement('script');
				s.src = url;
				s.onload = () => resolve();
				s.onerror = () => reject(new Error(`ather3d/gltf: could not load ${url}`));
				g.document!.head.appendChild(s);
			});
		} else throw new Error(`ather3d/gltf: loading ${url} needs a browser; pass the decoder module as \`module\` instead`);
	}
	if (!g[global]) throw new Error(`ather3d/gltf: ${url} did not define ${global}`);
	return g[global];
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
	const r = await fetch(url);
	if (!r.ok) throw new Error(`ather3d/gltf: could not load ${url} (${r.status})`);
	return r.arrayBuffer();
}

/** The workers' script: loads the decoder once (`own`: makes it), then runs each job it is sent. */
const workerSource = (spec: Spec, own: string | undefined): string =>
	(own ? `const lib = ${own}, run = (f, ...a) => f(...a);\n` : `const init = ${spec.init};\nconst run = ${spec.run};\nlet lib;\n`) +
	`const buffersOf = ${buffersOf};\n` +
	`self.onmessage = async ({ data: m }) => {\n` +
	`  if (m.js) { try { importScripts(m.js); lib = init(self[${JSON.stringify(spec.global)}], m.wasm); } catch (e) { lib = Promise.reject(e); } lib.catch(() => {}); return; }\n` +
	`  try { const out = run(await lib, ...m.args); self.postMessage({ id: m.id, out }, buffersOf(out)); }\n` +
	`  catch (e) { self.postMessage({ id: m.id, error: String((e && e.message) || e) }); }\n};`;

function createHook(spec: Spec, options: DecoderOptions): ((...args: any[]) => Promise<any>) & Disposable & { dispose(): void } {
	const files = options.files ?? spec.files;
	const path = options.path === undefined ? undefined : base(options.path);
	const own = options.module === undefined && path === undefined;
	const cores = (globalThis as { navigator?: { hardwareConcurrency?: number } }).navigator?.hardwareConcurrency ?? 2;
	let count = options.module !== undefined || typeof Worker === 'undefined' ? 0 : Math.max(0, Math.floor(options.workers ?? Math.min(4, Math.max(1, cores - 1))));
	// Wrapped in an array: Draco's module has a `then` that never calls back, so it must not be awaited itself.
	let local: Promise<[unknown]> | undefined;
	let wasm: Promise<ArrayBuffer> | undefined;
	let pool: Array<{ readonly worker: Worker; busy: number }> | undefined;
	let url: string | undefined;
	let next = 0;
	const jobs = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; at: { busy: number }; args: unknown[] }>();

	const onThread = (): Promise<[unknown]> =>
		(local ??= (async (): Promise<[unknown]> => {
			if (options.module !== undefined) {
				const m = (options.module instanceof Promise ? await options.module : options.module) as { initializeBasis?: () => void };
				m.initializeBasis?.();
				return [m];
			}
			if (own) return [(await spec.own())[0]];
			const [f, bytes] = await Promise.all([loadScript(path! + files.js, spec.global), (wasm ??= fetchBytes(path! + files.wasm))]);
			return [await spec.init(f, bytes)];
		})());

	const onPage = async (args: unknown[]): Promise<unknown> => {
		const [lib] = await onThread();
		return own ? (lib as (...a: unknown[]) => unknown)(...args) : spec.run(lib, ...args);
	};

	const workers = async (): Promise<NonNullable<typeof pool> | undefined> => {
		if (pool) return pool;
		if (!count) return undefined;
		const bytes = own ? undefined : await (wasm ??= fetchBytes(path! + files.wasm));
		const source = own ? (await spec.own())[1] : undefined;
		if (pool) return pool;
		try {
			url = URL.createObjectURL(new Blob([workerSource(spec, source)], { type: 'text/javascript' }));
			pool = Array.from({ length: count }, () => {
				const worker = new Worker(url!);
				if (!own) worker.postMessage({ js: path! + files.js, wasm: bytes });
				worker.onmessage = ({ data }: MessageEvent<{ id: number; out?: unknown; error?: string }>) => {
					const job = jobs.get(data.id);
					if (!job) return;
					jobs.delete(data.id);
					job.at.busy--;
					// ather3d's own decoder is sent as source text, which some build tools rewrite to need helpers the worker lacks.
					if (data.error !== undefined && own) onPage(job.args).then(job.resolve, job.reject);
					else if (data.error !== undefined) job.reject(new Error(data.error));
					else job.resolve(data.out);
				};
				// A worker that fails to start (a content security policy that refuses blob: workers): decode on this thread.
				worker.onerror = (e) => {
					e.preventDefault();
					const waiting = [...jobs.values()];
					jobs.clear();
					count = 0;
					dispose();
					for (const job of waiting) hook(...job.args).then(job.resolve, job.reject);
				};
				return { worker, busy: 0 };
			});
		} catch {
			count = 0;
			dispose();
			return undefined;
		}
		return pool;
	};

	const hook = async (...args: any[]): Promise<any> => {
		const p = await workers();
		if (!p) return onPage(args);
		const at = p.reduce((a, b) => (b.busy < a.busy ? b : a));
		at.busy++;
		const id = next++;
		// A copy of the input: it is often a view into the whole file, which must stay usable here.
		const input = args.map((a) => (ArrayBuffer.isView(a) ? (a as Uint8Array).slice() : a));
		return new Promise((resolve, reject) => {
			jobs.set(id, { resolve, reject, at, args });
			at.worker.postMessage({ id, args: input }, buffersOf(input[0]));
		});
	};
	const dispose = (): void => {
		for (const w of pool ?? []) w.worker.terminate();
		if (url) URL.revokeObjectURL(url);
		for (const job of jobs.values()) job.reject(new Error(`ather3d/gltf: the ${spec.name} was disposed`));
		jobs.clear();
		pool = undefined;
		url = undefined;
	};
	return Object.assign(hook, { dispose, [Symbol.dispose]: dispose });
}

/**
 * A `decodeDraco` hook for `loadGLB` / `loadGLTF` that decodes in Web Workers (`workers`), several meshes at once, so
 * big models don't stall the page. The loader decodes Draco without it too, on the calling thread. With `path` it
 * uses Google's WebAssembly decoder, which the app serves (as Three.js's `DRACOLoader` does):
 * `createDracoDecoder({ path: 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/' })`.
 */
export function createDracoDecoder(options: DecoderOptions = {}): DracoDecoder {
	return createHook(DRACO, options) as DracoDecoder;
}

/**
 * A `transcodeBasis` hook for `loadGLB` / `loadGLTF` that transcodes KTX2 textures in Web Workers (`workers`), to the
 * best compressed format the device samples (BC7, ASTC or ETC2), or to RGBA when it samples none. The loader
 * transcodes without it too, on the calling thread. With `path` it uses Binomial's WebAssembly transcoder, which the
 * app serves (as Three.js's `KTX2Loader` does): `createBasisTranscoder({ path: '/basis/' })`.
 */
export function createBasisTranscoder(options: DecoderOptions = {}): BasisTranscoder {
	return createHook(BASIS, options) as BasisTranscoder;
}
