import { registerEXRCodec, type EXRBlock, type EXRChannel } from './exr.ts';

const fail = (why: string): never => {
	throw new Error(`ather3d: decodeEXR: ${why}`);
};

// ---- Zstandard (RFC 8878), decoding only ----

/** A bitstream read backwards from its end, past the 1 bit that pads its last byte. */
class Backward {
	private pos: number;
	private readonly b: Uint8Array;
	private readonly start: number;
	constructor(b: Uint8Array, start: number, end: number) {
		this.b = b;
		this.start = start;
		const last = b[end - 1];
		if (end <= start || !last) fail('bad Zstandard bitstream');
		this.pos = (end - start) * 8 - 8 + 31 - Math.clz32(last!);
	}
	get left(): number {
		return this.pos;
	}
	/** The next `n` (≤ 24) bits, zeros past the start of the stream, without consuming them. */
	peek(n: number): number {
		const at = this.pos - n;
		if (at >= 0) {
			const i = this.start + (at >> 3);
			const w = this.b[i]! | ((this.b[i + 1] ?? 0) << 8) | ((this.b[i + 2] ?? 0) << 16) | ((this.b[i + 3] ?? 0) << 24);
			return (w >>> (at & 7)) & ((1 << n) - 1);
		}
		return this.pos <= 0 ? 0 : this.peek(this.pos) << -at;
	}
	read(n: number): number {
		if (!n) return 0;
		if (n > 24) {
			const hi = this.read(n - 16);
			return hi * 65536 + this.read(16);
		}
		const v = this.peek(n);
		this.pos -= n;
		return v;
	}
	skip(n: number): void {
		this.pos -= n;
	}
}

/** An FSE decoding table: per state, its symbol, bits to read and the base of the next state. */
interface FSE {
	readonly log: number;
	readonly sym: Uint8Array;
	readonly bits: Uint8Array;
	readonly base: Uint16Array;
}

function fseTable(norm: ArrayLike<number>, log: number): FSE {
	const size = 1 << log;
	const sym = new Uint8Array(size), bits = new Uint8Array(size), base = new Uint16Array(size);
	const next = new Uint16Array(norm.length);
	let high = size - 1;
	for (let s = 0; s < norm.length; s++) {
		if (norm[s] === -1) {
			sym[high--] = s;
			next[s] = 1;
		} else next[s] = norm[s]!;
	}
	const step = (size >> 1) + (size >> 3) + 3, mask = size - 1;
	for (let s = 0, p = 0; s < norm.length; s++) {
		for (let k = 0; k < norm[s]!; k++) {
			sym[p] = s;
			do p = (p + step) & mask;
			while (p > high);
		}
	}
	for (let i = 0; i < size; i++) {
		const n = next[sym[i]!]!++;
		bits[i] = log - (31 - Math.clz32(n));
		base[i] = (n << bits[i]!) - size;
	}
	return { log, sym, bits, base };
}

/** Reads an FSE table description at `b[p]`; returns the table and the bytes it took. */
function readFSE(b: Uint8Array, p: number, maxSymbol: number, maxLog: number): [FSE, number] {
	let bitPos = 0;
	const bits = (n: number): number => {
		let v = 0;
		for (let i = 0; i < n; i++, bitPos++) v |= ((b[p + (bitPos >> 3)] ?? fail('Zstandard table ends early')) >> (bitPos & 7) & 1) << i;
		return v;
	};
	const log = bits(4) + 5;
	if (log > maxLog) fail('bad Zstandard table');
	let remaining = (1 << log) + 1, threshold = 1 << log, nb = log + 1;
	const norm: number[] = [];
	while (remaining > 1 && norm.length <= maxSymbol) {
		const max = 2 * threshold - 1 - remaining;
		let v = bits(nb - 1);
		if (v >= max) {
			v |= bits(1) << (nb - 1);
			if (v >= threshold) v -= max;
		}
		const count = v - 1;
		remaining -= Math.abs(count);
		norm.push(count);
		if (count === 0) {
			// Repeats of zero: 2 bits each, 3 meaning more.
			for (;;) {
				const r = bits(2);
				for (let i = 0; i < r; i++) norm.push(0);
				if (r !== 3) break;
			}
		}
		while (remaining < threshold) (nb--, (threshold >>= 1));
	}
	if (remaining !== 1 || norm.length > maxSymbol + 1) fail('bad Zstandard table');
	return [fseTable(norm, log), (bitPos + 7) >> 3];
}

const LL_BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
const LL_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BITS = [...new Array<number>(32).fill(0), 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const ML_BASE = ML_BITS.reduce<number[]>((a, _n, i) => (a.push(i < 32 ? i + 3 : a[i - 1]! + (1 << ML_BITS[i - 1]!)), a), []);
const LL_NORM = [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1];
const ML_NORM = [1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1];
const OF_NORM = [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1];
let predefined: [FSE, FSE, FSE] | undefined;

/** A Huffman decoding table, by the next `log` bits: symbol and code length. */
interface Huffman {
	readonly log: number;
	readonly sym: Uint8Array;
	readonly len: Uint8Array;
}

/** Reads a Huffman tree description at `b[p]`; returns the table and the bytes it took. */
function readHuffman(b: Uint8Array, p: number): [Huffman, number] {
	const h = b[p] ?? fail('Zstandard literals end early');
	const weights: number[] = [];
	let used: number;
	if (h >= 128) {
		const n = h - 127;
		for (let i = 0; i < n; i++) weights.push(i & 1 ? b[p + 1 + (i >> 1)]! & 15 : b[p + 1 + (i >> 1)]! >> 4);
		used = 1 + ((n + 1) >> 1);
	} else {
		// FSE-coded weights: two states taking turns over a backward stream.
		const [t, size] = readFSE(b, p + 1, 255, 6);
		const s = new Backward(b, p + 1 + size, p + 1 + h);
		let s1 = s.read(t.log), s2 = s.read(t.log);
		for (;;) {
			weights.push(t.sym[s1]!);
			if (s.left < t.bits[s1]!) {
				weights.push(t.sym[s2]!);
				break;
			}
			s1 = t.base[s1]! + s.read(t.bits[s1]!);
			weights.push(t.sym[s2]!);
			if (s.left < t.bits[s2]!) {
				weights.push(t.sym[s1]!);
				break;
			}
			s2 = t.base[s2]! + s.read(t.bits[s2]!);
			if (weights.length > 255) fail('bad Zstandard Huffman tree');
		}
		used = 1 + h;
	}
	// The last weight makes the total a power of two.
	let total = 0;
	for (const w of weights) if (w) total += 1 << (w - 1);
	if (!total) fail('bad Zstandard Huffman tree');
	const log = 32 - Math.clz32(total);
	const rest = (1 << log) - total;
	if (log > 11 || rest & (rest - 1)) fail('bad Zstandard Huffman tree');
	weights.push(32 - Math.clz32(rest));
	const size = 1 << log;
	const sym = new Uint8Array(size), len = new Uint8Array(size);
	const start = new Array<number>(log + 2).fill(0);
	for (let w = 1, next = 0; w <= log; w++) {
		start[w] = next;
		next += weights.filter((x) => x === w).length << (w - 1);
	}
	weights.forEach((w, s) => {
		if (!w) return;
		const n = (1 << w) >> 1;
		sym.fill(s, start[w]!, start[w]! + n);
		len.fill(log + 1 - w, start[w]!, start[w]! + n);
		start[w]! += n;
	});
	return [{ log, sym, len }, used];
}

/** Decodes a Zstandard stream (one or more frames) into at most `max` bytes. */
export function zstdDecompress(b: Uint8Array, max: number): Uint8Array {
	let out = new Uint8Array(Math.min(max, 1 << 16));
	let o = 0;
	const room = (n: number): void => {
		if (o + n > max) fail('Zstandard data is longer than its block');
		if (o + n > out.length) {
			const bigger = new Uint8Array(Math.min(max, Math.max(out.length * 2, o + n)));
			bigger.set(out.subarray(0, o));
			out = bigger;
		}
	};
	let p = 0;
	const u32 = (at: number): number => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)) + b[at + 3]! * 2 ** 24;
	while (p < b.length) {
		if (p + 4 > b.length) fail('Zstandard data ends early');
		const magic = u32(p);
		if (magic >>> 4 === 0x184d2a5) {
			p += 8 + u32(p + 4);
			continue;
		}
		if (magic !== 0xfd2fb528) fail('not a Zstandard frame');
		const fhd = b[p + 4]!;
		p += 5;
		const single = fhd & 32, dictBytes = [0, 1, 2, 4][fhd & 3]!, fcsBytes = [single ? 1 : 0, 2, 4, 8][fhd >> 6]!;
		if (!single) p++;
		let dict = 0;
		for (let i = 0; i < dictBytes; i++) dict += b[p + i]! * 256 ** i;
		if (dict) fail('Zstandard dictionaries are not supported');
		p += dictBytes + fcsBytes;
		const frameStart = o;
		let huff: Huffman | undefined;
		let tables: [FSE | undefined, FSE | undefined, FSE | undefined] = [undefined, undefined, undefined];
		const rep = [1, 4, 8];
		for (let last = 0; !last; ) {
			if (p + 3 > b.length) fail('Zstandard data ends early');
			const bh = b[p]! | (b[p + 1]! << 8) | (b[p + 2]! << 16);
			p += 3;
			last = bh & 1;
			const type = (bh >> 1) & 3, size = bh >>> 3;
			if (type === 0) {
				if (p + size > b.length) fail('Zstandard data ends early');
				room(size);
				out.set(b.subarray(p, p + size), o);
				(o += size), (p += size);
				continue;
			}
			if (type === 1) {
				room(size);
				out.fill(b[p++]!, o, o + size);
				o += size;
				continue;
			}
			if (type === 3 || p + size > b.length) fail('bad Zstandard block');
			const end = p + size;
			// Literals.
			const lh = b[p]!, ltype = lh & 3, sf = (lh >> 2) & 3;
			let regen: number, lits: Uint8Array;
			if (ltype < 2) {
				const hb = sf === 1 ? 2 : sf === 3 ? 3 : 1;
				regen = hb === 1 ? lh >> 3 : hb === 2 ? (lh >> 4) + (b[p + 1]! << 4) : (lh >> 4) + (b[p + 1]! << 4) + (b[p + 2]! << 12);
				p += hb;
				if (ltype === 0) {
					if (p + regen > end) fail('Zstandard literals end early');
					lits = b.subarray(p, (p += regen));
				} else lits = new Uint8Array(regen).fill(b[p++]!);
			} else {
				const hb = sf < 2 ? 3 : sf + 2, nb = sf < 2 ? 10 : sf === 2 ? 14 : 18;
				let v = 0;
				for (let i = 0; i < hb; i++) v += b[p + i]! * 256 ** i;
				regen = Math.floor(v / 16) % 2 ** nb;
				const csize = Math.floor(v / 2 ** (4 + nb)) % 2 ** nb;
				p += hb;
				const lend = p + csize;
				if (lend > end) fail('Zstandard literals end early');
				if (ltype === 2) {
					const [t, used] = readHuffman(b, p);
					huff = t;
					p += used;
				}
				const t = huff ?? fail('Zstandard literals reuse a table they have not had');
				lits = new Uint8Array(regen);
				const streams = sf === 0 ? [[p, lend, regen]] : (() => {
					const s1 = b[p]! | (b[p + 1]! << 8), s2 = b[p + 2]! | (b[p + 3]! << 8), s3 = b[p + 4]! | (b[p + 5]! << 8);
					const q = p + 6, part = Math.ceil(regen / 4);
					return [[q, q + s1, part], [q + s1, q + s1 + s2, part], [q + s1 + s2, q + s1 + s2 + s3, part], [q + s1 + s2 + s3, lend, regen - 3 * part]];
				})();
				let w = 0;
				for (const [a, z, n] of streams) {
					if (z! > lend || a! > z! || n! < 0) fail('bad Zstandard literals');
					const s = new Backward(b, a!, z!);
					for (let i = 0; i < n!; i++) {
						const k = s.peek(t.log);
						lits[w++] = t.sym[k]!;
						s.skip(t.len[k]!);
					}
					if (s.left !== 0) fail('bad Zstandard literals');
				}
				p = lend;
			}
			// Sequences.
			let nseq = b[p++] ?? fail('Zstandard data ends early');
			if (nseq >= 128) nseq = nseq === 255 ? b[p++]! + (b[p++]! << 8) + 0x7f00 : ((nseq - 128) << 8) + b[p++]!;
			let lit = 0;
			if (nseq) {
				const modes = b[p++]!;
				predefined ??= [fseTable(LL_NORM, 6), fseTable(OF_NORM, 5), fseTable(ML_NORM, 6)];
				const pick = (k: number, mode: number, maxSym: number, maxLog: number): FSE => {
					if (mode === 0) return predefined![k]!;
					if (mode === 1) return fseTable(Object.assign(new Array<number>((b[p] ?? 0) + 1).fill(0), { [b[p++]!]: 1 }), 0);
					if (mode === 3) return tables[k] ?? fail('Zstandard sequences reuse a table they have not had');
					const [t, used] = readFSE(b, p, maxSym, maxLog);
					p += used;
					return t;
				};
				const ll = pick(0, modes >> 6, 35, 9), of = pick(1, (modes >> 4) & 3, 31, 8), ml = pick(2, (modes >> 2) & 3, 52, 9);
				tables = [ll, of, ml];
				const s = new Backward(b, p, end);
				let sl = s.read(ll.log), so = s.read(of.log), sm = s.read(ml.log);
				for (let n = 0; n < nseq; n++) {
					const oc = of.sym[so]!, mc = ml.sym[sm]!, lc = ll.sym[sl]!;
					if (oc > 31 || mc > 52 || lc > 35) fail('bad Zstandard sequence');
					let offset = 2 ** oc + s.read(oc);
					const mlen = ML_BASE[mc]! + s.read(ML_BITS[mc]!);
					const llen = LL_BASE[lc]! + s.read(LL_BITS[lc]!);
					// Offsets 1 to 3 repeat a recent one (shifted by one after no literals).
					if (offset > 3) {
						offset -= 3;
						rep.unshift(offset);
						rep.length = 3;
					} else {
						const k = offset - 1 + (llen ? 0 : 1);
						const v = k === 3 ? rep[0]! - 1 : rep[k]!;
						if (k) {
							rep.splice(k === 3 ? 2 : k, 1);
							rep.unshift(v);
						}
						offset = v;
					}
					if (n < nseq - 1) {
						sl = ll.base[sl]! + s.read(ll.bits[sl]!);
						sm = ml.base[sm]! + s.read(ml.bits[sm]!);
						so = of.base[so]! + s.read(of.bits[so]!);
					}
					if (lit + llen > lits.length || offset > o + llen - frameStart || !offset) fail('bad Zstandard sequence');
					room(llen + mlen);
					out.set(lits.subarray(lit, lit + llen), o);
					o += llen;
					lit += llen;
					for (let i = 0; i < mlen; i++, o++) out[o] = out[o - offset]!;
				}
				if (s.left !== 0) fail('bad Zstandard sequences');
			}
			room(lits.length - lit);
			out.set(lits.subarray(lit), o);
			o += lits.length - lit;
			p = end;
		}
		if (fhd & 4) p += 4;
	}
	return out.subarray(0, o);
}

// ---- OpenEXR's ZSTD chunks ----

/**
 * Undoes OpenEXR 3.5's ZSTD compression (see its internal_zstd.c): a 24-byte header ("zstd-exr", format, flags,
 * size), then Zstandard data holding the chunk's 16-bit channel rows (line by line), then its 32-bit ones, each
 * set split into byte planes, and with format 2 and flag 1 stored as deltas along each row.
 */
function unzstd(src: Uint8Array, channels: readonly EXRChannel[], b: EXRBlock, deep?: true | readonly number[]): Uint8Array {
	const size = b.size;
	if (src.length < 24 || [0x7a, 0x73, 0x74, 0x64, 0x2d, 0x65, 0x78, 0x72].some((v, i) => src[i] !== v)) {
		if (src.length !== size) fail('ZSTD chunk without its header');
		return src;
	}
	const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
	const format = dv.getUint32(8, true), flags = dv.getUint32(12, true);
	const payload = dv.getUint32(16, true) + dv.getUint32(20, true) * 2 ** 32;
	if (!((format === 1 && flags === 0) || (format === 2 && !(flags & ~1))) || 24 + payload !== src.length) fail('bad ZSTD chunk header');
	const inner = zstdDecompress(src.subarray(24), size + 16);
	// The rows: per chunk line, per channel, how many samples of how many bytes (the count table: one 4-byte row a line).
	const lines = b.y1 - b.y0 + 1;
	const rows: Array<[number, number]> = [];
	for (let r = 0; r < lines; r++) {
		if (deep === true) rows.push([b.x1 - b.x0 + 1, 4]);
		else
			channels.forEach((c, i) => {
				const y = b.y0 + r;
				rows.push([deep ? deep[r]! : ((y % c.ys) + c.ys) % c.ys ? 0 : b.nx[i]!, c.bytes]);
			});
	}
	const split = rows.reduce((n, [k, w]) => (w === 2 ? n + k * 2 : n), 0);
	if (rows.reduce((n, [k, w]) => n + k * w, 0) !== size) fail('ZSTD chunk does not match its block');
	const segments = split && split < size ? [[split, 2], [size - split, 4]] : [[size, split ? 2 : 4]];
	const sorted = new Uint8Array(size);
	let q = 0, t = 0;
	for (const [len, el] of segments) {
		if (q + 8 > inner.length || inner[q]! + inner[q + 1]! * 256 + inner[q + 2]! * 65536 + inner[q + 3]! * 2 ** 24 !== len || inner[q + 4]! | inner[q + 5]! | inner[q + 6]! | inner[q + 7]!) fail('bad ZSTD chunk');
		q += 8;
		if (q + len! > inner.length) fail('ZSTD chunk ends early');
		const n = len! / el!;
		for (let i = 0; i < n; i++) for (let k = 0; k < el!; k++) sorted[t + i * el! + k] = inner[q + k * n + i]!;
		(q += len!), (t += len!);
	}
	if (q !== inner.length) fail('bad ZSTD chunk');
	// Where each row sits in the sorted order: every 16-bit row, then every 32-bit one.
	const at: number[] = [];
	let s16 = 0, s32 = split;
	for (const [k, w] of rows) at.push(w === 2 ? ((s16 += k * 2), s16 - k * 2) : ((s32 += k * w), s32 - k * w));
	if (format === 2 && flags & 1) {
		const sv = new DataView(sorted.buffer);
		rows.forEach(([k, w], i) => {
			for (let j = 1, o = at[i]!; j < k; j++) {
				if (w === 2) {
					const v = (sorted[o + j * 2]! | (sorted[o + j * 2 + 1]! << 8)) + (sorted[o + j * 2 - 2]! | (sorted[o + j * 2 - 1]! << 8));
					(sorted[o + j * 2] = v), (sorted[o + j * 2 + 1] = v >> 8);
				} else {
					sv.setUint32(o + j * 4, (sv.getUint32(o + j * 4, true) + sv.getUint32(o + j * 4 - 4, true)) >>> 0, true);
				}
			}
		});
	}
	const out = new Uint8Array(size);
	let w = 0;
	rows.forEach(([k, el], i) => {
		out.set(sorted.subarray(at[i]!, at[i]! + k * el), w);
		w += k * el;
	});
	return out;
}

/**
 * Lets `decodeEXR()` read OpenEXR 3.5's ZSTD compression. Call it once; apps that never do leave the Zstandard
 * decoder (about 4 KB gzipped) out of their bundle.
 */
export function useEXRZstd(): void {
	registerEXRCodec(13, unzstd);
}
