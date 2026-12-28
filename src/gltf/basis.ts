// Transcodes Basis Universal textures (KHR_texture_basisu: KTX2 files with ETC1S or UASTC data) to the compressed
// formats devices sample, or to RGBA. The loader imports this file the first time a model has such a texture and no
// `transcodeBasis` option was given. Written from the Khronos specifications of both codecs
// (https://registry.khronos.org/KTX/specs/2.0/ktxspec.v2.html and the Khronos Data Format specification).
import type { TextureData } from '../core/index.ts';
import type { CompressedTextureFormat } from '../hal/index.ts';
import { zstdDecompress, type ZstdDecompress } from '../renderer/zstd.ts';
import type { KTX2Info } from './ktx2.ts';

type Transcode = (ktx2: Uint8Array, info: KTX2Info, formats: readonly CompressedTextureFormat[], video?: BasisVideo) => TextureData;
type Blocks = readonly [endpoints: Uint16Array, selectors: Uint16Array];

/** A video being played: the frame to transcode, and what the transcoder keeps between frames. */
export interface BasisVideo {
	frame: number;
	/** The shared codebooks (ETC1S). */
	book?: unknown;
	/** What it keeps for each mip level. */
	levels?: VideoLevel[];
}
interface VideoLevel {
	/** The last frame read. */
	shown?: number;
	/** That frame's color and alpha blocks, which the next can repeat. */
	last?: Array<Blocks | undefined>;
	/** Every frame's data (UASTC). */
	data?: Uint8Array;
}

/**
 * Makes the transcoder. Everything it needs is inside or passed in: `createBasisTranscoder()` also runs this
 * function's source text in Web Workers.
 */
export function basisTranscoder(zstd: ZstdDecompress): Transcode {
	const fail = (why = 'the data is damaged'): never => {
		throw new Error(`ather3d/gltf: Basis: ${why}`);
	};
	const clamp = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);
	/** Reads bits, lowest first; zeros past the end. */
	const reader = (b: Uint8Array, at = 0): ((n: number) => number) & { peek(n: number): number } => {
		let p = at * 8;
		const peek = (n: number): number => {
			const i = p >> 3;
			return ((b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> (p & 7)) & ((1 << n) - 1);
		};
		return Object.assign(
			(n: number): number => {
				const v = peek(n);
				p += n;
				return v;
			},
			{ peek },
		);
	};
	type Reader = ReturnType<typeof reader>;

	// ---- Writing blocks ----

	let out: Uint8Array, at = 0;
	/** Appends the low `n` bits of `v` to the block being written, at bit `at` of `out`. */
	const put = (v: number, n: number): void => {
		for (; n > 0; ) {
			const s = at & 7, k = Math.min(8 - s, n);
			out[at >> 3]! |= (v & ((1 << k) - 1)) << s;
			v >>>= k;
			at += k;
			n -= k;
		}
	};
	// BC7 modes: bits a color, bits an alpha, bits an index, and p-bits (1: shared by a pair, 2: one an endpoint).
	const BC7: Readonly<Record<number, readonly [number, number, number, number]>> = { 1: [6, 0, 3, 1], 2: [5, 0, 2, 0], 3: [7, 0, 2, 2], 5: [7, 8, 2, 0], 6: [7, 7, 4, 2], 7: [5, 5, 2, 2] };
	const BC7_WEIGHTS: Readonly<Record<number, readonly number[]>> = { 2: [0, 21, 43, 64], 3: [0, 9, 18, 27, 37, 46, 55, 64], 4: [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64] };
	const nearest = (list: readonly number[], w: number): number => list.reduce((best, x, i) => (Math.abs(x - w) < Math.abs(list[best]! - w) ? i : best), 0);
	/** `v` (8 bits) in `n` bits whose last is `p` (none: -1). */
	const quantize = (v: number, n: number, p: number): number => {
		const top = 2 ** n - 1;
		return p < 0 ? Math.round((v * top) / 255) : Math.min(top - 1 + p, Math.max(p, Math.round(((v * top) / 255 - p) / 2) * 2 + p));
	};
	const expand = (q: number, n: number): number => ((q << (8 - n)) | (q >> (2 * n - 8))) & 255;
	/**
	 * Appends a BC7 block. `ends`: per subset, the low RGBA then the high RGBA, 8 bits each; `index` and `alpha`: each
	 * texel's position between them; `subset`: its subset; `anchors`: each subset's texel whose index is a bit short.
	 */
	const bc7 = (mode: number, partition: number, rotation: number, ends: readonly number[][], index: Uint8Array, alpha: Uint8Array | undefined, subset: Uint8Array, anchors: readonly number[]): void => {
		const [cb, ab, ib, pb] = BC7[mode]!;
		const parts = ab ? 4 : 3, half = 1 << (ib - 1), top = 2 * half - 1;
		put(1 << mode, mode + 1);
		if (mode === 5) put(rotation, 2);
		if (ends.length > 1) put(partition, 6);
		const coded = ends.map((e, s) => {
			const bit = (from: number, to: number): number => {
				if (!pb) return -1;
				// Opaque stays opaque: 255 has its last bit set.
				if (mode === 6 && e[to - 1] === 255) return 1;
				const error = [0, 1].map((p) => {
					let sum = 0;
					for (let i = from; i < to; i++) if ((i & 3) < parts) sum += (expand(quantize(e[i]!, cb + 1, p), cb + 1) - e[i]!) ** 2;
					return sum;
				});
				return +(error[1]! < error[0]!);
			};
			const p = pb === 1 ? [bit(0, 8)] : [bit(0, 4), bit(4, 8)];
			const q = e.map((v, i) => {
				const b = p[pb === 1 ? 0 : i >> 2]!;
				return pb ? quantize(v, cb + 1, b) >> 1 : quantize(v, (i & 3) === 3 ? ab : cb, -1);
			});
			const swap = (from: number, to: number): void => {
				for (let i = from; i < to; i++) [q[i], q[i + 4]] = [q[i + 4]!, q[i]!];
			};
			if (index[anchors[s]!]! & half) {
				for (let i = 0; i < 16; i++) if (subset[i] === s) index[i] = top - index[i]!;
				swap(0, alpha ? 3 : 4);
				p.reverse();
			}
			if (alpha && alpha[0]! & half) {
				for (let i = 0; i < 16; i++) alpha[i] = top - alpha[i]!;
				swap(3, 4);
			}
			return { p, q };
		});
		for (let c = 0; c < parts; c++) for (const { q } of coded) put(q[c]!, c === 3 ? ab : cb), put(q[c + 4]!, c === 3 ? ab : cb);
		if (pb) for (const { p } of coded) for (const b of p) put(b, 1);
		for (const list of alpha ? [index, alpha] : [index]) for (let i = 0; i < 16; i++) put(list[i]!, anchors.includes(i) ? ib - 1 : ib);
	};
	const none = new Uint8Array(16);

	// ---- ETC1S ----

	const MODIFIERS = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]] as const;
	// The negative half of each of ETC2's alpha tables; the other half is -1 - x.
	const EAC = '369f37ad258d246d368c379b478b358b268a258a248a257a347a123a46893579';

	/** A decoder of canonical Huffman codes with these lengths. */
	const huffman = (lengths: readonly number[]): ((r: Reader) => number) => {
		const max = lengths.reduce((a, b) => Math.max(a, b), 0);
		if (max > 16) fail();
		const table = new Uint32Array(1 << max);
		for (let n = 1, code = 0; n <= max; n++, code <<= 1)
			lengths.forEach((l, s) => {
				if (l !== n) return;
				let r = 0;
				for (let i = 0; i < n; i++) r |= ((code >> i) & 1) << (n - 1 - i);
				for (; r < table.length; r += 1 << n) table[r] = s * 32 + n;
				code++;
			});
		return (r) => {
			const e = table[r.peek(max)]!;
			r(e & 31);
			return e >>> 5;
		};
	};
	const readHuffman = (r: Reader): ((r: Reader) => number) => {
		const count = r(14);
		if (!count) return () => fail();
		const order = [17, 18, 19, 20, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15, 16];
		const first = new Array<number>(21).fill(0);
		for (let i = 0, n = r(5); i < n && i < 21; i++) first[order[i]!] = r(3);
		const code = huffman(first);
		const lengths: number[] = [];
		while (lengths.length < count) {
			const c = code(r);
			if (c < 17) lengths.push(c);
			else {
				const n = c === 17 ? r(3) + 3 : c === 18 ? r(7) + 11 : c === 19 ? r(2) + 3 : r(7) + 7;
				const v = c < 19 ? 0 : (lengths[lengths.length - 1] ?? fail());
				for (let i = 0; i < n; i++) lengths.push(v);
			}
		}
		if (lengths.length !== count) fail();
		return huffman(lengths);
	};
	const vlc = (r: Reader, bits: number): number => {
		for (let v = 0, shift = 0; shift < 32; shift += bits) {
			v |= r(bits) << shift;
			if (!r(1)) return v;
		}
		return fail();
	};

	interface Codebooks {
		/** Per endpoint: 5-bit RGB and the intensity table. */
		readonly ends: Uint8Array;
		/** Per selector: 16 texels' colors, 0 to 3, darkest first, row by row. */
		readonly picks: Uint8Array;
		/** Reads one slice: each block's endpoint and selector. `last`: the frame before, in a video. */
		slice(from: number, size: number, w: number, h: number, last?: Blocks): Blocks;
	}
	/** Reads the codebooks every slice shares; `from`: where they start in the file. */
	const codebooks = (file: Uint8Array, from: number, images: number): Codebooks => {
		const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
		const endCount = dv.getUint16(from, true), pickCount = dv.getUint16(from + 2, true);
		const sizes = [4, 8, 12].map((o) => dv.getUint32(from + o, true));
		const start = from + 20 + images * 20;
		let r = reader(file, start);
		const colors = [readHuffman(r), readHuffman(r), readHuffman(r)], tables = readHuffman(r);
		const gray = r(1);
		const ends = new Uint8Array(endCount * 4);
		const last = [16, 16, 16, 0];
		for (let i = 0; i < endCount; i++) {
			last[3] = (last[3]! + tables(r)) & 7;
			for (let c = 0; c < (gray ? 1 : 3); c++) last[c] = (last[c]! + colors[last[c]! < 10 ? 0 : last[c]! < 22 ? 1 : 2]!(r)) & 31;
			ends.set(gray ? [last[0]!, last[0]!, last[0]!, last[3]!] : last, i * 4);
		}
		r = reader(file, start + sizes[0]!);
		if (r(2)) fail('global codebooks are not supported');
		const raw = r(1);
		const code = raw ? undefined : readHuffman(r);
		const picks = new Uint8Array(pickCount * 16);
		const bytes = [0, 0, 0, 0];
		for (let i = 0; i < pickCount; i++)
			for (let y = 0; y < 4; y++) {
				const v = (bytes[y] = raw || !i ? r(8) : bytes[y]! ^ code!(r));
				for (let x = 0; x < 4; x++) picks[i * 16 + y * 4 + x] = (v >> (x * 2)) & 3;
			}
		r = reader(file, start + sizes[0]! + sizes[1]!);
		const predict = readHuffman(r), delta = readHuffman(r), select = readHuffman(r), runs = readHuffman(r);
		const historySize = r(13);
		return {
			ends,
			picks,
			slice(from, size, w, h, last) {
				if (from + size > file.length) fail();
				const r = reader(file, from);
				const e = new Uint16Array(w * h), s = new Uint16Array(w * h);
				const history = new Uint16Array(historySize);
				const below = new Uint8Array(w);
				let rover = historySize >> 1, run = 0, repeat = 0, bits = 0, lastBits = 0, end = 0;
				for (let y = 0, i = 0; y < h; y++)
					for (let x = 0; x < w; x++, i++) {
						// How each block of a 2x2 group gets its endpoint: 2 bits a block.
						if (!(x & 1)) {
							if (y & 1) bits = below[x]!;
							else {
								if (repeat) repeat--;
								else {
									const v = predict(r);
									if (v === 256) repeat = vlc(r, 4) + 2;
									else lastBits = v;
								}
								bits = lastBits;
								below[x] = bits >> 4;
							}
						}
						const how = bits & 3;
						bits >>= 2;
						if ((how === 0 && !x) || (how === 1 && !y) || (how === 2 && !last && (!x || !y))) fail();
						if (how === 1) end = e[i - w]!;
						else if (how === 2) end = last ? last[0][i]! : e[i - w - 1]!;
						else if (how === 3) end = (end + delta(r)) % endCount;
						e[i] = end;
						let v = pickCount;
						if (last && how === 2) {
							if ((s[i] = last[1][i]!) >= pickCount || end >= endCount) fail();
							continue;
						}
						if (run) run--;
						else {
							v = select(r);
							if (v === pickCount + historySize) {
								const n = runs(r);
								run = (n === 63 ? vlc(r, 7) : n) + 2;
								v = pickCount;
							}
						}
						if (v < pickCount) {
							history[rover++] = v;
							if (rover === historySize) rover = historySize >> 1;
						} else {
							const k = v - pickCount;
							if (k >= historySize) fail();
							v = history[k]!;
							(history[k] = history[k >> 1]!), (history[k >> 1] = v);
						}
						if (v >= pickCount || end >= endCount) fail();
						s[i] = v;
					}
				return [e, s];
			},
		};
	};

	const transcodeETC1S = ({ ends, picks }: Codebooks, [color, alpha]: ReadonlyArray<Blocks | undefined>, target: string, w: number, h: number, width: number, height: number): void => {
		const [ce, cs] = color!;
		const [ae, as] = alpha ?? color!;
		/** An endpoint's 4 colors: the base moved along gray. */
		const colors: number[][] = [];
		const colorsOf = (e: number): number[] => {
			if (colors[e]) return colors[e]!;
			const [a, b] = MODIFIERS[ends[e * 4 + 3]!]!;
			return (colors[e] = [-b, -a, a, b].flatMap((m) => [0, 1, 2].map((c) => clamp(((ends[e * 4 + c]! << 3) | (ends[e * 4 + c]! >> 2)) + m))));
		};
		if (target === 'rgba') {
			for (let i = 0; i < w * h; i++) {
				const c = colorsOf(ce[i]!), a = colorsOf(ae[i]!);
				const x0 = (i % w) * 4, y0 = Math.floor(i / w) * 4;
				for (let y = 0; y < 4 && y0 + y < height; y++)
					for (let x = 0; x < 4 && x0 + x < width; x++) {
						const o = ((y0 + y) * width + x0 + x) * 4, k = picks[cs[i]! * 16 + y * 4 + x]! * 3;
						out[o] = c[k]!;
						out[o + 1] = c[k + 1]!;
						out[o + 2] = c[k + 2]!;
						out[o + 3] = alpha ? a[picks[as[i]! * 16 + y * 4 + x]! * 3 + 1]! : 255;
					}
			}
			return;
		}
		if (target === 'bc7') {
			// The colors lie nearly on a line, as BC7's do: from the darkest to the lightest the block uses, and where the
			// others are between them.
			const fits = new Map<number, { readonly low: number; readonly high: number; readonly at: number[] }>();
			const fit = (e: number, s: number, only: boolean): { readonly low: number; readonly high: number; readonly at: number[] } => {
				const [low, high] = span(s);
				const key = e * 32 + low * 8 + high * 2 + +only;
				const got = fits.get(key);
				if (got) return got;
				const c = colorsOf(e), weights = BC7_WEIGHTS[alpha ? 2 : 4]!, parts = only ? [1] : [0, 1, 2];
				const d = parts.map((k) => c[high * 3 + k]! - c[low * 3 + k]!);
				const len = d.reduce((s, v) => s + v * v, 0) || 1;
				const made = { low: low * 3, high: high * 3, at: [0, 1, 2, 3].map((i) => nearest(weights, (parts.reduce((s, k, j) => s + d[j]! * (c[i * 3 + k]! - c[low * 3 + k]!), 0) / len) * 64)) };
				fits.set(key, made);
				return made;
			};
			const spans: Array<readonly [number, number]> = [];
			/** The darkest and the lightest color a selector picks. */
			const span = (s: number): readonly [number, number] => {
				const used = picks.subarray(s * 16, s * 16 + 16);
				return (spans[s] ??= [Math.min(...used), Math.max(...used)]);
			};
			const index = new Uint8Array(16), alphaIndex = new Uint8Array(16);
			for (let i = 0; i < w * h; i++) {
				const f = fit(ce[i]!, cs[i]!, false), c = colorsOf(ce[i]!);
				const g = alpha ? fit(ae[i]!, as[i]!, true) : f, a = colorsOf(ae[i]!);
				for (let t = 0; t < 16; t++) {
					index[t] = f.at[picks[cs[i]! * 16 + t]!]!;
					alphaIndex[t] = g.at[picks[as[i]! * 16 + t]!]!;
				}
				bc7(alpha ? 5 : 6, 0, 0, [[c[f.low]!, c[f.low + 1]!, c[f.low + 2]!, alpha ? a[g.low + 1]! : 255, c[f.high]!, c[f.high + 1]!, c[f.high + 2]!, alpha ? a[g.high + 1]! : 255]], index, alpha ? alphaIndex : undefined, none, [0]);
			}
			return;
		}
		// ETC2: the color block is the data as it is; alpha gets the closest of ETC2's own 4-level sets.
		const bitsOf: number[] = [];
		const pickBits = (s: number): number => {
			if (bitsOf[s] !== undefined) return bitsOf[s]!;
			let v = 0;
			for (let t = 0; t < 16; t++) {
				const code = [3, 2, 0, 1][picks[s * 16 + t]!]!, bit = (t & 3) * 4 + (t >> 2);
				v |= (code & 1) << (24 - (bit & 8) + (bit & 7));
				v |= (code >> 1) << (8 - (bit & 8) + (bit & 7));
			}
			return (bitsOf[s] = v);
		};
		const sets = new Map<number, number[]>();
		/** An alpha endpoint as ETC2: base, multiplier and table, then the index of each of the 4 levels. */
		const alphaSet = (e: number): number[] => {
			const c = colorsOf(e), key = c[1]! * 0x1000000 + c[4]! * 0x10000 + c[7]! * 256 + c[10]!;
			const got = sets.get(key);
			if (got) return got;
			let best: number[] = [], least = Infinity;
			const levels = [1, 4, 7, 10].map((k) => c[k]!);
			for (let t = 0; t < 16; t++) {
				const half = [0, 1, 2, 3].map((k) => -parseInt(EAC[t * 4 + k]!, 16));
				const steps = [...half, ...half.map((v) => -1 - v)];
				const reach = half[3]!;
				const near = Math.round((levels[3]! - levels[0]!) / (-2 * reach - 1));
				for (let m = Math.max(1, near - 1); m <= Math.min(15, near + 1); m++) {
					const mid = levels[0]! - reach * m;
					for (const base of [mid, Math.round((levels[0]! + levels[3]! + m) / 2)]) {
						const b = clamp(base);
						let error = 0;
						const at = levels.map((v) => {
							let k = 0, off = Infinity;
							steps.forEach((s, i) => {
								const d = Math.abs(clamp(b + s * m) - v);
								if (d < off) (off = d), (k = i);
							});
							error += off * off;
							return k;
						});
						if (error < least) (least = error), (best = [b | (((m << 4) | t) << 8), ...at]);
					}
				}
			}
			sets.set(key, best);
			return best;
		};
		for (let i = 0; i < w * h; i++) {
			const o = i * 16;
			if (alpha) {
				const set = alphaSet(ae[i]!);
				out[o] = set[0]!;
				out[o + 1] = set[0]! >> 8;
				for (let t = 0, b = 16; t < 16; t++) {
					// Columns first, highest bit first.
					const v = set[1 + picks[as[i]! * 16 + (t & 3) * 4 + (t >> 2)]!]!;
					for (let k = 2; k >= 0; k--, b++) out[o + (b >> 3)]! |= ((v >> k) & 1) << (7 - (b & 7));
				}
			} else out[o] = 255, (out[o + 1] = 0x1d), out.fill(0xff, o + 2, o + 8), opaque(o);
			const e = ce[i]! * 4;
			for (let c = 0; c < 3; c++) out[o + 8 + c] = ends[e + c]! << 3;
			out[o + 11] = (ends[e + 3]! * 0x24) | 2;
			const v = pickBits(cs[i]!);
			for (let k = 0; k < 4; k++) out[o + 12 + k] = v >> (8 * k);
		}
	};
	/** ETC2 alpha of 255 everywhere: base 255, table 13's step 0. */
	const opaque = (o: number): void => {
		for (let t = 0, b = 16; t < 16; t++) for (let k = 2; k >= 0; k--, b++) if (k !== 2) out[o + (b >> 3)]! &= ~(1 << (7 - (b & 7)));
	};

	// ---- UASTC ----

	// Per mode: its prefix code and length, hint bits to skip, weight bits, subsets, planes, components, endpoint range,
	// and ASTC's block mode.
	const MODES = [
		[1, 4, 15, 4, 1, 1, 3, 19, 0x242], [0x35, 6, 15, 2, 1, 1, 3, 20, 0x42], [0x1d, 5, 15, 3, 2, 1, 3, 8, 0x53], [3, 5, 15, 2, 3, 1, 3, 7, 0x42],
		[0x13, 5, 15, 2, 2, 1, 3, 12, 0x42], [0xb, 5, 15, 3, 1, 1, 3, 20, 0x53], [0x1b, 5, 15, 2, 1, 2, 3, 18, 0x442], [7, 5, 15, 2, 2, 1, 3, 12, 0x42],
		[0x17, 5], [0xf, 5, 23, 2, 2, 1, 4, 8, 0x42], [2, 3, 17, 4, 1, 1, 4, 13, 0x242], [0, 2, 17, 2, 1, 2, 4, 13, 0x442],
		[6, 3, 17, 3, 1, 1, 4, 19, 0x53], [0x1f, 5, 23, 1, 1, 2, 4, 20, 0x441], [0xd, 5, 23, 2, 1, 1, 4, 20, 0x42], [5, 7, 23, 4, 1, 1, 2, 20, 0x242],
		[0x15, 6, 23, 2, 2, 1, 2, 20, 0x42], [0x25, 6, 23, 2, 1, 2, 2, 20, 0x442], [9, 4, 15, 5, 1, 1, 3, 11, 0x253],
	] as const;
	// Endpoint ranges: bits, then trits (3) or quints (5), and the constants ASTC scales them back to 8 bits with.
	const RANGES: Readonly<Record<number, readonly [number, number, string?, number?]>> = { 7: [2, 3, 'b000b0bb0', 93], 8: [4, 0], 11: [5, 0], 12: [3, 5, 'cb0000cbc', 26], 13: [4, 3, 'dcb000dcb', 22], 18: [5, 5, 'edcb0000e', 6], 19: [6, 3, 'fedcb000f', 5], 20: [8, 0] };
	// Partitions BC7 and ASTC share, in base 36: BC7's number, ASTC's seed, ASTC's subset for each of BC7's, then for
	// each BC7 subset after the first its texels and its anchor. Two subsets, three, and three that ASTC does with two.
	const PARTITIONS = [
		'000s0114gcf 010k010qywf 020g101b72f 030t011arsf 042j1013lsf 0509011ecsf 062z101ebsf 0720101apsf 08450113i8f 095o101ejwf 0a1e011e9sf 0b361019tsf 0cds101ejsf 0d0h101edcf 0e26011ek0f 0f13101beof 0h7010003y2 0in0100mbk8 0j170101qm2 0k4c01003w2 0l38010mq88 0m5u1009og8 0nd8100rtaf 0o7l0101os2 0pj01009ow8 0q9z010k862 0t6u10035c8 0w5f100xpmf 0xja101blcf 1gek1013quf',
		'04780120a2o814aof 082210202yo81beof 090w102035c81beof 0a4c120006o61edcf 0b531200dhg60qywf 0c0f0120k8660qywf 0dkp02106qq514gcf 0k00201006m31b0gf 0z9b20106qq50dhga 10p2102006o602yoa 1l7201202ioa11xof',
		'0a10010006o61edcf 0b1c0100dhg60qywf 001p10001qk31clcf 023t01014e8f0a348 084h10102yo81beof 0d5301006qq514gcf 016a0110rt430mps8 0x7t01112psf01qm3 148e10011z0f00qo6 0k8j010006m31b0gf 0ldb0010qyw30ni88 1mdr10000mo814gcf 03gh0011am8f005q3 0wgi01103r481apsf 1ngt1100iyod0sg0f 0ym7100002431apsf 0kmk110006m31b0gf 0erg01003u431apsf 0vrl1000rnkf0mq88',
	].map((list) =>
		list.split(' ').map((row) => {
			const n = (from: number, to: number): number => parseInt(row.slice(from, to), 36);
			const subsets = row.length === 11 ? 2 : 3;
			const map = [...row.slice(4, 4 + subsets)].map(Number), anchors = [0];
			const bc7 = new Uint8Array(16);
			for (let s = 1; s < subsets; s++) {
				const o = 4 + subsets + (s - 1) * 5;
				for (let i = 0; i < 16; i++) if ((n(o, o + 4) >> i) & 1) bc7[i] = s;
				anchors[s] = n(o + 4, o + 5);
			}
			const astc = bc7.map((s) => map[s]!);
			return { number: n(0, 2), seed: n(2, 4), map, bc7, anchors, astc, first: [0, 1, 2].map((s) => astc.indexOf(s)) };
		}),
	);
	const WHOLE = { number: 0, seed: 0, map: [0], bc7: none, anchors: [0], astc: none, first: [0] };
	const modeOf = Uint8Array.from({ length: 128 }, (_, i) => MODES.findIndex(([code, n]) => (i & ((1 << n) - 1)) === code) & 255);
	/** Per range, each stored value as 8 bits. */
	const unpacked: Uint8Array[] = [];
	for (const key of Object.keys(RANGES)) {
		const [bits, base, spread = '', scale = 0] = RANGES[+key]!;
		unpacked[+key] = Uint8Array.from({ length: (base || 1) << bits }, (_, v) => {
			if (!base) return bits === 8 ? v : (v << (8 - bits)) | (v >> (2 * bits - 8));
			let b = 0;
			for (const c of spread) b = b * 2 + (c === '0' ? 0 : (v >> (c.charCodeAt(0) - 97)) & 1);
			const a = v & 1 ? 511 : 0;
			return (a & 128) | ((((v >> bits) * scale + b) ^ a) >> 2);
		});
	}
	/** ASTC weights (0 to 64) of 1 to 5 bits. */
	const WEIGHTS = [1, 2, 3, 4, 5].map((n) =>
		Array.from({ length: 1 << n }, (_, v) => {
			let w = 0;
			for (let s = 6 - n; s > -n; s -= n) w |= s >= 0 ? v << s : v >> -s;
			return w > 32 ? w + 1 : w;
		}),
	);
	/** The BC7 index closest to each ASTC weight: `[weight bits - 1][BC7 index bits]`. */
	const toBC7 = WEIGHTS.map((list) => [2, 3, 4].map((n) => list.map((w) => nearest(BC7_WEIGHTS[n]!, w))));
	// How ASTC packs 5 trits in 8 bits and 3 quints in 7, inverted.
	const trits: number[] = [], quints: number[] = [];
	for (let t = 0; t < 256; t++) {
		let c = t & 31, d3 = (t >> 5) & 3, d4 = t >> 7;
		if (((t >> 2) & 7) === 7) (c = ((t >> 5) << 2) | (t & 3)), (d3 = d4 = 2);
		else if (d3 === 3) (d4 = 2), (d3 = t >> 7);
		const [a, b, e] = (c & 3) === 3 ? [((c >> 2) & 2) | ((c >> 2) & ~(c >> 3) & 1), c >> 4, 2] : ((c >> 2) & 3) === 3 ? [c & 3, 2, 2] : [(c & 2) | (c & ~(c >> 1) & 1), (c >> 2) & 3, c >> 4];
		trits[a! + b! * 3 + e! * 9 + d3 * 27 + d4 * 81] ??= t;
	}
	for (let t = 0; t < 128; t++) {
		let a = 4, b = 4, e: number;
		if ((t & 6) === 6 && !(t >> 5)) e = t & 1 ? 4 : t >> 3;
		else {
			e = (t & 6) === 6 ? 4 : t >> 5;
			const c = (t & 6) === 6 ? (t & 24) | ((~(t >> 5) & 3) << 1) | (t & 1) : t & 31;
			if ((c & 7) === 5) a = c >> 3;
			else (b = c >> 3), (a = c & 7);
		}
		quints[a + b * 5 + e * 25] ??= t;
	}
	/** For a flat BC7 mode 5 block: per 8-bit value, the 7-bit ends whose second step is closest. */
	const flat = Array.from({ length: 256 }, (_, v) => {
		let best = [0, 0], least = Infinity;
		for (let l = Math.max(0, (v >> 1) - 2); l <= Math.min(127, (v >> 1) + 2); l++)
			for (let h = l; h <= Math.min(127, l + 3); h++) {
				const d = Math.abs(((expand(l, 7) * 43 + expand(h, 7) * 21 + 32) >> 6) - v);
				if (d < least) (least = d), (best = [expand(l, 7), expand(h, 7)]);
			}
		return best;
	});

	const transcodeUASTC = (data: Uint8Array, target: string, w: number, h: number, width: number, height: number): void => {
		if (data.length < w * h * 16) fail();
		const code = new Uint8Array(18), weight = new Uint8Array(32), index = new Uint8Array(16), alpha = new Uint8Array(16);
		const texel = new Uint8Array(64);
		for (let i = 0; i < w * h; i++) {
			const r = reader(data, i * 16);
			const mode = modeOf[r.peek(7)]!;
			if (mode > 18) fail();
			const [, prefix, hints = 0, weightBits = 0, subsets = 1, planes = 1, parts = 4, range = 20, astcMode = 0] = MODES[mode]! as readonly number[];
			r(prefix!);
			const start = i * 128;
			at = start;
			if (mode === 8) {
				const c = [r(8), r(8), r(8), r(8)];
				if (target === 'astc') {
					put(0xfdfc, 16), put(0xffff, 16), put(0xffff, 16), put(0xffff, 16);
					for (const v of c) put(v * 257, 16);
				} else if (target === 'bc7') {
					const e = c.map((v, k) => (k < 3 ? flat[v]! : [v, v]));
					bc7(5, 0, 0, [[...e.map((v) => v[0]!), ...e.map((v) => v[1]!)]], index.fill(1), alpha.fill(0), none, [0]);
				} else for (let t = 0; t < 16; t++) texel.set(c, t * 4);
			} else {
				r(hints);
				let part: (typeof PARTITIONS)[number][number] = WHOLE;
				if (subsets > 1) part = PARTITIONS[mode === 7 ? 2 : subsets - 2]![r(subsets === 3 ? 4 : 5)] ?? fail();
				const second = planes === 2 ? (mode === 17 ? 3 : r(2)) : -1;
				// Endpoint values: the trits or quints in groups, then every value's bits.
				const [bits, base] = RANGES[range]!;
				const count = parts * 2 * subsets;
				const group = base === 3 ? 5 : 3;
				const digits: number[] = [];
				if (base)
					for (let k = 0; k < count; k += group) {
						const left = Math.min(group, count - k);
						for (let j = 0, v = r(base === 3 ? [0, 2, 4, 5, 7, 8][left]! : [0, 3, 5, 7][left]!); j < left; j++, v = Math.floor(v / base)) digits.push(v % base);
					}
				for (let k = 0; k < count; k++) code[k] = r(bits) | ((digits[k] ?? 0) << bits);
				for (let k = 0; k < 16 * planes; k++) {
					const t = planes === 2 ? k >> 1 : k;
					weight[k] = r(weightBits - +(part.first[part.astc[t]!] === t));
				}
				const value = unpacked[range]!;
				if (target === 'astc') {
					// Where the second end is darker ASTC would swap red and green for blue: turn the pair around.
					if (parts > 2)
						for (let s = 0; s < subsets; s++) {
							const o = s * parts * 2;
							let d = 0;
							for (let c = 0; c < 3; c++) d += value[code[o + c * 2 + 1]!]! - value[code[o + c * 2]!]!;
							if (d >= 0) continue;
							for (let c = 0; c < parts; c++) [code[o + c * 2], code[o + c * 2 + 1]] = [code[o + c * 2 + 1]!, code[o + c * 2]!];
							for (let k = 0; k < 16 * planes; k++) if (part.astc[planes === 2 ? k >> 1 : k] === s) weight[k] = (1 << weightBits) - 1 - weight[k]!;
						}
					const cem = parts * 4 - 4;
					put(astcMode, 11);
					put(subsets - 1, 2);
					if (subsets > 1) put(part.seed, 10), put(cem << 2, 6);
					else put(cem, 4);
					if (!base) for (let k = 0; k < count; k++) put(code[k]!, bits);
					else
						for (let k = 0; k < count; k += group) {
							let sum = 0;
							for (let j = group - 1; j >= 0; j--) sum = sum * base + (k + j < count ? code[k + j]! >> bits : 0);
							let packed = (base === 3 ? trits : quints)[sum]!;
							for (let j = 0; j < group && k + j < count; j++) {
								const n = base === 3 ? [2, 2, 1, 2, 1][j]! : [3, 2, 2][j]!;
								put(code[k + j]! & ((1 << bits) - 1), bits);
								put(packed & ((1 << n) - 1), n);
								packed >>= n;
							}
						}
					if (planes === 2) (at = start + 126 - 32 * weightBits), put(second, 2);
					// The weights run backwards from the block's end.
					for (let k = 0, b = start + 127; k < 16 * planes; k++) for (let j = 0; j < weightBits; j++, b--) out[b >> 3]! |= ((weight[k]! >> j) & 1) << (b & 7);
				} else {
					/** Each subset's low RGBA, then its high. */
					const ends = Array.from({ length: subsets }, (_, s) => {
						const v = (c: number, e: number): number => value[code[s * parts * 2 + c * 2 + e]!]!;
						return [0, 1].flatMap((e) => (parts === 2 ? [v(0, e), v(0, e), v(0, e), v(1, e)] : [v(0, e), v(1, e), v(2, e), parts === 4 ? v(3, e) : 255]));
					});
					if (target === 'bc7') {
						const to = planes === 2 ? 5 : [6, 6, 1, 2, 3, 6, 5, 2, 0, 7, 6, 5, 6, 5, 6, 6, 7, 5, 6][mode]!;
						const steps = toBC7[weightBits - 1]![BC7[to]![2] - 2]!;
						for (let t = 0; t < 16; t++) (index[t] = steps[weight[t * planes]!]!), (alpha[t] = steps[weight[t * planes + 1]!]!);
						const swapped = part.map.map((s) => [...ends[s]!]);
						// BC7's second plane is alpha, which a rotation swaps with the channel it is for.
						if (second >= 0) for (const e of swapped) for (const o of [0, 4]) [e[o + second], e[o + 3]] = [e[o + 3]!, e[o + second]!];
						bc7(to, part.number, (second + 1) & 3, swapped, index, planes === 2 ? alpha : undefined, part.bc7, part.anchors);
					} else {
						const steps = WEIGHTS[weightBits - 1]!;
						for (let t = 0; t < 16; t++)
							for (let c = 0; c < 4; c++) {
								const e = ends[part.astc[t]!]!, a = steps[weight[t * planes + +(c === second)]!]!;
								texel[t * 4 + c] = (e[c]! * 257 * (64 - a) + e[c + 4]! * 257 * a + 32) >> 14;
							}
					}
				}
			}
			if (target === 'rgba') {
				const x0 = (i % w) * 4, y0 = Math.floor(i / w) * 4;
				for (let y = 0; y < 4 && y0 + y < height; y++) for (let x = 0; x < 4 && x0 + x < width; x++) for (let c = 0; c < 4; c++) out[((y0 + y) * width + x0 + x) * 4 + c] = texel[(y * 4 + x) * 4 + c]!;
			}
		}
	};

	return (file, info, formats, video) => {
		const { codec, width, height, layers = 1, supercompression, hasAlpha } = info;
		const { levels } = info;
		const etc = codec === 'etc1s';
		if (codec === 'other' || supercompression > 2 || etc !== (supercompression === 1)) fail('not ETC1S or UASTC data');
		const best: CompressedTextureFormat = etc ? 'etc2-rgba8unorm' : 'astc-4x4-unorm';
		// Compressed textures need sizes that are multiples of 4.
		const format = width % 4 || height % 4 ? undefined : formats.find((f) => f === 'bc7-rgba-unorm' || f === best);
		const target = !format ? 'rgba' : format === 'bc7-rgba-unorm' ? 'bc7' : etc ? 'etc2' : 'astc';
		const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
		const shared = dv.getUint32(64, true);
		const book = etc ? ((video?.book as Codebooks | undefined) ?? codebooks(file, shared, info.levels * layers)) : undefined;
		if (video) video.book = book;
		const images = Array.from({ length: levels }, (_, level) => {
			const kept: VideoLevel | undefined = video && ((video.levels ??= [])[level] ??= {});
			const lw = Math.max(1, width >> level), lh = Math.max(1, height >> level);
			const w = Math.ceil(lw / 4), h = Math.ceil(lh / 4);
			const from = dv.getUint32(80 + level * 24, true), size = dv.getUint32(88 + level * 24, true);
			if (from + size > file.length) fail();
			out = new Uint8Array(target === 'rgba' ? lw * lh * 4 : w * h * 16);
			if (book) {
				at = 0;
				const u32 = (frame: number, k: number): number => dv.getUint32(shared + 20 + (level * layers + frame) * 20 + k * 4, true);
				const later = (frame: number): boolean => (u32(frame, 0) & 2) > 0;
				const read = (frame: number, last?: ReadonlyArray<Blocks | undefined>): Array<Blocks | undefined> =>
					[1, 3].map((k) => (k === 1 || (hasAlpha && u32(frame, 4)) ? book.slice(from + u32(frame, k), u32(frame, k + 1), w, h, last && (last[k >> 1] ?? [new Uint16Array(w * h), new Uint16Array(w * h)])) : undefined));
				let blocks: Array<Blocks | undefined>;
				if (video && kept && (info.frameRate || Array.from({ length: layers }, (_, f) => f).some(later))) {
					// Frames that repeat blocks of the one before: on from the last one read, or from a frame that stands alone.
					const { frame } = video, { shown = -2 } = kept;
					let f = frame;
					while (f > 0 && later(f) && f !== shown + 1) f--;
					blocks = kept.last ?? [];
					for (; f <= frame; f++) blocks = read(f, blocks);
					kept.last = blocks;
					kept.shown = frame;
				} else blocks = read(video?.frame ?? 0);
				transcodeETC1S(book, blocks, target, w, h, lw, lh);
			} else {
				const size1 = w * h * 16;
				let data = kept?.data;
				if (!data) {
					data = file.subarray(from, from + size);
					if (supercompression) data = zstd(data, size1 * layers);
					if (kept) kept.data = data;
				}
				transcodeUASTC(data.subarray((video?.frame ?? 0) * size1), target, w, h, lw, lh);
			}
			return out;
		});
		return { width, height, format: format ?? 'rgba8unorm', data: images[0]!, ...(levels > 1 ? { mipmaps: images.slice(1) } : {}) };
	};
}

let transcode: Transcode | undefined;
/** Transcodes one KTX2 texture, every mip level, on this thread. */
export const transcodeBasis: Transcode = (ktx2, info, formats, video) => (transcode ??= basisTranscoder(zstdDecompress))(ktx2, info, formats, video);
