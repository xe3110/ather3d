// AVIF decoding without a browser's image decoder: finds the picture (and its alpha, or the tiles it is made of) in the
// file, decodes it with ./av1.ts and turns it into sRGB. ./image.ts imports this file when it meets an AVIF image. Of an
// animated file it decodes the still picture, or the first frame if there is none; of a layered picture the best layer.
import type { TextureData } from '../core/index.ts';
import { createAV1, decodeAV1, type AV1Picture } from './av1.ts';
import { boxReader, fail, find, type Box } from './avif-boxes.ts';
import type { AVIFTracks } from './avif-track.ts';

interface Item {
	type: string;
	/** Where its bytes are, and whether that is in the `idat` box. */
	parts: [number, number][];
	inside: boolean;
	/** Its properties: type, start and end of each. */
	props: Box[];
	/** The items it refers to, by kind of reference. */
	refs: Record<string, number[]>;
}

/** Decodes an AVIF file to 8-bit RGBA (sRGB, not premultiplied, row 0 at the top). */
export async function decodeAVIF(b: Uint8Array): Promise<TextureData> {
	const { u, text, boxes } = boxReader(b), meta = find(boxes(0, b.length), 'meta');
	if (!meta || !find(boxes(meta[1] + 4, meta[2]), 'pitm')) {
		const { readTracks, playTracks } = await import('./avif-track.ts');
		return playTracks(b, readTracks(b) ?? fail('the AVIF file has no picture'), createAV1, paint)(0);
	}
	const inner = boxes(meta[1] + 4, meta[2]), data = find(inner, 'idat')?.[1] ?? 0;
	const items = new Map<number, Item>();
	const item = (id: number): Item => {
		let it = items.get(id);
		if (!it) items.set(id, (it = { type: '', parts: [], inside: false, props: [], refs: {} }));
		return it;
	};
	let primary = 0;
	for (const [type, at, end] of inner) {
		const version = b[at]!;
		let p = at + 4;
		const read = (n: number): number => u((p += n) - n, n);
		if (type === 'pitm') primary = read(version ? 4 : 2);
		else if (type === 'iinf')
			for (const [, q] of boxes(p + (version ? 4 : 2), end)) {
				const wide = b[q]! > 2 ? 4 : 2;
				item(u(q + 4, wide)).type = text(q + 6 + wide);
			}
		else if (type === 'iloc') {
			const sizes = read(2);
			for (let n = read(version > 1 ? 4 : 2); n > 0 && p < end; n--) {
				const it = item(read(version > 1 ? 4 : 2));
				if (version) it.inside = (read(2) & 15) === 1;
				p += 2;
				const base = read((sizes >> 4) & 15);
				for (let k = read(2); k > 0 && p < end; k--) {
					if (version) p += sizes & 15;
					const from = base + read(sizes >> 12), size = read((sizes >> 8) & 15), start = it.inside ? from + data : from;
					it.parts.push([start, size ? start + size : b.length]);
				}
			}
		} else if (type === 'iref')
			for (const [kind, q] of boxes(p, end)) {
				const n = version ? 4 : 2;
				item(u(q, n)).refs[kind] = Array.from({ length: u(q + n, 2) }, (_, i) => u(q + n + 2 + i * n, n));
			}
		else if (type === 'iprp') {
			const parts = boxes(at, end), props = boxes(...(find(parts, 'ipco') ?? fail()).slice(1) as [number, number]);
			for (const [kind, q] of parts)
				if (kind === 'ipma') {
					p = q + 4;
					for (let n = read(4); n > 0 && p < end; n--) {
						const it = item(read(b[q]! ? 4 : 2));
						for (let k = read(1); k > 0; k--) {
							const prop = props[(b[q + 3]! & 1 ? read(2) & 0x7fff : read(1) & 127) - 1];
							if (prop) it.props.push(prop);
						}
					}
				}
		}
	}

	const bytesOf = (it: Item): Uint8Array => {
		// The stream's settings can also be apart, in the item's configuration.
		const config = find(it.props, 'av1C'), parts = [...(config ? [[config[1] + 4, config[2]]] : []), ...it.parts].map(([from, to]) => b.subarray(from, to));
		const all = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
		let o = 0;
		for (const x of parts) all.set(x, o), (o += x.length);
		return all;
	};
	const picture = async (id: number, tile = false): Promise<AV1Picture> => {
		const it = item(id);
		if (it.type === 'av01') {
			// Of a picture in layers, some items are only one layer.
			const set = find(it.props, 'a1op'), one = find(it.props, 'lsel'), layer = one ? u(one[1], 2) : 0xffff;
			return decodeAV1(bytesOf(it), set && b[set[1]], layer > 3 ? undefined : layer);
		}
		if (tile || it.type !== 'grid' || !it.parts[0]) return fail(`the AVIF picture is of an unknown kind (${it.type})`);
		// A grid of pictures of the same size.
		const p = it.parts[0][0], n = b[p + 1]! & 1 ? 4 : 2, down = b[p + 2]! + 1, across = b[p + 3]! + 1, width = u(p + 4, n), height = u(p + 4 + n, n);
		const ids = it.refs['dimg'] ?? [];
		if (ids.length < down * across || !width || !height) fail();
		let whole: AV1Picture | undefined;
		for (let i = 0; i < down * across; i++) {
			const one = await picture(ids[i]!, true);
			whole ??= { ...one, width, height, strides: one.planes.map((_, k) => (width + (k && one.subX)) >> (k && one.subX)), planes: one.planes.map((_, k) => new Uint16Array(((width + (k && one.subX)) >> (k && one.subX)) * ((height + (k && one.subY)) >> (k && one.subY)))) };
			one.planes.forEach((d, k) => {
				const sx = k && one.subX, sy = k && one.subY, to = whole!.planes[k], S = whole!.strides[k]!;
				if (!to) return;
				const x0 = ((i % across) * one.width) >> sx, y0 = (Math.floor(i / across) * one.height) >> sy;
				const w = Math.min((one.width + sx) >> sx, S - x0), h = Math.min((one.height + sy) >> sy, to.length / S - y0);
				for (let y = 0; y < h && w > 0; y++) to.set(d.subarray(y * one.strides[k]!, y * one.strides[k]! + w), (y0 + y) * S + x0);
			});
		}
		return whole!;
	};

	const main = item(primary), color = await picture(primary);
	for (const [id, it] of items) {
		const aux = find(it.props, 'auxC');
		if (aux && it.refs['auxl']?.includes(primary) && /alpha|auxid:1/.test(text(aux[1] + 4, aux[2] - aux[1] - 4))) return paint(b, main.props, color, await picture(id), main.refs['prem']?.includes(id));
	}
	return paint(b, main.props, color);
}

/** Turns a decoded picture and its alpha into sRGB, by the properties the file gives it. */
export type PaintAVIF = typeof paint;
async function paint(b: Uint8Array, props: Box[], color: AV1Picture, alpha?: AV1Picture, premultiplied = false): Promise<TextureData> {
	const { u, text } = boxReader(b), { width, height, planes, strides, subX, subY } = color;
	let { matrix, full, primaries, transfer } = color, profile: Uint8Array | undefined;
	for (const [type, p, end] of props)
		if (type === 'colr') {
			if (text(p) === 'nclx') (primaries = u(p + 4, 2)), (transfer = u(p + 6, 2)), (matrix = u(p + 8, 2)), (full = b[p + 10]! > 127);
			else profile = b.subarray(p + 4, end);
		}
	const sRGB = [1, 2, 6, 13, 14, 15];
	const convert = profile || primaries > 2 || !sRGB.includes(transfer) ? (await import('./avif-color.ts')).colorsToSRGB(primaries, transfer, profile) : undefined;
	const pixels8 = new Uint8ClampedArray(width * height * 4), rgba = convert ? new Float32Array(width * height * 4) : pixels8;
	rgba.fill(255);

	const top = 2 ** color.depth - 1, unit = 2 ** (color.depth - 8);
	const scale = full ? 255 / top : 255 / 219 / unit, black = full ? 0 : 16 * unit, chroma = full ? 255 / top : 255 / 224 / unit, middle = 128 * unit;
	const [kr, kb] = ({ 1: [0.2126, 0.0722], 4: [0.3, 0.11], 7: [0.212, 0.087], 9: [0.2627, 0.0593], 10: [0.2627, 0.0593] } as Record<number, [number, number]>)[matrix] ?? [0.299, 0.114];
	const vr = 2 * (1 - kr), ub = 2 * (1 - kb), ug = (-ub * kb) / (1 - kr - kb), vg = (-vr * kr) / (1 - kr - kb);
	// Smaller color planes are stretched smoothly, each sample centered on the pixels it stands for.
	const cw = (width + subX) >> subX, ch = (height + subY) >> subY;
	const other = (v: number, half: number, n: number): number => (half ? Math.max(0, Math.min(n - 1, (v >> 1) + (v & 1 ? 1 : -1))) : v);
	const [Y, U, V] = planes as [Uint16Array, Uint16Array, Uint16Array];
	for (let y = 0, o = 0; y < height; y++) {
		const S = strides[1]!, row = (y >> subY) * S, near = other(y, subY, ch) * S;
		for (let x = 0; x < width; x++, o += 4) {
			const l = (Y[y * strides[0]! + x]! - black) * scale;
			if (!U) {
				rgba[o] = rgba[o + 1] = rgba[o + 2] = l;
				continue;
			}
			const i = x >> subX, j = other(x, subX, cw);
			const at = (d: Uint16Array): number => (subX ? (9 * d[row + i]! + 3 * (d[row + j]! + d[near + i]!) + d[near + j]!) / 16 : d[row + i]!);
			const cu = at(U), cv = at(V);
			if (!matrix) (rgba[o] = (cv - black) * scale), (rgba[o + 1] = l), (rgba[o + 2] = (cu - black) * scale);
			else {
				const u = (cu - middle) * chroma, v = (cv - middle) * chroma, green = matrix === 8;
				rgba[o] = green ? l - u + v : l + vr * v;
				rgba[o + 1] = green ? l + u : l + ug * u + vg * v;
				rgba[o + 2] = green ? l - u - v : l + ub * u;
			}
		}
	}

	if (alpha) {
		const d = alpha.planes[0]!, m = 2 ** (alpha.depth - 8), by = alpha.full ? 255 / (2 ** alpha.depth - 1) : 255 / 219 / m, from = alpha.full ? 0 : 16 * m;
		if (alpha.width < width || alpha.height < height) fail();
		for (let y = 0, o = 3; y < height; y++)
			for (let x = 0; x < width; x++, o += 4) {
				rgba[o] = (d[y * alpha.strides[0]! + x]! - from) * by;
				const v = rgba[o]!;
				if (premultiplied && v > 0) for (let k = 1; k < 4; k++) rgba[o - k]! *= 255 / v;
			}
	}
	convert?.(rgba as Float32Array, pixels8);

	// What the file asks to be done with the picture: cropped, turned, mirrored. As steps through its pixels.
	let w = width, h = height, start = 0, dx = 1, dy = width;
	for (const [type, p] of props) {
		if (type === 'clap') {
			const part = (i: number, signed = false): number => (signed ? u(p + i, 4) | 0 : u(p + i, 4)) / (u(p + i + 4, 4) || 1);
			const nw = Math.min(w, Math.round(part(0))), nh = Math.min(h, Math.round(part(8)));
			const place = (have: number, want: number, off: number): number => Math.max(0, Math.min(have - want, Math.round((have - want) / 2 + off)));
			if (nw > 0 && nh > 0) (start += place(w, nw, part(16, true)) * dx + place(h, nh, part(24, true)) * dy), (w = nw), (h = nh);
		} else if (type === 'irot')
			for (let n = b[p]! & 3; n--; ) {
				start += (w - 1) * dx;
				[dx, dy] = [dy, -dx];
				[w, h] = [h, w];
			}
		else if (type === 'imir') {
			if (b[p]! & 1) (start += (w - 1) * dx), (dx = -dx);
			else (start += (h - 1) * dy), (dy = -dy);
		}
	}
	let pixels = new Uint8Array(pixels8.buffer);
	if (start || dx !== 1 || w !== width || h !== height) {
		const from = new Uint32Array(pixels8.buffer), to = new Uint32Array(w * h);
		for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++) to[o++] = from[start + y * dy + x * dx]!;
		pixels = new Uint8Array(to.buffer);
	}
	return { width: w, height: h, format: 'rgba8unorm-srgb', data: pixels, generateMipmaps: true };
}

/** Returns what decodes the frames of the animated file `b`, for createAnimatedAVIF(). */
export const playAVIF = async (b: Uint8Array, tracks: AVIFTracks): Promise<(i: number) => Promise<TextureData>> => (await import('./avif-track.ts')).playTracks(b, tracks, createAV1, paint);
