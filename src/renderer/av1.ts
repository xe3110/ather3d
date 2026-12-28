// AV1 decoding for ./avif.ts: 8 to 12 bits, all chroma layouts. This file decodes pictures that stand alone, with every
// intra tool of the AV1 specification. Names in capitals stand for the specification's tables of probabilities. What few
// pictures use is in files of their own: ./av1-inter.ts (frames predicted from other frames: animated and layered
// pictures), ./av1-qm.ts (quantizer matrices) and ./av1-grain.ts (film grain, enlarging).
import type { InterFrame } from './av1-inter.ts';
import { BITS, LENGTHS } from './av1-tables.ts';

const fail = (why = 'the AVIF image is damaged'): never => {
	throw new Error(`ather3d: ${why}`);
};
const { min, max, abs, floor, clz32 } = Math;
const clamp = (v: number, low: number, high: number): number => (v < low ? low : v > high ? high : v);
const log2 = (v: number): number => 31 - clz32(v);

export interface AV1Picture {
	readonly width: number;
	readonly height: number;
	readonly depth: number;
	/** Brightness, then the two color planes if there are any. */
	readonly planes: Uint16Array[];
	/** Samples per row of each plane. */
	readonly strides: number[];
	/** 1 where the color planes have half the size. */
	readonly subX: number;
	readonly subY: number;
	/** Primary colors, brightness curve and color matrix (numbers of ITU-T H.273), and whether samples use the full range. */
	readonly primaries: number;
	readonly transfer: number;
	readonly matrix: number;
	readonly full: boolean;
}

/** A decoded frame, and what frames that are predicted from it use. */
export interface AV1Frame {
	readonly picture: AV1Picture;
	/** 0 key, 1 or 3 predicted from others, 2 without others. */
	readonly type: number;
	readonly rows: number;
	readonly cols: number;
	/** When it is shown, and when the frames it was predicted from are. */
	readonly hint: number;
	readonly hints: number[];
	readonly motion: Int16Array | undefined;
	readonly gm: number[][] | undefined;
	readonly chances: Uint16Array;
	readonly deltas: number[];
	readonly features: (number | undefined)[][];
	readonly segments: Uint8Array;
	readonly grain: Grain | undefined;
	readonly seed: number;
}
type Grain = (picture: AV1Picture, seed: number) => void;

/** Reads numbers stored the way ./av1-tables.ts describes. */
export type Numbers = () => number;
export function numbers(lengths: string, bits: string): Numbers {
	const b = atob(bits);
	let i = 0, p = 0;
	return () => {
		const n = lengths.charCodeAt(i++) - 97;
		let v = n && 1;
		for (let k = 1; k < n; k++, p++) v = v * 2 + ((b.charCodeAt(p >> 3) >> (7 - (p & 7))) & 1);
		return v & 1 ? -(v + 1) / 2 : v / 2;
	};
}

// ---- Tables ----

// Groups of probabilities: how many sets, and of how many symbols.
const GROUPS = [25, 13, 13, 13, 13, 14, 8, 7, 1, 2, 4, 4, 4, 10, 4, 10, 4, 10, 4, 8, 3, 8, 3, 2, 3, 3, 3, 3, 3, 3, 21, 2, 1, 5, 22, 2, 3, 2, 1, 4, 2, 11, 2, 2, 2, 2, 20, 2, 7, 7, 7, 7, 5, 2, 5, 3, 5, 4, 5, 5, 5, 6, 5, 7, 5, 8, 5, 2, 5, 3, 5, 4, 5, 5, 5, 6, 5, 7, 5, 8, 21, 2, 2, 2, 1, 4, 5, 4, 26, 7, 39, 5, 2, 16, 1, 12, 4, 2, 1, 8, 6, 16, 1, 2, 1, 2, 1, 3];
const COEFFICIENTS = [65, 2, 4, 5, 4, 6, 4, 7, 4, 8, 4, 9, 2, 10, 2, 11, 90, 2, 6, 2, 40, 3, 420, 4, 168, 4];
const PLACES: number[] = [];
let SIZE = 0;
for (const g of [GROUPS, COEFFICIENTS]) for (let i = 0; i < g.length; i += 2) PLACES.push(SIZE), (SIZE += g[i]! * (g[i + 1]! + 1));
const [Y_MODE, UV_NO_CFL, UV_CFL, ANGLE, INTRABC, PART8, PART16, PART32, PART64, PART128, SEGMENT, TX8, TX16, TX32, TX64, TX_SPLIT, FILTER_MODE, USE_FILTER, SKIP, MV_JOINT, MV_CLASS, MV_SIGN, MV_CLASS0, MV_BIT, PALETTE_Y, PALETTE_UV] = PLACES as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
const COLOR = 26;
const [HAS_PALETTE_Y, HAS_PALETTE_UV, DELTA_Q, DELTA_LF, INTRA_TX1, INTRA_TX2, INTER_TX1, INTER_TX2, INTER_TX3, CFL_SIGN, CFL_ALPHA, WIENER, SGRPROJ, RESTORATION, ALL_ZERO] = PLACES.slice(40) as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
const EOB = 55;
const [EOB_EXTRA, DC_SIGN, BASE_EOB, BASE, RANGE] = PLACES.slice(62) as [number, number, number, number, number];
const PARTITIONS = [0, PART8, PART16, PART32, PART64, PART128];

interface Tables {
	/** The starting probabilities, by quantizer. */
	readonly start: Uint16Array[];
	/** Quantizer steps: 256 for each bit depth, of the average and of the rest. */
	readonly dc: Uint16Array;
	readonly ac: Uint16Array;
	readonly smooth: Uint8Array;
	readonly slope: Uint16Array;
	readonly taps: Int8Array;
}
let tables: Tables | undefined;
/** Reads a group of probabilities to `o`, each set relative to the one before it (or to the same one in `before`). */
const group = (next: Numbers, c: Uint16Array, o: number, sets: number, n: number, before?: Uint16Array): void => {
	for (let j = 0; j < sets; j++, o += n + 1) {
		const s = before ?? c, from = before ? o : o - n - 1;
		for (let i = 0; i < n - 1; i++) {
			const like = (k: number): number => (before || j ? s[from + k]! : floor(((k + 1) * 32768) / n));
			const last = i ? like(i - 1) : 0, now = i ? c[o + i - 1]! : 0;
			c[o + i] = next() + (i ? (last > 32767 ? 32768 : now + floor(((like(i) - last) * (32768 - now)) / (32768 - last) + 0.5)) : like(0));
		}
		c[o + n - 1] = 32768;
	}
};
function makeTables(): Tables {
	const next = numbers(LENGTHS, BITS);
	const start: Uint16Array[] = [];
	const first = new Uint16Array(SIZE);
	for (let i = 0; i < GROUPS.length; i += 2) group(next, first, PLACES[i / 2]!, GROUPS[i]!, GROUPS[i + 1]!);
	for (let q = 0; q < 4; q++) {
		const c = (start[q] = first.slice());
		for (let i = 0; i < COEFFICIENTS.length; i += 2) group(next, c, PLACES[(GROUPS.length + i) / 2]!, COEFFICIENTS[i]!, COEFFICIENTS[i + 1]!, start[q - 1]);
	}
	const rising = <T extends { [i: number]: number }>(a: T, at: number, n: number): T => {
		for (let i = 0, v = 0; i < n; i++) a[at + i] = v += next();
		return a;
	};
	const steps = (): Uint16Array => {
		const a = new Uint16Array(768);
		for (let i = 0; i < 768; i += 256) rising(a, i, 256);
		return a;
	};
	const dc = steps(), ac = steps(), smooth = rising(new Uint8Array(124), 0, 124), slope = new Uint16Array(90);
	const values = rising(new Uint16Array(27), 0, 27);
	[3, 6, 9, 14, 17, 20, 23, 26, 29, 32, 36, 39, 42, 45, 48, 51, 54, 58, 61, 64, 67, 70, 73, 76, 81, 84, 87].forEach((a, i) => (slope[a] = values[i]!));
	return { start, dc, ac, smooth, slope, taps: Int8Array.from({ length: 280 }, next) };
}

/** The order of a block's coefficients, by its size (in powers of 2) and kind: 0 diagonal, 1 by column, 2 by row. */
const scans: Uint16Array[] = [];
function scanOf(lw: number, lh: number, kind: number): Uint16Array {
	const k = lw * 24 + lh * 3 + kind;
	if (scans[k]) return scans[k]!;
	const w = 1 << lw, h = 1 << lh;
	const out = new Uint16Array(w * h);
	let n = 0;
	if (kind === 2) for (; n < w * h; n++) out[n] = n;
	else if (kind) for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) out[n++] = y * w + x;
	else
		for (let d = 0; d < w + h - 1; d++)
			for (let i = 0; i <= d; i++) {
				const y = (w === h ? d & 1 : w < h) ? i : d - i;
				if (y < h && d - y < w) out[n++] = y * w + d - y;
			}
	return (scans[k] = out);
}

// Of each transform type: what runs down the columns and along the rows. 0 cosine, 1 sine, 2 mirrored sine, 3 none.
const DOWN = [0, 1, 0, 1, 2, 0, 2, 1, 2, 3, 0, 3, 1, 3, 2, 3];
const ALONG = [0, 0, 1, 1, 0, 2, 2, 2, 1, 3, 3, 0, 3, 1, 3, 2];
const MODE_TX = [0, 1, 2, 0, 3, 1, 2, 2, 1, 3, 1, 2, 3, 0];
const INTRA1 = [9, 0, 10, 11, 3, 1, 2], INTRA2 = [9, 0, 3, 1, 2];
const INTER1 = [9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 4, 5, 3, 6, 7, 8], INTER2 = [9, 10, 11, 0, 1, 2, 4, 5, 3, 6, 7, 8], INTER3 = [9, 0];
const MODE_CONTEXT = [0, 1, 2, 3, 4, 4, 4, 4, 3, 0, 1, 2, 0];
const MODE_ANGLE = [0, 90, 180, 45, 135, 113, 157, 203, 67];
const EDGE = [[0, 4, 8], [0, 5, 6], [2, 4, 4]];
const COLOR_CONTEXT = [0, 0, 0, 0, 0, 4, 3, 2, 1];
const SGR = [2, 12, 1, 4, 2, 15, 1, 6, 2, 18, 1, 8, 2, 21, 1, 9, 2, 24, 1, 10, 2, 29, 1, 11, 2, 36, 1, 12, 2, 45, 1, 13, 2, 56, 1, 14, 2, 68, 1, 15, 0, 0, 1, 5, 0, 0, 1, 8, 0, 0, 1, 11, 0, 0, 1, 14, 2, 30, 0, 0, 2, 75, 0, 0];
/** Directions of the CDEF filter, two steps (down, right) each. */
const DIRECTIONS = [-1, 1, -2, 2, 0, 1, -1, 2, 0, 1, 0, 2, 0, 1, 1, 2, 1, 1, 2, 2, 1, 0, 2, 1, 1, 0, 2, 0, 1, 0, 2, -1];

/** The number of a block size (its width and height as powers of 2, from 4 pixels). */
const blockNumber = (w: number, h: number): number => (w === h ? 3 * w : h === w + 1 ? 3 * w + 1 : w === h + 1 ? 3 * h + 2 : h > w ? 16 + 2 * w : 17 + 2 * h);

// ---- Transforms ----

/** One size and kind of transform: where its inputs come from, its steps, and where its outputs are (`~i`: negated). */
interface Transform {
	readonly from: number[];
	/** Fives: turn (0) or add and subtract (1), two places, and a turn's cosine and sine. */
	readonly steps: Int32Array;
	readonly to: number[];
}
const transforms: Transform[] = [];
function transformOf(sine: number, n: number): Transform {
	const k = n * 2 + sine;
	if (transforms[k]) return transforms[k]!;
	const size = 1 << n, list: number[] = [], all = Array.from({ length: size }, (_, i) => i);
	const cos = (a: number): number => Math.round(4096 * Math.cos((a * Math.PI) / 128));
	const brev = (bits: number, x: number): number => {
		let t = 0;
		for (let i = 0; i < bits; i++) t += ((x >> i) & 1) << (bits - 1 - i);
		return t;
	};
	// Steps that swap their two results write them that way around.
	const B = (a: number, b: number, angle: number, swap = 0): unknown => list.push(swap, a, b, cos(angle), cos(angle - 64));
	const H = (a: number, b: number, flip = 0): unknown => (flip ? list.push(2, b, a, 0, 0) : list.push(2, a, b, 0, 0));
	const times = (count: number, f: (i: number) => void): void => {
		for (let i = 0; i < count; i++) f(i);
	};
	let from: number[], to = all;
	if (sine) {
		from = all.map((i) => (i & 1 ? i - 1 : size - i - 1));
		to = all.map((i) => {
			const g = i ^ (i >> 1), at = brev(4, g & 15) >> (4 - n);
			return i & 1 ? ~at : at;
		});
		times(size / 2, (i) => B(2 * i, 2 * i + 1, n > 3 ? 62 - 8 * i : 60 - 16 * i, 1));
		times(size / 2, (i) => H(i, size / 2 + i));
		if (n > 3) {
			times(2, (i) => (B(8 + 2 * i, 9 + 2 * i, 56 - 32 * i, 1), B(13 + 2 * i, 12 + 2 * i, 8 + 32 * i, 1)));
			times(8, (i) => H((i >> 2) * 8 + (i & 3), 4 + (i >> 2) * 8 + (i & 3)));
		}
		times(size / 8, (j) => times(2, (i) => B(4 + 8 * j + 3 * i, 5 + 8 * j + i, 48 - 32 * i, 1)));
		times(size / 4, (j) => times(2, (i) => H(4 * j + i, 2 + 4 * j + i)));
		times(size / 4, (i) => B(2 + 4 * i, 3 + 4 * i, 32, 1));
	} else {
		from = all.map((i) => brev(n, i));
		// The odd inputs of each size on the way, then that size's folding.
		const s6 = n > 5, s5 = n > 4, s4 = n > 3, s3 = n > 2;
		if (s6) times(16, (i) => B(32 + i, 63 - i, 63 - 4 * brev(4, i)));
		if (s5) times(8, (i) => B(16 + i, 31 - i, 6 + (brev(3, 7 - i) << 3)));
		if (s6) times(16, (i) => H(32 + i * 2, 33 + i * 2, i & 1));
		if (s4) times(4, (i) => B(8 + i, 15 - i, 12 + (brev(2, 3 - i) << 4)));
		if (s5) times(8, (i) => H(16 + 2 * i, 17 + 2 * i, i & 1));
		if (s6) times(4, (i) => times(2, (j) => B(62 - i * 4 - j, 33 + i * 4 + j, 60 - 16 * brev(2, i) + 64 * j, 1)));
		if (s3) times(2, (i) => B(4 + i, 7 - i, 56 - 32 * i));
		if (s4) times(4, (i) => H(8 + 2 * i, 9 + 2 * i, i & 1));
		if (s5) times(2, (i) => times(2, (j) => B(30 - 4 * i - j, 17 + 4 * i + j, 24 + (j << 6) + ((1 - i) << 5), 1)));
		if (s6) times(8, (i) => times(2, (j) => H(32 + i * 4 + j, 35 + i * 4 - j, i & 1)));
		times(2, (i) => B(2 * i, 2 * i + 1, 32 + 16 * i, 1 - i));
		if (s3) times(2, (i) => H(4 + 2 * i, 5 + 2 * i, i));
		if (s4) times(2, (i) => B(14 - i, 9 + i, 48 + 64 * i, 1));
		if (s5) times(4, (i) => times(2, (j) => H(16 + 4 * i + j, 19 + 4 * i - j, i & 1)));
		if (s6) times(2, (i) => times(4, (j) => B(61 - i * 8 - j, 34 + i * 8 + j, 56 - i * 32 + (j >> 1) * 64, 1)));
		times(2, (i) => H(i, 3 - i));
		if (s3) B(6, 5, 32, 1);
		if (s4) times(2, (i) => times(2, (j) => H(8 + 4 * i + j, 11 + 4 * i - j, i)));
		if (s5) times(4, (i) => B(29 - i, 18 + i, 48 + (i >> 1) * 64, 1));
		if (s6) times(4, (i) => times(4, (j) => H(32 + 8 * i + j, 39 + 8 * i - j, i & 1)));
		if (s3) times(4, (i) => H(i, 7 - i));
		if (s4) times(2, (i) => B(13 - i, 10 + i, 32, 1));
		if (s5) times(2, (i) => times(4, (j) => H(16 + i * 8 + j, 23 + i * 8 - j, i)));
		if (s6) times(8, (i) => B(59 - i, 36 + i, i < 4 ? 48 : 112, 1));
		if (s4) times(8, (i) => H(i, 15 - i));
		if (s5) times(4, (i) => B(27 - i, 20 + i, 32, 1));
		if (s6) times(8, (i) => (H(32 + i, 47 - i), H(48 + i, 63 - i, 1)));
		if (s5) times(16, (i) => H(i, 31 - i));
		if (s6) times(8, (i) => B(55 - i, 40 + i, 32, 1));
		if (s6) times(32, (i) => H(i, 63 - i));
	}
	return (transforms[k] = { from, steps: Int32Array.from(list), to });
}

/**
 * Transforms `lanes` lines of 2 ** `n` numbers from `a` into `b`. The numbers of a line are `step` apart, lines `next`
 * apart. `kind`: 0 cosine, 1 or 2 sine, 3 none (only scaled), 4 lossless (`shift`: its scale). `r`: bits kept on the way.
 */
function transform(a: Int32Array, b: Int32Array, kind: number, n: number, step: number, lanes: number, next: number, r: number, shift: number): void {
	const size = 1 << n;
	if (kind > 2 || (kind && n < 3)) {
		for (let l = 0, o = 0; l < lanes; l++, o += next) {
			const p = o + step, q = p + step, s = q + step;
			if (kind > 3) {
				let x = a[o]! >> shift, z = a[p]! >> shift, w = a[q]! >> shift, y = a[s]! >> shift;
				x += z;
				w -= y;
				const e = (x - w) >> 1;
				y = e - y;
				z = e - z;
				(b[o] = x - y), (b[p] = y), (b[q] = z), (b[s] = w + z);
			} else if (kind > 2) for (let i = 0, k = o; i < size; i++, k += step) b[k] = n & 1 ? a[k]! * (n > 3 ? 4 : 2) : floor((a[k]! * (n > 2 ? 11586 : 5793) + 2048) / 4096);
			else {
				const t0 = a[o]!, t1 = a[p]!, t2 = a[q]!, t3 = a[s]!;
				const u = 1321 * t0 + 3803 * t2 + 2482 * t3, v = 2482 * t0 - 1321 * t2 - 3803 * t3, w = 3344 * t1;
				b[o] = (u + w + 2048) >> 12;
				b[p] = (v + w + 2048) >> 12;
				b[q] = (3344 * (t0 - t2 + t3) + 2048) >> 12;
				b[s] = (u + v - w + 2048) >> 12;
			}
		}
		return;
	}
	const { from, steps, to } = transformOf(kind && 1, n), end = lanes * next, high = 2 ** (r - 1) - 1, low = -high - 1;
	const t = work;
	for (let i = 0; i < size; i++) for (let l = 0, x = i * step, y = from[i]! * step; l < end; l += next) t[x + l] = a[y + l]!;
	for (let i = 0; i < steps.length; i += 5) {
		const op = steps[i]!;
		let p = steps[i + 1]! * step, q = steps[i + 2]! * step;
		if (op > 1)
			for (let l = 0; l < end; l += next, p += next, q += next) {
				const x = t[p]!, y = t[q]!, u = x + y, v = x - y;
				t[p] = u < low ? low : u > high ? high : u;
				t[q] = v < low ? low : v > high ? high : v;
			}
		else {
			const c = steps[i + 3]!, s = steps[i + 4]!, d = op ? q - p : 0;
			for (let l = 0; l < end; l += next, p += next, q += next) {
				const x = t[p]!, y = t[q]!;
				t[p + d] = (x * c - y * s + 2048) >> 12;
				t[q - d] = (x * s + y * c + 2048) >> 12;
			}
		}
	}
	for (let i = 0; i < size; i++) {
		const f = to[i]!, y = (f < 0 ? ~f : f) * step, x = i * step;
		for (let l = 0; l < end; l += next) b[x + l] = f < 0 ? -t[y + l]! : t[y + l]!;
	}
}
const work = new Int32Array(4096);

// ---- The picture ----

/**
 * A number near `ref`, from `low` to `high`: the nearer, the fewer bits.
 * `k`: how many bits the nearest ones have.
 */
const near1 = (read: (bits: number) => number, low: number, high: number, k: number, ref: number): number => {
	const n = high - low + 1, at = ref - low;
	let v = 0, i = 0;
	for (;;) {
		const s = i ? k + i - 1 : k, a = 1 << s;
		if (n <= v + 3 * a) {
			v += below(n - v, read);
			break;
		}
		if (!read(1)) {
			v += read(s);
			break;
		}
		i++;
		v += a;
	}
	const from = (r: number): number => (v > 2 * r ? v : v & 1 ? r - ((v + 1) >> 1) : r + (v >> 1));
	return low + (at * 2 <= n ? from(at) : n - 1 - from(n - 1 - at));
};
/** A number below `n`, all about equally likely. */
const below = (n: number, read: (bits: number) => number): number => {
	const w = log2(n) + 1, m = (1 << w) - n, v = read(w - 1);
	return v < m ? v : v * 2 - m + read(1);
};

/** Decodes the next part of a stream: its last shown picture, or with `first` its first one unless that is only a layer. */
export type AV1Decoder = (b: Uint8Array, first?: boolean) => Promise<AV1Picture | undefined>;

/** Decodes the picture of an AV1 stream. Of a picture in layers, the best one. */
export const decodeAV1 = async (b: Uint8Array, point?: number, layer?: number): Promise<AV1Picture> => (await createAV1(point, layer)(b, true)) ?? fail();

/** A decoder of streams that come in parts. Of layers, `point` chooses a set that belongs together, and `layer` a single one. */
export function createAV1(point = 0, layer?: number): AV1Decoder {
	let b: Uint8Array;
	const { start, dc: DC, ac: AC, smooth: SMOOTH, slope: SLOPE, taps: TAPS } = (tables ??= makeTables());
	let p = 0;
	const f = (n: number): number => {
		let v = 0;
		for (; n--; p++) v = v * 2 + ((b[p >> 3]! >> (7 - (p & 7))) & 1);
		return v;
	};
	const su = (n: number): number => {
		const v = f(n);
		return v >> (n - 1) ? v - (1 << n) : v;
	};
	const align = (): unknown => (p = (p + 7) & ~7);

	// The sequence header.
	let ready = false, reduced = 0, timing: number[] | undefined, idBits = 0, idStep = 0, tools = 0, orderTools = 0, big = 0, filterIntra = 0, edgeFilter = 0, orderBits = 0, screenTools = 2, integerMv = 2;
	let widthBits = 0, heightBits = 0, maxWidth = 0, maxHeight = 0, canShrink = 0, canCdef = 0, canRestore = 0, depth = 8, mono = 0, primaries = 2, transfer = 2, matrix = 2, full = 0, ssx = 1, ssy = 1, separateUV = 0, hasGrain = 0;
	/** Layers with a decoder model, and which layers each holds. The layers to decode: 8 bits by time, 4 by size. */
	let points: number[] = [], wanted = 0;
	const sequence = (): void => {
		ready = true;
		idBits = idStep = tools = orderTools = orderBits = wanted = 0;
		screenTools = integerMv = 2;
		timing = undefined;
		const profile = f(3);
		f(1);
		reduced = f(1);
		if (reduced) f(5);
		else {
			let model: number[] | undefined;
			if (f(1)) {
				f(64);
				const equal = f(1);
				if (equal) {
					let zeros = 0;
					while (zeros < 32 && !f(1)) zeros++;
					f(zeros);
				}
				if (f(1)) {
					model = [f(5) + 1];
					f(32);
					model.push(f(5) + 1, f(5) + 1, equal);
				}
			}
			timing = model;
			points = [];
			const delay = f(1), last = f(5);
			for (let i = 0; i <= last; i++) {
				const layers = f(12);
				if (i === point || !i) wanted = layers;
				if (f(5) > 7) f(1);
				if (model && f(1)) points.push(layers), f(model[0]! * 2 + 1);
				if (delay && f(1)) f(4);
			}
		}
		widthBits = f(4) + 1;
		heightBits = f(4) + 1;
		maxWidth = f(widthBits) + 1;
		maxHeight = f(heightBits) + 1;
		if (!reduced && f(1)) (idStep = f(4) + 2), (idBits = idStep + f(3) + 1);
		big = f(1);
		filterIntra = f(1);
		edgeFilter = f(1);
		if (!reduced) {
			tools = f(4);
			const order = f(1);
			if (order) orderTools = f(2);
			screenTools = f(1) ? 2 : f(1);
			integerMv = screenTools && !f(1) ? f(1) : 2;
			orderBits = order && f(3) + 1;
		}
		canShrink = f(1);
		canCdef = f(1);
		canRestore = f(1);
		const high = f(1);
		depth = high ? (profile === 2 && f(1) ? 12 : 10) : 8;
		mono = profile === 1 ? 0 : f(1);
		[primaries, transfer, matrix] = f(1) ? [f(8), f(8), f(8)] : [2, 2, 2];
		ssx = ssy = 1;
		if (mono) full = f(1);
		else {
			if (primaries === 1 && transfer === 13 && !matrix) (full = 1), (ssx = ssy = 0);
			else {
				full = f(1);
				if (profile === 1) ssx = ssy = 0;
				else if (profile) (ssx = depth < 12 ? 1 : f(1)), (ssy = depth === 12 && ssx ? f(1) : 0);
				if (ssx && ssy) f(2);
			}
			separateUV = f(1);
		}
		hasGrain = f(1);
	};

	// The picture's header.
	let started = false, frozen = 0, screen = 0, width = 0, fullWidth = 0, height = 0, denominator = 8, cols = 0, rows = 0, intrabc = 0, colTiles: number[] = [], rowTiles: number[] = [], tileBits = 0, tileBytes = 0;
	/** The frames that later ones can be predicted from, which of them this one replaces, and what it takes over from one. */
	const slots: (AV1Frame | undefined)[] = Array(8).fill(undefined);
	let type = 0, shown = 1, hint = 0, refresh = 255, known: AV1Frame | undefined, X: InterFrame | undefined, chances!: Uint16Array, keep = 1, keepTile = 0, saved!: Uint16Array;
	let baseQ = 0, updateSegments = 1, guessSegments = 0, qSteps = [0, 0, 0, 0, 0, 0], matrices: number[] | undefined, weights: ((level: number, chroma: number, lw: number, lh: number) => Uint8Array) | undefined;
	let segmented = 0, segmentFirst = false, lastSegment = 0, qDelta = 0, qShift = 0, lfDelta = 0, lfShift = 0, lfMulti = 0, allLossless = false;
	let features: (number | undefined)[][] = [];
	const lossless: boolean[] = [];
	let levels = [0, 0, 0, 0], sharpness = 0, refDelta = 0, deltas: number[] = [], damping = 3, cdefBits = 0;
	let cdefs: number[][] = [];
	const restore = [0, 0, 0], unit = [0, 0, 0];
	let select = 0, fewTypes = 0;
	let grain: Grain | undefined, seed = 0, enlarge: ((from: Uint16Array, stride: number, to: Uint16Array, toStride: number, rows: number, w: number, toW: number, last: number, top: number) => void) | undefined;

	const planeCount = (): number => (mono ? 1 : 3);
	const quantizer = (segment: number, q = baseQ): number => {
		const by = features[segment]?.[0];
		return by === undefined ? q : clamp(q + by, 0, 255);
	};
	/** Reads a frame's header. Returns the frame if it is an earlier one, to be shown now. */
	const header = async (): Promise<AV1Frame | undefined> => {
		let kept = 0, resilient = 1;
		type = 0;
		shown = 1;
		known = X = matrices = grain = enlarge = undefined;
		segmentFirst = false;
		lastSegment = qDelta = lfDelta = lfMulti = refDelta = 0;
		cdefs = [];
		restore.fill(0);
		if (!reduced) {
			if (f(1)) {
				const again = slots[f(3)] ?? fail();
				if (!again.type) slots.fill(again);
				return again;
			}
			type = f(2);
			shown = f(1);
			if (shown && timing && !timing[3]) f(timing[2]!);
			if (!shown) kept = f(1);
			else kept = +(type > 0);
			if (type < 3 && (type || !shown)) resilient = f(1);
		}
		frozen = f(1);
		screen = screenTools > 1 ? f(1) : screenTools;
		const integer = screen && (integerMv > 1 ? f(1) : integerMv);
		f(idBits);
		const inter = type & 1, other = reduced ? 0 : type > 2 ? 1 : f(1);
		hint = f(orderBits);
		const primary = !inter || resilient ? 7 : f(3);
		if (timing && f(1)) for (const layers of points) if (!layers || (layers & 1 && layers & 256)) f(timing[1]!);
		refresh = type > 2 || (!type && shown) ? 255 : f(8);
		if ((inter || refresh < 255) && resilient) f(8 * orderBits);
		const size = (w?: number, h?: number): void => {
			fullWidth = w ?? (other ? f(widthBits) + 1 : maxWidth);
			height = h ?? (other ? f(heightBits) + 1 : maxHeight);
			denominator = canShrink && f(1) ? f(3) + 9 : 8;
			width = floor((fullWidth * 8 + (denominator >> 1)) / denominator);
			cols = 2 * ((width + 7) >> 3);
			rows = 2 * ((height + 7) >> 3);
		};
		intrabc = 0;
		if (inter) {
			X = (await import('./av1-inter.ts')).startInter({ numbers, group, near: near1, fail, f, size, slots, hint, orderBits, tools, orderTools, resilient, other, integer, idStep, depth, ssx, ssy });
			known = X.frames[primary];
		} else {
			size();
			if (f(1)) f(32);
			intrabc = screen && width === fullWidth ? f(1) : 0;
		}
		keep = reduced || frozen ? 1 : f(1);

		// Tiles.
		const shift = big ? 5 : 4, across = (cols + (1 << shift) - 1) >> shift, down = (rows + (1 << shift) - 1) >> shift;
		const need = (blocks: number, target: number): number => {
			let k = 0;
			while (blocks << k < target) k++;
			return k;
		};
		const widest = 1024 >> shift;
		let area = (4096 * 2304) >> (2 * shift + 4);
		const minCols = need(widest, across), minTiles = max(minCols, need(area, across * down));
		const split = (even: number, count: number, end: number, least: number, most: number): [number[], number] => {
			const at: number[] = [];
			let log = least, widestTile = 0;
			if (even) while (log < need(1, min(count, 64)) && f(1)) log++;
			for (let s = 0; s < count; ) {
				at.push(s << shift);
				const n = even ? (count + (1 << log) - 1) >> log : below(min(count - s, most), f) + 1;
				widestTile = max(widestTile, n);
				s += n;
			}
			if (!even) log = need(1, at.length);
			at.push(end);
			tileBits += log;
			return [at, even ? log : widestTile];
		};
		const even = f(1);
		tileBits = 0;
		const [c, n] = split(even, across, cols, minCols, widest);
		if (minTiles) area = (across * down) >> (minTiles + 1);
		else area = across * down;
		colTiles = c;
		rowTiles = split(even, down, rows, max(minTiles - n, 0), max(floor(area / n), 1))[0];
		keepTile = f(tileBits);
		if (tileBits) tileBytes = f(2) + 1;

		// Quantizers.
		const delta = (): number => (f(1) ? su(7) : 0);
		baseQ = f(8);
		const y = delta();
		let ud = 0, ua = 0, vd = 0, va = 0;
		if (!mono) {
			const differ = separateUV && f(1);
			(vd = ud = delta()), (va = ua = delta());
			if (differ) (vd = delta()), (va = delta());
		}
		qSteps = [y, 0, ud, ua, vd, va];
		if (f(1)) {
			const my = f(4), mu = f(4);
			matrices = [my, mu, separateUV ? f(4) : mu];
			weights = (await import('./av1-qm.ts')).quantizerWeights(numbers);
		}
		segmented = f(1);
		updateSegments = segmented && known ? f(1) : 1;
		guessSegments = segmented && known && updateSegments ? f(1) : 0;
		if (!(segmented && known) || f(1))
			features = Array.from({ length: 8 }, () =>
				[8, 6, 6, 6, 6, 3, 0, 0].map((bits, j) => {
					if (!segmented || !f(1)) return;
					const limit = [255, 63, 63, 63, 63][j]!;
					return j < 5 ? clamp(su(bits + 1), -limit, limit) : f(bits);
				}),
			);
		else features = known.features;
		features.forEach((set, i) =>
			set.forEach((v, j) => {
				if (v === undefined) return;
				lastSegment = i;
				if (j > 4) segmentFirst = true;
			}),
		);
		if (baseQ && f(1)) {
			qDelta = 1;
			qShift = f(2);
			if (!intrabc && f(1)) (lfDelta = 1), (lfShift = f(2)), (lfMulti = f(1));
		}
		for (let i = 0; i < 8; i++) lossless[i] = !quantizer(i) && qSteps.every((v) => !v);
		allLossless = lossless.every((v) => v);

		// Filters.
		levels = [0, 0, 0, 0];
		deltas = [1, 0, 0, 0, -1, 0, -1, -1, 0, 0];
		if (!allLossless && !intrabc) {
			if (known) deltas = [...known.deltas];
			levels[0] = f(6);
			levels[1] = f(6);
			if (!mono && (levels[0] || levels[1])) (levels[2] = f(6)), (levels[3] = f(6));
			sharpness = f(3);
			if (f(1)) {
				refDelta = 1;
				if (f(1)) for (let i = 0; i < 10; i++) if (f(1)) deltas[i] = su(7);
			}
			if (canCdef) {
				damping = f(2) + 3;
				cdefBits = f(2);
				for (let i = 0; i < 1 << cdefBits; i++) {
					const set: number[] = (cdefs[i] = []);
					for (let k = 0; k < (mono ? 1 : 2); k++) {
						set.push(f(4));
						const s = f(2);
						set.push(s > 2 ? 4 : s);
					}
				}
			}
		}
		if (!(allLossless && width === fullWidth) && !intrabc && canRestore) {
			let chroma = 0;
			for (let i = 0; i < planeCount(); i++) {
				restore[i] = f(2);
				if (i) chroma |= restore[i]!;
			}
			if (restore[0] || chroma) {
				let s = f(1);
				if (big) s++;
				else if (s) s += f(1);
				unit[0] = 64 << s;
				unit[1] = unit[2] = unit[0]! >> (ssx && ssy && chroma ? f(1) : 0);
			}
		}
		select = allLossless ? 0 : f(1);
		X?.readModes();
		fewTypes = f(1);
		X?.readMotion(known?.gm);
		if (hasGrain && (shown || kept) && f(1)) {
			seed = f(16);
			grain = type === 1 && !f(1) ? slots[f(3)]?.grain : (await import('./av1-grain.ts')).filmGrain(numbers, f, depth, mono, ssx, ssy, matrix);
		}
		chances = known?.chances ?? start[baseQ <= 20 ? 0 : baseQ <= 60 ? 1 : baseQ <= 120 ? 2 : 3]!;
		if (X) chances = X.extend(chances, SIZE);
		saved = chances;
		if (denominator > 8) enlarge = (await import('./av1-grain.ts')).enlarger(numbers);
		return;
	};

	// Everything the picture is decoded into: per plane its samples, and per 4x4 pixels what later blocks and the filters
	// look back at. Sizes are rounded up to the biggest block's, so nothing written needs a check.
	let planes: Uint16Array[] = [], strides: number[] = [], ms = 0;
	let modes!: Uint8Array, uvModes!: Uint8Array, sizes!: Uint8Array, skips!: Uint8Array, copied!: Uint8Array, segments!: Uint8Array, txSizes!: Uint8Array, txTypes!: Uint8Array, lfDeltas!: Int8Array;
	let before: Uint8Array | undefined, edges: Uint8Array[] = [], above: Uint8Array[] = [], left: Uint8Array[] = [], mvs!: Int32Array, cdefIndex!: Int8Array, cs = 0;
	let paletteAbove: Uint16Array[] = [], paletteLeft: Uint16Array[] = [];
	/** Per plane and restoration unit: its kind and coefficients. */
	let units: (number[] | undefined)[][] = [];
	const unitCount = (size: number, n: number): number => max(floor((n + (size >> 1)) / size), 1);
	const allocate = (): void => {
		(planes = []), (strides = []), (units = [[], [], []]);
		ms = (cols + 63) & ~31;
		const ml = ((rows + 63) & ~31) * ms;
		const bytes = (): Uint8Array => new Uint8Array(ml);
		(modes = bytes()), (uvModes = bytes()), (sizes = bytes().fill(255)), (skips = bytes()), (copied = bytes()), (segments = bytes()), (txSizes = bytes()), (txTypes = bytes());
		lfDeltas = new Int8Array(lfDelta ? ml * 4 : 0);
		mvs = new Int32Array(intrabc ? ml * 2 : 0);
		before = segmented && known && known.rows === rows && known.cols === cols ? known.segments : undefined;
		X?.allocate(ms, ml, rows, cols, width, height, modes, before, updateSegments, guessSegments);
		cs = (ms >> 4) + 2;
		cdefIndex = new Int8Array(cs * ((rows >> 4) + 4)).fill(-1);
		for (let i = 0; i < planeCount(); i++) {
			strides[i] = (ms * 4) >> (i && ssx);
			planes[i] = new Uint16Array(strides[i]! * (((ml / ms) * 4) >> (i && ssy)));
			edges[i] = bytes();
			above[i] = new Uint8Array(ms + 32);
			left[i] = new Uint8Array(ml / ms + 32);
		}
		// Palettes: how many colors, then the colors.
		paletteAbove = [0, 1].map(() => new Uint16Array(ms * 9));
		paletteLeft = [0, 1].map(() => new Uint16Array(64 * 9));
	};

	/** Decodes the tile in bytes `at` to `end`. With `last`, later frames start with what its probabilities became. */
	const tile = (at: number, end: number, r0: number, r1: number, c0: number, c1: number, last: boolean): void => {
		// ---- Symbols: a range decoder. `value` has `extra` bits more than the 16 that count.
		const C = chances.slice();
		const next = (): number => (at++ < end ? b[at - 1]! ^ 255 : 255);
		let range = 32768, value = (next() << 8) | next(), extra = 1;
		const take = (from: number, to: number): void => {
			value -= to << extra;
			range = from - to;
			const n = clz32(range) - 16;
			range <<= n;
			if ((extra -= n) < 0) (value = (value << 16) | (next() << 8) | next()), (extra += 16);
		};
		/** Reads a symbol of `n` with the probabilities at `o`, which adapt to it. */
		const sym = (o: number, n: number): number => {
			const v = value >> extra, top = range >> 8;
			let s = -1, from = 0, to = range;
			do {
				from = to;
				s++;
				to = ((top * ((32768 - C[o + s]!) >> 6)) >> 1) + 4 * (n - s - 1);
			} while (v < to);
			take(from, to);
			if (!frozen) {
				const seen = C[o + n]!, rate = 3 + (seen > 15 ? 1 : 0) + (seen > 31 ? 1 : 0) + (n > 3 ? 2 : 1);
				for (let i = 0; i < n - 1; i++) {
					const c = C[o + i]!;
					C[o + i] = i < s ? c - (c >> rate) : c + ((32768 - c) >> rate);
				}
				if (seen < 32) C[o + n] = seen + 1;
			}
			return s;
		};
		const chance = (of: number): number => {
			const to = (((range >> 8) * (of >> 6)) >> 1) + 4;
			if (value >> extra >= to) return take(range, to), 0;
			take(to, 0);
			return 1;
		};
		const bits = (n: number): number => {
			let v = 0;
			while (n--) v = v * 2 + chance(16384);
			return v;
		};

		// ---- The block being decoded: its place, its size (powers of 2, from 4 pixels) and what was read about it.
		let r = 0, c = 0, m = 0, wl = 0, hl = 0, bw = 0, bh = 0, bs = 0, color = false, up = false, side = false, upUV = false, sideUV = false;
		let skip = 0, copy = 0, segment = 0, plain = false, mode = 0, uvMode = 0, angleY = 0, angleUV = 0, cflU = 0, cflV = 0, filter = -1, tx = 0, currentQ = baseQ, readDeltas = 0, lumaW = 0, lumaH = 0;
		const lf = [0, 0, 0, 0], step = [0, 0, 0, 0, 0, 0];
		/** The palettes' colors: Y, U, V. And each pixel's color: Y, UV. */
		const colors: number[][] = [[], [], []], maps = [new Uint8Array(4096), new Uint8Array(4096)], mapW = [0, 0];
		const sb = big ? 32 : 16, sbMask = sb - 1;
		/** Which 4x4 blocks of this superblock are decoded, with a border. */
		const done = [0, 1, 2].map(() => new Uint8Array(35 * 35));
		const wienerRef = [0, 1, 2].map(() => [3, -7, 15, 3, -7, 15]), sgrRef = [0, 1, 2].map(() => [-32, 31]);
		const inside = (y: number, x: number): boolean => y >= r0 && y < r1 && x >= c0 && x < c1;
		const fill = (a: Uint8Array | Int8Array, v: number, o = m, w = bw, h = bh, s = ms): void => {
			for (; h--; o += s) a.fill(v, o, o + w);
		};

		// ---- Intra prediction ----
		const A = new Int32Array(320), L = new Int32Array(320), E = new Int32Array(320), O = 16;
		const smoothMode = (v: number): boolean => v > 8 && v < 12;
		/** Smooths an edge of `n` samples by how far the direction is off it, and doubles it if that helps: whether it did. */
		const refine = (e: Int32Array, have: boolean, n: number, count: number, sum: number, off: number, smooth: boolean): number => {
			const d = abs(off);
			if (have && d) {
				const s = smooth
					? sum <= 8 ? (d >= 64 ? 2 : +(d >= 40)) : sum <= 16 ? (d >= 48 ? 2 : +(d >= 20)) : sum <= 24 ? (d >= 4 ? 3 : 0) : 3
					: sum <= 8 ? +(d >= 56) : sum <= 16 ? +(d >= 40) : sum <= 24 ? (d >= 32 ? 3 : d >= 16 ? 2 : +(d >= 8)) : sum <= 32 ? (d >= 32 ? 3 : d >= 4 ? 2 : 1) : 3;
				if (s) {
					const [k0, k1, k2] = EDGE[s - 1] as [number, number, number], o = O - 1;
					for (let i = 0; i < n; i++) E[i] = e[o + i]!;
					const g = (i: number): number => E[clamp(i, 0, n - 1)]!;
					for (let i = 1; i < n; i++) e[o + i] = (k0 * (g(i - 2) + g(i + 2)) + k1 * (g(i - 1) + g(i + 1)) + k2 * g(i) + 8) >> 4;
				}
			}
			if (!d || d >= 40 || sum > (smooth ? 8 : 16)) return 0;
			for (let i = -1; i < count; i++) E[i + 2] = e[O + i]!;
			E[0] = E[1]!;
			E[count + 2] = E[count + 1]!;
			e[O - 2] = E[0]!;
			for (let i = 0; i < count; i++) {
				e[O + 2 * i - 1] = clamp((9 * (E[i + 1]! + E[i + 2]!) - E[i]! - E[i + 3]! + 8) >> 4, 0, (1 << depth) - 1);
				e[O + 2 * i] = E[i + 2]!;
			}
			return 1;
		};
		const predict = (k: number, x: number, y: number, haveL: boolean, haveA: boolean, farA: number, farL: number, mode: number, tw: number, th: number): void => {
			const d = planes[k]!, S = strides[k]!, sx = k && ssx, sy = k && ssy, w = 4 << tw, h = 4 << th, o = y * S + x, n = w + h;
			const maxX = ((cols * 4) >> sx) - 1, maxY = ((rows * 4) >> sy) - 1, half = 1 << (depth - 1), top = 2 * half - 1;
			if (haveA) {
				const last = min(maxX - x, (farA ? 2 * w : w) - 1), q = o - S;
				for (let i = 0; i < n; i++) A[O + i] = d[q + (i < last ? i : last)]!;
			} else A.fill(haveL ? d[o - 1]! : half - 1, O, O + n);
			if (haveL) {
				const last = min(maxY - y, (farL ? 2 * h : h) - 1);
				for (let i = 0; i < n; i++) L[O + i] = d[o - 1 + (i < last ? i : last) * S]!;
			} else L.fill(haveA ? d[o - S]! : half + 1, O, O + n);
			A[O - 1] = L[O - 1] = haveA ? d[o - S - (haveL ? 1 : 0)]! : haveL ? d[o - 1]! : half;

			if (!k && filter >= 0) {
				// Each 4x2 pixels from the 7 around them.
				for (let i = 0; i < h; i += 2)
					for (let j = 0; j < w; j += 4) {
						const e = o + i * S + j;
						for (let q = 0; q < 5; q++) E[q] = i ? (j || q ? d[e - S + q - 1]! : L[O + i - 1]!) : A[O + j + q - 1]!;
						for (let q = 0; q < 2; q++) E[5 + q] = j ? d[e + q * S - 1]! : L[O + i + q]!;
						for (let q = 0, t = filter * 56; q < 8; q++) {
							let v = 0;
							for (let z = 0; z < 7; z++) v += TAPS[t++]! * E[z]!;
							d[e + (q >> 2) * S + (q & 3)] = clamp(v < 0 ? -((8 - v) >> 4) : (v + 8) >> 4, 0, top);
						}
					}
			} else if (mode && mode < 9) {
				const angle = MODE_ANGLE[mode]! + (k ? angleUV : angleY) * 3;
				let ua = 0, ul = 0;
				if (edgeFilter && angle !== 90 && angle !== 180) {
					if (angle > 90 && angle < 180 && n >= 24) A[O - 1] = L[O - 1] = (L[O]! * 5 + A[O - 1]! * 6 + A[O]! * 5 + 8) >> 4;
					let smooth: boolean;
					if (k) {
						const u = m - ms + (sx && !(c & 1) ? 1 : 0) - (sy && r & 1 ? ms : 0), l = m - 1 - (sx && c & 1 ? 1 : 0) + (sy && !(r & 1) ? ms : 0);
						smooth = (upUV && smoothMode(uvModes[u]!)) || (sideUV && smoothMode(uvModes[l]!));
					} else smooth = (up && smoothMode(modes[m - ms]!)) || (side && smoothMode(modes[m - 1]!));
					if (angle < 180) ua = refine(A, haveA, min(w, maxX - x + 1) + (angle < 90 ? h : 0) + 1, w + (angle < 90 ? h : 0), n, angle - 90, smooth);
					if (angle > 90) ul = refine(L, haveL, min(h, maxY - y + 1) + (angle > 180 ? w : 0) + 1, h + (angle > 180 ? w : 0), n, angle - 180, smooth);
				}
				if (angle < 90) {
					const dx = SLOPE[angle]!, end = (n - 1) << ua;
					for (let i = 0, q = o; i < h; i++, q += S) {
						const at = (i + 1) * dx, s = ((at << ua) >> 1) & 31;
						for (let j = 0, z = at >> (6 - ua); j < w; j++, z += 1 << ua) d[q + j] = z < end ? (A[O + z]! * (32 - s) + A[O + z + 1]! * s + 16) >> 5 : A[O + end]!;
					}
				} else if (angle > 180) {
					const dy = SLOPE[270 - angle]!;
					for (let j = 0; j < w; j++) {
						const at = (j + 1) * dy, s = ((at << ul) >> 1) & 31;
						for (let i = 0, q = o + j, z = at >> (6 - ul); i < h; i++, q += S, z += 1 << ul) d[q] = (L[O + z]! * (32 - s) + L[O + z + 1]! * s + 16) >> 5;
					}
				} else if (angle === 90 || angle === 180) for (let i = 0, q = o; i < h; i++, q += S) for (let j = 0; j < w; j++) d[q + j] = angle > 90 ? L[O + i]! : A[O + j]!;
				else {
					const dx = SLOPE[180 - angle]!, dy = SLOPE[angle - 90]!;
					for (let i = 0, q = o; i < h; i++, q += S)
						for (let j = 0; j < w; j++) {
							let at = (j << 6) - (i + 1) * dx, z = at >> (6 - ua), e = A, u = ua;
							if (z < -(1 << ua)) (at = (i << 6) - (j + 1) * dy), (z = at >> (6 - ul)), (e = L), (u = ul);
							const s = ((at << u) >> 1) & 31;
							d[q + j] = (e[O + z]! * (32 - s) + e[O + z + 1]! * s + 16) >> 5;
						}
				}
			} else if (!mode) {
				let v = 0;
				if (haveL || !haveA) for (let i = 0; i < h; i++) v += L[O + i]!;
				if (haveA || !haveL) for (let i = 0; i < w; i++) v += A[O + i]!;
				const count = haveA === haveL ? n : haveL ? h : w;
				v = haveA || haveL ? floor((v + (count >> 1)) / count) : half;
				for (let i = 0, q = o; i < h; i++, q += S) d.fill(v, q, q + w);
			} else if (mode < 12) {
				const right = A[O + w - 1]!, bottom = L[O + h - 1]!;
				for (let i = 0, q = o; i < h; i++, q += S)
					for (let j = 0, wy = SMOOTH[h - 4 + i]!; j < w; j++) {
						const wx = SMOOTH[w - 4 + j]!, down = wy * A[O + j]! + (256 - wy) * bottom, along = wx * L[O + i]! + (256 - wx) * right;
						d[q + j] = mode < 10 ? (down + along + 256) >> 9 : ((mode < 11 ? down : along) + 128) >> 8;
					}
			} else {
				const corner = A[O - 1]!;
				for (let i = 0, q = o; i < h; i++, q += S)
					for (let j = 0, l = L[O + i]!; j < w; j++) {
						const a = A[O + j]!, pl = abs(a - corner), pt = abs(l - corner), pc = abs(a + l - 2 * corner);
						d[q + j] = pl <= pt && pl <= pc ? l : pt <= pc ? a : corner;
					}
			}
		};
		const Lu = new Int32Array(1024);
		const chromaFromLuma = (k: number, x: number, y: number, tw: number, th: number, alpha: number): void => {
			const luma = planes[0]!, S0 = strides[0]!, d = planes[k]!, S = strides[k]!, w = 4 << tw, h = 4 << th, top = (1 << depth) - 1;
			let sum = 0;
			for (let i = 0, n = 0; i < h; i++)
				for (let j = 0, ly = min((y + i) << ssy, lumaH - (1 << ssy)) * S0; j < w; j++) {
					const q = ly + min((x + j) << ssx, lumaW - (1 << ssx));
					let t = luma[q]!;
					if (ssx) t += luma[q + 1]!;
					if (ssy) t += luma[q + S0]! + (ssx ? luma[q + S0 + 1]! : 0);
					sum += Lu[n++] = t << (3 - ssx - ssy);
				}
			sum = (sum + (1 << (tw + th + 3))) >> (tw + th + 4);
			for (let i = 0, n = 0, q = y * S + x; i < h; i++, q += S)
				for (let j = 0; j < w; j++) {
					const v = alpha * (Lu[n++]! - sum);
					d[q + j] = clamp(d[q + j]! + (v < 0 ? -((32 - v) >> 6) : (v + 32) >> 6), 0, top);
				}
		};

		// ---- Coefficients ----
		const Q = new Int32Array(4096), R = new Int32Array(4096), near = new Uint8Array(37 * 37), few = new Uint8Array(37 * 37);
		let type = 0;
		/** The transform types a block can have: 0 cosine only, 1 and 2 intra, 3 to 5 copied. */
		const typeSet = (tw: number, th: number): number => {
			const big = max(tw, th), small = min(tw, th);
			return big > 3 ? 0 : copy ? (fewTypes || big > 2 ? 5 : small > 1 ? 4 : 3) : big > 2 ? 0 : fewTypes || small > 1 ? 2 : 1;
		};
		/** Reads a block's coefficients into Q, multiplied by their steps: how many rows have any. */
		const coefficients = (k: number, x4: number, y4: number, tw: number, th: number): number => {
			const w4 = 1 << tw, h4 = 1 << th, a = above[k]!, l = left[k]!, pt = k ? 1 : 0, sx = k && ssx, sy = k && ssy;
			const wEnd = min(x4 + w4, cols >> sx), hEnd = min(y4 + h4, rows >> sy);
			let t = 0, s = 0, sign = 0;
			// Kept of each block: how much its coefficients add up to (6 bits), and whether the first is negative or positive.
			const look = (v: number): number => {
				sign += v & 64 ? -1 : v >> 7;
				return k ? v : v & 63;
			};
			for (let i = x4; i < wEnd; i++) t = max(t, look(a[i]!));
			for (let i = y4; i < hEnd; i++) s = max(s, look(l[i]!));
			let ctx: number;
			if (k) ctx = 7 + +(t > 0) + +(s > 0) + (max(wl - sx, 0) + max(hl - sy, 0) > tw + th ? 3 : 0);
			else if (wl === tw && hl === th) ctx = 0;
			else ctx = !t && !s ? 1 : !t || !s ? (max(t, s) > 3 ? 3 : 2) : max(t, s) <= 3 ? 4 : min(t, s) <= 3 ? 5 : 6;
			const set = min(tw, th), sz = (set + max(tw, th) + 1) >> 1;
			const at = y4 * ms + x4;
			if (sym(ALL_ZERO + (sz * 13 + ctx) * 3, 2)) {
				if (!k) fill(txTypes, 0, at, w4, h4);
				a.fill(0, x4, x4 + w4);
				l.fill(0, y4, y4 + h4);
				return 0;
			}
			const types = typeSet(tw, th);
			type = 0;
			if (!k) {
				if (types && quantizer(segment)) {
					if (types > 3) type = types > 4 ? INTER3[sym(INTER_TX3 + set * 3, 2)]! : INTER2[sym(INTER_TX2, 12)]!;
					else if (types > 2) type = INTER1[sym(INTER_TX1 + set * 17, 16)]!;
					else {
						const by = filter < 0 ? mode : [0, 1, 2, 6, 0][filter]!;
						type = types > 1 ? INTRA2[sym(INTRA_TX2 + (set * 13 + by) * 6, 5)]! : INTRA1[sym(INTRA_TX1 + (set * 13 + by) * 8, 7)]!;
					}
				}
				fill(txTypes, type, at, w4, h4);
				if (plain) type = 0;
			} else if (!plain && types) {
				type = copy ? txTypes[max(r, y4 << ssy) * ms + max(c, x4 << ssx)]! : MODE_TX[uvMode]!;
				if (types === 5 ? type && type !== 9 : types === 4 ? type > 11 : types === 2 ? type > 3 && type !== 9 : types === 1 && ((type > 3 && type < 9) || type > 11)) type = 0;
			}
			const kind = type < 10 ? 0 : type & 1 ? 1 : 2;
			const aw = min(tw, 3), ah = min(th, 3), lw = aw + 2, scan = scanOf(lw, ah + 2, kind), W = 4 << aw, H = 4 << ah, N = W + 5;
			const e = aw + ah, eobPt = sym(PLACES[EOB + e]! + (e > 4 ? pt : pt * 2 + (kind ? 1 : 0)) * (6 + e), 5 + e) + 1;
			let eob = eobPt < 2 ? eobPt : (1 << (eobPt - 2)) + 1;
			if (eobPt > 2) {
				if (sym(EOB_EXTRA + ((sz * 2 + pt) * 9 + eobPt - 3) * 3, 2)) eob += 1 << (eobPt - 3);
				eob += bits(eobPt - 3);
			}
			const base = BASE + (sz * 2 + pt) * 210, more = RANGE + (min(sz, 3) * 2 + pt) * 105, square = tw === th;
			for (let i = eob - 1; i >= 0; i--) {
				const pos = scan[i]!, y = pos >> lw, x = pos & (W - 1), o = y * N + x;
				let level: number;
				if (i === eob - 1) level = sym(BASE_EOB + ((sz * 2 + pt) * 4 + (i ? (i <= (W * H) / 8 ? 1 : i <= (W * H) / 4 ? 2 : 3) : 0)) * 4, 3) + 1;
				else {
					let g = few[o + 1]! + few[o + N]!, z = 0;
					if (!kind) {
						g += few[o + N + 1]! + few[o + 2]! + few[o + 2 * N]!;
						if (pos) z = !square && (tw < th ? y < 2 : x < 2) ? (tw < th ? 11 : 16) : square && x + y < 2 ? 1 : x + y < 4 ? 6 : 21;
					} else if (kind < 2) (g += few[o + 2]! + few[o + 3]! + few[o + 4]!), (z = 26 + 5 * min(x, 2));
					else (g += few[o + 2 * N]! + few[o + 3 * N]! + few[o + 4 * N]!), (z = 26 + 5 * min(y, 2));
					level = sym(base + (kind || pos ? min((g + 1) >> 1, 4) + z : 0) * 5, 4);
				}
				if (level > 2) {
					let g = near[o + 1]! + near[o + N]! + near[kind ? (kind < 2 ? o + 2 : o + 2 * N) : o + N + 1]!;
					g = min((g + 1) >> 1, 6);
					if (pos) g += (kind ? (kind < 2 ? !x : !y) : x < 2 && y < 2) ? 7 : 14;
					for (let j = 0; j < 4; j++) {
						const v = sym(more + g * 5, 4);
						level += v;
						if (v < 3) break;
					}
				}
				near[o] = level;
				few[o] = level > 3 ? 3 : level;
			}
			let sum = 0, dc = 0, last = 0;
			const limit = 2 ** (7 + depth), shift = tw + th > 6 ? 2 : tw + th > 4 ? 1 : 0;
			const level = matrices && type < 9 && !lossless[segment] ? matrices[k]! : 15, scale = level < 15 ? weights!(level, pt, aw, ah) : undefined;
			for (let i = 0; i < eob; i++) {
				const pos = scan[i]!, y = pos >> lw;
				let v = near[y * N + (pos & (W - 1))]!;
				if (!v) continue;
				const minus = i ? chance(16384) : sym(DC_SIGN + (pt * 3 + (sign < 0 ? 1 : sign > 0 ? 2 : 0)) * 3, 2);
				if (v > 14) {
					let n = 0;
					while (!chance(16384)) if (++n > 31) fail();
					v = ((2 ** n + bits(n) + 14) & 0xfffff) >>> 0;
				}
				if (!pos) dc = minus ? 64 : 128;
				sum += v;
				if (y > last) last = y;
				let q = step[k * 2 + (pos ? 1 : 0)]!;
				if (scale) q = (q * scale[pos]! + 16) >> 5;
				v = ((v * q) & 0xffffff) >> shift;
				Q[pos] = minus ? -min(v, limit) : min(v, limit - 1);
			}
			near.fill(0, 0, H * N);
			few.fill(0, 0, H * N);
			sum = min(63, sum) | dc;
			a.fill(sum, x4, x4 + w4);
			l.fill(sum, y4, y4 + h4);
			return last + 1;
		};
		/** Transforms Q and adds it to the picture. */
		const reconstruct = (k: number, x: number, y: number, tw: number, th: number, used: number): void => {
			const w = 4 << tw, h = 4 << th, qw = min(w, 32), d = planes[k]!, S = strides[k]!, top = (1 << depth) - 1;
			const down = plain ? 4 : DOWN[type]!, along = plain ? 4 : ALONG[type]!, narrow = abs(tw - th) === 1;
			for (let i = used - 1; i >= 0; i--) for (let j = w - 1; j >= 0; j--) R[i * w + j] = j < qw ? (narrow ? (Q[i * qw + j]! * 2896 + 2048) >> 12 : Q[i * qw + j]!) : 0;
			Q.fill(0, 0, used * qw);
			transform(R, R, along, tw + 2, 1, used, w, depth + 8, 2);
			const shift = plain ? 0 : narrow ? +(tw + th > 1) : min(2, (tw + th) >> 1), round = (1 << shift) >> 1, limit = 1 << (max(depth + 6, 16) - 1);
			for (let i = 0; i < used * w; i++) R[i] = clamp((R[i]! + round) >> shift, -limit, limit - 1);
			R.fill(0, used * w, w * h);
			transform(R, R, down, th + 2, w, w, 1, max(depth + 6, 16), 0);
			for (let i = 0, n = 0; i < h; i++)
				for (let j = 0, o = (y + (down === 2 ? h - i - 1 : i)) * S + x; j < w; j++) {
					const q = o + (along === 2 ? w - j - 1 : j), v = d[q]! + (plain ? R[n++]! : (R[n++]! + 8) >> 4);
					d[q] = v < 0 ? 0 : v > top ? top : v;
				}
		};
		const block = (k: number, x4: number, y4: number, tw: number, th: number, first: boolean, firstRow: boolean): void => {
			const sx = k && ssx, sy = k && ssy;
			if (x4 >= cols >> sx || y4 >= rows >> sy) return;
			const w4 = 1 << tw, h4 = 1 << th, x = x4 * 4, y = y4 * 4, D = done[k]!, o = (((y4 << sy) & sbMask) >> sy) * 35 + (((x4 << sx) & sbMask) >> sx) + 36;
			if (!copy) {
				const list = colors[k]!;
				if (list.length) {
					const map = maps[k ? 1 : 0]!, W = mapW[k ? 1 : 0]!, d = planes[k]!, S = strides[k]!, bx = x - (c >> sx) * 4, by = y - (r >> sy) * 4;
					for (let i = 0; i < 4 * h4; i++) for (let j = 0; j < 4 * w4; j++) d[(y + i) * S + x + j] = list[map[(by + i) * W + bx + j]!]!;
				} else {
					const cfl = k && uvMode === 13;
					predict(k, x, y, !first || (k ? sideUV : side), !firstRow || (k ? upUV : up), D[o - 35 + w4]!, D[o + 35 * h4 - 1]!, cfl ? 0 : k ? uvMode : mode, tw, th);
					if (cfl) chromaFromLuma(k, x, y, tw, th, k > 1 ? cflV : cflU);
				}
				if (!k) (lumaW = x + w4 * 4), (lumaH = y + h4 * 4);
			}
			if (!skip) {
				const used = coefficients(k, x4, y4, tw, th);
				if (used) reconstruct(k, x, y, tw, th, used);
			}
			fill(edges[k]!, tw | (th << 3), y4 * ms + x4, w4, h4);
			fill(D, 1, o, w4, h4, 35);
		};
		/** The blocks of a copied block's transform tree. */
		const tree = (x4: number, y4: number, w: number, h: number): void => {
			if (x4 >= cols || y4 >= rows) return;
			const t = txSizes[y4 * ms + x4]!;
			if (w <= (t & 7) && h <= t >> 3) return block(0, x4, y4, w, h, true, true);
			const nw = w >= h ? w - 1 : w, nh = h >= w ? h - 1 : h;
			for (let y = 0; y < 1 << h; y += 1 << nh) for (let x = 0; x < 1 << w; x += 1 << nw) tree(x4 + x, y4 + y, nw, nh);
		};

		const T = X?.tile({ sym, bits, predict, done, sbMask, planes, strides, modes, sizes, r0, r1, c0, c1 }, SIZE);

		// ---- What is read about a block ----
		const readSegment = (): void => {
			segment = 0;
			const read = (): number => {
				const u = up ? segments[m - ms]! : -1, l = side ? segments[m - 1]! : -1, ul = up && side ? segments[m - ms - 1]! : -1;
				const guess = u < 0 ? max(l, 0) : l < 0 ? u : ul === u ? u : l;
				if (skip) return guess;
				const v = sym(SEGMENT + (ul < 0 ? 0 : ul === u && ul === l ? 2 : +(ul === u || ul === l || u === l)) * 9, 8), n = lastSegment + 1;
				const swing = v & 1 ? guess + ((v + 1) >> 1) : guess - (v >> 1);
				const s = !guess ? v : guess >= n - 1 ? n - v - 1 : 2 * guess < n ? (v <= 2 * guess ? swing : v) : v <= 2 * (n - guess - 1) ? swing : n - v - 1;
				return s < 0 || s > 7 ? fail() : s;
			};
			if (segmented) segment = T ? T.segment(segmentFirst, skip, read) : read();
			plain = lossless[segment]!;
		};
		/** A difference: its size with the probabilities at `o`, or past 2 in bits, and its sign. */
		const readDelta = (o: number): number => {
			let v = sym(o, 4);
			if (v > 2) {
				const n = bits(3) + 1;
				v = bits(n) + (1 << n) + 1;
			}
			return v && chance(16384) ? -v : v;
		};
		const readPalette = (k: number): void => {
			const list: number[] = [], n = sym((k ? PALETTE_UV : PALETTE_Y) + (wl + hl - 2) * 8, 7) + 2, top = (1 << depth) - 1;
			const known = new Set<number>();
			if (r & 15 && up) for (let i = 0, o = c * 9, a = paletteAbove[k]!; i < a[o]!; i++) known.add(a[o + 1 + i]!);
			if (side) for (let i = 0, o = (r & 31) * 9, a = paletteLeft[k]!; i < a[o]!; i++) known.add(a[o + 1 + i]!);
			for (const v of [...known].sort((x, y) => x - y)) if (list.length < n && chance(16384)) list.push(v);
			if (list.length < n) {
				list.push(bits(depth));
				if (list.length < n) {
					let size = depth - 3 + bits(2);
					while (list.length < n) {
						const v = min(list[list.length - 1]! + bits(size) + (k ? 0 : 1), top);
						list.push(v);
						const room = top + 1 - v - (k ? 0 : 1);
						size = min(size, room > 1 ? 32 - clz32(room - 1) : 0);
					}
				}
			}
			colors[k] = list.sort((x, y) => x - y);
			if (!k) return;
			const v: number[] = (colors[2] = []);
			if (chance(16384)) {
				const size = depth - 4 + bits(2);
				v.push(bits(depth));
				while (v.length < n) {
					const by = bits(size);
					v.push((v[v.length - 1]! + (by && chance(16384) ? -by : by)) & top);
				}
			} else while (v.length < n) v.push(bits(depth));
		};
		/** Reads which of the palette's colors each pixel has, along diagonals. */
		const readMap = (k: number): void => {
			const n = colors[k]!.length;
			if (!n) return;
			const map = maps[k]!, sx = k && ssx, sy = k && ssy;
			let w = (bw * 4) >> sx, h = (bh * 4) >> sy, sw = min(bw, cols - c) * 4 >> sx, sh = min(bh, rows - r) * 4 >> sy;
			if (w < 4) (w += 2), (sw += 2);
			if (h < 4) (h += 2), (sh += 2);
			mapW[k] = w;
			map[0] = below(n, bits);
			const score = [0, 0, 0, 0, 0, 0, 0, 0], order = [0, 0, 0, 0, 0, 0, 0, 0], first = PLACES[COLOR + k * 7 + n - 2]!;
			for (let i = 1; i < sh + sw - 1; i++)
				for (let j = min(i, sw - 1); j >= max(0, i - sh + 1); j--) {
					const o = (i - j) * w + j;
					for (let q = 0; q < 8; q++) (score[q] = 0), (order[q] = q);
					if (j) score[map[o - 1]!]! += 2;
					if (i > j) {
						if (j) score[map[o - w - 1]!]!++;
						score[map[o - w]!]! += 2;
					}
					for (let q = 0; q < 3; q++) {
						let best = q;
						for (let z = q + 1; z < n; z++) if (score[z]! > score[best]!) best = z;
						const s = score[best]!, v = order[best]!;
						for (; best > q; best--) (score[best] = score[best - 1]!), (order[best] = order[best - 1]!);
						(score[q] = s), (order[q] = v);
					}
					map[o] = order[sym(first + COLOR_CONTEXT[score[0]! + 2 * (score[1]! + score[2]!)]! * (n + 1), n)]!;
				}
			for (let i = 0; i < h; i++)
				if (i < sh) map.fill(map[i * w + sw - 1]!, i * w + sw, i * w + w);
				else map.copyWithin(i * w, (sh - 1) * w, sh * w);
		};
		const splitTx = (row: number, col: number, tw: number, th: number, depth: number): void => {
			if (row >= rows || col >= cols) return;
			if (depth < 2 && (tw || th)) {
				const at = row * ms + col;
				const a = row === r && !up ? 4 : row === r && skips[at - ms]! && copied[at - ms]! ? sizes[at - ms]! & 7 : txSizes[at - ms]! & 7;
				const l = col === c && !side ? 4 : col === c && skips[at - 1]! && copied[at - 1]! ? sizes[at - 1]! >> 3 : txSizes[at - 1]! >> 3;
				const most = min(4, max(wl, hl)), ctx = (max(tw, th) !== most ? 3 : 0) + (4 - most) * 6 + +(a < tw) + +(l < th);
				if (sym(TX_SPLIT + ctx * 3, 2)) {
					const nw = tw >= th ? tw - 1 : tw, nh = th >= tw ? th - 1 : th;
					for (let i = 0; i < 1 << th; i += 1 << nh) for (let j = 0; j < 1 << tw; j += 1 << nw) splitTx(row + i, col + j, nw, nh, depth + 1);
					return;
				}
			}
			fill(txSizes, (tx = tw | (th << 3)), row * ms + col, 1 << tw, 1 << th);
		};
		/** Reads where a copied block comes from (in 1/8 pixels), relative to where blocks around it came from. */
		const readVector = (): void => {
			const list: number[][] = [], limits = [-(r * 32) - 128 - bh * 32, (rows - bh - r) * 32 + 128 + bh * 32, -(c * 32) - 128 - bw * 32, (cols - bw - c) * 32 + 128 + bw * 32];
			const add = (y: number, x: number, weight: number): void => {
				const at = y * ms + x;
				if (!copied[at]) return;
				const known = list.find((v) => v[0] === mvs[at * 2] && v[1] === mvs[at * 2 + 1]);
				if (known) known[2]! += weight;
				else if (list.length < 8) list.push([mvs[at * 2]!, mvs[at * 2 + 1]!, weight]);
			};
			const line = (dy: number, dx: number): void => {
				const row = dy < 0, log = row ? wl : hl, end = min(row ? min(bw, cols - c) : min(bh, rows - r), 16);
				let y = r + dy, x = c + dx;
				if (dy < -1) (y += r & 1), (x += 1 - (c & 1));
				if (dx < -1) (y += 1 - (r & 1)), (x += c & 1);
				for (let i = 0; i < end; ) {
					const cy = row ? y : y + i, cx = row ? x + i : x;
					if (!inside(cy, cx)) break;
					const s = sizes[cy * ms + cx]!, n = max(min(1 << log, 1 << (row ? s & 7 : s >> 3)), dy + dx < -1 ? 2 : 1, log > 3 ? 4 : 1);
					add(cy, cx, n * 2);
					i += n;
				}
			};
			const point = (y: number, x: number): void => {
				if (inside(y, x) && sizes[y * ms + x]! < 255) add(y, x, 4);
			};
			line(-1, 0);
			line(0, -1);
			if (max(bw, bh) <= 16) point(r - 1, c + bw);
			const nearest = list.length;
			point(r - 1, c - 1);
			line(-3, 0);
			line(0, -3);
			if (bh > 1) line(-5, 0);
			if (bw > 1) line(0, -5);
			const best = [...list.slice(0, nearest).sort((x, y) => y[2]! - x[2]!), ...list.slice(nearest).sort((x, y) => y[2]! - x[2]!)].map((v) => [clamp(v[0]!, limits[0]!, limits[1]!), clamp(v[1]!, limits[2]!, limits[3]!)]);
			const from = best.slice(0, 2).find((v) => v[0] || v[1]) ?? (r - sb < r0 ? [0, -(sb * 4 + 256) * 8] : [-sb * 32, 0]);
			const part = (k: number): number => {
				const minus = sym(MV_SIGN + k * 3, 2), kind = sym(MV_CLASS + k * 12, 11);
				let v = 0;
				if (kind) for (let i = 0; i < kind; i++) v |= sym(MV_BIT + (k * 10 + i) * 3, 2) << i;
				else v = sym(MV_CLASS0 + k * 3, 2);
				v = (v + 1) * 8 + (kind && 2 << (kind + 2));
				return minus ? -v : v;
			};
			const joint = sym(MV_JOINT, 4), dy = joint > 1 ? part(0) : 0, dx = joint & 1 ? part(1) : 0, my = from[0]! + dy, mx = from[1]! + dx;
			for (let i = 0; i < bh; i++) for (let j = 0, o = (m + i * ms) * 2; j < bw; j++) (mvs[o++] = my), (mvs[o++] = mx);
		};
		/** Copies a block from where its vector points. Chroma can lie between samples. */
		const copyBlock = (k: number): void => {
			const sx = k && ssx, sy = k && ssy, d = planes[k]!, S = strides[k]!, w = 4 << max(wl - sx, 0), h = 4 << max(hl - sy, 0);
			const vy = (mvs[m * 2]! * 2) >> sy, vx = (mvs[m * 2 + 1]! * 2) >> sx, x = (c >> sx) * 4, y = (r >> sy) * 4, hx = vx & 15 ? 1 : 0, hy = vy & 15 ? S : 0;
			const lastX = (cols * 4 >> sx) - 1, lastY = (rows * 4 >> sy) - 1;
			for (let i = 0; i < h; i++)
				for (let j = 0; j < w; j++) {
					const fx = clamp(x + j + (vx >> 4), 0, lastX), o = clamp(y + i + (vy >> 4), 0, lastY) * S + fx, a = hx && fx < lastX ? 1 : 0, l = o + hy < (lastY + 1) * S ? hy : 0;
					d[(y + i) * S + x + j] = (d[o]! + d[o + a]! + d[o + l]! + d[o + a + l]! + 2) >> 2;
				}
		};

		const decodeBlock = (row: number, col: number, w: number, h: number): void => {
			(r = row), (c = col), (wl = w), (hl = h), (m = r * ms + c), (bw = 1 << w), (bh = 1 << h), (bs = blockNumber(w, h));
			color = !mono && !(!h && ssy && !(r & 1)) && !(!w && ssx && !(c & 1));
			up = r > r0;
			side = c > c0;
			upUV = color && r - (ssy && !h ? 1 : 0) > r0;
			sideUV = color && c - (ssx && !w ? 1 : 0) > c0;
			skip = copy = 0;
			T?.begin(r, c, w, h, bs);
			if (segmentFirst) readSegment();
			skip = T?.readSkip(features[segment]!) || (segmentFirst && features[segment]![6] !== undefined) ? 1 : sym(SKIP + ((up ? skips[m - ms]! : 0) + (side ? skips[m - 1]! : 0)) * 3, 2);
			if (!segmentFirst) readSegment();
			if (!skip && !allLossless && canCdef && !intrabc) {
				const o = (r >> 4) * cs + (c >> 4);
				if (cdefIndex[o]! < 0) fill(cdefIndex, bits(cdefBits), o, max(1, bw >> 4), max(1, bh >> 4), cs);
			}
			if (readDeltas && !(skip && bw === sb && bh === sb)) {
				const by = readDelta(DELTA_Q);
				if (by) currentQ = clamp(currentQ + by * (1 << qShift), 1, 255);
				if (lfDelta) for (let i = 0; i < (lfMulti ? (mono ? 2 : 4) : 1); i++) lf[i] = clamp(lf[i]! + readDelta(DELTA_LF + (lfMulti ? i + 1 : 0) * 5) * (1 << lfShift), -63, 63);
			}
			readDeltas = 0;
			const q = quantizer(segment, currentQ), at = (depth - 8) * 128;
			for (let i = 0; i < 6; i++) step[i] = (i & 1 ? AC : DC)[at + clamp(q + qSteps[i]!, 0, 255)]!;

			copy = T ? T.isInter(features[segment]!) : intrabc && sym(INTRABC, 2);
			mode = uvMode = angleY = angleUV = 0;
			filter = -1;
			colors[0] = colors[1] = colors[2] = [];
			if (copy) T ? (mode = T.read(features[segment]!)) : readVector();
			else {
				mode = T ? T.intraMode() : sym(Y_MODE + (MODE_CONTEXT[up ? modes[m - ms]! : 0]! * 5 + MODE_CONTEXT[side ? modes[m - 1]! : 0]!) * 14, 13);
				const angle = (mode: number): number => (w + h > 1 && mode && mode < 9 ? sym(ANGLE + (mode - 1) * 8, 7) - 3 : 0);
				angleY = angle(mode);
				if (color) {
					const cfl = plain ? max(w - ssx, 0) + max(h - ssy, 0) === 0 : max(w, h) < 4;
					uvMode = cfl ? sym(UV_CFL + mode * 15, 14) : sym(UV_NO_CFL + mode * 14, 13);
					if (uvMode === 13) {
						const signs = sym(CFL_SIGN, 8) + 1, u = floor(signs / 3), v = signs % 3;
						const alpha = (s: number, t: number): number => (s ? (sym(CFL_ALPHA + ((s - 1) * 3 + t) * 17, 16) + 1) * (s > 1 ? 1 : -1) : 0);
						cflU = alpha(u, v);
						cflV = alpha(v, u);
					}
					angleUV = angle(uvMode);
				}
				if (screen && w + h > 1 && w < 5 && h < 5) {
					if (!mode && sym(HAS_PALETTE_Y + ((w + h - 2) * 3 + (up && paletteAbove[0]![c * 9] ? 1 : 0) + (side && paletteLeft[0]![(r & 31) * 9] ? 1 : 0)) * 3, 2)) readPalette(0);
					if (color && !uvMode && sym(HAS_PALETTE_UV + (colors[0]!.length ? 3 : 0), 2)) readPalette(1);
				}
				if (filterIntra && !mode && !colors[0]!.length && max(w, h) < 4 && sym(USE_FILTER + bs * 3, 2)) filter = sym(FILTER_MODE, 5);
			}
			readMap(0);
			readMap(1);

			// The transform's size.
			const tw = min(w, 4), th = min(h, 4);
			if (select && copy && !skip && !plain && w + h) for (let y = 0; y < bh; y += 1 << th) for (let x = 0; x < bw; x += 1 << tw) splitTx(r + y, c + x, tw, th, 0);
			else {
				let a = tw, l = th;
				if (plain) a = l = 0;
				else if (w + h && !(skip && copy) && select) {
					const deep = min(max(w, h), 4), wide = up ? (copied[m - ms] ? sizes[m - ms]! & 7 : txSizes[m - ms]! & 7) : -1, high = side ? (copied[m - 1] ? sizes[m - 1]! >> 3 : txSizes[m - 1]! >> 3) : -1;
					const ctx = +(wide >= a) + +(high >= l);
					for (let n = sym([0, TX8, TX16, TX32, TX64][deep]! + ctx * (deep > 1 ? 4 : 3), deep > 1 ? 3 : 2); n--; ) {
						const wider = a >= l, higher = l >= a;
						if (wider) a--;
						if (higher) l--;
						if (a < 0 || l < 0) fail();
					}
				}
				fill(txSizes, (tx = a | (l << 3)));
			}
			if (skip)
				for (let k = 0; k < (color ? 3 : 1); k++) {
					const sx = k && ssx, sy = k && ssy;
					above[k]!.fill(0, c >> sx, max((c + bw) >> sx, (c >> sx) + 1));
					left[k]!.fill(0, r >> sy, max((r + bh) >> sy, (r >> sy) + 1));
				}
			fill(modes, mode);
			if (color) fill(uvModes, uvMode);
			if (copy) T ? T.predict(color) : [0, 1, 2].slice(0, color ? 3 : 1).forEach(copyBlock);

			// Prediction and what is added to it, in pieces of at most 64x64 pixels.
			for (let cy = 0; cy < bh; cy += 16)
				for (let cx = 0; cx < bw; cx += 16)
					for (let k = 0; k < (color ? 3 : 1); k++) {
						const sx = k && ssx, sy = k && ssy, pw = max(min(w, 4) - sx, 0), ph = max(min(h, 4) - sy, 0);
						const x0 = (c >> sx) + (cx >> sx), y0 = (r >> sy) + (cy >> sy);
						if (copy && !plain && !k) {
							tree(x0, y0, pw, ph);
							continue;
						}
						const a = plain ? 0 : k ? min(max(w - sx, 0), 3) : tx & 7, l = plain ? 0 : k ? min(max(h - sy, 0), 3) : tx >> 3;
						for (let y = 0; y < 1 << ph; y += 1 << l) for (let x = 0; x < 1 << pw; x += 1 << a) block(k, x0 + x, y0 + y, a, l, !(cx + x), !(cy + y));
					}
			fill(copied, copy);
			fill(skips, skip);
			fill(sizes, w | (h << 3));
			fill(segments, segment);
			if (lfDelta) for (let i = 0; i < bh; i++) for (let j = 0; j < bw; j++) lfDeltas.set(lf, (m + i * ms + j) * 4);
			if (screen)
				for (let k = 0; k < 2; k++) {
					const set = [colors[k]!.length, ...colors[k]!];
					for (let i = 0; i < bw; i++) paletteAbove[k]!.set(set, (c + i) * 9);
					for (let i = 0; i < bh; i++) paletteLeft[k]!.set(set, ((r + i) & 31) * 9);
				}
		};

		const partition = (r: number, c: number, n: number): void => {
			if (r >= rows || c >= cols) return;
			if (!n) return decodeBlock(r, c, 0, 0);
			const half = 1 << (n - 1), quarter = half >> 1, down = r + half < rows, right = c + half < cols, at = r * ms + c, s = n - 1;
			const o = PARTITIONS[n]! + ((c > c0 && sizes[at - 1]! >> 3 < n ? 2 : 0) + (r > r0 && (sizes[at - ms]! & 7) < n ? 1 : 0)) * (n < 2 ? 5 : n > 4 ? 9 : 11);
			const some = (list: number[]): number => chance(list.reduce((sum, k) => sum + C[o + k]! - C[o + k - 1]!, 0));
			let kind = 3;
			if (down && right) kind = sym(o, n < 2 ? 4 : n > 4 ? 8 : 10);
			else if (right) kind = some(n > 4 ? [2, 3, 4, 6, 7] : [2, 3, 4, 6, 7, 9]) ? 3 : 1;
			else if (down) kind = some(n > 4 ? [1, 3, 4, 5, 6] : [1, 3, 4, 5, 6, 8]) ? 3 : 2;
			if (!kind) decodeBlock(r, c, n, n);
			else if (kind === 1) decodeBlock(r, c, n, s), down && decodeBlock(r + half, c, n, s);
			else if (kind === 2) decodeBlock(r, c, s, n), right && decodeBlock(r, c + half, s, n);
			else if (kind === 3) for (let i = 0; i < 4; i++) partition(r + (i >> 1) * half, c + (i & 1) * half, s);
			else if (kind === 4) decodeBlock(r, c, s, s), decodeBlock(r, c + half, s, s), decodeBlock(r + half, c, n, s);
			else if (kind === 5) decodeBlock(r, c, n, s), decodeBlock(r + half, c, s, s), decodeBlock(r + half, c + half, s, s);
			else if (kind === 6) decodeBlock(r, c, s, s), decodeBlock(r + half, c, s, s), decodeBlock(r, c + half, s, n);
			else if (kind === 7) decodeBlock(r, c, s, n), decodeBlock(r, c + half, s, s), decodeBlock(r + half, c + half, s, s);
			else if (kind === 8) for (let i = 0; i < 4; i++) r + i * quarter < rows && decodeBlock(r + i * quarter, c, n, n - 2);
			else for (let i = 0; i < 4; i++) c + i * quarter < cols && decodeBlock(r, c + i * quarter, n - 2, n);
		};

		// The restoration filter's coefficients, relative to the last ones.
		const readRestoration = (r: number, c: number): void => {
			for (let k = 0; k < planeCount(); k++) {
				if (!restore[k]) continue;
				const sx = k && ssx, sy = k && ssy, size = unit[k]!, ur = unitCount(size, (height + sy) >> sy), uc = unitCount(size, (fullWidth + sx) >> sx);
				const n = (4 >> sx) * (denominator > 8 ? denominator : 1), d = size * (denominator > 8 ? 8 : 1);
				for (let y = Math.ceil((r * (4 >> sy)) / size); y < min(ur, Math.ceil(((r + sb) * (4 >> sy)) / size)); y++)
					for (let x = Math.ceil((c * n) / d); x < min(uc, Math.ceil(((c + sb) * n) / d)); x++) {
						const kind = restore[k] === 1 ? sym(RESTORATION, 3) : sym(restore[k]! > 2 ? SGRPROJ : WIENER, 2) * (restore[k]! - 1);
						if (kind === 1) {
							const w = wienerRef[k]!;
							for (let i = 0; i < 6; i++) {
								const j = i % 3;
								if (k && !j) w[i] = 0;
								else w[i] = near1(bits, [-5, -23, -17][j]!, [10, 8, 46][j]!, j + 1, w[i]!);
							}
							units[k]![y * uc + x] = [...w];
						} else if (kind) {
							const set = bits(4), s = sgrRef[k]!;
							s[0] = SGR[set * 4] ? near1(bits, -96, 31, 4, s[0]!) : 0;
							s[1] = SGR[set * 4 + 2] ? near1(bits, -32, 95, 4, s[1]!) : clamp(128 - s[0]!, -32, 95);
							units[k]![y * uc + x] = [set, s[0]!, s[1]!];
						}
					}
			}
		};

		for (const a of above) a.fill(0, 0);
		for (let r = r0; r < r1; r += sb) {
			for (const l of left) l.fill(0);
			for (let c = c0; c < c1; c += sb) {
				// A sound tile ends less than 8 bytes before what was read ahead.
				if (at > end + 8) fail('the AVIF image is cut short');
				readDeltas = qDelta;
				for (let k = 0; k < planeCount(); k++) {
					const sx = k && ssx, sy = k && ssy, D = done[k]!.fill(0), w = min((c1 - c) >> sx, (sb >> sx) + 1), h = min((r1 - r) >> sy, sb >> sy);
					D.fill(1, 0, w + 1);
					for (let y = 0; y < h; y++) D[(y + 1) * 35] = 1;
				}
				if (!intrabc) readRestoration(r, c);
				partition(r, c, big ? 5 : 4);
			}
		}
		// Each set's count of symbols, after its last probability (32768), starts at 0 again.
		if (last) saved = C.map((v, i) => (v < 33 && C[i - 1] === 32768 ? 0 : v));
	};

	// ---- Filters over the whole picture ----

	/** Smooths the edges between transform blocks. */
	const deblock = (): void => {
		const levelAt = (m: number, i: number): number => {
			const by = features[segments[m]!]![1 + i];
			let v = clamp((lfDelta ? lfDeltas[m * 4 + (lfMulti ? i : 0)]! : 0) + levels[i]!, 0, 63);
			if (by !== undefined) v = clamp(v + by, 0, 63);
			return refDelta ? clamp(v + (X ? X.delta(m, deltas) : deltas[0]!) * (1 << (v >> 5)), 0, 63) : v;
		};
		const up = depth - 8, one = 1 << up, half = 128 << up;
		const s4 = (v: number): number => clamp(v, -half, half - 1);
		const F = new Int32Array(16);
		for (let k = 0; k < planeCount(); k++) {
			if (k && !levels[k + 1]) continue;
			const d = planes[k]!, S = strides[k]!, sx = k && ssx, sy = k && ssy, E = edges[k]!;
			const w = ((width + 3) >> 2) + sx >> sx, h = ((height + 3) >> 2) + sy >> sy;
			for (let pass = 0; pass < 2; pass++) {
				const s = pass ? S : 1, along = pass ? 1 : S, i = k ? k + 1 : pass;
				for (let y = pass; y < h; y++)
					for (let x = 1 - pass; x < w; x++) {
						const e = y * ms + x, t = pass ? E[e]! >> 3 : E[e]! & 7;
						if ((pass ? y : x) & ((1 << t) - 1)) continue;
						const before = pass ? E[e - ms]! >> 3 : E[e - 1]! & 7, m = ((y << sy) | sy) * ms + ((x << sx) | sx);
						const lvl = levelAt(m, i) || levelAt(m - (pass ? ms << sy : 1 << sx), i);
						if (!lvl) continue;
						// Inside a block that only moved, there are no edges.
						if (skips[m] && copied[m] && (pass ? y : x) & (max(4 << (pass ? sizes[m]! >> 3 : sizes[m]! & 7) >> (pass ? sy : sx), 4) / 4 - 1)) continue;
						const size = min(t, before, k ? 1 : 2), limit = lvl >> (sharpness > 4 ? 2 : sharpness ? 1 : 0), inner = max(1, sharpness ? min(limit, 9 - sharpness) : limit);
						const edge = (2 * (lvl + 2) + inner) << up, near = inner << up, hev = (lvl >> 4) << up;
						for (let n = 0, q = (y * S + x) * 4; n < 4; n++, q += along) {
							const p1 = d[q - 2 * s]!, p0 = d[q - s]!, q0 = d[q]!, q1 = d[q + s]!;
							if (abs(p1 - p0) > near || abs(q1 - q0) > near || abs(p0 - q0) * 2 + (abs(p1 - q1) >> 1) > edge) continue;
							let flat = false, wide = false;
							if (size) {
								const p2 = d[q - 3 * s]!, q2 = d[q + 2 * s]!;
								if (abs(p2 - p1) > near || abs(q2 - q1) > near) continue;
								flat = abs(p1 - p0) <= one && abs(q1 - q0) <= one && abs(p2 - p0) <= one && abs(q2 - q0) <= one;
								if (!k) {
									const p3 = d[q - 4 * s]!, q3 = d[q + 3 * s]!;
									if (abs(p3 - p2) > near || abs(q3 - q2) > near) continue;
									flat &&= abs(p3 - p0) <= one && abs(q3 - q0) <= one;
									if (flat && size > 1) {
										wide = true;
										for (let j = 4; j < 7; j++) if (abs(d[q - (j + 1) * s]! - p0) > one || abs(d[q + j * s]! - q0) > one) wide = false;
									}
								}
							}
							if (flat) {
								const n = wide ? 6 : k ? 2 : 3, double = wide || k ? 1 : 0, shift = wide ? 4 : 3;
								for (let i = -n; i < n; i++) {
									let t = 0;
									for (let j = -n; j <= n; j++) t += d[q + clamp(i + j, -n - 1, n) * s]! * (abs(j) <= double ? 2 : 1);
									F[i + n] = (t + (1 << (shift - 1))) >> shift;
								}
								for (let i = -n; i < n; i++) d[q + i * s] = F[i + n]!;
							} else {
								const sharp = abs(p1 - p0) > hev || abs(q1 - q0) > hev;
								const f = s4((sharp ? s4(p1 - q1) : 0) + 3 * (q0 - p0)), f1 = s4(f + 4) >> 3, f2 = s4(f + 3) >> 3;
								d[q] = s4(q0 - half - f1) + half;
								d[q - s] = s4(p0 - half + f2) + half;
								if (!sharp) {
									const g = (f1 + 1) >> 1;
									d[q + s] = s4(q1 - half - g) + half;
									d[q - 2 * s] = s4(p1 - half + g) + half;
								}
							}
						}
					}
			}
		}
	};

	/** Removes ringing along each 8x8 block's direction: new planes. */
	const cdef = (): Uint16Array[] => {
		const out = planes.map((d) => d.slice()), up = depth - 8, sums = new Int32Array(8 * 16), cost = new Float64Array(8), B = new Int32Array(144);
		const Y = planes[0]!, S0 = strides[0]!;
		const filter = (k: number, r: number, c: number, primary: number, secondary: number, damp: number, dir: number): void => {
			if (!primary && !secondary) return;
			const d = planes[k]!, to = out[k]!, S = strides[k]!, sx = k && ssx, sy = k && ssy, w = 8 >> sx, h = 8 >> sy, x0 = (c * 4) >> sx, y0 = (r * 4) >> sy;
			const wEnd = (cols * 4) >> sx, hEnd = (rows * 4) >> sy;
			// The block with 2 more pixels around it; -1 outside the picture.
			for (let y = -2, n = 0; y < h + 2; y++) for (let x = -2; x < 10; x++) B[n++] = y0 + y < 0 || y0 + y >= hEnd || x0 + x < 0 || x0 + x >= wEnd ? -1 : d[(y0 + y) * S + x0 + x]!;
			const odd = (primary >> up) & 1, ds = primary && max(0, damp - log2(primary)), dt = secondary && max(0, damp - log2(secondary));
			for (let y = 0; y < h; y++)
				for (let x = 0; x < w; x++) {
					const o = (y + 2) * 12 + x + 2, v = B[o]!;
					let sum = 0, high = v, low = v;
					const tap = (q: number, strength: number, shift: number, weight: number): void => {
						const s = B[q]!;
						if (s < 0) return;
						if (s > high) high = s;
						else if (s < low) low = s;
						const a = abs(s - v), t = min(a, max(0, strength - (a >> shift)));
						sum += weight * (s < v ? -t : t);
					};
					for (let n = 0; n < 2; n++) {
						const at = (g: number): number => DIRECTIONS[(g & 7) * 4 + n * 2]! * 12 + DIRECTIONS[(g & 7) * 4 + n * 2 + 1]!;
						const a = at(dir), b = at(dir + 2), e = at(dir - 2), t = odd ? 3 : 4 - 2 * n;
						if (primary) tap(o + a, primary, ds, t), tap(o - a, primary, ds, t);
						else tap(o + a, 0, 0, 0), tap(o - a, 0, 0, 0);
						tap(o + b, secondary, dt, 2 - n), tap(o - b, secondary, dt, 2 - n), tap(o + e, secondary, dt, 2 - n), tap(o - e, secondary, dt, 2 - n);
					}
					to[(y0 + y) * S + x0 + x] = clamp(v + ((8 + sum - (sum < 0 ? 1 : 0)) >> 4), low, high);
				}
		};
		for (let r = 0; r < rows; r += 2)
			for (let c = 0; c < cols; c += 2) {
				const set = cdefs[cdefIndex[(r >> 4) * cs + (c >> 4)]!], m = r * ms + c;
				if (!set || (skips[m] && skips[m + 1] && skips[m + ms] && skips[m + ms + 1])) continue;
				sums.fill(0);
				for (let i = 0; i < 8; i++)
					for (let j = 0, o = (r * 4 + i) * S0 + c * 4; j < 8; j++) {
						const x = (Y[o + j]! >> up) - 128, a = i >> 1, b = j >> 1;
						sums[i + j]! += x;
						sums[16 + i + b]! += x;
						sums[32 + i]! += x;
						sums[51 + i - b]! += x;
						sums[71 + i - j]! += x;
						sums[83 - a + j]! += x;
						sums[96 + j]! += x;
						sums[112 + a + j]! += x;
					}
				let dir = 0;
				for (let i = 0; i < 8; i++) {
					// Each line's sum squared, by how many pixels the line has.
					let v = 0;
					for (let j = 0; j < 15; j++) {
						const s = sums[i * 16 + j]!, n = i & 1 ? (j < 3 ? 2 * j + 2 : j < 8 ? 8 : 2 * (10 - j) + 2) : i & 2 ? 8 : j < 8 ? j + 1 : 15 - j;
						if (s) v += (s * s * 840) / n;
					}
					cost[i] = v;
					if (v > cost[dir]!) dir = i;
				}
				const varied = (cost[dir]! - cost[(dir + 4) & 7]!) / 1024 | 0, v = varied >> 6;
				const strength = set[0]! << up, damp = damping + up;
				filter(0, r, c, varied ? (strength * (4 + (v && min(log2(v), 12))) + 8) >> 4 : 0, set[1]! << up, damp, set[0] ? dir : 0);
				if (!mono) {
					const g = set[2] ? (ssx === ssy ? dir : [7, 0, 2, 4, 5, 6, 6, 6][dir]!) : 0;
					for (let k = 1; k < 3; k++) filter(k, r, c, set[2]! << up, set[3]! << up, damp - 1, g);
				}
			}
		return out;
	};

	/** The restoration filters: `before` and `after` the CDEF filter; returns the finished plane. */
	const restoration = (k: number, before: Uint16Array, after: Uint16Array): Uint16Array => {
		const S = strides[k]!, sx = k && ssx, sy = k && ssy, w = (fullWidth + sx) >> sx, h = (height + sy) >> sy, size = unit[k]!, out = after.slice(), top = (1 << depth) - 1;
		const ur = unitCount(size, h), uc = unitCount(size, w), P = w + 6, up = depth - 8;
		// A stripe with 3 more pixels around it.
		const src = new Int32Array(P * 71), mid = new Int32Array(P * 71);
		const areas = [new Int32Array((P + 1) * 72), new Int32Array((P + 1) * 72)], fs = [new Int32Array(P * 71), new Int32Array(P * 71)], ga = new Int32Array(P * 71), gb = new Int32Array(P * 71);
		for (let n = 0; ; n++) {
			const y0 = (n * 64 - 8) >> sy, y1 = y0 + (64 >> sy), from = max(0, y0), rowsHere = min(h, y1) - from;
			if (from >= h) break;
			const row = min(ur - 1, floor((from + (8 >> sy)) / size)), H = rowsHere + 6;
			if (!Array.from({ length: uc }, (_, x) => units[k]![row * uc + x]).some((u) => u)) continue;
			for (let y = -3, o = 0; y < rowsHere + 3; y++) {
				let q = clamp(from + y, 0, h - 1), d = after;
				if (q < y0) (q = max(y0 - 2, q)), (d = before);
				else if (q >= y1) (q = min(y1 + 1, q)), (d = before);
				for (let x = -3; x < w + 3; x++) src[o++] = d[q * S + clamp(x, 0, w - 1)]!;
			}
			let summed = false;
			for (let u = 0; u < uc; u++) {
				const by = units[k]![row * uc + u], x0 = u * size, x1 = u === uc - 1 ? w : x0 + size;
				if (!by) continue;
				if (by.length > 3) {
					const r0 = depth > 11 ? 5 : 3, r1 = 14 - r0, low = -(1 << (depth + 6 - r0)), high = (1 << (depth + 8 - r0)) - 1 + low;
					const [v0, v1, v2, h0, h1, h2] = by as [number, number, number, number, number, number], v3 = 128 - 2 * (v0 + v1 + v2), h3 = 128 - 2 * (h0 + h1 + h2);
					for (let y = 0; y < H; y++)
						for (let x = x0 + 3, o = y * P; x < x1 + 3; x++) {
							const i = o + x, s = h0 * (src[i - 3]! + src[i + 3]!) + h1 * (src[i - 2]! + src[i + 2]!) + h2 * (src[i - 1]! + src[i + 1]!) + h3 * src[i]!;
							mid[i] = clamp((s + (1 << (r0 - 1))) >> r0, low, high);
						}
					for (let y = 0; y < rowsHere; y++)
						for (let x = x0; x < x1; x++) {
							const i = (y + 3) * P + x + 3, s = v0 * (mid[i - 3 * P]! + mid[i + 3 * P]!) + v1 * (mid[i - 2 * P]! + mid[i + 2 * P]!) + v2 * (mid[i - P]! + mid[i + P]!) + v3 * mid[i]!;
							out[(from + y) * S + x] = clamp((s + (1 << (r1 - 1))) >> r1, 0, top);
						}
					continue;
				}
				// Self-guided: each pixel blended with its surroundings' average by how even they are, at two sizes.
				const [set, w0, w1] = by as [number, number, number], [SA, SB] = areas as [Int32Array, Int32Array];
				if (!summed) {
					summed = true;
					for (let y = 0; y < H; y++)
						for (let x = 0, a = 0, b = 0, o = (y + 1) * (P + 1) + 1; x < P; x++, o++) {
							const v = src[y * P + x]!;
							SA[o] = SA[o - P - 1]! + (a = (a + v * v) | 0);
							SB[o] = SB[o - P - 1]! + (b = (b + v) | 0);
						}
				}
				for (let pass = 0; pass < 2; pass++) {
					const r = SGR[set * 4 + pass * 2]!, eps = SGR[set * 4 + pass * 2 + 1]!, F = fs[pass]!;
					if (!r) continue;
					const n = (2 * r + 1) ** 2, ne = n * n * eps, s = floor((1048576 + (ne >> 1)) / ne), one = floor((4096 + (n >> 1)) / n), T = P + 1;
					for (let y = -1; y <= rowsHere; y++) {
						if (!pass && !(y & 1)) continue;
						for (let x = x0 - 1; x <= x1; x++) {
							const i = (y + 3 - r) * T + x + 3 - r, j = i + (2 * r + 1) * T, e = 2 * r + 1;
							const a = (SA[j + e]! - SA[j]! - SA[i + e]! + SA[i]!) | 0, b = (SB[j + e]! - SB[j]! - SB[i + e]! + SB[i]!) | 0;
							const c = up ? (a + (1 << (2 * up - 1))) >> (2 * up) : a, d = up ? (b + (1 << (up - 1))) >> up : b;
							const z = floor((max(0, c * n - d * d) * s + 524288) / 1048576), g = z > 254 ? 256 : z ? floor((z * 256 + (z >> 1)) / (z + 1)) : 1, o = (y + 3) * P + x + 3;
							ga[o] = g;
							gb[o] = floor(((256 - g) * b * one + 2048) / 4096);
						}
					}
					for (let y = 0; y < rowsHere; y++)
						for (let x = x0; x < x1; x++) {
							const o = (y + 3) * P + x + 3;
							const cross = (g: Int32Array): number =>
								pass
									? 4 * (g[o]! + g[o - 1]! + g[o + 1]! + g[o - P]! + g[o + P]!) + 3 * (g[o - P - 1]! + g[o - P + 1]! + g[o + P - 1]! + g[o + P + 1]!)
									: y & 1 ? 6 * g[o]! + 5 * (g[o - 1]! + g[o + 1]!) : 6 * (g[o - P]! + g[o + P]!) + 5 * (g[o - P - 1]! + g[o - P + 1]! + g[o + P - 1]! + g[o + P + 1]!);
							const shift = pass || !(y & 1) ? 9 : 8;
							F[o] = (cross(ga) * src[o]! + cross(gb) + (1 << (shift - 1))) >> shift;
						}
				}
				const r0 = SGR[set * 4], r1 = SGR[set * 4 + 2], w2 = 128 - w0 - w1;
				for (let y = 0; y < rowsHere; y++)
					for (let x = x0; x < x1; x++) {
						const o = (y + 3) * P + x + 3, v = src[o]! << 4;
						out[(from + y) * S + x] = clamp((w1 * v + w0 * (r0 ? fs[0]![o]! : v) + w2 * (r1 ? fs[1]![o]! : v) + 1024) >> 11, 0, top);
					}
			}
		}
		return out;
	};

	/** The picture, with the noise that is only for showing it. */
	const show = ({ picture, grain, seed }: AV1Frame): AV1Picture => {
		if (!grain) return picture;
		const noisy = { ...picture, planes: picture.planes.map((d) => d.slice()) };
		grain(noisy, seed);
		return noisy;
	};
	const finish = (): AV1Frame => {
		if (levels[0] || levels[1]) deblock();
		let after = cdefs.some((s) => s.some((v) => v)) ? cdef() : planes;
		if (enlarge) {
			const wide = (fullWidth + 63) & ~31, big = (list: Uint16Array[]): Uint16Array[] =>
				list.map((d, k) => {
					const sx = k && ssx, sy = k && ssy, h = (height + sy) >> sy, out = new Uint16Array((wide >> sx) * h);
					enlarge!(d, strides[k]!, out, wide >> sx, h, (width + sx) >> sx, (fullWidth + sx) >> sx, ((cols * 4) >> sx) - 1, (1 << depth) - 1);
					return out;
				});
			const same = after === planes;
			after = big(after);
			planes = same ? after : big(planes);
			strides = strides.map((_, k) => wide >> (k && ssx));
		}
		const done = after.map((d, k) => (restore[k] ? restoration(k, planes[k]!, d) : d));
		const picture: AV1Picture = { width: fullWidth, height, depth, planes: done, strides, subX: ssx, subY: ssy, primaries, transfer, matrix, full: !!full };
		const frame: AV1Frame = { picture, type, rows, cols, hint, hints: X?.hints ?? [], motion: X?.motion(), gm: X?.gm, chances: saved, deltas, features, segments: (!updateSegments && before) || segments, grain, seed };
		for (let i = 0; i < 8; i++) if ((refresh >> i) & 1) slots[i] = frame;
		return frame;
	};

	// The stream: units with a type and a size.
	let nextTile = 0;
	return async (part, first) => {
		b = part;
		started = false;
		let result: AV1Picture | undefined;
		for (let q = 0; q < b.length; ) {
			const type = (b[q]! >> 3) & 15, sized = b[q]! & 2, extra = b[q]! & 4 ? b[q + 1]! : 0, level = (extra >> 3) & 3, skipped = type > 2 && b[q]! & 4 && wanted && !((wanted >> (extra >> 5)) & (wanted >> (level + 8)) & 1);
			q += b[q]! & 4 ? 2 : 1;
			let n = b.length - q;
			if (sized) {
				n = 0;
				for (let i = 0; i < 8; i++) {
					const v = b[q++]!;
					n += (v & 127) * 128 ** i;
					if (!(v & 128)) break;
				}
			}
			const end = q + n;
			if (end > b.length) fail('the AVIF image is cut short');
			p = q * 8;
			let frame: AV1Frame | undefined;
			if (skipped) {
				q = end;
				continue;
			}
			if (type === 1 && !started) sequence();
			else if (type === 3 || type === 6 || type === 4) {
				if (!ready) fail();
				if (type !== 4 && !started) {
					frame = await header();
					if (!frame) {
						started = true;
						nextTile = 0;
						allocate();
						align();
					}
				}
				if (type !== 3 && started) {
					const tiles = (colTiles.length - 1) * (rowTiles.length - 1);
					let last = tiles - 1;
					if (tiles > 1 && f(1)) (nextTile = f(tileBits)), (last = f(tileBits));
					align();
					for (let at = p >> 3; nextTile <= last && nextTile < tiles; nextTile++) {
						let size = end - at;
						if (nextTile < last) {
							size = 1;
							for (let i = 0; i < tileBytes; i++) size += b[at++]! * 256 ** i;
						}
						if (at + size > end) fail('the AVIF image is cut short');
						const across = colTiles.length - 1, y = floor(nextTile / across), x = nextTile % across;
						tile(at, at + size, rowTiles[y]!, rowTiles[y + 1]!, colTiles[x]!, colTiles[x + 1]!, !keep && nextTile === keepTile);
						at += size;
					}
					if (nextTile >= tiles) {
						started = false;
						frame = finish();
						if (!shown) frame = undefined;
					}
				}
			}
			if (frame && (layer === undefined || layer === level)) {
				result = show(frame);
				if (first && wanted < 512) return result;
			}
			q = end;
		}
		if (started) fail('the AVIF image is cut short');
		return result;
	};
}
