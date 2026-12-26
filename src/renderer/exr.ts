import type { TextureData } from '../core/index.ts';

export interface DecodeEXROptions {
	/** Which part of a multi-part file to read: its index, or its `name` (default: the first image part). */
	readonly part?: number | string;
	/**
	 * The layer to read, such as `'left'` for `left.R`, `left.G`, ... (default: the channels with no layer, or, when
	 * none has color, the first layer that does).
	 */
	readonly layer?: string;
	/**
	 * One level of a tiled image's mip or ripmap levels, as the file stores it: `n` for mip level n, `[x, y]` for
	 * ripmap level x across and y down (default: level 0, with the levels the GPU's mip chain needs as `mipmaps`).
	 */
	readonly level?: number | readonly [number, number];
}

// Compression ids, as the header stores them, and the scanlines in each chunk.
const NAMES = ['NONE', 'RLE', 'ZIPS', 'ZIP', 'PIZ', 'PXR24', 'B44', 'B44A', 'DWAA', 'DWAB', 'HTJ2K256', 'HTJ2K32', 'LJ2K', 'ZSTD'];
const LINES = [1, 1, 1, 16, 32, 16, 32, 32, 32, 256, 256, 32, 256, 1];

/**
 * Undoes one chunk's compression: `src` is its stored bytes, the result `b.size` bytes laid out as `Block` says.
 * For deep parts `deep` is `true` for the sample-count table (one 4-byte value a pixel) and otherwise each line's
 * sample total; `channels` is then the part's channels, each with that many samples a line.
 */
export type EXRCodec = (src: Uint8Array, channels: readonly Channel[], b: Block, deep?: true | readonly number[]) => Uint8Array;
export type { Channel as EXRChannel, Block as EXRBlock };
/** OpenEXR 3.5's compressions, which `decodeEXR()` reads only once an app registers them (they cost more than the rest). */
const codecs: Array<EXRCodec | undefined> = [];
/** @internal Registers the decoder for compression `id`; see `useEXRZstd()` and `useEXRHTJ2K()`. */
export function registerEXRCodec(id: number, codec: EXRCodec): void {
	codecs[id] = codec;
}

interface Channel {
	readonly name: string;
	/** 0 uint, 1 half, 2 float. */
	readonly type: number;
	readonly bytes: number;
	readonly pLinear: boolean;
	readonly xs: number;
	readonly ys: number;
}

interface Header {
	readonly channels: Channel[];
	readonly compression: number;
	/** Data and display windows: x0, y0, x1, y1 (inclusive). */
	readonly data: number[];
	readonly display: number[];
	/** Tile size, level mode (0 one level, 1 mipmaps, 2 ripmaps) and rounding (0 down, 1 up), for tiled parts. */
	readonly tiles: { readonly w: number; readonly h: number; readonly mode: number; readonly round: number } | undefined;
	readonly deep: boolean;
	readonly name: string | undefined;
	/** Chromaticities (red, green, blue, white x and y), for luminance-chroma images. */
	readonly chroma: number[] | undefined;
	/** 0 latitude-longitude, 1 cube (`envmap`). */
	readonly envmap: number | undefined;
	readonly chunks: number | undefined;
}

/** A decoded image level: each channel's samples, at its own sampling, and where they start. */
interface Level {
	readonly x0: number;
	readonly y0: number;
	readonly w: number;
	readonly h: number;
	readonly planes: Float32Array[];
}

let halves: Float32Array | undefined;
/** The float value of half-float bits. */
function half(h: number): number {
	if (!halves) {
		halves = new Float32Array(65536);
		for (let i = 0; i < 65536; i++) {
			const e = (i >> 10) & 31, m = i & 1023, s = i & 32768 ? -1 : 1;
			halves[i] = e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
		}
	}
	return halves[h]!;
}

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
/** Half-float bits of `f`, rounded to nearest even (as OpenEXR's DWA decoder rounds). */
function toHalf(f: number): number {
	f32[0] = f;
	const x = u32[0]!;
	const sign = (x >>> 16) & 0x8000;
	const a = x & 0x7fffffff;
	if (a >= 0x47800000) return sign | (a > 0x7f800000 ? 0x7e00 : 0x7c00);
	if (a < 0x38800000) {
		f32[0] = Math.abs(f) + 0.5;
		return sign | (u32[0]! - 0x3f000000);
	}
	return sign | ((a + 0xfff + ((a >>> 13) & 1) - 0x38000000) >>> 13);
}

const fail = (why: string): never => {
	throw new Error(`ather3d: decodeEXR: ${why}`);
};

// ---- zlib (RFC 1950/1951) ----

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A Huffman table indexed by the next `max` bits (least significant first): symbol << 4 | code length. */
function huffman(lens: ArrayLike<number>): [Int32Array, number] {
	let max = 1;
	const count = new Uint16Array(16);
	for (let i = 0; i < lens.length; i++) (max = Math.max(max, lens[i]!)), (count[lens[i]!] = count[lens[i]!]! + 1);
	count[0] = 0;
	const next = new Uint16Array(16);
	for (let l = 1, code = 0; l < 16; l++) next[l] = code = (code + count[l - 1]!) << 1;
	const table = new Int32Array(1 << max);
	for (let s = 0; s < lens.length; s++) {
		const l = lens[s]!;
		if (!l) continue;
		let c = next[l]!, r = 0;
		next[l] = c + 1;
		for (let i = 0; i < l; i++) (r = (r << 1) | (c & 1)), (c >>= 1);
		for (let k = r; k < 1 << max; k += 1 << l) table[k] = (s << 4) | l;
	}
	return [table, max];
}

let fixed: [[Int32Array, number], [Int32Array, number]] | undefined;

/** Inflates a zlib stream of at most `size` bytes. */
function inflate(src: Uint8Array, size: number): Uint8Array {
	const out = new Uint8Array(size);
	let o = 0, p = 2, bb = 0, bc = 0;
	const need = (n: number): void => {
		// A code's lookup may peek a few bits past the end; a stream that reads further is cut short.
		while (bc < n) {
			if (p > src.length + 4) fail('zlib data ends early');
			(bb |= (src[p++] ?? 0) << bc), (bc += 8);
		}
	};
	const bits = (n: number): number => {
		need(n);
		const v = bb & ((1 << n) - 1);
		bb >>>= n;
		bc -= n;
		return v;
	};
	const room = (n: number): void => {
		if (o + n > size) fail('zlib data is longer than its block');
	};
	const sym = ([t, max]: [Int32Array, number]): number => {
		need(max);
		const e = t[bb & ((1 << max) - 1)]!;
		if (!(e & 15)) fail('bad deflate code');
		bb >>>= e & 15;
		bc -= e & 15;
		return e >> 4;
	};
	if (((src[0]! & 15) !== 8 || ((src[0]! << 8) | src[1]!) % 31) && src.length) fail('not a zlib stream');
	for (let last = 0; !last; ) {
		last = bits(1);
		const type = bits(2);
		if (type === 0) {
			bb >>>= bc & 7;
			bc -= bc & 7;
			const len = bits(16);
			bits(16);
			room(len);
			let n = len;
			while (n && bc >= 8) (out[o++] = bits(8)), n--;
			if (p + n > src.length) fail('zlib data ends early');
			out.set(src.subarray(p, p + n), o);
			(o += n), (p += n);
			continue;
		}
		if (type === 3) fail('bad deflate block');
		let lit: [Int32Array, number], dist: [Int32Array, number];
		if (type === 1) {
			fixed ??= [huffman(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))), huffman(new Array<number>(30).fill(5))];
			[lit, dist] = fixed;
		} else {
			const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4;
			const cl = new Uint8Array(19);
			for (let i = 0; i < nc; i++) cl[ORDER[i]!] = bits(3);
			const ct = huffman(cl);
			const lens = new Uint8Array(nl + nd);
			for (let i = 0; i < nl + nd; ) {
				const s = sym(ct);
				if (s < 16) lens[i++] = s;
				else {
					const [v, n] = s === 16 ? [lens[i - 1] ?? 0, 3 + bits(2)] : s === 17 ? [0, 3 + bits(3)] : [0, 11 + bits(7)];
					if (i + n > nl + nd) fail('bad deflate lengths');
					lens.fill(v, i, i + n);
					i += n;
				}
			}
			lit = huffman(lens.subarray(0, nl));
			dist = huffman(lens.subarray(nl));
		}
		for (;;) {
			const s = sym(lit);
			if (s < 256) {
				room(1);
				out[o++] = s;
			} else if (s === 256) break;
			else {
				const len = LBASE[s - 257]! + bits(LEXT[s - 257]!);
				const ds = sym(dist);
				const d = DBASE[ds]! + bits(DEXT[ds]!);
				if (d > o) fail('bad deflate distance');
				room(len);
				for (let i = 0; i < len; i++, o++) out[o] = out[o - d]!;
			}
		}
	}
	return out.subarray(0, o);
}

/** Undoes ZIP's and RLE's byte transforms: deltas from the byte before (+128), then two halves interleaved. */
function unpredict(t: Uint8Array): Uint8Array {
	for (let i = 1; i < t.length; i++) t[i] = (t[i - 1]! + t[i]! - 128) & 255;
	const out = new Uint8Array(t.length);
	const h = (t.length + 1) >> 1;
	for (let i = 0; i < t.length; i++) out[i] = t[i & 1 ? h + (i >> 1) : i >> 1]!;
	return out;
}

/** OpenEXR's run-length code: a negative count n is -n literal bytes; else the next byte, n + 1 times. */
function unrle(src: Uint8Array, size: number): Uint8Array {
	const out = new Uint8Array(size);
	let o = 0;
	for (let p = 0; p < src.length; ) {
		const n = (src[p++]! << 24) >> 24;
		if (n < 0) {
			if (o - n > size || p - n > src.length) fail('RLE data overflows its block');
			out.set(src.subarray(p, p - n), o);
			(o -= n), (p -= n);
		} else {
			if (o + n + 1 > size) fail('RLE data overflows its block');
			out.fill(src[p++]!, o, o + n + 1);
			o += n + 1;
		}
	}
	return out;
}

// ---- PIZ: Huffman-coded, wavelet-transformed 16-bit values (and the static Huffman code DWA reuses) ----

/** Decodes `count` 16-bit values of OpenEXR's static Huffman code at `src[p]`. */
function unhuffman(src: Uint8Array, p: number, length: number, count: number): Uint16Array {
	const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
	const start = p;
	const im = dv.getUint32(p, true), iM = dv.getUint32(p + 4, true), nBits = dv.getUint32(p + 12, true);
	p += 20;
	if (im >= 65537 || iM >= 65537) fail('bad PIZ Huffman table');
	const lens = new Uint8Array(65537);
	const codes = new Float64Array(65537);
	let c = 0, lc = 0;
	const fill = (): void => {
		c = ((c << 8) | (src[p++] ?? 0)) >>> 0;
		lc += 8;
	};
	const take = (n: number): number => {
		while (lc < n) fill();
		lc -= n;
		const v = (c >>> lc) & ((1 << n) - 1);
		c = lc ? c & (0xffffffff >>> (32 - lc)) : 0;
		return v;
	};
	// The code lengths: 6 bits each, 59 to 62 for short runs of zeros, 63 and 8 more bits for long ones.
	for (let i = im; i <= iM; i++) {
		if (p - start > length) fail('PIZ Huffman table overflows');
		const l = take(6);
		if (l === 63 || l >= 59) {
			const run = l === 63 ? take(8) + 6 : l - 57;
			if (i + run > iM + 1) fail('PIZ Huffman table overflows');
			i += run - 1;
		} else lens[i] = l;
	}
	// Canonical codes: longest first.
	const n = new Float64Array(59);
	for (let i = 0; i < 65537; i++) n[lens[i]!] = n[lens[i]!]! + 1;
	for (let l = 58, k = 0; l > 0; l--) {
		const nk = Math.floor((k + n[l]!) / 2);
		n[l] = k;
		k = nk;
	}
	const decLen = new Uint8Array(16384), decLit = new Int32Array(16384);
	const long: Array<number[] | undefined> = [];
	for (let s = im; s <= iM; s++) {
		const l = lens[s]!;
		if (!l) continue;
		const code = (codes[s] = n[l]!++);
		if (code >= 2 ** l) fail('bad PIZ Huffman code');
		if (l > 14) {
			if (l > 25) fail('PIZ Huffman codes longer than 25 bits are not supported');
			(long[Math.floor(code / 2 ** (l - 14))] ??= []).push(s);
		} else {
			for (let k = code * 2 ** (14 - l), e = (code + 1) * 2 ** (14 - l); k < e; k++) {
				if (decLen[k]) fail('bad PIZ Huffman table');
				(decLen[k] = l), (decLit[k] = s);
			}
		}
	}
	const out = new Uint16Array(count);
	let o = 0;
	const emit = (s: number): void => {
		if (s === iM) {
			// The run code: the last value, 8 bits' worth more times.
			if (lc < 8) fill();
			lc -= 8;
			const r = (c >>> lc) & 255;
			c = lc ? c & (0xffffffff >>> (32 - lc)) : 0;
			if (o + r > count || o === 0) fail('PIZ run overflows its block');
			out.fill(out[o - 1]!, o, o + r);
			o += r;
		} else {
			if (o >= count) fail('PIZ data overflows its block');
			out[o++] = s;
		}
	};
	c = lc = 0;
	const end = p + Math.ceil(nBits / 8);
	if (end > src.length) fail('PIZ data ends early');
	while (p < end) {
		fill();
		while (lc >= 14) {
			const k = (c >>> (lc - 14)) & 16383;
			const l = decLen[k]!;
			if (l) {
				lc -= l;
				c &= 0xffffffff >>> (32 - lc) || 0;
				if (!lc) c = 0;
				emit(decLit[k]!);
				continue;
			}
			const candidates = long[k] ?? fail('bad PIZ Huffman code');
			let found = false;
			for (const s of candidates) {
				const sl = lens[s]!;
				while (lc < sl && p < end) fill();
				if (lc >= sl && (c >>> (lc - sl)) % 2 ** sl === codes[s]) {
					lc -= sl;
					c = lc ? c & (0xffffffff >>> (32 - lc)) : 0;
					emit(s);
					found = true;
					break;
				}
			}
			if (!found) fail('bad PIZ Huffman code');
		}
	}
	const pad = (8 - nBits) & 7;
	c >>>= pad;
	lc -= pad;
	while (lc > 0) {
		const k = (c << (14 - lc)) & 16383;
		const l = decLen[k]!;
		if (!l || l > lc) fail('bad PIZ Huffman tail');
		lc -= l;
		c = lc ? c & (0xffffffff >>> (32 - lc)) : 0;
		emit(decLit[k]!);
	}
	if (o !== count) fail('PIZ data ends early');
	return out;
}

/** Undoes PIZ's 2D Haar wavelet on `nx` × `ny` values at `buf[j]`, `ox` and `oy` apart. */
function unwavelet(buf: Uint16Array, j: number, nx: number, ox: number, ny: number, oy: number, mx: number): void {
	const w14 = mx < 1 << 14;
	let a = 0, b = 0;
	const dec = (l: number, h: number): void => {
		if (w14) {
			const ls = (l << 16) >> 16, hs = (h << 16) >> 16;
			a = ls + (hs & 1) + (hs >> 1);
			b = a - hs;
		} else {
			b = (l - (h >> 1)) & 65535;
			a = (h + b - 32768) & 65535;
		}
	};
	const n = Math.min(nx, ny);
	let p = 1;
	while (p <= n) p <<= 1;
	p >>= 1;
	let p2 = p;
	p >>= 1;
	while (p >= 1) {
		let py = j;
		const ey = j + oy * (ny - p2);
		const oy1 = oy * p, oy2 = oy * p2, ox1 = ox * p, ox2 = ox * p2;
		for (; py <= ey; py += oy2) {
			let px = py;
			const ex = py + ox * (nx - p2);
			for (; px <= ex; px += ox2) {
				const p01 = px + ox1, p10 = px + oy1, p11 = p10 + ox1;
				dec(buf[px]!, buf[p10]!);
				const i00 = a, i10 = b;
				dec(buf[p01]!, buf[p11]!);
				const i01 = a, i11 = b;
				dec(i00, i01);
				(buf[px] = a), (buf[p01] = b);
				dec(i10, i11);
				(buf[p10] = a), (buf[p11] = b);
			}
			if (nx & p) {
				const p10 = px + oy1;
				dec(buf[px]!, buf[p10]!);
				(buf[px] = a), (buf[p10] = b);
			}
		}
		if (ny & p) {
			let px = py;
			const ex = py + ox * (nx - p2);
			for (; px <= ex; px += ox2) {
				const p01 = px + ox1;
				dec(buf[px]!, buf[p01]!);
				(buf[px] = a), (buf[p01] = b);
			}
		}
		p2 = p;
		p >>= 1;
	}
}

// ---- Blocks ----

/** The samples of a channel at `s` apart in [a, b]. */
const samples = (s: number, a: number, b: number): number => Math.floor(b / s) - Math.floor((a - 1) / s);

/**
 * A chunk's pixels as OpenEXR stores them uncompressed: per scanline, per channel that has samples on it, its
 * samples. `rows[c]` is where each of channel c's rows starts, `nx[c]` its samples a row.
 */
interface Block {
	readonly x0: number;
	readonly y0: number;
	readonly x1: number;
	readonly y1: number;
	readonly size: number;
	readonly rows: number[][];
	readonly nx: number[];
	readonly ny: number[];
}

function block(channels: readonly Channel[], x0: number, y0: number, x1: number, y1: number): Block {
	const rows = channels.map((): number[] => []);
	const nx = channels.map((c) => samples(c.xs, x0, x1));
	let size = 0;
	for (let y = y0; y <= y1; y++) {
		channels.forEach((c, i) => {
			if (((y % c.ys) + c.ys) % c.ys) return;
			rows[i]!.push(size);
			size += nx[i]! * c.bytes;
		});
	}
	return { x0, y0, x1, y1, size, rows, nx, ny: rows.map((r) => r.length) };
}

function unpiz(src: Uint8Array, channels: readonly Channel[], b: Block): Uint8Array {
	const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
	const lo = dv.getUint16(0, true), hi = dv.getUint16(2, true);
	if (hi >= 8192) fail('bad PIZ bitmap');
	const bitmap = new Uint8Array(8192);
	let p = 4;
	if (lo <= hi) {
		bitmap.set(src.subarray(p, p + hi - lo + 1), lo);
		p += hi - lo + 1;
	}
	// The values present, in order: the wavelet works on their indices.
	const lut = new Uint16Array(65536);
	let k = 0;
	for (let i = 0; i < 65536; i++) if (i === 0 || bitmap[i >> 3]! & (1 << (i & 7))) lut[k++] = i;
	const max = k - 1;
	const length = dv.getUint32(p, true);
	const values = unhuffman(src, p + 4, length, b.size / 2);
	let start = 0;
	channels.forEach((c, i) => {
		const w = c.bytes / 2;
		for (let j = 0; j < w; j++) unwavelet(values, start + j, b.nx[i]!, w, b.ny[i]!, b.nx[i]! * w, max);
		start += b.nx[i]! * b.ny[i]! * w;
	});
	for (let i = 0; i < values.length; i++) values[i] = lut[values[i]!]!;
	// Channel by channel, into scanline order.
	const out = new Uint8Array(b.size);
	start = 0;
	channels.forEach((c, i) => {
		const n = b.nx[i]! * c.bytes;
		b.rows[i]!.forEach((at, r) => {
			for (let x = 0; x < n / 2; x++) {
				const v = values[start + r * (n / 2) + x]!;
				(out[at + 2 * x] = v & 255), (out[at + 2 * x + 1] = v >> 8);
			}
		});
		start += (n / 2) * b.ny[i]!;
	});
	return out;
}

function unpxr24(src: Uint8Array, channels: readonly Channel[], b: Block): Uint8Array {
	const raw = inflate(src, b.size);
	const out = new Uint8Array(b.size);
	const dv = new DataView(out.buffer);
	let p = 0;
	for (let y = b.y0; y <= b.y1; y++) {
		channels.forEach((c, i) => {
			if (((y % c.ys) + c.ys) % c.ys) return;
			const n = b.nx[i]!;
			const at = b.rows[i]![Math.floor(y / c.ys) - Math.ceil(b.y0 / c.ys)]!;
			const planes = c.type === 1 ? 2 : c.type === 2 ? 3 : 4;
			if (p + n * planes > raw.length) fail('PXR24 data ends early');
			let v = 0;
			for (let x = 0; x < n; x++) {
				let d = 0;
				for (let k = 0; k < planes; k++) d = d * 256 + raw[p + k * n + x]!;
				if (c.type === 1) dv.setUint16(at + 2 * x, (v = (v + d) & 65535), true);
				else dv.setUint32(at + 4 * x, (v = (v + (c.type === 2 ? d * 256 : d)) >>> 0), true);
			}
			p += n * planes;
		});
	}
	return out;
}

let logs: Uint16Array | undefined;

function unb44(src: Uint8Array, channels: readonly Channel[], b: Block, flat: boolean): Uint8Array {
	const out = new Uint8Array(b.size);
	const s = new Int32Array(16);
	let p = 0;
	channels.forEach((c, i) => {
		const nx = b.nx[i]!, ny = b.ny[i]!, rows = b.rows[i]!;
		if (c.type !== 1) {
			for (const at of rows) out.set(src.subarray(p, (p += nx * c.bytes)), at);
			return;
		}
		for (let by = 0; by < ny; by += 4) {
			for (let bx = 0; bx < nx; bx += 4) {
				if (p + 3 > src.length) fail('B44 data ends early');
				if (flat && src[p + 2]! >= 52) {
					s.fill((src[p]! << 8) | src[p + 1]!);
					p += 3;
				} else {
					const d = src.subarray(p, (p += 14));
					if (d.length < 14) fail('B44 data ends early');
					const shift = d[2]! >> 2, bias = 0x20 << shift;
					const step = (from: number, bits: number): number => (from + (bits & 0x3f) * (1 << shift) - bias) & 0xffff;
					s[0] = (d[0]! << 8) | d[1]!;
					s[4] = step(s[0]!, (d[2]! << 4) | (d[3]! >> 4));
					s[8] = step(s[4]!, (d[3]! << 2) | (d[4]! >> 6));
					s[12] = step(s[8]!, d[4]!);
					for (let r = 0; r < 3; r++) {
						const q = 5 + 3 * r;
						s[1 + r] = step(s[r]!, d[q]! >> 2);
						s[5 + r] = step(s[4 + r]!, (d[q]! << 4) | (d[q + 1]! >> 4));
						s[9 + r] = step(s[8 + r]!, (d[q + 1]! << 2) | (d[q + 2]! >> 6));
						s[13 + r] = step(s[12 + r]!, d[q + 2]!);
					}
				}
				for (let k = 0; k < 16; k++) {
					// Ordered magnitudes back to half bits; perceptually linear channels were stored as exp(x / 8).
					let h = s[k]! & 0x8000 ? s[k]! & 0x7fff : ~s[k]! & 0xffff;
					if (c.pLinear) {
						if (!logs) {
							logs = new Uint16Array(65536);
							for (let v = 0; v < 65536; v++) logs[v] = (v & 0x7c00) === 0x7c00 || v > 0x8000 || !half(v) ? 0 : toHalf(8 * Math.log(half(v)));
						}
						h = logs[h]!;
					}
					const x = bx + (k & 3), y = by + (k >> 2);
					if (x < nx && y < ny) (out[rows[y]! + 2 * x] = h & 255), (out[rows[y]! + 2 * x + 1] = h >> 8);
				}
			}
		}
	});
	return out;
}

// ---- DWA: lossy DCT for color, RLE and zlib for the rest ----

// Which channels are DCT-coded, and the color sets turned from Y'CbCr back to RGB: suffix, scheme (0 zlib,
// 1 lossy DCT, 2 RLE), type, color index (-1 none) and whether case is ignored. Version 1 files use these.
const LEGACY_RULES: ReadonlyArray<readonly [string, number, number, number, boolean]> = [
	...['r', 'red'].flatMap((n) => [1, 2].map((t) => [n, 1, t, 0, true] as const)),
	...['g', 'grn', 'green'].flatMap((n) => [1, 2].map((t) => [n, 1, t, 1, true] as const)),
	...['b', 'blu', 'blue'].flatMap((n) => [1, 2].map((t) => [n, 1, t, 2, true] as const)),
	...[1, 2].map((t) => ['y', 1, t, -1, true] as const),
	...['by', 'ry'].flatMap((n) => [1, 2].map((t) => [n, 2, t, -1, true] as const)),
	...[0, 1, 2].map((t) => ['a', 2, t, -1, true] as const),
];

// The zig-zag order of a DCT block's coefficients.
const ZIGZAG = [0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53, 10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63];

let toLinear: Uint16Array | undefined;

/** OpenEXR's 8×8 inverse DCT, in place (its constants, so results match it). */
function idct(d: Float32Array): void {
	const a = 0.5 * Math.cos(3.14159 / 4), b = 0.5 * Math.cos(3.14159 / 16), c = 0.5 * Math.cos(3.14159 / 8);
	const e = 0.5 * Math.cos((3 * 3.14159) / 16), f = 0.5 * Math.cos((5 * 3.14159) / 16), g = 0.5 * Math.cos((3 * 3.14159) / 8), h = 0.5 * Math.cos((7 * 3.14159) / 16);
	for (let pass = 0; pass < 2; pass++) {
		for (let k = 0; k < 8; k++) {
			const [o, s] = pass ? [k, 8] : [k * 8, 1];
			const x = (i: number): number => d[o + i * s]!;
			const al0 = c * x(2), al1 = g * x(2), al2 = c * x(6), al3 = g * x(6);
			const be0 = b * x(1) + e * x(3) + f * x(5) + h * x(7);
			const be1 = e * x(1) - h * x(3) - b * x(5) - f * x(7);
			const be2 = f * x(1) - b * x(3) + h * x(5) + e * x(7);
			const be3 = h * x(1) - f * x(3) + e * x(5) - b * x(7);
			const th0 = a * (x(0) + x(4)), th3 = a * (x(0) - x(4)), th1 = al0 + al3, th2 = al1 - al2;
			const ga0 = th0 + th1, ga1 = th3 + th2, ga2 = th3 - th2, ga3 = th0 - th1;
			const r = [ga0 + be0, ga1 + be1, ga2 + be2, ga3 + be3, ga3 - be3, ga2 - be2, ga1 - be1, ga0 - be0];
			for (let i = 0; i < 8; i++) d[o + i * s] = r[i]!;
		}
	}
}

function undwa(src: Uint8Array, channels: readonly Channel[], b: Block): Uint8Array {
	const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
	const u64 = (at: number): number => dv.getUint32(at, true) + dv.getUint32(at + 4, true) * 2 ** 32;
	const [version, unknownRaw, unknownSize, acSize, dcSize, rleSize, rleCoded, rleRaw, acCount, dcCount, acCompression] = Array.from({ length: 11 }, (_, i) => u64(i * 8)) as number[];
	let p = 88;
	let rules: ReadonlyArray<readonly [string, number, number, number, boolean]> = LEGACY_RULES;
	if (version! >= 2) {
		const end = p + dv.getUint16(p, true);
		p += 2;
		const list: Array<readonly [string, number, number, number, boolean]> = [];
		while (p < end) {
			let name = '';
			while (src[p]) name += String.fromCharCode(src[p++]!);
			const v = src[++p]!;
			list.push([name, (v >> 2) & 3, src[p + 1]!, (v >> 4) - 1, !!(v & 1)]);
			p += 2;
		}
		rules = list;
	} else if (version !== 1) fail(`DWA version ${version} is not supported`);
	// Classify the channels: the last rule that matches a channel's name (past its layer) and type wins.
	const scheme = channels.map(() => 0);
	const sets: number[][] = [];
	const setOf = new Map<string, number[]>();
	channels.forEach((c, i) => {
		const suffix = c.name.slice(c.name.lastIndexOf('.') + 1);
		const layer = c.name.slice(0, c.name.lastIndexOf('.') + 1);
		for (const [name, sc, type, csc, nocase] of rules) {
			if (type !== c.type || (nocase ? suffix.toLowerCase() !== name.toLowerCase() : suffix !== name)) continue;
			scheme[i] = sc;
			if (csc >= 0) {
				let set = setOf.get(layer);
				if (!set) setOf.set(layer, (set = [-1, -1, -1])), sets.push(set);
				set[csc] = i;
			}
		}
	});
	const unknown = unknownSize! > 0 ? inflate(src.subarray(p, p + unknownSize!), unknownRaw!) : new Uint8Array(0);
	p += unknownSize!;
	let ac: Uint16Array = new Uint16Array(0);
	if (acSize! > 0) {
		if (acCompression === 0) ac = unhuffman(src, p, acSize!, acCount!);
		else {
			const raw = inflate(src.subarray(p, p + acSize!), acCount! * 2);
			ac = new Uint16Array(acCount!);
			for (let i = 0; i < acCount!; i++) ac[i] = raw[2 * i]! | (raw[2 * i + 1]! << 8);
		}
	}
	p += acSize!;
	let dc: Uint16Array = new Uint16Array(0);
	if (dcSize! > 0) {
		const raw = unpredict(inflate(src.subarray(p, p + dcSize!), dcCount! * 2).slice());
		dc = new Uint16Array(dcCount!);
		for (let i = 0; i < dcCount!; i++) dc[i] = raw[2 * i]! | (raw[2 * i + 1]! << 8);
	}
	p += dcSize!;
	const rle = rleRaw! > 0 ? unrle(inflate(src.subarray(p, p + rleSize!), rleCoded!), rleRaw!) : new Uint8Array(0);

	const out = new Uint8Array(b.size);
	const odv = new DataView(out.buffer);
	const done = channels.map(() => false);
	// DCT channels: each color set (three channels, turned back to RGB), then the others; AC values are read in
	// that order, and DC values a component at a time.
	let acAt = 0, dcAt = 0;
	const dct = (members: number[], csc: boolean): void => {
		const ci = members[0]!;
		const w = b.nx[ci]!, h = b.ny[ci]!;
		const bw = Math.ceil(w / 8), bh = Math.ceil(h / 8);
		const blocks = members.map(() => new Float32Array(64));
		const zig = new Uint16Array(64);
		toLinear ??= (() => {
			const t = new Uint16Array(65536);
			const base = 2.7182818 ** 2.2;
			for (let i = 1; i < 65536; i++) {
				if ((i & 0x7c00) === 0x7c00) continue;
				const v = Math.abs(half(i));
				const lin = v <= 1 ? v ** 2.2 : base ** (v - 1);
				t[i] = toHalf(half(i) < 0 ? -lin : lin);
			}
			return t;
		})();
		for (let by = 0; by < bh; by++) {
			for (let bx = 0; bx < bw; bx++) {
				members.forEach((_, m) => {
					zig.fill(0);
					zig[0] = dc[dcAt + m * bw * bh + by * bw + bx] ?? fail('DWA DC data ends early');
					for (let k = 1; k < 64; acAt++) {
						const v = ac[acAt] ?? fail('DWA AC data ends early');
						if (v === 0xff00) k = 64;
						else if (v >> 8 === 0xff) k += v & 0xff;
						else zig[k++] = v;
					}
					const d = blocks[m]!;
					for (let k = 0; k < 64; k++) d[k] = half(zig[ZIGZAG[k]!]!);
					idct(d);
				});
				if (csc) {
					const [y, cb, cr] = blocks as [Float32Array, Float32Array, Float32Array];
					for (let k = 0; k < 64; k++) {
						const Y = y[k]!, B = cb[k]!, R = cr[k]!;
						y[k] = Y + 1.5747 * R;
						cb[k] = Y - 0.1873 * B - 0.4682 * R;
						cr[k] = Y + 1.8556 * B;
					}
				}
				members.forEach((c, m) => {
					const d = blocks[m]!;
					const ch = channels[c]!;
					for (let k = 0; k < 64; k++) {
						const x = bx * 8 + (k & 7), y = by * 8 + (k >> 3);
						if (x >= w || y >= h) continue;
						let hv = toHalf(d[k]!);
						// A color set is always stored perceptually (OpenEXR's CSC decoder ignores pLinear).
						if (csc || !ch.pLinear) hv = toLinear![hv]!;
						const at = b.rows[c]![y]!;
						if (ch.type === 2) odv.setFloat32(at + 4 * x, half(hv), true);
						else odv.setUint16(at + 2 * x, hv, true);
					}
				});
			}
		}
		dcAt += members.length * bw * bh;
		for (const c of members) done[c] = true;
	};
	for (const set of sets) if (set.every((c) => c >= 0)) dct(set, true);
	channels.forEach((_, i) => {
		if (!done[i] && scheme[i] === 1) dct([i], false);
	});
	// RLE and zlib channels: one after another, each channel's rows together (an RLE channel's split into a plane
	// per byte of a sample), as OpenEXR's DwaCompressor lays them out.
	let rleAt = 0, u = 0;
	channels.forEach((c, i) => {
		const n = b.nx[i]!, size = n * b.ny[i]!;
		if (scheme[i] === 2) {
			if (rleAt + size * c.bytes > rle.length) fail('DWA RLE data ends early');
			b.rows[i]!.forEach((at, r) => {
				for (let x = 0; x < n; x++) for (let k = 0; k < c.bytes; k++) out[at + x * c.bytes + k] = rle[rleAt + k * size + r * n + x]!;
			});
			rleAt += size * c.bytes;
		} else if (scheme[i] === 0 && !done[i]) {
			if (u + size * c.bytes > unknown.length) fail('DWA data ends early');
			for (const at of b.rows[i]!) out.set(unknown.subarray(u, (u += n * c.bytes)), at);
		}
	});
	return out;
}

function uncompress(compression: number, src: Uint8Array, channels: readonly Channel[], b: Block, deep?: true | readonly number[]): Uint8Array {
	if (src.length >= b.size) return src.subarray(0, b.size);
	const codec = codecs[compression];
	if (codec) return codec(src, channels, b, deep);
	switch (compression) {
		case 1:
			return unpredict(unrle(src, b.size));
		case 2:
		case 3:
			return unpredict(inflate(src, b.size).slice());
		case 4:
			return unpiz(src, channels, b);
		case 5:
			return unpxr24(src, channels, b);
		case 6:
		case 7:
			return unb44(src, channels, b, compression === 7);
		case 8:
		case 9:
			return undwa(src, channels, b);
	}
	return fail(`${NAMES[compression] ?? compression} data is shorter than its block`);
}

/** Copies a block's samples into the level's channel planes. */
function scatter(raw: Uint8Array, channels: readonly Channel[], b: Block, level: Level): void {
	if (raw.length < b.size) fail('chunk data ends early');
	const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
	channels.forEach((c, i) => {
		const plane = level.planes[i]!;
		const pw = samples(c.xs, level.x0, level.x0 + level.w - 1);
		const sx = Math.ceil(b.x0 / c.xs) - Math.ceil(level.x0 / c.xs);
		const sy = Math.ceil(b.y0 / c.ys) - Math.ceil(level.y0 / c.ys);
		b.rows[i]!.forEach((at, r) => {
			const o = (sy + r) * pw + sx;
			for (let x = 0; x < b.nx[i]!; x++) {
				plane[o + x] = c.type === 1 ? half(dv.getUint16(at + 2 * x, true)) : c.type === 2 ? dv.getFloat32(at + 4 * x, true) : dv.getUint32(at + 4 * x, true);
			}
		});
	});
}

function newLevel(channels: readonly Channel[], x0: number, y0: number, w: number, h: number): Level {
	return { x0, y0, w, h, planes: channels.map((c) => new Float32Array(samples(c.xs, x0, x0 + w - 1) * samples(c.ys, y0, y0 + h - 1))) };
}

// ---- Deep images: each pixel's samples, composited front to back ----

function flattenDeep(counts: Int32Array, raw: Uint8Array, channels: readonly Channel[], w: number, lines: number, level: Level, x0: number, y0: number): void {
	const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
	const z = channels.findIndex((c) => c.name === 'Z');
	const a = channels.findIndex((c) => c.name === 'A');
	let at = 0;
	for (let r = 0; r < lines; r++) {
		// Per line: per channel, every pixel's samples.
		const start = new Int32Array(w + 1);
		for (let x = 0; x < w; x++) start[x + 1] = start[x]! + counts[r * w + x]!;
		const total = start[w]!;
		const values = channels.map((c) => {
			const v = new Float32Array(total);
			for (let s = 0; s < total; s++, at += c.bytes) {
				if (at + c.bytes > raw.length) fail('deep data ends early');
				v[s] = c.type === 1 ? half(dv.getUint16(at, true)) : c.type === 2 ? dv.getFloat32(at, true) : dv.getUint32(at, true);
			}
			return v;
		});
		for (let x = 0; x < w; x++) {
			const order = Array.from({ length: start[x + 1]! - start[x]! }, (_, k) => start[x]! + k);
			if (z >= 0) order.sort((i, j) => values[z]![i]! - values[z]![j]!);
			const o = (y0 + r - level.y0) * level.w + (x0 + x - level.x0);
			let alpha = 0;
			for (const s of order) {
				const t = 1 - alpha;
				if (t <= 0) break;
				channels.forEach((_c, i) => {
					if (i !== a && i !== z) level.planes[i]![o] = level.planes[i]![o]! + values[i]![s]! * t;
				});
				alpha += (a >= 0 ? values[a]![s]! : 1) * t;
			}
			if (a >= 0) level.planes[a]![o] = alpha;
		}
	}
}

// ---- Header ----

function readHeaders(bytes: Uint8Array): { headers: Header[]; at: number; multipart: boolean; flags: number } {
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.length < 8 || dv.getUint32(0, true) !== 20000630) fail('not an OpenEXR file');
	const flags = dv.getUint32(4, true);
	if ((flags & 255) !== 2) fail(`OpenEXR version ${flags & 255} is not supported`);
	const multipart = !!(flags & 0x1000);
	let p = 8;
	const str = (): string => {
		let s = '';
		while (p < bytes.length && bytes[p]) s += String.fromCharCode(bytes[p++]!);
		if (p++ >= bytes.length) fail('header ends early');
		return s;
	};
	const headers: Header[] = [];
	for (;;) {
		const attrs = new Map<string, [string, number, number]>();
		for (;;) {
			const name = str();
			if (!name) break;
			const type = str();
			const size = dv.getInt32(p, true);
			if (size < 0 || p + 4 + size > bytes.length) fail('header ends early');
			attrs.set(name, [type, p + 4, size]);
			p += 4 + size;
		}
		if (!attrs.size) break;
		const get = (n: string): [string, number, number] => attrs.get(n) ?? fail(`header has no ${n}`);
		const box = (n: string): number[] => [0, 4, 8, 12].map((o) => dv.getInt32(get(n)[1] + o, true));
		const [, cp, cs] = get('channels');
		const channels: Channel[] = [];
		for (let q = cp; q < cp + cs - 1; ) {
			let name = '';
			while (bytes[q]) name += String.fromCharCode(bytes[q++]!);
			const type = dv.getInt32(q + 1, true);
			if (type < 0 || type > 2) fail(`channel ${name} has an unknown pixel type ${type}`);
			const xs = dv.getInt32(q + 9, true), ys = dv.getInt32(q + 13, true);
			if (xs < 1 || ys < 1) fail(`channel ${name} has bad sampling`);
			channels.push({ name, type, bytes: type === 1 ? 2 : 4, pLinear: !!bytes[q + 5], xs, ys });
			q += 17;
		}
		const compression = bytes[get('compression')[1]]!;
		if (compression > 13) fail(`compression ${compression} is not supported`);
		const t = attrs.get('tiles');
		const kind = attrs.get('type');
		const kindName = kind ? new TextDecoder().decode(bytes.subarray(kind[1], kind[1] + kind[2])).replace(/\0.*$/, '') : '';
		const name = attrs.get('name');
		const chroma = attrs.get('chromaticities');
		const env = attrs.get('envmap');
		const chunks = attrs.get('chunkCount');
		headers.push({
			channels,
			compression,
			data: box('dataWindow'),
			display: box('displayWindow'),
			tiles: t ? { w: dv.getUint32(t[1], true), h: dv.getUint32(t[1] + 4, true), mode: bytes[t[1] + 8]! & 15, round: bytes[t[1] + 8]! >> 4 } : undefined,
			deep: kindName.startsWith('deep') || (!multipart && !!(flags & 0x800)),
			name: name ? new TextDecoder().decode(bytes.subarray(name[1], name[1] + name[2])).replace(/\0.*$/, '') : undefined,
			chroma: chroma ? Array.from({ length: 8 }, (_, i) => dv.getFloat32(chroma[1] + 4 * i, true)) : undefined,
			envmap: env ? bytes[env[1]] : undefined,
			chunks: chunks ? dv.getInt32(chunks[1], true) : undefined,
		});
		if (!multipart) break;
	}
	return { headers, at: p, multipart, flags };
}

/** Level sizes along one axis: `n`, then halved (rounded down or up) to 1. */
function levelSizes(n: number, mode: number, round: number, other: number): number[] {
	if (mode === 0) return [n];
	const count = (round ? Math.ceil : Math.floor)(Math.log2(mode === 1 ? Math.max(n, other) : n)) + 1;
	return Array.from({ length: count }, (_, l) => Math.max(1, (round ? Math.ceil : Math.floor)(n / 2 ** l)));
}

/**
 * Decodes an OpenEXR (`.exr`) image into an `rgba16float` texture, for example an environment for
 * `prefilterEnvironment()` or `scene.environment`. Built in, with no dependency, and left out of apps that don't
 * call it.
 *
 * Reads every compression OpenEXR has: none, RLE, ZIPS, ZIP, PIZ, PXR24, B44, B44A, DWAA and DWAB (version 1 and
 * 2) built in, and the newest, Zstandard and HTJ2K (HTJ2K256, HTJ2K32, LJ2K), once `useEXRZstd()` or
 * `useEXRHTJ2K()` has added their decoders. Also scanline and tiled images, multi-part files (`part`), layers
 * (`layer`), half, float and uint channels, and deep images, whose samples it sorts by depth and composites front
 * to back. Luminance-chroma images (`Y`, `RY`, `BY`, often subsampled) turn into RGB with the file's
 * chromaticities, a lone `Y` into gray, and a missing channel reads 0 (alpha 1). The result covers the display
 * window, row 0 at the top; past the data window it is transparent black. A tiled image's mip or ripmap levels
 * give the GPU's mip chain, as `mipmaps` (when the display and data windows match): ripmap levels shrunk both ways
 * serve it, and levels rounded up are resampled to the GPU's sizes. `level` reads any single level instead, as
 * stored. A cube environment (`envmap` cube) comes as a cube texture (`cube: true`), its faces turned to the GPU's
 * cube layout. Throws on anything else, such as a file cut short.
 */
export function decodeEXR(bytes: Uint8Array, options: DecodeEXROptions = {}): TextureData {
	try {
		return decode(bytes, options);
	} catch (e) {
		// Sizes and offsets past the end of the data, or asking for absurd amounts of memory, mean a damaged file.
		throw e instanceof RangeError ? new Error('ather3d: decodeEXR: the file is damaged or cut short') : e;
	}
}

function decode(bytes: Uint8Array, options: DecodeEXROptions): TextureData {
	const { headers, at, multipart } = readHeaders(bytes);
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const pick = options.part ?? headers.findIndex((h) => !h.deep);
	const index = typeof pick === 'string' ? headers.findIndex((h) => h.name === pick) : pick < 0 ? 0 : pick;
	const head = headers[index] ?? fail(`file has no part ${JSON.stringify(options.part)} (it has ${headers.length}${headers.some((h) => h.name) ? `: ${headers.map((h) => JSON.stringify(h.name ?? '')).join(', ')}` : ''})`);
	const [dx0, dy0, dx1, dy1] = head.data as [number, number, number, number];
	if (dx1 < dx0 || dy1 < dy0) fail('empty data window');
	const width = dx1 - dx0 + 1, height = dy1 - dy0 + 1;
	if (width * height > 2 ** 27) fail(`image is too large (${width} × ${height})`);
	const { channels, compression, tiles } = head;
	if (tiles && channels.some((c) => c.xs !== 1 || c.ys !== 1)) fail('tiled images cannot be subsampled');
	if (compression > 9 && !codecs[compression]) fail(`${NAMES[compression]} compression needs ${compression === 13 ? 'useEXRZstd()' : 'useEXRHTJ2K()'} first`);

	// Chunk offsets: each part's table follows the headers, in part order.
	const chunkCount = (h: Header): number => {
		const [x0, y0, x1, y1] = h.data as [number, number, number, number];
		if (h.chunks !== undefined) return h.chunks;
		if (!h.tiles) return Math.ceil((y1 - y0 + 1) / LINES[h.compression]!);
		const ws = levelSizes(x1 - x0 + 1, h.tiles.mode, h.tiles.round, y1 - y0 + 1);
		const hs = levelSizes(y1 - y0 + 1, h.tiles.mode, h.tiles.round, x1 - x0 + 1);
		const t = (n: number, s: number): number => Math.ceil(n / s);
		if (h.tiles.mode === 2) return ws.reduce((n, w) => n + hs.reduce((m, hh) => m + t(w, h.tiles!.w) * t(hh, h.tiles!.h), 0), 0);
		return ws.reduce((n, w, l) => n + t(w, h.tiles!.w) * t(hs[l]!, h.tiles!.h), 0);
	};
	let table = at;
	for (let i = 0; i < index; i++) table += chunkCount(headers[i]!) * 8;
	const count = chunkCount(head);
	if (table + count * 8 > bytes.length) fail('chunk table ends early');

	// The levels to read: the one asked for, or level 0 and those the GPU's mip chain takes from (a ripmap's
	// level x across, y down serves a mip level of those sizes; past its last level along one axis, the last).
	const ws = tiles ? levelSizes(width, tiles.mode, tiles.round, height) : [width];
	const hs = tiles ? levelSizes(height, tiles.mode, tiles.round, width) : [height];
	const mode = tiles?.mode ?? 0;
	const pickLevel = options.level ?? 0;
	const [qx, qy] = typeof pickLevel === 'number' ? [pickLevel, pickLevel] : pickLevel;
	if (!Number.isInteger(qx) || !Number.isInteger(qy) || qx < 0 || qy < 0 || qx >= ws.length || qy >= hs.length || (mode !== 2 && qx !== qy) || (mode === 2 && typeof pickLevel === 'number' && qx > 0))
		fail(`image has no level ${JSON.stringify(pickLevel)} (it has ${mode === 2 ? `${ws.length} × ${hs.length} ripmap levels, [x, y]` : mode === 1 ? `mip levels 0 to ${ws.length - 1}` : 'one level, 0'})`);
	const chain: Array<[number, number]> = [];
	if (options.level === undefined && mode)
		for (let l = 1; l <= Math.floor(Math.log2(Math.max(width, height))); l++) chain.push(mode === 2 ? [Math.min(l, ws.length - 1), Math.min(l, hs.length - 1)] : [Math.min(l, ws.length - 1), Math.min(l, ws.length - 1)]);
	const wanted = new Set([`${qx},${qy}`, ...chain.map(([x, y]) => `${x},${y}`)]);
	const levels = new Map<string, Level>();
	const levelAt = (lx: number, ly: number): Level => {
		let level = levels.get(`${lx},${ly}`);
		if (!level) {
			const w = ws[lx] ?? fail('bad tile level'), h = hs[ly] ?? fail('bad tile level');
			levels.set(`${lx},${ly}`, (level = newLevel(channels, dx0, dy0, w, h)));
		}
		return level;
	};
	const top = levelAt(qx, qy);
	// Deep samples, in all: at most as many as an image may have pixels (a small file can claim, and inflate to,
	// any number).
	let deepSamples = 0;
	for (let k = 0; k < count; k++) {
		let p = dv.getUint32(table + 8 * k, true) + dv.getUint32(table + 8 * k + 4, true) * 2 ** 32;
		if (p + 8 > bytes.length) fail('chunk offset past the end of the file');
		if (multipart) {
			if (dv.getInt32(p, true) !== index) fail('chunk belongs to another part');
			p += 4;
		}
		let level = top, x0 = dx0, y0: number, x1 = dx1, y1: number;
		if (tiles) {
			const [tx, ty, lx, ly] = [0, 4, 8, 12].map((o) => dv.getInt32(p + o, true)) as [number, number, number, number];
			if (tiles.mode !== 2 && lx !== ly) fail('bad tile level');
			if (!wanted.has(`${lx},${ly}`)) continue;
			level = levelAt(lx, ly);
			x0 = dx0 + tx * tiles.w;
			y0 = dy0 + ty * tiles.h;
			x1 = Math.min(x0 + tiles.w, dx0 + level.w) - 1;
			y1 = Math.min(y0 + tiles.h, dy0 + level.h) - 1;
			p += 16;
		} else {
			y0 = dv.getInt32(p, true);
			y1 = Math.min(y0 + LINES[compression]! - 1, dy1);
			p += 4;
		}
		if (y0 < dy0 || y1 > dy1 || x1 < x0 || y1 < y0) fail('chunk outside the data window');
		if (head.deep) {
			const tableSize = dv.getUint32(p, true) + dv.getUint32(p + 4, true) * 2 ** 32;
			const dataSize = dv.getUint32(p + 8, true) + dv.getUint32(p + 12, true) * 2 ** 32;
			const rawSize = dv.getUint32(p + 16, true) + dv.getUint32(p + 20, true) * 2 ** 32;
			p += 24;
			const w = x1 - x0 + 1, lines = y1 - y0 + 1;
			const countBlock = { x0, y0, x1, y1, size: w * lines * 4, rows: [], nx: [], ny: [] };
			const ct = uncompress(compression, bytes.subarray(p, p + tableSize), [], countBlock, true);
			const cdv = new DataView(ct.buffer, ct.byteOffset, ct.byteLength);
			const counts = new Int32Array(w * lines);
			// Running totals, from 0 on each line.
			const totals: number[] = [];
			for (let r = 0; r < lines; r++) {
				let last = 0;
				for (let x = 0; x < w; x++) (counts[r * w + x] = cdv.getInt32((r * w + x) * 4, true) - last), (last += counts[r * w + x]!);
				totals.push(last);
			}
			// The data holds each sample of each channel: a size or count that says otherwise means a damaged file
			// (checked before anything that size is allocated).
			const sampleBytes = channels.reduce((n, c) => n + c.bytes, 0);
			const chunkSamples = totals.reduce((n, t) => n + t, 0);
			if (counts.some((c) => c < 0) || rawSize !== chunkSamples * sampleBytes) fail('deep chunk sizes do not match its sample counts');
			if ((deepSamples += chunkSamples) > 2 ** 27) fail('deep image has too many samples (over 2^27)');
			const dataBlock = { ...countBlock, size: rawSize };
			const raw = rawSize ? uncompress(compression, bytes.subarray(p + tableSize, p + tableSize + dataSize), channels, dataBlock, totals) : new Uint8Array(0);
			flattenDeep(counts, raw, channels, w, lines, level, x0, y0);
			continue;
		}
		const size = dv.getInt32(p, true);
		p += 4;
		if (size < 0 || p + size > bytes.length) fail('chunk data ends early');
		const b = block(channels, x0, y0, x1, y1);
		scatter(uncompress(compression, bytes.subarray(p, p + size), channels, b), channels, b, level);
	}

	// Which channels make up the color: R, G, B, A; or Y with RY and BY; or Y alone.
	const layer = options.layer;
	const color = ['R', 'G', 'B', 'Y'];
	const layers = [...new Set(channels.map((c) => c.name.slice(0, c.name.lastIndexOf('.') + 1)))];
	const prefix =
		layer !== undefined
			? (layers.includes(`${layer}.`) ? `${layer}.` : fail(`file has no layer "${layer}" (it has: ${layers.map((l) => l.slice(0, -1) || '(none)').join(', ')})`))
			: (layers.find((l) => channels.some((c) => c.name.startsWith(l) && !c.name.slice(l.length).includes('.') && color.includes(c.name.slice(l.length)))) ?? '');
	const find = (n: string): number => channels.findIndex((c) => c.name === prefix + n);
	const [ri, gi, bi, ai, yi, ryi, byi] = ['R', 'G', 'B', 'A', 'Y', 'RY', 'BY'].map(find) as [number, number, number, number, number, number, number];
	if (ri < 0 && gi < 0 && bi < 0 && yi < 0 && ai < 0) fail(`file has no color channels (it has: ${channels.map((c) => c.name).join(', ')})`);
	// Luminance weights from the chromaticities (Rec. 709 by default), as OpenEXR's RgbaYca computes them.
	const [rx, ry, gx, gy, bx, by, wx, wy] = (head.chroma ?? [0.64, 0.33, 0.3, 0.6, 0.15, 0.06, 0.3127, 0.329]) as [number, number, number, number, number, number, number, number];
	// Each primary's share of white's luminance: the Y row of OpenEXR's RGB-to-XYZ matrix (its RGBtoXYZ, which
	// never divides by a primary's y, so XYZ "primaries" work too), scaled to sum to 1.
	const X = wx / wy, Z = (1 - wx - wy) / wy, XZ = X + Z;
	const sr = (X * (by - gy) - gx * (by - 1 + by * XZ) + bx * (gy - 1 + gy * XZ)) * ry;
	const sg = (X * (ry - by) + rx * (by - 1 + by * XZ) - bx * (ry - 1 + ry * XZ)) * gy;
	const sb = (X * (gy - ry) - rx * (gy - 1 + gy * XZ) + gx * (ry - 1 + ry * XZ)) * by;
	const yw = [sr / (sr + sg + sb), sg / (sr + sg + sb), sb / (sr + sg + sb)] as const;

	const compose = (level: Level): Float32Array => {
		const out = new Float32Array(level.w * level.h * 4);
		const plane = (i: number, x: number, y: number): number => {
			if (i < 0) return 0;
			const c = channels[i]!, pl = level.planes[i]!;
			const pw = samples(c.xs, level.x0, level.x0 + level.w - 1), ph = samples(c.ys, level.y0, level.y0 + level.h - 1);
			if (c.xs === 1 && c.ys === 1) return pl[y * pw + x]!;
			// Subsampled: between the samples around (x, y), linearly.
			const fx = Math.min(Math.max((level.x0 + x) / c.xs - Math.ceil(level.x0 / c.xs), 0), pw - 1);
			const fy = Math.min(Math.max((level.y0 + y) / c.ys - Math.ceil(level.y0 / c.ys), 0), ph - 1);
			const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
			const at = (u: number, v: number): number => pl[Math.min(v, ph - 1) * pw + Math.min(u, pw - 1)]!;
			return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
		};
		for (let y = 0; y < level.h; y++) {
			for (let x = 0; x < level.w; x++) {
				const o = (y * level.w + x) * 4;
				let r: number, g: number, b: number;
				if (yi >= 0 && ri < 0 && gi < 0 && bi < 0) {
					const Y = plane(yi, x, y);
					if (ryi >= 0 || byi >= 0) {
						r = (plane(ryi, x, y) + 1) * Y;
						b = (plane(byi, x, y) + 1) * Y;
						g = (Y - r * yw[0] - b * yw[2]) / yw[1];
					} else r = g = b = Y;
				} else (r = plane(ri, x, y)), (g = plane(gi, x, y)), (b = plane(bi, x, y));
				(out[o] = r), (out[o + 1] = g), (out[o + 2] = b), (out[o + 3] = ai >= 0 ? plane(ai, x, y) : 1);
			}
		}
		return out;
	};

	// The display window, with the data window's pixels in it (level 0 only: other levels are as stored).
	const [sx0, sy0, sx1, sy1] = head.display as [number, number, number, number];
	const same = (sx0 === dx0 && sy0 === dy0 && sx1 === dx1 && sy1 === dy1) || top !== levels.get('0,0');
	const sw = same ? top.w : sx1 - sx0 + 1, sh = same ? top.h : sy1 - sy0 + 1;
	let data = compose(top);
	if (!same) {
		if (sw < 1 || sh < 1 || sw * sh > 2 ** 27) fail('bad display window');
		const shown = new Float32Array(sw * sh * 4);
		for (let y = Math.max(dy0, sy0); y <= Math.min(dy1, sy1); y++) {
			const from = ((y - dy0) * width + (Math.max(dx0, sx0) - dx0)) * 4;
			const n = (Math.min(dx1, sx1) - Math.max(dx0, sx0) + 1) * 4;
			if (n > 0) shown.set(data.subarray(from, from + n), ((y - sy0) * sw + (Math.max(dx0, sx0) - sx0)) * 4);
		}
		data = shown;
	}
	// The GPU's mip chain (each level half the one before, rounded down, to 1 × 1): from the file's levels, as they
	// are when their sizes agree, else (levels rounded up) resampled to the GPU's size.
	const mips = (w: number, h: number, sized: (l: number) => readonly [Float32Array, number, number] | undefined): Float32Array[] => {
		const out: Float32Array[] = [];
		for (let l = 1; l <= Math.floor(Math.log2(Math.max(w, h))); l++) {
			const got = sized(l);
			if (!got) return [];
			const [d, lw, lh] = got, tw = Math.max(1, w >> l), th = Math.max(1, h >> l);
			out.push(lw === tw && lh === th ? d : resample(d, lw, lh, tw, th));
		}
		return out;
	};

	if (head.envmap === 1) {
		const [cube, s] = cubeFaces(data, sw, sh);
		// A tiled cube's levels, each six faces under one another: its mips when their faces halve as the GPU's do.
		const cubeMips: Float32Array[] = [];
		for (let l = 1; same && chain.length && l <= Math.floor(Math.log2(s)); l++) {
			const lv = levels.get(chain[l - 1]!.join(','));
			const faces = lv && Math.min(lv.w, Math.floor(lv.h / 6)) === s >> l ? cubeFaces(compose(lv), lv.w, lv.h)[0] : undefined;
			if (!faces) {
				cubeMips.length = 0;
				break;
			}
			cubeMips.push(faces);
		}
		return { width: s, height: s, format: 'rgba16float', data: cube, cube: true, ...(cubeMips.length && cubeMips.length === Math.floor(Math.log2(s)) ? { mipmaps: cubeMips } : {}) };
	}

	const mipmaps = same && chain.length ? mips(sw, sh, (l) => { const lv = levels.get(chain[l - 1]!.join(',')); return lv ? [compose(lv), lv.w, lv.h] : undefined; }) : [];
	return { width: sw, height: sh, format: 'rgba16float', data, ...(mipmaps.length ? { mipmaps } : {}), wrapS: 'repeat', wrapT: 'clamp-to-edge' };
}

/** `data` (w × h RGBA) at tw × th, sampled bilinearly at each new texel's center. */
function resample(data: Float32Array, w: number, h: number, tw: number, th: number): Float32Array {
	const out = new Float32Array(tw * th * 4);
	for (let y = 0; y < th; y++) {
		const fy = Math.min(Math.max(((y + 0.5) * h) / th - 0.5, 0), h - 1), y0 = Math.floor(fy), y1 = Math.min(y0 + 1, h - 1), ty = fy - y0;
		for (let x = 0; x < tw; x++) {
			const fx = Math.min(Math.max(((x + 0.5) * w) / tw - 0.5, 0), w - 1), x0 = Math.floor(fx), x1 = Math.min(x0 + 1, w - 1), tx = fx - x0;
			for (let c = 0; c < 4; c++) {
				const a = data[(y0 * w + x0) * 4 + c]! * (1 - tx) + data[(y0 * w + x1) * 4 + c]! * tx;
				const b = data[(y1 * w + x0) * 4 + c]! * (1 - tx) + data[(y1 * w + x1) * 4 + c]! * tx;
				out[(y * tw + x) * 4 + c] = a * (1 - ty) + b * ty;
			}
		}
	}
	return out;
}

/**
 * A cube environment's faces (OpenEXR: +X, -X, +Y, -Y, +Z, -Z, one under another) in the GPU's cube layout: each
 * texel takes OpenEXR's pixel in its direction (see OpenEXR's CubeMap). Returns them and the face size.
 */
function cubeFaces(data: Float32Array, sw: number, sh: number): [Float32Array, number] {
	const s = Math.min(sw, Math.floor(sh / 6));
	if (s < 1) fail('cube environment is smaller than one texel a face');
	const cube = new Float32Array(s * s * 24);
	const dir = [0, 0, 0];
	for (let f = 0; f < 6; f++) {
		for (let ty = 0; ty < s; ty++) {
			for (let tx = 0; tx < s; tx++) {
				const cx = ((tx + 0.5) / s) * 2 - 1, cy = ((ty + 0.5) / s) * 2 - 1;
				if (f === 0) dir.splice(0, 3, 1, -cy, -cx);
				else if (f === 1) dir.splice(0, 3, -1, -cy, cx);
				else if (f === 2) dir.splice(0, 3, cx, 1, cy);
				else if (f === 3) dir.splice(0, 3, cx, -1, -cy);
				else if (f === 4) dir.splice(0, 3, cx, -cy, 1);
				else dir.splice(0, 3, -cx, -cy, -1);
				// OpenEXR's direction for it: ather3d reads a lat-long pixel's direction a as OpenEXR's
				// (-a.z, a.y, a.x), so a cube and its lat-long version look the same.
				const [z, y, nx] = dir as [number, number, number];
				const x = -nx;
				const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
				let face: number, u: number, v: number;
				if (ax >= ay && ax >= az) (face = x >= 0 ? 0 : 1), (u = y / ax), (v = z / ax);
				else if (ay >= az) (face = y >= 0 ? 2 : 3), (u = x / ay), (v = z / ay);
				else (face = z >= 0 ? 4 : 5), (u = x / az), (v = y / az);
				const pu = Math.round(((u + 1) / 2) * (s - 1)), pv = Math.round(((v + 1) / 2) * (s - 1));
				// OpenEXR's pixel for (face, position in face), with y running down its image.
				const top = face * s, bottom = top + s - 1, right = s - 1;
				const [px, py] =
					face === 0 ? [pv, bottom - pu]
					: face === 1 ? [right - pv, bottom - pu]
					: face === 2 ? [pu, bottom - pv]
					: face === 3 ? [pu, top + pv]
					: face === 4 ? [right - pu, bottom - pv]
					: [pu, bottom - pv];
				cube.set(data.subarray((py * sw + px) * 4, (py * sw + px) * 4 + 4), ((f * s + ty) * s + tx) * 4);
			}
		}
	}
	return [cube, s];
}
