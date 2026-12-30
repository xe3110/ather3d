// What of a drawing only the browser can paint (patterns, filters, masks, pictures…), as pictures of it. Loaded on demand; imports nothing.
import type { TextureData } from '../core/index.ts';
import type { Xml } from './xml.ts';

type Box = readonly [x: number, y: number, w: number, h: number];
/** @internal Pixels, and where in the drawing they go. */
export interface Picture { readonly name: string; readonly box: Box; readonly pixels: TextureData }

const safe = (text: string): string => text.replace(/[&<"]/g, (c) => `&#${c.charCodeAt(0)};`);
const begin = ({ attrs }: Xml, tag: string, own: Readonly<Record<string, string>> = attrs): string => `<${tag}${Object.entries(own).map(([k, v]) => (/^(xmlns|viewBox)$/.test(k) || !/^[a-z_][\w.-]*$/i.test(k) ? '' : ` ${k}="${safe(v)}"`)).join('')}${attrs['viewBox'] && tag !== 'g' ? ` viewBox="${safe(attrs['viewBox'])}"` : ''}>`;
const write = (x: Xml): string => {
	let at = 0, out = begin(x, x.tag);
	for (const kid of x.children) (out += safe(x.text.slice(at, kid.after)) + write(kid)), (at = kid.after);
	return `${out}${safe(x.text.slice(at))}</${x.tag}>`;
};

/** A part of the drawing, its longer side `most` pixels. */
type Shot = (part: Box, most: number) => Promise<{ readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }>;

/** @internal The browser as the painter of an element, that is within those of `up`: the first of them is the whole drawing, which `box` holds. */
export async function shotOf(x: Xml, up: readonly Xml[], box: Box, read: (file: string) => Promise<Uint8Array>): Promise<Shot> {
	// Within a picture, other files can't be asked for.
	const inline = async (e: Xml): Promise<void> => {
		const from = e.attrs['href'];
		if (/^(image|feImage)$/.test(e.tag) && from && !/^(data:|#)/.test(from)) {
			const bytes = await read(from), kind = /\.svgz?$/i.test(from) ? 'svg+xml' : bytes[0] === 0xff ? 'jpeg' : bytes[0] === 0x47 ? 'gif' : bytes[0] === 0x52 ? 'webp' : 'png';
			let text = '';
			for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
			(e.attrs as Record<string, string>)['href'] = `data:image/${kind};base64,${btoa(text)}`;
		}
		await Promise.all(e.children.map(inline));
	};
	await inline(up[0]!);
	const inner = `<defs>${write(up[0]!)}</defs>${up.map((g) => begin(g, 'g', g.tag === 'use' ? { ...g.attrs, transform: `${g.attrs['transform'] ?? ''} translate(${g.attrs['x'] ?? 0} ${g.attrs['y'] ?? 0})` } : g.attrs)).join('')}${x.tag === 'symbol' ? write({ ...x, tag: 'g' }) : write(x)}${'</g>'.repeat(up.length)}`;
	return async ([a, b, w, h], most) => {
		const by = most / Math.max(w, h), canvas = document.createElement('canvas'), picture = new Image();
		(canvas.width = Math.max(1, Math.round(w * by))), (canvas.height = Math.max(1, Math.round(h * by)));
		// The drawing within a part of it, so that shares of its size stay what they are.
		picture.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="${a} ${b} ${w} ${h}" preserveAspectRatio="none"><svg x="${box[0]}" y="${box[1]}" width="${box[2]}" height="${box[3]}" viewBox="${box.join(' ')}">${inner}</svg></svg>`)}`;
		await picture.decode();
		const ctx = canvas.getContext('2d')!;
		ctx.drawImage(picture, 0, 0);
		return ctx.getImageData(0, 0, canvas.width, canvas.height);
	};
}

/** @internal An element as a picture, as large as what shows of it. */
export async function pictureOf(name: string, box: Box, shot: Shot): Promise<Picture | undefined> {
	// Once to see where it is, and again as large as it can be.
	const { data, width, height } = await shot(box, 512);
	let [l, t, r, b] = [width, height, -1, -1];
	for (let y = 0; y < height; y++) for (let i = 0; i < width; i++) if (data[(y * width + i) * 4 + 3]) (l = Math.min(l, i)), (r = Math.max(r, i)), (t = Math.min(t, y)), (b = Math.max(b, y));
	if (r < 0) return undefined;
	(l = Math.max(0, l - 1)), (t = Math.max(0, t - 1)), (r = Math.min(width, r + 2)), (b = Math.min(height, b + 2));
	const own: Box = [box[0] + (l / width) * box[2], box[1] + (t / height) * box[3], ((r - l) / width) * box[2], ((b - t) / height) * box[3]], { data: out, width: w, height: h } = await shot(own, 1024), n = w * h, has = new Uint8Array(n);
	// Clear pixels take the color beside them, which else would show as a dark edge.
	const take = (i: number, from: number, good: boolean): void => { if (good && !has[i] && has[from]) out.set(out.subarray(from * 4, from * 4 + 3), i * 4), (has[i] = 1); };
	for (let i = 0; i < n; i++) has[i] = +!!out[i * 4 + 3];
	for (let i = 0; i < n; i++) take(i, i - 1, i % w > 0), take(i, i - w, i >= w);
	for (let i = n - 1; i >= 0; i--) take(i, i + 1, i % w < w - 1), take(i, i + w, i < n - w);
	return { name, box: own, pixels: { width: w, height: h, format: 'rgba8unorm-srgb', data: new Uint8Array(out.buffer) } };
}
