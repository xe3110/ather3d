// SVG drawings as flat shapes, to show in a scene or to give depth to.
import { SceneNode } from '../core/index.ts';
import { bridge, wind } from '../shapes/bridge.ts';
import { createExtrudeGeometry, type ExtrudeOptions } from '../shapes/extrude.ts';
import { triangulate } from '../shapes/triangulate.ts';
import { linear, makeFaces } from './faces.ts';
import type { Picture } from './svg-picture.ts';
import type { ModelMap, ModelMaterial, ModelMesh, ModelReader } from './load.ts';
import { child, parseXML, type Xml } from './xml.ts';

type Point = [x: number, y: number];
type Move = readonly [number, number, number, number, number, number];
type Color = readonly [number, number, number, number];
/** Colors that go over into one another, in a space of its own: from X = 0 to 1, or outward from the middle to 1 away. */
export interface SVGGradient {
	readonly radial: boolean;
	readonly stops: readonly { readonly at: number; readonly color: Color }[];
	/** What comes after its end. */
	readonly spread: 'pad' | 'reflect' | 'repeat';
	/** From the drawing to the gradient's own space, as in `matrix(a b c d e f)`. */
	readonly matrix: Move;
	/** Where outward ones start: a point, and how big it is. */
	readonly focus: readonly [x: number, y: number, r: number];
}
/** A shape in a drawing. Y runs down, as in the file. */
export interface SVGShape {
	readonly name: string;
	/** The outlines it fills, each with the holes in it. */
	readonly areas: readonly { readonly outline: readonly Point[]; readonly holes: readonly (readonly Point[])[] }[];
	/** Its lines as triangles, three points each. */
	readonly stroke: readonly Point[];
	/** Linear colors with their opacity; none: not painted. With a gradient, a color between those it has. */
	readonly fillColor?: Color | undefined;
	readonly strokeColor?: Color | undefined;
	readonly fillGradient?: SVGGradient | undefined;
	readonly strokeGradient?: SVGGradient | undefined;
	/** @internal Its outlines as they are, for painting. */
	readonly loops?: readonly (readonly Point[])[];
	readonly odd?: boolean;
	/** @internal */
	readonly fillPattern?: SVGPattern | undefined;
	/** @internal */
	readonly strokePattern?: SVGPattern | undefined;
}
/** @internal A pattern, the box of what it is on, and where that is. */
export interface SVGPattern { readonly x: Xml; readonly on: readonly [x: number, y: number, w: number, h: number]; readonly move: Move }

const areaOf = (loop: readonly Point[]): number => loop.reduce((sum, p, i) => { const q = loop[(i + 1) % loop.length]!; return sum + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);
const inside = ([x, y]: Point, loop: readonly Point[]): boolean => loop.reduce((is, a, i) => { const b = loop[(i + 1) % loop.length]!; return a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !is : is; }, false);
const then = (a: Move, b: Move): Move => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const back = ([a, b, c, d, e, f]: Move): Move => { const k = a * d - b * c || 1e-12; return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]; };
const numbers = (text = ''): number[] => (text.match(/[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/gi) ?? []).map(Number);

/** The lines of a path's `d`, each curve as straight pieces no farther from it than `fine`. */
/** `knots`: the points that the file itself has. */
interface Line { points: Point[]; closed: boolean; knots?: number[] }
const linesOf = (d: string, fine: number): Line[] => {
	const out: Line[] = [];
	let at: Point = [0, 0], line: Point[] = [], last: Point = at, before = '';
	const to = (p: Point): void => { if (!line.length) out.push({ points: (line = [at]), closed: false, knots: [0] }); line.push(p), (at = p); };
	const curve = (c: Point[]): void => {
		const from = [at, ...c], bend = from.slice(2).reduce((m, p, i) => Math.max(m, Math.hypot(p[0] - 2 * from[i + 1]![0] + from[i]![0], p[1] - 2 * from[i + 1]![1] + from[i]![1])), 0), n = Math.min(64, Math.max(1, Math.ceil(Math.sqrt((bend * (c.length === 3 ? 0.75 : 0.25)) / fine))));
		for (let i = 1; i <= n; i++) { let p = from; while (p.length > 1) p = p.slice(1).map((q, k) => [p[k]![0] + ((q[0] - p[k]![0]) * i) / n, p[k]![1] + ((q[1] - p[k]![1]) * i) / n]); to(p[0]!); }
	};
	for (const [, letter, rest] of d.matchAll(/([a-z])([^a-df-z]*)/gi)) {
		const key = letter!.toUpperCase(), own = letter !== key, size = ({ M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7, Z: 0 } as Readonly<Record<string, number>>)[key];
		if (size === undefined) continue;
		// The two flags of an arc may run into what follows them.
		const n = key === 'A' ? Array.from(rest!.matchAll(/([-+\d.e]+)[\s,]*([-+\d.e]+)[\s,]*([-+\d.e]+)[\s,]*([01])[\s,]*([01])[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/gi)).flatMap((m) => m.slice(1).map(Number)) : numbers(rest);
		if (!size) { if (out.length && line.length) (out.at(-1)!.closed = true), (at = line[0]!); line = [], (before = 'Z'); continue; }
		for (let i = 0; i + size <= n.length; i += size) {
			const p = (k: number): Point => (own ? [at[0] + n[i + k]!, at[1] + n[i + k + 1]!] : [n[i + k]!, n[i + k + 1]!]), mirror = (kinds: string): Point => (kinds.includes(before) ? [2 * at[0] - last[0], 2 * at[1] - last[1]] : at);
			let keep: Point | undefined;
			if (key === 'M' && !i) (at = p(0)), (line = []);
			else if (key === 'M' || key === 'L') to(p(0));
			else if (key === 'H') to([own ? at[0] + n[i]! : n[i]!, at[1]]);
			else if (key === 'V') to([at[0], own ? at[1] + n[i]! : n[i]!]);
			else if (key === 'C') (keep = p(2)), curve([p(0), p(2), p(4)]);
			else if (key === 'S') (keep = p(0)), curve([mirror('CS'), p(0), p(2)]);
			else if (key === 'Q') (keep = p(0)), curve([p(0), p(2)]);
			else if (key === 'T') (keep = mirror('QT')), curve([keep, p(0)]);
			else {
				const end = p(5), a = (n[i + 2]! * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)], dx = (at[0] - end[0]) / 2, dy = (at[1] - end[1]) / 2, x = c * dx + s * dy, y = -s * dx + c * dy;
				let rx = Math.abs(n[i]!), ry = Math.abs(n[i + 1]!);
				const big = (x / rx) ** 2 + (y / ry) ** 2, start = at;
				if (!rx || !ry || (!dx && !dy)) { to(end); continue; }
				if (big > 1) (rx *= Math.sqrt(big)), (ry *= Math.sqrt(big));
				const k = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x) / (rx * rx * y * y + ry * ry * x * x))) * (n[i + 3] === n[i + 4] ? -1 : 1), u = (k * rx * y) / ry, w = (-k * ry * x) / rx, cx = c * u - s * w + (start[0] + end[0]) / 2, cy = s * u + c * w + (start[1] + end[1]) / 2, a0 = Math.atan2((y - w) / ry, (x - u) / rx);
				let sweep = Math.atan2((-y - w) / ry, (-x - u) / rx) - a0;
				if (n[i + 4] && sweep < 0) sweep += 2 * Math.PI;
				else if (!n[i + 4] && sweep > 0) sweep -= 2 * Math.PI;
				const steps = Math.min(128, Math.max(2, Math.ceil(Math.abs(sweep) / Math.acos(Math.max(0, 1 - fine / Math.max(rx, ry))) / 2)));
				for (let j = 1; j < steps; j++) { const t = a0 + (sweep * j) / steps, [q, r] = [rx * Math.cos(t), ry * Math.sin(t)]; to([cx + c * q - s * r, cy + s * q + c * r]); }
				to(end);
			}
			(last = keep ?? at), (before = key), line.length && out.at(-1)!.knots!.push(line.length - 1);
		}
	}
	return out;
};

/** A line's width as triangles, with its corners and ends. */
const strokeOf = ({ points, closed }: { points: Point[]; closed: boolean }, width: number, join: string, cap: string, limit: number, fine: number): Point[] => {
	const p = points.filter((q, i) => !i || q[0] !== points[i - 1]![0] || q[1] !== points[i - 1]![1]), out: Point[] = [], h = width / 2, step = Math.max(0.1, 2 * Math.acos(Math.max(0, 1 - fine / h)));
	if (closed && p.length > 1 && p[0]![0] === p.at(-1)![0] && p[0]![1] === p.at(-1)![1]) p.pop();
	const arc = (c: Point, from: number, sweep: number): void => { const n = Math.max(1, Math.ceil(Math.abs(sweep) / step)), at = (i: number): Point => [c[0] + h * Math.cos(from + (sweep * i) / n), c[1] + h * Math.sin(from + (sweep * i) / n)]; for (let i = 0; i < n; i++) out.push(c, at(i), at(i + 1)); };
	if (p.length < 2) { const c = p[0]; if (c && cap === 'round') arc(c, 0, 2 * Math.PI); else if (c && cap === 'square') out.push([c[0] - h, c[1] - h], [c[0] + h, c[1] - h], [c[0] + h, c[1] + h], [c[0] - h, c[1] - h], [c[0] + h, c[1] + h], [c[0] - h, c[1] + h]); return out; }
	const n = closed ? p.length : p.length - 1, get = (i: number): Point => p[(i + p.length) % p.length]!, way = (i: number): number => Math.atan2(get(i + 1)[1] - get(i)[1], get(i + 1)[0] - get(i)[0]), long = (i: number): number => Math.hypot(get(i + 1)[0] - get(i)[0], get(i + 1)[1] - get(i)[1]);
	/** `far` from a point, that way. */
	const off = (c: Point, angle: number, far: number): Point => [c[0] + far * Math.cos(angle), c[1] + far * Math.sin(angle)], quarter = Math.PI / 2;
	/** The left and right ends of the pieces before and after a point, which meet there without a gap, and without lying on each other where there is room: see-through lines would show it. */
	const ends = Array.from({ length: n + 1 }, (_, i) => {
		const c = get(i), after = way(i === n && !closed ? i - 1 : i), before = way(i || closed ? i - 1 : 0), square = !closed && cap === 'square' ? (i === n ? h : i ? 0 : -h) : 0, at = off(c, after, square), out4 = [off(at, before + quarter, h), off(at, before - quarter, h), off(at, after + quarter, h), off(at, after - quarter, h)] as [Point, Point, Point, Point], turn = ((after - before + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
		if (!turn || (!closed && (!i || i === n))) return out4;
		const reach = h / Math.cos(turn / 2), side = turn > 0 ? 1 : 0, fits = Math.abs(h * Math.tan(turn / 2)) * 2 < Math.min(long(i - 1), long(i)), middle = before + turn / 2, inner = off(c, middle + (side ? quarter : -quarter), reach), outer = off(c, middle - (side ? quarter : -quarter), reach);
		if (fits) out4[1 - side] = out4[3 - side] = inner;
		if (fits && Math.abs(turn) < 0.5) out4[side] = out4[2 + side] = outer;
		else if (i || !closed) {
			const one = out4[side]!, two = out4[2 + side]!;
			if (fits) out.push(inner, one, c, inner, c, two);
			if (join === 'round') arc(c, before + (side ? -quarter : quarter), turn);
			else { out.push(c, one, two); if (join === 'miter' && Math.abs(reach / h) <= limit) out.push(one, outer, two); }
		}
		return out4;
	});
	for (let i = 0; i < n; i++) { const [, , l, r] = ends[i]!, [L, R] = ends[i + 1]!; out.push(r, R, L, r, L, l); }
	if (!closed && cap === 'round') arc(p[0]!, way(0) + Math.PI / 2, Math.PI), arc(p.at(-1)!, way(n - 1) - Math.PI / 2, Math.PI);
	return out;
};

/** Which outlines are holes in which. */
const areasOf = (loops: readonly Point[][], odd: boolean): { outline: Point[]; holes: Point[][] }[] => {
	const all = loops.filter((l) => l.length > 2 && Math.abs(areaOf(l)) > 1e-9).sort((a, b) => Math.abs(areaOf(b)) - Math.abs(areaOf(a))), out: { outline: Point[]; holes: Point[][]; }[] = [], filled = (sum: number): boolean => (odd ? sum % 2 !== 0 : sum !== 0);
	all.forEach((loop, i) => {
		// What lies around it, and how often each goes round it.
		const around = all.filter((o, k) => k < i && inside(loop[0]!, o)), sum = around.reduce((s, o) => s + (odd ? 1 : Math.sign(areaOf(o))), 0), own = sum + (odd ? 1 : Math.sign(areaOf(loop)));
		if (filled(own) && !filled(sum)) out.push({ outline: loop, holes: [] });
		else if (!filled(own) && filled(sum)) out.findLast((a) => inside(loop[0]!, a.outline))?.holes.push(loop);
	});
	return out;
};

let names: ((text: string) => string | undefined) | undefined, brush: { fillStyle: unknown } | null | undefined;
/** Any color CSS has: those with names are asked of the browser. */
const colorOf = (text: string): number[] | undefined => {
	let t = text.trim().toLowerCase();
	if (/^[a-z]+$/.test(t) || t.startsWith('hsl')) {
		brush ??= typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
		if (brush) (brush.fillStyle = '#000'), (brush.fillStyle = t), (t = `${brush.fillStyle}`);
		else t = names?.(t) ?? ({ black: '#000', white: '#fff', red: '#f00', green: '#008000', blue: '#00f', gray: '#808080' } as Readonly<Record<string, string>>)[t] ?? '#000';
	}
	if (t[0] === '#') { const h = t.length < 6 ? [...t.slice(1)].map((c) => c + c).join('') : t.slice(1), n = [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2) || 'ff', 16) / 255); return [...n.slice(0, 3).map(linear), n[3]!]; }
	const n = /^rgb/.test(t) ? [...t.matchAll(/([\d.]+)(%?)/g)].map(([, x, percent], i) => (i > 2 ? +x! / (percent ? 100 : 1) : +x! / (percent ? 100 : 255))) : undefined;
	return n && [...n.slice(0, 3).map(linear), n[3] ?? 1];
};

/** @internal A text that has no shapes yet, or what only the browser can paint, and what it takes to make them. */
export interface Unwritten {
	/** How many shapes are painted before it. */
	readonly before: number;
	readonly x: Xml;
	readonly text: boolean;
	/** The elements it is in, from the whole drawing on. */
	readonly up: readonly Xml[];
	/** Where the drawing is. */
	readonly box: readonly [x: number, y: number, w: number, h: number];
	/** The line an address (`#id`) names. */
	readonly path: (link: string) => Point[] | undefined;
	readonly style: Readonly<Record<string, string>>;
	readonly styled: (x: Xml, from: Readonly<Record<string, string>>) => Record<string, string> | undefined;
	readonly long: (value: string | undefined, or?: number, whole?: number) => number;
	readonly shape: (name: string, outlines: Point[][], style: Readonly<Record<string, string>>) => SVGShape | undefined;
	// The rest is for painting without a browser.
	/** From its own space to the drawing. */
	readonly move: Move;
	readonly ids: ReadonlyMap<string, Xml>;
	/** It without its effects, at full strength; and another in its place, or only what is in that. */
	readonly self: () => Drawn;
	readonly within: (x: Xml, move: Move, kids?: boolean) => Drawn;
	/** Its lines, if they have markers. */
	readonly lines: (() => readonly Line[]) | undefined;
	readonly moved: (text: string | undefined) => Move;
	readonly numbers: (text: string | undefined) => number[];
	readonly color: (text: string) => number[] | undefined;
}
/** @internal */
export interface Drawn { readonly shapes: readonly SVGShape[]; readonly later: readonly Unwritten[] }

/** Reads a drawing: paths, rectangles, circles, ellipses, lines and polygons, with their styles, gradients and transforms, in the order they are painted. Text, patterns, filters and masks take `loadModel()`. */
export function parseSVG(text: string, warn: (message: string) => void = console.warn, later?: Unwritten[]): SVGShape[] {
	let shapes: SVGShape[] = [];
	const top = child(parseXML(text), 'svg'), ids = new Map<string, Xml>(), rules: { match: string[]; style: Record<string, string> }[] = [];
	if (!top) throw new Error('ather3d: this is not an SVG file');
	const styleOf = (source: string): Record<string, string> => Object.fromEntries(source.split(';').map((d) => d.split(/:(.*)/s).map((s) => s.trim())).filter(([k, v]) => k && v)) as Record<string, string>;
	const scan = (x: Xml): void => { if (x.attrs['id']) ids.set(x.attrs['id'], x); if (x.tag === 'style') for (const [, names, body] of x.text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) rules.push({ match: names!.split(',').map((s) => s.trim()), style: styleOf(body!) }); x.children.forEach(scan); };
	scan(top);
	const [vx = 0, vy = 0, vw = 0, vh = 0] = numbers(top.attrs['viewBox']), sized = parseFloat(top.attrs['width'] ?? '') || vw || 100, fine = (vw || sized) / 2000 || 0.05, UNITS: Readonly<Record<string, number>> = { mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 4 / 3, pc: 16 };
	const long = (v: string | undefined, or = 0, whole = vw || sized): number => { const [, n, unit] = /^\s*([-+.\de]+?)\s*(px|mm|cm|in|pt|pc|%)?\s*$/i.exec(v ?? '') ?? []; return n === undefined ? or : +n * (unit === '%' ? whole / 100 : UNITS[unit?.toLowerCase() ?? ''] ?? 1); };
	const movedBy = (text = ''): Move => [...text.matchAll(/(\w+)\s*\(([^)]*)\)/g)].reduce((m: Move, [, how, inner]) => {
		const n = numbers(inner), a = ((n[0] ?? 0) * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)], [x = 0, y = 0] = n.slice(1);
		return then(m, how === 'matrix' ? (n as unknown as Move) : how === 'translate' ? [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0] : how === 'scale' ? [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0] : how === 'rotate' ? [c, s, -s, c, x - c * x + s * y, y - s * x - c * y] : how === 'skewX' ? [1, 0, Math.tan(a), 1, 0, 0] : how === 'skewY' ? [1, Math.tan(a), 0, 1, 0, 0] : [1, 0, 0, 1, 0, 0]);
	}, [1, 0, 0, 1, 0, 0]);
	const PAINT = /^(fill|stroke|color|display|visibility|opacity|font|text-anchor|letter-spacing|dominant-baseline|marker)|^(clip-rule|clip-path|filter|mask)$/, SHAPE = /^(path|line|polyline|polygon|rect|circle|ellipse|text)$/;
	/** What an element looks like; none if it isn't shown. */
	const styled = ({ attrs, tag }: Xml, from: Record<string, string>): Record<string, string> | undefined => {
		const classes = (attrs['class'] ?? '').split(/\s+/), style: Record<string, string> = { ...from, opacity: '1', display: '', filter: '', mask: '', 'clip-path': '' };
		for (const key in attrs) if (PAINT.test(key)) style[key] = attrs[key]!;
		for (const { match, style: more } of rules) if (match.some((s) => s === tag || s === '*' || s === `#${attrs['id']}` || (/^[\w-]*\.[\w.-]+$/.test(s) && s.split('.').every((c, i) => (i ? classes.includes(c) : !c || c === tag))))) Object.assign(style, more);
		Object.assign(style, styleOf(attrs['style'] ?? ''));
		for (const key in style) if (style[key] === 'inherit') style[key] = from[key] ?? '';
		const shown = +(from['all'] ?? 1) * (parseFloat(style['opacity']!) || (style['opacity'] === '0' ? 0 : 1));
		style['all'] = `${shown}`;
		return style['display'] === 'none' || !shown ? undefined : style;
	};
	/** Lines as they are painted. */
	const shapeOf = (name: string, lines: Line[], style: Record<string, string>, m: Move, open = false): SVGShape | undefined => {
		if (style['visibility'] === 'hidden') return undefined;
		const shown = +style['all']!, big = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
		const paint = (key: string, or: string): { color: Color; gradient?: SVGGradient; pattern?: SVGPattern } | undefined => {
			let text = style[key] ?? or, own: number[] | undefined, gradient: SVGGradient | undefined;
			const link = /^url\(\s*["']?#([^"')]+)/.exec(text)?.[1], some = (parseFloat(style[`${key}-opacity`] ?? '1') || 0) * shown;
			if (link !== undefined) {
				// What one doesn't tell, the one it points to does.
				const chain: Xml[] = [];
				for (let g = ids.get(link); g && chain.length < 9; g = ids.get((g.attrs['href'] ?? '').slice(1))) chain.push(g);
				const [first] = chain, a: Record<string, string | undefined> = Object.assign({}, ...chain.map((g) => g.attrs).reverse());
				let last = 0;
				const stops = (chain.find((g) => g.children.some((s) => s.tag === 'stop'))?.children ?? []).filter((s) => s.tag === 'stop').map((s) => { const own = { ...s.attrs, ...styleOf(s.attrs['style'] ?? '') } as Record<string, string>, c = colorOf(own['stop-color'] ?? 'black') ?? [0, 0, 0, 1]; return { at: (last = Math.max(last, Math.min(1, long(own['offset'], 0, 1)))), color: [c[0]!, c[1]!, c[2]!, c[3]! * +(own['stop-opacity'] ?? 1) * some] as Color }; });
				const [lo, hi] = lines.flatMap((l) => l.points).reduce(([p, q], r) => [[Math.min(p[0], r[0]), Math.min(p[1], r[1])], [Math.max(q[0], r[0]), Math.max(q[1], r[1])]] as [Point, Point], [[Infinity, Infinity], [-Infinity, -Infinity]] as [Point, Point]);
				if (first?.tag === 'pattern') { if (later) return { color: [0, 0, 0, some], pattern: { x: first, on: [...lo, hi[0] - lo[0], hi[1] - lo[1]], move: m } }; warn('patterns in the SVG file are left out: they take loadModel()'); }
				if (stops.length) {
					own = [0, 1, 2, 3].map((k) => stops.reduce((sum, { color }) => sum + color[k]! / stops.length, 0));
					const boxed = a['gradientUnits'] !== 'userSpaceOnUse', [W, H] = boxed ? [1, 1] : [vw || sized, vh || sized], n = (k: string, or: number | string, whole = W): number => long(a[k] ?? `${or}`, 0, whole);
					const radial = first!.tag === 'radialGradient', cx = n('cx', '50%'), cy = n('cy', '50%', H), r = n('r', '50%', Math.sqrt((W * W + H * H) / 2)) || 1e-6, x1 = n('x1', 0), y1 = n('y1', 0, H), dx = n('x2', '100%') - x1, dy = n('y2', 0, H) - y1, fx = (n('fx', cx) - cx) / r, fy = (n('fy', cy, H) - cy) / r, far = Math.max(1, Math.hypot(fx, fy) / 0.999), spread = a['spreadMethod'];
					const local = then(then(boxed ? [hi[0] - lo[0], 0, 0, hi[1] - lo[1], lo[0], lo[1]] : [1, 0, 0, 1, 0, 0], movedBy(a['gradientTransform'])), radial ? [r, 0, 0, r, cx, cy] : [dx, dy, -dy, dx, x1, y1]);
					// Without a length, or a box to be in, only the last color shows.
					if (!radial && !dx && !dy) own = [...stops.at(-1)!.color];
					else if (stops.length > 1 && (!boxed || (hi[0] > lo[0] && hi[1] > lo[1]))) gradient = { radial, stops, spread: spread === 'reflect' || spread === 'repeat' ? spread : 'pad', matrix: back(then(m, local)), focus: [fx / far, fy / far, Math.min(0.999, n('fr', 0) / r)] };
				}
				return own && { color: own as unknown as Color, ...(gradient ? { gradient } : {}) };
			}
			if (/^currentcolor$/i.test(text)) text = style['color'] ?? 'black';
			own = text === 'none' || text === 'transparent' ? undefined : colorOf(text);
			const alpha = (own?.[3] ?? 0) * some;
			return own && alpha > 0 ? { color: [own[0]!, own[1]!, own[2]!, alpha] } : undefined;
		};
		const at = ([x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]], fill = open ? undefined : paint('fill', 'black'), width = long(style['stroke-width'], 1), stroke = width > 0 ? paint('stroke', 'none') : undefined, loops = fill ? lines.map((l) => l.points.map(at)) : [], odd = style['fill-rule'] === 'evenodd';
		return fill || stroke ? {
			name, fillColor: fill?.color, strokeColor: stroke?.color, fillGradient: fill?.gradient, strokeGradient: stroke?.gradient, ...(fill?.pattern ? { fillPattern: fill.pattern } : {}), ...(stroke?.pattern ? { strokePattern: stroke.pattern } : {}), areas: fill ? areasOf(loops, odd) : [], ...(later ? { loops, odd } : {}),
			stroke: stroke ? lines.flatMap((l) => strokeOf(l, width, style['stroke-linejoin'] ?? 'miter', style['stroke-linecap'] ?? 'butt', +(style['stroke-miterlimit'] ?? 4), fine / big)).map(at) : [],
		} : undefined;
	};
	const linkOf = (x: Xml): Xml | undefined => ids.get((x.attrs['href'] ?? '').slice(1)), isPattern = (paint = ''): boolean => { const p = ids.get(/^url\(\s*["']?#([^"')]+)/.exec(paint)?.[1] ?? ''); return p?.tag === 'pattern'; };
	const visit = (x: Xml, from: Record<string, string>, move: Move, up: readonly Xml[], bare = false): void => {
		const { attrs, tag } = x;
		if (/^(defs|clipPath|mask|marker|pattern|linearGradient|radialGradient|filter|metadata|title|desc|style)$/.test(tag) || (tag === 'symbol' && !from['used']) || up.length > 32) return;
		const style = styled(x, from);
		if (!style) return;
		if (bare) style['all'] = '1';
		const m = then(move, movedBy(attrs['transform'])), n = (key: string, whole?: number): number => long(attrs[key], 0, whole);
		const on = [...up, x], needs = bare ? undefined : tag === 'image' ? 'pictures' : ['filter', 'mask', 'clip-path'].some((k) => style[k]?.startsWith('url')) ? 'filters, masks and clips' : SHAPE.test(tag) && (isPattern(style['fill']) || isPattern(style['stroke'])) ? 'patterns' : undefined, marked = tag !== 'text' && SHAPE.test(tag) && Object.keys(style).some((k) => /^marker/.test(k) && style[k]!.startsWith('url')), wait = (text: boolean, shape: Unwritten['shape'] = () => undefined): void => void later!.push({
			before: shapes.length, x, text, up, box: [vx, vy, vw || sized, vh || long(top.attrs['height'], sized)], style, styled, long, shape,
			move: m, ids, moved: movedBy, numbers, color: colorOf, lines: marked ? linesFor : undefined,
			self: () => apart(() => visit(x, from, move, up, true)),
			within: (x, move, kids) => apart(() => { const own = kids ? styled(x, {}) : undefined; if (!kids) visit(x, from, move, up, true); else if (own) for (const k of x.children) visit(k, own, move, on); }),
			path: (link) => { const line = ids.get(link.slice(1)), n = then([1, 0, 0, 1, 0, 0], movedBy(line?.attrs['transform'])); return linesOf(line?.attrs['d'] ?? '', fine)[0]?.points.map(([a, b]) => [n[0] * a + n[2] * b + n[4], n[1] * a + n[3] * b + n[5]]); },
		});
		const pair = (list: number[]): Point[] => Array.from({ length: list.length >> 1 }, (_, i) => [list[i * 2]!, list[i * 2 + 1]!]), big = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1, high = vh || sized;
		const linesFor = (): Line[] => tag === 'path' ? linesOf(attrs['d'] ?? '', fine / big) : tag === 'line' ? [{ points: [[n('x1'), n('y1', high)], [n('x2'), n('y2', high)]] as Point[], closed: false }] : tag === 'polyline' || tag === 'polygon' ? [{ points: pair(numbers(attrs['points'])), closed: tag === 'polygon' }]
			: tag === 'rect' ? ((w: number, h: number, x: number, y: number) => { const rx = Math.min(w / 2, n(attrs['rx'] ? 'rx' : 'ry')), ry = Math.min(h / 2, n(attrs['ry'] ? 'ry' : 'rx')); return w > 0 && h > 0 ? linesOf(rx && ry ? `M${x + rx} ${y}h${w - 2 * rx}a${rx} ${ry} 0 0 1 ${rx} ${ry}v${h - 2 * ry}a${rx} ${ry} 0 0 1 ${-rx} ${ry}h${2 * rx - w}a${rx} ${ry} 0 0 1 ${-rx} ${-ry}v${2 * ry - h}a${rx} ${ry} 0 0 1 ${rx} ${-ry}z` : `M${x} ${y}h${w}v${h}h${-w}z`, fine / big) : []; })(n('width'), n('height', high), n('x'), n('y', high))
			: tag === 'circle' || tag === 'ellipse' ? ((rx: number, ry: number, x: number, y: number) => (rx > 0 && ry > 0 ? linesOf(`M${x - rx} ${y}a${rx} ${ry} 0 1 1 ${2 * rx} 0a${rx} ${ry} 0 1 1 ${-2 * rx} 0z`, fine / big) : []))(n(tag === 'circle' ? 'r' : 'rx'), n(tag === 'circle' ? 'r' : 'ry', high), n('cx'), n('cy', high)) : [];
		if (later && (needs || (marked && !bare))) return wait(false);
		if (needs ? needs !== 'patterns' : marked && !bare) warn(`${needs ?? 'markers'} in the SVG file are left out: they take loadModel()`);
		if (tag === 'image') return;
		if (tag === 'use') { const to = linkOf(x); if (to) visit(to, { ...style, used: '1' }, then(m, [1, 0, 0, 1, n('x'), n('y')]), on); return; }
		if (tag === 'text') return later ? wait(true, (name, loops, own) => shapeOf(name, loops.map((points) => ({ points, closed: true })), { ...own, 'fill-rule': 'nonzero' }, m)) : void warn('the text in the SVG file is left out: `loadModel()` has it');
		const lines = linesFor(), shape = lines.length ? shapeOf(attrs['id'] ?? tag, lines, style, m, tag === 'line') : undefined;
		if (shape) shapes.push(shape);
		for (const kid of x.children) visit(kid, style, m, on);
	};
	/** What something adds, by itself. */
	const apart = (how: () => void): Drawn => { const [a, b] = [shapes, later]; (shapes = []), (later = []), how(); const out = { shapes, later }; (shapes = a), (later = b); return out; };
	visit(top, {}, [1, 0, 0, 1, 0, 0], []);
	return shapes;
}

/** A shape's filled part with depth, standing up: `createExtrudeGeometry()` of each of its areas. */
export const extrudeSVG = ({ areas }: SVGShape, options: Omit<ExtrudeOptions, 'holes'> = {}): ReturnType<typeof createExtrudeGeometry>[] => {
	const up = (loop: readonly Point[]): Point[] => loop.map(([x, y]) => [x, -y]);
	return areas.map(({ outline, holes }) => createExtrudeGeometry(up(outline), { ...options, holes: holes.map(up) }));
};

/** SVG drawings, for `loadModel()`: flat, unlit shapes facing +Z, one of the drawing's units as a meter, each a hair in front of the one before. */
export const svg: ModelReader = async (file, { warn, read, font, decode }) => {
	if (typeof OffscreenCanvas === 'undefined') names = (await import('./svg-colors.ts')).namedColor;
	const root = new SceneNode(), meshes: ModelMesh[] = [], later: Unwritten[] = [], shapes: (SVGShape | Picture)[] = parseSVG(new TextDecoder().decode(file), warn, later), looks = new Map<string, ModelMaterial>();
	const written = later.some((l) => l.text) ? await Promise.all([import('./svg-text.ts'), import('./words.ts')]) : undefined, pen = await written?.[1].penOf(font, warn), paint = later.some((l) => !l.text) ? await import('./svg-picture.ts') : undefined, own = paint && typeof Image === 'undefined' ? await import('./svg-paint.ts') : undefined;
	// The last first, so that where the others go stays the same.
	for (const one of later.reverse()) {
		if (one.text) { if (pen) shapes.splice(one.before, 0, ...written![0].writeText(one, pen)); continue; }
		const picture = await (async () => paint!.pictureOf(one.x.attrs['id'] ?? one.x.tag, one.box, own ? own.painterOf(one, { font, read, decode, warn, parse: parseSVG }) : await paint!.shotOf(one.x, one.up, one.box, read)))().catch((error) => void warn(`a part of the SVG file can't be painted: ${error instanceof Error ? error.message : error}`));
		if (picture) shapes.splice(one.before, 0, picture);
	}
	const painter = shapes.some((s) => !('box' in s) && (s.fillGradient || s.strokeGradient)) ? (await import('./svg-gradient.ts')).paintGradient : undefined;
	const size = shapes.reduce((m, s) => 'box' in s ? Math.max(m, ...s.box.map(Math.abs)) : [...s.areas.flatMap((a) => a.outline), ...s.stroke].reduce((n, p) => Math.max(n, Math.abs(p[0]), Math.abs(p[1])), m), 0);
	const add = (name: string, flat: readonly Point[], color: Color, gradient: SVGGradient | undefined): void => {
		let uvs: number[] | undefined, map: ModelMap | undefined;
		if (gradient && painter && flat.length) {
			const { matrix: m, radial, spread } = gradient, own = flat.map(([x, y]): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]), on = own.reduce(([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)] as const, [Infinity, Infinity, -Infinity, -Infinity] as Color);
			// One along a line goes on by itself; of one outward, all that shows is painted.
			const box: Color = radial ? (spread === 'pad' ? [-1, -1, 1, 1] : on) : [0, 0, spread === 'reflect' ? 2 : 1, 1];
			uvs = own.flatMap(([x, y]) => [(x - box[0]) / (box[2] - box[0] || 1), radial ? 1 - (y - box[1]) / (box[3] - box[1] || 1) : 0.5]);
			map = { file: 'gradient', pixels: painter(gradient, box), clamp: radial || spread === 'pad' };
		}
		const [made] = makeFaces({ points: flat.flatMap(([x, y]) => [x, -y, 0]), corners: flat.map((_, i) => i), normals: { data: [0, 0, 1], size: 3, at: () => 0 }, uvs: uvs ? [{ data: uvs, size: 2 }] : [] });
		if (!made) return;
		const key = color.join(), node = new SceneNode({ name, position: [0, 0, meshes.length * size * 2e-4] }), clear = gradient ? gradient.stops.some((s) => s.color[3] < 1) : color[3] < 1, alphaMode = clear ? ('blend' as const) : ('opaque' as const);
		let look = map ? undefined : looks.get(key);
		if (!look) (look = { name: map ? 'gradient' : 'paint', unlit: true, data: { baseColor: map ? [1, 1, 1, 1] : [...color], doubleSided: true, alphaMode }, ...(map ? { maps: { baseColorTexture: map } } : {}) }), map || looks.set(key, look);
		root.add(node), meshes.push({ node, geometry: made.geometry, material: look });
	};
	for (const shape of shapes) {
		if ('box' in shape) {
			const [x, y, w, h] = shape.box, node = new SceneNode({ name: shape.name, position: [0, 0, meshes.length * size * 2e-4] }), [made] = makeFaces({ points: [x, -y - h, 0, x + w, -y - h, 0, x + w, -y, 0, x, -y, 0], sizes: [4], corners: [0, 1, 2, 3], uvs: [{ data: [0, 0, 1, 0, 1, 1, 0, 1], size: 2 }] });
			root.add(node), meshes.push({ node, geometry: made!.geometry, material: { name: 'picture', unlit: true, data: { doubleSided: true, alphaMode: 'blend' }, maps: { baseColorTexture: { file: 'picture', pixels: shape.pixels, clamp: true } } } });
			continue;
		}
		if (shape.fillColor) add(shape.name, shape.areas.flatMap(({ outline, holes }) => {
			// Y runs down here, so what turns left there faces the back.
			const line = bridge(wind(outline, true), holes.map((h) => wind(h, false)));
			return triangulate(line.map(([x, y]) => [x, y, 0])).reverse().map((k) => line[k] as Point);
		}), shape.fillColor, shape.fillGradient);
		if (shape.strokeColor) add(`${shape.name} line`, shape.stroke, shape.strokeColor, shape.strokeGradient);
	}
	return { root, meshes };
};
