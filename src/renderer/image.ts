// PNG, JPEG, WebP (./webp.ts) and AVIF (./avif.ts) decoding without a browser's image decoder: for Node, and workers without `createImageBitmap`. The
// glTF loader and the Three.js importer import this file when they have an image to decode and nothing else to do it.
import type { TextureData } from '../core/index.ts';

const fail = (why: string): never => {
	throw new Error(`ather3d: ${why}`);
};

const image = (width: number, height: number, data: Uint8Array): TextureData => ({ width, height, format: 'rgba8unorm-srgb', data, generateMipmaps: true });

/** Decodes a PNG, JPEG, WebP or AVIF file to 8-bit RGBA (sRGB, not premultiplied, row 0 at the top). */
export async function decodeImage(bytes: Uint8Array): Promise<TextureData> {
	if (bytes[0] === 0x89 && bytes[1] === 0x50) return decodePNG(bytes);
	if (bytes[0] === 0xff && bytes[1] === 0xd8) return decodeJPEG(bytes);
	if (String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return (await import('./webp.ts')).decodeWebP(bytes);
	if (/^ftypavi[fs]|^ftypmif1|^ftypmsf1/.test(String.fromCharCode(...bytes.subarray(4, 12)))) return (await import('./avif.ts')).decodeAVIF(bytes);
	return fail('only PNG, JPEG, WebP and AVIF images can be decoded without a browser');
}

// ---- PNG ----

async function decodePNG(b: Uint8Array): Promise<TextureData> {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let width = 0, height = 0, depth = 8, type = 0, interlaced = 0;
	let palette = new Uint8Array(0), clear = palette;
	const parts: Uint8Array<ArrayBuffer>[] = [];
	for (let p = 8; p + 8 <= b.length; ) {
		const size = dv.getUint32(p), name = String.fromCharCode(...b.subarray(p + 4, p + 8)), at = p + 8;
		if (at + size > b.length) break;
		if (name === 'IHDR') (width = dv.getUint32(at)), (height = dv.getUint32(at + 4)), (depth = b[at + 8]!), (type = b[at + 9]!), (interlaced = b[at + 12]!);
		else if (name === 'PLTE') palette = b.slice(at, at + size);
		else if (name === 'tRNS') clear = b.slice(at, at + size);
		else if (name === 'IDAT') parts.push(b.slice(at, at + size));
		else if (name === 'IEND') break;
		p = at + size + 4;
	}
	const channels = [1, 0, 3, 1, 2, 0, 4][type];
	if (!width || !height || !channels || !parts.length) fail('not a readable PNG image');
	const raw = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
	const out = new Uint8Array(width * height * 4);
	const bpp = Math.max(1, (channels! * depth) >> 3);
	const max = 2 ** Math.min(depth, 8) - 1;
	let p = 0;
	// Interlaced images hold 7 smaller ones: each one's first pixel and steps.
	for (const [x0, y0, dx, dy] of interlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]]) {
		const w = Math.ceil((width - x0!) / dx!), h = Math.ceil((height - y0!) / dy!);
		if (w <= 0 || h <= 0) continue;
		const stride = Math.ceil((w * channels! * depth) / 8);
		let above = new Uint8Array(stride);
		for (let y = 0; y < h; y++) {
			const filter = raw[p++], row = raw.subarray(p, (p += stride));
			if (row.length < stride) fail('the PNG image is cut short');
			for (let i = 0; i < stride; i++) {
				const a = i < bpp ? 0 : row[i - bpp]!, u = above[i]!, c = i < bpp ? 0 : above[i - bpp]!;
				if (filter === 1) row[i]! += a;
				else if (filter === 2) row[i]! += u;
				else if (filter === 3) row[i]! += (a + u) >> 1;
				else if (filter === 4) {
					const pa = Math.abs(u - c), pb = Math.abs(a - c), pc = Math.abs(a + u - 2 * c);
					row[i]! += pa <= pb && pa <= pc ? a : pb <= pc ? u : c;
				}
			}
			above = row;
			for (let x = 0; x < w; x++) {
				// 16-bit samples: `v` is the high byte, and `at` compares both with the clear color.
				const sample = (k: number): number => (depth >= 8 ? row[((x * channels! + k) * depth) >> 3]! : (row[(x * depth) >> 3]! >> (8 - depth - ((x * depth) & 7))) & max);
				const matches = (k: number): boolean => sample(k) === clear[k * 2 + (depth === 16 ? 0 : 1)] && (depth < 16 || row[(x * channels! + k) * 2 + 1] === clear[k * 2 + 1]);
				const o = ((y0! + y * dy!) * width + x0! + x * dx!) * 4;
				if (type === 3) {
					const i = sample(0);
					out.set(palette.subarray(i * 3, i * 3 + 3), o);
					out[o + 3] = clear[i] ?? 255;
				} else {
					const color = type & 2;
					for (let k = 0; k < 3; k++) out[o + k] = (sample(color ? k : 0) * 255) / max;
					out[o + 3] = type & 4 ? sample(channels! - 1) : clear.length && (color ? [0, 1, 2] : [0]).every(matches) ? 0 : 255;
				}
			}
		}
	}
	return image(width, height, out);
}

// ---- JPEG ----

/** One color component: its size in 8x8 blocks, its coefficients, and what the file says about it. */
interface Component {
	readonly id: number;
	readonly h: number;
	readonly v: number;
	readonly quant: number;
	readonly wide: number;
	readonly high: number;
	readonly stride: number;
	readonly data: Int16Array;
	dc: number;
}

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];

function decodeJPEG(b: Uint8Array): TextureData {
	const u16 = (p: number): number => (b[p]! << 8) | b[p + 1]!;
	const quants: number[][] = [];
	/** Per table, by the next 16 bits: the symbol and its code's length. */
	const huffman: Uint16Array[] = [];
	let comps: Component[] = [], width = 0, height = 0, hMax = 1, vMax = 1, progressive = false, restart = 0, adobe = -1;

	const scan = (p: number, list: readonly Component[], tables: readonly number[], from: number, to: number, high: number, low: number): number => {
		let word = 0, have = 0, run = 0;
		const fill = (n: number): void => {
			while (have < n) {
				let v = b[p] ?? 0;
				// A marker ends the data: zeros after it.
				if (v === 0xff && b[p + 1] !== 0) v = 0;
				else p += v === 0xff ? 2 : 1;
				word = ((word << 8) | v) & 0xffffff;
				have += 8;
			}
		};
		const bits = (n: number): number => {
			if (!n) return 0;
			fill(n);
			have -= n;
			return (word >> have) & ((1 << n) - 1);
		};
		const symbol = (t: Uint16Array | undefined): number => {
			fill(16);
			const e = (t ?? fail('the JPEG image has no code table'))[(word >> (have - 16)) & 0xffff]!;
			have -= e & 255 || 16;
			return e >> 8;
		};
		const signed = (n: number): number => {
			const v = bits(n);
			return n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
		};
		const block = (c: Component, o: number, t: number): void => {
			const d = c.data, ac = huffman[4 + (t & 15)];
			if (from === 0) {
				if (high) {
					if (bits(1)) d[o]! |= 1 << low;
				} else d[o] = (c.dc += signed(symbol(huffman[t >> 4]))) * (1 << low);
			}
			let k = Math.max(from, 1);
			if (to < k) return;
			if (!high) {
				if (run) return void run--;
				for (; k <= to; k++) {
					const s = symbol(ac), r = s >> 4;
					if (s & 15) {
						k += r;
						const v = signed(s & 15) * (1 << low);
						if (k < 64) d[o + ZIGZAG[k]!] = v;
					} else if (r === 15) k += 15;
					else {
						run = (1 << r) - 1 + bits(r);
						return;
					}
				}
				return;
			}
			// A refining pass: one more bit for the values that aren't zero yet, and new ones among the zeros.
			const step = 1 << low;
			const refine = (i: number): void => {
				if (bits(1) && !(d[i]! & step)) d[i]! += d[i]! > 0 ? step : -step;
			};
			if (!run)
				for (; k <= to; k++) {
					const s = symbol(ac);
					let r = s >> 4, v = 0;
					if (s & 15) v = bits(1) ? step : -step;
					else if (r < 15) {
						run = (1 << r) + bits(r);
						break;
					}
					for (; k <= to; k++) {
						const i = o + ZIGZAG[k]!;
						if (d[i]) refine(i);
						else if (r-- === 0) {
							if (v) d[i] = v;
							break;
						}
					}
				}
			if (run) {
				for (; k <= to; k++) if (d[o + ZIGZAG[k]!]) refine(o + ZIGZAG[k]!);
				run--;
			}
		};
		const one = list.length === 1 ? list[0] : undefined;
		const across = one ? one.wide : Math.ceil(width / (8 * hMax)), count = across * (one ? one.high : Math.ceil(height / (8 * vMax)));
		for (const c of list) c.dc = 0;
		for (let m = 0; m < count; m++) {
			if (restart && m && m % restart === 0) {
				while (p < b.length && !(b[p] === 0xff && b[p + 1]! >= 0xd0 && b[p + 1]! <= 0xd7)) {
					if (b[p] === 0xff && b[p + 1]! > 0 && b[p + 1] !== 0xff) return p;
					p++;
				}
				p += 2;
				word = have = run = 0;
				for (const c of list) c.dc = 0;
			}
			const x = m % across, y = Math.floor(m / across);
			if (one) block(one, (y * one.stride + x) * 64, tables[0]!);
			else list.forEach((c, i) => {
				for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) block(c, ((y * c.v + v) * c.stride + x * c.h + h) * 64, tables[i]!);
			});
		}
		return p;
	};

	for (let p = 2; p + 4 <= b.length; ) {
		if (b[p] !== 0xff || b[p + 1] === 0xff || !b[p + 1]) {
			p++;
			continue;
		}
		const marker = b[p + 1]!;
		if (marker === 0xd9) break;
		if (marker >= 0xd0 && marker < 0xd9) {
			p += 2;
			continue;
		}
		const end = p + 2 + u16(p + 2);
		p += 4;
		if (marker === 0xdb)
			while (p < end) {
				const t = b[p++]!, wide = t >> 4, q: number[] = [];
				for (let i = 0; i < 64; i++, p += 1 + wide) q[ZIGZAG[i]!] = wide ? u16(p) : b[p]!;
				quants[t & 15] = q;
			}
		else if (marker === 0xc4)
			while (p < end) {
				const t = b[p++]!, table = new Uint16Array(65536);
				let s = p + 16;
				for (let n = 1, code = 0; n <= 16; n++) for (let i = b[p + n - 1]!; i--; ) table.fill((b[s++]! << 8) | n, code, (code += 1 << (16 - n)));
				huffman[(t >> 4) * 4 + (t & 3)] = table;
				p = s;
			}
		else if (marker === 0xdd) restart = u16(p);
		else if (marker === 0xee && b[p] === 0x41 && b[p + 1] === 0x64) adobe = b[p + 11]!;
		else if (marker === 0xda) {
			const n = b[p]!, list: Component[] = [], tables: number[] = [];
			for (let i = 0; i < n; i++) list.push(comps.find((c) => c.id === b[p + 1 + i * 2]) ?? fail('not a readable JPEG image')), tables.push(b[p + 2 + i * 2]!);
			const q = p + 1 + n * 2;
			p = scan(end, list, tables, b[q]!, progressive ? b[q + 1]! : 63, b[q + 2]! >> 4, b[q + 2]! & 15);
			continue;
		} else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc8 && marker !== 0xcc) {
			if (marker > 0xc2 || b[p] !== 8) fail('this kind of JPEG image (lossless, arithmetic or 12-bit) is not supported');
			progressive = marker === 0xc2;
			height = u16(p + 1);
			width = u16(p + 3);
			const info = Array.from({ length: b[p + 5]! }, (_, i) => [b[p + 6 + i * 3]!, b[p + 7 + i * 3]! >> 4, b[p + 7 + i * 3]! & 15, b[p + 8 + i * 3]!] as const);
			hMax = Math.max(...info.map((c) => c[1]));
			vMax = Math.max(...info.map((c) => c[2]));
			comps = info.map(([id, h, v, quant]) => {
				const stride = Math.ceil(width / (8 * hMax)) * h, rows = Math.ceil(height / (8 * vMax)) * v;
				return { id, h, v, quant, wide: Math.ceil(Math.ceil((width * h) / hMax) / 8), high: Math.ceil(Math.ceil((height * v) / vMax) / 8), stride, data: new Int16Array(stride * rows * 64), dc: 0 };
			});
		}
		p = end;
	}
	if (!width || !height || !comps.length) fail('not a readable JPEG image');

	/** Each component at full size. */
	const planes = comps.map((c) => {
		const w = c.stride * 8, small = new Uint8ClampedArray(c.data.length);
		const q = quants[c.quant] ?? fail('the JPEG image has no quantization table');
		const scale = q.map((v, i) => (v * AAN[i & 7]! * AAN[i >> 3]!) / 8);
		const t = new Float32Array(64);
		for (let k = 0; k < c.data.length; k += 64) {
			for (let i = 0; i < 64; i++) t[i] = c.data[k + i]! * scale[i]!;
			for (let i = 0; i < 8; i++) idct(t, i, 8);
			for (let i = 0; i < 64; i += 8) idct(t, i, 1);
			const o = Math.floor(k / 64 / c.stride) * 8 * w + ((k / 64) % c.stride) * 8;
			for (let i = 0; i < 64; i++) small[o + (i >> 3) * w + (i & 7)] = t[i]! + 128;
		}
		if (c.h === hMax && c.v === vMax) return { data: small, w };
		// Smaller components (chroma): stretched smoothly, each sample centered on the pixels it stands for.
		const sw = Math.ceil((width * c.h) / hMax), sh = Math.ceil((height * c.v) / vMax);
		const data = new Uint8ClampedArray(width * height);
		const place = (n: number, ratio: number, size: number): [Int32Array, Float32Array] => {
			const at = new Int32Array(n), mix = new Float32Array(n);
			for (let i = 0; i < n; i++) {
				const u = Math.min(size - 1, Math.max(0, (i + 0.5) * ratio - 0.5));
				mix[i] = u - (at[i] = Math.floor(u));
			}
			return [at, mix];
		};
		const [xs, fx] = place(width, c.h / hMax, sw), [ys, fy] = place(height, c.v / vMax, sh);
		for (let y = 0, o = 0; y < height; y++) {
			const r = ys[y]! * w, s = Math.min(ys[y]! + 1, sh - 1) * w, v = fy[y]!;
			for (let x = 0; x < width; x++) {
				const i = xs[x]!, j = Math.min(i + 1, sw - 1), u = fx[x]!;
				data[o++] = (small[r + i]! * (1 - u) + small[r + j]! * u) * (1 - v) + (small[s + i]! * (1 - u) + small[s + j]! * u) * v;
			}
		}
		return { data, w: width };
	});
	const out = new Uint8ClampedArray(width * height * 4).fill(255);
	const n = planes.length;
	const ycc = adobe < 0 ? n === 3 && !(comps[0]!.id === 82 && comps[1]!.id === 71) : adobe > 0;
	for (let y = 0, o = 0; y < height; y++)
		for (let x = 0; x < width; x++, o += 4) {
			const v = (k: number): number => planes[k]!.data[y * planes[k]!.w + x]!;
			let r = v(0), g = r, c = r;
			if (n > 2) {
				(g = v(1)), (c = v(2));
				if (ycc) {
					const cb = g - 128, cr = c - 128, l = r;
					r = l + 1.402 * cr;
					g = l - 0.344136 * cb - 0.714136 * cr;
					c = l + 1.772 * cb;
				}
			}
			// CMYK, which Adobe stores inverted.
			const ink = n > 3 ? (adobe < 0 ? 255 - v(3) : v(3)) / 255 : 1;
			const plain = n > 3 && adobe < 0;
			out[o] = (plain ? 255 - r : r) * ink;
			out[o + 1] = (plain ? 255 - g : g) * ink;
			out[o + 2] = (plain ? 255 - c : c) * ink;
		}
	return image(width, height, new Uint8Array(out.buffer));
}

// The inverse cosine transform of Arai, Agui and Nakajima, whose scale factors go into the quantization table.
const AAN = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.5411961, 0.275899379];
function idct(t: Float32Array, o: number, s: number): void {
	const a = t[o]! + t[o + 4 * s]!, b = t[o]! - t[o + 4 * s]!, c = t[o + 2 * s]! + t[o + 6 * s]!, d = (t[o + 2 * s]! - t[o + 6 * s]!) * Math.SQRT2 - c;
	const e0 = a + c, e3 = a - c, e1 = b + d, e2 = b - d;
	const z13 = t[o + 5 * s]! + t[o + 3 * s]!, z10 = t[o + 5 * s]! - t[o + 3 * s]!, z11 = t[o + s]! + t[o + 7 * s]!, z12 = t[o + s]! - t[o + 7 * s]!;
	const o7 = z11 + z13, z5 = (z10 + z12) * 1.847759065;
	const o6 = z5 - z10 * 2.61312593 - o7, o5 = (z11 - z13) * Math.SQRT2 - o6, o4 = z5 - z12 * 1.0823922 - o5;
	t[o] = e0 + o7;
	t[o + 7 * s] = e0 - o7;
	t[o + s] = e1 + o6;
	t[o + 6 * s] = e1 - o6;
	t[o + 2 * s] = e2 + o5;
	t[o + 5 * s] = e2 - o5;
	t[o + 3 * s] = e3 + o4;
	t[o + 4 * s] = e3 - o4;
}
