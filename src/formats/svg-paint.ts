// Patterns, masks, clips, markers and pictures of drawings, painted without a browser. Loaded on demand.
import type { TextureData } from '../core/index.ts';
import type { Font } from '../text/font.ts';
import type { Drawn, SVGPattern, SVGShape, Unwritten } from './svg.ts';
import { spotOf } from './svg-gradient.ts';
import type { Xml } from './xml.ts';

type Point = readonly [x: number, y: number];
type Move = readonly [number, number, number, number, number, number];
type Box = readonly [x: number, y: number, w: number, h: number];
/** @internal Red, green, blue and alpha of each spot, 0 to 1, the colors as the screen has them and as much as they show. */
export interface Layer { readonly w: number; readonly h: number; readonly data: Float32Array }
/** What part of the drawing a layer has. */
interface View { readonly w: number; readonly h: number; /** From the drawing to the layer. */ readonly to: Move }

const curve = (c: number): number => (c <= 0.0031308 ? Math.max(0, c) * 12.92 : 1.055 * Math.min(1, c) ** (1 / 2.4) - 0.055);
const then = (a: Move, b: Move): Move => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const back = ([a, b, c, d, e, f]: Move): Move => { const k = a * d - b * c || 1e-12; return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]; };
const by = (m: Move, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const rect = ([x, y, w, h]: Box): Point[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const layerOf = (w: number, h: number): Layer => ({ w, h, data: new Float32Array(w * h * 4) });
const linkOf = (value = ''): string => /^url\(\s*["']?#([^"')]+)/.exec(value)?.[1] ?? '';

/** How much of each spot outlines cover, those that turn one way less those that turn the other, or (`odd`) what an odd number of them do: every edge adds what lies to the right of it. */
const cover = (loops: readonly (readonly Point[])[], { w, h }: { w: number; h: number }, odd = false): { x: number; y: number; w: number; h: number; data: Float32Array } => {
	let [l, t, r, b] = [w, h, 0, 0];
	for (const loop of loops) for (const [x, y] of loop) (l = Math.min(l, x)), (t = Math.min(t, y)), (r = Math.max(r, x)), (b = Math.max(b, y));
	(l = Math.max(0, Math.floor(l))), (t = Math.max(0, Math.floor(t))), (r = Math.min(w, Math.ceil(r))), (b = Math.min(h, Math.ceil(b)));
	const wide = Math.max(0, r - l), high = Math.max(0, b - t), row = wide + 2, sums = new Float32Array(row * high), data = new Float32Array(wide * high), limit = (x: number): number => Math.max(0, Math.min(wide, x));
	if (wide) for (const loop of loops) loop.forEach((p, i) => {
		let q = loop[(i + 1) % loop.length]!, sign = 1;
		if (p[1] > q[1]) [p, q, sign] = [q, p, -1];
		const slope = (q[0] - p[0]) / (q[1] - p[1] || 1), end = Math.min(b, q[1]);
		for (let y = Math.max(t, p[1]); y < end; ) {
			const line = Math.floor(y), stop = Math.min(line + 1, end), d = (stop - y) * sign, one = limit(p[0] + (y - p[1]) * slope - l), two = limit(p[0] + (stop - p[1]) * slope - l), lo = Math.min(one, two), hi = Math.max(one, two), from = Math.floor(lo), o = (line - t) * row;
			// What it has covered by the end of each spot, spread along the piece within this row.
			let before = 0;
			for (let x = from; x <= hi && x < wide; x++) { const a = Math.max(lo, x), c = Math.min(hi, x + 1), all = hi > lo ? (((c - a) * (x + 1 - (a + c) / 2)) + Math.max(0, a - lo) * 1) / (hi - lo) : x + 1 - lo; sums[o + x]! += d * (all - before); before = all; if (c === hi) { sums[o + x + 1]! += d * (1 - all); break; } }
			y = stop;
		}
	});
	for (let y = 0; y < high; y++) for (let x = 0, sum = 0; x < wide; x++) (sum += sums[y * row + x]!), (data[y * wide + x] = odd ? Math.abs(sum - 2 * Math.round(sum / 2)) : Math.min(1, Math.abs(sum)));
	return { x: l, y: t, w: wide, h: high, data };
};
/** Lays a color, or one for each spot, on what is covered. */
const lay = ({ w, data }: Layer, on: ReturnType<typeof cover>, color: (x: number, y: number) => readonly number[]): void => {
	for (let y = 0; y < on.h; y++) for (let x = 0; x < on.w; x++) {
		const much = on.data[y * on.w + x]!;
		if (much < 1e-4) continue;
		const c = color(on.x + x + 0.5, on.y + y + 0.5), o = ((on.y + y) * w + on.x + x) * 4, rest = 1 - c[3]! * much;
		for (let k = 0; k < 4; k++) data[o + k] = c[k]! * much + data[o + k]! * rest;
	}
};
/** The color of a layer between its spots; over its edges it is clear, or goes on at the other side. */
const pick = ({ w, h, data }: Layer, x: number, y: number, around: boolean): number[] => {
	const i = Math.floor((x -= 0.5)), j = Math.floor((y -= 0.5)), s = x - i, t = y - j, out = [0, 0, 0, 0];
	for (let n = 0; n < 4; n++) {
		let a = i + (n & 1), b = j + (n >> 1);
		if (around) (a = ((a % w) + w) % w), (b = ((b % h) + h) % h);
		else (a = Math.max(0, Math.min(w - 1, a))), (b = Math.max(0, Math.min(h - 1, b)));
		const much = (n & 1 ? s : 1 - s) * (n >> 1 ? t : 1 - t), o = (b * w + a) * 4;
		for (let k = 0; k < 4; k++) out[k]! += data[o + k]! * much;
	}
	return out;
};
const scaled = ({ data }: Layer, much: (i: number) => number): void => { for (let i = 0; i < data.length; i += 4) { const k = much(i / 4); for (let c = 0; c < 4; c++) data[i + c]! *= k; } };

/** @internal What the painter takes from who reads the drawing. */
export interface Studio {
	readonly font: Font | undefined;
	read(file: string): Promise<Uint8Array>;
	readonly decode: ((bytes: Uint8Array) => Promise<TextureData>) | undefined;
	warn(message: string): void;
	parse(text: string, warn: (message: string) => void, later: Unwritten[]): SVGShape[];
}

/** @internal A part of a drawing as pixels, the longer side `most` of them. */
export const painterOf = (one: Unwritten, { font, read, decode, warn, parse }: Studio) => async ([x, y, w, h]: Box, most: number): Promise<{ width: number; height: number; data: Uint8ClampedArray }> => {
	const { long } = one, k = most / Math.max(w, h), wide = Math.max(1, Math.round(w * k)), high = Math.max(1, Math.round(h * k));
	const draw = async ({ shapes, later }: Drawn, view: View): Promise<Layer> => {
		const out = layerOf(view.w, view.h), queue = [...later];
		for (let i = 0; i <= shapes.length; i++) {
			while (queue[0] && queue[0].before <= i) {
				const next = queue.shift()!;
				if (!next.text) { const { data } = await effect(next, view), to = out.data; for (let o = 0; o < data.length; o += 4) { const rest = 1 - data[o + 3]!; for (let k = 0; k < 4; k++) to[o + k] = data[o + k]! + to[o + k]! * rest; } continue; }
				const [{ writeText }, { penOf }] = await Promise.all([import('./svg-text.ts'), import('./words.ts')]), pen = await penOf(font, warn);
				for (const s of writeText(next, pen)) await put(out, s, view);
			}
			if (shapes[i]) await put(out, shapes[i]!, view);
		}
		return out;
	};
	const put = async (out: Layer, s: SVGShape, view: View): Promise<void> => {
		const at = (l: readonly Point[]): Point[] => l.map((p) => by(view.to, p)), turned = (l: Point[]): Point[] => (l.reduce((sum, a, i) => { const b = l[(i + 1) % l.length]!; return sum + a[0] * b[1] - b[0] * a[1]; }, 0) > 0 ? l : l.reverse());
		const inks = [[s.fillColor, s.fillGradient, s.fillPattern, () => s.loops!.map(at)], [s.strokeColor, s.strokeGradient, s.strokePattern, () => Array.from({ length: s.stroke.length / 3 }, (_, i) => turned(at(s.stroke.slice(i * 3, i * 3 + 3))))]] as const;
		for (const [c, gradient, pattern, loops] of inks) {
			if (!c) continue;
			const flat = [...c.slice(0, 3).map((x) => curve(x) * c[3]), c[3]], from = back(view.to);
			let color = (_: number, __: number): readonly number[] => flat;
			if (gradient) { const m = then(gradient.matrix, from), spot = spotOf(gradient); color = (x, y) => { const c = spot(...by(m, [x, y])), a = c[3]! / 255; return [(c[0]! / 255) * a, (c[1]! / 255) * a, (c[2]! / 255) * a, a]; }; }
			else if (pattern) { const tile = await tiles(pattern, view, c[3]); if (!tile) continue; color = tile; }
			lay(out, cover(loops(), view, s.odd && loops === inks[0][3]), color);
		}
	};
	/** What an element says, or those it points to. */
	const allOf = (x: Xml): { x: Xml; attrs: Readonly<Record<string, string>> } => { const chain = [x]; for (let next: Xml | undefined; chain.length < 9 && (next = one.ids.get((chain.at(-1)!.attrs['href'] ?? '').slice(1))); ) chain.push(next); return { x: chain.find((c) => c.children.length) ?? x, attrs: Object.assign({}, ...chain.map((c) => c.attrs).reverse()) as Record<string, string> }; };
	/** Where something is, in shares of a box or as it says. */
	const boxOf = (attrs: Readonly<Record<string, string>>, shares: boolean, on: Box, or: readonly string[]): Box => { const [a, b, c, d] = ['x', 'y', 'width', 'height'].map((key, i) => long(attrs[key] ?? or[i], 0, shares ? 1 : i % 2 ? one.box[3] : one.box[2])) as [number, number, number, number]; return shares ? [on[0] + a * on[2], on[1] + b * on[3], c * on[2], d * on[3]] : [a, b, c, d]; };
	const tiles = async ({ x: link, move, on }: SVGPattern, view: View, much: number): Promise<((x: number, y: number) => readonly number[]) | undefined> => {
		const { x, attrs } = allOf(link), [l, t, w, h] = boxOf(attrs, attrs['patternUnits'] !== 'userSpaceOnUse', on, ['0', '0', '0', '0']), own = then(move, one.moved(attrs['patternTransform']));
		if (!(w > 0 && h > 0)) return undefined;
		// As fine as it shows, in whole pixels.
		const all = then(view.to, own), [a, b] = [Math.hypot(all[0], all[1]), Math.hypot(all[2], all[3])], big = Math.sqrt(Math.abs(own[0] * own[3] - own[1] * own[2])) || 1, [tw, th] = [w * a, h * b].map((n) => Math.max(1, Math.min(2048, Math.round(n)))) as [number, number], box = one.numbers(attrs['viewBox']), fit = box.length === 4 ? place(box as unknown as Box, [0, 0, w, h], attrs['preserveAspectRatio']) : attrs['patternContentUnits'] === 'objectBoundingBox' ? ([on[2], 0, 0, on[3], 0, 0] as const) : ([1, 0, 0, 1, 0, 0] as const);
		const tile = await draw(one.within(x, then([big, 0, 0, big, 0, 0], fit), true), { w: tw, h: th, to: [tw / w / big, 0, 0, th / h / big, 0, 0] }), from = back(all);
		return (x, y) => { const [u, v] = by(from, [x, y]); return pick(tile, ((u - l) / w) * tw, ((v - t) / h) * th, true).map((c) => c * much); };
	};
	/** From a box to another that it fills or fits in. */
	const place = ([x, y, w, h]: Box, [l, t, W, H]: Box, how = 'xMidYMid'): Move => { let [a, b] = [W / w, H / h]; if (!how.includes('none')) a = b = how.includes('slice') ? Math.max(a, b) : Math.min(a, b); const at = (kind: string): number => (how.includes(`${kind}Min`) || how.includes('none') ? 0 : how.includes(`${kind}Max`) ? 1 : 0.5); return [a, 0, 0, b, l - x * a + (W - w * a) * at('x'), t - y * b + (H - h * b) * at('Y')]; };
	/** The same, all black: what it covers. */
	const bare = (x: Xml): Xml => ({ ...x, attrs: { ...x.attrs, style: `${x.attrs['style'] ?? ''};fill:black;stroke:${x.tag === 'line' ? 'black' : 'none'};opacity:1;fill-opacity:1;fill-rule:${/clip-rule\s*:\s*(\w+)/.exec(x.attrs['style'] ?? '')?.[1] ?? x.attrs['clip-rule'] ?? 'nonzero'}` }, children: x.children.map(bare) });
	const holds = async (e: Unwritten): Promise<Box> => {
		// Effects within don't change how large it is.
		const own = bare(e.x), { shapes, later } = e.within({ ...own, attrs: { ...own.attrs, transform: '' } }, [1, 0, 0, 1, 0, 0]), all = [...shapes, ...later.flatMap((l) => (l.text ? [] : l.self().shapes))].flatMap((s) => [...s.areas.flatMap((a) => a.outline), ...s.stroke]);
		if (e.x.tag === 'image') return boxOf(e.x.attrs, false, e.box, ['0', '0', '0', '0']);
		const texts = later.filter((l) => l.text);
		if (texts.length) { const [{ writeText }, { penOf }] = await Promise.all([import('./svg-text.ts'), import('./words.ts')]), pen = await penOf(font, warn); for (const t of texts) all.push(...writeText(t, pen).flatMap((s) => s.areas.flatMap((a) => a.outline))); }
		const [l, t, r, b] = all.reduce(([l, t, r, b], [x, y]) => [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)] as const, [Infinity, Infinity, -Infinity, -Infinity] as readonly [number, number, number, number]);
		return r >= l ? [l, t, r - l, b - t] : [0, 0, 0, 0];
	};
	const effect = async (e: Unwritten, whole: View): Promise<Layer> => {
		const { x, style, move } = e, { tag, attrs } = x, filter = one.ids.get(linkOf(style['filter'])), kept = filter && allOf(filter);
		let view = whole, size: Promise<Box> | undefined, region: Box = [0, 0, 0, 0], [l, t] = [0, 0];
		const on = (): Promise<Box> => (size ??= holds(e));
		if (kept) {
			// A filter needs all that it works on, even where that isn't seen.
			region = boxOf(kept.attrs, kept.attrs['filterUnits'] !== 'userSpaceOnUse', await on(), ['-10%', '-10%', '120%', '120%']);
			const p = rect(region).map((p) => by(then(whole.to, move), p)), side = (k: 0 | 1, n: number): [number, number] => { const v = p.map((q) => q[k]), lo = Math.max(-n, Math.floor(Math.min(...v)) - 1), hi = Math.min(2 * n, Math.ceil(Math.max(...v)) + 1); return [lo, Math.max(1, hi - lo)]; }, [left, wide] = side(0, whole.w), [up, high] = side(1, whole.h);
			(l = left), (t = up), (view = { w: wide, h: high, to: then([1, 0, 0, 1, -l, -t], whole.to) });
		}
		const all = then(view.to, move);
		let out = tag === 'image' ? await picture(attrs, all, view) : await draw(e.self(), view);
		if (e.lines) await marks(e, out, view);
		if (kept) {
			const { applyFilter } = await import('./svg-filters.ts');
			out = await applyFilter(out, kept.x, {
				image: async (a, box) => { const part = one.ids.get(/^#(.+)/.exec(a['href'] ?? '')?.[1] ?? ''); return part ? draw(one.within(part, then(move, [1, 0, 0, 1, box[0], box[1]])), view) : picture({ ...a, x: `${box[0]}`, y: `${box[1]}`, width: `${box[2]}`, height: `${box[3]}` }, all, view); },
				 to: all, on: await on(), region, shares: kept.attrs['primitiveUnits'] === 'objectBoundingBox', long, numbers: one.numbers, color: one.color, warn, within: (box, l) => { const c = cover([rect(box).map((p) => by(all, p))], view), k = new Float32Array(view.w * view.h); for (let j = 0; j < c.h; j++) k.set(c.data.subarray(j * c.w, (j + 1) * c.w), (c.y + j) * view.w + c.x); scaled(l, (i) => k[i]!); }, back: (x, y) => by(back(all), [x, y]) });
		}
		const cut = async (link: string, depth = 0): Promise<void> => {
			const clip = one.ids.get(link);
			if (clip?.tag !== 'clipPath' || depth > 8) return;
			const box = clip.attrs['clipPathUnits'] === 'objectBoundingBox' ? await on() : undefined, { data } = await draw(one.within(bare(clip), then(then(move, box ? [box[2], 0, 0, box[3], box[0], box[1]] : [1, 0, 0, 1, 0, 0]), one.moved(clip.attrs['transform'])), true), view);
			scaled(out, (i) => data[i * 4 + 3]!);
			await cut(linkOf(clip.attrs['clip-path']), depth + 1);
		};
		await cut(linkOf(style['clip-path']));
		const mask = one.ids.get(linkOf(style['mask']));
		if (mask?.tag === 'mask') {
			const { attrs } = mask, box = await on(), { data } = await draw(one.within(mask, attrs['maskContentUnits'] === 'objectBoundingBox' ? then(move, [box[2], 0, 0, box[3], box[0], box[1]]) : move, true), view), area = cover([rect(boxOf(attrs, attrs['maskUnits'] !== 'userSpaceOnUse', box, ['-10%', '-10%', '120%', '120%'])).map((p) => by(all, p))], view), alpha = /mask-type\s*:\s*alpha/.test(attrs['style'] ?? '') || attrs['mask-type'] === 'alpha';
			scaled(out, (i) => { const x = (i % view.w) - area.x, y = Math.floor(i / view.w) - area.y; return x >= 0 && y >= 0 && x < area.w && y < area.h ? area.data[y * area.w + x]! * (alpha ? data[i * 4 + 3]! : data[i * 4]! * 0.2126 + data[i * 4 + 1]! * 0.7152 + data[i * 4 + 2]! * 0.0722) : 0; });
		}
		const much = +style['all']!;
		if (much < 1) scaled(out, () => much);
		if (view === whole) return out;
		const placed = layerOf(whole.w, whole.h), from = Math.max(0, l), n = Math.min(whole.w, l + view.w) - from;
		if (n > 0) for (let y = Math.max(0, t); y < Math.min(whole.h, t + view.h); y++) { const o = ((y - t) * view.w + from - l) * 4; placed.data.set(out.data.subarray(o, o + n * 4), (y * whole.w + from) * 4); }
		return placed;
	};
	const picture = async (attrs: Readonly<Record<string, string>>, all: Move, view: View): Promise<Layer> => {
		const out = layerOf(view.w, view.h), href = attrs['href'] ?? '', inline = /^data:([^,]*),(.*)$/s.exec(href);
		if (!href || !decode) return out;
		const bytes = inline ? (/;base64/.test(inline[1]!) ? Uint8Array.from(atob(inline[2]!.replace(/\s/g, '')), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(inline[2]!))) : await read(href), own = boxOf(attrs, false, one.box, ['0', '0', '0', '0']);
		if (/^(\s|\ufeff)*</.test(new TextDecoder().decode(bytes.subarray(0, 64)))) {
			// Another drawing, in its place.
			const text = new TextDecoder().decode(bytes), later: Unwritten[] = [], shapes = parse(text, warn, later), [head = ''] = /<svg[^>]*>/.exec(text) ?? [], said = (key: string): string => new RegExp(`\\s${key}\\s*=\\s*["']([^"']*)`).exec(head)?.[1] ?? '', view4 = one.numbers(said('viewBox')), size4 = (view4.length === 4 ? view4 : [0, 0, parseFloat(said('width')) || 300, parseFloat(said('height')) || 150]) as unknown as Box, to: Box = [own[0], own[1], own[2] || size4[2], own[3] || size4[3]], from = await draw({ shapes, later }, { ...view, to: then(all, place(size4, to, attrs['preserveAspectRatio'])) });
			lay(out, cover([rect(to).map((p) => by(all, p))], view), (x, y) => { const o = (Math.floor(y) * view.w + Math.floor(x)) * 4; return from.data.subarray(o, o + 4) as unknown as number[]; });
			return out;
		}
		const made = await decode(bytes), pixels = made.data as Uint8Array, { width: w, height: h } = made, image: Layer = { w, h, data: new Float32Array(w * h * 4) };
		for (let i = 0; i < pixels.length; i += 4) { const a = pixels[i + 3]! / 255; for (let k = 0; k < 3; k++) image.data[i + k] = (pixels[i + k]! / 255) * a; image.data[i + 3] = a; }
		const box: Box = [own[0], own[1], own[2] || (own[3] ? (own[3] * w) / h : w), own[3] || (own[2] ? (own[2] * h) / w : h)], fit = place([0, 0, w, h], box, attrs['preserveAspectRatio']), from = back(then(all, fit));
		// Several looks at each spot where the picture is finer than those.
		const n = Math.max(1, Math.min(8, Math.ceil(Math.max(Math.hypot(from[0], from[1]), Math.hypot(from[2], from[3]))))), shown: Box = [Math.max(box[0], fit[4]), Math.max(box[1], fit[5]), Math.min(box[2], w * fit[0]), Math.min(box[3], h * fit[3])];
		lay(out, cover([rect(shown).map((p) => by(all, p))], view), (x, y) => { const sum = [0, 0, 0, 0]; for (let i = 0; i < n * n; i++) pick(image, ...by(from, [x - 0.5 + ((i % n) + 0.5) / n, y - 0.5 + (Math.floor(i / n) + 0.5) / n]), false).forEach((c, k) => (sum[k]! += c / (n * n))); return sum; });
		return out;
	};
	const marks = async ({ style, lines, move }: Unwritten, out: Layer, view: View): Promise<void> => {
		const width = long(style['stroke-width'], 1), angle = (a: Point, b: Point): number => Math.atan2(b[1] - a[1], b[0] - a[0]), all = lines!().map(({ points: p, knots, closed }) => (knots ?? p.map((_, i) => i)).map((i) => { const at = p[i]!, near = (step: number): Point | undefined => { for (let k = i + step; k >= 0 && k < p.length; k += step) if (p[k]![0] !== at[0] || p[k]![1] !== at[1]) return p[k]; return closed ? p.at(step < 0 ? -2 : 1) : undefined; }, [a, b] = [near(-1), near(1)], into = a && angle(a, at), on = b && angle(at, b); return { at, turn: into === undefined ? on ?? 0 : on === undefined ? into : into + (((on - into + 5 * Math.PI) % (2 * Math.PI)) - Math.PI) / 2 }; })).flat();
		for (const [i, { at, turn }] of all.entries()) {
			const which = !i ? 'start' : i === all.length - 1 ? 'end' : 'mid', mark = one.ids.get(linkOf(style[`marker-${which}`] || style['marker']));
			if (mark?.tag !== 'marker') continue;
			const { attrs } = mark, n = (key: string, or: string, whole?: number): number => long(attrs[key] ?? or, 0, whole), orient = attrs['orient'] ?? '0', a = orient.startsWith('auto') ? turn + (orient !== 'auto' && which === 'start' ? Math.PI : 0) : (parseFloat(orient) * Math.PI) / 180, k = attrs['markerUnits'] === 'userSpaceOnUse' ? 1 : width, [c, s] = [Math.cos(a) * k, Math.sin(a) * k], [w, h] = [n('markerWidth', '3'), n('markerHeight', '3')], box = one.numbers(attrs['viewBox']), fit = box.length === 4 ? place(box as unknown as Box, [0, 0, w, h], attrs['preserveAspectRatio']) : ([1, 0, 0, 1, 0, 0] as const), [rx, ry] = by(fit, [n('refX', '0', box[2]), n('refY', '0', box[3])]);
			const to = then(move, [c, s, -s, c, at[0] - c * rx + s * ry, at[1] - s * rx - c * ry]), drawn = await draw(one.within(mark, then(to, fit), true), view);
			// It ends at its own edges, unless it says otherwise.
			lay(out, cover([/visible|auto/.test(attrs['overflow'] ?? /overflow\s*:\s*(\w+)/.exec(attrs['style'] ?? '')?.[1] ?? '') ? rect([0, 0, view.w, view.h]) : rect([0, 0, w, h]).map((p) => by(then(view.to, to), p))], view), (x, y) => { const o = (Math.floor(y) * view.w + Math.floor(x)) * 4; return drawn.data.subarray(o, o + 4) as unknown as number[]; });
		}
	};
	const { data } = await effect(one, { w: wide, h: high, to: [wide / w, 0, 0, high / h, (-x * wide) / w, (-y * high) / h] }), bytes = new Uint8ClampedArray(data.length);
	for (let i = 0; i < data.length; i += 4) { const a = data[i + 3]!; for (let c = 0; c < 3; c++) bytes[i + c] = a > 0 ? (data[i + c]! / a) * 255 : 0; bytes[i + 3] = a * 255; }
	return { width: wide, height: high, data: bytes };
};
