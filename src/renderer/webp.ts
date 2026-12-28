// WebP decoding without a browser's image decoder: lossy (VP8 key frames, RFC 6386), lossless and alpha. ./image.ts
// imports this file when it meets a WebP image. Of an animation it decodes the first frame.
import type { TextureData } from '../core/index.ts';

const fail = (why = 'the WebP image is damaged'): never => {
	throw new Error(`ather3d: ${why}`);
};
const table = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const clip = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

/** Decodes a WebP file to 8-bit RGBA (sRGB, not premultiplied, row 0 at the top). */
export function decodeWebP(file: Uint8Array): TextureData {
	const u32 = (p: number): number => (file[p]! | (file[p + 1]! << 8) | (file[p + 2]! << 16) | (file[p + 3]! << 24)) >>> 0;
	let alpha: Uint8Array | undefined;
	const image = (width: number, height: number, data: Uint8Array): TextureData => ({ width, height, format: 'rgba8unorm-srgb', data, generateMipmaps: true });
	for (let p = 12; p + 8 <= file.length; ) {
		const name = String.fromCharCode(...file.subarray(p, p + 4)), size = u32(p + 4);
		const body = file.subarray(p + 8, p + 8 + size);
		if (name === 'VP8L') {
			if (body[0] !== 0x2f) fail();
			const r = bitReader(body, 8);
			const width = r.read(14) + 1, height = r.read(14) + 1;
			r.read(4);
			const px = lossless(r, width, height);
			const out = new Uint8Array(width * height * 4);
			for (let i = 0; i < px.length; i++) (out[i * 4] = px[i]! >> 16), (out[i * 4 + 1] = px[i]! >> 8), (out[i * 4 + 2] = px[i]!), (out[i * 4 + 3] = px[i]! >>> 24);
			return image(width, height, out);
		}
		if (name === 'VP8 ') {
			const [width, height, data] = lossy(body);
			if (alpha) {
				const a = alphaOf(alpha, width, height);
				for (let i = 0; i < a.length; i++) data[i * 4 + 3] = a[i]!;
			}
			return image(width, height, data);
		}
		if (name === 'ALPH') alpha = body;
		// An animation's frame holds the same chunks after its position.
		p += name === 'ANMF' ? 24 : 8 + size + (size & 1);
	}
	return fail();
}

/** The alpha of a lossy image: raw or lossless, less what its neighbors predict. */
function alphaOf(b: Uint8Array, w: number, h: number): Uint8Array {
	const filter = (b[0]! >> 2) & 3;
	const a = b[0]! & 3 ? Uint8Array.from(lossless(bitReader(b, 8), w, h), (v) => v >> 8) : b.slice(1, 1 + w * h);
	if (a.length < w * h) fail();
	if (filter)
		for (let i = 0; i < a.length; i++) {
			const x = i % w, left = x ? a[i - 1]! : 0, up = i >= w ? a[i - w]! : 0;
			a[i]! += i < w ? left : !x || filter === 2 ? up : filter === 1 ? left : clip(left + up - a[i - w - 1]!);
		}
	return a;
}

// ---- Lossless ----

interface Bits {
	/** The next `n` bits (up to 24), lowest first; zeros past the end. */
	peek(n: number): number;
	read(n: number): number;
	/** Whether more was read than there is. */
	over(): boolean;
}
function bitReader(b: Uint8Array, p: number): Bits {
	const peek = (n: number): number => {
		const i = p >> 3;
		return ((b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> (p & 7)) & ((1 << n) - 1);
	};
	return {
		peek,
		read(n) {
			const v = peek(n);
			p += n;
			return v;
		},
		over: () => p > b.length * 8,
	};
}

type Code = (r: Bits) => number;
/** A decoder of canonical prefix codes: a table for codes of up to 9 bits, then bit by bit. */
function prefixCode(lengths: Uint8Array): Code {
	const count = new Uint16Array(16);
	let only = 0, used = 0;
	lengths.forEach((l, s) => l && (count[l]!++, used++, (only = s)));
	if (used < 2) return () => only;
	const next = new Uint32Array(17), start = new Uint16Array(17);
	for (let l = 1; l < 16; l++) (next[l + 1] = (next[l]! + count[l]!) << 1), (start[l + 1] = start[l]! + count[l]!);
	const symbols = new Uint16Array(used), quick = new Uint32Array(512);
	const code = next.slice(), at = start.slice();
	lengths.forEach((l, s) => {
		if (!l) return;
		symbols[at[l]!++] = s;
		const c = code[l]!++;
		if (l > 9) return;
		let r = 0;
		for (let i = 0; i < l; i++) r |= ((c >> i) & 1) << (l - 1 - i);
		for (; r < 512; r += 1 << l) quick[r] = s * 16 + l;
	});
	return (r) => {
		const e = quick[r.peek(9)]!;
		if (e) return r.read(e & 15), e >> 4;
		for (let l = 1, c = 0; l < 16; l++) {
			const o = (c = c * 2 + r.read(1)) - next[l]!;
			if (o >= 0 && o < count[l]!) return symbols[start[l]! + o]!;
		}
		return fail();
	};
}
function readCode(r: Bits, size: number): Code {
	const lengths = new Uint8Array(size);
	if (r.read(1)) {
		const two = r.read(1);
		lengths[r.read(r.read(1) ? 8 : 1)] = 1;
		if (two) lengths[r.read(8)] = 1;
	} else {
		const first = new Uint8Array(19);
		for (let i = 0, n = 4 + r.read(4); i < n; i++) first[[17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15][i]!] = r.read(3);
		const code = prefixCode(first);
		let left = r.read(1) ? 2 + r.read(2 + 2 * r.read(3)) : size;
		for (let i = 0, last = 8; i < size && left--; ) {
			const c = code(r);
			if (c < 16) (lengths[i++] = c), (last = c || last);
			else {
				const n = c === 16 ? 3 + r.read(2) : c === 17 ? 3 + r.read(3) : 11 + r.read(7);
				lengths.fill(c === 16 ? last : 0, i, (i += n));
			}
		}
	}
	return prefixCode(lengths);
}

/** How far back the 120 shortest distance codes reach: rows, then 8 less the columns. */
const NEAR = /* @__PURE__ */ table('GAcXGSgGJykWGiYqOAU3ORUbNjolK0gER0kUHDU7RkokLFhFSzQ8A1dZEx1WWiMtRExVWzM9aAJnaRIeZmoiLlRcQ01lazI+eAF3eVNdER9kbEJOdnohL3V7MT9jbVJeAHR8QU8QIGJuMHN9UV9Acn5hb1Bxf2Bw');

type Pixels = Uint32Array<ArrayBuffer>;
/** Reads `w * h` ARGB pixels. `whole`: the image itself, not one of the small ones that describe it. */
function lossless(r: Bits, w: number, h: number, whole = true): Pixels {
	const undo: Array<(px: Pixels) => Pixels> = [];
	/** One of the small images: a pixel for each square of 2^bits. */
	const tiles = (bits: number): readonly [Pixels, number] => {
		const across = Math.ceil(w / (1 << bits));
		return [lossless(r, across, Math.ceil(h / (1 << bits)), false), across];
	};
	while (whole && r.read(1)) {
		const type = r.read(2), width = w;
		if (type === 2)
			undo.push((px) => {
				for (let i = 0; i < px.length; i++) {
					const v = px[i]!, g = (v >> 8) & 255;
					px[i] = (v & 0xff00ff00) | (((v & 0xff00ff) + g * 0x10001) & 0xff00ff);
				}
				return px;
			});
		else if (type === 3) {
			const size = r.read(8) + 1, colors = new Uint32Array(256);
			colors.set(lossless(r, size, 1, false));
			for (let i = 1; i < size; i++) colors[i] = add(colors[i]!, colors[i - 1]!);
			const pack = size <= 2 ? 3 : size <= 4 ? 2 : size <= 16 ? 1 : 0, bits = 8 >> pack;
			const packed = (w = Math.ceil(w / (1 << pack)));
			undo.push((px) => Uint32Array.from({ length: width * h }, (_, i) => {
				const x = i % width;
				return colors[(px[((i / width) | 0) * packed + (x >> pack)]! >> (8 + (x & ((1 << pack) - 1)) * bits)) & ((1 << bits) - 1)]!;
			}));
		} else {
			const bits = r.read(3) + 2, [tile, across] = tiles(bits);
			undo.push((px) => {
				for (let i = 0; i < px.length; i++) {
					const x = i % width, y = (i / width) | 0, t = tile[(y >> bits) * across + (x >> bits)]!;
					const v = px[i]!;
					if (type) {
						// Color: red and blue less what green (and red) say.
						const part = (a: number, b: number): number => (((a << 24) >> 24) * ((b << 24) >> 24)) >> 5;
						const g = v >> 8, red = (v >> 16) + part(t, g);
						px[i] = (v & 0xff00ff00) | ((red & 255) << 16) | ((v + part(t >> 8, g) + part(t >> 16, red)) & 255);
					} else px[i] = add(v, !i ? 0xff000000 : !y ? px[i - 1]! : !x ? px[i - w]! : predict((t >> 8) & 15, px[i - 1]!, px[i - width]!, px[i - width + 1]!, px[i - width - 1]!));
				}
				return px;
			});
		}
	}
	const cacheBits = r.read(1) && r.read(4), cache = new Uint32Array(cacheBits ? 1 << cacheBits : 0);
	let bits = 0, across = 0, groupOf: Pixels | undefined;
	if (whole && r.read(1)) [groupOf, across] = tiles((bits = r.read(3) + 2));
	let groups = 1;
	if (groupOf) for (let i = 0; i < groupOf.length; i++) groups = Math.max(groups, (groupOf[i] = (groupOf[i]! >> 8) & 0xffff) + 1);
	const codes = Array.from({ length: groups }, () => [280 + cache.length, 256, 256, 256, 40].map((n) => readCode(r, n)));
	/** A length or distance: its size from the code, the rest from extra bits. */
	const amount = (c: number): number => (c < 4 ? c + 1 : ((2 + (c & 1)) << ((c - 2) >> 1)) + r.read((c - 2) >> 1) + 1);
	const px = new Uint32Array(w * h);
	const put = (i: number, v: number): void => {
		px[i] = v;
		if (cacheBits) cache[Math.imul(0x1e35a7bd, v) >>> (32 - cacheBits)] = v;
	};
	for (let i = 0; i < px.length; ) {
		if (r.over()) fail('the WebP image is cut short');
		const code = codes[groupOf ? groupOf[(((i / w) | 0) >> bits) * across + ((i % w) >> bits)]! : 0]!;
		const s = code[0]!(r);
		if (s < 256) {
			const red = code[1]!(r), blue = code[2]!(r);
			put(i++, ((code[3]!(r) << 24) | (red << 16) | (s << 8) | blue) >>> 0);
		} else if (s < 280) {
			const n = amount(s - 256), d = amount(code[4]!(r));
			const near = NEAR[d - 1]!;
			const back = d > 120 ? d - 120 : Math.max(1, (near >> 4) * w + 8 - (near & 15));
			if (back > i || i + n > px.length) fail();
			for (const end = i + n; i < end; i++) put(i, px[i - back]!);
		} else put(i++, cache[s - 280]!);
	}
	return undo.reduceRight((p, f) => f(p), px);
}

/** Adds two pixels, channel by channel. */
const add = (a: number, b: number): number => ((((a & 0xff00ff00) >>> 0) + ((b & 0xff00ff00) >>> 0)) & 0xff00ff00) | (((a & 0xff00ff) + (b & 0xff00ff)) & 0xff00ff);
/** The mean of two pixels, rounded down. */
const mean = (a: number, b: number): number => (((a ^ b) & 0xfefefefe) >>> 1) + (a & b);
const channels = (f: (shift: number) => number): number => (f(24) << 24) | (f(16) << 16) | (f(8) << 8) | f(0);
/** What a pixel is expected to be, from those at its left, top, top right and top left. */
function predict(mode: number, l: number, t: number, tr: number, tl: number): number {
	const C = (v: number, s: number): number => (v >>> s) & 255;
	switch (mode) {
		case 1: return l;
		case 2: return t;
		case 3: return tr;
		case 4: return tl;
		case 5: return mean(mean(l, tr), t);
		case 6: return mean(l, tl);
		case 7: return mean(l, t);
		case 8: return mean(tl, t);
		case 9: return mean(t, tr);
		case 10: return mean(mean(l, tl), mean(t, tr));
		case 11: return [0, 8, 16, 24].reduce((s, k) => s + Math.abs(C(l, k) - C(tl, k)) - Math.abs(C(t, k) - C(tl, k)), 0) <= 0 ? t : l;
		case 12: return channels((k) => clip(C(l, k) + C(t, k) - C(tl, k)));
		case 13: {
			const m = mean(l, t);
			return channels((k) => clip(C(m, k) + Math.trunc((C(m, k) - C(tl, k)) / 2)));
		}
	}
	return 0xff000000;
}

// ---- Lossy ----

// Chances (in 256ths) that a coefficient's next bit is 0, and that the file changes each; then those of a 4x4 block's
// prediction, by the two before it.
const COEFFICIENTS = /* @__PURE__ */ table(
	'gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA/Yj+/+TbgICAgIC9gfL/49X/24CAgGp+4/zW0f//gICAAWL4/+zi//+AgIC1he7+3er/moCAgE6GyvfGtP/bgICAAbn5//P/gICAgIC4lvf/7OCAgICAgE1u2P/s5oCAgICAAWX7//H/gICAgICqi/H87NH//4CAgCV0xPPk////gICAAcz+//X/gICAgIDPoPr/7oCAgICAgGZn5//Tq4CAgICAAZj8//D/gICAgICxh/P/6uGAgICAgFCB0//C4ICAgICAAQH/gICAgICAgID2Af+AgICAgICAgP+AgICAgICAgICAxiPt38G7oqCRmz6DLcbdrLDcnfzdAUQvktCVp92i/9+AAZXx/93g//+AgIC4jer93tz/x4CAgFFjtfKwvvnK//+AAYHo/dbF8sT//4BjedL6ycb/yoCAgBdbo/Kqu/fS//+AAcj2/+r/gICAgIBtsvH/5/X//4CAgCyCyf3NwP//gICAAYTv+9vR/6WAgIBeiOH72r7//4CAgBZkrvW6of/HgICAAbb5/+jrgICAgIB8j/H/4+qAgICAgCNNtfvB0//NgICAAZ33/+zn//+AgIB5jev/4eP//4CAgC1jvPvD2f/ggICAAQH7/9X/gICAgIDLAfj//4CAgICAgIkBsf/g/4CAgICA/Qn4+8/Q/8CAgICvDeDzwbn5xv//gEkRq92hs+yn/+qAAV/3/dS3//+AgIDvWvT609H//4CAgJtNw/i8w///gICAARjv+9rb/82AgIDJM9v/xLqAgICAgEUuvu/J2v/kgICAAb/7//+AgICAgIDfpfn/1f+AgICAgI18+P//gICAgICAARD4//+AgICAgIC+JOb/7P+AgICAgJUB/4CAgICAgICAAeL/gICAgICAgID3wP+AgICAgICAgPCA/4CAgICAgICAAYb8//+AgICAgIDVPvr//4CAgICAgDdd/4CAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAyhjV67q/3KDwr/9+Jrboqbjkrv+7gD0uituXsvCq/9iAAXDm+se/95///4CmbeT809f/roCAgCdNouistPWy//+AATTc9sbH+dz//4B8Sr/zt8H63f//gBhHgtuaqvO2//+AAbbh+dvw/+CAgICVluL82M3/q4CAgBxsqvK3wv7f//+AAVHm/MzL/8CAgIB7ZtH3vMT/6YCAgBRfmfOkrf/LgICAAd74/9jVgICAgICor/b8683//4CAgC901//T1P//gICAAXns/dTW//+AgICNVNX8ycr/24CAgCpQoPCiuf/NgICAAQH/gICAgICAgID0Af+AgICAgICAgO4B/4CAgICAgICA',
);
const UPDATES = /* @__PURE__ */ table(
	'////////////////////////////////////////////sPb////////////f8fz///////////n9/f////////////T8///////////q/v7///////////3///////////////b+///////////v/f7///////////7//v////////////j+///////////7//7///////////////////////////3+///////////7/v7///////////7//v////////////79//7////////6//7//v////////7/////////////////////////////////////////////////////////2f/////////////h/PH9///+/////+r68fr9//3+//////7////////////f/v7//////////+79/v7///////////j+///////////5/v////////////////////////////3////////////3/v////////////////////////////3+///////////8//////////////////////////////7+///////////9//////////////////////////////79///////////6//////////////7/////////////////////////////////////////////////////////uvv6///////////q+/T+//////////v78/3+//7///////3+///////////s/f7///////////v9/f7+//////////7+///////////+/v7///////////////////////////7////////////+/v////////////7////////////////////////////+////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////+P/////////////6/vz+//////////j++f3///////////39///////////2/f3///////////z++/7+//////////78///////////4/v3///////////3//v7///////////v+///////////1+/7///////////39/v////////////v9///////////8/f7////////////+//////////////z////////////5//7//////////////v/////////////9///////////6///////////////////////////////////////////+////////////////////////////',
);
const MODES = /* @__PURE__ */ table(
	'53gwWXNxeJhwmLNAfqp2LkZfr0WPUFVSSJtnODoKq9q9EQ2YchoRoyzDFQqteRhQwxo+LEBVkEcKJqvVkCIaqi43E4igIc5HPxQIcnLQDAniUSgLYLZUHRAkhrdZiWJlaqWUSLtkgp1vIEtQQmanY0o+KOqAKTUJsvGNGghrSisakkmmMRedQSZpoDM0H3OAaE8MG9n/VxEHV0RHLHIzD7oXLykObra3FRHCQi0ZZsW9FxIWWFiTliouLcTNK2G3dVUmI7M9JzXIVxoVK+irOCIzaHJmHV1NJxxVqzqlWmJAIhZ0zhciK6ZJazYgGjMBUSsfRBlqFkCrJOFyIhMVZoS8EEx8PhJOX1U5MjAzwWUjn9dvWS5vPJQfrNvkFRJvcHFNVbP/JnhyKCoBxPXRChltWCsdjKbVJSuaPT8em0MtRAHRZFAIK5oBMxpHjk5OEP+AIsWrKSgFZtO3BAHdMzIRqNHAFxlSih8kqxumJizlQ1c6qVJzGjuzPztatDumXUmaKCgVdI/RIievLw8QtyLfMS23LhEhtwZiDyC3OS4WGIABNhElQSBJcxyAF4DNKAMJczPAEgbfVyUJcztNQBUvaDcs2gk2NYLiQFpGzSgpFxo5NjlwuAUpJqbVHiIahZh0CiCGJxM13RpyIEn/HwlB6gIPAXZJSyAMM8D/oCszWB8jQ2ZVN7pVOBUXbzvNLSXANyZGfElmASJifWIqWGhVda9SX1Q1WYBkcWUtS097LzOAUasBOREFR2Y5NSkxJiENeTlJGgFVKQpDik1uWi9ycxUCCmb/phcGZR0QClWAZcQaORIKZmbVIhQrdRQPJKOARAEaZj1HJSI1H/PARTxHJkl3HN4lRC2AIgEvC/WrPhETRpJVNz5GJSslmmSjVaABPwlciBxAIMlVSw8JCUD/uHcQVgYcBUD/GfgBOAgRhIn/N3SAOg8UUoc5GnkopDIfiZqFGSPaM2csg4N7HwaeVihAh5TgLbeAFhoRg/CaDgHRLRAVW0DeBwHFOBUnmzyKF2bVUwwNNsD/RC8cVRpVVYCAIJKrEgsHP5CrBAT2IxsKkq6rDBqAvlAjY7RQfjYtVX4vV7AzKRQgZUuAi3aSdIBVOCkPsOxVJQk+Rx4Rd3b/ERKKZSY8ijdGKxqOkiQTHqv/YRsUii09PtsBUbxAICkUdZeOFBWjcBMMPcOAMAQY',
);
/** Step sizes by quality, as the differences between them. */
const DC = /* @__PURE__ */ table('BAEBAQEBAQABAQEBAQEBAAEBAQABAAEAAQABAQABAQEBAQEBAQEBAQEAAQEBAQEBAQEBAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQABAQEBAQEBAQEBAQEBAgICAQICAQECAgICAgICAgQCAgICAgICAgIDAgMDAwM='), AC = /* @__PURE__ */ table('BAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQICAgICAgICAgICAgICAgICAgICAgICAgICAgICAwMDAwMDAwMDAwMDAwMDAwMDAwQEBAQEBAQEBAQEBAQEBQUGBAUFBQUFBQU=');
const ZIGZAG = [0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15], BANDS = [0, 1, 2, 3, 6, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 7, 0];
const LARGE = [[173, 148, 140], [176, 155, 140, 135], [180, 157, 141, 134, 130], [254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129]];
// 4x4 predictions 2 to 9: each pixel from the 13 around the block, counted from the lowest at its left, over the corner,
// to the farthest at its top right. Small letters: around that one (b: the first) 1:2:1; capitals: it and the next.
const PATTERNS = ['ghijghijghijghij', 'eeeeddddccccbbbb', 'fghiefghdefgcdef', 'FGHIfghieFGHdfgh', 'hijkijkljklmklmn', 'GHIJhijkHIJlijkm', 'EfghDeEfCdDeBcCd', 'DdCcCcBbBbaaaaaa'].map((s) => [...s].map((c) => (c > 'Z' ? c.charCodeAt(0) - 98 : c.charCodeAt(0) + 34)));

/** An arithmetic decoder of bits: each has its chance, in 256ths, of being 0. */
type Bool = (p: number) => number;
function boolReader(b: Uint8Array): Bool {
	let at = 0, value = 0, range = 255, bits = -8;
	return (p) => {
		if (bits < 0) (value = (value << 8) | (b[at++] ?? 0)), (bits += 8);
		const split = 1 + (((range - 1) * p) >> 8), one = value >> bits >= split;
		if (one) (range -= split), (value -= split << bits);
		else range = split;
		const s = Math.clz32(range) - 24;
		range <<= s;
		bits -= s;
		return +one;
	};
}

function lossy(b: Uint8Array): [width: number, height: number, rgba: Uint8Array] {
	const size = (b[0]! | (b[1]! << 8) | (b[2]! << 16)) >> 5;
	if (b[0]! & 1 || b[3] !== 0x9d || b[4] !== 1 || b[5] !== 0x2a) fail();
	const width = (b[6]! | (b[7]! << 8)) & 0x3fff, height = (b[8]! | (b[9]! << 8)) & 0x3fff;
	if (!width || !height || size + 10 > b.length) fail();
	const head = boolReader(b.subarray(10, 10 + size));
	const bits = (n: number): number => {
		let v = 0;
		while (n--) v = v * 2 + head(128);
		return v;
	};
	const flag = (): number => head(128);
	const signed = (n: number): number => {
		const v = bits(n);
		return flag() ? -v : v;
	};
	/** A value the file may leave out. */
	const maybe = (n: number): number => (flag() ? signed(n) : 0);
	bits(2);
	// Up to four kinds of macroblock, each with its own quality and filter.
	const segmented = flag();
	let mapped = 0, absolute = 1, quality = [0, 0, 0, 0], strength = [0, 0, 0, 0], kinds = [255, 255, 255];
	if (segmented) {
		mapped = flag();
		if (flag()) (absolute = flag()), (quality = quality.map(() => maybe(7))), (strength = strength.map(() => maybe(6)));
		if (mapped) kinds = kinds.map(() => (flag() ? bits(8) : 255));
	}
	const simple = flag(), level = bits(6), sharp = bits(3);
	let intra = 0, small = 0;
	if (flag() && flag()) {
		const change = Array.from({ length: 8 }, () => maybe(6));
		(intra = change[0]!), (small = change[4]!);
	}
	const partCount = 1 << bits(2);
	const parts: Bool[] = [];
	for (let i = 0, p = 10 + size + 3 * (partCount - 1); i < partCount; i++) {
		const o = 10 + size + i * 3, n = i < partCount - 1 ? b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) : b.length;
		parts.push(boolReader(b.subarray(p, (p += n))));
	}
	const base = bits(7);
	const [y1dc, y2dc, y2ac, uvdc, uvac] = [0, 0, 0, 0, 0].map(() => maybe(4)) as [number, number, number, number, number];
	const dcs: number[] = [], acs: number[] = [];
	DC.reduce((s, v) => (dcs.push(s + v), s + v), 0);
	AC.reduce((s, v) => (acs.push(s + v), s + v), 0);
	const segments = [0, 1, 2, 3].map((s) => {
		const q = !segmented ? base : quality[s]! + (absolute ? 0 : base);
		const step = (list: number[], d: number, top = 127): number => list[Math.max(0, Math.min(top, q + d))]!;
		const f = !segmented ? level : strength[s]! + (absolute ? 0 : level);
		return {
			steps: [[step(dcs, y1dc), step(acs, 0)], [step(dcs, y2dc) * 2, Math.max(8, (step(acs, y2ac) * 101581) >> 16)], [step(dcs, uvdc, 117), step(acs, uvac)]] as const,
			// Filter strengths for macroblocks predicted whole, and in 4x4 blocks.
			filters: [intra, intra + small].map((d) => {
				const l = Math.max(0, Math.min(63, f + d));
				let inner = l >> (sharp > 4 ? 2 : sharp ? 1 : 0);
				if (sharp) inner = Math.min(inner, 9 - sharp);
				return [l, Math.max(1, inner), l >= 40 ? 2 : l >= 15 ? 1 : 0] as const;
			}),
		};
	});
	flag();
	const chance = COEFFICIENTS.slice();
	for (let i = 0; i < chance.length; i++) if (head(UPDATES[i]!)) chance[i] = bits(8);
	const skips = flag() ? bits(8) : -1;

	/** Reads a block's coefficients from `n` on, of `kind`, into `out` at `o`; returns the end of them. */
	const coefficients = (r: Bool, kind: number, before: number, n: number, steps: readonly number[], out: Int16Array, o: number): number => {
		const at = (n: number, c: number): number => (kind * 24 + BANDS[n]! * 3 + c) * 11;
		let p = at(n, before);
		while (n < 16 && r(chance[p]!)) {
			while (!r(chance[p + 1]!)) {
				if (++n === 16) return 16;
				p = at(n, 0);
			}
			let v = 1, next = 1;
			if (r(chance[p + 2]!)) {
				next = 2;
				if (!r(chance[p + 3]!)) v = r(chance[p + 4]!) ? 3 + r(chance[p + 5]!) : 2;
				else if (!r(chance[p + 6]!)) {
					if (r(chance[p + 7]!)) (v = 7 + 2 * r(165)), (v += r(145));
					else v = 5 + r(159);
				} else {
					const high = r(chance[p + 8]!), k = high * 2 + r(chance[p + 9 + high]!);
					v = 0;
					for (const q of LARGE[k]!) v = v * 2 + r(q);
					v += 3 + (8 << k);
				}
			}
			out[o + ZIGZAG[n]!] = (r(128) ? -v : v) * steps[+(n > 0)]!;
			p = at(++n, next);
		}
		return n;
	};

	const mw = (width + 15) >> 4, mh = (height + 15) >> 4;
	// Each plane has a border above and at the left (and 4 more at the right) for predictions to read.
	const planes = [16, 8, 8].map((n) => {
		const stride = mw * n + 5, d = new Uint8Array(stride * (mh * n + 1)).fill(127, 0, stride);
		for (let y = 1; y <= mh * n; y++) d[y * stride] = 129;
		return { n, stride, d };
	});
	const filters: Array<readonly [level: number, inner: number, edge: number, blocks: boolean]> = [];
	const topMode = new Uint8Array(mw * 4), leftMode = new Uint8Array(4);
	// Which blocks above and at the left had coefficients: 4 of luma, 2 of each chroma, and the block of averages.
	const topFull = new Uint8Array(mw * 9), leftFull = new Uint8Array(9);
	const c = new Int16Array(400), modes = new Uint8Array(16), tmp = new Int32Array(16), edge = new Uint8Array(15);
	/** Adds a 4x4 block of coefficients, transformed back, to the prediction. */
	const transform = (o: number, d: Uint8Array, at: number, stride: number): void => {
		const A = (v: number): number => ((v * 20091) >> 16) + v, B = (v: number): number => (v * 35468) >> 16;
		for (let i = 0; i < 4; i++, o++) {
			const a = c[o]! + c[o + 8]!, b = c[o]! - c[o + 8]!, e = B(c[o + 4]!) - A(c[o + 12]!), f = A(c[o + 4]!) + B(c[o + 12]!);
			(tmp[i * 4] = a + f), (tmp[i * 4 + 1] = b + e), (tmp[i * 4 + 2] = b - e), (tmp[i * 4 + 3] = a - f);
		}
		for (let i = 0; i < 4; i++, at += stride) {
			const a = tmp[i]! + 4 + tmp[i + 8]!, b = tmp[i]! + 4 - tmp[i + 8]!, e = B(tmp[i + 4]!) - A(tmp[i + 12]!), f = A(tmp[i + 4]!) + B(tmp[i + 12]!);
			(d[at] = clip(d[at]! + ((a + f) >> 3))), (d[at + 1] = clip(d[at + 1]! + ((b + e) >> 3))), (d[at + 2] = clip(d[at + 2]! + ((b - e) >> 3))), (d[at + 3] = clip(d[at + 3]! + ((a - f) >> 3)));
		}
	};
	/** Predicts an n x n block: 0 its edges' mean, 1 their gradient, 2 the row above, 3 the column at its left. */
	const predictWhole = (mode: number, d: Uint8Array, at: number, stride: number, n: number, x: number, y: number): void => {
		const up = at - stride, corner = d[up - 1]!;
		let mean = 128;
		if (!mode && (x || y)) {
			let sum = 0;
			for (let i = 0; i < n; i++) sum += (y ? d[up + i]! : 0) + (x ? d[at + i * stride - 1]! : 0);
			const m = x && y ? 2 * n : n;
			mean = Math.floor((sum + m / 2) / m);
		}
		for (let j = 0; j < n; j++, at += stride) {
			const left = d[at - 1]!;
			for (let i = 0; i < n; i++) d[at + i] = !mode ? mean : mode === 1 ? clip(left + d[up + i]! - corner) : mode === 2 ? d[up + i]! : left;
		}
	};

	for (let my = 0; my < mh; my++) {
		const r = parts[my & (partCount - 1)]!;
		leftMode.fill(0);
		leftFull.fill(0);
		for (let mx = 0; mx < mw; mx++) {
			const segment = segments[!mapped ? 0 : head(kinds[0]!) ? 2 + head(kinds[2]!) : head(kinds[1]!)]!;
			const skip = skips >= 0 && head(skips);
			const blocks = !head(145);
			let mode = 0;
			if (blocks)
				for (let i = 0; i < 16; i++) {
					const x = mx * 4 + (i & 3), y = i >> 2;
					const p = (topMode[x]! * 10 + leftMode[y]!) * 9;
					const h = (k: number): number => head(MODES[p + k]!);
					modes[i] = topMode[x] = leftMode[y] = !h(0) ? 0 : !h(1) ? 1 : !h(2) ? 2 : !h(3) ? (!h(4) ? 3 : 4 + h(5)) : !h(6) ? 6 : !h(7) ? 7 : 8 + h(8);
				}
			else {
				mode = head(156) ? (head(128) ? 1 : 3) : head(163) ? 2 : 0;
				topMode.fill(mode, mx * 4, mx * 4 + 4);
				leftMode.fill(mode);
			}
			const chroma = !head(142) ? 0 : !head(114) ? 2 : head(183) ? 1 : 3;

			const top = mx * 9;
			let some = false;
			c.fill(0);
			if (skip) {
				// The averages' flags stay as they were where there are none.
				const n = blocks ? 8 : 9;
				topFull.fill(0, top, top + n);
				leftFull.fill(0, 0, n);
			} else {
				const { steps } = segment;
				let first = 0;
				if (!blocks) {
					first = 1;
					topFull[top + 8] = leftFull[8] = +(coefficients(r, 1, topFull[top + 8]! + leftFull[8]!, 0, steps[1], c, 384) > 0);
					const t = tmp;
					for (let i = 0; i < 4; i++) {
						const a = c[384 + i]! + c[396 + i]!, b = c[388 + i]! + c[392 + i]!, e = c[388 + i]! - c[392 + i]!, f = c[384 + i]! - c[396 + i]!;
						(t[i] = a + b), (t[8 + i] = a - b), (t[4 + i] = f + e), (t[12 + i] = f - e);
					}
					for (let i = 0; i < 4; i++) {
						const d = t[i * 4]! + 3, a = d + t[i * 4 + 3]!, b = t[i * 4 + 1]! + t[i * 4 + 2]!, e = t[i * 4 + 1]! - t[i * 4 + 2]!, f = d - t[i * 4 + 3]!;
						[a + b, f + e, a - b, f - e].forEach((v, k) => (c[(i * 4 + k) * 16] = v >> 3));
					}
				}
				for (let i = 0; i < 24; i++) {
					// Luma in rows of 4, then each chroma plane in rows of 2.
					const uv = i > 15, k = uv ? 4 + ((i - 16) >> 2) * 2 : 0;
					const x = top + k + (uv ? i & 1 : i & 3), y = k + (uv ? (i >> 1) & 1 : i >> 2);
					const from = uv ? 0 : first;
					const n = coefficients(r, uv ? 2 : first ? 0 : 3, topFull[x]! + leftFull[y]!, from, steps[uv ? 2 : 0], c, i * 16);
					topFull[x] = leftFull[y] = +(n > from);
					some ||= n > 1 || c[i * 16] !== 0;
				}
			}
			filters.push([...segment.filters[+blocks]!, blocks || some]);

			planes.forEach(({ n, stride, d }, k) => {
				const at = (my * n + 1) * stride + mx * n + 1;
				if (k || !blocks) predictWhole(k ? chroma : mode, d, at, stride, n, mx, my);
				const across = n >> 2, from = k ? 16 + (k - 1) * 4 : 0;
				// Above the macroblock at its right: what its lower rows of blocks see there too.
				const beyond = at - stride + 16;
				if (!k && blocks && my && mx === mw - 1) d.fill(d[beyond - 1]!, beyond, beyond + 4);
				for (let i = 0; i < across * across; i++) {
					const x = (i % across) * 4, y = Math.floor(i / across) * 4, o = at + y * stride + x;
					if (!k && blocks) {
						const mode = modes[i]!;
						if (mode < 2) predictWhole(mode, d, o, stride, 4, 1, 1);
						else {
							for (let j = 0; j < 4; j++) (edge[1 + j] = d[o + (3 - j) * stride - 1]!), (edge[6 + j] = d[o - stride + j]!), (edge[10 + j] = x === 12 ? d[beyond + j]! : d[o - stride + 4 + j]!);
							edge[0] = edge[1]!;
							edge[5] = d[o - stride - 1]!;
							edge[14] = edge[13]!;
							PATTERNS[mode - 2]!.forEach((e, j) => {
								const two = e > 90, i = two ? e - 100 : e;
								d[o + (j >> 2) * stride + (j & 3)] = two ? (edge[i + 1]! + edge[i + 2]! + 1) >> 1 : i < 0 ? edge[1]! : (edge[i]! + 2 * edge[i + 1]! + edge[i + 2]! + 2) >> 2;
							});
						}
					}
					transform((from + i) * 16, d, o, stride);
				}
			});
		}
	}

	// Smooths the edges between blocks, once every macroblock is predicted.
	if (level) {
		const S = (v: number): number => (v < -128 ? -128 : v > 127 ? 127 : v);
		const { abs } = Math;
		/** Smooths across one edge, `n` pixels long; `s` steps across it. `whole`: between macroblocks. */
		const smooth = (d: Uint8Array, p: number, s: number, along: number, n: number, limit: number, inner: number, edge: number, whole: boolean): void => {
			for (; n--; p += along) {
				const p1 = d[p - 2 * s]!, p0 = d[p - s]!, q0 = d[p]!, q1 = d[p + s]!;
				if (4 * abs(p0 - q0) + abs(p1 - q1) > 2 * limit + 1) continue;
				let sharpEdge = true;
				if (!simple) {
					const p3 = d[p - 4 * s]!, p2 = d[p - 3 * s]!, q2 = d[p + 2 * s]!, q3 = d[p + 3 * s]!;
					if (abs(p3 - p2) > inner || abs(p2 - p1) > inner || abs(p1 - p0) > inner || abs(q3 - q2) > inner || abs(q2 - q1) > inner || abs(q1 - q0) > inner) continue;
					sharpEdge = abs(p1 - p0) > edge || abs(q1 - q0) > edge;
					if (!sharpEdge && whole) {
						const a = S(3 * (q0 - p0) + S(p1 - q1));
						const a1 = (27 * a + 63) >> 7, a2 = (18 * a + 63) >> 7, a3 = (9 * a + 63) >> 7;
						(d[p - 3 * s] = clip(p2 + a3)), (d[p - 2 * s] = clip(p1 + a2)), (d[p - s] = clip(p0 + a1)), (d[p] = clip(q0 - a1)), (d[p + s] = clip(q1 - a2)), (d[p + 2 * s] = clip(q2 - a3));
						continue;
					}
				}
				const a = 3 * (q0 - p0) + (sharpEdge ? S(p1 - q1) : 0);
				const a1 = S(a + 4) >> 3, a2 = S(a + 3) >> 3;
				d[p - s] = clip(p0 + a2);
				d[p] = clip(q0 - a1);
				if (sharpEdge) continue;
				const a3 = (a1 + 1) >> 1;
				d[p - 2 * s] = clip(p1 + a3);
				d[p + s] = clip(q1 - a3);
			}
		};
		filters.forEach(([l, inner, edge, blocks], i) => {
			if (!l) return;
			const mx = i % mw, my = Math.floor(i / mw), limit = 2 * l + inner;
			for (const { n, stride, d } of simple ? planes.slice(0, 1) : planes) {
				const at = (my * n + 1) * stride + mx * n + 1;
				for (const [s, along, whole] of [[1, stride, mx], [stride, 1, my]] as const) {
					if (whole) smooth(d, at, s, along, n, limit + 4, inner, edge, true);
					if (blocks) for (let k = 4; k < n; k += 4) smooth(d, at + k * s, s, along, n, limit, inner, edge, false);
				}
			}
		});
	}

	// To RGB, the half-size chroma planes smoothly enlarged.
	const out = new Uint8Array(width * height * 4);
	const [Y, U, V] = planes as [(typeof planes)[0], (typeof planes)[0], (typeof planes)[0]];
	const cw = (width + 1) >> 1, ch = (height + 1) >> 1, S = U.stride;
	const near = (v: number, n: number): number => Math.max(0, Math.min(n - 1, (v >> 1) + (v & 1 ? 1 : -1)));
	for (let y = 0, o = 0; y < height; y++) {
		const row = ((y >> 1) + 1) * S + 1, other = (near(y, ch) + 1) * S + 1;
		for (let x = 0; x < width; x++, o += 4) {
			const a = x >> 1, b = near(x, cw);
			const chroma = (d: Uint8Array): number => {
				const n = d[row + a]!, h = d[row + b]!, v = d[other + a]!;
				return (((n + d[other + b]! + 3 * (h + v) + 8) >> 3) + n) >> 1;
			};
			const l = (Y.d[(y + 1) * Y.stride + x + 1]! * 19077) >> 8, u = chroma(U.d), v = chroma(V.d);
			out[o] = clip((l + ((v * 26149) >> 8) - 14234) >> 6);
			out[o + 1] = clip((l - ((u * 6419) >> 8) - ((v * 13320) >> 8) + 8708) >> 6);
			out[o + 2] = clip((l + ((u * 33050) >> 8) - 17685) >> 6);
			out[o + 3] = 255;
		}
	}
	return [width, height, out];
}
