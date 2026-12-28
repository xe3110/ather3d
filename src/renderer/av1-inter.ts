// AV1 frames that are predicted from other frames, for ./av1.ts: animated and layered pictures. Loaded with the first
// such frame, so still pictures carry none of it. Everything here follows the AV1 specification bit for bit.
import type { AV1Frame, Numbers } from './av1.ts';

// Starting probabilities, filter taps and blending weights, stored like ./av1-tables.ts.
const LENGTHS = 'qjhkhkkjlillojmjkhklkkikmjiikkkciihgkgljjjkmkmjlaaannnqmlkjihfcdaaaaaaaaaapnmnmaomanmaamnaaaoaaaaapamlmmnnomalplmmnnomaloomonopmojopoonpoppnopnpmoppppooqnopknplpmpipnnoolpjnopnplllonnnmmnnjnnkkkikiljjihknomnkknomjiihnokklkknonhjegmnmkllkmqkqmoqqnnlqpnqqopkqmnqqonlqpnqpocbaaaanonlllpnpnompmonmmoklimkmfqoaaqlnjngllmooonopnnoonaaaopmmllnpaaaaaaaoopaplnomolmlmjlaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaakgjhkilkkjgjkghmkkmnmnnmmmmkihmmmmiijlmnnnlghmlmlmmnmlmmmlhilklkmmnmllmmkiimlmmjijkmnmmkgjllllmnnjlmlmkjhkjikhkmmhkjkjjjaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaammmnnnnqlllljjillllggenmmmmiiglmmmmmmplmmmhhjaaaaaaaaaaaaaaaaaanomlminpaaaaaaaaaaaaaaomionlpnlollmpaonnnplomppmlqpmqomacdhebaaaaccebaaaabdeccaaabdebaaaaadebaaaabdeaaaaaceeaaaaaadebaaacfggcaaabbaccaaaacadaaaaabbccaaaabbccaaaabbccaaababccaaaabbdcbabcdhebcaaddbeccbacdceccabcccecaaaaadeccaaabdebaaaaaeebcaacaeebcbaachebaaaaccebaaaabdebaaaabdebaaaaadebaaaabdeaaaaaceeaaaaaadebaaaafggcaaaacaccaaaacadaaaaabbccaaaabbccaaaabbccaaaabbccaaaabbdaaaaaicaaaaabacaaaaccadbaaaabbdbcaaabadbaaaabbdbaaaabbdaaaacbbdbaaaabbdbaaaabbdaaaaabbdbcaaabbdbaaacbcdaaaaaabdbaaaabcdbcaaabbdabaaaacdbcaaabcdaaaaaabdbaaacbcdbaaaaacdaaaaaacdbaaaaacdaaaaabcdbcaaaacdabaaaacdbcaaaaddaaaaaacdaaaaaacdbaaaaacdaaaaaaddaaaaaacdaaaaaacdbaaaacddaaaaaacdaaaaaaddaaaaaacdaaaaacddaaaaaacdaaaaaaddaaaabccdaaaacaddaaaabcddcaaaaacdaaaaacddaaaaaacdaaaaacddcbaaacccaaaaaaddcaaabccdaaaacadccaaabcddcaaaacccaaaaaacdcbaaacdccaaabccccaaaaacccaaaacdccaaaaccccbaaaacccaaaacdccaaaaccacaaabccccaaaaccadbaaaacadaaaaabacaaaaccadccaaacadaaaacbbdbaababadbcbacbbdbaaaacbdbcaacbbdbaaaabbdaaaaabbdbaabcbbdbcacabbdbaaaabbdbaabcbcdbcaaaacdaaaaabbdbaaacbcdbcbaaabdbaaaabcdaaaaaacdbaaaabcdacaaaacdbaaacacdbaaaabcdaaaaaacdbaaaaacdaaaaaaddbcaaaacdaaaaaacdbaaaacddaaaaabcdaaaaacddaaahccccccbcbcbcbbcbbbbbbbbbbbbbabbbababbababababaababaabaabaaabaaabaaaabaaaabaaaaaaabaaaaaaaabaaaaaaaaaaaaaabaaaaaaaaaaaaaaaaaaaaahggffegeeeeedagddddddddddcdaaagdcddcdccdcdcccdcccccaccdaaaaaaa';
const BITS = 'POQ6bAWXXo60PTTS22A/jqCBTZyIFzABBYQwJIA8tx+DYqI/cBwKst6vS7vUr/9DLmtX/+VSn/IvNmKsuE4V4gAAFVv///n/AAAA//P+ADf8AAwAAAAAAEAAAAAAACAIAn/wAABAAAAAAAAgCAN42dlCtlHfjXneAjB2mVkYdQsDViSZn2YBe7zZ98FxEaBGYXRdx1u8dftp0RiSWVsap45H1B9mOHmmSFut0TK/Y963iO0s3tDaeQnzkGHHKldtQIDK339LKCC7Jl6Ob1lZQG6EphaNq9KuOaUzFRcD7wnQcpY+DuAp6ShPe5w1SHQ4qq8zBCihT+gMf5Svbet+imoNkAFFcQ1qxb90hFzFkXrEMNIVOCb+vcQZ6JeyuesOSPfNz7LL/fiZnS4f4sNa6yNsK3N2+dO0MwYjMvbNX/InPl44IEMBMeOObB0xGiCtmC976+NKVM03J8Bm4XGiSdYfp0izTZd4EsunUT8/oXUF8T/OHuIgI6dEKBWs8HzqklGfvaD/Ss9CM6tFw5AnqTUdO7FAZPyB04C0PWSDmMSgisiFUfFY8NP7lVl9ww4hMmrN4YivZnjEbU8l+vOssMAH/MxNLwXZJvtmbjSOXalE2ruE2gdFp5CMoKcKuOx9YjdmE178vLRIpSr/lIqr+b12N0Dt2Nc1144fbFD42OpmXIHa7wWQEIlFOFASFKUtOAGzVdxgBVvtZ4wCJEMHApw8H6QM1QV81T/QRW7ZA01WaulCJHPAnDz12WnlM4xp2qzb0YiQEVk2RrOHp1XVGy9P2SIxSxWOohUybUi1kWlNkBo858L6Q8qcoK2nvdNkN8iDOVpp0/JvQXR73OoUxf4Z4Fnk2Z2Nx/bV2CIGz77xwLKwjM3bUdoXcKC6gC1uxVwTjgMSiSAeE/uNh+GlStaEaZ4QgAD8AiNTnVwoKfhpStaEa7wkgAfhAQIEhlGGmmaGmjTEjQkZCEQkISEIQoIkIkIkSEoIMBAJkmG0ZNoyYmJx/7RosSvIgLdVQAugAAAAAA';
/** Groups of probabilities: how many sets, and of how many symbols. */
const GROUPS = [4, 13, 3, 2, 1, 4, 2, 11, 4, 4, 2, 4, 2, 2, 2, 2, 2, 2, 2, 2, 20, 2, 6, 2, 2, 2, 6, 2, 3, 2, 4, 2, 5, 2, 3, 2, 9, 2, 6, 2, 18, 2, 8, 8, 16, 3, 22, 3, 6, 2, 6, 2, 22, 2, 3, 2, 3, 4, 22, 16, 22, 2, 22, 2, 5, 2, 9, 2];

const { min, max, abs, floor, sign } = Math;
const clamp = (v: number, low: number, high: number): number => (v < low ? low : v > high ? high : v);
/** Divides by 2 ** `n`, rounding halves away from zero. The numbers can have more than 32 bits. */
const rounded = (v: number, n: number): number => sign(v) * floor(abs(v) / 2 ** n + 0.5);

// The ways a block's vectors are given: one vector, then pairs (first and second vector's way).
const NEAREST = 14, NEAR = 15, GLOBAL = 16, NEW = 17, PAIRS = 18, GLOBALS = 24, NEWS = 25;
const FIRST = [NEAREST, NEAR, NEAREST, NEW, NEAR, NEW, GLOBAL, NEW], SECOND = [NEAREST, NEAR, NEW, NEAREST, NEW, NEAR, GLOBAL, NEW];
const isNew = (mode: number): boolean => mode === NEW || mode === NEWS || (mode > 19 && mode < GLOBALS);
const PAIR_CONTEXT = [0, 1, 1, 1, 1, 1, 2, 3, 4, 4, 4, 4, 5, 6, 7];
/** Wedges: direction, then how far across and down (in 8ths). Numbers 4 to 7 depend on the block's shape. */
const WEDGES = [244, 344, 444, 544, 0, 0, 0, 0, 242, 246, 542, 546, 324, 364, 424, 464], TALL = [42, 44, 46, 144], WIDE = [124, 144, 164, 44], SQUARE = [42, 46, 124, 164];
const STRAIGHT = [2, 7, 21, 43, 57, 62], ODD = [1, 2, 6, 18, 37, 53, 60, 63], EVEN = [1, 4, 11, 27, 46, 58, 62, 63];

interface Tables {
	readonly start: Uint16Array;
	readonly places: number[];
	/** Six filters of 16 positions, 8 taps each: normal, smooth, sharp, straight, and the first two for narrow blocks. */
	readonly filters: Int16Array;
	readonly warps: Int16Array;
	/** How much of an inter block's edge comes from intra prediction, by distance. */
	readonly fade: Uint8Array;
	/** How much of a block stays itself next to a neighbor, by distance, for 2 to 32 pixels (from place size - 2). */
	readonly overlap: Uint8Array;
}
let tables: Tables | undefined;

/** What ./av1.ts gives: its helpers and what the frame's header said so far. */
export interface Start {
	readonly numbers: (lengths: string, bits: string) => Numbers;
	readonly group: (next: Numbers, c: Uint16Array, o: number, sets: number, n: number) => void;
	readonly near: (read: (bits: number) => number, low: number, high: number, k: number, ref: number) => number;
	readonly fail: () => never;
	readonly f: (bits: number) => number;
	/** Reads (or takes) the frame's size. */
	readonly size: (width?: number, height?: number) => void;
	readonly slots: (AV1Frame | undefined)[];
	readonly hint: number;
	readonly orderBits: number;
	/** Bits: 8 intra and inter mixed, 4 masks, 2 warping, 1 two filters; then 2 weights by distance, 1 vectors from other frames. */
	readonly tools: number;
	readonly orderTools: number;
	readonly resilient: number;
	readonly other: number;
	readonly integer: number;
	readonly idStep: number;
	readonly depth: number;
	readonly ssx: number;
	readonly ssy: number;
}

/** What a tile's reader needs from ./av1.ts. */
export interface TileTools {
	readonly sym: (o: number, n: number) => number;
	readonly bits: (n: number) => number;
	readonly predict: (k: number, x: number, y: number, haveL: boolean, haveA: boolean, farA: number, farL: number, mode: number, tw: number, th: number) => void;
	/** Which 4x4 blocks of the superblock are decoded, by plane. */
	readonly done: Uint8Array[];
	readonly sbMask: number;
	readonly planes: Uint16Array[];
	readonly strides: number[];
	readonly modes: Uint8Array;
	readonly sizes: Uint8Array;
	readonly r0: number;
	readonly r1: number;
	readonly c0: number;
	readonly c1: number;
}

type Features = (number | undefined)[];

export function startInter(o: Start) {
	const { f, fail, slots, hint, orderBits, tools, orderTools, resilient, integer, depth, ssx, ssy } = o;
	if (!tables) {
		const next = o.numbers(LENGTHS, BITS), places: number[] = [];
		let size = 0;
		for (let i = 0; i < GROUPS.length; i += 2) places.push(size), (size += GROUPS[i]! * (GROUPS[i + 1]! + 1));
		const start = new Uint16Array(size), filters = new Int16Array(768), warps = new Int16Array(1544);
		places.forEach((p, i) => o.group(next, start, p, GROUPS[i * 2]!, GROUPS[i * 2 + 1]!));
		for (let t = 0; t < 6; t++)
			for (let i = 0; i < 16; i++)
				for (let k = 0, q = (t * 16 + i) * 8; k < 8; k++, q++)
					if (t === 3) filters[q] = k === 3 ? 128 - i * 8 : k === 4 ? i * 8 : 0;
					else filters[q] = !i ? (k === 3 ? 128 : 0) : i < 9 ? next() * 2 + (i > 1 ? filters[q - 8]! : 0) : filters[(t * 16 + 16 - i) * 8 + 7 - k]!;
		for (let i = 0; i < 1544; i++) warps[i] = i < 776 ? next() + (i > 7 ? warps[i - 8]! : 0) : warps[1543 - i]!;
		warps.copyWithin(1536, 1528);
		const sums = (n: number): Uint8Array => {
			let v = 0;
			return Uint8Array.from({ length: n }, () => (v += next()));
		};
		tables = { start, places, filters, warps, fade: sums(128), overlap: sums(62) };
	}
	const { start, places, filters, warps, fade, overlap } = tables;

	/** How far one time is after another. Times wrap around. */
	const since = (a: number, b: number): number => {
		const m = orderBits && 1 << (orderBits - 1), d = a - b;
		return (d & (m - 1)) - (d & m);
	};

	// ---- The frame's header: which frames it is predicted from. 1 to 4 are usually earlier ones, 5 to 7 later ones. ----
	const from: number[] = [], short = orderBits && f(1);
	if (short) {
		const at = Array.from({ length: 8 }, (_, i) => since(slots[i]?.hint ?? 0, hint));
		(from[0] = f(3)), (from[3] = f(3));
		const used = new Set([from[0], from[3]]);
		const pick = (later: boolean, last: boolean): number => {
			let best = -1;
			for (let i = 0; i < 8; i++) if (!used.has(i) && at[i]! >= 0 === later && (best < 0 || (last ? at[i]! >= at[best]! : at[i]! < at[best]!))) best = i;
			used.add(best);
			return best;
		};
		from[6] = pick(true, true);
		from[4] = pick(true, false);
		from[5] = pick(true, false);
		for (const i of [1, 2, 4, 5, 6]) if ((from[i] ?? -1) < 0) from[i] = pick(false, true);
		for (let i = 0; i < 7; i++) if (from[i]! < 0) from[i] = at.indexOf(min(...at));
	}
	for (let i = 0; i < 7; i++) {
		if (!short) from[i] = f(3);
		f(o.idStep);
	}
	const frames = from.map((i) => slots[i] ?? fail());
	let sized = false;
	if (o.other && !resilient)
		for (const { picture } of frames)
			if (f(1)) {
				o.size(picture.width, picture.height);
				sized = true;
				break;
			}
	if (!sized) {
		o.size();
		if (f(1)) f(32);
	}
	const fine = integer ? 0 : f(1), filter = f(1) ? 4 : f(2), motions = f(1), useField = resilient || !(orderTools & 1) ? 0 : f(1);
	/** How far each frame is after this one. */
	const away = [0, ...frames.map((r) => since(r.hint, hint))];

	let pairs = 0, skipPair: number[] | undefined, warping = 0;
	const gm: number[][] = [], gmTypes: number[] = [0];
	/** The two sheared filters that make up a warp, if they can. */
	const shears: (number[] | undefined)[] = [];
	const divisor = (v: number): [number, number] => {
		let n = floor(Math.log2(abs(v)));
		if (2 ** n > abs(v)) n--;
		const e = abs(v) - 2 ** n, i = n > 8 ? floor(e / 2 ** (n - 8) + 0.5) : e * 2 ** (8 - n);
		return [n + 14, sign(v) * floor((4194304 + ((256 + i) >> 1)) / (256 + i))];
	};
	const shear = (p: number[]): number[] | undefined => {
		if (p[2]! <= 0) return;
		const [n, by] = divisor(p[2]!), cut = (v: number): number => rounded(clamp(v, -32768, 32767), 6) * 64;
		const a = cut(p[2]! - 65536), b = cut(p[3]!), c = cut(big(p[4]! * 65536, by, n)), d = cut(p[5]! - big(p[3]! * p[4]!, by, n) - 65536);
		return 4 * abs(a) + 7 * abs(b) < 65536 && 4 * abs(c) + 4 * abs(d) < 65536 ? [a, b, c, d] : undefined;
	};
	/** `v` times `by`, divided by 2 ** `n` and rounded: exact beyond 53 bits. */
	const big = (v: number, by: number, n: number): number => {
		if (abs(v) < 2 ** 38) return rounded(v * by, n);
		const p = BigInt(v) * BigInt(by), a = p < 0n ? -p : p, q = Number((a + ((1n << BigInt(n)) >> 1n)) >> BigInt(n));
		return p < 0n ? -q : q;
	};

	// ---- What is kept for each 4x4 pixels ----
	let ms = 0, rows = 0, cols = 0, modes!: Uint8Array;
	/** Two frames, two vectors (down, across), and bits: 1 masked, 2 plain average, 4 skip mode, 8 and up two filters, 128 segment as before. */
	let refs!: Int8Array, mvs!: Int16Array, info!: Uint8Array, before: Uint8Array | undefined, update = 1, temporal = 0;
	const scales: number[][] = [];
	/** Vectors of other frames where they pass this one, for each 8x8 pixels: down, across, and over how many frames. */
	let field!: Int16Array;

	/** Shortens (or stretches) a vector's part to another number of frames. */
	const project = (v: number, to: number, over: number): number => clamp(rounded(v * clamp(to, -31, 31) * floor(16384 / min(31, over)), 14), -16383, 16383);
	const trace = (src: number, way: number): number => {
		const s = frames[src - 1]!, w = cols >> 1, h = rows >> 1, motion = s.motion, toHere = away[src]!;
		if (!motion || s.rows !== rows || s.cols !== cols) return 0;
		if (abs(toHere) < 32)
			for (let y = 0, i = 0; y < h; y++)
				for (let x = 0; x < w; x++, i += 3) {
					const r = motion[i + 2]!, over = r && since(s.hint, s.hints[r - 1]!);
					if (over < 1 || over > 31) continue;
					const shift = (v: number): number => way * Math.trunc(project(v, toHere * way, over) / 64);
					const ty = y + shift(motion[i]!), tx = x + shift(motion[i + 1]!), by = y & ~7, bx = x & ~7;
					if (ty < by || ty >= min(h, by + 8) || tx < max(0, bx - 8) || tx >= min(w, bx + 16)) continue;
					const to = (ty * w + tx) * 3;
					(field[to] = motion[i]!), (field[to + 1] = motion[i + 1]!), (field[to + 2] = over);
				}
		return 1;
	};

	return {
		hints: frames.map((r) => r.hint),
		frames,
		gm,
		/** Adds this file's probabilities to a frame's that has none. */
		extend(c: Uint16Array, base: number): Uint16Array {
			if (c.length > base) return c;
			const all = new Uint16Array(base + start.length);
			all.set(c);
			all.set(start, base);
			return all;
		},
		/** The header's middle: pairs of frames, the pair that blocks without data use, warping. */
		readModes(): void {
			pairs = f(1);
			if (pairs && orderBits) {
				const hints = frames.map((r) => r.hint);
				const nearest = (test: (h: number) => boolean, later: number): number => {
					let best = -1;
					hints.forEach((h, i) => {
						if (test(h) && (best < 0 || since(h, hints[best]!) * later > 0)) best = i;
					});
					return best;
				};
				const a = nearest((h) => since(h, hint) < 0, 1);
				let b = nearest((h) => since(h, hint) > 0, -1);
				if (a >= 0 && b < 0) b = nearest((h) => since(h, hints[a]!) < 0, 1);
				if (a >= 0 && b >= 0 && f(1)) skipPair = [min(a, b) + 1, max(a, b) + 1];
			}
			warping = resilient || !(tools & 2) ? 0 : f(1);
		},
		/** The header's end: how the whole picture moves from each frame. */
		readMotion(known?: number[][]): void {
			for (let i = 1; i < 8; i++) {
				const g = (gm[i] = [0, 0, 65536, 0, 0, 65536]), type = (gmTypes[i] = f(1) ? (f(1) ? 2 : f(1) ? 1 : 3) : 0), old = known?.[i] ?? [...g];
				const read = (k: number): void => {
					const low = type < 2 && !fine ? 1 : 0, bits = k > 1 ? 12 : type < 2 ? 9 - low : 12, keep = k > 1 ? 15 : type < 2 ? 3 - low : 6, one = k % 3 === 2 ? 1 : 0;
					g[k] = o.near(f, -(1 << bits), 1 << bits, 3, (old[k]! >> (16 - keep)) - (one << keep)) * (1 << (16 - keep)) + one * 65536;
				};
				if (type > 1) {
					read(2), read(3);
					if (type > 2) read(4), read(5);
					else (g[4] = -g[3]!), (g[5] = g[2]!);
				}
				if (type) read(0), read(1);
				shears[i] = type > 1 ? shear(g) : undefined;
			}
		},
		allocate(stride: number, count: number, r: number, c: number, w: number, h: number, m: Uint8Array, segments: Uint8Array | undefined, updates: number, guess: number): void {
			(ms = stride), (rows = r), (cols = c), (modes = m), (before = segments), (update = updates), (temporal = guess);
			refs = new Int8Array(count * 2);
			mvs = new Int16Array(count * 4);
			info = new Uint8Array(count);
			for (let i = 1; i < 8; i++) {
				const p = frames[i - 1]!.picture;
				if (p.depth !== depth || p.subX !== ssx || p.subY !== ssy || 2 * w < p.width || 2 * h < p.height || w > 16 * p.width || h > 16 * p.height) fail();
				scales[i] = [floor((p.width * 16384 + (w >> 1)) / w), floor((p.height * 16384 + (h >> 1)) / h)];
			}
			field = new Int16Array(useField ? (cols >> 1) * (rows >> 1) * 3 : 0);
			if (!useField) return;
			const last = frames[0]!;
			if ((last.hints[6] ?? 0) !== frames[3]!.hint) trace(1, -1);
			let left = 1;
			for (const i of [5, 6]) if (away[i]! > 0) left -= trace(i, 1);
			if (away[7]! > 0 && left >= 0) left -= trace(7, 1);
			if (left >= 0) trace(2, -1);
		},
		/** The vectors later frames can use, for each 8x8 pixels: down, across, and the frame they point to. */
		motion(): Int16Array {
			const out = new Int16Array((cols >> 1) * (rows >> 1) * 3);
			for (let y = 1, i = 0; y < rows; y += 2)
				for (let x = 1; x < cols; x += 2, i += 3)
					for (let k = 0, m = y * ms + x; k < 2; k++) {
						const r = refs[m * 2 + k]!, v = mvs[m * 4 + k * 2]!, h = mvs[m * 4 + k * 2 + 1]!;
						if (r > 0 && away[r]! < 0 && abs(v) < 4096 && abs(h) < 4096) (out[i] = v), (out[i + 1] = h), (out[i + 2] = r);
					}
			return out;
		},
		/** How much stronger or weaker edges of the block at `m` are smoothed. */
		delta(m: number, deltas: number[]): number {
			const r = refs[m * 2]!, mode = modes[m]!;
			return deltas[r]! + (r ? deltas[mode < NEAREST || mode === GLOBAL || mode === GLOBALS ? 8 : 9]! : 0);
		},
		tile(t: TileTools, base: number) {
			const { sym, bits, sizes, planes, strides, r0, r1, c0, c1 } = t;
			const [Y_MODE, SEGMENT_AS_BEFORE, MV_JOINT, MV_CLASS, MV_CLASS0_FR, MV_FR, MV_CLASS0_HP, MV_HP, MV_SIGN, MV_CLASS0, MV_BIT, NEW_MV, ZERO_MV, REF_MV, DRL] = places.map((p) => p + base) as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
			const [IS_INTER, COMP_MODE, SKIP_MODE, COMP_REF, COMP_BWD, SINGLE_REF, COMPOUND_MODE, INTERP, MOTION, COMPOUND_IDX, COMP_GROUP, COMPOUND_TYPE, INTERINTRA, INTERINTRA_MODE, WEDGE, WEDGE_INTRA, OBMC, COMP_REF_TYPE, UNI_COMP] = places.slice(15).map((p) => p + base) as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
			const yes = (o: number): number => sym(o, 2);

			// The block, its neighbors' frames (0 none), and what was read about it.
			let r = 0, c = 0, m = 0, wl = 0, hl = 0, bw = 0, bh = 0, bs = 0, up = false, side = false, a0 = 0, a1 = 0, l0 = 0, l1 = 0, skipMode = 0, mode = 0, ref0 = 0, ref1 = 0;
			/** Whether the segment is as before. How the block moves: 0 as one, 1 blended with its neighbors, 2 warped. */
			let same = 0, motion = 0;
			/** How two predictions are mixed: 0 evenly, 1 by distance in time, 2 wedge, 3 by how much they differ, 4 intra faded in. */
			let mix = 0, wedge = 0, flip = 0, fadeMode = -1, filterY = 0, filterX = 0;
			const mv = new Int32Array(4);
			const inside = (y: number, x: number): boolean => y >= r0 && y < r1 && x >= c0 && x < c1;

			// ---- Which frames ----
			const counts = [0, 0, 0, 0, 0, 0, 0, 0];
			/** Reads a choice, by whether the neighbors use more of the frames `a` or of `b` (digits). */
			const choose = (at: number, sets: number, i: number, a: number, b: number): number => {
				const count = (n: number): number => (n ? counts[n % 10]! + count(floor(n / 10)) : 0);
				return yes(at + ((sign(count(a) - count(b)) + 1) * sets + i) * 3);
			};
			const later = (v: number): boolean => v > 4;
			const readFrames = (set: Features): void => {
				ref1 = -1;
				if (skipMode) return void ([ref0, ref1] = skipPair as [number, number]);
				if (set[5] !== undefined) return void (ref0 = set[5]);
				ref0 = 1;
				if (set[6] !== undefined || set[7] !== undefined) return;
				counts.fill(0);
				for (const v of [a0, a1, l0, l1]) if (v > 0) counts[v]!++;
				const aOne = a1 <= 0, lOne = l1 <= 0;
				let two = 0;
				if (pairs && min(bw, bh) > 1) {
					let ctx = 1;
					if (up && side) ctx = aOne && lOne ? +(later(a0) !== later(l0)) : aOne ? 2 + +(later(a0) || !a0) : lOne ? 2 + +(later(l0) || !l0) : 4;
					else if (up) ctx = aOne ? +later(a0) : 3;
					else if (side) ctx = lOne ? +later(l0) : 3;
					two = yes(COMP_MODE + ctx * 3);
				}
				if (two) {
					const aTwo = !aOne, lTwo = !lOne, aSame = aTwo && later(a0) === later(a1), lSame = lTwo && later(l0) === later(l1);
					let ctx = 2;
					if (a0 && l0) {
						const same = +(later(a0) === later(l0));
						if (!aTwo && !lTwo) ctx = 1 + 2 * same;
						else if (!aTwo || !lTwo) ctx = (aTwo ? aSame : lSame) ? 3 + same : 1;
						else ctx = !aSame && !lSame ? 0 : !aSame || !lSame ? 2 : 3 + +((a0 === 5) === (l0 === 5));
					} else if (up && side) ctx = aTwo ? 1 + 2 * +aSame : lTwo ? 1 + 2 * +lSame : 2;
					else if (aTwo) ctx = 4 * +aSame;
					else if (lTwo) ctx = 4 * +lSame;
					if (yes(COMP_REF_TYPE + ctx * 3)) {
						ref0 = choose(COMP_REF, 3, 0, 12, 34) ? 3 + choose(COMP_REF, 3, 2, 3, 4) : 1 + choose(COMP_REF, 3, 1, 1, 2);
						ref1 = choose(COMP_BWD, 2, 0, 56, 7) ? 7 : 5 + choose(COMP_BWD, 2, 1, 5, 6);
					} else if (choose(UNI_COMP, 3, 0, 1234, 567)) (ref0 = 5), (ref1 = 7);
					else ref1 = choose(UNI_COMP, 3, 1, 2, 34) ? 3 + choose(UNI_COMP, 3, 2, 3, 4) : 2;
				} else if (choose(SINGLE_REF, 6, 0, 1234, 567)) ref0 = choose(SINGLE_REF, 6, 1, 56, 7) ? 7 : 5 + choose(SINGLE_REF, 6, 5, 5, 6);
				else ref0 = choose(SINGLE_REF, 6, 2, 12, 34) ? 3 + choose(SINGLE_REF, 6, 4, 3, 4) : 1 + choose(SINGLE_REF, 6, 3, 1, 2);
			};

			// ---- Vectors used nearby: a list of likely ones, best first ----
			/** Fives: two vectors and how much counts for them. */
			const S = new Int32Array(60), G = new Int32Array(4);
			let n = 0, news = 0, found = 0, zeroContext = 0, newContext = 0, refContext = 0;
			const drl: number[] = [];
			const lower = (v: number): number => (fine ? v : integer ? sign(v) * ((abs(v) + 3) & ~7) : v & 1 ? v - sign(v) : v);
			/** Where the whole picture's motion takes the middle of this block. */
			const setGlobal = (ref: number, i: number): void => {
				const type = gmTypes[ref]!, g = gm[ref]!;
				let y = 0, x = 0;
				if (type === 1) (y = g[0]! >> 13), (x = g[1]! >> 13);
				else if (type) {
					const px = c * 4 + bw * 2 - 1, py = r * 4 + bh * 2 - 1, drop = fine ? 0 : 1;
					x = rounded((g[2]! - 65536) * px + g[3]! * py + g[0]!, 13 + drop) * (1 + drop);
					y = rounded(g[4]! * px + (g[5]! - 65536) * py + g[1]!, 13 + drop) * (1 + drop);
				}
				(G[i] = lower(y)), (G[i + 1] = lower(x));
			};
			const push = (y0: number, x0: number, y1: number, x1: number, weight: number): void => {
				let i = 0;
				for (; i < n; i++) {
					const q = i * 5;
					if (S[q] === y0 && S[q + 1] === x0 && S[q + 2] === y1 && S[q + 3] === x1) return void (S[q + 4]! += weight);
				}
				if (n < 8) (S[(i *= 5)] = y0), (S[i + 1] = x0), (S[i + 2] = y1), (S[i + 3] = x1), (S[i + 4] = weight), n++;
			};
			const add = (y: number, x: number, weight: number): void => {
				const p = y * ms + x, q = p * 4, e0 = refs[p * 2]!, e1 = refs[p * 2 + 1]!, how = modes[p]!, still = how === GLOBAL || how === GLOBALS;
				if (e0 < 1) return;
				const part = (list: number, i: number, ref: number): number => (still && gmTypes[ref]! > 1 && sizes[p]! & 7 && sizes[p]! >> 3 ? G[i]! : lower(mvs[q + list * 2 + (i & 1)]!));
				if (ref1 > 0) {
					if (e0 !== ref0 || e1 !== ref1) return;
					push(part(0, 0, ref0), part(0, 1, ref0), part(1, 2, ref1), part(1, 3, ref1), weight);
					if (isNew(how)) news++;
					found = 1;
				} else
					for (let i = 0; i < 2; i++)
						if ((i ? e1 : e0) === ref0) {
							push(part(i, 0, ref0), part(i, 1, ref0), 0, 0, weight);
							if (isNew(how)) news++;
							found = 1;
						}
			};
			const line = (dy: number, dx: number): number => {
				const row = dy < 0, log = row ? wl : hl, end = min(row ? min(bw, cols - c) : min(bh, rows - r), 16), far = dy + dx < -1;
				let y = r + dy, x = c + dx;
				if (dy < -1) (y += r & 1), (x += 1 - (c & 1));
				if (dx < -1) (y += 1 - (r & 1)), (x += c & 1);
				found = 0;
				for (let i = 0; i < end; ) {
					const cy = row ? y : y + i, cx = row ? x + i : x;
					if (!inside(cy, cx)) break;
					const s = sizes[cy * ms + cx]!, len = max(min(1 << log, 1 << (row ? s & 7 : s >> 3)), far ? 2 : 1, log > 3 ? 4 : 1);
					add(cy, cx, len * 2);
					i += len;
				}
				return found;
			};
			const point = (y: number, x: number): number => {
				found = 0;
				if (inside(y, x) && sizes[y * ms + x]! < 255) add(y, x, 4);
				return found;
			};
			/** A vector of another frame that passes here. */
			const pass = (dy: number, dx: number): void => {
				const y = (r + dy) | 1, x = (c + dx) | 1, first = !dy && !dx;
				if (!inside(y, x)) return;
				if (first) zeroContext = 1;
				const q = ((y >> 1) * (cols >> 1) + (x >> 1)) * 3, over = field[q + 2]!;
				if (!over) return;
				const part = (i: number, ref: number): number => lower(project(field[q + i]!, -away[ref]!, over));
				const v = [part(0, ref0), part(1, ref0), ref1 > 0 ? part(0, ref1) : 0, ref1 > 0 ? part(1, ref1) : 0] as [number, number, number, number];
				if (first) zeroContext = +v.some((v, i) => (i < 2 || ref1 > 0) && abs(v - G[i]!) >= 16);
				push(...v, 2);
			};
			const order = (from: number, to: number): void => {
				const list = Array.from({ length: max(0, to - from) }, (_, i) => S.slice((from + i) * 5, (from + i) * 5 + 5)).sort((x, y) => y[4]! - x[4]!);
				list.forEach((v, i) => S.set(v, (from + i) * 5));
			};
			const findVectors = (): void => {
				n = news = zeroContext = 0;
				G.fill(0);
				setGlobal(ref0, 0);
				if (ref1 > 0) setGlobal(ref1, 2);
				let above = line(-1, 0);
				let beside = line(0, -1);
				if (max(bw, bh) <= 16) above |= point(r - 1, c + bw);
				const close = above + beside, nearest = n, new1 = min(news, 1);
				for (let i = 0; i < n; i++) S[i * 5 + 4]! += 640;
				if (useField) {
					const sy = bh > 15 ? 4 : 2, sx = bw > 15 ? 4 : 2;
					for (let y = 0; y < min(bh, 16); y += sy) for (let x = 0; x < min(bw, 16); x += sx) pass(y, x);
					if (min(bw, bh) > 1 && max(bw, bh) < 16)
						for (const [y, x] of [[bh, -2], [bh, bw], [bh - 2, bw]] as const) if ((r & 15) + y < 16 && (c & 15) + x >= 0 && (c & 15) + x < 16) pass(y, x);
				}
				above |= point(r - 1, c - 1);
				above |= line(-3, 0);
				beside |= line(0, -3);
				if (bh > 1) above |= line(-5, 0);
				if (bw > 1) beside |= line(0, -5);
				const total = above + beside;
				order(0, nearest);
				order(nearest, n);
				if (n < 2) moreVectors();
				for (let i = 0; i < n; i++) {
					const w = S[i * 5 + 4]!, next = S[i * 5 + 9]!;
					drl[i] = i + 1 < n ? (w < 640 ? 2 : next < 640 ? 1 : 0) : 0;
				}
				const limits = [-(r * 32) - 128 - bh * 32, (rows - bh - r) * 32 + 128 + bh * 32, -(c * 32) - 128 - bw * 32, (cols - bw - c) * 32 + 128 + bw * 32] as const;
				for (let i = 0; i < n; i++) for (let k = 0; k < (ref1 > 0 ? 4 : 2); k++) S[i * 5 + k] = k & 1 ? clamp(S[i * 5 + k]!, limits[2], limits[3]) : clamp(S[i * 5 + k]!, limits[0], limits[1]);
				newContext = close > 1 ? 5 - new1 : close ? 3 - new1 : min(total, 1);
				refContext = close > 1 ? 5 : close ? 2 + total : total;
			};
			/** Vectors to other frames than this block's, turned around if those are on the other side in time. */
			const moreVectors = (): void => {
				const two = ref1 > 0, same: number[][][] = [[], []], differ: number[][][] = [[], []];
				const end = min(16, bw, bh, cols - c, rows - r);
				for (let pass = 0; pass < 2; pass++)
					for (let i = 0; i < end && n < 2; ) {
						const y = pass ? r + i : r - 1, x = pass ? c - 1 : c + i, p = y * ms + x;
						if (!inside(y, x)) break;
						for (let k = 0; k < 2; k++) {
							const e = refs[p * 2 + k]!, v = mvs[p * 4 + k * 2]!, h = mvs[p * 4 + k * 2 + 1]!;
							if (e < 1) continue;
							for (let list = 0; list < (two ? 2 : 1); list++) {
								const ref = list ? ref1 : ref0, by = away[e]! > 0 !== away[ref]! > 0 ? -1 : 1;
								if (!two) {
									let i = 0;
									while (i < n && (S[i * 5] !== v * by || S[i * 5 + 1] !== h * by)) i++;
									if (i === n) push(v * by, h * by, 0, 0, 2);
								} else if (e === ref && same[list]!.length < 2) same[list]!.push([v, h]);
								else if (differ[list]!.length < 2) differ[list]!.push([v * by, h * by]);
							}
						}
						i += 1 << (pass ? sizes[p]! >> 3 : sizes[p]! & 7);
					}
				if (two) {
					const [a, b] = [0, 1].map((k) => [...same[k]!, ...differ[k]!, [G[k * 2]!, G[k * 2 + 1]!], [G[k * 2]!, G[k * 2 + 1]!]]) as [number[][], number[][]];
					const pair = (i: number): number[] => [...a[i]!, ...b[i]!];
					const add = (i: number): void => (S.set([...pair(i), 2], n * 5), void n++);
					if (n) add(pair(0).every((v, i) => v === S[i]) ? 1 : 0);
					else add(0), add(1);
				} else for (let i = n; i < 2; i++) S.set([G[0]!, G[1]!, 0, 0, 0], i * 5);
			};
			const readPart = (k: number): number => {
				const minus = yes(MV_SIGN + k * 3), kind = sym(MV_CLASS + k * 12, 11);
				let v = 0;
				if (kind) for (let i = 0; i < kind; i++) v |= yes(MV_BIT + (k * 10 + i) * 3) << i;
				else v = yes(MV_CLASS0 + k * 3);
				const quarter = integer ? 3 : sym(kind ? MV_FR + k * 5 : MV_CLASS0_FR + (k * 2 + v) * 5, 4);
				v = v * 8 + quarter * 2 + (fine ? yes((kind ? MV_HP : MV_CLASS0_HP) + k * 3) : 1) + 1 + (kind && 2 << (kind + 2));
				return minus ? -v : v;
			};

			// ---- Warping: the motion that fits the neighbors' vectors best ----
			const samples: number[][] = [];
			let local: number[] | undefined, localShear: number[] | undefined;
			const findSamples = (): void => {
				samples.length = 0;
				let seen = 0, good = 0, corner = true, right = true;
				const sample = (dy: number, dx: number): void => {
					const y = r + dy, x = c + dx, p = y * ms + x;
					if (seen > 7 || !inside(y, x) || sizes[p]! > 254 || refs[p * 2] !== ref0 || refs[p * 2 + 1] !== -1) return;
					const s = sizes[p]!, w = 1 << (s & 7), h = 1 << (s >> 3), v = mvs[p * 4]!, u = mvs[p * 4 + 1]!;
					const my = ((y & -h) * 4 + h * 2 - 1) * 8, mx = ((x & -w) * 4 + w * 2 - 1) * 8;
					const fits = abs(v - mv[0]!) + abs(u - mv[1]!) <= clamp(max(bw, bh) * 4, 16, 112);
					if (!fits && seen++) return;
					if (fits) seen++;
					samples[good] = [my, mx, my + v, mx + u];
					if (fits) good++;
				};
				if (up) {
					const w = 1 << (sizes[m - ms]! & 7);
					if (bw <= w) {
						const off = c & (w - 1);
						if (off) corner = false;
						if (w - off > bw) right = false;
						sample(-1, 0);
					} else for (let i = 0; i < min(bw, cols - c); i += min(bw, 1 << (sizes[m - ms + i]! & 7))) sample(-1, i);
				}
				if (side) {
					const h = 1 << (sizes[m - 1]! >> 3);
					if (bh <= h) {
						if (r & (h - 1)) corner = false;
						sample(0, -1);
					} else for (let i = 0; i < min(bh, rows - r); i += min(bh, 1 << (sizes[m - 1 + i * ms]! >> 3))) sample(i, -1);
				}
				if (corner) sample(-1, -1);
				if (right && max(bw, bh) <= 16) sample(-1, bw);
				samples.length = good || min(seen, 1);
			};
			const fitWarp = (): void => {
				let a = 0, b = 0, d = 0, x0 = 0, x1 = 0, y0 = 0, y1 = 0;
				const my = r * 4 + bh * 2 - 1, mx = c * 4 + bw * 2 - 1, by = (p: number, q: number): number => ((p * q) >> 2) + p + q;
				for (const s of samples) {
					const sy = s[0]! - my * 8, sx = s[1]! - mx * 8, dy = s[2]! - my * 8 - mv[0]!, dx = s[3]! - mx * 8 - mv[1]!;
					if (abs(sx - dx) > 255 || abs(sy - dy) > 255) continue;
					(a += by(sx, sx) + 8), (b += by(sx, sy) + 4), (d += by(sy, sy) + 8);
					(x0 += by(sx, dx) + 8), (x1 += by(sy, dx) + 4), (y0 += by(sx, dy) + 4), (y1 += by(sy, dy) + 8);
				}
				local = localShear = undefined;
				const det = a * d - b * b;
				if (!det) return;
				let [shift, factor] = divisor(det);
				shift -= 16;
				if (shift < 0) (factor *= 2 ** -shift), (shift = 0);
				const part = (v: number, one: number): number => clamp(big(v, factor, shift), one - 8191, one + 8191);
				const p2 = part(d * x0 - b * x1, 65536), p3 = part(a * x1 - b * x0, 0), p4 = part(d * y0 - b * y1, 0), p5 = part(a * y1 - b * y0, 65536);
				const near = (v: number): number => clamp(v, -8388608, 8388607);
				local = [near(mv[1]! * 8192 - (mx * (p2 - 65536) + my * p3)), near(mv[0]! * 8192 - (mx * p4 + my * (p5 - 65536))), p2, p3, p4, p5];
				localShear = shear(local);
			};

			// ---- Prediction ----
			const P = [new Int32Array(16384), new Int32Array(16384)], mid = new Int32Array(128 * 272), pad = new Uint16Array(280 * 280);
			let mask: Uint8Array = new Uint8Array(0);
			const made = new Uint8Array(16384), round0 = depth > 11 ? 5 : 3, top = (1 << depth) - 1;
			let src!: Uint16Array, at = 0, stride = 0;
			/** Finds pixels of another frame. Outside it, its edge goes on. */
			const fetch = (ref: number, k: number, x: number, y: number, w: number, h: number): void => {
				const { planes, strides, width, height } = frames[ref - 1]!.picture, d = planes[k]!, S = strides[k]!, lastX = ((width + (k && ssx)) >> (k && ssx)) - 1, lastY = ((height + (k && ssy)) >> (k && ssy)) - 1;
				if (x >= 0 && y >= 0 && x + w <= lastX + 1 && y + h <= lastY + 1) return void ((src = d), (at = y * S + x), (stride = S));
				(src = pad), (at = 0), (stride = w);
				for (let i = 0, q = 0; i < h; i++) for (let j = 0, e = clamp(y + i, 0, lastY) * S; j < w; j++) pad[q++] = d[e + clamp(x + j, 0, lastX)]!;
			};
			/** Predicts `w` x `h` samples of plane `k` at (x, y) from where the vector points. */
			const move = (out: Int32Array, ref: number, k: number, x: number, y: number, vy: number, vx: number, w: number, h: number, filters2: number, two: boolean): void => {
				const [scaleX, scaleY] = scales[ref] as [number, number], round1 = two ? 7 : 14 - round0;
				const ox = x * 16 + ((2 * vx) >> (k && ssx)), oy = y * 16 + ((2 * vy) >> (k && ssy));
				const even = scaleX === 16384 && scaleY === 16384;
				const pick = (kind: number, size: number): number => (size > 4 || kind === 3 ? kind : kind === 1 ? 5 : 4) * 128;
				const fx = pick(filters2 >> 2, w), fy = pick(filters2 & 3, h);
				if (even) {
					const px = ox & 15, py = oy & 15, wide = px ? 7 : 0, high = py ? 7 : 0, tall = h + high;
					fetch(ref, k, (ox >> 4) - (px && 3), (oy >> 4) - (py && 3), w + wide, tall);
					if (!px && !py) {
						const by = two ? 14 - round0 - round1 : 0;
						for (let i = 0, q = 0; i < h; i++, at += stride) for (let j = 0; j < w; j++) out[q++] = src[at + j]! << by;
						return;
					}
					const to = py ? mid : out;
					if (px) {
						const e = fx + px * 8, t0 = filters[e]!, t1 = filters[e + 1]!, t2 = filters[e + 2]!, t3 = filters[e + 3]!, t4 = filters[e + 4]!, t5 = filters[e + 5]!, t6 = filters[e + 6]!, t7 = filters[e + 7]!;
						const half = 1 << (round0 - 1), more = 7 - round1, s = src;
						for (let i = 0, q = 0; i < tall; i++, at += stride)
							for (let j = 0, z = at; j < w; j++, z++) {
								const v = (t0 * s[z]! + t1 * s[z + 1]! + t2 * s[z + 2]! + t3 * s[z + 3]! + t4 * s[z + 4]! + t5 * s[z + 5]! + t6 * s[z + 6]! + t7 * s[z + 7]! + half) >> round0;
								to[q++] = py || !more ? v : (v + (1 << (-more - 1))) >> -more;
							}
					} else for (let i = 0, q = 0; i < tall; i++, at += stride) for (let j = 0; j < w; j++) to[q++] = src[at + j]! << (7 - round0);
					if (py) {
						const e = fy + py * 8, t0 = filters[e]!, t1 = filters[e + 1]!, t2 = filters[e + 2]!, t3 = filters[e + 3]!, t4 = filters[e + 4]!, t5 = filters[e + 5]!, t6 = filters[e + 6]!, t7 = filters[e + 7]!, half = 1 << (round1 - 1), s = mid;
						for (let q = 0, end = w * h, w2 = 2 * w, w3 = 3 * w, w4 = 4 * w, w5 = 5 * w, w6 = 6 * w, w7 = 7 * w; q < end; q++)
							out[q] = (t0 * s[q]! + t1 * s[q + w]! + t2 * s[q + w2]! + t3 * s[q + w3]! + t4 * s[q + w4]! + t5 * s[q + w5]! + t6 * s[q + w6]! + t7 * s[q + w7]! + half) >> round1;
					}
					return;
				}
				// From a frame of another size, positions are in 1/1024 samples.
				const place = (v: number, scale: number): number => rounded((v + 8) * scale - 131072, 8) + 32, stepX = (scaleX + 8) >> 4, stepY = (scaleY + 8) >> 4;
				const sx = place(ox, scaleX), sy = place(oy, scaleY), tall = (((h - 1) * stepY + 1023) >> 10) + 8, ex = sx & 1023, ey = sy & 1023;
				fetch(ref, k, (sx >> 10) - 3, (sy >> 10) - 3, ((ex + (w - 1) * stepX) >> 10) + 8, tall + 1);
				for (let i = 0, q = 0; i <= tall; i++, at += stride)
					for (let j = 0, p = ex; j < w; j++, p += stepX) {
						let v = 0;
						for (let t = 0, e = fx + ((p >> 6) & 15) * 8, z = at + (p >> 10); t < 8; t++) v += filters[e + t]! * src[z + t]!;
						mid[q++] = (v + (1 << (round0 - 1))) >> round0;
					}
				for (let i = 0, q = 0, p = ey; i < h; i++, p += stepY)
					for (let j = 0, z = (p >> 10) * w; j < w; j++, z++) {
						let v = 0;
						for (let t = 0, e = fy + ((p >> 6) & 15) * 8; t < 8; t++) v += filters[e + t]! * mid[z + t * w]!;
						out[q++] = (v + (1 << (round1 - 1))) >> round1;
					}
			};
			const warp = (out: Int32Array, ref: number, k: number, x: number, y: number, w: number, h: number, p: number[], [a, b, g, d]: number[], two: boolean): void => {
				const sx = k && ssx, sy = k && ssy, round1 = two ? 7 : 14 - round0;
				for (let i = 0; i < h; i += 8)
					for (let j = 0; j < w; j += 8) {
						const px = (x + j + 4) << sx, py = (y + i + 4) << sy;
						const dx = floor((p[2]! * px + p[3]! * py + p[0]!) / (1 << sx)), dy = floor((p[4]! * px + p[5]! * py + p[1]!) / (1 << sy)), ix = floor(dx / 65536), iy = floor(dy / 65536), fx = dx - ix * 65536, fy = dy - iy * 65536;
						fetch(ref, k, ix - 7, iy - 7, 15, 15);
						for (let q = 0; q < 120; q++) {
							const z = at + (q >> 3) * stride + (q & 7), e = (((fx + a! * ((q & 7) - 4) + b! * ((q >> 3) - 7) + 512) >> 10) + 64) * 8;
							let v = 0;
							for (let t = 0; t < 8; t++) v += warps[e + t]! * src[z + t]!;
							mid[q] = (v + (1 << (round0 - 1))) >> round0;
						}
						for (let q = 0; q < 64; q++) {
							const e = (((fy + g! * ((q & 7) - 4) + d! * ((q >> 3) - 4) + 512) >> 10) + 64) * 8;
							let v = 0;
							for (let t = 0; t < 8; t++) v += warps[e + t]! * mid[q + t * 8]!;
							out[(i + (q >> 3)) * w + j + (q & 7)] = (v + (1 << (round1 - 1))) >> round1;
						}
					}
			};
			const wedgeMask = (): Uint8Array =>
				(wedges[(bs * 2 + flip) * 16 + wedge] ??= (() => {
					const w = bw * 4, h = bh * 4, [dir, ax, ay] = String(WEDGES[wedge] || (h > w ? TALL : h < w ? WIDE : SQUARE)[wedge - 4]!).padStart(3, '0').split('').map(Number) as [number, number, number];
					const slope = (i: number, j: number): number => {
						const q = j - 16 + ((i + 1) >> 1) - 28;
						return q < 0 ? 0 : ((i & 1 ? ODD : EVEN)[q] ?? 64);
					};
					const straight = (j: number): number => (j < 29 ? 0 : (STRAIGHT[j - 29] ?? 64));
					const master = (i: number, j: number): number => (dir < 1 ? straight(i) : dir < 2 ? straight(j) : dir < 3 ? slope(j, i) : dir < 4 ? slope(i, j) : dir < 5 ? 64 - slope(i, 63 - j) : 64 - slope(j, 63 - i));
					const x0 = 32 - ((ax * w) >> 3), y0 = 32 - ((ay * h) >> 3);
					let sum = 0;
					for (let i = 0; i < w; i++) sum += master(y0, x0 + i);
					for (let i = 1; i < h; i++) sum += master(y0 + i, x0);
					const turn = +(floor((sum + ((w + h - 1) >> 1)) / (w + h - 1)) < 32) !== flip;
					return Uint8Array.from({ length: w * h }, (_, i) => {
						const v = master(y0 + floor(i / w), x0 + (i % w));
						return turn ? 64 - v : v;
					});
				})());
			/** Predicts part of a plane with the vectors of the block at `cm`. */
			const predictPart = (k: number, x: number, y: number, w: number, h: number, cm: number): void => {
				const two = refs[cm * 2 + 1]! > 0, d = planes[k]!, DS = strides[k]!, sx = k && ssx, sy = k && ssy, post = two ? 7 - round0 : 0;
				for (let i = 0; i <= +two; i++) {
					const ref = refs[cm * 2 + i]!, whole = mode === GLOBAL || mode === GLOBALS ? shears[ref] : undefined, large = min(w, h) > 7 && !integer;
					if (large && motion > 1 && localShear) warp(P[i]!, ref, k, x, y, w, h, local!, localShear, two);
					else if (large && whole && scales[ref]!.every((v) => v === 16384)) warp(P[i]!, ref, k, x, y, w, h, gm[ref]!, whole, two);
					else move(P[i]!, ref, k, x, y, mvs[cm * 4 + i * 2]!, mvs[cm * 4 + i * 2 + 1]!, w, h, (info[cm]! >> 3) & 15, two);
				}
				const [A, B] = P as [Int32Array, Int32Array];
				let start = y * DS + x, q = 0;
				if (!two && fadeMode < 0) {
					for (let i = 0; i < h; i++, start += DS)
						for (let j = 0; j < w; j++) {
							const v = A[q++]!;
							d[start + j] = v < 0 ? 0 : v > top ? top : v;
						}
				} else if (mix < 2) {
					let fa = 1, fb = 1, shift = 1 + post;
					if (mix) {
						const d0 = min(31, abs(away[ref1]!)), d1 = min(31, abs(away[ref0]!)), near = d0 <= d1;
						let i = 3;
						if (d0 && d1) for (i = 0; i < 3; i++) {
							const p = near ? 3 + i * 2 : 2, q = near ? 2 : 3 + i * 2;
							if (near ? d0 * p > d1 * q : d0 * p < d1 * q) break;
						}
						const big = [9, 11, 12, 13][i]!;
						(fa = near ? 16 - big : big), (fb = 16 - fa), (shift = 4 + post);
					}
					const half = 1 << (shift - 1);
					for (let i = 0; i < h; i++, start += DS)
						for (let j = 0; j < w; j++, q++) {
							const v = (fa * A[q]! + fb * B[q]! + half) >> shift;
							d[start + j] = v < 0 ? 0 : v > top ? top : v;
						}
				} else {
					if (mix === 2) mask = wedgeMask();
					else if (mix > 3) {
						const by = 128 / max(w, h);
						mask = made;
						for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) made[i * w + j] = fadeMode ? fade[(fadeMode < 2 ? i : fadeMode < 3 ? j : min(i, j)) * by]! : 32;
					} else if (!k) {
						const shift = depth - 8 + post;
						mask = made;
						for (let i = 0; i < w * h; i++) {
							const v = min(64, 38 + (((abs(A[i]! - B[i]!) + ((1 << shift) >> 1)) >> shift) >> 4));
							made[i] = flip ? 64 - v : v;
						}
					}
					const small = mix < 4 ? sx : 0, short = mix < 4 ? sy : 0, W = mix < 4 ? bw * 4 : w, shift = 6 + post, half = 1 << (shift - 1);
					for (let i = 0; i < h; i++, start += DS)
						for (let j = 0; j < w; j++, q++) {
							const e = (i << short) * W + (j << small);
							let v = mask[e]!;
							if (small) v = short ? (v + mask[e + 1]! + mask[e + W]! + mask[e + W + 1]! + 2) >> 2 : (v + mask[e + 1]! + 1) >> 1;
							v = fadeMode < 0 ? (v * A[q]! + (64 - v) * B[q]! + half) >> shift : (v * d[start + j]! + (64 - v) * clamp(A[q]!, 0, top) + 32) >> 6;
							d[start + j] = clamp(v, 0, top);
						}
				}
				if (motion !== 1) return;
				// Near its edges, blended with what the neighbors' vectors predict.
				const blend = (row: boolean): void => {
					const log = row ? wl : hl, end = row ? min(cols, c + bw) : min(rows, r + bh);
					for (let count = 0, p = row ? c : r; count < min(4, log) && p < end; ) {
						const cm = row ? (r - 1) * ms + (p | 1) : (p | 1) * ms + c - 1, s = sizes[cm]!, step = clamp(1 << (row ? s & 7 : s >> 3), 2, 16);
						if (refs[cm * 2]! > 0) {
							count++;
							const pw = row ? min(w, (step * 4) >> sx) : min(w >> 1, 32 >> sx), ph = row ? min(h >> 1, 32 >> sy) : min(h, (step * 4) >> sy);
							const px = ((row ? p : c) * 4) >> sx, py = ((row ? r : p) * 4) >> sy, weights = (row ? ph : pw) - 2;
							move(A, refs[cm * 2]!, k, px, py, mvs[cm * 4]!, mvs[cm * 4 + 1]!, pw, ph, (info[cm]! >> 3) & 15, false);
							for (let i = 0, q = 0, z = py * DS + px; i < ph; i++, z += DS)
								for (let j = 0; j < pw; j++) {
									const v = overlap[weights + (row ? i : j)]!;
									d[z + j] = (v * d[z + j]! + (64 - v) * clamp(A[q++]!, 0, top) + 32) >> 6;
								}
						}
						p += step;
					}
				};
				if (up && (min(w, h) > 4 || max(w, h) > 8)) blend(true);
				if (side) blend(false);
			};

			return {
				/** Starts a block. */
				begin(row: number, col: number, w: number, h: number, size: number): void {
					(r = row), (c = col), (wl = w), (hl = h), (bw = 1 << w), (bh = 1 << h), (bs = size), (m = r * ms + c), (up = r > r0), (side = c > c0);
					a0 = up ? refs[(m - ms) * 2]! : 0;
					a1 = up ? refs[(m - ms) * 2 + 1]! : -1;
					l0 = side ? refs[(m - 1) * 2]! : 0;
					l1 = side ? refs[(m - 1) * 2 + 1]! : -1;
					same = skipMode = 0;
				},
				/** Reads the segment, unless it is as in the frame before. */
				segment(first: boolean, skip: number, read: () => number): number {
					let v = before ? 7 : 0;
					if (before) for (let y = 0; y < min(bh, rows - r); y++) for (let x = 0; x < min(bw, cols - c); x++) v = min(v, before[m + y * ms + x]!);
					if (!update) return v;
					if (temporal && (first || !skip)) same = yes(SEGMENT_AS_BEFORE + ((up ? info[m - ms]! >> 7 : 0) + (side ? info[m - 1]! >> 7 : 0)) * 3);
					return same ? v : read();
				},
				/** Whether the block has no data at all: predicted from the usual pair of frames. */
				readSkip(set: Features): number {
					if (skipPair && min(bw, bh) > 1 && set[5] === undefined && set[6] === undefined && set[7] === undefined) skipMode = yes(SKIP_MODE + ((up ? (info[m - ms]! >> 2) & 1 : 0) + (side ? (info[m - 1]! >> 2) & 1 : 0)) * 3);
					return skipMode;
				},
				/** Whether the block is predicted from other frames. */
				isInter(set: Features): number {
					let v: number;
					if (skipMode) v = 1;
					else if (set[5] !== undefined) v = +(set[5] > 0);
					else if (set[7] !== undefined) v = 1;
					else v = yes(IS_INTER + (up && side ? (!a0 && !l0 ? 3 : +(!a0 || !l0)) : up || side ? 2 * +!(up ? a0 : l0) : 0) * 3);
					if (!v)
						for (let y = 0; y < bh; y++) {
							const p = m + y * ms;
							refs.fill(0, p * 2, (p + bw) * 2);
							info.fill(same << 7, p, p + bw);
						}
					return v;
				},
				intraMode: (): number => sym(Y_MODE + min(3, bs > 15 ? (bs - 16) >> 1 : floor(bs / 3)) * 14, 13),
				/** Reads how the block is predicted: its mode. */
				read(set: Features): number {
					readFrames(set);
					const two = ref1 > 0;
					findVectors();
					if (skipMode) mode = PAIRS;
					else if (set[6] !== undefined || set[7] !== undefined) mode = GLOBAL;
					else if (two) mode = PAIRS + sym(COMPOUND_MODE + PAIR_CONTEXT[(refContext >> 1) * 5 + min(newContext, 4)]! * 9, 8);
					else mode = !yes(NEW_MV + newContext * 3) ? NEW : !yes(ZERO_MV + zeroContext * 3) ? GLOBAL : yes(REF_MV + refContext * 3) ? NEAR : NEAREST;
					const ways = two ? [FIRST[mode - PAIRS]!, SECOND[mode - PAIRS]!] : [mode], near = ways.includes(NEAR);
					let index = +near;
					if (near || mode === NEW || mode === NEWS)
						for (let i = index, end = i + 2; i < end && n > i + 1; i++) {
							if (!yes(DRL + drl[i]! * 3)) break;
							index = i + 1;
						}
					ways.forEach((way, i) => {
						const at = (way === NEAREST || (way === NEW && n < 2) ? 0 : index) * 5 + i * 2;
						let y = way === GLOBAL ? G[i * 2]! : S[at]!, x = way === GLOBAL ? G[i * 2 + 1]! : S[at + 1]!;
						if (way === NEW) {
							const joint = sym(MV_JOINT, 4);
							if (joint > 1) y += readPart(0);
							if (joint & 1) x += readPart(1);
						}
						(mv[i * 2] = y), (mv[i * 2 + 1] = x);
					});

					// Intra prediction faded in.
					(fadeMode = -1), (motion = mix = 0);
					const large = min(bw, bh) > 1;
					if (tools & 8 && !skipMode && !two && bs > 2 && bs < 10) {
						const g = floor(bs / 3) - 1;
						if (yes(INTERINTRA + g * 3)) {
							fadeMode = sym(INTERINTRA_MODE + g * 5, 4);
							(ref1 = 0), (mix = 4), (flip = 0);
							if (yes(WEDGE_INTRA + bs * 3)) (mix = 2), (wedge = sym(WEDGE + bs * 17, 16));
						}
					}

					// How the block moves.
					if (motions && large && !skipMode && ref1 < 0 && !(!integer && mode === GLOBAL && gmTypes[ref0]! > 1)) {
						let beside = false;
						if (up) for (let x = c; x < min(cols, c + bw); x += 2) if (refs[((r - 1) * ms + (x | 1)) * 2]! > 0) beside = true;
						if (side) for (let y = r; y < min(rows, r + bh); y += 2) if (refs[((y | 1) * ms + c - 1) * 2]! > 0) beside = true;
						if (beside) {
							findSamples();
							if (integer || !samples.length || !warping || scales[ref0]!.some((v) => v !== 16384)) motion = yes(OBMC + bs * 3);
							else motion = sym(MOTION + bs * 4, 3);
							if (motion > 1) fitWarp();
						}
					}

					// How two predictions are mixed.
					let masked = 0, average = 1;
					if (two && !skipMode) {
						const around = (bit: number, alone: number): number => {
							let v = 0;
							if (up) v += a1 > 0 ? (info[m - ms]! >> bit) & 1 : a0 === 7 ? alone : 0;
							if (side) v += l1 > 0 ? (info[m - 1]! >> bit) & 1 : l0 === 7 ? alone : 0;
							return v;
						};
						if (tools & 4) masked = yes(COMP_GROUP + min(5, around(0, 3)) * 3);
						if (masked) {
							mix = (bs > 2 && bs < 10) || bs === 18 || bs === 19 ? 2 + yes(COMPOUND_TYPE + bs * 3) : 3;
							if (mix < 3) wedge = sym(WEDGE + bs * 17, 16);
							flip = bits(1);
						} else if (orderTools & 2) {
							average = yes(COMPOUND_IDX + ((abs(away[ref0]!) === abs(away[ref1]!) ? 3 : 0) + around(1, 1)) * 3);
							mix = 1 - average;
						}
					}

					// Filters: down, then across.
					filterY = filterX = filter & 3;
					if (filter > 3) {
						const one = mode === GLOBAL || mode === GLOBALS, needed = !(skipMode || motion > 1) && !(large && one && gmTypes[ref0] !== 1 && !(two && gmTypes[ref1] === 1));
						const read = (dir: number): number => {
							if (!needed) return 0;
							const kind = (at: number, r0: number, r1: number): number => (r0 === ref0 || r1 === ref0 ? (info[at]! >> (3 + dir * 2)) & 3 : 3);
							const a = up ? kind(m - ms, a0, a1) : 3, l = side ? kind(m - 1, l0, l1) : 3;
							return sym(INTERP + ((dir * 2 + +two) * 4 + (l === a ? l : l === 3 ? a : a === 3 ? l : 3)) * 4, 3);
						};
						filterY = read(0);
						filterX = tools & 1 ? read(1) : filterY;
					}
					const all = masked | (average << 1) | (skipMode << 2) | (filterY << 3) | (filterX << 5) | (same << 7);
					for (let y = 0; y < bh; y++)
						for (let x = 0, p = m + y * ms; x < bw; x++, p++) {
							(refs[p * 2] = ref0), (refs[p * 2 + 1] = ref1), (info[p] = all);
							for (let i = 0; i < 4; i++) mvs[p * 4 + i] = mv[i]!;
						}
					return mode;
				},
				/** Predicts the block's samples. */
				predict(color: boolean): void {
					for (let k = 0; k < (color ? 3 : 1); k++) {
						const sx = k && ssx, sy = k && ssy, tw = max(wl - sx, 0), th = max(hl - sy, 0), x = (c >> sx) * 4, y = (r >> sy) * 4, w = 4 << tw, h = 4 << th;
						if (fadeMode >= 0) {
							const D = t.done[k]!, q = ((r & t.sbMask) >> sy) * 35 + ((c & t.sbMask) >> sx) + 36;
							t.predict(k, x, y, side, up, D[q - 35 + (1 << tw)]!, D[q + 35 * (1 << th) - 1]!, [0, 1, 2, 9][fadeMode]!, tw, th);
						}
						// The color of blocks narrower than 8 pixels is made of up to four blocks' vectors.
						const cr = sy && !hl ? r - 1 : r, cc = sx && !wl ? c - 1 : c;
						let all = true;
						for (let i = cr; i <= r; i++) for (let j = cc; j <= c; j++) if (refs[(i * ms + j) * 2]! < 1) all = false;
						if (!all || (cr === r && cc === c)) predictPart(k, x, y, w, h, m);
						else {
							const pw = cc < c ? 2 : w, ph = cr < r ? 2 : h;
							for (let i = cr; i <= r; i++) for (let j = cc; j <= c; j++) predictPart(k, x + (j - cc) * pw, y + (i - cr) * ph, pw, ph, i * ms + j);
						}
					}
				},
			};
		},
	};
}
const wedges: Uint8Array[] = [];
export type InterFrame = ReturnType<typeof startInter>;
