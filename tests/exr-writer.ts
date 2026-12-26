// A small OpenEXR writer for the tests, so decodeEXR() is checked on files made here rather than on sample files
// shipped with the repo. It writes every compression the decoder reads, laid out as OpenEXR lays them out; the
// lossy ones (PXR24, B44, DWA) are given values they keep exactly, or DCT coefficients the test knows. ZSTD
// (OpenEXR 3.4's container around Node's Zstandard) too; HTJ2K files come from OpenEXR itself (fixtures/exr.ts).
import { deflateSync, zstdCompressSync } from 'node:zlib';

export const NONE = 0, RLE = 1, ZIPS = 2, ZIP = 3, PIZ = 4, PXR24 = 5, B44 = 6, B44A = 7, DWAA = 8, DWAB = 9, ZSTD = 13;
const LINES = [1, 1, 1, 16, 32, 16, 32, 32, 32, 256, 256, 32, 256, 1];

export interface WChannel {
	readonly name: string;
	/** 0 uint, 1 half (default), 2 float. */
	readonly type?: 0 | 1 | 2;
	readonly xs?: number;
	readonly ys?: number;
	readonly pLinear?: boolean;
}

export interface WDwa {
	readonly version?: 1 | 2;
	/** AC values as OpenEXR's static Huffman code (default: deflate). */
	readonly huffman?: boolean;
	/**
	 * Per lossy channel (for a color set, R, G and B carry Y', Cb and Cr) and 8×8 block, at pixel x, y of the data
	 * window: the DC as half bits, and the AC codes.
	 */
	readonly dct: (c: number, x: number, y: number) => { readonly dc: number; readonly ac: readonly number[] };
	/** Version 2's rules, as name, scheme (0 zlib, 1 DCT, 2 RLE), type, color index and case-insensitivity. */
	readonly rules?: ReadonlyArray<readonly [string, number, number, number, boolean]>;
}

export interface WPart {
	readonly channels: readonly WChannel[];
	readonly compression?: number;
	readonly data: readonly [number, number, number, number];
	readonly display?: readonly [number, number, number, number];
	readonly tiles?: { readonly w: number; readonly h: number; readonly mode?: number; readonly round?: number };
	readonly decreasing?: boolean;
	readonly name?: string;
	/** Red, green, blue and white x, y. */
	readonly chroma?: readonly number[];
	readonly envmap?: number;
	/** Channel `c`'s value at pixel x, y (of the data window, at its own sampling) of level lx, ly. */
	readonly value?: (c: number, x: number, y: number, lx: number, ly: number) => number;
	readonly deep?: { readonly count: (x: number, y: number) => number; readonly value: (c: number, x: number, y: number, s: number) => number };
	readonly dwa?: WDwa;
	/** ZSTD's container: format 1, or 2 with each row stored as differences (`delta`). Default: format 1. */
	readonly zstd?: { readonly format: 1 | 2; readonly delta?: boolean };
}

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
/** Half bits of `v` (round to nearest even). */
export function halfBits(v: number): number {
	f32[0] = v;
	const x = u32[0]!, sign = (x >>> 16) & 0x8000, a = x & 0x7fffffff;
	if (a >= 0x7f800000) return sign | (a > 0x7f800000 ? 0x7e00 : 0x7c00);
	if (a >= 0x477ff000) return sign | 0x7c00;
	if (a < 0x38800000) {
		// Subnormal: in units of 2^-24.
		const m = Math.abs(v) * 2 ** 24, fl = Math.floor(m);
		return sign | (m - fl > 0.5 || (m - fl === 0.5 && fl % 2) ? fl + 1 : fl);
	}
	return sign | ((a - 0x38000000 + 0xfff + ((a >>> 13) & 1)) >>> 13);
}

function fromHalf(b: number): number {
	const e = (b >> 10) & 31, m = b & 1023, s = b & 0x8000 ? -1 : 1;
	return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
}

const samples = (s: number, a: number, b: number): number => Math.floor(b / s) - Math.floor((a - 1) / s);
const on = (v: number, s: number): boolean => ((v % s) + s) % s === 0;

class Bytes {
	private b: number[] = [];
	get length(): number {
		return this.b.length;
	}
	u8(v: number): this {
		this.b.push(v & 255);
		return this;
	}
	u16(v: number): this {
		return this.u8(v).u8(v >> 8);
	}
	i32(v: number): this {
		return this.u8(v).u8(v >> 8).u8(v >> 16).u8(v >>> 24);
	}
	u64(v: number): this {
		return this.i32(v % 2 ** 32).i32(Math.floor(v / 2 ** 32));
	}
	f32(v: number): this {
		f32[0] = v;
		return this.i32(u32[0]!);
	}
	str(s: string): this {
		for (const c of s) this.u8(c.charCodeAt(0));
		return this.u8(0);
	}
	add(a: ArrayLike<number>): this {
		for (let i = 0; i < a.length; i++) this.b.push(a[i]! & 255);
		return this;
	}
	attr(name: string, type: string, body: Bytes): this {
		return this.str(name).str(type).i32(body.length).add(body.bytes());
	}
	bytes(): Uint8Array {
		return new Uint8Array(this.b);
	}
}

// ---- Per-chunk encoders ----

function predict(raw: Uint8Array): Uint8Array {
	const t = new Uint8Array(raw.length);
	const h = (raw.length + 1) >> 1;
	for (let i = 0; i < raw.length; i++) t[i & 1 ? h + (i >> 1) : i >> 1] = raw[i]!;
	for (let i = t.length - 1; i > 0; i--) t[i] = (t[i]! - t[i - 1]! + 128) & 255;
	return t;
}

export function rleEncode(raw: Uint8Array): Uint8Array {
	const out: number[] = [];
	for (let i = 0; i < raw.length; ) {
		let run = 1;
		while (i + run < raw.length && raw[i + run] === raw[i] && run < 128) run++;
		if (run >= 3) {
			out.push(run - 1, raw[i]!);
			i += run;
		} else {
			let n = 0;
			while (i + n < raw.length && n < 127 && !(raw[i + n] === raw[i + n + 1] && raw[i + n] === raw[i + n + 2])) n++;
			if (!n) n = 1;
			out.push(256 - n, ...raw.subarray(i, i + n));
			i += n;
		}
	}
	return new Uint8Array(out);
}

const zlib = (b: Uint8Array): Uint8Array => new Uint8Array(deflateSync(b));

interface WBlock {
	readonly x0: number;
	readonly y0: number;
	readonly x1: number;
	readonly y1: number;
	/** Per channel: samples a row, rows, and where each row starts in the raw block. */
	readonly nx: number[];
	readonly ny: number[];
	readonly rows: number[][];
}

/** OpenEXR's static Huffman code of `values` (with runs), as PIZ and DWA's AC data use it. */
export function huffmanEncode(values: Uint16Array): Uint8Array {
	const freq = new Float64Array(65537);
	for (const v of values) freq[v] = freq[v]! + 1;
	let im = 0, iM = 65535;
	while (im < 65536 && !freq[im]) im++;
	while (iM > 0 && !freq[iM]) iM--;
	if (im > iM) im = iM = 0;
	// The run symbol.
	iM++;
	freq[iM] = 1;
	// Code lengths: a plain Huffman tree.
	const lens = new Uint8Array(65537);
	const nodes: Array<{ f: number; syms: number[] }> = [];
	for (let s = im; s <= iM; s++) if (freq[s]) nodes.push({ f: freq[s]!, syms: [s] });
	if (nodes.length === 1) lens[nodes[0]!.syms[0]!] = 1;
	while (nodes.length > 1) {
		nodes.sort((a, b) => a.f - b.f);
		const a = nodes.shift()!, b = nodes.shift()!;
		for (const s of [...a.syms, ...b.syms]) lens[s] = lens[s]! + 1;
		nodes.push({ f: a.f + b.f, syms: [...a.syms, ...b.syms] });
	}
	// Canonical codes, longest first (OpenEXR's hufCanonicalCodeTable).
	const n = new Float64Array(59);
	for (let s = 0; s < 65537; s++) n[lens[s]!] = n[lens[s]!]! + 1;
	for (let l = 58, c = 0; l > 0; l--) {
		const nc = Math.floor((c + n[l]!) / 2);
		n[l] = c;
		c = nc;
	}
	const codes = new Float64Array(65537);
	for (let s = 0; s < 65537; s++) if (lens[s]) codes[s] = n[lens[s]!]!++;
	const bits: number[] = [];
	const put = (v: number, l: number): void => {
		for (let i = l - 1; i >= 0; i--) bits.push(Math.floor(v / 2 ** i) % 2);
	};
	// The table: 6-bit lengths, runs of zeros as 59..62 or 63 and 8 bits.
	for (let s = im; s <= iM; s++) {
		if (lens[s]) {
			put(lens[s]!, 6);
			continue;
		}
		let run = 1;
		while (s + run <= iM && !lens[s + run] && run < 255 + 6) run++;
		if (run >= 6) put(63, 6), put(run - 6, 8);
		else if (run >= 2) put(57 + run, 6);
		else put(0, 6);
		s += run - 1;
	}
	while (bits.length % 8) bits.push(0);
	const table = bits.splice(0);
	// The data: each value, a repeat of more than one as the value, the run symbol and 8 bits.
	for (let i = 0; i < values.length; ) {
		const v = values[i]!;
		let run = 1;
		while (i + run < values.length && values[i + run] === v && run < 256) run++;
		put(codes[v]!, lens[v]!);
		if (run > 2) put(codes[iM]!, lens[iM]!), put(run - 1, 8);
		else run = 1;
		i += run;
	}
	const nBits = bits.length;
	while (bits.length % 8) bits.push(0);
	const pack = (b: number[]): number[] => Array.from({ length: b.length / 8 }, (_, k) => b.slice(k * 8, k * 8 + 8).reduce((a, x) => a * 2 + x, 0));
	const out = new Bytes().i32(im).i32(iM).i32(table.length / 8).i32(nBits).i32(0).add(pack(table)).add(pack(bits));
	return out.bytes();
}

/** OpenEXR's 2D Haar wavelet (wenc14), as PIZ applies it: the inverse of the decoder's. */
function wavelet(buf: Uint16Array, j: number, nx: number, ox: number, ny: number, oy: number): void {
	const enc = (a: number, b: number): [number, number] => {
		const as = (a << 16) >> 16, bs = (b << 16) >> 16;
		return [((as + bs) >> 1) & 0xffff, (as - bs) & 0xffff];
	};
	const n = Math.min(nx, ny);
	let p = 1, p2 = 2;
	while (p2 <= n) {
		let py = j;
		const ey = j + oy * (ny - p2);
		const oy1 = oy * p, oy2 = oy * p2, ox1 = ox * p, ox2 = ox * p2;
		for (; py <= ey; py += oy2) {
			let px = py;
			const ex = py + ox * (nx - p2);
			for (; px <= ex; px += ox2) {
				const p01 = px + ox1, p10 = px + oy1, p11 = p10 + ox1;
				const [i00, i01] = enc(buf[px]!, buf[p01]!);
				const [i10, i11] = enc(buf[p10]!, buf[p11]!);
				[buf[px], buf[p10]] = enc(i00, i10);
				[buf[p01], buf[p11]] = enc(i01, i11);
			}
			if (nx & p) {
				const p10 = px + oy1;
				[buf[px], buf[p10]] = enc(buf[px]!, buf[p10]!);
			}
		}
		if (ny & p) {
			let px = py;
			const ex = py + ox * (nx - p2);
			for (; px <= ex; px += ox2) {
				const p01 = px + ox1;
				[buf[px], buf[p01]] = enc(buf[px]!, buf[p01]!);
			}
		}
		p = p2;
		p2 <<= 1;
	}
}

function piz(raw: Uint8Array, channels: readonly WChannel[], b: WBlock): Uint8Array {
	const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
	// Channel by channel: their 16-bit values.
	const values: number[] = [];
	channels.forEach((c, i) => {
		const w = (c.type ?? 1) === 1 ? 1 : 2;
		for (const at of b.rows[i]!) for (let x = 0; x < b.nx[i]! * w; x++) values.push(dv.getUint16(at + 2 * x, true));
	});
	const bitmap = new Uint8Array(8192);
	for (const v of values) bitmap[v >> 3]! |= 1 << (v & 7);
	bitmap[0]! &= ~1;
	let lo = 0, hi = 8191;
	while (lo < 8192 && !bitmap[lo]) lo++;
	while (hi >= 0 && !bitmap[hi]) hi--;
	const lut = new Uint16Array(65536);
	for (let i = 0, k = 0; i < 65536; i++) if (i === 0 || bitmap[i >> 3]! & (1 << (i & 7))) lut[i] = k++;
	const buf = Uint16Array.from(values, (v) => lut[v]!);
	let start = 0;
	channels.forEach((c, i) => {
		const w = (c.type ?? 1) === 1 ? 1 : 2;
		for (let k = 0; k < w; k++) wavelet(buf, start + k, b.nx[i]!, w, b.ny[i]!, b.nx[i]! * w);
		start += b.nx[i]! * b.ny[i]! * w;
	});
	const huff = huffmanEncode(buf);
	const out = new Bytes();
	if (lo > hi) out.u16(8191).u16(0);
	else out.u16(lo).u16(hi).add(bitmap.subarray(lo, hi + 1));
	return out.i32(huff.length).add(huff).bytes();
}

function pxr24(raw: Uint8Array, channels: readonly WChannel[], b: WBlock): Uint8Array {
	const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
	const out: number[] = [];
	for (let y = b.y0; y <= b.y1; y++) {
		channels.forEach((c, i) => {
			const ys = c.ys ?? 1;
			if (!on(y, ys)) return;
			const at = b.rows[i]![Math.floor(y / ys) - Math.ceil(b.y0 / ys)]!;
			const type = c.type ?? 1, n = b.nx[i]!;
			const planes = type === 1 ? 2 : type === 2 ? 3 : 4;
			const d = new Array<number>(n);
			let prev = 0;
			for (let x = 0; x < n; x++) {
				// Floats keep their top 24 bits (the test gives values whose low 8 are 0).
				const v = type === 1 ? dv.getUint16(at + 2 * x, true) : type === 2 ? dv.getUint32(at + 4 * x, true) >>> 8 : dv.getUint32(at + 4 * x, true);
				const mod = type === 1 ? 65536 : type === 2 ? 2 ** 24 : 2 ** 32;
				d[x] = (((v - prev) % mod) + mod) % mod;
				prev = v;
			}
			for (let k = planes - 1; k >= 0; k--) for (let x = 0; x < n; x++) out.push(Math.floor(d[x]! / 2 ** (8 * k)) & 255);
		});
	}
	return zlib(new Uint8Array(out));
}

function b44(raw: Uint8Array, channels: readonly WChannel[], b: WBlock, flat: boolean): Uint8Array {
	const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
	const out = new Bytes();
	channels.forEach((c, i) => {
		const nx = b.nx[i]!, ny = b.ny[i]!, rows = b.rows[i]!;
		if ((c.type ?? 1) !== 1) {
			for (const at of rows) out.add(raw.subarray(at, at + nx * 4));
			return;
		}
		for (let by = 0; by < ny; by += 4) {
			for (let bx = 0; bx < nx; bx += 4) {
				// The block, edges repeated; ordered magnitudes.
				const t = Array.from({ length: 16 }, (_, k) => {
					let h = dv.getUint16(rows[Math.min(by + (k >> 2), ny - 1)]! + 2 * Math.min(bx + (k & 3), nx - 1), true);
					// Perceptually linear channels are stored as exp(x / 8) (OpenEXR's expTable).
					if (c.pLinear) h = halfBits(Math.exp(fromHalf(h) / 8));
					return h & 0x8000 ? ~h & 0xffff : h | 0x8000;
				});
				if (flat && t.every((v) => v === t[0])) {
					out.u8(t[0]! >> 8).u8(t[0]!).u8(0xfc);
					continue;
				}
				// The smallest shift whose steps (from the value before, down and across, as the decoder rebuilds it)
				// fit 6 bits, rounding each step when they don't divide (exact for values that do).
				const from = [-1, 0, 1, 2, 0, 4, 5, 6, 4, 8, 9, 10, 8, 12, 13, 14];
				const order = [4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15];
				let shift = 0, r: number[] = [];
				for (; shift < 16; shift++) {
					const rec = [t[0]!];
					r = new Array<number>(16).fill(32);
					const fits = order.every((k) => {
						const q = Math.round((t[k]! - rec[from[k]!]!) / (1 << shift));
						if (q < -32 || q > 31) return false;
						rec[k] = rec[from[k]!]! + q * (1 << shift);
						r[k] = q + 32;
						return true;
					});
					if (fits) break;
				}
				const d = new Uint8Array(14);
				d[0] = t[0]! >> 8;
				d[1] = t[0]! & 255;
				d[2] = (shift << 2) | (r[4]! >> 4);
				d[3] = ((r[4]! & 15) << 4) | (r[8]! >> 2);
				d[4] = ((r[8]! & 3) << 6) | r[12]!;
				for (let q = 0; q < 3; q++) {
					const a = r[1 + q]!, bb = r[5 + q]!, cc = r[9 + q]!, e = r[13 + q]!, o = 5 + 3 * q;
					d[o] = (a << 2) | (bb >> 4);
					d[o + 1] = ((bb & 15) << 4) | (cc >> 2);
					d[o + 2] = ((cc & 3) << 6) | e;
				}
				out.add(d);
			}
		}
	});
	return out.bytes();
}

const LEGACY: ReadonlyArray<readonly [string, number, number]> = [
	['r', 1, 0],
	['red', 1, 0],
	['g', 1, 1],
	['grn', 1, 1],
	['green', 1, 1],
	['b', 1, 2],
	['blu', 1, 2],
	['blue', 1, 2],
	['y', 1, -1],
	['by', 2, -1],
	['ry', 2, -1],
	['a', 2, -1],
];

function dwa(raw: Uint8Array, channels: readonly WChannel[], b: WBlock, opt: WDwa): Uint8Array {
	const version = opt.version ?? 2;
	// OpenEXR's rules: version 1's legacy ones (any case), or its default version 2 ones (upper case only).
	const rules =
		opt.rules ??
		(version === 1 ? LEGACY.flatMap(([n, sc, csc]) => [1, 2].map((t) => [n, sc, t, csc, true] as const)) : LEGACY.filter(([n]) => n.length < 3).flatMap(([n, sc, csc]) => [1, 2].map((t) => [n.toUpperCase(), sc, t, csc, false] as const)));
	const scheme = channels.map(() => 0), csc = channels.map(() => -1);
	channels.forEach((c, i) => {
		const suffix = c.name.slice(c.name.lastIndexOf('.') + 1);
		for (const [n, sc, t, k, ci] of rules) {
			if (t !== (c.type ?? 1) || (ci ? n.toLowerCase() !== suffix.toLowerCase() : n !== suffix)) continue;
			scheme[i] = sc;
			csc[i] = k;
		}
	});
	// One color set at most here: R, G, B (with no layer).
	const set = [0, 1, 2].map((k) => csc.indexOf(k));
	const lossy: number[][] = set.every((i) => i >= 0) ? [set] : [];
	channels.forEach((_, i) => {
		if (scheme[i] === 1 && !lossy.some((s) => s.includes(i))) lossy.push([i]);
	});
	const ac: number[] = [], dc: number[] = [];
	for (const members of lossy) {
		const bw = Math.ceil(b.nx[members[0]!]! / 8), bh = Math.ceil(b.ny[members[0]!]! / 8);
		const dcs = members.map(() => [] as number[]);
		for (let by = 0; by < bh; by++)
			for (let bx = 0; bx < bw; bx++)
				members.forEach((c, m) => {
					const { dc: d, ac: a } = opt.dct(c, b.x0 + 8 * bx, b.y0 + 8 * by);
					dcs[m]!.push(d);
					ac.push(...a);
				});
		for (const d of dcs) dc.push(...d);
	}
	// RLE and zlib channels, as OpenEXR's DwaCompressor lays them out: one after another, each channel's rows
	// together, an RLE channel's split into a plane per byte of a sample.
	const rle: number[] = [], unknown: number[] = [];
	channels.forEach((c, i) => {
		const size = (c.type ?? 1) === 1 ? 2 : 4, n = b.nx[i]!;
		if (scheme[i] === 2) for (let k = 0; k < size; k++) for (const row of b.rows[i]!) for (let x = 0; x < n; x++) rle.push(raw[row + x * size + k]!);
		else if (scheme[i] === 0) for (const row of b.rows[i]!) unknown.push(...raw.subarray(row, row + n * size));
	});
	const planes = new Uint8Array(rle);
	const u16 = (a: number[]): Uint8Array => new Uint8Array(Uint16Array.from(a).buffer);
	const unknownZ = unknown.length ? zlib(new Uint8Array(unknown)) : new Uint8Array(0);
	const acZ = !ac.length ? new Uint8Array(0) : opt.huffman ? huffmanEncode(Uint16Array.from(ac)) : zlib(u16(ac));
	const dcZ = dc.length ? zlib(predict(u16(dc))) : new Uint8Array(0);
	const rleCoded = rleEncode(planes);
	const rleZ = planes.length ? zlib(rleCoded) : new Uint8Array(0);
	const out = new Bytes();
	for (const v of [version, unknown.length, unknownZ.length, acZ.length, dcZ.length, rleZ.length, planes.length ? rleCoded.length : 0, planes.length, ac.length, dc.length, opt.huffman ? 0 : 1]) out.u64(v);
	if (version >= 2) {
		const table = new Bytes();
		for (const [n, sc, t, k, ci] of rules) table.str(n).u8(((k + 1) << 4) | (sc << 2) | (ci ? 1 : 0)).u8(t);
		out.u16(table.length + 2).add(table.bytes());
	}
	return out.add(unknownZ).add(acZ).add(dcZ).add(rleZ).bytes();
}

/**
 * OpenEXR's ZSTD chunk: the rows (start, samples, bytes a sample), the 16-bit ones and then the 32-bit ones, each
 * set with its bytes split into planes, Zstandard-compressed, behind a 24-byte header.
 */
function zstd(raw: Uint8Array, rows: ReadonlyArray<readonly [number, number, number]>, part: WPart): Uint8Array {
	const { format, delta = false } = part.zstd ?? { format: 1 };
	const sorted = [...rows].sort((a, b) => a[0] - b[0]);
	const inner = new Bytes();
	for (const el of [2, 4]) {
		const set = sorted.filter((r) => r[2] === el);
		if (!set.length) continue;
		const bytes = new Uint8Array(set.reduce((n, r) => n + r[1] * el, 0));
		const dv = new DataView(raw.buffer, raw.byteOffset);
		let o = 0;
		for (const [at, n] of set)
			for (let j = 0; j < n; j++, o += el) {
				const get = (k: number): number => (el === 2 ? dv.getUint16(at + k * 2, true) : dv.getUint32(at + k * 4, true));
				const v = delta && j ? (el === 2 ? (get(j) - get(j - 1)) & 0xffff : (get(j) - get(j - 1)) >>> 0) : get(j);
				for (let k = 0; k < el; k++) bytes[o + k] = (v / 2 ** (8 * k)) & 255;
			}
		const n = bytes.length / el, planes = new Uint8Array(bytes.length);
		for (let i = 0; i < n; i++) for (let k = 0; k < el; k++) planes[k * n + i] = bytes[i * el + k]!;
		inner.u64(bytes.length).add(planes);
	}
	const z = zstdCompressSync(inner.bytes());
	return new Bytes().add(new TextEncoder().encode('zstd-exr')).i32(format).i32(format === 2 && delta ? 1 : 0).u64(z.length).add(z).bytes();
}

function compress(compression: number, raw: Uint8Array, channels: readonly WChannel[], b: WBlock, part: WPart): Uint8Array {
	const packed =
		compression === RLE ? rleEncode(predict(raw))
		: compression === ZIPS || compression === ZIP ? zlib(predict(raw))
		: compression === PIZ ? piz(raw, channels, b)
		: compression === PXR24 ? pxr24(raw, channels, b)
		: compression === B44 || compression === B44A ? b44(raw, channels, b, compression === B44A)
		: compression === DWAA || compression === DWAB ? dwa(raw, channels, b, part.dwa!)
		: compression === ZSTD ? zstd(raw, b.rows.flatMap((r, i) => r.map((at) => [at, b.nx[i]!, (channels[i]!.type ?? 1) === 1 ? 2 : 4] as const)), part)
		: raw;
	// As OpenEXR does: a chunk that doesn't shrink is stored as it is.
	return packed.length < raw.length ? packed : raw;
}

// ---- Files ----

function block(channels: readonly WChannel[], x0: number, y0: number, x1: number, y1: number): WBlock & { size: number } {
	const nx = channels.map((c) => samples(c.xs ?? 1, x0, x1));
	const rows = channels.map((): number[] => []);
	let size = 0;
	for (let y = y0; y <= y1; y++)
		channels.forEach((c, i) => {
			if (!on(y, c.ys ?? 1)) return;
			rows[i]!.push(size);
			size += nx[i]! * ((c.type ?? 1) === 1 ? 2 : 4);
		});
	return { x0, y0, x1, y1, nx, ny: rows.map((r) => r.length), rows, size };
}

function raster(part: WPart, b: WBlock & { size: number }, lx: number, ly: number): Uint8Array {
	const raw = new Uint8Array(b.size);
	const dv = new DataView(raw.buffer);
	part.channels.forEach((c, i) => {
		const xs = c.xs ?? 1, ys = c.ys ?? 1;
		b.rows[i]!.forEach((at, r) => {
			const y = (Math.ceil(b.y0 / ys) + r) * ys;
			for (let k = 0; k < b.nx[i]!; k++) {
				const x = (Math.ceil(b.x0 / xs) + k) * xs;
				const v = part.value ? part.value(i, x, y, lx, ly) : 0;
				const type = c.type ?? 1;
				if (type === 1) dv.setUint16(at + 2 * k, halfBits(v), true);
				else if (type === 2) dv.setFloat32(at + 4 * k, v, true);
				else dv.setUint32(at + 4 * k, v, true);
			}
		});
	});
	return raw;
}

const levels = (n: number, mode: number, round: number, other: number): number[] => {
	if (!mode) return [n];
	const r = round ? Math.ceil : Math.floor;
	const count = r(Math.log2(mode === 1 ? Math.max(n, other) : n)) + 1;
	return Array.from({ length: count }, (_, l) => Math.max(1, r(n / 2 ** l)));
};

/** The chunks of a part: each one's bytes after the part number. */
function chunks(part: WPart): Uint8Array[] {
	const [dx0, dy0, dx1, dy1] = part.data;
	const compression = part.compression ?? NONE;
	const out: Array<{ key: number; bytes: Uint8Array }> = [];
	if (part.deep) {
		for (let y0 = dy0; y0 <= dy1; y0 += LINES[compression]!) {
			const y1 = Math.min(y0 + LINES[compression]! - 1, dy1);
			const table = new Bytes(), data = new Bytes();
			for (let y = y0; y <= y1; y++) {
				let total = 0;
				for (let x = dx0; x <= dx1; x++) table.i32((total += part.deep.count(x, y)));
				part.channels.forEach((c, i) => {
					for (let x = dx0; x <= dx1; x++)
						for (let s = 0; s < part.deep!.count(x, y); s++) {
							const v = part.deep!.value(i, x, y, s);
							if ((c.type ?? 1) === 1) data.u16(halfBits(v));
							else if (c.type === 2) data.f32(v);
							else data.i32(v);
						}
				});
			}
			// ZSTD's rows: the count table's, one a line; the data's, per line and channel, the line's samples.
			const width = dx1 - dx0 + 1;
			const tableRows = Array.from({ length: y1 - y0 + 1 }, (_, r) => [r * width * 4, width, 4] as const);
			const dataRows: Array<readonly [number, number, number]> = [];
			for (let y = y0, at = 0; y <= y1; y++) {
				let total = 0;
				for (let x = dx0; x <= dx1; x++) total += part.deep.count(x, y);
				for (const c of part.channels) {
					const el = (c.type ?? 1) === 1 ? 2 : 4;
					dataRows.push([at, total, el]);
					at += total * el;
				}
			}
			const pack = (raw: Uint8Array, rows: ReadonlyArray<readonly [number, number, number]>): Uint8Array => {
				const p = compression === RLE ? rleEncode(predict(raw)) : compression === ZIPS || compression === ZIP ? zlib(predict(raw)) : compression === ZSTD ? zstd(raw, rows, part) : raw;
				return p.length < raw.length ? p : raw;
			};
			const t = pack(table.bytes(), tableRows), d = data.length ? pack(data.bytes(), dataRows) : new Uint8Array(0);
			out.push({ key: y0, bytes: new Bytes().i32(y0).u64(t.length).u64(d.length).u64(data.length).add(t).add(d).bytes() });
		}
	} else if (part.tiles) {
		const { w: tw, h: th, mode = 0, round = 0 } = part.tiles;
		const W = dx1 - dx0 + 1, H = dy1 - dy0 + 1;
		const ws = levels(W, mode, round, H), hs = levels(H, mode, round, W);
		const pairs = mode === 2 ? hs.flatMap((_, ly) => ws.map((_, lx) => [lx, ly] as const)) : ws.map((_, l) => [l, l] as const);
		for (const [lx, ly] of pairs) {
			const lw = ws[lx]!, lh = hs[ly]!;
			for (let ty = 0; ty < Math.ceil(lh / th); ty++)
				for (let tx = 0; tx < Math.ceil(lw / tw); tx++) {
					const x0 = dx0 + tx * tw, y0 = dy0 + ty * th;
					const b = block(part.channels, x0, y0, Math.min(x0 + tw, dx0 + lw) - 1, Math.min(y0 + th, dy0 + lh) - 1);
					const data = compress(compression, raster(part, b, lx, ly), part.channels, b, part);
					out.push({ key: out.length, bytes: new Bytes().i32(tx).i32(ty).i32(lx).i32(ly).i32(data.length).add(data).bytes() });
				}
		}
	} else {
		for (let y0 = dy0; y0 <= dy1; y0 += LINES[compression]!) {
			const b = block(part.channels, dx0, y0, dx1, Math.min(y0 + LINES[compression]! - 1, dy1));
			const data = compress(compression, raster(part, b, 0, 0), part.channels, b, part);
			out.push({ key: y0, bytes: new Bytes().i32(y0).i32(data.length).add(data).bytes() });
		}
	}
	return out.map((c) => c.bytes);
}

/** An OpenEXR file of `parts` (more than one: a multi-part file). */
export function writeEXR(parts: readonly WPart[]): Uint8Array {
	const multi = parts.length > 1;
	const all = parts.map(chunks);
	const head = new Bytes().i32(20000630);
	const single = parts[0]!;
	head.i32(2 | (!multi && single.tiles ? 0x200 : 0) | (!multi && single.deep ? 0x800 : 0) | (multi ? 0x1000 : 0));
	parts.forEach((p, k) => {
		const ch = new Bytes();
		for (const c of p.channels) ch.str(c.name).i32(c.type ?? 1).u8(c.pLinear ? 1 : 0).u8(0).u8(0).u8(0).i32(c.xs ?? 1).i32(c.ys ?? 1);
		ch.u8(0);
		const box = (b: readonly number[]): Bytes => b.reduce((o, v) => o.i32(v), new Bytes());
		head.attr('channels', 'chlist', ch);
		head.attr('compression', 'compression', new Bytes().u8(p.compression ?? NONE));
		head.attr('dataWindow', 'box2i', box(p.data));
		head.attr('displayWindow', 'box2i', box(p.display ?? p.data));
		head.attr('lineOrder', 'lineOrder', new Bytes().u8(p.decreasing ? 1 : 0));
		head.attr('pixelAspectRatio', 'float', new Bytes().f32(1));
		head.attr('screenWindowCenter', 'v2f', new Bytes().f32(0).f32(0));
		head.attr('screenWindowWidth', 'float', new Bytes().f32(1));
		if (p.tiles) head.attr('tiles', 'tiledesc', new Bytes().i32(p.tiles.w).i32(p.tiles.h).u8((p.tiles.mode ?? 0) | ((p.tiles.round ?? 0) << 4)));
		if (p.chroma) head.attr('chromaticities', 'chromaticities', p.chroma.reduce((o, v) => o.f32(v), new Bytes()));
		if (p.envmap !== undefined) head.attr('envmap', 'envmap', new Bytes().u8(p.envmap));
		if (multi || p.name) head.attr('name', 'string', new Bytes().add([...(p.name ?? `part${k}`)].map((c) => c.charCodeAt(0))));
		if (multi || p.deep) {
			const type = p.deep ? 'deepscanline' : p.tiles ? 'tiledimage' : 'scanlineimage';
			head.attr('type', 'string', new Bytes().add([...type].map((c) => c.charCodeAt(0))));
			head.attr('chunkCount', 'int', new Bytes().i32(all[k]!.length));
		}
		if (p.deep) head.attr('version', 'int', new Bytes().i32(1));
		head.u8(0);
	});
	if (multi) head.u8(0);
	const tables = all.reduce((n, c) => n + c.length * 8, 0);
	let at = head.length + tables;
	const offsets = new Bytes();
	const body = new Bytes();
	all.forEach((cs, k) => {
		// Decreasing line order: the chunks come last line first (the table still lists them by line).
		const order = parts[k]!.decreasing ? cs.map((_, i) => cs.length - 1 - i) : cs.map((_, i) => i);
		const where = new Array<number>(cs.length);
		for (const i of order) {
			where[i] = at;
			const prefix = multi ? 4 : 0;
			if (multi) body.i32(k);
			body.add(cs[i]!);
			at += prefix + cs[i]!.length;
		}
		for (const w of where) offsets.u64(w);
	});
	return new Uint8Array([...head.bytes(), ...offsets.bytes(), ...body.bytes()]);
}
